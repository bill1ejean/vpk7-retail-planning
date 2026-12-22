const test = require('node:test');
const assert = require('node:assert/strict');
const { averageDailySales, simulateSales, parseDate } = require('../src/business/common');
const { calculateTransferPlan } = require('../src/business/calculate-transfer-plan');
const { calculateMarkdownPlan } = require('../src/business/calculate-markdown-plan');
const { createDemoData } = require('../src/seed');

test('Нулевые дни включаются в средние продажи', () => {
  assert.equal(averageDailySales([{ storeId: 'A', productId: 'x', date: '2026-12-15', quantity: 14 }], 'A', 'x', '2026-12-16'), 1);
});

test('Несуществующие даты запрещены', () => {
  assert.throws(() => parseDate('2026-02-30'));
});

test('В день окончания срока продаж нет', () => {
  const result = simulateSales([{ id: '1', quantity: 20, expiresOn: '2026-12-16' }], 10, '2026-12-16', 1);
  assert.equal(result.batches[0].sold, 0);
});

test('Общий спрос не дублируется между партиями; FEFO', () => {
  const result = simulateSales([{ id: 'late', quantity: 10, expiresOn: '2026-12-20' }, { id: 'early', quantity: 10, expiresOn: '2026-12-18' }], 7, '2026-12-16', 1);
  assert.equal(result.batches.find(batch => batch.id === 'early').sold, 7);
  assert.equal(result.batches.find(batch => batch.id === 'late').sold, 0);
});

test('Дробный спрос не пропадает при ежедневном округлении', () => {
  const result = simulateSales([{ id: '1', quantity: 20, expiresOn: '2026-12-20' }], 0.5, '2026-12-16', 2);
  assert.equal(result.batches[0].sold, 1);
});

test('Перевозка ограничена общим лимитом, количество сохраняется, исходные данные не меняются', () => {
  const data = createDemoData();
  const before = JSON.stringify(data);
  const result = calculateTransferPlan({ asOfDate: data.demoDate, travelDays: 1, transferLimit: 3 }, data, data.policies);
  assert.equal(result.usedLimit, 3);
  assert.equal(result.stockAfterTransfers.reduce((sum, batch) => sum + batch.quantity, 0), data.batches.reduce((sum, batch) => sum + batch.quantity, 0));
  assert.equal(JSON.stringify(data), before);
});

test('Пример первой работы: перевезти 8, оставить 22, выбрать 35%', () => {
  const data = createDemoData();
  const transfers = calculateTransferPlan({ asOfDate: data.demoDate, travelDays: 1, transferLimit: 100 }, data, data.policies);
  assert.equal(transfers.transfers.find(item => item.productId === 'yogurt').quantity, 8);
  assert.equal(transfers.stockAfterTransfers.find(item => item.id === 'yogurt-A').quantity, 22);
  const markdowns = calculateMarkdownPlan(transfers, data, data.policies);
  const recommendation = markdowns.recommendations.find(item => item.storeId === 'A' && item.productId === 'yogurt');
  assert.equal(recommendation.best.discountPercent, 35);
  assert.equal(recommendation.best.netRevenueKopecks, 143000);
  assert.deepEqual(recommendation.variants.map(item => item.netRevenueKopecks).sort((a,b) => a-b), [88000, 131000, 143000]);
});
