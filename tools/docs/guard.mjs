// Guard: the docs tools write demo data / take screenshots, so they must only ever talk to a throwaway *_docs_test DB.
// `/api/health` no longer says which DB it uses (SEC-13), so prove it instead: read the users table straight from
// MySQL: write a random marker into the docs DB, read it back through GET /api/users. Match → the backend serves that DB.
// Anything else (owner test DB, real DB, unknown) → refuse. The original value is always restored.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readEnv = (f) => Object.fromEntries(fs.readFileSync(path.join(ROOT, f), 'utf8')
  .split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

/** @param {string} api e.g. http://localhost:4103/api  @returns {Promise<string>} the verified DB name */
export async function assertDocsDb(api, dbName = process.env.DOCS_DB || 'tk_autoservice_docs_test') {
  if (!/_docs_test$/.test(dbName)) throw new Error(`Refusing: ${dbName} is not a *_docs_test database`);
  const env = readEnv('backend/.env.test');
  const health = await (await fetch(`${api}/health`)).json();
  if (!health.test) throw new Error('Refusing: backend is not on a test DB');
  const login = await (await fetch(`${api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: env.ADMIN_USERNAME, password: env.TEST_PASSWORD }) })).json();
  if (!login.token) throw new Error('Refusing: cannot log in to the docs backend');
  const viaApi = await (await fetch(`${api}/users?limit=500`, { headers: { authorization: `Bearer ${login.token}` } })).json();
  const require = createRequire(path.join(ROOT, 'backend/package.json'));
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({ host: env.DB_HOST || 'localhost', port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD, database: dbName });
  // เขียนค่าสุ่มลงชื่อผู้ใช้ในฐาน docs (ฐานทิ้ง) ตรง ๆ แล้วอ่านผ่าน API — ตรงกัน = backend ใช้ฐานนี้ · คืนชื่อเดิมทุกครั้ง
  try {
    const [[u]] = await conn.query('SELECT id, full_name FROM users ORDER BY id LIMIT 1');
    if (!u) throw new Error(`Refusing: ${dbName} has no users`);
    const nonce = `docs-guard-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    await conn.query('UPDATE users SET full_name = ? WHERE id = ?', [nonce, u.id]);
    try {
      const viaApi = await (await fetch(`${api}/users?limit=500`, { headers: { authorization: `Bearer ${login.token}` } })).json();
      const seen = (viaApi.rows || viaApi).find((x) => x.id === u.id)?.full_name;
      if (seen !== nonce) throw new Error(`Refusing: the backend at ${api} is not serving ${dbName}`);
    } finally { await conn.query('UPDATE users SET full_name = ? WHERE id = ?', [u.full_name, u.id]); }
  } finally { await conn.end(); }
  return dbName;
}
