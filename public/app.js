const $ = selector => document.querySelector(selector);
let inputs = { batches: [], sales: [] };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function message(text, error = false) {
  $('#message').textContent = text;
  $('#message').className = error ? 'error' : '';
  $('#message').hidden = false;
}

async function api(path, method = 'GET', body) {
  const response = await fetch(`${window.API_URL}${path}`, {
    method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Ошибка HTTP ${response.status}`);
  return data;
}

async function action(button, callback) {
  button.disabled = true;
  try { await callback(); } catch (error) { message(error.message, true); }
  finally { button.disabled = false; }
}

function formatDate(date) {
  const [year, month, day] = date.slice(0, 10).split('-');
  return `${day}.${month}.${year}`;
}

function number(value) {
  return Number(value.toFixed(4)).toLocaleString('ru-RU');
}

function showTab(id) {
  for (const page of document.querySelectorAll('.page')) page.hidden = page.id !== id;
  for (const button of document.querySelectorAll('[data-tab]')) {
    if (button.dataset.tab === id) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function table(headers, rows, empty = 'Пока нет данных.') {
  if (!rows.length) return element('p', empty, 'hint');
  const wrap = element('div', undefined, 'table-wrap');
  const result = element('table');
  const head = element('tr');
  for (const label of headers) head.append(element('th', label));
  const thead = element('thead');
  thead.append(head);
  result.append(thead);
  const tbody = element('tbody');
  for (const values of rows) {
    const row = element('tr');
    for (const value of values) {
      const cell = element('td');
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value;
      row.append(cell);
    }
    tbody.append(row);
  }
  result.append(tbody);
  wrap.append(result);
  return wrap;
}

function deleteButton(collection, row) {
  const button = element('button', 'Удалить', 'small-button');
  button.addEventListener('click', () => {
    if (!confirm('Удалить эту запись? Сохранённые планы останутся в истории.')) return;
    action(button, async () => {
      await api(`/api/${collection}/${encodeURIComponent(row.id)}`, 'DELETE');
      if (collection === 'transfer-plans') await loadHistory();
      else await loadInputs();
      message('Запись удалена.');
    });
  });
  return button;
}

async function loadInputs() {
  inputs = await api('/api/data');
  $('#result').hidden = true;
  $('#batches-table').replaceChildren(table(
    ['Партия', 'Магазин', 'Товар', 'На складе, шт.', 'Годен до (исключая)', ''],
    inputs.batches.map((row, i) => [i + 1, row.store, row.product, row.quantity,
      formatDate(row.expiresOn), deleteButton('batches', row)]), 'Партий нет. Добавьте вручную или загрузите пример.'));
  $('#sales-table').replaceChildren(table(['Магазин', 'Товар', 'Дата', 'Продано, шт.', ''],
    [...inputs.sales].sort((a, b) => b.date.localeCompare(a.date) || a.store.localeCompare(b.store))
      .map(row => [row.store, row.product, formatDate(row.date), row.quantity, deleteButton('sales', row)])));
  for (const [listId, field] of [['stores', 'store'], ['products', 'product']]) {
    const names = [...new Set([...inputs.batches, ...inputs.sales].map(row => row[field]))].sort();
    $(`#${listId}`).replaceChildren(...names.map(name => {
      const option = element('option'); option.value = name; return option;
    }));
  }
  const select = $('#calculate-form [name=product]');
  const selected = select.value;
  const names = [...new Set([...inputs.batches, ...inputs.sales].map(row => row.product))].sort();
  select.replaceChildren(...['', ...names].map(name => {
    const option = element('option', name || 'Все товары'); option.value = name; return option;
  }));
  if (names.includes(selected)) select.value = selected;
}

function renderPlan(plan) {
  const batchName = id => `№${plan.input.batches.findIndex(row => row.id === id) + 1}`;
  const result = $('#result');
  result.replaceChildren(element('h2', 'Результат расчёта'));
  result.hidden = false;
  const labels = { current: 'Проверенные версии источников совпадают.',
    stale: 'План устарел: исходные данные или настройки изменились. Для нового решения пересчитайте.',
    unknown: 'История открыта, но внешний API недоступен. Актуальность не подтверждена.' };
  result.append(element('p', labels[plan.freshness] || 'План сохранён. Фактические остатки не изменены.', 'notice'));
  result.append(element('p', `Дата расчёта: ${formatDate(plan.request.asOfDate)}. Перевозка: ${plan.request.travelDays} дн. `
    + `Общий лимит: ${plan.request.transferLimit} шт.; назначено ${plan.usedLimit} шт.`));
  const source = plan.policy.source === 'demo' ? 'ДЕМОНСТРАЦИОННЫЙ API, не сервис Антона' : 'API сервиса уценки';
  result.append(element('p', `Источник коэффициента: ${source}. Коэффициент ${number(plan.policy.baseDemandMultiplier)}; `
    + `версия настроек ${plan.policy.revision}. Версия партий и продаж: ${plan.sourceRevision}.`, 'notice'));
  result.append(element('h3', '1. Откуда берётся спрос'));
  result.append(element('p', 'Суммируем продажи за 14 дней до даты расчёта, делим на 14 и умножаем на коэффициент внешнего API. Дни без записей — нулевые.'));
  result.append(table(['Магазин / товар', 'Период истории', 'Продано за 14 дней', 'Формула спроса в день'],
    plan.demandForecasts.map(row => [`${row.store} / ${row.product}`,
      `${formatDate(row.from)} — ${formatDate(row.to)}; записей ${row.recordedDays} из 14`, row.totalSold,
      `${row.totalSold} ÷ 14 × ${number(row.multiplier)} = ${number(row.dailyDemand)}`])));
  result.append(element('h3', '2. Что было бы без перевозок'));
  result.append(element('p', 'Остаток взят из введённых партий. Продажи рассчитаны до срока годности, сначала расходуются партии с ближайшим сроком.'));
  result.append(table(['Партия', 'Магазин / товар', 'На складе', 'Прогноз продаж', 'Излишек (будущее списание)'],
    plan.before.map(row => [batchName(row.sourceBatchId), `${row.store} / ${row.product}`, row.quantity, row.expectedSales, row.expectedWaste])));
  result.append(element('h3', '3. Что предлагаем перевезти и почему'));
  if (!plan.transfers.length) result.append(element('p', 'Перевозок нет: нет подходящего сочетания излишка, спроса после прибытия и свободного лимита. Проверьте таблицы выше, срок перевозки и лимит.'));
  for (const row of plan.transfers) {
    const box = element('div', undefined, 'explanation');
    box.append(element('strong', `${row.quantity} шт. «${row.product}», партия ${batchName(row.sourceBatchId)}: ${row.fromStore} → ${row.toStore}`));
    box.append(element('p', `Излишек отправителя ${row.surplus}; незакрытый спрос получателя после прибытия ${row.receiverDemand}; `
      + `осталось лимита ${row.limitBefore}. Берём минимум: ${row.quantity} шт.`));
    box.append(element('p', `Прибытие ${formatDate(row.arrivalDate)}, срок годности ${formatDate(row.expiresOn)} (в этот день продавать нельзя).`));
    result.append(box);
  }
  result.append(element('h3', '4. Прогноз после перевозок'));
  result.append(element('p', 'Количество после перевозок — ДО будущих продаж. Это прогноз, а не изменённый склад. Продажи + списание = количество после перевозок.'));
  result.append(table(['Партия', 'Магазин / товар', 'Годен до (исключая)', 'После перевозок', 'Будет продано', 'Будет списано'],
    plan.stockForecasts.map(row => [batchName(row.sourceBatchId), `${row.store} / ${row.product}`, formatDate(row.expiresOn),
      row.quantityAfterTransfers, row.expectedSales, row.expectedWaste])));
  const details = element('details');
  details.append(element('summary', 'Показать исходные строки, сохранённые с этим планом'));
  details.append(element('h3', 'Исходные партии'));
  details.append(table(['Партия', 'ID партии', 'Магазин', 'Товар', 'Количество', 'Годен до'],
    plan.input.batches.map(row => [batchName(row.id), row.id, row.store, row.product, row.quantity, formatDate(row.expiresOn)])));
  details.append(element('h3', 'Исходная история продаж (до применения периода 14 дней)'));
  details.append(table(['Магазин', 'Товар', 'Дата', 'Количество'],
    plan.input.sales.map(row => [row.store, row.product, formatDate(row.date), row.quantity])));
  result.append(details);
}

async function loadHistory() {
  const plans = await api('/api/transfer-plans');
  const rows = plans.map(plan => {
    const open = element('button', 'Открыть');
    open.addEventListener('click', () => action(open, async () => {
      message('Открываем план и проверяем версии источников…');
      const fullPlan = await api(`/api/transfer-plans/${encodeURIComponent(plan.id)}`);
      showTab('calculation');
      renderPlan(fullPlan);
      message('Открыт сохранённый план. Форма выше задаёт параметры НОВОГО расчёта.');
      $('#result').scrollIntoView({ behavior: 'smooth' });
    }));
    return [new Date(plan.createdAt).toLocaleString('ru-RU'), formatDate(plan.asOfDate),
      `${plan.transfers} строк / ${plan.usedLimit} шт.`, plan.source === 'demo' ? 'Демо API' : 'Уценка',
      plan.sourceChanged ? 'Свои данные изменились' : 'Версии проверяются при открытии', open, deleteButton('transfer-plans', plan)];
  });
  $('#history-table').replaceChildren(table(['Создан', 'Дата расчёта', 'Перевозки', 'Источник', 'Актуальность', '', ''], rows, 'Сохранённых планов пока нет.'));
}

for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => {
    showTab(button.dataset.tab);
    if (button.dataset.tab === 'history') action(button, loadHistory);
  });
}
for (const [id, endpoint] of [['batch-form', 'batches'], ['sale-form', 'sales']]) {
  $(`#${id}`).addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    action(form.querySelector('button'), async () => {
      const row = Object.fromEntries(new FormData(form));
      row.quantity = Number(row.quantity);
      await api(`/api/${endpoint}`, 'POST', row);
      form.reset();
      await loadInputs();
      message('Запись добавлена. Если уже был план — выполните новый расчёт.');
    });
  });
}
$('#example').addEventListener('click', event => {
  if (!confirm('Заменить партии и продажи примером: 30 йогуртов в А, продажи А — 5/день, Б — 8/день? История планов останется.')) return;
  action(event.currentTarget, async () => {
    await api('/api/example', 'POST', {});
    await loadInputs();
    $('#calculate-form').reset();
    message('Пример загружен. Посмотрите партии и продажи, затем откройте «Расчёт». Дата примера — 16.12.2026.');
  });
});
$('#calculate-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  action(form.querySelector('button'), async () => {
    $('#result').hidden = true;
    message('Запрашиваем внешний API и рассчитываем план…');
    const values = Object.fromEntries(new FormData(form));
    const request = { asOfDate: values.asOfDate, travelDays: Number(values.travelDays), transferLimit: Number(values.transferLimit) };
    if (values.product) request.products = [values.product];
    const plan = await api('/api/transfer-plans', 'POST', request);
    renderPlan(plan);
    message('План рассчитан и сохранён. Исходный склад не изменён.');
    $('#result').scrollIntoView({ behavior: 'smooth' });
  });
});
$('#refresh-history').addEventListener('click', event => action(event.currentTarget, loadHistory));

async function start() {
  const info = await api('/api/info');
  $('#policy-url').textContent = `${info.policyUrl}/api/demand-policies`;
  await loadInputs();
}
start().catch(error => message(`Не удалось загрузить приложение: ${error.message}`, true));
