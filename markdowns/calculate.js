const { addDays, daysBetween } = require('../dates');
const { dailyDemand } = require('../calculate');

function compareVariants(a, b) {
  return b.netRevenueKopecks - a.netRevenueKopecks
    || a.expectedWaste - b.expectedWaste || a.discountPercent - b.discountPercent;
}

function calculateVariant(lots, rule, option, baseDemand, asOfDate) {
  const priceKopecks = Math.round(rule.priceKopecks * (10000 - Math.round(option.discountPercent * 100)) / 10000);
  const forecast = baseDemand * option.demandMultiplier;
  const batches = lots.map(lot => ({ ...lot, expectedSales: 0, expectedWaste: lot.quantityAfterTransfers }));
  const horizon = Math.max(0, ...batches.map(lot => daysBetween(asOfDate, lot.expiresOn)));

  // Спрос один на магазин и товар. Расходуем партии с ближайшим сроком.
  for (let day = 0; day < horizon; day++) {
    const date = addDays(asOfDate, day);
    let demand = dailyDemand(forecast, day);
    for (const batch of batches) {
      if (demand === 0) break;
      if (date < batch.availableOn || date >= batch.expiresOn) continue;
      const sold = Math.min(batch.expectedWaste, demand);
      batch.expectedSales += sold;
      batch.expectedWaste -= sold;
      demand -= sold;
    }
  }

  const expectedSales = batches.reduce((sum, batch) => sum + batch.expectedSales, 0);
  const expectedWaste = batches.reduce((sum, batch) => sum + batch.expectedWaste, 0);
  const revenueKopecks = priceKopecks * expectedSales;
  const wasteCostKopecks = rule.wasteCostKopecks * expectedWaste;
  return { discountPercent: option.discountPercent, demandMultiplier: option.demandMultiplier,
    priceKopecks, expectedSales, expectedWaste, revenueKopecks, wasteCostKopecks,
    netRevenueKopecks: revenueKopecks - wasteCostKopecks, batches };
}

function pairKey({ store, product }) {
  return JSON.stringify([store, product]);
}

function calculateMarkdowns(transferPlan, rules) {
  const groups = new Map();
  for (const lot of transferPlan.stockForecasts) {
    if (lot.quantityAfterTransfers === 0) continue;
    const key = pairKey(lot);
    if (!groups.has(key)) groups.set(key, []);
    // Не переносим прогноз продаж при полной цене в сценарии со скидками.
    const { sourceBatchId, expiresOn, availableOn, quantityAfterTransfers } = lot;
    groups.get(key).push({ sourceBatchId, expiresOn, availableOn, quantityAfterTransfers });
  }
  const rulesByProduct = new Map(rules.map(rule => [rule.product, rule]));

  return transferPlan.demandForecasts.filter(demand => groups.has(pairKey(demand))).map(demand => {
    const { store, product, dailyDemand: baseDemand } = demand;
    const lots = groups.get(pairKey(demand));
    lots.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.sourceBatchId.localeCompare(b.sourceBatchId));
    const rule = rulesByProduct.get(product);
    const options = [{ discountPercent: 0, demandMultiplier: 1 }, ...rule.discounts]
      .filter(option => option.discountPercent <= rule.maxDiscountPercent);
    const variants = options.map(option => calculateVariant(lots, rule, option, baseDemand, transferPlan.request.asOfDate));
    const recommendedDiscountPercent = [...variants].sort(compareVariants)[0].discountPercent;
    const quantityAfterTransfers = lots.reduce((sum, lot) => sum + lot.quantityAfterTransfers, 0);
    return { store, product, baseDemand, quantityAfterTransfers, recommendedDiscountPercent, variants };
  });
}

module.exports = { calculateMarkdowns, pairKey };
