async function fetchPolicy(url) {
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/api/demand-policies`, {
      signal: AbortSignal.timeout(5000), redirect: 'error'
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Number.isSafeInteger(data.revision) || data.revision < 0
      || typeof data.baseDemandMultiplier !== 'number'
      || !Number.isFinite(data.baseDemandMultiplier)
      || data.baseDemandMultiplier < 0 || data.baseDemandMultiplier > 10
      || !['demo', 'markdowns'].includes(data.source)) {
      throw new Error('Неверный формат настроек спроса');
    }
    return { revision: data.revision, baseDemandMultiplier: data.baseDemandMultiplier, source: data.source };
  } catch (cause) {
    const error = new Error(`Не удалось получить настройки уценки: ${cause.message}. Проверьте внешний API и повторите расчёт.`);
    error.status = 502;
    throw error;
  }
}

module.exports = { fetchPolicy };
