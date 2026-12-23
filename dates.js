// Все даты — календарные дни UTC, без времени и часовых поясов компьютера.
const DAY = 86400000;

function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY);
}

function addDays(date, count) {
  return new Date(Date.parse(date) + count * DAY).toISOString().slice(0, 10);
}

module.exports = { isDate, daysBetween, addDays };
