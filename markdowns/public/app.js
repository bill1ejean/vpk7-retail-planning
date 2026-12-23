const byId = id => document.getElementById(id);
const calculation = byId('calculation');
const policy = byId('policy');
const discounts = byId('discounts');
const result = byId('result');
const observationForm = byId('observation-form');
const observationList = byId('observation-list');
let observations = [];
const discountSources = new WeakMap();
const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const rubles = kopecks => money.format(kopecks / 100);

async function api(path, method = 'GET', body) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function message(text, error = false) {
  const box = byId('message');
  box.textContent = text;
  box.classList.toggle('error', error);
  box.hidden = !text;
}

function button(text, action, className = 'secondary') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', () => run(node, action));
  return node;
}

async function run(control, action) {
  control.disabled = true;
  message('');
  try {
    await action();
  } catch (error) {
    message(error.message, true);
  } finally {
    control.disabled = false;
  }
}

function discountField(labelText, name, value, min, step, max) {
  const label = element('label', labelText);
  const input = element('input');
  Object.assign(input, { name, type: 'number', value, min, step, max, required: true });
  label.append(input);
  return label;
}

function addDiscount(percent = '', multiplier = '') {
  if (discounts.childElementCount >= 20) return;
  const block = element('div');
  const row = element('div', undefined, 'form-row');
  const source = element('p', undefined, 'hint');
  source.hidden = true;
  row.append(discountField('Скидка, %', 'discountPercent', percent, 0.01, 0.01, 100),
    discountField('Коэффициент спроса', 'demandMultiplier', multiplier, 0, 'any', 100),
    button('Убрать', () => block.remove()));
  row.addEventListener('input', () => {
    discountSources.delete(block);
    source.hidden = true;
  });
  block.style.marginBottom = '12px';
  block.append(row, source);
  discounts.append(block);
  return block;
}

byId('add-discount').addEventListener('click', () => addDiscount());
byId('fill-example').addEventListener('click', () => {
  const values = { asOfDate: '2026-12-16', travelDays: 1, transferLimit: 100, product: 'Йогурт',
    price: 100, wasteCost: 10, maxDiscountPercent: 35 };
  for (const [name, value] of Object.entries(values)) calculation.elements[name].value = value;
  discounts.replaceChildren();
  addDiscount(20, 1.7);
  addDiscount(35, 2.2);
  renderObservations();
});

function table(headers, rows) {
  const wrap = element('div', undefined, 'table-wrap');
  const node = element('table');
  const head = node.createTHead().insertRow();
  head.append(...headers.map(title => {
    const cell = element('th', title);
    cell.scope = 'col';
    return cell;
  }));
  const body = node.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) {
      const cell = row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value;
    }
  }
  wrap.append(node);
  return wrap;
}

function canUseObservation(observation) {
  const { product, asOfDate } = calculation.elements;
  const selectedProduct = product.value.trim();
  return Boolean(asOfDate.value) && observation.endedOn < asOfDate.value
    && (!selectedProduct || selectedProduct === observation.product);
}

function useObservation(observation) {
  if (!canUseObservation(observation)) throw new Error('Проверьте товар и дату расчёта.');
  const { discountPercent, demandMultiplier } = observation;
  let row = [...discounts.children].find(row =>
    row.querySelector('[name="discountPercent"]').valueAsNumber === discountPercent);
  if (row) {
    row.querySelector('[name="demandMultiplier"]').value = demandMultiplier;
  } else {
    if (discounts.childElementCount >= 20) throw new Error('Можно сравнить до 20 скидок. Уберите один из вариантов.');
    row = addDiscount(discountPercent, demandMultiplier);
  }
  discountSources.set(row, observation);
  const source = row.querySelector('p');
  source.textContent = `Из справочника: ${observation.product}, акция до ${observation.endedOn}.`;
  source.hidden = false;
  calculation.elements.product.value = observation.product;
  const max = calculation.elements.maxDiscountPercent.valueAsNumber;
  const warning = Number.isFinite(max) && discountPercent > max ? ' Вариант выше предельной скидки.' : '';
  message(`Для скидки ${number.format(discountPercent)}% подставлен коэффициент ${number.format(demandMultiplier)}.${warning}`);
  byId('message').scrollIntoView({ block: 'nearest' });
  renderObservations();
}

function renderObservations() {
  if (observations.length === 0) {
    observationList.replaceChildren(element('p', 'Справочник пока пуст.', 'hint'));
    return;
  }
  const rows = observations.map(observation => {
    const actions = element('div');
    if (canUseObservation(observation)) actions.append(button('В расчёт', () => useObservation(observation)), ' ');
    actions.append(button('Удалить', async () => {
      if (!window.confirm('Удалить эту запись об акции?')) return;
      await api(`/api/discount-observations/${encodeURIComponent(observation.id)}`, 'DELETE');
      await loadObservations();
    }));
    return [observation.product, observation.endedOn, `${number.format(observation.discountPercent)}%`,
      number.format(observation.regularDailySales), number.format(observation.discountedDailySales),
      number.format(observation.demandMultiplier), actions];
  });
  observationList.replaceChildren(table(['Товар', 'Окончание акции', 'Скидка', 'Без скидки, шт./день',
    'Со скидкой, шт./день', 'Коэффициент', 'Действия'], rows));
}

async function loadObservations() {
  observations = await api('/api/discount-observations');
  renderObservations();
}

calculation.elements.product.addEventListener('input', renderObservations);
calculation.elements.asOfDate.addEventListener('change', renderObservations);

observationForm.addEventListener('submit', event => {
  event.preventDefault();
  run(byId('save-observation'), async () => {
    const fields = observationForm.elements;
    const saved = await api('/api/discount-observations', 'POST', {
      product: fields.product.value,
      endedOn: fields.endedOn.value,
      discountPercent: fields.discountPercent.valueAsNumber,
      regularDailySales: fields.regularDailySales.valueAsNumber,
      discountedDailySales: fields.discountedDailySales.valueAsNumber
    });
    observationForm.reset();
    await loadObservations();
    message(`Запись сохранена. Коэффициент спроса: ${number.format(saved.demandMultiplier)}.`);
  });
});

function showPlan(plan) {
  result.hidden = false;
  result.replaceChildren(element('h2', `Расчёт от ${plan.request.asOfDate}`),
    element('p', `План перемещений: ${plan.transferPlanId} · базовый коэффициент: ${number.format(plan.policy.baseDemandMultiplier)}`, 'hint'));
  if (plan.approvedAt) result.append(element('p', `Утверждён: ${new Date(plan.approvedAt).toLocaleString('ru-RU')}`));
  if (plan.freshness === 'stale') result.append(element('p', 'Данные изменились. План устарел.', 'notice'));
  if (plan.freshness === 'unknown') result.append(element('p', 'Не удалось подтвердить актуальность плана.', 'notice'));
  if (!plan.approvedAt && !['stale', 'unknown'].includes(plan.freshness)) {
    result.append(button('Утвердить план', async () => {
      const approved = await api(`/api/markdown-plans/${encodeURIComponent(plan.id)}/approve`, 'POST');
      showPlan(approved);
      await loadHistory();
      message('План утверждён.');
    }, ''));
  }

  for (const item of plan.recommendations) {
    const best = item.variants.find(variant => variant.discountPercent === item.recommendedDiscountPercent);
    result.append(element('h3', `${item.store} · ${item.product}`), element('p',
      `Остаток до продаж: ${item.quantityAfterTransfers} шт. Базовый спрос: ${number.format(item.baseDemand)} шт./день.`),
    element('p', `Рекомендация: ${number.format(best.discountPercent)}% · цена ${rubles(best.priceKopecks)} · результат ${rubles(best.netRevenueKopecks)}`, 'explanation'),
    table(['Скидка', 'Цена', 'Продажи, шт.', 'Списание, шт.', 'Расходы на списание', 'Результат'],
      item.variants.map(variant => [
        `${number.format(variant.discountPercent)}%${variant === best ? ' — выбрана' : ''}`,
        rubles(variant.priceKopecks), variant.expectedSales, variant.expectedWaste,
        rubles(variant.wasteCostKopecks), rubles(variant.netRevenueKopecks)
      ])));

    const details = element('details');
    const rows = item.variants.flatMap(variant => variant.batches.map(batch => [
      `${number.format(variant.discountPercent)}%`, batch.sourceBatchId, batch.availableOn, batch.expiresOn,
      batch.quantityAfterTransfers, batch.expectedSales, batch.expectedWaste
    ]));
    details.append(element('summary', 'Расчёт по партиям'),
      table(['Скидка', 'Партия', 'Доступна с', 'Годна до (не включая)', 'Остаток', 'Продажи', 'Списание'], rows));
    result.append(details);
  }
  result.scrollIntoView({ block: 'start' });
}

async function loadHistory() {
  const plans = await api('/api/markdown-plans');
  const history = byId('history');
  history.replaceChildren();
  if (plans.length === 0) history.append(element('p', 'Пока нет сохранённых планов.', 'hint'));
  for (const plan of plans) {
    const route = `/api/markdown-plans/${encodeURIComponent(plan.id)}`;
    const label = `${new Date(plan.createdAt).toLocaleString('ru-RU')} · ${plan.products.join(', ') || 'Все товары'} · ${plan.approvedAt ? 'утверждён' : 'рассчитан'}`;
    const row = element('p', label + (plan.policyChanged ? ' · настройки изменились' : ''));
    row.append(' ', button('Открыть', async () => showPlan(await api(route))), ' ', button('Удалить', async () => {
      if (!window.confirm('Удалить этот план уценки?')) return;
      await api(route, 'DELETE');
      result.hidden = true;
      await loadHistory();
    }));
    history.append(row);
  }
}

calculation.addEventListener('submit', event => {
  event.preventDefault();
  run(byId('calculate'), async () => {
    const fields = calculation.elements;
    const product = fields.product.value.trim();
    const discountRows = [...discounts.children];
    for (const row of discountRows) {
      const source = discountSources.get(row);
      if (source && (source.product !== product || source.endedOn >= fields.asOfDate.value)) {
        throw new Error('Коэффициент из справочника не подходит к товару или дате. Выберите другую запись или измените коэффициент вручную.');
      }
    }
    const rules = [{
      product, priceKopecks: Math.round(fields.price.valueAsNumber * 100),
      wasteCostKopecks: Math.round(fields.wasteCost.valueAsNumber * 100),
      maxDiscountPercent: fields.maxDiscountPercent.valueAsNumber,
      discounts: discountRows.map(row => ({
        discountPercent: row.querySelector('[name="discountPercent"]').valueAsNumber,
        demandMultiplier: row.querySelector('[name="demandMultiplier"]').valueAsNumber
      }))
    }];
    const plan = await api('/api/markdown-plans', 'POST', { asOfDate: fields.asOfDate.value,
      travelDays: fields.travelDays.valueAsNumber, transferLimit: fields.transferLimit.valueAsNumber, products: [product], rules });
    showPlan(plan);
    await loadHistory();
  });
});

policy.addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, async () => {
    const input = policy.elements.baseDemandMultiplier;
    const saved = await api('/api/demand-policies', 'PUT', { baseDemandMultiplier: input.valueAsNumber });
    input.value = saved.baseDemandMultiplier;
    result.hidden = true;
    await loadHistory();
    message(`Настройки спроса сохранены. Версия: ${saved.revision}.`);
  });
});

Promise.all([loadHistory(), api('/api/demand-policies').then(data => {
  policy.elements.baseDemandMultiplier.value = data.baseDemandMultiplier;
}), loadObservations()]).catch(error => message(error.message, true));
