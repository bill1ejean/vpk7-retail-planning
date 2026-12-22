const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createApp } = require('../src/server');

async function listen(app) {
  return new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('Полная интеграция: GET настроек → POST перемещений → уценка, вход и утверждение', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vpk7-test-'));
  const transfersHost = express();
  const markdownsHost = express();
  const transfers = await listen(transfersHost);
  const markdowns = await listen(markdownsHost);
  t.after(() => {
    for (const { server } of [transfers, markdowns]) { server.closeAllConnections(); server.close(); }
  });
  transfersHost.use(createApp('transfers', { storageDirectory: directory, markdownsUrl: markdowns.url }));
  markdownsHost.use(createApp('markdowns', { storageDirectory: directory, transfersUrl: transfers.url }));

  const result = await fetch(`${markdowns.url}/api/markdown-plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ asOfDate: '2026-12-16', travelDays: 1, transferLimit: 100 }) });
  assert.equal(result.status, 201);
  const plan = await result.json();
  assert.equal(plan.recommendations.find(item => item.storeId === 'A' && item.productId === 'yogurt').best.netRevenueKopecks, 143000);
  assert.equal((await fetch(`${markdowns.url}/api/plans`)).status, 401);
  const login = await fetch(`${markdowns.url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'student', password: 'exam-demo' }) });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const approval = await fetch(`${markdowns.url}/api/plans/${plan.id}/approve`, { method: 'POST', headers, body: '{}' });
  assert.equal(approval.status, 200);
  assert.equal((await approval.json()).status, 'approved');
  const history = await (await fetch(`${markdowns.url}/api/plans`, { headers })).json();
  assert.equal(history.length, 1);
  assert.equal(history[0].stale, false);
  const policyResponse = await fetch(`${markdowns.url}/api/demand-policies`);
  const { policies } = await policyResponse.json();
  policies[0].baseDemandMultiplier = 1.5;
  const update = await fetch(`${markdowns.url}/api/demand-policies`, { method: 'PUT', headers, body: JSON.stringify({ policies }) });
  assert.equal(update.status, 200);
  const staleApproval = await fetch(`${markdowns.url}/api/plans/${plan.id}/approve`, { method: 'POST', headers, body: '{}' });
  assert.equal(staleApproval.status, 409);
  const changedPlan = await (await fetch(`${transfers.url}/api/transfer-plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ asOfDate: '2026-12-16' }) })).json();
  assert.equal(changedPlan.demandForecasts.find(item => item.storeId === 'A' && item.productId === 'yogurt').dailyDemand, 7.5);
  assert.ok(fs.existsSync(path.join(directory, 'transfers.json')));
  assert.ok(fs.existsSync(path.join(directory, 'markdowns.json')));
});

test('Недоступность соседа даёт 502, а не фиктивный план', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vpk7-unavailable-'));
  const host = await listen(createApp('transfers', { storageDirectory: directory, markdownsUrl: 'http://127.0.0.1:1' }));
  t.after(() => { host.server.closeAllConnections(); host.server.close(); });
  const result = await fetch(`${host.url}/api/transfer-plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ asOfDate: '2026-12-16' }) });
  assert.equal(result.status, 502);
  assert.match((await result.json()).error, /Второй сервис/);
});

test('Ошибочный JSON возвращает 400, неизвестный маршрут — 404', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vpk7-invalid-'));
  const host = await listen(createApp('markdowns', { storageDirectory: directory }));
  t.after(() => { host.server.closeAllConnections(); host.server.close(); });
  assert.equal((await fetch(`${host.url}/does-not-exist`)).status, 404);
  assert.equal((await fetch(`${host.url}/api/markdown-plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' })).status, 400);
  assert.equal((await fetch(`${host.url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"username":"student","password":"wrong"}' })).status, 401);
});

test('Облачный режим требует входа и проверяет дату до вызова перемещений', async t => {
  const key = 'integration-test-key';
  const originalKey = process.env.SERVICE_API_KEY;
  process.env.SERVICE_API_KEY = key;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vpk7-cloud-'));
  const transfersHost = express();
  const markdownsHost = express();
  const transfers = await listen(transfersHost);
  const markdowns = await listen(markdownsHost);
  t.after(() => {
    if (originalKey === undefined) delete process.env.SERVICE_API_KEY;
    else process.env.SERVICE_API_KEY = originalKey;
    for (const { server } of [transfers, markdowns]) { server.closeAllConnections(); server.close(); }
  });
  transfersHost.use(createApp('transfers', { storageDirectory: directory, markdownsUrl: markdowns.url }));
  markdownsHost.use(createApp('markdowns', { storageDirectory: directory, transfersUrl: transfers.url }));

  const date = { asOfDate: '2026-12-16' };
  function post(url, body, token) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  }
  const url = `${markdowns.url}/api/markdown-plans`;
  assert.equal((await post(url, date)).status, 401);
  assert.equal((await post(`${transfers.url}/api/transfer-plans`, date)).status, 401);
  const { token } = await (await post(`${markdowns.url}/api/login`, { username: 'student', password: 'exam-demo' })).json();
  const invalid = await post(url, { asOfDate: '2026-02-30' }, token);
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: 'Несуществующая дата' });
  const result = await post(url, date, token);
  assert.equal(result.status, 201);
  const plan = await result.json();
  assert.equal(plan.recommendations.find(item => item.storeId === 'A' && item.productId === 'yogurt').best.discountPercent, 35);
});
