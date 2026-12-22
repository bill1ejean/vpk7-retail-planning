const { parseDate, daysBetween, requireNumber, averageDailySales, simulateSales } = require('./common');

function calculateMarkdownPlan(transferPlan, data, policies) {
  const { asOfDate, stockAfterTransfers } = transferPlan;
  parseDate(asOfDate);
  const recommendations = [];
  for (const store of data.stores) {
    for (const product of data.products) {
      const batches = stockAfterTransfers.filter(batch => batch.storeId === store.id && batch.productId === product.id && batch.quantity > 0);
      if (batches.length === 0) continue;
      const policy = policies.find(item => item.productId === product.id);
      if (!policy) throw new Error(`Нет политики спроса для ${product.id}`);
      const horizon = Math.max(0, ...batches.map(batch => daysBetween(asOfDate, batch.expiresOn)));
      if (horizon > 366) throw new Error('Слишком большой горизонт');
      // В интеграции используем тот же прогноз, что использовали перемещения.
      const sharedForecast = transferPlan.demandForecasts?.find(item => item.storeId === store.id && item.productId === product.id);
      const baseDemand = sharedForecast ? sharedForecast.dailyDemand : averageDailySales(data.sales, store.id, product.id, asOfDate) * policy.baseDemandMultiplier;
      const variants = policy.options.filter(option => option.discountPercent <= policy.maxDiscountPercent).map(option => {
        requireNumber(option.discountPercent, 'discountPercent', { max: 100 });
        requireNumber(option.demandMultiplier, 'demandMultiplier', { max: 100 });
        // Цена и результат хранятся в копейках, без накопления ошибок дробных рублей.
        const priceKopecks = Math.round(product.priceKopecks * (1 - option.discountPercent / 100));
        const forecast = simulateSales(batches, baseDemand * option.demandMultiplier, asOfDate, horizon);
        const expectedSales = forecast.batches.reduce((sum, batch) => sum + batch.sold, 0);
        const expectedWaste = forecast.batches.reduce((sum, batch) => sum + batch.remaining, 0);
        const revenueKopecks = expectedSales * priceKopecks;
        const wasteCostKopecks = expectedWaste * policy.wasteCostKopecks;
        const netRevenueKopecks = revenueKopecks - wasteCostKopecks;
        return { discountPercent: option.discountPercent, priceKopecks, expectedSales, expectedWaste, revenueKopecks, wasteCostKopecks, netRevenueKopecks,
          batches: forecast.batches.map(batch => ({ batchId: batch.id, quantity: batch.quantity, expectedSales: batch.sold, expectedWaste: batch.remaining })) };
      });
      if (variants.length === 0) throw new Error('Нет допустимых вариантов скидки');
      variants.sort((a, b) => b.netRevenueKopecks - a.netRevenueKopecks || a.expectedWaste - b.expectedWaste || a.discountPercent - b.discountPercent);
      recommendations.push({ storeId: store.id, productId: product.id, best: variants[0], variants });
    }
  }
  return { asOfDate, transferPlanId: transferPlan.id, recommendations };
}

module.exports = { calculateMarkdownPlan };
