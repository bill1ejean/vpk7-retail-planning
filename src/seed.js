const { addDays } = require('./business/common');

function createDemoData() {
  const demoDate = '2026-12-16';
  const stores = [{ id: 'A', name: 'Магазин А' }, { id: 'B', name: 'Магазин Б' }];
  const products = [{ id: 'yogurt', name: 'Йогурт', priceKopecks: 10000 }, { id: 'milk', name: 'Молоко', priceKopecks: 9000 }];
  const batches = [
    { id: 'yogurt-A', storeId: 'A', productId: 'yogurt', quantity: 30, expiresOn: '2026-12-18' },
    { id: 'milk-A-early', storeId: 'A', productId: 'milk', quantity: 12, expiresOn: '2026-12-17' },
    { id: 'milk-A-late', storeId: 'A', productId: 'milk', quantity: 16, expiresOn: '2026-12-20' },
    { id: 'milk-B', storeId: 'B', productId: 'milk', quantity: 5, expiresOn: '2026-12-19' }
  ];
  const sales = [];
  for (let day = 1; day <= 14; day++) {
    for (const store of stores) {
      for (const product of products) {
        const quantity = product.id === 'yogurt' ? (store.id === 'A' ? 5 : 8) : (day % 7 === 0 ? 0 : 3);
        sales.push({ storeId: store.id, productId: product.id, date: addDays(demoDate, -day), quantity });
      }
    }
  }
  const policies = products.map(product => ({ productId: product.id, baseDemandMultiplier: 1, maxDiscountPercent: 35, wasteCostKopecks: 1000,
    options: [{ discountPercent: 0, demandMultiplier: 1 }, { discountPercent: 20, demandMultiplier: 1.7 }, { discountPercent: 35, demandMultiplier: 2.2 }] }));
  return { demoDate, stores, products, batches, sales, policies };
}

module.exports = { createDemoData };
