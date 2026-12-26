// Independent security re-audit probe (black-box over HTTP) — docs/security/INDEPENDENT_SECURITY_REAUDIT.md
// ไม่ใช้ผล/ตัวช่วยของ security.test.js · ยิง API จริงที่ backend ที่เปิดอยู่ (ค่าตั้งต้น http://localhost:4104)
// ใช้กับฐานทิ้งเท่านั้น: ต้องตั้ง REAUDIT_DB (ชื่อฐานที่ backend ใช้ ลงท้าย _sec_test/_e2e_test/_reaudit_test) และ /api/health ต้องตอบ test=true
// รัน: REAUDIT_DB=tk_autoservice_sec_test REAUDIT_OUT=<file.json> node tests/reaudit.js
/* eslint-disable no-await-in-loop */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.test') });
const mysql = require('mysql2/promise');

const BASE = (process.env.REAUDIT_BASE || 'http://localhost:4104') + '/api';
const DB = process.env.REAUDIT_DB || '';
const UPLOAD_DIR = process.env.REAUDIT_UPLOAD_DIR || '';
if (!/_(sec|e2e|reaudit)_test$/.test(DB)) { console.error('REAUDIT_DB must be a throwaway *_sec_test / *_e2e_test / *_reaudit_test database'); process.exit(2); }

const R = [];
function rec(id, prev, cat, scenario, expected, actual, pass, note) {
  R.push({ id, prev, cat, scenario, expected, actual: typeof actual === 'string' ? actual : JSON.stringify(actual), result: pass ? 'PASS' : 'FAIL', ...(note ? { note } : {}) });
}
let db;
const q = async (sql, params = []) => (await db.query(sql, params))[0];

async function req(token, method, url, body, { raw = false, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (raw) { payload = body; h['content-type'] = h['content-type'] || 'application/json'; } else if (body !== undefined && !['get', 'head'].includes(method.toLowerCase())) { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const t0 = performance.now();
  const res = await fetch(BASE + url, { method: method.toUpperCase(), headers: h, body: payload });
  const ms = performance.now() - t0;
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, ms, headers: res.headers };
}
const T = {};
const S = {};
const as = (role) => (method, url, body, o) => req(T[role], method, url, body, o);
async function ok(role, method, url, body) {
  const r = await req(T[role], method, url, body);
  if (r.status >= 300) throw new Error(`${role} ${method} ${url} → ${r.status} ${r.text.slice(0, 300)}`);
  return r.json;
}
const code = (r) => `${r.status}${r.json?.error?.code ? ` ${r.json.error.code}` : ''}`;
const ref = () => `ra-${crypto.randomBytes(8).toString('hex')}`;
const cash = (baht) => [{ method: 'cash', currency: 'THB', amount: String(baht) }];
function keysDeep(v, out = new Set()) {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
}
function stringsDeep(v, out = []) {
  if (Array.isArray(v)) v.forEach((x) => stringsDeep(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (typeof x === 'string' || typeof x === 'number') out.push([k, String(x)]); else stringsDeep(x, out); }
  return out;
}
const stockOf = async (pid) => Number((await q('SELECT COALESCE(SUM(qty),0) AS n FROM stock_movements WHERE product_id = ?', [pid]))[0].n);
const lotSum = async (pid) => Number((await q('SELECT COALESCE(SUM(qty_remaining),0) AS n FROM stock_lots WHERE product_id = ?', [pid]))[0].n);

async function main() {
  const health = await req(null, 'get', '/health');
  if (!health.json?.test) throw new Error('backend is not on a test DB — refusing');
  db = await mysql.createConnection({ host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: DB });
  const [[{ n: users }]] = await db.query('SELECT COUNT(*) AS n FROM users');
  if (!users) throw new Error('throwaway DB has no users — run initDb first');

  // ---------- logins ----------
  const logins = { owner: [process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD] };
  for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant', 'auditor']) logins[r] = [r, process.env.TEST_PASSWORD];
  for (const [role, [username, password]] of Object.entries(logins)) {
    const r = await req(null, 'post', '/auth/login', { username, password });
    if (r.status !== 200) throw new Error(`login ${role} → ${r.status}`);
    T[role] = r.json.token; S[`${role}Id`] = r.json.user.id;
  }
  await q("UPDATE financial_accounts SET opening_balance = CASE currency WHEN 'THB' THEN 1000000 WHEN 'LAK' THEN 1000000000 ELSE 100000 END");

  // ---------- seed (owner/manager — authorized paths) ----------
  await ok('accountant', 'post', '/rates', { currency: 'USD', rate: '34' }).catch(() => {});
  await ok('accountant', 'post', '/rates', { currency: 'LAK', rate: '620' }).catch(() => {});
  S.wh = (await ok('owner', 'get', '/warehouses')).rows[0];
  S.wh2 = await ok('owner', 'post', '/warehouses', { code: `RA${Date.now() % 10000}`, name: 'RA second' });
  S.cust = await ok('manager', 'post', '/customers', { name: 'RA Retail', phone: '020 5555 0001', address: 'RA street' });
  S.dealer = await ok('manager', 'post', '/customers', { name: 'RA Dealer', phone: '020 5555 0002', price_level: 'dealer', credit_limit: 500000, credit_days: 30 });
  S.car = await ok('manager', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Ford', model: 'Ranger', plate: 'RA 1' });
  S.p = await ok('owner', 'post', '/products', { name: 'RA Part', price_retail: 100000, price_wholesale: 80000, price_dealer: 60000, cost_price: 40000 });
  S.race = await ok('owner', 'post', '/products', { name: 'RA Race', price_retail: 10000 });
  S.svc = await ok('owner', 'post', '/services', { name: 'RA Labour', price: 30000 });
  S.sup = await ok('owner', 'post', '/suppliers', { name: 'RA Supplier', currency: 'THB' });
  S.po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: S.p.id, qty: 40, unit_price: '400' }, { product_id: S.race.id, qty: 3, unit_price: '50' }] });
  await ok('owner', 'post', `/purchase-orders/${S.po.id}/receive`, { items: S.po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
  S.po2 = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: S.p.id, qty: 1, unit_price: '400' }] });
  S.cat = (await ok('owner', 'get', '/finance-categories')).rows.find((x) => x.kind === 'expense');
  S.job = await ok('manager', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: S.car.id, odometer_in: 5000, symptom: 'RA', technician_ids: [S.technicianId] });
  let r = await ok('manager', 'post', `/jobs/${S.job.id}/estimate-lines`, { line_type: 'part', product_id: S.p.id, qty: 2 });
  r = await ok('manager', 'post', `/jobs/${S.job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((x) => x.id) });
  S.jobLine = r.estimate_lines[0];
  await req(T.manager, 'post', `/jobs/${S.job.id}/deposit-waiver`, { reason: 'RA' });
  await req(T.manager, 'post', `/jobs/${S.job.id}/repair-status`, { repair_status: 'repairing' });
  await ok('technician', 'post', `/jobs/${S.job.id}/part-issues`, { estimate_line_id: S.jobLine.id, qty: 1 });
  S.order = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: cash(1000), deliver_now: true, client_ref: ref() });

  const routes = require('../src/routes').stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => ({ method: m, path: l.route.path })));
  const fill = (p) => p.replace(/:(\w+)/g, (_, k) => String({ id: S.order.id }[k] ?? 999999));

  // =============== 1. Authentication ===============
  let bad = [];
  for (const rt of routes.filter((x) => x.path !== '/auth/login')) {
    const x = await req(null, rt.method, fill(rt.path), {});
    if (x.status !== 401) bad.push(`${rt.method} ${rt.path} ${x.status}`);
  }
  rec('RA-AUTH-01', 'base', 'AuthN', `no token on ${routes.length - 1} routes`, 'all 401', bad.length ? bad : 'all 401', !bad.length);
  const payload = jwt.decode(T.sales);
  const forged = {
    'wrong secret': jwt.sign({ sub: S.ownerId, pv: payload.pv }, 'not-the-secret'),
    'alg none': `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: S.ownerId, pv: payload.pv })).toString('base64url')}.`,
    expired: jwt.sign({ sub: S.salesId, pv: payload.pv, exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET),
    'no pv': jwt.sign({ sub: S.salesId }, process.env.JWT_SECRET),
    'sub swapped to owner, sales pv': jwt.sign({ sub: S.ownerId, pv: payload.pv }, process.env.JWT_SECRET),
    garbage: 'abc.def.ghi',
  };
  bad = [];
  for (const [k, tk] of Object.entries(forged)) { const x = await req(tk, 'get', '/users'); if (x.status !== 401) bad.push(`${k}: ${x.status}`); }
  rec('RA-AUTH-02', 'base', 'AuthN', 'forged / expired / alg-none / swapped-sub JWT on GET /users', 'all 401', bad.length ? bad : 'all 401', !bad.length);
  // role change applies to an already-issued token (role read from DB each request)
  const u = await ok('owner', 'post', '/users', { username: `ra_mgr_${Date.now() % 100000}`, full_name: 'RA temp manager', role: 'manager', password: 'Reaudit2026x' });
  const tu = (await req(null, 'post', '/auth/login', { username: u.username, password: 'Reaudit2026x' })).json.token;
  const before = await req(tu, 'put', `/products/${S.p.id}`, { price_retail: 100000 });
  await ok('owner', 'put', `/users/${u.id}`, { role: 'warehouse' });
  const after = await req(tu, 'put', `/products/${S.p.id}`, { price_retail: 99900 });
  rec('RA-AUTH-03', 'base', 'AuthZ', 'demote manager→warehouse: old token loses price permission immediately', '200 then 403', `${code(before)} then ${code(after)}`, before.status === 200 && after.status === 403);
  await ok('owner', 'put', `/users/${u.id}`, { is_active: false });
  const dis = await req(tu, 'get', '/products');
  rec('RA-AUTH-04', 'base', 'AuthN', 'disabled account token', '401', code(dis), dis.status === 401);
  const u2 = await ok('owner', 'post', '/users', { username: `ra_pw_${Date.now() % 100000}`, full_name: 'RA pw', role: 'sales', password: 'Reaudit2026x' });
  const t2 = (await req(null, 'post', '/auth/login', { username: u2.username, password: 'Reaudit2026x' })).json.token;
  await ok('owner', 'put', `/users/${u2.id}`, { password: 'Reaudit2026y' });
  const pw = await req(t2, 'get', '/products');
  rec('RA-AUTH-05', 'base', 'AuthN', 'token after admin password reset', '401', code(pw), pw.status === 401);

  // =============== 2. Role matrix ===============
  const writes = routes.filter((x) => x.method !== 'get' && x.path !== '/auth/login' && x.path !== '/auth/password');
  const matrix = {};
  for (const role of ['auditor', 'technician', 'warehouse', 'sales', 'accountant']) {
    matrix[role] = [];
    for (const rt of writes) { const x = await req(T[role], rt.method, fill(rt.path), {}); if (x.status !== 403) matrix[role].push(`${rt.method.toUpperCase()} ${rt.path}`); }
  }
  rec('RA-AUTHZ-01', 'base', 'AuthZ', `auditor on ${writes.length} write routes`, '0 pass the permission gate', `${matrix.auditor.length}`, matrix.auditor.length === 0);
  const techAllowed = matrix.technician.every((x) => /jobs|job-check|job-checks|part-issues|photos|check-results|auth/.test(x));
  rec('RA-AUTHZ-02', 'base', 'AuthZ', 'technician write routes are only repair-work routes', 'jobs/* only', matrix.technician, techAllowed);
  fs.writeFileSync(path.join(os.tmpdir(), 'tk-reaudit-matrix.json'), JSON.stringify(matrix, null, 2));

  // =============== SEC-01 price level ===============
  const s = as('sales');
  let x = await s('post', '/customers', { name: 'RA s1', price_level: 'dealer' });
  rec('RA-SEC01-01', 'SEC-01', 'Money', 'sales creates dealer customer', '403 PRICE_LEVEL_DENIED', code(x), x.status === 403);
  x = await s('post', '/customers', { name: 'RA s2', price_level: 'Dealer' });
  rec('RA-SEC01-02', 'SEC-01', 'Money', 'case variant "Dealer"', '4xx (not created)', code(x), x.status >= 400 && x.status < 500);
  x = await s('post', '/customers', { name: 'RA s3', price_level: ['dealer'] });
  rec('RA-SEC01-03', 'SEC-01', 'Money', 'array ["dealer"]', '4xx (not created)', code(x), x.status >= 400 && x.status < 500);
  x = await s('put', `/customers/${S.cust.id}`, { price_level: 'wholesale' });
  rec('RA-SEC01-04', 'SEC-01', 'Money', 'sales PUT retail→wholesale', '403', code(x), x.status === 403);
  x = await s('post', '/customers', { name: 'RA s4', type: 'dealer' });
  const s4 = x.json;
  const o4 = s4?.id ? await s('post', '/sales-orders', { customer_id: s4.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: cash(1000), deliver_now: true, client_ref: ref() }) : null;
  rec('RA-SEC01-05', 'SEC-01', 'Money', 'sales sets type=dealer (not price_level) then sells', 'billed at retail 100000', o4 ? `${code(x)} total ${o4.json?.total_thb}` : code(x), !o4 || o4.json?.total_thb === 100000);
  x = await s('post', '/sales-orders', { customer_id: S.cust.id, price_level: 'dealer', items: [{ item_type: 'product', product_id: S.p.id, qty: 1, price_level: 'dealer' }], payments: cash(1000), deliver_now: true, client_ref: ref() });
  rec('RA-SEC01-06', 'SEC-01', 'Money', 'price_level injected in order body / item', 'total 100000 (ignored)', `${code(x)} total ${x.json?.total_thb}`, x.status === 200 && x.json.total_thb === 100000);
  x = await s('post', '/sales-orders', { customer_id: S.dealer.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: cash(600), deliver_now: true, client_ref: ref() });
  rec('RA-SEC01-07', 'SEC-01', 'Money', 'authorized: manager-approved dealer customer, sales bills', 'total 60000', `${code(x)} total ${x.json?.total_thb}`, x.status === 200 && x.json.total_thb === 60000);
  x = await s('put', `/customers/${S.dealer.id}`, { name: 'RA Dealer', phone: '020 5555 0002', price_level: 'dealer', credit_limit: 500000, credit_days: 30 });
  rec('RA-SEC01-08', 'SEC-01', 'Money', 'sales re-saves dealer form unchanged (no false block)', '200', code(x), x.status === 200);
  x = await as('manager')('post', '/customers', { name: 'RA m1', price_level: 'wholesale' });
  rec('RA-SEC01-09', 'SEC-01', 'Money', 'manager creates wholesale customer', '200', code(x), x.status === 200);

  // =============== SEC-05 credit terms ===============
  x = await s('post', '/customers', { name: 'RA c1', credit_limit: 100000 });
  rec('RA-SEC05-01', 'SEC-05', 'Money', 'sales creates customer with credit_limit', '403', code(x), x.status === 403);
  x = await s('put', `/customers/${S.dealer.id}`, { credit_limit: 99900000 });
  rec('RA-SEC05-02', 'SEC-05', 'Money', 'sales raises credit_limit', '403', code(x), x.status === 403);
  x = await s('put', `/customers/${S.dealer.id}`, { credit_days: 365 });
  rec('RA-SEC05-03', 'SEC-05', 'Money', 'sales raises credit_days', '403', code(x), x.status === 403);
  x = await s('put', `/customers/${S.dealer.id}`, { credit_limit: '5000.00' });
  rec('RA-SEC05-04', 'SEC-05', 'Money', 'sales sends credit_limit as decimal string', '4xx', code(x), x.status >= 400 && x.status < 500);
  const lim = await q('SELECT credit_limit, credit_days, price_level FROM customers WHERE id = ?', [S.dealer.id]);
  rec('RA-SEC05-05', 'SEC-05', 'Money', 'dealer credit/level unchanged after denied edits', '5000.00 / 30 / dealer', lim[0], Number(lim[0].credit_limit) === 5000 && lim[0].credit_days === 30 && lim[0].price_level === 'dealer');

  // =============== SEC-10 selling price edits ===============
  const w = as('warehouse');
  const pBefore = (await q('SELECT price_retail, price_wholesale, price_dealer FROM products WHERE id = ?', [S.p.id]))[0];
  const tries = {
    'PUT price_retail lower': [`/products/${S.p.id}`, { price_retail: 100 }],
    'PUT price_dealer lower': [`/products/${S.p.id}`, { price_dealer: 100 }],
    'PUT price_retail = ""': [`/products/${S.p.id}`, { price_retail: '' }],
    'PUT price_retail = null': [`/products/${S.p.id}`, { price_retail: null }],
    'PUT price_retail = 0': [`/products/${S.p.id}`, { price_retail: 0 }],
    'PUT price_retail as string "100"': [`/products/${S.p.id}`, { price_retail: '100' }],
    'PUT price_retail = -1': [`/products/${S.p.id}`, { price_retail: -1 }],
  };
  const pe = {};
  for (const [k, [url, body]] of Object.entries(tries)) pe[k] = code(await w('put', url, body));
  const pAfter = (await q('SELECT price_retail, price_wholesale, price_dealer FROM products WHERE id = ?', [S.p.id]))[0];
  const same = JSON.stringify(pAfter) === JSON.stringify(pBefore);
  rec('RA-SEC10-01', 'SEC-10', 'Money', 'warehouse edits selling price via PUT /products (7 variants incl. "", null, 0, string, negative)', 'no 2xx that changes price · DB unchanged', { responses: pe, db: pAfter }, same && Object.values(pe).every((c) => !c.startsWith('5')));
  const pm = await ok('owner', 'get', `/products/${S.p.id}`);
  x = await w('put', `/product-masters/${pm.master_id}`, { variants: [{ id: S.p.id, price_retail: 100 }] });
  const x2 = await w('put', `/product-masters/${pm.master_id}`, { variants: [{ id: S.p.id, price_retail: '' }] });
  const x3 = await w('post', '/product-masters', { name: 'RA hijack', variants: [{ id: S.p.id, price_retail: 100 }] });
  const x4 = await w('post', '/products/import', { update_existing: true, rows: [{ sku: pm.sku, name: pm.name, price_retail: '1.00' }] });
  const x5 = await w('post', '/products/import', { update_existing: true, rows: [{ sku: pm.sku.toLowerCase(), name: pm.name, price_retail: '1.00' }] });
  const x6 = await w('post', '/products/import', { update_existing: true, rows: [{ sku: pm.sku, name: pm.name, price_retail: '' }] });
  const pAfter2 = (await q('SELECT price_retail, price_wholesale, price_dealer FROM products WHERE id = ?', [S.p.id]))[0];
  rec('RA-SEC10-02', 'SEC-10', 'Money', 'warehouse edits price via product-master / new master reusing variant id / import (exact, lower-case SKU, empty price)', 'DB price unchanged',
    { master: code(x), masterEmpty: code(x2), newMaster: code(x3), import: code(x4), importLower: code(x5), importEmpty: code(x6), db: pAfter2 }, JSON.stringify(pAfter2) === JSON.stringify(pBefore));
  const svBefore = (await q('SELECT price, hourly_rate_thb FROM services WHERE id = ?', [S.svc.id]))[0];
  const sv = [await w('put', `/services/${S.svc.id}`, { price: 1 }), await w('put', `/services/${S.svc.id}`, { price: '' }), await w('put', `/services/${S.svc.id}`, { price: null }), await w('put', `/services/${S.svc.id}`, { hourly_rate_thb: 1 })].map(code);
  const svAfter = (await q('SELECT price, hourly_rate_thb FROM services WHERE id = ?', [S.svc.id]))[0];
  rec('RA-SEC10-03', 'SEC-10', 'Money', 'warehouse edits service price (1, "", null, hourly)', 'DB unchanged', { responses: sv, before: svBefore, after: svAfter }, JSON.stringify(svBefore) === JSON.stringify(svAfter));
  x = await w('put', `/products/${S.p.id}`, { model: 'RA-M2' });
  rec('RA-SEC10-04', 'SEC-10', 'Money', 'authorized: warehouse edits non-price field', '200', code(x), x.status === 200);
  x = await as('manager')('put', `/products/${S.p.id}`, { price_retail: 100000, price_dealer: 60000 });
  rec('RA-SEC10-05', 'SEC-10', 'Money', 'authorized: manager edits price', '200', code(x), x.status === 200);
  x = await w('post', '/services', { name: 'RA cheap labour', price: 100 });
  rec('RA-SEC10-06', 'SEC-10', 'Money', 'warehouse creates a NEW service at ฿1 (design: new items allowed)', 'documented residual', code(x), true, 'new items are not covered by SEC-10 by design');

  // =============== SEC-02 / SEC-03 / SEC-17 exposure scan ===============
  const getRoutes = routes.filter((g) => g.method === 'get');
  const ids = { id: null };
  const sample = {
    '/jobs/:id': S.job.id, '/repairs/:id': S.job.id, '/customers/:id': S.cust.id, '/customers/:id/history': S.cust.id, '/sales-orders/:id': S.order.id,
    '/products/:id': S.p.id, '/purchase-orders/:id': S.po.id, '/vehicles/:id': S.car.id,
  };
  const COST = ['cost_price', 'last_purchase_price', 'unit_cost_thb', 'cost_thb', 'issued_cost_thb', 'value_thb', 'total_value_thb', 'gross_profit', 'profit', 'margin_bp', 'landed_thb', 'goods_thb'];
  const MONEY = ['unit_price_thb', 'line_total_thb', 'total_thb', 'paid_thb', 'outstanding_thb', 'spent_thb', 'balance_thb'];
  const ROLE = { owner: ['cost', 'money', 'contact'], manager: ['cost', 'money', 'contact'], accountant: ['cost', 'money', 'contact'], auditor: ['cost', 'money', 'contact'], sales: ['money', 'contact'], warehouse: ['contact'], technician: [] };
  const leaks = {};
  for (const role of Object.keys(ROLE)) {
    leaks[role] = [];
    for (const rt of getRoutes) {
      const url = rt.path.includes(':') ? (sample[rt.path] ? rt.path.replace(':id', sample[rt.path]) : null) : rt.path;
      if (!url || /export|print|xlsx|accountant-pack/.test(url)) continue;
      const res = await req(T[role], 'get', url);
      if (res.status !== 200 || !res.json) continue;
      const keys = keysDeep(res.json);
      if (keys.has('password_hash')) leaks[role].push(`${url}: password_hash`);
      if (!ROLE[role].includes('cost')) for (const k of COST) if (keys.has(k)) leaks[role].push(`${url}: ${k}`);
      if (!ROLE[role].includes('money')) for (const k of MONEY) if (keys.has(k)) leaks[role].push(`${url}: ${k}`);
      if (!ROLE[role].includes('contact')) {
        const phones = stringsDeep(res.json).filter(([k, v]) => k === 'phone' && /020-555/.test(v));
        if (phones.length) leaks[role].push(`${url}: customer phone`);
      }
    }
  }
  for (const role of Object.keys(ROLE)) {
    rec(`RA-EXPO-${role}`, role === 'sales' ? 'SEC-02' : role === 'warehouse' ? 'SEC-03' : role === 'technician' ? 'SEC-17' : 'base', 'Exposure', `${role}: every GET route (sample ids) — no hash / cost / money / customer phone beyond role`, 'no leak', leaks[role].length ? [...new Set(leaks[role])] : 'none', !leaks[role].length);
  }
  x = await as('owner')('get', `/jobs/${S.job.id}`);
  rec('RA-SEC02-OWNER', 'SEC-02', 'Exposure', 'authorized: owner still receives issued cost on job', 'issued_cost_thb present', keysDeep(x.json).has('issued_cost_thb') || keysDeep(x.json).has('unit_cost_thb'), keysDeep(x.json).has('issued_cost_thb') || keysDeep(x.json).has('unit_cost_thb'));

  // =============== SEC-04 duplicate payments ===============
  const paidOf = async (po) => Number((await q('SELECT COALESCE(SUM(amount),0) AS n FROM supplier_payments WHERE po_id = ? AND voided_by IS NULL', [po]))[0].n);
  const ref1 = ref();
  const seq = [await as('owner')('post', `/purchase-orders/${S.po.id}/pay`, { amount: 100, method: 'cash', client_ref: ref1 }), await as('owner')('post', `/purchase-orders/${S.po.id}/pay`, { amount: 100, method: 'cash', client_ref: ref1 })];
  rec('RA-SEC04-01', 'SEC-04', 'Payment', 'supplier pay, same ref sent twice (sequential)', 'paid 100 once, both 200', `${seq.map(code)} paid ${await paidOf(S.po.id)}`, seq.every((y) => y.status === 200) && await paidOf(S.po.id) === 100);
  const ref2 = ref();
  const par = await Promise.all(Array.from({ length: 6 }, () => as('owner')('post', `/purchase-orders/${S.po.id}/pay`, { amount: 50, method: 'cash', client_ref: ref2 })));
  const paid2 = await paidOf(S.po.id);
  rec('RA-SEC04-02', 'SEC-04', 'Payment', 'supplier pay, same ref ×6 in parallel', 'paid 150 total (one extra 50), no 5xx', `${par.map(code).join(',')} paid ${paid2}`, paid2 === 150 && par.every((y) => y.status < 500));
  x = await as('owner')('post', `/purchase-orders/${S.po2.id}/pay`, { amount: 10, method: 'cash', client_ref: ref1 });
  rec('RA-SEC04-03', 'SEC-04', 'Payment', 'reuse a supplier-payment ref on another PO', '409 DUPLICATE_REF', code(x), x.status === 409);
  x = await as('owner')('post', `/purchase-orders/${S.po.id}/pay`, { amount: 10, method: 'cash', client_ref: "x'; DROP TABLE users;--" });
  rec('RA-SEC04-04', 'SEC-04', 'Payment', 'malformed client_ref', '400', code(x), x.status === 400);
  const entries = async () => Number((await q('SELECT COUNT(*) AS n FROM finance_entries'))[0].n);
  const e0 = await entries();
  const ref3 = ref();
  const ep = await Promise.all(Array.from({ length: 6 }, () => as('accountant')('post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 7, client_ref: ref3 })));
  rec('RA-SEC04-05', 'SEC-04', 'Payment', 'expense same ref ×6 in parallel', '+1 entry, no 5xx', `${ep.map(code).join(',')} +${(await entries()) - e0}`, (await entries()) - e0 === 1 && ep.every((y) => y.status < 500));
  const e1 = await entries();
  await as('accountant')('post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 7 });
  await as('accountant')('post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 7 });
  rec('RA-SEC04-06', 'SEC-04', 'Payment', 'authorized: two genuine expenses without ref', '+2', `+${(await entries()) - e1}`, (await entries()) - e1 === 2);
  const orders0 = Number((await q('SELECT COUNT(*) AS n FROM sales_orders'))[0].n);
  const ref4 = ref();
  const op = await Promise.all(Array.from({ length: 6 }, () => s('post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: cash(1000), deliver_now: true, client_ref: ref4 })));
  const orders1 = Number((await q('SELECT COUNT(*) AS n FROM sales_orders'))[0].n);
  rec('RA-DUP-01', 'base', 'Payment', 'POS sale same client_ref ×6 in parallel', '+1 order, no 5xx', `${op.map(code).join(',')} +${orders1 - orders0}`, orders1 - orders0 === 1 && op.every((y) => y.status < 500));
  // refund idempotency
  await ok('owner', 'post', `/purchase-orders/${S.po2.id}/pay`, { amount: 400, method: 'cash', client_ref: ref() });

  // =============== SEC-06 warranty ===============
  x = await s('put', '/warranties/999999', { end_date: '2099-01-01' });
  const xm = await as('manager')('put', '/warranties/999999', { end_date: '2099-01-01' });
  rec('RA-SEC06-01', 'SEC-06', 'AuthZ', 'sales vs manager on PUT /warranties/:id (gate runs before lookup)', 'sales 403 · manager 404', `${code(x)} · ${code(xm)}`, x.status === 403 && xm.status === 404);

  // =============== SEC-11 query objects / arrays ===============
  const qs = ['/sales-orders?status[x]=1', '/sales-orders?status=a&status=b', '/products?q=a&q=b', '/products?limit=1&limit=2', '/products?barcode[$ne]=1', '/customers?q[]=x', '/reports/breakdown?by=constructor', '/reports/breakdown?by=__proto__', '/reports/breakdown?by=toString', '/jobs?sort[$gt]=1', '/products?category_id=1%20OR%201=1'];
  const qr = {};
  for (const u2x of qs) qr[u2x] = code(await as('owner')('get', u2x));
  rec('RA-SEC11-01', 'SEC-11', 'Input', 'query objects, repeated params, prototype keys', 'no 5xx', qr, Object.values(qr).every((c) => !c.startsWith('5')));

  // =============== SQL injection ===============
  const payloads = ["' OR '1'='1", "1' UNION SELECT username,password_hash FROM users-- ", "\\'; SELECT SLEEP(3);--", '%', "1) OR (1=1", '`users`'];
  const sq = [];
  for (const p of payloads) {
    for (const url of ['/products?q=', '/customers?q=', '/sales-orders?q=', '/suppliers?q=', '/jobs?q=']) {
      const y = await as('owner')('get', url + encodeURIComponent(p));
      const leak = /\$2[aby]\$/.test(y.text);
      if (y.status >= 500 || leak || y.ms > 2500) sq.push(`${url}${p} → ${y.status}${leak ? ' HASH' : ''} ${Math.round(y.ms)}ms`);
    }
  }
  rec('RA-SQLI-01', 'base', 'SQLi', `${payloads.length} payloads × 5 search endpoints`, 'no 5xx, no hash, no delay', sq.length ? sq : 'clean', !sq.length);
  x = await as('owner')('get', `/products?q=${encodeURIComponent("RA Part' -- ")}`);
  rec('RA-SQLI-02', 'base', 'SQLi', 'comment injection does not widen results', '0 rows', x.json?.rows?.length, (x.json?.rows?.length ?? 0) === 0);

  // =============== XSS (stored) ===============
  const xss = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  x = await as('manager')('post', '/customers', { name: xss, phone: '020 1111 0001' });
  rec('RA-XSS-01', 'base', 'XSS', 'stored HTML in customer name is returned as plain JSON text (rendered by Vue {{ }})', 'stored verbatim, content-type JSON', `${code(x)} ${x.headers.get('content-type')}`, x.status === 200 && /application\/json/.test(x.headers.get('content-type')));

  // =============== Financial manipulation ===============
  const fin = [];
  const ord = (body) => s('post', '/sales-orders', { customer_id: S.cust.id, deliver_now: true, client_ref: ref(), ...body });
  const cases = {
    'qty -1': { items: [{ item_type: 'product', product_id: S.p.id, qty: -1 }], payments: [] },
    'qty 0': { items: [{ item_type: 'product', product_id: S.p.id, qty: 0 }], payments: [] },
    'qty 1.5': { items: [{ item_type: 'product', product_id: S.p.id, qty: 1.5 }], payments: cash(1500) },
    'qty 1e9': { items: [{ item_type: 'product', product_id: S.p.id, qty: 1e9 }], payments: [] },
    'qty "1e2"': { items: [{ item_type: 'product', product_id: S.p.id, qty: '1e2' }], payments: [] },
    'unit_price below list (sales)': { items: [{ item_type: 'product', product_id: S.p.id, qty: 1, unit_price_thb: 100 }], payments: cash(1) },
    'line discount (sales)': { items: [{ item_type: 'product', product_id: S.p.id, qty: 1, discount_thb: 90000 }], payments: cash(100) },
    'bill discount (sales)': { items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], discount_thb: 90000, payments: cash(100) },
    'negative payment': { items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: [{ method: 'cash', currency: 'THB', amount: '-1000' }] },
    'service price below list (sales)': { items: [{ item_type: 'service', service_id: S.svc.id, qty: 1, unit_price_thb: 1 }], payments: cash(0.01) },
    'unknown currency XYZ': { items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: [{ method: 'cash', currency: 'XYZ', amount: '1' }] },
  };
  for (const [k, body] of Object.entries(cases)) { const y = await ord(body); if (y.status < 400 || y.status >= 500) fin.push(`${k}: ${code(y)}`); }
  rec('RA-FIN-01', 'base', 'Money', `${Object.keys(cases).length} tampered sale bodies (qty, price, discount, payment)`, 'all 4xx', fin.length ? fin : 'all rejected', !fin.length);
  x = await ord({ items: [{ item_type: 'product', product_id: S.p.id, qty: 1, line_total_thb: 1 }], total_thb: 1, payments: [{ method: 'cash', currency: 'USD', amount: '30', exchange_rate: '100000' }] });
  const fl = (x.json?.payments?.at(-1)?.lines || []).filter((l) => Number(l.amount) > 0);
  rec('RA-FIN-02', 'base', 'Money', 'client total_thb/line_total + exchange_rate 100000 on a USD 30 payment', 'server total 100000, USD line at shop rate 34 (client rate ignored)', `${code(x)} total ${x.json?.total_thb} rate ${fl.map((l) => l.exchange_rate)}`, x.status === 200 && x.json.total_thb === 100000 && fl.length === 1 && Number(fl[0].exchange_rate) === 34);
  x = await ord({ items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: [{ method: 'cash', currency: 'USD', amount: '30' }] });
  rec('RA-FIN-03', 'base', 'Money', 'USD 30 × 34 = ฿1,020 for ฿1,000 bill', '200, total 100000, balance 0', `${code(x)} total ${x.json?.total_thb} balance ${x.json?.balance_thb}`, x.status === 200 && x.json.total_thb === 100000 && x.json.balance_thb === 0);
  x = await ord({ items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: [{ method: 'transfer', currency: 'THB', amount: '1000' }] });
  rec('RA-FIN-04', 'base', 'Money', 'transfer without received=true (D39)', '4xx TRANSFER_NOT_CONFIRMED', code(x), x.status >= 400 && x.status < 500);

  // =============== Inventory races ===============
  const raceStock0 = await stockOf(S.race.id);
  const rs = await Promise.all(Array.from({ length: 8 }, () => s('post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.race.id, qty: 1 }], payments: cash(100), deliver_now: true, client_ref: ref() })));
  const raceStock1 = await stockOf(S.race.id);
  rec('RA-INV-01', 'base', 'Inventory', `8 parallel sales of the last ${raceStock0} units`, `${raceStock0} succeed, stock 0, lots = ledger`, `${rs.filter((y) => y.status === 200).length} ok, stock ${raceStock1}, lots ${await lotSum(S.race.id)}`, raceStock1 === 0 && await lotSum(S.race.id) === 0 && rs.filter((y) => y.status === 200).length === raceStock0);
  const adj = await Promise.all(Array.from({ length: 4 }, () => w('post', '/stock/adjustments', { type: 'damage', warehouse_id: S.wh.id, items: [{ product_id: S.race.id, qty: 1 }] })));
  rec('RA-INV-02', 'base', 'Inventory', 'damage write-off on 0 stock ×4 parallel', 'all 4xx, stock 0', `${adj.map(code).join(',')} stock ${await stockOf(S.race.id)}`, adj.every((y) => y.status >= 400 && y.status < 500) && await stockOf(S.race.id) === 0);
  const tr = await w('post', '/stock/transfers', { from_warehouse_id: S.wh.id, to_warehouse_id: S.wh2.id, items: [{ product_id: S.race.id, qty: 5 }] });
  rec('RA-INV-03', 'base', 'Inventory', 'transfer more than on hand', '4xx', code(tr), tr.status >= 400 && tr.status < 500);
  const iss = await Promise.all(Array.from({ length: 4 }, () => as('technician')('post', `/jobs/${S.job.id}/part-issues`, { estimate_line_id: S.jobLine.id, qty: 1 })));
  const issued = Number((await q('SELECT COALESCE(SUM(qty),0) AS n FROM job_part_issues WHERE estimate_line_id = ?', [S.jobLine.id]))[0].n);
  rec('RA-INV-04', 'base', 'Inventory', 'technician issues remaining part ×4 parallel (approved 2, already issued 1)', 'issued total 2', `${iss.map(code).join(',')} issued ${issued}`, issued === 2);
  const neg = await q('SELECT product_id, SUM(qty) AS n FROM stock_movements GROUP BY product_id HAVING n < 0');
  const mism = await q('SELECT m.product_id, m.n, l.n AS lots FROM (SELECT product_id, SUM(qty) n FROM stock_movements GROUP BY product_id) m JOIN (SELECT product_id, SUM(qty_remaining) n FROM stock_lots GROUP BY product_id) l USING (product_id) WHERE m.n <> l.n');
  rec('RA-INV-05', 'base', 'Inventory', 'after all probes: no negative stock, ledger = lots', 'none', { negative: neg, mismatch: mism }, !neg.length && !mism.length);

  // =============== IDOR / escalation ===============
  const id = [];
  const chk = async (label, role, method, url, body, want) => { const y = await req(T[role], method, url, body); if (y.status !== want) id.push(`${label}: ${code(y)} (want ${want})`); };
  await chk('technician2 issues part on job not assigned', 'technician2', 'post', `/jobs/${S.job.id}/part-issues`, { estimate_line_id: S.jobLine.id, qty: 1 }, 403);
  await chk('technician2 changes status of job not assigned', 'technician2', 'post', `/jobs/${S.job.id}/repair-status`, { repair_status: 'done' }, 403);
  await chk('manager creates owner', 'manager', 'post', '/users', { username: 'ra_own', full_name: 'x', role: 'owner', password: 'Reaudit2026x' }, 403);
  await chk('manager resets owner password', 'manager', 'put', `/users/${S.ownerId}`, { password: 'Reaudit2026z' }, 403);
  await chk('owner demotes self', 'owner', 'put', `/users/${S.ownerId}`, { role: 'sales' }, 409);
  await chk('sales lists users', 'sales', 'get', '/users', undefined, 403);
  await chk('sales reads audit log', 'sales', 'get', '/audit-logs', undefined, 403);
  await chk('technician reads sales orders', 'technician', 'get', '/sales-orders', undefined, 403);
  await chk('warehouse pays supplier', 'warehouse', 'post', `/purchase-orders/${S.po.id}/pay`, { amount: 1, method: 'cash' }, 403);
  await chk('sales voids expense', 'sales', 'post', '/finance/entries/1/void', { reason: 'x' }, 403);
  await chk('accountant edits product price', 'accountant', 'put', `/products/${S.p.id}`, { price_retail: 1 }, 403);
  await chk('sales sets own role via /users', 'sales', 'put', `/users/${S.salesId}`, { role: 'owner' }, 403);
  rec('RA-IDOR-01', 'base', 'IDOR', '12 IDOR / escalation attempts', 'all blocked with expected status', id.length ? id : 'all blocked', !id.length);

  // =============== SEC-12 upload ===============
  const up = async (buf, type, name) => { const fd = new FormData(); fd.append('file', new Blob([buf], { type }), name); return req(T.owner, 'post', `/products/${S.p.id}/images`, fd); };
  const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const files0 = UPLOAD_DIR && fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).length : null;
  const html = await up(Buffer.from('<html><script>alert(1)</script></html>'), 'image/png', 'a.png');
  const svg = await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), 'image/svg+xml', 'a.svg');
  const big = await up(Buffer.concat([pngHead, Buffer.alloc(6 * 1024 * 1024)]), 'image/png', 'big.png');
  const files1 = UPLOAD_DIR && fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).length : null;
  const good = await up(Buffer.concat([pngHead, Buffer.alloc(64)]), 'image/png', 'ok.png');
  const poly = await up(Buffer.concat([pngHead, Buffer.from('<script>alert(1)</script>')]), 'image/png', 'poly.png');
  let served = '';
  const polyPath = poly.json?.images?.at?.(-1)?.path || poly.json?.path;
  if (polyPath) { const sres = await fetch(BASE.replace(/\/api$/, '') + polyPath); served = `${sres.headers.get('content-type')} nosniff=${sres.headers.get('x-content-type-options')}`; }
  rec('RA-SEC12-01', 'SEC-12', 'Upload', 'HTML as image/png · SVG · 6 MB', 'all 400, no file left on disk', `${code(html)} · ${code(svg)} · ${code(big)} · files ${files0}→${files1}`, [html, svg, big].every((y) => y.status === 400) && files0 === files1);
  rec('RA-SEC12-02', 'SEC-12', 'Upload', 'authorized: real PNG header accepted', '200', code(good), good.status === 200);
  rec('RA-SEC12-03', 'SEC-12', 'Upload', 'PNG-header polyglot with <script> — accepted, but served as image/png + nosniff (not executable)', 'image/png nosniff', served || code(poly), /image\/png/.test(served) && /nosniff/.test(served));

  // =============== SEC-13 / headers / CORS / errors ===============
  const hh = await req(null, 'get', '/health');
  rec('RA-SEC13-01', 'SEC-13', 'Exposure', 'unauthenticated /api/health', 'no DB name / version', hh.text, !hh.text.includes(DB) && !/version|mysql/i.test(hh.text));
  const hd = hh.headers;
  const hdr = { csp: !!hd.get('content-security-policy'), nosniff: hd.get('x-content-type-options'), frame: hd.get('x-frame-options'), poweredBy: hd.get('x-powered-by') };
  rec('RA-HDR-01', 'base', 'Headers', 'security headers', 'CSP, nosniff, frame, no x-powered-by', hdr, hdr.csp && hdr.nosniff === 'nosniff' && !!hdr.frame && !hdr.poweredBy);
  const cors = await req(T.owner, 'get', '/products', undefined, { headers: { origin: 'http://evil.example' } });
  rec('RA-CORS-01', 'base', 'CORS', 'foreign Origin', 'no Access-Control-Allow-Origin', cors.headers.get('access-control-allow-origin') || 'none', !cors.headers.get('access-control-allow-origin'));
  const mal = await req(T.owner, 'post', '/customers', '{"name": "x",', { raw: true });
  rec('RA-ERR-01', 'base', 'Errors', 'malformed JSON', '400, no stack / SQL', `${mal.status} ${mal.text.slice(0, 120)}`, mal.status === 400 && !/at \w+ \(|sequelize|SELECT /i.test(mal.text));
  const e404 = await req(T.owner, 'get', '/products/abc');
  rec('RA-ERR-02', 'base', 'Errors', 'non-numeric id', '4xx, no stack', `${e404.status} ${e404.text.slice(0, 120)}`, e404.status >= 400 && e404.status < 500 && !/at \w+ \(/.test(e404.text));

  // =============== SEC-14 timing / SEC-15 password ===============
  const timeIt = async (username) => { let t = 0; for (let i = 0; i < 6; i += 1) t += (await req(null, 'post', '/auth/login', { username, password: 'wrong-Pass-1' })).ms; return t / 6; };
  const tUnknown = await timeIt(`nobody_${Date.now()}`); const tKnown = await timeIt('manager');
  rec('RA-SEC14-01', 'SEC-14', 'AuthN', 'login timing unknown vs known user (6 tries each)', 'ratio < 2', `${Math.round(tUnknown)} vs ${Math.round(tKnown)} ms`, Math.max(tUnknown, tKnown) / Math.max(1, Math.min(tUnknown, tKnown)) < 2);
  const weak = ['12345678', 'abcdefgh', 'aaaaaaaa', 'Ab1', `A1${'x'.repeat(200)}`, 11111111];
  const wr = [];
  for (const p of weak) { const y = await as('owner')('post', '/users', { username: `ra_w_${crypto.randomBytes(3).toString('hex')}`, full_name: 'w', role: 'sales', password: p }); if (y.status !== 400) wr.push(`${String(p).slice(0, 12)}: ${code(y)}`); }
  rec('RA-SEC15-01', 'SEC-15', 'AuthN', '6 weak / oversized / non-string passwords', 'all 400', wr.length ? wr : 'all 400', !wr.length);
  x = await as('owner')('post', '/users', { username: `ra_s_${crypto.randomBytes(3).toString('hex')}`, full_name: 's', role: 'sales', password: 'Strong2026pass' });
  rec('RA-SEC15-02', 'SEC-15', 'AuthN', 'authorized: strong password', '200', code(x), x.status === 200);

  const out = process.env.REAUDIT_OUT || path.join(os.tmpdir(), 'tk-reaudit.json');
  fs.writeFileSync(out, JSON.stringify(R, null, 2));
  const fails = R.filter((y) => y.result === 'FAIL');
  console.log(`REAUDIT: ${R.length} cases, ${R.length - fails.length} pass, ${fails.length} fail → ${out}`);
  for (const f of fails) console.log(`FAIL ${f.id} [${f.prev}] ${f.scenario}\n   expected ${f.expected}\n   actual   ${f.actual.slice(0, 600)}`);
  await db.end();
  process.exitCode = fails.length ? 1 : 0;
}
main().catch(async (e) => { console.error(e); try { await db?.end(); } catch { /* ignore */ } process.exit(2); });
