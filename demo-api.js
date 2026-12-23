// Временный внешний API для локальной проверки. Уценку здесь не рассчитываем.
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const app = express();
app.get('/api/demand-policies', (req, res, next) => {
  try {
    const policy = JSON.parse(fs.readFileSync(path.join(__dirname, 'demo-policy.json'), 'utf8'));
    res.json({ ...policy, source: 'demo' });
  } catch (error) { next(error); }
});
if (require.main === module) {
  app.listen(3002, '127.0.0.1', () => console.log('Демонстрационный API настроек: http://localhost:3002'));
}
module.exports = app;
