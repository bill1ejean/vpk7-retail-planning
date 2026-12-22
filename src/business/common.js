const DAY = 24 * 60 * 60 * 1000;

function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Дата должна иметь формат YYYY-MM-DD');
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error('Несуществующая дата');
  }
  return time;
}

function addDays(date, count) {
  return new Date(parseDate(date) + count * DAY).toISOString().slice(0, 10);
}

function daysBetween(start, end) {
  return (parseDate(end) - parseDate(start)) / DAY;
}

function requireNumber(value, name, { min = 0, max = Infinity, integer = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`Недопустимое значение ${name}`);
  }
}

function averageDailySales(sales, storeId, productId, asOfDate, windowDays = 14) {
  const startDate = addDays(asOfDate, -windowDays);
  const quantity = sales
    .filter(sale => sale.storeId === storeId && sale.productId === productId && sale.date >= startDate && sale.date < asOfDate)
    .reduce((sum, sale) => sum + sale.quantity, 0);
  // Делим на ВСЕ календарные дни, а не только на дни с продажами.
  return quantity / windowDays;
}

// Единый прогноз для всех партий товара: спрос нельзя считать отдельно для каждой партии.
function simulateSales(batches, dailyDemand, asOfDate, horizonDays) {
  const stock = batches.map(batch => ({ ...batch, remaining: batch.quantity, sold: 0 }));
  stock.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.id.localeCompare(b.id));
  const unmetByDay = [];
  for (let day = 0; day < horizonDays; day++) {
    const date = addDays(asOfDate, day);
    let demand = Math.floor(dailyDemand * (day + 1) + 1e-9) - Math.floor(dailyDemand * day + 1e-9);
    for (const batch of stock) {
      if (batch.expiresOn <= date || (batch.availableOn && batch.availableOn > date)) continue;
      const sold = Math.min(batch.remaining, demand);
      batch.remaining -= sold;
      batch.sold += sold;
      demand -= sold;
    }
    unmetByDay.push(demand);
  }
  return { batches: stock, unmetByDay };
}

module.exports = { parseDate, addDays, daysBetween, requireNumber, averageDailySales, simulateSales };
