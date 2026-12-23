const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const validate = require('./validation');
const { calculateMarkdowns } = require('./calculate');
const { openMarkdownStorage } = require('./storage');
const { fetchTransfer, validatePlan } = require('./transfer-client');

function createMarkdownApp(options = {}) {
  const app = express();
  const storage = openMarkdownStorage(options.dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const transferUrl = options.transferUrl || process.env.TRANSFERS_URL || 'http://127.0.0.1:3001';
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '200kb' }));
  const route = handler => (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch(next);

  function policy({ revision, baseDemandMultiplier }) {
    return { source: 'markdowns', revision, baseDemandMultiplier };
  }

  app.get('/api/info', (req, res) => res.json({ service: 'markdowns', exampleDate: '2026-12-16' }));
  app.get('/api/demand-policies', (req, res) => res.json(policy(storage.read())));
  app.put('/api/demand-policies', route((req, res) => {
    const multiplier = validate.demandPolicy(req.body);
    const data = storage.read();
    if (multiplier !== data.baseDemandMultiplier) {
      data.baseDemandMultiplier = multiplier;
      data.revision++;
      storage.write(data);
    }
    res.json(policy(data));
  }));

  app.get('/api/discount-observations', route((req, res) => {
    const observations = storage.read().discountObservations ?? [];
    res.json(observations.reverse().sort((a, b) => b.endedOn.localeCompare(a.endedOn)));
  }));

  app.post('/api/discount-observations', route((req, res) => {
    const observation = validate.discountObservation(req.body);
    const data = storage.read();
    data.discountObservations ??= [];
    if (data.discountObservations.length >= 1000) {
      return res.status(409).json({ error: 'В справочнике уже 1000 записей. Удалите ненужные.' });
    }
    const saved = { id: randomUUID(), ...observation };
    data.discountObservations.push(saved);
    storage.write(data);
    res.status(201).json(saved);
  }));

  app.delete('/api/discount-observations/:id', route((req, res) => {
    const data = storage.read();
    const index = data.discountObservations?.findIndex(observation => observation.id === req.params.id) ?? -1;
    if (index === -1) return res.status(404).json({ error: 'Запись о скидке не найдена.' });
    data.discountObservations.splice(index, 1);
    storage.write(data);
    res.sendStatus(204);
  }));

  app.post('/api/markdown-plans', route(async (req, res) => {
    const { transferRequest, rules } = validate.calculation(req.body);
    const initial = storage.read();
    if (initial.plans.length >= 100) return res.status(409).json({ error: 'Сохранено 100 планов. Удалите лишние из истории.' });
    const upstream = await fetchTransfer(transferUrl, '/api/transfer-plans', transferRequest);
    validatePlan(upstream, transferRequest);
    if (upstream.policy.source !== 'markdowns') {
      return res.status(502).json({ error: 'Перемещения используют демонстрационные настройки. Запустите их с адресом сервиса уценки.' });
    }
    const latest = storage.read();
    if (initial.revision !== latest.revision || upstream.policy.revision !== latest.revision
      || upstream.policy.baseDemandMultiplier !== latest.baseDemandMultiplier) {
      return res.status(409).json({ error: 'Настройки спроса изменились или сервисы подключены к разным настройкам. Повторите расчёт.' });
    }
    if (latest.plans.length >= 100) return res.status(409).json({ error: 'Сохранено 100 планов. Удалите лишние из истории.' });

    const productsWithStock = new Set(upstream.stockForecasts.filter(row => row.quantityAfterTransfers > 0).map(row => row.product));
    const missing = [...productsWithStock].filter(product => !rules.some(rule => rule.product === product));
    if (missing.length > 0) return res.status(400).json({ error: `Не заданы настройки для товаров: ${missing.join(', ')}.` });
    if (productsWithStock.size === 0) return res.status(400).json({ error: 'Для выбранных магазинов и товаров нет остатков для расчёта.' });

    const plan = {
      id: randomUUID(), createdAt: new Date().toISOString(), approvedAt: null,
      request: transferRequest, rules, transferPlanId: upstream.id,
      transferSourceRevision: upstream.sourceRevision, policy: policy(latest),
      recommendations: calculateMarkdowns(upstream, rules)
    };
    latest.plans.push(plan);
    storage.write(latest);
    res.status(201).json(plan);
  }));

  app.get('/api/markdown-plans', route((req, res) => {
    const data = storage.read();
    res.json(data.plans.map(({ id, createdAt, approvedAt, request, policy }) => ({
      id, createdAt, approvedAt, asOfDate: request.asOfDate, products: request.products || [],
      policyChanged: policy.revision !== data.revision
    })).reverse());
  }));

  async function freshness(plan) {
    if (plan.policy.revision !== storage.read().revision) return 'stale';
    let transfer;
    try {
      transfer = await fetchTransfer(transferUrl, `/api/transfer-plans/${encodeURIComponent(plan.transferPlanId)}`);
    } catch {
      return storage.read().revision !== plan.policy.revision ? 'stale' : 'unknown';
    }
    if (plan.policy.revision !== storage.read().revision || transfer === null || transfer?.freshness === 'stale') return 'stale';
    return transfer?.freshness === 'current' && transfer.id === plan.transferPlanId
      && transfer.sourceRevision === plan.transferSourceRevision ? 'current' : 'unknown';
  }

  app.get('/api/markdown-plans/:id', route(async (req, res) => {
    const plan = storage.read().plans.find(item => item.id === req.params.id);
    if (!plan) return res.status(404).json({ error: 'План уценки не найден.' });
    res.json({ ...plan, freshness: await freshness(plan) });
  }));

  app.post('/api/markdown-plans/:id/approve', route(async (req, res) => {
    const plan = storage.read().plans.find(item => item.id === req.params.id);
    if (!plan) return res.status(404).json({ error: 'План уценки не найден.' });
    if (plan.approvedAt) return res.json(plan);
    const status = await freshness(plan);
    const data = storage.read();
    const current = data.plans.find(item => item.id === plan.id);
    if (!current) return res.status(404).json({ error: 'План уценки не найден.' });
    if (current.approvedAt) return res.json(current);
    if (status === 'stale' || current.policy.revision !== data.revision) {
      return res.status(409).json({ error: 'Данные изменились. Пересчитайте план перед утверждением.' });
    }
    if (status !== 'current') return res.status(502).json({ error: 'Не удалось подтвердить актуальность плана перемещений.' });
    current.approvedAt = new Date().toISOString();
    storage.write(data);
    res.json(current);
  }));

  app.delete('/api/markdown-plans/:id', route((req, res) => {
    const data = storage.read();
    const index = data.plans.findIndex(item => item.id === req.params.id);
    if (index === -1) return res.status(404).json({ error: 'План уценки не найден.' });
    data.plans.splice(index, 1);
    storage.write(data);
    res.sendStatus(204);
  }));

  app.get('/style.css', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'style.css')));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use((req, res) => res.status(404).json({ error: 'Маршрут не найден.' }));
  app.use((error, req, res, next) => {
    const status = error.status || 500;
    if (status === 500) console.error(error);
    const message = status === 500 ? 'Ошибка чтения или сохранения данных.'
      : status === 413 ? 'Слишком большой запрос.'
      : error.type === 'entity.parse.failed' ? 'Тело запроса должно быть корректным JSON.' : error.message;
    res.status(status).json({ error: message });
  });
  return app;
}

if (require.main === module) {
  const port = process.env.PORT || 3002;
  createMarkdownApp().listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Уценка: http://localhost:${port}`));
}

module.exports = { createMarkdownApp };
