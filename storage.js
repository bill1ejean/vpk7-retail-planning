const fs = require('node:fs');
const path = require('node:path');

// Один JSON-файл, один процесс сервера. Записываем сначала временный файл.
function openStorage(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, 'store.json');
  if (!fs.existsSync(filename)) write({ revision: 0, batches: [], sales: [], plans: [] });

  function read() {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  }

  function write(data) {
    fs.writeFileSync(`${filename}.tmp`, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(`${filename}.tmp`, filename);
  }

  return { read, write };
}

module.exports = { openStorage };
