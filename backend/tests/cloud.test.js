// ค่าตั้งสำหรับ cloud (หลัง Caddy/HTTPS) — ไม่แตะฐานข้อมูล: โหลด app ในโปรเซสลูกด้วย env ต่างกัน แล้วตรวจ header / trust proxy fn
// ไม่ตั้งค่า = แบบเดิมในร้าน (ไม่มี HSTS, ไม่บังคับ https, ไม่เชื่อ X-Forwarded-For)
const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const probe = `
const request = require('supertest');
const app = require('./src/app');
(async () => {
  const r = await request(app).get('/__nope');
  console.log(JSON.stringify({ hsts: r.headers['strict-transport-security'] || null, csp: r.headers['content-security-policy'] || '', proxyTrusted: app.get('trust proxy fn')('127.0.0.1', 0) }));
})();`;

function run(extra) {
  const env = { ...process.env, ENV_FILE: process.env.ENV_FILE || '.env.test', NODE_ENV: 'development', TRUST_PROXY: '', HTTPS_ONLY: '', ...extra };
  const out = execFileSync(process.execPath, ['-e', probe], { cwd: path.resolve(__dirname, '..'), env, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop());
}

test('cloud settings: default = shop LAN (no HSTS, no https upgrade, proxy header ignored)', () => {
  const r = run({});
  assert.strictEqual(r.hsts, null);
  assert.ok(!r.csp.includes('upgrade-insecure-requests'));
  assert.strictEqual(r.proxyTrusted, false); // X-Forwarded-For ไม่ถูกเชื่อ
});

test('cloud settings: HTTPS_ONLY=1 + TRUST_PROXY=loopback → HSTS, upgrade-insecure, real client IP', () => {
  const r = run({ HTTPS_ONLY: '1', TRUST_PROXY: 'loopback' });
  assert.match(r.hsts, /max-age=15552000/);
  assert.ok(r.csp.includes('upgrade-insecure-requests'));
  assert.strictEqual(r.proxyTrusted, true); // Caddy บนเครื่องเดียวกัน → req.ip = IP ผู้ใช้จริง
});

test('production refuses a short JWT_SECRET', () => {
  assert.throws(() => run({ NODE_ENV: 'production', JWT_SECRET: 'short' }), /JWT_SECRET must be at least 32/);
});
