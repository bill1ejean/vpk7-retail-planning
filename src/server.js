const express = require('express');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const path = require('node:path');
const swaggerUi = require('swagger-ui-express');
const { createStorage } = require('./storage');
const { createAuth } = require('./auth');
const { requestJson, RemoteServiceError } = require('./clients');
const { calculateTransferPlan } = require('./business/calculate-transfer-plan');
const { calculateMarkdownPlan } = require('./business/calculate-markdown-plan');
const { parseDate, requireNumber } = require('./business/common');

function createApp(service, { storageDirectory, transfersUrl, markdownsUrl } = {}) {
  if (!['transfers', 'markdowns'].includes(service)) throw new Error('Неизвестный сервис');
  const app = express();
  const store = createStorage(service, storageDirectory);
  const auth = createAuth();
  const transferBase = transfersUrl || process.env.TRANSFERS_URL || 'http://127.0.0.1:3001';
  const markdownBase = markdownsUrl || process.env.MARKDOWNS_URL || 'http://127.0.0.1:3002';
  const serviceKey = process.env.SERVICE_API_KEY;
  const serviceKeyBytes = serviceKey && Buffer.from(serviceKey);
  const transferHeaders = serviceKey ? { 'X-Service-Key': serviceKey } : {};
  function requireCalculationAccess(req, res, next) {
    if (!serviceKeyBytes) return next();
    if (service === 'markdowns') return auth.requireUser(req, res, next);
    const suppliedKey = Buffer.from(req.get('X-Service-Key') || '');
    if (suppliedKey.length === serviceKeyBytes.length && timingSafeEqual(suppliedKey, serviceKeyBytes)) return next();
    return auth.requireUser(req, res, next);
  }

  if (serviceKey) {
    // Общий лимит на процесс: не зависит от присланных клиентом адресов и заголовков.
    let resetAt = 0;
    let requests = 0;
    app.use('/api', (req, res, next) => {
      if (req.method !== 'POST' && req.method !== 'PUT') return next();
      const now = Date.now();
      if (now >= resetAt) {
        resetAt = now + 60_000;
        requests = 0;
      }
      if (++requests <= 60) return next();
      res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      return res.status(429).json({ error: 'Слишком много запросов. Повторите позже.' });
    });
  }
  app.use(express.json({ limit: '512kb' }));
  app.use((req, res, next) => {
    const origin = process.env.FRONTEND_ORIGIN;
    if (origin && req.headers.origin === origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  const handle = callback => (req, res, next) => Promise.resolve().then(() => callback(req, res)).catch(next);
  app.get('/api/health', (req, res) => res.json({ service, status: 'ok' }));
  app.get('/api/info', (req, res) => res.json({ service, demoDate: store.get().demoDate }));
  app.post('/api/login', auth.login);
  app.get('/api/catalog', auth.requireUser, (req, res) => {
    const { stores, products, batches, sales, revision, policies } = store.get();
    res.json({ stores, products, revision, ...(service === 'transfers' ? { batches, sales } : { policies }) });
  });
  app.get('/api/plans', auth.requireUser, (req, res) => res.json(store.get().plans.map(plan => ({ ...plan, stale: plan.sourceRevision !== store.get().revision }))));

  if (service === 'markdowns') {
    // Чтение настроек не вызывает перемещения — цикл API на этом заканчивается.
    app.get('/api/demand-policies', (req, res) => res.json({ revision: store.get().revision, policies: store.get().policies }));
    app.put('/api/demand-policies', auth.requireUser, handle((req, res) => {
      const { policies } = req.body;
      if (!Array.isArray(policies) || policies.length !== store.get().products.length) throw new Error('Нужна политика для каждого товара');
      const ids = new Set();
      for (const policy of policies) {
        if (ids.has(policy.productId) || !store.get().products.some(item => item.id === policy.productId)) throw new Error('Неизвестный или повторяющийся товар');
        ids.add(policy.productId);
        requireNumber(policy.baseDemandMultiplier, 'baseDemandMultiplier', { max: 10 });
        requireNumber(policy.maxDiscountPercent, 'maxDiscountPercent', { max: 100 });
        requireNumber(policy.wasteCostKopecks, 'wasteCostKopecks', { integer: true, max: 10000000 });
        if (!Array.isArray(policy.options) || policy.options.length < 1 || policy.options.length > 20) throw new Error('Нужно от 1 до 20 вариантов');
        if (!policy.options.some(option => option.discountPercent === 0 && option.demandMultiplier === 1)) throw new Error('Нужен вариант без скидки с коэффициентом спроса 1');
        for (const option of policy.options) {
          requireNumber(option.discountPercent, 'discountPercent', { max: 100 });
          requireNumber(option.demandMultiplier, 'demandMultiplier', { max: 100 });
        }
      }
      store.get().policies = policies;
      store.get().revision++;
      store.save();
      res.json({ revision: store.get().revision, policies });
    }));
    app.post('/api/markdown-plans', requireCalculationAccess, handle(async (req, res) => {
      const { asOfDate, travelDays = 1, transferLimit = 100 } = req.body || {};
      parseDate(asOfDate);
      requireNumber(travelDays, 'travelDays', { integer: true, max: 30 });
      requireNumber(transferLimit, 'transferLimit', { integer: true, max: 100000 });
      const revision = store.get().revision;
      const data = structuredClone(store.get());
      const transfers = await requestJson(`${transferBase}/api/transfer-plans`, { method: 'POST', headers: transferHeaders, body: JSON.stringify({ asOfDate, travelDays, transferLimit }) });
      if (!Array.isArray(transfers.stockAfterTransfers) || !Array.isArray(transfers.demandForecasts)) throw new RemoteServiceError('Некорректная структура плана перемещений');
      if (store.get().revision !== revision) throw new RemoteServiceError('Настройки изменились во время расчёта. Повторите запрос.');
      const result = calculateMarkdownPlan(transfers, data, data.policies);
      const plan = { ...result, id: randomUUID(), createdAt: new Date().toISOString(), sourceRevision: revision, transferSourceRevision: transfers.sourceRevision, status: 'calculated', transfers: transfers.transfers };
      store.get().plans.push(plan);
      store.save();
      res.status(201).json(plan);
    }));
    app.post('/api/plans/:id/approve', auth.requireUser, handle((req, res) => {
      const plan = store.get().plans.find(item => item.id === req.params.id);
      if (!plan) return res.status(404).json({ error: 'План не найден' });
      if (plan.sourceRevision !== store.get().revision) return res.status(409).json({ error: 'Настройки изменились. Пересчитайте план.' });
      plan.status = 'approved';
      plan.approvedAt = new Date().toISOString();
      store.save();
      res.json(plan);
    }));
  } else {
    app.post('/api/batches', auth.requireUser, handle((req, res) => {
      const batch = req.body;
      if (typeof batch.id !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(batch.id) || store.get().batches.some(item => item.id === batch.id)) throw new Error('Некорректный или повторяющийся ID партии');
      if (!store.get().stores.some(item => item.id === batch.storeId) || !store.get().products.some(item => item.id === batch.productId)) throw new Error('Неизвестный магазин или товар');
      requireNumber(batch.quantity, 'quantity', { integer: true, max: 100000 });
      parseDate(batch.expiresOn);
      store.get().batches.push({ id: batch.id, storeId: batch.storeId, productId: batch.productId, quantity: batch.quantity, expiresOn: batch.expiresOn });
      store.get().revision++;
      store.save();
      res.status(201).json(batch);
    }));
    app.post('/api/sales', auth.requireUser, handle((req, res) => {
      const sale = req.body;
      if (!store.get().stores.some(item => item.id === sale.storeId) || !store.get().products.some(item => item.id === sale.productId)) throw new Error('Неизвестный магазин или товар');
      parseDate(sale.date);
      requireNumber(sale.quantity, 'quantity', { integer: true, max: 100000 });
      const existing = store.get().sales.find(item => item.storeId === sale.storeId && item.productId === sale.productId && item.date === sale.date);
      if (existing) existing.quantity = sale.quantity;
      else store.get().sales.push({ storeId: sale.storeId, productId: sale.productId, date: sale.date, quantity: sale.quantity });
      store.get().revision++;
      store.save();
      res.status(201).json(sale);
    }));
    app.post('/api/transfer-plans', requireCalculationAccess, handle(async (req, res) => {
      const revision = store.get().revision;
      const data = structuredClone(store.get());
      const policies = await requestJson(`${markdownBase}/api/demand-policies`);
      if (!Array.isArray(policies.policies)) throw new RemoteServiceError('Некорректные политики спроса');
      const result = calculateTransferPlan(req.body, data, policies.policies);
      if (store.get().revision !== revision) throw new RemoteServiceError('Данные склада изменились во время расчёта. Повторите запрос.');
      const plan = { ...result, id: randomUUID(), createdAt: new Date().toISOString(), sourceRevision: revision, policyRevision: policies.revision, status: 'calculated' };
      store.get().plans.push(plan);
      store.save();
      res.status(201).json(plan);
    }));
  }

  const paths = {
    '/api/health': { get: { summary: 'Проверка сервиса', responses: { 200: { description: 'Сервис работает' } } } },
    [service === 'transfers' ? '/api/transfer-plans' : '/api/markdown-plans']: {
      post: { summary: 'Рассчитать и сохранить план', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['asOfDate'], properties: { asOfDate: { type: 'string', format: 'date', example: '2026-12-16' }, travelDays: { type: 'integer', minimum: 0, maximum: 30, default: 1 }, transferLimit: { type: 'integer', minimum: 0, maximum: 100000, default: 100 } } } } } }, responses: { 201: { description: 'Рассчитанный план' }, 400: { description: 'Неверные данные' }, 502: { description: 'Ошибка второго сервиса' } } }
    }
  };
  const specification = { openapi: '3.0.3', info: { title: service === 'transfers' ? 'Перемещения' : 'Уценка', version: '0.1.0' }, paths };
  app.get('/api/openapi.json', (req, res) => res.json(specification));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(specification));
  app.use(express.static(path.join(__dirname, '..', 'web')));
  app.use((req, res) => res.status(404).json({ error: 'Маршрут не найден' }));
  app.use((error, req, res, next) => {
    const status = error.status || (error instanceof SyntaxError ? 400 : 400);
    res.status(status).json({ error: error.message });
  });
  return app;
}

if (require.main === module) {
  const service = process.argv[2] || process.env.SERVICE;
  const port = Number(process.env.PORT || (service === 'transfers' ? 3001 : 3002));
  const storageDirectory = process.env.DATA_DIRECTORY || undefined;
  createApp(service, { storageDirectory }).listen(port, () => console.log(`${service}: http://localhost:${port}`));
}

module.exports = { createApp };
