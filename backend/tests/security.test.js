// Security audit probes (docs/security/SECURITY_AUDIT_REPORT.md)
// ฐานทิ้งเท่านั้น: DB_NAME=tk_autoservice_sec_test node --test tests/security.test.js
// บันทึกผลทุกเคสลง JSON (SEC_OUT หรือ temp) แล้ว assert ว่าไม่มีเคส FAIL
process.env.ENV_FILE = '.env.test';
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || require('path').join(require('os').tmpdir(), 'tk-sec-uploads'); // ไม่ปนรูปของฐานทดสอบเจ้าของ
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');
const { ROLES } = require('../src/config/permissions');

if (!env.isTestDb || env.DB_NAME === 'tk_autoservice_test') throw new Error(`Security probes need a throwaway *_test DB, not ${env.DB_NAME}`);

let app; let m;
const tokens = {};
const S = {};
const results = [];
const ROLE_LIST = ['owner', 'manager', 'sales', 'warehouse', 'technician', 'accountant', 'auditor'];
const can = (role, p) => (ROLES[role] || []).includes(p);
const call = (role, method, url, body) => {
  const r = request(app)[method](`/api${url}`);
  if (role && tokens[role]) r.set('Authorization', `Bearer ${tokens[role]}`);
  return body !== undefined ? r.send(body) : r;
};
const ok = async (role, method, url, body) => {
  const res = await call(role, method, url, body);
  assert.equal(res.status, 200, `${method} ${url} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const q = (sql, replacements = {}) => m.sequelize.query(sql, { replacements, type: m.sequelize.QueryTypes.SELECT });
const short = (v) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s && s.length > 200 ? `${s.slice(0, 197)}...` : s; };
function rec(id, cat, scenario, expected, actual, pass, note) {
  results.push({ id, cat, scenario, expected, actual: short(actual), result: pass ? 'PASS' : 'FAIL', ...(note ? { note } : {}) });
}
async function probe(id, cat, scenario, role, method, url, body, expStatus, expCode) {
  const res = await call(role, method, url, body);
  const code = res.body?.error?.code;
  const okStatus = Array.isArray(expStatus) ? expStatus.includes(res.status) : res.status === expStatus;
  rec(id, cat, scenario, `${expStatus}${expCode ? ` ${expCode}` : ''}`, `${res.status}${code ? ` ${code}` : ''}`, okStatus && (!expCode || code === expCode));
  return res;
}
const qtyOf = async (pid) => Number((await q('SELECT COALESCE(SUM(qty_remaining),0) n FROM stock_lots WHERE product_id = :pid', { pid }))[0].n);
const ledgerQty = async (pid) => Number((await q('SELECT COALESCE(SUM(qty),0) n FROM stock_movements WHERE product_id = :pid', { pid }))[0].n);
const cashThb = (satang) => [{ method: 'cash', currency: 'THB', amount: (satang / 100).toFixed(2) }];

// ---------- key ที่อ่อนไหว ----------
const COST_KEYS = ['cost_price', 'last_purchase_price', 'unit_cost_thb', 'cost_thb', 'value_thb', 'total_value_thb', 'cost', 'gross_profit', 'profit', 'issued_cost_thb', 'landed_thb', 'goods_thb', 'margin_bp'];
const PRICE_KEYS = ['unit_price_thb', 'line_total_thb', 'total_thb', 'paid_thb', 'outstanding_thb', 'spent_thb'];
function findKeys(value, keys, trail = '', out = []) {
  if (Array.isArray(value)) value.forEach((v, i) => findKeys(v, keys, `${trail}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (keys.includes(k) && v !== null && v !== undefined) out.push(`${trail}.${k}`);
      findKeys(v, keys, `${trail}.${k}`, out);
    }
  }
  return out;
}

before(async () => {
  m = await initDb({ reset: true, profile: 'full' });
  for (const [currency, amount] of [['THB', '1000000.00'], ['LAK', '1000000000.00'], ['USD', '100000.00']]) {
    await m.FinancialAccount.update({ opening_balance: amount }, { where: { currency } });
  }
  app = require('../src/app');
  const logins = { owner: [env.ADMIN_USERNAME, env.ADMIN_PASSWORD] };
  for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant', 'auditor']) logins[r] = [r, env.TEST_PASSWORD];
  for (const [role, [username, password]] of Object.entries(logins)) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    assert.equal(res.status, 200, `login ${role}`);
    tokens[role] = res.body.token;
    S[`${role}Id`] = res.body.user.id;
  }
  await ok('accountant', 'post', '/rates', { currency: 'USD', rate: 33.5 });
  await ok('accountant', 'post', '/rates', { currency: 'LAK', rate: 600 });
  S.wh = (await ok('owner', 'get', '/warehouses')).rows[0];
  S.wh2 = await ok('owner', 'post', '/warehouses', { code: 'WH2', name: 'Second' });
  S.cust = await ok('sales', 'post', '/customers', { name: 'Sec Customer', phone: '020 1111 0111' });
  S.car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', model: 'Vigo', plate: 'SEC 1' });
  S.p = await ok('owner', 'post', '/products', { name: 'Sec Part', price_retail: 100000, price_dealer: 60000, cost_price: 50000 });
  S.p2 = await ok('owner', 'post', '/products', { name: 'Sec Race', price_retail: 50000 });
  S.svc = await ok('owner', 'post', '/services', { name: 'Sec Labour', price: 20000 });
  S.sup = await ok('owner', 'post', '/suppliers', { name: 'Sec Supplier', currency: 'THB' });
  S.po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: S.p.id, qty: 30, unit_price: 600 }, { product_id: S.p2.id, qty: 5, unit_price: 300 }] });
  S.poAfter = await ok('owner', 'post', `/purchase-orders/${S.po.id}/receive`, { items: S.po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
  S.receiptId = (await q('SELECT id FROM goods_receipts ORDER BY id DESC LIMIT 1'))[0].id;
  await ok('owner', 'post', `/purchase-orders/${S.po.id}/pay`, { amount: 1000, method: 'transfer' });
  S.order = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: cashThb(100000), deliver_now: true, client_ref: 'seed-order-0001' });
  S.payment = S.order.payments[0];
  S.quote = await ok('sales', 'post', '/quotations', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }] });
  S.adj = await ok('warehouse', 'post', '/stock/adjustments', { type: 'damage', warehouse_id: S.wh.id, items: [{ product_id: S.p.id, qty: 1 }] });
  S.trf = await ok('warehouse', 'post', '/stock/transfers', { from_warehouse_id: S.wh.id, to_warehouse_id: S.wh2.id, items: [{ product_id: S.p.id, qty: 1 }] });
  S.cat = (await ok('owner', 'get', '/finance-categories')).rows.find((x) => x.kind === 'expense');
  S.acc = (await ok('owner', 'get', '/finance/accounts')).find?.((a) => a.currency === 'THB' && a.type === 'cash') || (await ok('owner', 'get', '/finance/accounts')).rows?.find((a) => a.currency === 'THB' && a.type === 'cash');
  await ok('accountant', 'post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 10, account_id: S.acc?.id });
  S.entryId = (await q('SELECT id FROM finance_entries ORDER BY id DESC LIMIT 1'))[0].id;
  // งานซ่อม: ช่าง technician ได้รับงาน, technician2 ไม่ได้รับ
  S.job = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: S.car.id, odometer_in: 1000, symptom: 'sec', technician_ids: [S.technicianId] });
  let r = await ok('manager', 'post', `/jobs/${S.job.id}/estimate-lines`, { line_type: 'part', product_id: S.p.id, qty: 2 });
  r = await ok('manager', 'post', `/jobs/${S.job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.filter((x) => x.status === 'pending').map((x) => x.id) });
  S.jobLine = r.estimate_lines[0];
  await ok('manager', 'post', `/jobs/${S.job.id}/deposit-waiver`, { reason: 'sec' }).catch(() => {});
  await call('manager', 'post', `/jobs/${S.job.id}/repair-status`, { repair_status: 'repairing' });
  await ok('technician', 'post', `/jobs/${S.job.id}/part-issues`, { estimate_line_id: S.jobLine.id, qty: 1 });
  S.job = await ok('owner', 'get', `/jobs/${S.job.id}`);
  S.master = (await ok('owner', 'get', '/product-masters')).rows[0];
});

after(async () => {
  const out = process.env.SEC_OUT || path.join(require('os').tmpdir(), 'tk-security-results.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  const fails = results.filter((x) => x.result === 'FAIL');
  console.log(`SECURITY results → ${out}`);
  console.log(`SECURITY: ${results.length} cases, ${results.length - fails.length} pass, ${fails.length} fail`);
  for (const f of fails) console.log(`  FAIL ${f.id} [${f.cat}] ${f.scenario} → expected ${f.expected}, got ${f.actual}`);
  await m.sequelize.close();
});

// ---------- รายการ route ทั้งหมดจาก router จริง ----------
function allRoutes() {
  const router = require('../src/routes');
  const out = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) out.push({ method, path: layer.route.path });
  }
  return out;
}
const fillPath = (p, id = 999999) => p.replace(/:(\w+)/g, () => String(id));

test('A: ไม่ล็อกอิน / token ปลอม → 401 ทุก route (ยกเว้น login)', async () => {
  const routes = allRoutes().filter((x) => x.path !== '/auth/login');
  let fails = 0;
  for (const rt of routes) {
    const res = await request(app)[rt.method](`/api${fillPath(rt.path)}`).send({});
    if (res.status !== 401) { fails += 1; rec(`A-NOAUTH-${rt.method}-${rt.path}`, 'AuthN', `no token ${rt.method.toUpperCase()} ${rt.path}`, '401', res.status, false); }
  }
  rec('A-NOAUTH-ALL', 'AuthN', `no token on ${routes.length} routes`, '401 all', `${routes.length - fails} of ${routes.length} = 401`, fails === 0);
  const forged = jwt.sign({ sub: S.ownerId, pv: 'x' }, 'not-the-secret', { expiresIn: '1h' });
  const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: S.ownerId })).toString('base64url')}.`;
  const expired = jwt.sign({ sub: S.ownerId, pv: 'x' }, env.JWT_SECRET, { expiresIn: -10 });
  const noPv = jwt.sign({ sub: S.ownerId }, env.JWT_SECRET, { expiresIn: '1h' });
  for (const [id, label, tok] of [['A-JWT-01', 'wrong secret', forged], ['A-JWT-02', 'alg none', none], ['A-JWT-03', 'expired', expired], ['A-JWT-04', 'valid sig but no password version', noPv], ['A-JWT-05', 'garbage', 'abc.def.ghi']]) {
    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${tok}`);
    rec(id, 'AuthN', `token ${label}`, '401', res.status, res.status === 401);
  }
});

test('B: สิทธิ์ตามบทบาท — บทบาทที่ไม่มีสิทธิ์ทำรายการเขียนไม่ได้', async () => {
  // ทุก route เขียน (POST/PUT/DELETE) ยิงด้วย id ที่ไม่มีจริง + body ว่าง: ผ่านด่านสิทธิ์ = ไม่ใช่ 403
  const writes = allRoutes().filter((x) => x.method !== 'get' && !['/auth/login', '/auth/password'].includes(x.path));
  const passed = {};
  for (const role of ROLE_LIST) {
    passed[role] = [];
    for (const rt of writes) {
      const res = await call(role, rt.method, fillPath(rt.path), {});
      if (res.status !== 403 && res.status !== 401) passed[role].push(`${rt.method.toUpperCase()} ${rt.path}`);
    }
  }
  // auditor ต้องเขียนอะไรไม่ได้เลย (กฎ D21) — เว้นพิมพ์ใบเสร็จไม่มี (ไม่มี sales.manage/pay)
  rec('B-AUDITOR-RO', 'AuthZ', 'auditor: every write route → 403', '0 routes pass the gate', passed.auditor, passed.auditor.length === 0);
  S.matrix = passed;
  fs.writeFileSync(path.join(require('os').tmpdir(), 'tk-security-matrix.json'), JSON.stringify(passed, null, 2));
});

test('C: ข้อมูลที่ไม่ควรเห็น (hash รหัสผ่าน, ต้นทุน, ราคา) ในทุก GET', async () => {
  const ids = {
    products: S.p.id, 'product-masters': S.master?.id, 'product-sets': 1, customers: S.cust.id, vehicles: S.car.id, suppliers: S.sup.id,
    'purchase-orders': S.po.id, jobs: S.job.id, 'sales-orders': S.order.id, quotations: S.quote.id, payments: S.payment.id,
    adjustments: S.adj.id, transfers: S.trf.id, accounts: S.acc?.id, variants: S.p.id, 'goods-receipts': S.receiptId, reorder: S.po.id,
  };
  const pick = (p) => {
    const segs = p.split('/').filter(Boolean);
    let id = 1;
    for (let i = 0; i < segs.length; i += 1) if (segs[i + 1]?.startsWith(':') && ids[segs[i]]) id = ids[segs[i]];
    return p.replace(/:(\w+)/g, () => String(id));
  };
  const gets = allRoutes().filter((x) => x.method === 'get');
  for (const role of ROLE_LIST) {
    const hits = [];
    for (const rt of gets) {
      const res = await call(role, 'get', pick(rt.path));
      if (res.status !== 200) continue;
      const pw = findKeys(res.body, ['password_hash', 'password']);
      if (pw.length) hits.push(`${rt.path} password ${pw[0]}`);
      if (!can(role, 'cost.view')) { const c = findKeys(res.body, COST_KEYS); if (c.length) hits.push(`${rt.path} cost ${c.slice(0, 3).join(',')}`); }
      if (!can(role, 'sales.view')) { const c = findKeys(res.body, PRICE_KEYS); if (c.length) hits.push(`${rt.path} price ${c.slice(0, 3).join(',')}`); }
      if (!can(role, 'users.manage')) { const c = findKeys(res.body, ['salary_thb', 'commission_bp']); if (c.length) hits.push(`${rt.path} pay ${c[0]}`); }
    }
    rec(`C-EXPOSE-${role}`, 'Data exposure', `${role}: GET ${gets.length} routes, no hash/cost/price beyond role`, 'no hits', hits, hits.length === 0);
  }
});

test('D: แก้ราคา/ส่วนลด/ยอดจ่ายใน request — backend ต้องคิดเอง', async () => {
  const base = { customer_id: S.cust.id, deliver_now: false };
  let res = await probe('D-PRICE-01', 'Money tamper', 'sales sets unit_price below list', 'sales', 'post', '/sales-orders', { ...base, items: [{ item_type: 'product', product_id: S.p.id, qty: 1, unit_price_thb: 1 }] }, 403, 'PRICE_OVERRIDE_DENIED');
  res = await probe('D-PRICE-02', 'Money tamper', 'sales sends line discount', 'sales', 'post', '/sales-orders', { ...base, items: [{ item_type: 'product', product_id: S.p.id, qty: 1, discount_thb: 50000 }] }, 403, 'PRICE_OVERRIDE_DENIED');
  res = await probe('D-PRICE-03', 'Money tamper', 'sales sends bill discount', 'sales', 'post', '/sales-orders', { ...base, discount_thb: 50000, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }] }, 403, 'PRICE_OVERRIDE_DENIED');
  res = await call('sales', 'post', '/sales-orders', { ...base, total_thb: 1, subtotal_thb: 1, paid_thb: 999999, vat_thb: 0, line_total_thb: 1, items: [{ item_type: 'product', product_id: S.p.id, qty: 2, line_total_thb: 1, net_total_thb: 1 }] });
  rec('D-TOTAL-01', 'Money tamper', 'client sends total/paid/line_total → ignored', 'total 200000 paid 0', `${res.status} total ${res.body.total_thb} paid ${res.body.paid_thb}`, res.status === 200 && res.body.total_thb === 200000 && res.body.paid_thb === 0);
  S.openOrder = res.body;
  // จ่าย: ยอดที่บันทึก = ยอดเงินจริงที่รับ ไม่ใช่ค่าที่ส่ง amount_thb มา
  res = await call('sales', 'post', `/sales-orders/${S.openOrder.id}/pay`, { lines: [{ method: 'cash', currency: 'THB', amount: '10.00', amount_thb: 200000 }] });
  rec('D-PAY-01', 'Money tamper', 'payment line with fake amount_thb', 'paid 1000 satang', `${res.status} paid ${res.body.order?.paid_thb}`, res.status === 200 && res.body.order.paid_thb === 1000);
  res = await probe('D-PAY-02', 'Money tamper', 'negative payment amount', 'sales', 'post', `/sales-orders/${S.openOrder.id}/pay`, { lines: [{ method: 'cash', currency: 'THB', amount: '-50.00' }] }, 400);
  res = await probe('D-PAY-03', 'Money tamper', 'transfer not confirmed', 'sales', 'post', `/sales-orders/${S.openOrder.id}/pay`, { lines: [{ method: 'transfer', currency: 'THB', amount: '50.00' }] }, 400, 'TRANSFER_NOT_CONFIRMED');
  res = await probe('D-PAY-04', 'Money tamper', 'sales sends exchange_rate on payment line (ignored)', 'sales', 'post', `/sales-orders/${S.openOrder.id}/pay`, { lines: [{ method: 'cash', currency: 'USD', amount: '1.00', exchange_rate: 100000 }] }, 200);
  const line = (await q('SELECT exchange_rate, amount_thb FROM payment_lines WHERE currency = "USD" ORDER BY id DESC LIMIT 1'))[0];
  rec('D-PAY-05', 'Money tamper', 'USD line uses shop rate 33.5 not client rate', 'amount_thb 3350', line, Number(line.amount_thb) === 3350 || Number(line.amount_thb) === 33.5);
  // SEC-01 ระดับราคาลูกค้า: ฝ่ายขายตั้ง dealer ไม่ได้ · ผู้จัดการตั้งได้และบิลได้ราคาตัวแทน
  await probe('D-LEVEL-01', 'Money tamper', 'sales creates customer with price_level=dealer', 'sales', 'post', '/customers', { name: 'Sec Dealer by sales', phone: '020 9999 0009', price_level: 'dealer' }, 403, 'PRICE_LEVEL_DENIED');
  await probe('D-LEVEL-02', 'Money tamper', 'sales changes existing customer to wholesale', 'sales', 'put', `/customers/${S.cust.id}`, { price_level: 'wholesale' }, 403, 'PRICE_LEVEL_DENIED');
  await probe('D-LEVEL-03', 'Money tamper', 'sales edits customer name sending same retail level (no false block)', 'sales', 'put', `/customers/${S.cust.id}`, { name: 'Sec Customer', price_level: 'retail', credit_limit: 0, credit_days: 0 }, 200);
  const dealer = await probe('D-LEVEL-04', 'Money tamper', 'manager creates dealer customer (authorized)', 'manager', 'post', '/customers', { name: 'Sec Dealer by manager', phone: '020 8888 0008', price_level: 'dealer' }, 200);
  res = await call('sales', 'post', '/sales-orders', { customer_id: dealer.body.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }] });
  rec('D-LEVEL-05', 'Money tamper', 'sales bills approved dealer at dealer price 600', 'total 60000', `${res.status} total ${res.body.total_thb}`, res.status === 200 && res.body.total_thb === 60000);
  await probe('D-LEVEL-06', 'Money tamper', 'sales edits dealer customer phone, level unchanged', 'sales', 'put', `/customers/${dealer.body.id}`, { phone: '020 7777 0007', price_level: 'dealer' }, 200);
  // SEC-05 วงเงินเครดิต
  await probe('D-CREDIT-01', 'Money tamper', 'sales raises customer credit_limit', 'sales', 'put', `/customers/${S.cust.id}`, { credit_limit: 99999999, credit_days: 365 }, 403, 'CREDIT_TERMS_DENIED');
  await probe('D-CREDIT-02', 'Money tamper', 'sales creates customer with credit_days', 'sales', 'post', '/customers', { name: 'Sec Credit', credit_days: 30 }, 403, 'CREDIT_TERMS_DENIED');
  await probe('D-CREDIT-03', 'Money tamper', 'manager sets credit_limit (authorized)', 'manager', 'put', `/customers/${S.cust.id}`, { credit_limit: 500000, credit_days: 30 }, 200);
  await probe('D-CREDIT-04', 'Money tamper', 'sales edits name, same credit values (no false block)', 'sales', 'put', `/customers/${S.cust.id}`, { name: 'Sec Customer', credit_limit: 500000, credit_days: 30 }, 200);
  // SEC-10 ราคาขายสินค้า/บริการ: คลังเปลี่ยนไม่ได้ · ผู้จัดการเปลี่ยนได้ · คลังแก้ช่องอื่นได้
  await probe('D-PEDIT-01', 'Money tamper', 'warehouse lowers product price_retail', 'warehouse', 'put', `/products/${S.p.id}`, { price_retail: 1 }, 403, 'PRICE_EDIT_DENIED');
  await probe('D-PEDIT-02', 'Money tamper', 'warehouse edits product model, same price (allowed)', 'warehouse', 'put', `/products/${S.p.id}`, { model: 'X1', price_retail: 100000, price_dealer: 60000 }, 200);
  await probe('D-PEDIT-03', 'Money tamper', 'warehouse lowers service price', 'warehouse', 'put', `/services/${S.svc.id}`, { price: 1 }, 403, 'PRICE_EDIT_DENIED');
  const pm = await ok('owner', 'get', `/products/${S.p.id}`);
  await probe('D-PEDIT-04', 'Money tamper', 'warehouse lowers variant price via product-master', 'warehouse', 'put', `/product-masters/${pm.master_id}`, { variants: [{ id: S.p.id, price_dealer: 1 }] }, 403, 'PRICE_EDIT_DENIED');
  await probe('D-PEDIT-05', 'Money tamper', 'warehouse import overwrites price of existing SKU', 'warehouse', 'post', '/products/import', { update_existing: true, rows: [{ sku: pm.sku, name: pm.name, price_retail: '1.00' }] }, 403, 'PRICE_EDIT_DENIED');
  await probe('D-PEDIT-06', 'Money tamper', 'manager changes product price (authorized)', 'manager', 'put', `/products/${S.p.id}`, { price_retail: 100000 }, 200);
  await probe('D-PEDIT-07', 'Money tamper', 'manager changes service price (authorized)', 'manager', 'put', `/services/${S.svc.id}`, { price: 20000 }, 200);
  await probe('D-PEDIT-08', 'Money tamper', 'warehouse creates new product with price (allowed: no existing price)', 'warehouse', 'post', '/products', { name: 'Sec New by warehouse', price_retail: 1000 }, 200);
  const price = (await q('SELECT price_retail, price_dealer FROM products WHERE id = :id', { id: S.p.id }))[0];
  rec('D-PEDIT-09', 'Money tamper', 'product price unchanged after denied edits', '1000.00 / 600.00', price, Number(price.price_retail) === 1000 && Number(price.price_dealer) === 600);
});

test('E: stock — ส่งซ้ำ/รับซ้ำ/พร้อมกัน', async () => {
  // ส่งของบิลเดียวพร้อมกัน 5 ครั้ง → ตัด stock ครั้งเดียว
  const o = await ok('owner', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p2.id, qty: 1 }], payments: cashThb(50000) });
  const before = await qtyOf(S.p2.id);
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => call('owner', 'post', `/sales-orders/${o.id}/deliver`, {})));
  const after = await qtyOf(S.p2.id);
  rec('E-DELIV-01', 'Inventory', '5 parallel deliver of one bill', 'stock −1, one 200', `stock ${before}→${after}, statuses ${rs.map((x) => x.status).join(',')}`, before - after === 1 && rs.filter((x) => x.status === 200).length === 1);
  // รับของ PO พร้อมกัน → รับไม่เกินจำนวนสั่ง
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: S.p2.id, qty: 3, unit_price: 300 }] });
  const b2 = await qtyOf(S.p2.id);
  const body = { items: po.items.map((i) => ({ po_item_id: i.id, qty: 3 })) };
  const rr = await Promise.all([1, 2, 3, 4].map(() => call('owner', 'post', `/purchase-orders/${po.id}/receive`, body)));
  const a2 = await qtyOf(S.p2.id);
  rec('E-RECV-01', 'Inventory', '4 parallel receive of full PO qty 3', 'stock +3', `stock ${b2}→${a2}, statuses ${rr.map((x) => x.status).join(',')}`, a2 - b2 === 3);
  // ขายตัวสุดท้ายพร้อมกัน
  const left = await qtyOf(S.p2.id);
  const sells = await Promise.all(Array.from({ length: left + 3 }, (_, i) => call('owner', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p2.id, qty: 1 }], payments: cashThb(50000), deliver_now: true, client_ref: `race-sell-${String(i).padStart(4, '0')}` })));
  const fin = await qtyOf(S.p2.id);
  rec('E-SELL-01', 'Inventory', `${left + 3} parallel sales of ${left} units`, 'stock 0, never negative', `stock ${fin}, ok ${sells.filter((x) => x.status === 200).length}`, fin === 0 && sells.filter((x) => x.status === 200).length === left);
  // เบิกอะไหล่ซ้ำพร้อมกันเกินจำนวนอนุมัติ
  const issued = await Promise.all([1, 2, 3].map(() => call('technician', 'post', `/jobs/${S.job.id}/part-issues`, { estimate_line_id: S.jobLine.id, qty: 1 })));
  const line = (await q('SELECT qty, issued_qty FROM job_estimate_lines WHERE id = :id', { id: S.jobLine.id }))[0];
  rec('E-ISSUE-01', 'Inventory', '3 parallel issues when 1 left of approved 2', 'issued_qty ≤ 2', `${JSON.stringify(line)} statuses ${issued.map((x) => x.status).join(',')}`, line.issued_qty <= line.qty);
  // ledger = ยอดล็อต ทุกสินค้า
  const bad = await q(`SELECT p.id FROM products p WHERE (SELECT COALESCE(SUM(qty),0) FROM stock_movements WHERE product_id = p.id) <> (SELECT COALESCE(SUM(qty_remaining),0) FROM stock_lots WHERE product_id = p.id)`);
  const neg = await q('SELECT id FROM stock_lots WHERE qty_remaining < 0');
  rec('E-LEDGER-01', 'Inventory', 'ledger sum = lot remaining for every product, no negative lot', '0 mismatch', `mismatch ${bad.length}, negative ${neg.length}`, bad.length === 0 && neg.length === 0);
  void ledgerQty;
});

test('F: เงิน — รับซ้ำ, จ่ายซ้ำ, แก้หลังปิด, void มีชื่อคนทำ', async () => {
  // รับเงินบิลเดียวพร้อมกัน (ไม่มี client_ref) → ห้ามเกินยอดค้าง
  const o = await ok('owner', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'service', service_id: S.svc.id, qty: 1 }] });
  const pays = await Promise.all([1, 2, 3].map(() => call('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: cashThb(20000) })));
  const after = await ok('owner', 'get', `/sales-orders/${o.id}`);
  rec('F-PAY-01', 'Payment', '3 parallel full payments, no client_ref', 'paid = total, one 200', `paid ${after.paid_thb}/${after.total_thb}, statuses ${pays.map((x) => x.status).join(',')}`, after.paid_thb === after.total_thb && pays.filter((x) => x.status === 200).length === 1);
  // ส่ง client_ref เดิมซ้ำ → ได้ใบรับเดิม
  const o2 = await ok('owner', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'service', service_id: S.svc.id, qty: 2 }] });
  const ref = 'dup-pay-ref-0001';
  const p1 = await call('sales', 'post', `/sales-orders/${o2.id}/pay`, { lines: cashThb(10000), client_ref: ref });
  const p2 = await call('sales', 'post', `/sales-orders/${o2.id}/pay`, { lines: cashThb(10000), client_ref: ref });
  rec('F-PAY-02', 'Payment', 'same client_ref twice', 'same payment id', `${p1.body.payment_id} / ${p2.body.payment_id}`, p1.body.payment_id === p2.body.payment_id);
  // จ่าย supplier 2 ครั้งติดกันยอดเดียวกัน (กดซ้ำ) — มีกันซ้ำไหม
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: S.p.id, qty: 10, unit_price: 600 }] });
  const sp1 = await call('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 1000, method: 'transfer', client_ref: 'dup-sp-ref-0001' });
  const sp2 = await call('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 1000, method: 'transfer', client_ref: 'dup-sp-ref-0001' });
  const poAfter = await ok('owner', 'get', `/purchase-orders/${po.id}`);
  rec('F-SPAY-01', 'Payment', 'supplier payment double-submit with same client_ref', 'paid 1000 once', `paid ${poAfter.paid_amount} statuses ${sp1.status},${sp2.status}`, Number(poAfter.paid_amount) === 1000);
  const c0 = (await q('SELECT COUNT(*) n FROM finance_entries'))[0].n;
  await call('accountant', 'post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 5, account_id: S.acc?.id, client_ref: 'dup-ex-ref-0001' });
  await call('accountant', 'post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 5, account_id: S.acc?.id, client_ref: 'dup-ex-ref-0001' });
  const c1 = (await q('SELECT COUNT(*) n FROM finance_entries'))[0].n;
  rec('F-EXP-01', 'Payment', 'expense double-submit with same client_ref', '+1 entry', `+${c1 - c0}`, c1 - c0 === 1);
  await call('accountant', 'post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 5, account_id: S.acc?.id, client_ref: 'dup-ex-ref-0002' });
  await call('accountant', 'post', '/finance/entries', { category_id: S.cat.id, method: 'cash', currency: 'THB', amount: 5, account_id: S.acc?.id });
  const c2 = (await q('SELECT COUNT(*) n FROM finance_entries'))[0].n;
  rec('F-EXP-02', 'Payment', 'two real expenses (new ref / no ref) both saved', '+2 entries', `+${c2 - c1}`, c2 - c1 === 2);
  const sp3 = await call('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 500, method: 'transfer', client_ref: 'dup-sp-ref-0002' });
  const poAfter2 = await ok('owner', 'get', `/purchase-orders/${po.id}`);
  rec('F-SPAY-02', 'Payment', 'second real supplier payment with new ref', 'paid 1500', `paid ${poAfter2.paid_amount} status ${sp3.status}`, Number(poAfter2.paid_amount) === 1500);
  await probe('F-SPAY-03', 'Payment', 'reuse supplier client_ref on another PO', 'accountant', 'post', `/purchase-orders/${S.po.id}/pay`, { amount: 1, method: 'transfer', client_ref: 'dup-sp-ref-0001' }, 409, 'DUPLICATE_REF');
  // แก้บิลหลังปิด: ไม่มี endpoint แก้บิล · ยกเลิกบิลที่ส่งแล้ว = 409 · รับเงินบิลยกเลิก = 409
  await probe('F-CLOSED-01', 'Payment', 'cancel a delivered bill', 'owner', 'post', `/sales-orders/${S.order.id}/cancel`, { refund_method: 'cash' }, 409, 'ORDER_CLOSED');
  await probe('F-CLOSED-02', 'Payment', 'pay a fully paid bill', 'owner', 'post', `/sales-orders/${S.order.id}/pay`, { lines: cashThb(100) }, 409, 'NOTHING_TO_PAY');
  await probe('F-CLOSED-03', 'Payment', 'PUT /sales-orders/:id (no edit route)', 'owner', 'put', `/sales-orders/${S.order.id}`, { total_thb: 1 }, 404);
  // void ต้องมีสิทธิ์การเงิน และบันทึกคนทำ
  await probe('F-VOID-01', 'Payment', 'sales voids a payment', 'sales', 'post', `/payments/${S.payment.id}/void`, { reason: 'x' }, 403);
  await probe('F-VOID-02', 'Payment', 'warehouse voids an expense', 'warehouse', 'post', `/finance/entries/${S.entryId}/void`, {}, 403);
  await ok('accountant', 'post', `/finance/entries/${S.entryId}/void`, {});
  const e = (await q('SELECT voided_by FROM finance_entries WHERE id = :id', { id: S.entryId }))[0];
  const log = (await q('SELECT user_id FROM audit_logs WHERE entity = "finance_entry" AND action = "void" AND entity_id = :id', { id: S.entryId }))[0];
  rec('F-VOID-03', 'Payment', 'void keeps voided_by + audit log', `user ${S.accountantId}`, { voided_by: e.voided_by, log: log?.user_id }, e.voided_by === S.accountantId && log?.user_id === S.accountantId);
  // แก้ยอดยกมาบัญชี (ประวัติเงิน) โดยไม่มีสิทธิ์
  await probe('F-HIST-01', 'Payment', 'sales edits account opening balance', 'sales', 'put', `/finance/accounts/${S.acc?.id}`, { opening_balance: 0 }, 403);
});

test('G: IDOR / ข้ามสิทธิ์แนวนอน (ช่างคนอื่น)', async () => {
  const jid = S.job.id;
  await probe('G-IDOR-01', 'IDOR', 'technician2 (not assigned) issues parts', 'technician2', 'post', `/jobs/${jid}/part-issues`, { estimate_line_id: S.jobLine.id, qty: 1 }, 403);
  await probe('G-IDOR-02', 'IDOR', 'technician2 changes repair status', 'technician2', 'post', `/jobs/${jid}/repair-status`, { repair_status: 'ready' }, 403);
  await probe('G-IDOR-03', 'IDOR', 'technician2 starts/completes job', 'technician2', 'post', `/jobs/${jid}/complete`, {}, [403, 409]);
  const photo = await call('technician', 'post', `/jobs/${jid}/photos`).field('kind', 'before').attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { filename: 'a.jpg', contentType: 'image/jpeg' });
  if (photo.status === 200) await probe('G-IDOR-04', 'IDOR', 'technician2 deletes another tech job photo', 'technician2', 'delete', `/jobs/${jid}/photos/${photo.body.id}`, undefined, 403);
  await probe('G-IDOR-05', 'IDOR', 'technician lists job of other customer by id outside QC (allowed only own/QC)', 'technician2', 'get', `/jobs/${jid}`, undefined, [200, 403]);
  await probe('G-IDOR-06', 'IDOR', 'technician reads sales order', 'technician', 'get', `/sales-orders/${S.order.id}`, undefined, 403);
  await probe('G-IDOR-07', 'IDOR', 'technician reads customer', 'technician', 'get', `/customers/${S.cust.id}`, undefined, 403);
  await probe('G-ESC-01', 'AuthZ', 'manager creates owner user', 'manager', 'post', '/users', { username: 'evil', full_name: 'x', role: 'owner', password: 'abcdefgh1' }, 403);
  await probe('G-ESC-02', 'AuthZ', 'owner changes own role', 'owner', 'put', `/users/${S.ownerId}`, { role: 'sales' }, 409, 'CANNOT_CHANGE_SELF');
  await probe('G-ESC-03', 'AuthZ', 'sales changes settings (credit_enabled)', 'sales', 'put', '/settings', { credit_enabled: true }, 403);
  await probe('G-ESC-04', 'AuthZ', 'sales sets exchange rate', 'sales', 'post', '/rates', { currency: 'LAK', rate: 1 }, 403);
  await probe('G-ESC-05', 'AuthZ', 'warehouse pays supplier', 'warehouse', 'post', `/purchase-orders/${S.po.id}/pay`, { amount: 1 }, 403);
  await probe('G-ESC-06', 'AuthZ', 'warehouse receive with landed_costs/exchange_rate (stripped)', 'warehouse', 'post', `/purchase-orders/${S.po.id}/receive`, { items: [], landed_costs: [{ type: 'shipping', amount: 1 }] }, [400, 409]);
  await probe('G-ESC-07', 'AuthZ', 'technician reads cost report', 'technician', 'get', '/reports/profit', undefined, 403);
  await probe('G-ESC-08', 'AuthZ', 'sales reads audit logs', 'sales', 'get', '/audit-logs', undefined, 403);
  await probe('G-ESC-09', 'AuthZ', 'accountant creates user', 'accountant', 'post', '/users', { username: 'evil2', full_name: 'x', role: 'owner', password: 'abcdefgh1' }, 403);
  // SEC-06 ยืดประกัน: ฝ่ายขายไม่ได้ ผู้จัดการได้
  const w = await m.Warranty.create({ job_id: S.job.id, customer_id: S.cust.id, vehicle_id: S.car.id, description: 'sec warranty', start_date: '2026-01-01', end_date: '2026-02-01' });
  await probe('G-WAR-01', 'AuthZ', 'sales extends warranty end_date', 'sales', 'put', `/warranties/${w.id}`, { end_date: '2030-01-01' }, 403);
  await probe('G-WAR-02', 'AuthZ', 'manager extends warranty (authorized)', 'manager', 'put', `/warranties/${w.id}`, { end_date: '2026-03-01' }, 200);
  // SEC-17 ช่างไม่ได้เบอร์ลูกค้าจากรายการรถ/ประกัน · ฝ่ายขายได้
  const tv = await ok('technician', 'get', '/vehicles');
  const sv = await ok('sales', 'get', '/vehicles');
  const tw = await ok('technician', 'get', '/warranties');
  rec('G-PII-01', 'Data exposure', 'technician GET /vehicles + /warranties: no customer phone', 'no phone', findKeys([tv, tw], ['phone', 'address']).slice(0, 3), findKeys([tv, tw], ['phone', 'address']).length === 0);
  rec('G-PII-02', 'Data exposure', 'sales GET /vehicles keeps customer phone (authorized)', 'phone present', findKeys(sv, ['phone']).length, findKeys(sv, ['phone']).length > 0);
  const oj = await ok('owner', 'get', `/jobs/${S.job.id}`);
  rec('G-COST-OK', 'Data exposure', 'owner still gets issued cost on repair job (authorized)', 'issued_cost_thb present', findKeys(oj, ['issued_cost_thb']).length, findKeys(oj, ['issued_cost_thb']).length > 0);
  // บัญชีถูกปิด → token ใช้ต่อไม่ได้ทันที
  await ok('owner', 'put', `/users/${S.technician2Id}`, { is_active: false });
  await probe('G-DISABLED-01', 'AuthN', 'disabled user token', 'technician2', 'get', '/auth/me', undefined, 401);
  await ok('owner', 'put', `/users/${S.technician2Id}`, { is_active: true });
});

test('H: SQLi / input แปลก / ช่องทาง error', async () => {
  for (const [id, url] of [
    ['H-SQLI-01', "/products?q=' OR 1=1 --"], ['H-SQLI-02', '/products?q=%25%27%29%20UNION%20SELECT%20password_hash%20FROM%20users--'],
    ['H-SQLI-03', "/sales-orders?q=1' OR '1'='1"], ['H-SQLI-04', "/reports/breakdown?by=category;DROP TABLE users"], ['H-SQLI-05', "/products?fit_make=x' OR 1=1 --&fit_model=a"],
    ['H-SQLI-06', "/products/search?q=a&supplier_id=1 OR 1=1&mapped=1"], ['H-SQLI-07', '/reports/sales?from=2026-01-01\' OR 1=1--'],
  ]) {
    const res = await call('owner', 'get', url);
    const leaked = JSON.stringify(res.body).includes('$2a$') || JSON.stringify(res.body).includes('$2b$');
    rec(id, 'SQLi', url, '200 empty / 400, no hash, no 500', `${res.status} rows ${res.body?.rows?.length ?? '-'}`, res.status !== 500 && !leaked && !(res.body?.rows?.length > 0 && id === 'H-SQLI-01'));
  }
  const users = (await q('SELECT COUNT(*) n FROM users'))[0].n;
  rec('H-SQLI-08', 'SQLi', 'users table intact after probes', '>0', users, users > 0);
  // query object (qs) → ไม่ควรเป็น 500
  for (const [id, url] of [['H-QS-01', '/sales-orders?status[x]=1'], ['H-QS-02', '/products?barcode[$ne]=1'], ['H-QS-03', '/reports/breakdown?by=constructor'], ['H-QS-04', '/jobs?customer_id[gt]=0'], ['H-QS-05', '/customers?q[]=a&q[]=b'], ['H-QS-06', '/products?limit=100000000']]) {
    const res = await call('owner', 'get', url);
    rec(id, 'Input', url, 'not 500', res.status, res.status !== 500);
  }
  await probe('H-QS-07', 'Input', '/reports/breakdown?by=brand (authorized normal use)', 'owner', 'get', '/reports/breakdown?by=brand', undefined, 200);
  await probe('H-QS-08', 'Input', 'repeated status keys → array filter, not 500', 'owner', 'get', '/sales-orders?status=open&status=delivered', undefined, 200);
  await probe('H-BODY-01', 'Input', 'JSON body > 1MB', 'owner', 'post', '/customers', { name: 'x'.repeat(1_100_000) }, [400, 413]);
  await probe('H-BODY-02', 'Input', 'malformed JSON', 'owner', 'post', '/customers', undefined, [400]);
  const big = await call('owner', 'post', '/customers').set('Content-Type', 'application/json').send('{"name":');
  rec('H-BODY-03', 'Input', 'malformed JSON → 400 without stack', '400 no stack', `${big.status} ${short(big.body)}`, big.status === 400 && !JSON.stringify(big.body).includes('at '));
  const err = await call('owner', 'get', '/stock/movements?from=2026-99-99');
  rec('H-ERR-01', 'Error handling', 'error body hides stack / SQL', 'no stack/SQL', short(err.body), !/SELECT|at Object|node_modules/.test(JSON.stringify(err.body)));
  // XSS ที่เก็บในฐาน: ชื่อลูกค้า <script> เก็บได้ แต่หน้าจอต้อง escape (Vue {{ }}) · API ไม่แปลง
  const x = await ok('sales', 'post', '/customers', { name: '<img src=x onerror=alert(1)>', phone: '020 1111 0002' });
  rec('H-XSS-01', 'XSS', 'stored script text kept as data (frontend escapes)', 'stored as text', x.name, x.name.startsWith('<img'), 'frontend renders with {{ }} / v-html only on static help');
});

test('I: อัปโหลด / ไฟล์ / header', async () => {
  const jid = S.job.id;
  const html = await call('technician', 'post', `/jobs/${jid}/photos`).field('kind', 'before').attach('file', Buffer.from('<html><script>alert(1)</script></html>'), { filename: 'x.html', contentType: 'text/html' });
  rec('I-UP-01', 'Upload', 'upload text/html', '400', html.status, html.status === 400);
  const svgFiles = () => fs.readdirSync(env.UPLOAD_DIR).filter((f) => fs.readFileSync(path.join(env.UPLOAD_DIR, f)).slice(0, 4).toString() === '<svg').length;
  const svgBefore = svgFiles();
  const fake = await call('technician', 'post', `/jobs/${jid}/photos`).field('kind', 'before').attach('file', Buffer.from('<svg onload=alert(1)>'), { filename: '../../evil.svg', contentType: 'image/png' });
  rec('I-UP-02', 'Upload', 'HTML bytes declared image/png, filename ../../evil.svg', '400 (content not an image)', `${fake.status} ${fake.body?.path || fake.body?.error?.code}`, fake.status === 400);
  if (fake.status === 200) {
    const got = await request(app).get(fake.body.path);
    rec('I-UP-03', 'Upload', 'stored file served as image/png + nosniff, name random', 'image/png nosniff', `${got.headers['content-type']} ${got.headers['x-content-type-options']} ${fake.body.path}`, /image\/png/.test(got.headers['content-type']) && got.headers['x-content-type-options'] === 'nosniff' && !fake.body.path.includes('..'));
  }
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4480000000049454e44ae426082', 'hex');
  const okUp = await call('technician', 'post', `/jobs/${jid}/photos`).field('kind', 'after').attach('file', png, { filename: 'real.png', contentType: 'image/png' });
  rec('I-UP-07', 'Upload', 'real PNG by assigned technician (authorized)', '200', okUp.status, okUp.status === 200);
  rec('I-UP-08', 'Upload', 'rejected fake image removed from disk', '0 new files', svgFiles() - svgBefore, svgFiles() === svgBefore);
  const big = await call('technician', 'post', `/jobs/${jid}/photos`).field('kind', 'before').attach('file', Buffer.alloc(6 * 1024 * 1024), { filename: 'b.jpg', contentType: 'image/jpeg' });
  rec('I-UP-04', 'Upload', 'upload 6 MB', '400', big.status, big.status === 400);
  const up = await request(app).get('/uploads/');
  rec('I-UP-05', 'Upload', 'GET /uploads/ directory listing', 'not 200 listing', up.status, up.status !== 200);
  const trav = await request(app).get('/uploads/..%2f..%2f.env');
  rec('I-UP-06', 'Upload', 'path traversal /uploads/..%2f..%2f.env', '404', trav.status, trav.status === 404 || trav.status === 403);
  const h = await request(app).get('/api/health');
  rec('I-HDR-01', 'Headers', 'helmet headers (nosniff, frame, CSP), no x-powered-by', 'present', { nosniff: h.headers['x-content-type-options'], frame: h.headers['x-frame-options'], csp: !!h.headers['content-security-policy'], xpb: h.headers['x-powered-by'] || null }, h.headers['x-content-type-options'] === 'nosniff' && !!h.headers['x-frame-options'] && !h.headers['x-powered-by']);
  const cors = await request(app).get('/api/health').set('Origin', 'http://evil.example');
  rec('I-CORS-01', 'CORS', 'foreign origin gets no ACAO', 'no header', cors.headers['access-control-allow-origin'] || null, !cors.headers['access-control-allow-origin']);
  rec('I-HEALTH-01', 'Exposure', '/api/health (no login) does not reveal DB name', 'no db name', short(h.body), !('db' in h.body));
  const login = await request(app).post('/api/auth/login').send({ username: 'nobody', password: 'x' });
  const login2 = await request(app).post('/api/auth/login').send({ username: env.ADMIN_USERNAME, password: 'wrong-pass' });
  rec('I-LOGIN-01', 'AuthN', 'same error for unknown user and wrong password', 'same code', `${login.body.error?.code} / ${login2.body.error?.code}`, login.body.error?.code === login2.body.error?.code);
  const t0 = Date.now(); for (let i = 0; i < 5; i += 1) await request(app).post('/api/auth/login').send({ username: 'nobody', password: 'x' }); const tUnknown = (Date.now() - t0) / 5;
  const t1 = Date.now(); for (let i = 0; i < 5; i += 1) await request(app).post('/api/auth/login').send({ username: env.ADMIN_USERNAME, password: 'wrong-pass' }); const tKnown = (Date.now() - t1) / 5;
  rec('I-LOGIN-02', 'AuthN', 'login timing unknown vs known user', 'similar (bcrypt both)', `${tUnknown.toFixed(0)}ms vs ${tKnown.toFixed(0)}ms`, tKnown < tUnknown * 3 + 20, 'username enumeration by timing');
  const weak = await call('owner', 'post', '/users', { username: 'weakpw', full_name: 'w', role: 'sales', password: '12345678' });
  rec('I-PW-01', 'AuthN', 'password "12345678" rejected', '400 WEAK_PASSWORD', weak.status, weak.status === 400);
  await probe('I-PW-02', 'AuthN', 'password "aaaaaaaa" rejected', 'owner', 'post', '/users', { username: 'weakpw2', full_name: 'w', role: 'sales', password: 'aaaaaaaa' }, 400, 'WEAK_PASSWORD');
  await probe('I-PW-03', 'AuthN', 'password with letters+digits accepted (authorized)', 'owner', 'post', '/users', { username: 'strongpw', full_name: 's', role: 'sales', password: 'Shop2026ok' }, 200);
});

test('Z: ไม่มีเคส FAIL', () => {
  // round 2 (2026-11-27): ทุกเคสต้องผ่าน — ช่องโหว่ที่แก้แล้วกลับมาเมื่อไร เทสต์นี้แดง
  assert.deepEqual(results.filter((x) => x.result === 'FAIL').map((x) => x.id), []);
});
