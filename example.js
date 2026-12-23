const { addDays } = require('./dates');

function example() {
  const sales = [];
  for (let day = 0; day < 14; day++) {
    const date = addDays('2026-12-02', day);
    sales.push({ id: `a-${day}`, store: 'А', product: 'Йогурт', date, quantity: 5 });
    sales.push({ id: `b-${day}`, store: 'Б', product: 'Йогурт', date, quantity: 8 });
  }
  return {
    batches: [{ id: 'yogurt-1', store: 'А', product: 'Йогурт', quantity: 30, expiresOn: '2026-12-18' }],
    sales
  };
}

module.exports = { example };
