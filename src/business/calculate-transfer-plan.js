const { parseDate, addDays, daysBetween, requireNumber, averageDailySales, simulateSales } = require('./common');

function calculateTransferPlan({ asOfDate, travelDays = 1, transferLimit = 100 }, data, policies) {
  parseDate(asOfDate);
  requireNumber(travelDays, 'travelDays', { integer: true, max: 30 });
  requireNumber(transferLimit, 'transferLimit', { integer: true, max: 100000 });
  const batches = data.batches.map(batch => ({ ...batch }));
  const horizonDays = Math.max(0, ...batches.map(batch => daysBetween(asOfDate, batch.expiresOn)));
  if (horizonDays > 366) throw new Error('Горизонт расчёта не должен превышать 366 дней');
  let remainingLimit = transferLimit;
  const transfers = [];

  function forecast(storeId, productId) {
    const policy = policies.find(item => item.productId === productId);
    if (!policy) throw new Error(`Нет политики спроса для ${productId}`);
    const demand = averageDailySales(data.sales, storeId, productId, asOfDate) * policy.baseDemandMultiplier;
    return simulateSales(batches.filter(batch => batch.storeId === storeId && batch.productId === productId), demand, asOfDate, horizonDays);
  }

  // Кандидаты — только исходные партии. Уже прибывший товар повторно не перевозим.
  const candidates = [...data.batches].sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.id.localeCompare(b.id));
  for (const original of candidates) {
    const arrivalDate = addDays(asOfDate, travelDays);
    if (original.expiresOn <= arrivalDate || remainingLimit === 0) continue;
    const batch = batches.find(item => item.id === original.id);
    let surplus = forecast(batch.storeId, batch.productId).batches.find(item => item.id === batch.id).remaining;
    const recipients = data.stores.filter(store => store.id !== batch.storeId).map(store => {
      const demand = forecast(store.id, batch.productId).unmetByDay
        .slice(travelDays, daysBetween(asOfDate, batch.expiresOn))
        .reduce((sum, value) => sum + value, 0);
      return { storeId: store.id, demand };
    }).sort((a, b) => b.demand - a.demand || a.storeId.localeCompare(b.storeId));

    for (const recipient of recipients) {
      const quantity = Math.min(surplus, recipient.demand, remainingLimit);
      if (quantity === 0) continue;
      batch.quantity -= quantity;
      surplus -= quantity;
      remainingLimit -= quantity;
      const destinationBatchId = `${batch.id}-to-${recipient.storeId}`;
      batches.push({ ...batch, id: destinationBatchId, sourceBatchId: original.id, storeId: recipient.storeId, quantity, availableOn: arrivalDate });
      transfers.push({ batchId: original.id, productId: batch.productId, fromStoreId: batch.storeId, toStoreId: recipient.storeId, quantity, arrivalDate, expiresOn: batch.expiresOn });
    }
  }

  const stockAfterTransfers = [];
  for (const store of data.stores) {
    for (const product of data.products) {
      for (const batch of forecast(store.id, product.id).batches) {
        stockAfterTransfers.push({ ...batch, expectedFullPriceSales: batch.sold, expectedWaste: batch.remaining, remaining: undefined, sold: undefined });
      }
    }
  }
  const demandForecasts = data.stores.flatMap(store => data.products.map(product => ({
    storeId: store.id, productId: product.id,
    dailyDemand: averageDailySales(data.sales, store.id, product.id, asOfDate) * policies.find(item => item.productId === product.id).baseDemandMultiplier
  })));
  return { asOfDate, travelDays, transferLimit, usedLimit: transferLimit - remainingLimit, transfers, stockAfterTransfers, demandForecasts };
}

module.exports = { calculateTransferPlan };
