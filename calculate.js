const { addDays, daysBetween } = require('./dates');
const { check } = require('./validation');

function key(store, product) {
  return JSON.stringify([store, product]);
}

function dailyDemand(demand, day) {
  // Небольшой допуск устраняет ошибки двоичного представления вроде 16.999999999.
  return Math.floor(demand * (day + 1) + 1e-9) - Math.floor(demand * day + 1e-9);
}

function forecastDemand(data, request, policy) {
  const pairs = new Map();
  const from = addDays(request.asOfDate, -14);
  const to = addDays(request.asOfDate, -1);
  // Магазин без остатка тоже может быть получателем, если в нём есть история продаж.
  for (const row of [...data.batches, ...data.sales]) {
    pairs.set(key(row.store, row.product), { store: row.store, product: row.product });
  }
  return [...pairs.values()].map(pair => {
    const history = data.sales.filter(row => row.store === pair.store && row.product === pair.product
      && row.date >= from && row.date <= to);
    const totalSold = history.reduce((sum, row) => sum + row.quantity, 0);
    return {
      ...pair, from, to, totalSold, days: 14,
      average: totalSold / 14, multiplier: policy.baseDemandMultiplier,
      dailyDemand: totalSold / 14 * policy.baseDemandMultiplier,
      recordedDays: history.length
    };
  });
}

// Симуляция будущих продаж. Входные остатки не изменяются.
function simulate(lots, demands, asOfDate, horizon) {
  const stock = lots.map(lot => ({ ...lot, remaining: lot.quantity, expectedSales: 0 }));
  const unmet = new Map(demands.map(demand => [key(demand.store, demand.product), []]));
  for (let day = 0; day < horizon; day++) {
    const date = addDays(asOfDate, day);
    for (const demand of demands) {
      let needed = dailyDemand(demand.dailyDemand, day);
      const available = stock.filter(lot => lot.store === demand.store && lot.product === demand.product
        && lot.availableOn <= date && date < lot.expiresOn && lot.remaining > 0)
        .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.id.localeCompare(b.id));
      for (const lot of available) {
        const sold = Math.min(needed, lot.remaining);
        lot.remaining -= sold;
        lot.expectedSales += sold;
        needed -= sold;
        if (needed === 0) break;
      }
      unmet.get(key(demand.store, demand.product)).push(needed);
    }
  }
  return { stock, unmet };
}

function calculate(data, request, policy) {
  const selected = row => (!request.stores?.length || request.stores.includes(row.store))
    && (!request.products?.length || request.products.includes(row.product));
  const input = { batches: data.batches.filter(selected), sales: data.sales.filter(selected) };
  const demands = forecastDemand(input, request, policy);
  check(demands.length <= 100, 'Учебный предел расчёта — 100 сочетаний магазин–товар. Выберите один товар или уменьшите данные.');
  const lots = input.batches.map(batch => ({ ...batch, sourceBatchId: batch.id, availableOn: request.asOfDate }));
  const horizon = Math.max(0, ...lots.map(lot => daysBetween(request.asOfDate, lot.expiresOn)));
  check(horizon <= 366, 'До самой поздней даты годности больше 366 дней. Уточните дату расчёта или партии.');
  let result = simulate(lots, demands, request.asOfDate, horizon);
  const before = result.stock.map(lot => ({ ...lot }));
  const transfers = [];
  let limitLeft = request.transferLimit;
  const arrivalDate = addDays(request.asOfDate, request.travelDays);

  // Сначала рассматриваем партии с ближайшим сроком. Получателя выбираем по незакрытому спросу.
  const sources = [...lots].sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.id.localeCompare(b.id));
  for (const source of sources) {
    while (limitLeft > 0 && arrivalDate < source.expiresOn) {
      const surplus = result.stock.find(lot => lot.id === source.id).remaining;
      if (surplus === 0) break;
      const receivers = demands.filter(d => d.product === source.product && d.store !== source.store)
        .map(d => {
          const unmet = result.unmet.get(key(d.store, d.product));
          let needed = 0;
          for (let day = request.travelDays; day < daysBetween(request.asOfDate, source.expiresOn); day++) {
            needed += unmet[day] || 0;
          }
          return { store: d.store, needed };
        }).sort((a, b) => b.needed - a.needed || a.store.localeCompare(b.store));
      const receiver = receivers[0];
      if (!receiver || receiver.needed === 0) break;
      const quantity = Math.min(surplus, receiver.needed, limitLeft);
      const transfer = {
        sourceBatchId: source.id, product: source.product,
        fromStore: source.store, toStore: receiver.store, quantity, arrivalDate,
        expiresOn: source.expiresOn, surplus, receiverDemand: receiver.needed, limitBefore: limitLeft
      };
      source.quantity -= quantity;
      lots.push({ ...source, id: `transfer-${transfers.length + 1}`, store: receiver.store,
        quantity, availableOn: arrivalDate });
      transfers.push(transfer);
      limitLeft -= quantity;
      result = simulate(lots, demands, request.asOfDate, horizon);
    }
  }
  return {
    request, sourceRevision: data.revision, policy,
    input: { batches: input.batches, sales: input.sales }, demandForecasts: demands,
    before: before.map(lot => ({ sourceBatchId: lot.sourceBatchId, store: lot.store,
      product: lot.product, quantity: lot.quantity, expectedSales: lot.expectedSales, expectedWaste: lot.remaining })),
    transfers,
    stockForecasts: result.stock.map(lot => ({
      sourceBatchId: lot.sourceBatchId, store: lot.store, product: lot.product,
      expiresOn: lot.expiresOn, availableOn: lot.availableOn,
      quantityAfterTransfers: lot.quantity, expectedSales: lot.expectedSales, expectedWaste: lot.remaining
    })),
    usedLimit: request.transferLimit - limitLeft
  };
}

module.exports = { calculate, dailyDemand };
