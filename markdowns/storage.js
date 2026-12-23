const fs = require('node:fs');
const path = require('node:path');

function openMarkdownStorage(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, 'markdowns.json');
  if (!fs.existsSync(filename)) write({ revision: 1, baseDemandMultiplier: 1, plans: [] });

  function read() {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  }

  function write(data) {
    fs.writeFileSync(`${filename}.tmp`, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(`${filename}.tmp`, filename);
  }

  return { read, write };
}

module.exports = { openMarkdownStorage };
