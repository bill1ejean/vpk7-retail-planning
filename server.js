const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { openStorage } = require('./storage');
const { fetchPolicy } = require('./policy-client');
const { calculate } = require('./calculate');
const validate = require('./validation');
const { example } = require('./example');

function createApp(options = {}) {
  const app = express();
  const storage = openStorage(options.dataDir || process.env.DATA_DIR || path.join(__dirname, 'data'));
  const policyUrl = options.policyUrl || process.env.MARKDOWNS_URL || 'http://127.0.0.1:3002';
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    const origin = req.get('Origin');
    const ownOrigin = `${req.protocol}://${req.get('host')}`;
    if (origin && origin !== ownOrigin && origin !== process.env.FRONTEND_ORIGIN) {
      return res.status(403).json({ error: 'Этот адрес интерфейса не разрешён сервером.' });
    }
    if (origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.vary('Origin');
      res.set('Access-Control-Allow-Headers', 'Content-Type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '200kb', strict: true }));
  // У Express 4 асинхронные ошибки передаём обработчику явно.
  function route(handler) {
    return (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch(next);
  }
  function saveInputs(data) {
    data.revision++;
    storage.write(data);
  }

  app.get('/api/info', (req, res) => res.json({ service: 'transfers', policyUrl, exampleDate: '2026-12-16' }));
  app.get('/api/data', (req, res) => {
    const data = storage.read();
    res.json({ revision: data.revision, batches: data.batches, sales: data.sales });
  });
  app.get('/api/policy', route(async (req, res) => res.json(await fetchPolicy(policyUrl))));

  app.post('/api/batches', route((req, res) => {
    const row = validate.batch(req.body);
    const data = storage.read();
    validate.check(data.batches.length < 100, 'Учебный предел — 100 партий. Удалите ненужные.');
    row.id = randomUUID();
    data.batches.push(row);
    saveInputs(data);
    res.status(201).json(row);
  }));
  app.post('/api/sales', route((req, res) => {
    const row = validate.sale(req.body);
    const data = storage.read();
    validate.check(data.sales.length < 3000, 'Учебный предел — 3000 записей продаж.');
    validate.check(!data.sales.some(item => item.store === row.store && item.product === row.product && item.date === row.date),
      'Продажи этого товара в этом магазине за этот день уже есть. Удалите старую строку и введите итог дня.');
    row.id = randomUUID();
    data.sales.push(row);
    saveInputs(data);
    res.status(201).json(row);
  }));
  app.delete('/api/:collection(batches|sales)/:id', route((req, res) => {
    const data = storage.read();
    const rows = data[req.params.collection];
    const index = rows.findIndex(row => row.id === req.params.id);
    if (index === -1) return res.status(404).json({ error: 'Запись не найдена.' });
    rows.splice(index, 1);
    saveInputs(data);
    res.sendStatus(204);
  }));
  app.post('/api/example', route((req, res) => {
    const data = storage.read();
    Object.assign(data, example());
    saveInputs(data);
    res.json({ message: 'Партии и продажи заменены примером. История планов сохранена.' });
  }));

  app.post('/api/transfer-plans', route(async (req, res) => {
    const request = validate.request(req.body);
    const data = storage.read();
    validate.check(data.batches.length > 0, 'Сначала добавьте хотя бы одну партию.');
    const policy = await fetchPolicy(policyUrl);
    const plan = calculate(data, request, policy);
    // Пока ожидали внешний API, пользователь мог изменить исходные данные.
    const latest = storage.read();
    if (latest.revision !== data.revision) {
      return res.status(409).json({ error: 'Данные изменились во время запроса. Повторите расчёт.' });
    }
    if (latest.plans.length >= 100) {
      return res.status(409).json({ error: 'Сохранено 100 планов. Удалите ненужные планы из истории.' });
    }
    plan.id = randomUUID();
    plan.createdAt = new Date().toISOString();
    latest.plans.push(plan);
    storage.write(latest);
    res.status(201).json(plan);
  }));
  app.get('/api/transfer-plans', (req, res) => {
    const data = storage.read();
    res.json(data.plans.map(plan => ({ id: plan.id, createdAt: plan.createdAt,
      asOfDate: plan.request.asOfDate, transfers: plan.transfers.length, usedLimit: plan.usedLimit,
      sourceChanged: plan.sourceRevision !== data.revision, source: plan.policy.source })).reverse());
  });
  app.get('/api/transfer-plans/:id', route(async (req, res) => {
    const data = storage.read();
    const plan = data.plans.find(item => item.id === req.params.id);
    if (!plan) return res.status(404).json({ error: 'План не найден.' });
    let policy;
    try { policy = await fetchPolicy(policyUrl); } catch { /* Историю можно читать и без внешнего API. */ }
    const current = storage.read();
    const sourceChanged = current.revision !== plan.sourceRevision;
    const policyChanged = policy && (policy.revision !== plan.policy.revision
      || policy.source !== plan.policy.source || policy.baseDemandMultiplier !== plan.policy.baseDemandMultiplier);
    const freshness = sourceChanged || policyChanged ? 'stale' : policy ? 'current' : 'unknown';
    res.json({ ...plan, freshness });
  }));
  app.delete('/api/transfer-plans/:id', route((req, res) => {
    const data = storage.read();
    const index = data.plans.findIndex(plan => plan.id === req.params.id);
    if (index === -1) return res.status(404).json({ error: 'План не найден.' });
    data.plans.splice(index, 1);
    storage.write(data);
    res.sendStatus(204);
  }));

  app.use(express.static(path.join(__dirname, 'public')));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Маршрут API не найден.' }));
  app.use((error, req, res, next) => {
    const status = error.status || 500;
    if (status === 500) console.error(error);
    const message = error.type === 'entity.parse.failed' ? 'Тело запроса должно быть корректным JSON.'
      : status === 413 ? 'Слишком большой запрос.'
      : status === 500 ? 'Ошибка чтения или сохранения данных. Проверьте сервер.' : error.message;
    res.status(status).json({ error: message });
  });
  return app;
}

if (require.main === module) {
  const port = process.env.PORT || 3001;
  createApp().listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Перемещения: http://localhost:${port}`));
}
module.exports = { createApp };
