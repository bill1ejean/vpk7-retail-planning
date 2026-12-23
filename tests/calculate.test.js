const test = require('node:test');
const assert = require('node:assert/strict');
const { calculate, dailyDemand } = require('../calculate');
const { example } = require('../example');
const { isDate } = require('../dates');

const request = { asOfDate: '2026-12-16', travelDays: 1, transferLimit: 100 };
const policy = { source: 'markdowns', revision: 1, baseDemandMultiplier: 1 };
function data() { return { ...example(), revision: 1 }; }

test('Пример первой практики: перевозим 8, в А остаётся 22 до продаж, списание 12', () => {
  const input = data();
  const copy = JSON.stringify(input);
  const plan = calculate(input, request, policy);
  assert.equal(plan.transfers.length, 1);
  assert.equal(plan.transfers[0].quantity, 8);
  assert.equal(plan.transfers[0].receiverDemand, 8);
  assert.equal(plan.transfers[0].surplus, 20);
  assert.equal(plan.transfers[0].arrivalDate, '2026-12-17');
  const a = plan.stockForecasts.find(row => row.store === 'А');
  const b = plan.stockForecasts.find(row => row.store === 'Б');
  assert.deepEqual([a.quantityAfterTransfers, a.expectedSales, a.expectedWaste], [22, 10, 12]);
  assert.deepEqual([b.quantityAfterTransfers, b.expectedSales, b.expectedWaste], [8, 8, 0]);
  assert.equal(JSON.stringify(input), copy, 'Исходные данные не должны изменяться');
});

test('14 предыдущих дней: нули включены, текущий день исключён', () => {
  const input = data();
  input.sales = [
    { store: 'А', product: 'Йогурт', date: '2026-12-02', quantity: 14 },
    { store: 'А', product: 'Йогурт', date: '2026-12-01', quantity: 1000 },
    { store: 'А', product: 'Йогурт', date: '2026-12-16', quantity: 1000 }
  ];
  const demand = calculate(input, request, policy).demandForecasts[0];
  assert.equal(demand.totalSold, 14);
  assert.equal(demand.dailyDemand, 1);
});

test('Дробный спрос округляется накопительно', () => {
  assert.deepEqual([0, 1, 2, 3].map(day => dailyDemand(0.5, day)), [0, 1, 0, 1]);
});

test('Прибытие в день истечения срока не допускает перевозку', () => {
  const plan = calculate(data(), { ...request, travelDays: 2 }, policy);
  assert.equal(plan.transfers.length, 0);
});

test('Общий лимит применяется ко всем рекомендациям вместе', () => {
  const input = data();
  input.batches.push({ ...input.batches[0], id: 'second', quantity: 40 });
  const plan = calculate(input, { ...request, transferLimit: 6 }, policy);
  assert.equal(plan.usedLimit, 6);
  assert.equal(plan.transfers.reduce((sum, row) => sum + row.quantity, 0), 6);
});

test('Нулевой лимит даёт корректный план без перевозок', () => {
  assert.equal(calculate(data(), { ...request, transferLimit: 0 }, policy).transfers.length, 0);
});

test('FEFO: спрос общий для нескольких партий, ближайший срок расходуется первым', () => {
  const input = data();
  input.batches = [
    { id: 'later', store: 'А', product: 'Йогурт', quantity: 10, expiresOn: '2026-12-19' },
    { id: 'early', store: 'А', product: 'Йогурт', quantity: 10, expiresOn: '2026-12-17' }
  ];
  const plan = calculate(input, { ...request, transferLimit: 0 }, policy);
  assert.equal(plan.before.find(row => row.sourceBatchId === 'early').expectedSales, 5);
  assert.equal(plan.before.reduce((sum, row) => sum + row.expectedSales, 0), 15);
});

test('Истёкшая партия не продаётся и не перевозится', () => {
  const input = data();
  input.batches[0].expiresOn = request.asOfDate;
  const plan = calculate(input, request, policy);
  assert.equal(plan.transfers.length, 0);
  assert.equal(plan.stockForecasts[0].expectedSales, 0);
  assert.equal(plan.stockForecasts[0].expectedWaste, 30);
});

test('У получателя сначала учитывается его собственный запас', () => {
  const input = data();
  input.batches.push({ id: 'b-stock', store: 'Б', product: 'Йогурт', quantity: 16, expiresOn: '2026-12-18' });
  assert.equal(calculate(input, request, policy).transfers.length, 0);
});

test('Получатель с большим незакрытым спросом получает приоритет', () => {
  const input = data();
  input.sales.push(...input.sales.filter(row => row.store === 'Б').map(row => ({ ...row, store: 'В', quantity: 12 })));
  const plan = calculate(input, { ...request, transferLimit: 10 }, policy);
  assert.equal(plan.transfers[0].toStore, 'В');
  assert.equal(plan.transfers[0].quantity, 10);
});

test('Коэффициент внешнего API меняет прогноз, нулевой коэффициент не подменяется единицей', () => {
  const plan = calculate(data(), request, { ...policy, baseDemandMultiplier: 0 });
  assert.equal(plan.transfers.length, 0);
  assert.equal(plan.stockForecasts[0].expectedWaste, 30);
  assert.ok(plan.demandForecasts.every(row => row.dailyDemand === 0));
});

test('Баланс количества и отсутствие повторного использования спроса', () => {
  const input = data();
  input.batches.push({ ...input.batches[0], id: 'other', quantity: 20 });
  const plan = calculate(input, request, policy);
  assert.equal(plan.transfers.reduce((sum, row) => sum + row.quantity, 0), 8);
  assert.equal(plan.stockForecasts.reduce((sum, row) => sum + row.quantityAfterTransfers, 0), 50);
  for (const row of plan.stockForecasts) {
    assert.equal(row.quantityAfterTransfers, row.expectedSales + row.expectedWaste);
  }
});

test('Фильтр магазинов исключает перевозки за выбранную область', () => {
  const plan = calculate(data(), { ...request, stores: ['А'] }, policy);
  assert.equal(plan.transfers.length, 0);
  assert.equal(plan.demandForecasts.length, 1);
});

test('Несуществующие календарные даты отклоняются', () => {
  assert.equal(isDate('2026-02-30'), false);
  assert.equal(isDate('2026-12-16'), true);
});
