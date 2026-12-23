const { isDate, daysBetween } = require('../dates');
const { isObject } = require('./validation');
const { pairKey } = require('./calculate');

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function fetchTransfer(baseUrl, route, request) {
  const options = { signal: AbortSignal.timeout(5000), redirect: 'error' };
  if (request) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(request);
  }
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}${route}`, options);
    if (!request && response.status === 404) return null;
    const data = await response.json();
    if (response.ok && isObject(data)) return data;
    if (request && [400, 409].includes(response.status) && typeof data?.error === 'string') {
      throw httpError(response.status, `Перемещения: ${data.error}`);
    }
    throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    if (error.status) throw error;
    throw httpError(502, 'Не удалось получить данные перемещений. Проверьте соседний сервис и повторите запрос.');
  }
}

function validatePlan(plan, request) {
  function requireField(condition) {
    if (!condition) throw httpError(502, 'Сервис перемещений вернул некорректный план.');
  }
  requireField(isObject(plan) && typeof plan.id === 'string' && plan.id.length > 0
    && Number.isSafeInteger(plan.sourceRevision) && plan.sourceRevision >= 0
    && plan.request?.asOfDate === request.asOfDate && plan.request.travelDays === request.travelDays
    && plan.request.transferLimit === request.transferLimit
    && Number.isSafeInteger(plan.policy?.revision) && plan.policy.revision >= 0
    && Number.isFinite(plan.policy.baseDemandMultiplier)
    && plan.policy.baseDemandMultiplier >= 0 && plan.policy.baseDemandMultiplier <= 10
    && ['demo', 'markdowns'].includes(plan.policy.source)
    && Array.isArray(plan.stockForecasts) && Array.isArray(plan.demandForecasts));

  const validName = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
  const keys = new Set();
  for (const row of plan.demandForecasts) {
    requireField(isObject(row) && validName(row.store) && validName(row.product)
      && Number.isFinite(row.dailyDemand) && row.dailyDemand >= 0 && row.dailyDemand <= 10000000);
    const key = pairKey(row);
    requireField(!keys.has(key));
    keys.add(key);
  }

  let totalQuantity = 0;
  for (const row of plan.stockForecasts) {
    requireField(isObject(row) && typeof row.sourceBatchId === 'string' && row.sourceBatchId.length > 0
      && keys.has(pairKey(row)) && isDate(row.availableOn) && row.availableOn >= request.asOfDate
      && isDate(row.expiresOn) && daysBetween(request.asOfDate, row.expiresOn) <= 366
      && Number.isSafeInteger(row.quantityAfterTransfers) && row.quantityAfterTransfers >= 0);
    totalQuantity += row.quantityAfterTransfers;
  }
  requireField(totalQuantity <= 100000000); // До 100 исходных партий, до 1 000 000 штук в каждой.
}

module.exports = { fetchTransfer, validatePlan };
