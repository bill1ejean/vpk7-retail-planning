let service;
let token = '';
const $ = id => document.getElementById(id);
const money = kopecks => (kopecks / 100).toLocaleString('ru-RU', { style: 'currency', currency: 'RUB' });

function status(message, error = false) { $('status').textContent = message; $('status').className = error ? 'error' : ''; }
async function api(url, method = 'GET', body) {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}
function table(headers, rows) {
  const wrapper = document.createElement('div'); wrapper.className = 'table-wrap';
  const element = document.createElement('table');
  for (const [index, values] of [headers, ...rows].entries()) {
    const row = document.createElement('tr');
    for (const value of values) { const cell = document.createElement(index === 0 ? 'th' : 'td'); cell.textContent = value; row.append(cell); }
    element.append(row);
  }
  wrapper.append(element); return wrapper;
}
api('/api/info').then(info => { service = info.service; $('date').value = info.demoDate; $('title').textContent = service === 'transfers' ? 'План перемещений' : 'План уценки'; status('Сервис готов. Выберите параметры расчёта.'); }).catch(error => status(error.message, true));
$('calculate').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.submitter; button.disabled = true; status('Расчёт и обмен данными со вторым сервисом…');
  try {
    if (!service) throw new Error('Сервис ещё не загружен');
    const result = await api(service === 'transfers' ? '/api/transfer-plans' : '/api/markdown-plans', 'POST', { asOfDate: $('date').value, travelDays: Number($('travel').value), transferLimit: Number($('limit').value) });
    $('results').hidden = false; $('json').textContent = JSON.stringify(result, null, 2); $('summary').textContent = `План ${result.id}. Перемещений: ${result.transfers.length}.`; $('tables').replaceChildren();
    $('tables').append(table(['Партия', 'Откуда', 'Куда', 'Количество', 'Прибытие'], result.transfers.map(item => [item.batchId, item.fromStoreId, item.toStoreId, item.quantity, item.arrivalDate])));
    if (service === 'markdowns') {
      for (const item of result.recommendations) {
        const title = document.createElement('h3'); title.textContent = `${item.storeId} · ${item.productId}: рекомендована скидка ${item.best.discountPercent}%`; $('tables').append(title);
        $('tables').append(table(['Скидка', 'Цена', 'Продажи', 'Списание', 'Выручка − списание'], item.variants.map(variant => [`${variant.discountPercent}%`, money(variant.priceKopecks), variant.expectedSales, variant.expectedWaste, money(variant.netRevenueKopecks)])));
      }
    } else $('tables').append(table(['Партия', 'Магазин', 'До продаж', 'Прогноз продаж', 'Прогноз списания'], result.stockAfterTransfers.map(item => [item.id, item.storeId, item.quantity, item.expectedFullPriceSales, item.expectedWaste])));
    status('Расчёт завершён. Данные получены через API второго сервиса.');
  } catch (error) { status(error.message, true); } finally { button.disabled = false; }
});
$('login').addEventListener('submit', async event => {
  event.preventDefault();
  try { const result = await api('/api/login', 'POST', { username: $('username').value, password: $('password').value }); token = result.token; status('Вход выполнен. История доступна.'); } catch (error) { status(error.message, true); }
});
$('history').addEventListener('click', async () => {
  try {
    const plans = await api('/api/plans'); $('history-results').replaceChildren();
    for (const plan of plans.slice().reverse()) {
      const p = document.createElement('p'); p.textContent = `${plan.createdAt} · ${plan.id} · ${plan.status}${plan.stale ? ' · настройки/данные изменились' : ''}`;
      if (service === 'markdowns' && plan.status !== 'approved') { const button = document.createElement('button'); button.textContent = 'Утвердить'; button.addEventListener('click', async () => { try { await api(`/api/plans/${encodeURIComponent(plan.id)}/approve`, 'POST', {}); button.disabled = true; button.textContent = 'Утверждено'; } catch (error) { status(error.message, true); } }); p.append(' ', button); }
      $('history-results').append(p);
    }
    if (!plans.length) $('history-results').textContent = 'Сохранённых планов пока нет.';
  } catch (error) { status(error.message, true); }
});
