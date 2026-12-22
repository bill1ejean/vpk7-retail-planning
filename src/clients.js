class RemoteServiceError extends Error {
  constructor(message) { super(message); this.status = 502; }
}

async function requestJson(url, options = {}) {
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json', ...options.headers } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    throw new RemoteServiceError(`Второй сервис недоступен или вернул ошибку (${error.message}). Проверьте адрес и повторите расчёт.`);
  }
}

module.exports = { requestJson, RemoteServiceError };
