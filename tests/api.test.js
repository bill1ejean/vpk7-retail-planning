const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createApp } = require('../server');

async function listen(app, t) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transfer-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = { source: 'markdowns', revision: 1, baseDemandMultiplier: 1, fail: false, bad: false };
  const external = express();
  external.get('/api/demand-policies', (req, res) => {
    if (state.fail) return res.status(503).json({ error: 'offline' });
    res.json(state.bad ? { revision: 1 } : state);
  });
  const policyUrl = await listen(external, t);
  const url = await listen(createApp({ dataDir: dir, policyUrl }), t);
  async function call(route, method = 'GET', body) {
    const response = await fetch(url + route, { method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  return { url, call, state, dir };
}

const request = { asOfDate: '2026-12-16', travelDays: 1, transferLimit: 100 };

test('Реальный HTTP: пример, расчёт, сохранение, история, неизменность исходного склада', async t => {
  const { call, dir } = await setup(t);
  assert.equal((await call('/api/data')).body.batches.length, 0);
  assert.equal((await call('/api/example', 'POST', {})).status, 200);
  const result = await call('/api/transfer-plans', 'POST', request);
  assert.equal(result.status, 201);
  assert.equal(result.body.transfers[0].quantity, 8);
  assert.equal((await call('/api/data')).body.batches[0].quantity, 30);
  assert.equal((await call('/api/transfer-plans')).body.length, 1);
  assert.equal((await call(`/api/transfer-plans/${result.body.id}`)).body.freshness, 'current');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'store.json'))).plans.length, 1);
});

test('Ошибки ввода: отрицательное количество, неверная дата, дробный лимит, дубль продаж', async t => {
  const { call } = await setup(t);
  assert.equal((await call('/api/batches', 'POST', { store: 'А', product: 'Йогурт', quantity: -1, expiresOn: '2026-12-18' })).status, 400);
  assert.equal((await call('/api/transfer-plans', 'POST', { ...request, asOfDate: '2026-02-30' })).status, 400);
  assert.equal((await call('/api/transfer-plans', 'POST', { ...request, transferLimit: 1.5 })).status, 400);
  const sale = { store: 'А', product: 'Йогурт', date: '2026-12-15', quantity: 5 };
  assert.equal((await call('/api/sales', 'POST', sale)).status, 201);
  assert.equal((await call('/api/sales', 'POST', sale)).status, 400);
  assert.equal((await call('/api/transfer-plans/missing')).status, 404);
});

test('Недоступный или некорректный внешний API: 502, плана нет', async t => {
  const { call, state } = await setup(t);
  await call('/api/example', 'POST', {});
  state.fail = true;
  assert.equal((await call('/api/transfer-plans', 'POST', request)).status, 502);
  state.fail = false;
  state.bad = true;
  assert.equal((await call('/api/transfer-plans', 'POST', request)).status, 502);
  state.bad = false;
  state.source = 'demo';
  assert.equal((await call('/api/transfer-plans', 'POST', request)).status, 502);
  assert.equal((await call('/api/transfer-plans')).body.length, 0);
});

test('История различает актуальный, устаревший и неподтверждённый план', async t => {
  const { call, state } = await setup(t);
  await call('/api/example', 'POST', {});
  const plan = (await call('/api/transfer-plans', 'POST', request)).body;
  const route = `/api/transfer-plans/${plan.id}`;
  state.fail = true;
  assert.equal((await call(route)).body.freshness, 'unknown');
  state.fail = false;
  state.revision++;
  assert.equal((await call(route)).body.freshness, 'stale');
  state.revision--;
  await call('/api/batches', 'POST', { store: 'А', product: 'Йогурт', quantity: 1, expiresOn: '2026-12-18' });
  state.fail = true;
  assert.equal((await call(route)).body.freshness, 'stale');
  assert.equal((await call(route)).body.input.batches.length, 1);
});

test('Удаление партии и плана, повторное удаление возвращает 404', async t => {
  const { call } = await setup(t);
  await call('/api/example', 'POST', {});
  const plan = (await call('/api/transfer-plans', 'POST', request)).body;
  assert.equal((await call('/api/batches/yogurt-1', 'DELETE')).status, 204);
  assert.equal((await call('/api/batches/yogurt-1', 'DELETE')).status, 404);
  assert.equal((await call(`/api/transfer-plans/${plan.id}`, 'DELETE')).status, 204);
  assert.equal((await call('/api/transfer-plans')).body.length, 0);
});
