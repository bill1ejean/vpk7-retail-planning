const { isDate } = require('./dates');

function check(condition, message) {
  if (!condition) {
    const error = new Error(message);
    error.status = 400;
    throw error;
  }
}

function text(value, label) {
  check(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80,
    `${label}: введите от 1 до 80 символов.`);
  return value.trim();
}

function integer(value, label, min = 0, max = 1000000) {
  check(Number.isSafeInteger(value) && value >= min && value <= max,
    `${label}: требуется целое число от ${min} до ${max}.`);
  return value;
}

function date(value, label) {
  check(isDate(value), `${label}: нужна существующая дата в формате ГГГГ-ММ-ДД.`);
  return value;
}

function batch(input) {
  return {
    store: text(input.store, 'Магазин'), product: text(input.product, 'Товар'),
    quantity: integer(input.quantity, 'Количество', 1),
    expiresOn: date(input.expiresOn, 'Срок годности')
  };
}

function sale(input) {
  return {
    store: text(input.store, 'Магазин'), product: text(input.product, 'Товар'),
    quantity: integer(input.quantity, 'Продажи'), date: date(input.date, 'Дата продажи')
  };
}

function request(input) {
  const result = {
    asOfDate: date(input.asOfDate, 'Дата расчёта'),
    travelDays: integer(input.travelDays, 'Срок перевозки', 0, 30),
    transferLimit: integer(input.transferLimit, 'Общий лимит')
  };
  for (const field of ['stores', 'products']) {
    if (input[field] !== undefined) {
      check(Array.isArray(input[field]) && input[field].length <= 200, `${field}: нужен массив названий.`);
      result[field] = [...new Set(input[field].map(value => text(value, field)))];
    }
  }
  return result;
}

module.exports = { check, batch, sale, request };
