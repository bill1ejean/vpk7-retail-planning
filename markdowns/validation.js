const { check, request } = require('../validation');
const { isDate } = require('../dates');

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function coefficient(value, label, max) {
  check(Number.isFinite(value) && value >= 0 && value <= max, `${label}: введите число от 0 до ${max}.`);
  return value;
}

function money(value, label) {
  check(Number.isSafeInteger(value) && value >= 0 && value <= 10000000,
    `${label}: введите целое число от 0 до 10 000 000 копеек.`);
  return value;
}

function discount(value, label) {
  coefficient(value, label, 100);
  const points = Math.round(value * 100);
  check(Math.abs(value * 100 - points) < 1e-8, `${label}: максимум два знака после запятой.`);
  return points / 100;
}

function productName(value) {
  check(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80,
    'Введите название товара (до 80 символов).');
  return value.trim();
}

function discountObservation(input) {
  check(isObject(input), 'Нужно передать данные прошлой акции.');
  const product = productName(input.product);
  const { endedOn } = input;
  check(isDate(endedOn), 'Укажите дату окончания акции в формате ГГГГ-ММ-ДД.');
  const discountPercent = discount(input.discountPercent, 'Скидка');
  check(discountPercent > 0, 'Укажите скидку больше 0%.');
  const regularDailySales = coefficient(input.regularDailySales, 'Продажи без скидки в день', 1000000);
  const discountedDailySales = coefficient(input.discountedDailySales, 'Продажи со скидкой в день', 1000000);
  check(regularDailySales > 0, 'Продажи без скидки должны быть больше нуля, иначе коэффициент не вычислить.');
  const demandMultiplier = coefficient(discountedDailySales / regularDailySales, 'Полученный коэффициент спроса', 100);
  return { product, endedOn, discountPercent, regularDailySales, discountedDailySales, demandMultiplier };
}

function calculation(input) {
  check(isObject(input), 'Нужно передать объект с параметрами расчёта.');
  const transferRequest = request(input);
  check(Array.isArray(input.rules) && input.rules.length >= 1 && input.rules.length <= 100,
    'Нужно передать настройки для 1–100 товаров.');
  const products = new Set();
  const rules = input.rules.map(rule => {
    check(isObject(rule), 'Настройки каждого товара должны быть объектом.');
    const product = productName(rule.product);
    check(!products.has(product), `Настройки товара «${product}» переданы несколько раз.`);
    products.add(product);
    const priceKopecks = money(rule.priceKopecks, 'Обычная цена');
    const wasteCostKopecks = money(rule.wasteCostKopecks, 'Стоимость списания');
    const maxDiscountPercent = discount(rule.maxDiscountPercent, 'Предельная скидка');
    check(Array.isArray(rule.discounts) && rule.discounts.length <= 20, 'Нужно передать до 20 вариантов скидки.');
    const seen = new Set([0]);
    const discounts = rule.discounts.map(option => {
      check(isObject(option), 'Каждый вариант скидки должен быть объектом.');
      const discountPercent = discount(option.discountPercent, 'Скидка');
      check(!seen.has(discountPercent), 'Скидки не должны повторяться; 0% добавляется автоматически.');
      seen.add(discountPercent);
      const demandMultiplier = coefficient(option.demandMultiplier, 'Коэффициент спроса со скидкой', 100);
      return { discountPercent, demandMultiplier };
    }).sort((a, b) => a.discountPercent - b.discountPercent);
    return { product, priceKopecks, wasteCostKopecks, maxDiscountPercent, discounts };
  });

  for (const product of transferRequest.products || []) {
    check(products.has(product), `Не заданы настройки товара «${product}».`);
  }
  return { transferRequest, rules };
}

function demandPolicy(input) {
  check(isObject(input), 'Нужно передать объект с коэффициентом базового спроса.');
  return coefficient(input.baseDemandMultiplier, 'Коэффициент базового спроса', 10);
}

module.exports = { calculation, demandPolicy, discountObservation, isObject };
