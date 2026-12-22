const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');

function createAuth() {
  const sessions = new Map();
  const username = process.env.DEMO_USER || 'student';
  const password = process.env.DEMO_PASSWORD || 'exam-demo';
  const salt = randomBytes(16);
  const passwordHash = scryptSync(password, salt, 32);
  function login(req, res) {
    const candidate = typeof req.body.password === 'string' ? req.body.password : '';
    if (candidate.length > 200 || req.body.username !== username || !timingSafeEqual(passwordHash, scryptSync(candidate, salt, 32))) {
      return res.status(401).json({ error: 'Неверный логин или пароль' });
    }
    const token = randomBytes(32).toString('hex');
    sessions.set(token, Date.now() + 8 * 60 * 60 * 1000);
    res.json({ token, expiresInHours: 8 });
  }
  function requireUser(req, res, next) {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!sessions.has(token) || sessions.get(token) <= Date.now()) return res.status(401).json({ error: 'Требуется вход' });
    next();
  }
  return { login, requireUser };
}

module.exports = { createAuth };
