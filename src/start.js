const { spawn } = require('node:child_process');
const path = require('node:path');
const children = ['transfers', 'markdowns'].map(service => spawn(process.execPath, [path.join(__dirname, 'server.js'), service], { stdio: 'inherit' }));
function stop() { for (const child of children) child.kill(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', code => { if (code) { stop(); process.exitCode = code; } });
