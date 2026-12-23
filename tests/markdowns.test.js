const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createApp } = require('../server');
const { createMarkdownApp } = require('../markdowns/server');
const { calculateMarkdowns } = require('../markdowns/calculate');

const rule = { product: 'Йогурт', priceKopecks: 10000, wasteCostKopecks: 1000, maxDiscountPercent: 35,
  discounts: [{ discountPercent: 20, demandMultiplier: 1.7 }, { discountPercent: 35, demandMultiplier: 2.2 }] };
const request = { asOfDate: '2026-12-16', travelDays: 1, transferLimit: 100, rules: [rule] };

async function listen(app, t) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function testDirectory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markdowns-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function call(base, route, method = 'GET', body) {
  const response = await fetch(base + route, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

test('Уценка и перемещения обмениваются данными: 22 упаковки, скидка 35%, результат 1430 ₽', async t => {
  const dir = testDirectory(t);
  const host = express();
  const transfers = await listen(host, t);
  const markdowns = await listen(createMarkdownApp({ dataDir: dir, transferUrl: transfers }), t);
  host.use(createApp({ dataDir: dir, policyUrl: markdowns }));
  assert.equal((await fetch(`${markdowns}/`)).status, 200);
  assert.match(await (await fetch(`${markdowns}/style.css`)).text(), /font-family/);
  assert.equal((await call(transfers, '/api/example', 'POST', {})).status, 200);
  assert.deepEqual((await call(markdowns, '/api/demand-policies')).body,
    { source: 'markdowns', revision: 1, baseDemandMultiplier: 1 });

  const result = await call(markdowns, '/api/markdown-plans', 'POST', request);
  assert.equal(result.status, 201, result.body.error);
  const { id, transferPlanId, recommendations } = result.body;
  const source = recommendations.find(row => row.store === 'А');
  const receiver = recommendations.find(row => row.store === 'Б');
  assert.equal(source.quantityAfterTransfers, 22);
  assert.equal(source.recommendedDiscountPercent, 35);
  assert.deepEqual(source.variants.map(row => [row.expectedSales, row.expectedWaste, row.netRevenueKopecks]),
    [[10, 12, 88000], [17, 5, 131000], [22, 0, 143000]]);
  assert.equal(receiver.quantityAfterTransfers, 8);
  assert.equal(receiver.recommendedDiscountPercent, 0);
  const original = (await call(transfers, `/api/transfer-plans/${transferPlanId}`)).body;
  assert.equal(original.policy.source, 'markdowns');
  assert.equal(original.transfers[0].quantity, 8);
  assert.equal((await call(transfers, '/api/data')).body.batches[0].quantity, 30);

  const route = `/api/markdown-plans/${id}`;
  assert.equal((await call(markdowns, route)).body.freshness, 'current');
  const approval = await call(markdowns, `${route}/approve`, 'POST');
  assert.equal(approval.status, 200);
  assert.ok(approval.body.approvedAt);

  const second = await call(markdowns, '/api/markdown-plans', 'POST', request);
  const secondRoute = `/api/markdown-plans/${second.body.id}`;
  await call(transfers, '/api/batches', 'POST', { store: 'А', product: 'Йогурт', quantity: 1, expiresOn: '2026-12-18' });
  assert.equal((await call(markdowns, secondRoute)).body.freshness, 'stale');
  assert.equal((await call(markdowns, `${secondRoute}/approve`, 'POST')).status, 409);

  const settings = await call(markdowns, '/api/demand-policies', 'PUT', { baseDemandMultiplier: 0.5 });
  assert.deepEqual(settings.body, { source: 'markdowns', revision: 2, baseDemandMultiplier: 0.5 });
  const changed = await call(markdowns, '/api/markdown-plans', 'POST', request);
  assert.equal(changed.status, 201);
  assert.equal(changed.body.recommendations.find(row => row.store === 'А').baseDemand, 2.5);
  assert.equal((await call(markdowns, secondRoute, 'DELETE')).status, 204);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'markdowns.json'), 'utf8')).plans.length, 2);
});

test('Валидация выполняется до HTTP-вызова, при плохом ответе план не сохраняется', async t => {
  const dir = testDirectory(t);
  const host = express();
  let calls = 0;
  host.post('/api/transfer-plans', (req, res) => {
    calls++;
    res.json({ stockForecasts: [], demandForecasts: [] });
  });
  const transfers = await listen(host, t);
  const markdowns = await listen(createMarkdownApp({ dataDir: dir, transferUrl: transfers }), t);
  assert.equal((await call(markdowns, '/api/markdown-plans', 'POST', { ...request, asOfDate: '2026-02-30' })).status, 400);
  assert.equal((await call(markdowns, '/api/markdown-plans', 'POST', { ...request, products: ['Кефир'] })).status, 400);
  assert.equal((await call(markdowns, '/api/demand-policies', 'PUT', { baseDemandMultiplier: -1 })).status, 400);
  assert.equal(calls, 0);
  assert.equal((await call(markdowns, '/api/markdown-plans', 'POST', request)).status, 502);
  assert.equal(calls, 1);
  assert.deepEqual((await call(markdowns, '/api/markdown-plans')).body, []);
});

test('Справочник акций сохраняется в старом хранилище и не меняет ревизию спроса', async t => {
  const dir = testDirectory(t);
  fs.writeFileSync(path.join(dir, 'markdowns.json'), JSON.stringify({ revision: 7, baseDemandMultiplier: 1, plans: [] }));
  const app = await listen(createMarkdownApp({ dataDir: dir }), t);
  const route = '/api/discount-observations';
  const observation = { product: 'Йогурт', endedOn: '2026-12-12', discountPercent: 20,
    regularDailySales: 5, discountedDailySales: 8.5 };
  assert.deepEqual((await call(app, route)).body, []);
  assert.equal((await call(app, route, 'POST', { ...observation, regularDailySales: 0 })).status, 400);
  assert.equal((await call(app, route, 'POST', { ...observation, endedOn: '2026-02-30' })).status, 400);
  const saved = await call(app, route, 'POST', observation);
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body, { id: saved.body.id, ...observation, demandMultiplier: 1.7 });
  const restarted = await listen(createMarkdownApp({ dataDir: dir }), t);
  assert.deepEqual((await call(restarted, route)).body, [saved.body]);
  assert.equal((await call(restarted, '/api/demand-policies')).body.revision, 7);
  assert.equal((await call(restarted, `${route}/${saved.body.id}`, 'DELETE')).status, 204);
  assert.deepEqual((await call(restarted, route)).body, []);
});

test('Спрос общий на партии; FEFO, срок и дата прибытия соблюдаются', () => {
  const lot = (sourceBatchId, availableOn, expiresOn) => ({ sourceBatchId, store: 'А', product: 'Йогурт',
    quantityAfterTransfers: 4, availableOn, expiresOn });
  const plan = { request,
    demandForecasts: [{ store: 'А', product: 'Йогурт', dailyDemand: 2 }],
    stockForecasts: [lot('early', '2026-12-16', '2026-12-17'), lot('later', '2026-12-16', '2026-12-18'),
      lot('arrival', '2026-12-17', '2026-12-17')] };
  const [result] = calculateMarkdowns(plan, [{ ...rule, maxDiscountPercent: 0 }]);
  assert.deepEqual(result.variants.map(row => row.discountPercent), [0]);
  assert.deepEqual(Object.fromEntries(result.variants[0].batches.map(row => [row.sourceBatchId, row.expectedSales])),
    { early: 2, later: 2, arrival: 0 });
  assert.equal(result.variants[0].expectedWaste, 8);
});

test('При равном результате сначала выбирается меньшее списание, затем меньшая скидка', () => {
  const plan = { request,
    demandForecasts: [{ store: 'А', product: 'Йогурт', dailyDemand: 1 }],
    stockForecasts: [{ sourceBatchId: 'lot', store: 'А', product: 'Йогурт', quantityAfterTransfers: 4,
      availableOn: '2026-12-16', expiresOn: '2026-12-17' }] };
  const [result] = calculateMarkdowns(plan, [{ ...rule, wasteCostKopecks: 0, maxDiscountPercent: 75,
    discounts: [{ discountPercent: 50, demandMultiplier: 2 }, { discountPercent: 75, demandMultiplier: 4 }] }]);
  assert.equal(result.recommendedDiscountPercent, 75);
  const [noDemand] = calculateMarkdowns({ ...plan, demandForecasts: [{ ...plan.demandForecasts[0], dailyDemand: 0 }] }, [rule]);
  assert.equal(noDemand.recommendedDiscountPercent, 0);
});
