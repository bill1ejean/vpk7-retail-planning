const fs = require('node:fs');
const path = require('node:path');
const { createDemoData } = require('./seed');

// Учебное однопроцессное хранилище. У каждого сервиса СВОЙ файл.
// Для многопроцессного облачного развёртывания заменим на SQLite до сдачи.
function createStorage(service, directory = path.join(__dirname, '..', 'data')) {
  fs.mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, `${service}.json`);
  let state = fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : { ...createDemoData(), revision: 1, plans: [] };
  function save() {
    const temporary = `${filename}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2));
    fs.renameSync(temporary, filename);
  }
  save();
  return { get: () => state, save };
}

module.exports = { createStorage };
