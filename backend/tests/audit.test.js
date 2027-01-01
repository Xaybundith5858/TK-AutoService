// Production-readiness audit probes (docs/FULL_SYSTEM_AUDIT_REPORT.md)
// รันบนฐานทิ้งเท่านั้น: DB_NAME=tk_autoservice_audit_test node --test tests/audit.test.js
// ไม่ assert ทันที — บันทึกผลทุกเคส (ID, โมดูล, สถานการณ์, input, คาดหวัง, ได้จริง, ผ่าน/ไม่ผ่าน) ลงไฟล์ JSON (AUDIT_OUT หรือ temp)
process.env.ENV_FILE = '.env.test';
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');

if (!env.isTestDb || env.DB_NAME === 'tk_autoservice_test') throw new Error(`Audit probes need a throwaway *_test DB, not ${env.DB_NAME}`);

let app; let m;
const tokens = {};
const S = {};
const results = [];
const call = (role, method, url, body) => {
  const r = request(app)[method](`/api${url}`);
  if (role) r.set('Authorization', `Bearer ${tokens[role]}`);
  return body !== undefined ? r.send(body) : r;
};
const ok = async (role, method, url, body) => {
  const res = await call(role, method, url, body);
  assert.equal(res.status, 200, `${method} ${url} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const q = (sql, replacements = {}) => m.sequelize.query(sql, { replacements, type: m.sequelize.QueryTypes.SELECT });
const short = (v) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s && s.length > 160 ? `${s.slice(0, 157)}...` : s; };
/** บันทึกผล: expected = ข้อความ, pass = boolean */
function rec(id, module, scenario, input, expected, actual, pass) {
  results.push({ id, module, scenario, input: short(input), expected, actual: short(actual), result: pass ? 'PASS' : 'FAIL' });
}
/** ยิง API แล้วเทียบ status (และ code ถ้ามี) */
async function probe(id, module, scenario, role, method, url, body, expStatus, expCode) {
  const res = await call(role, method, url, body);
  const code = res.body?.error?.code;
  const pass = res.status === expStatus && (!expCode || code === expCode);
  rec(id, module, scenario, body ?? url, `${expStatus}${expCode ? ` ${expCode}` : ''}`, `${res.status}${code ? ` ${code}` : ''}`, pass);
  return res;
}
const qtyOf = async (pid) => Number((await q('SELECT COALESCE(SUM(qty_remaining),0) n FROM stock_lots WHERE product_id = :pid', { pid }))[0].n);
const cashThb = (satang) => [{ method: 'cash', currency: 'THB', amount: (satang / 100).toFixed(2) }];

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
  S.cust = await ok('sales', 'post', '/customers', { name: 'Audit Customer', phone: '020 1111 0111' });
  S.car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', model: 'Vigo', plate: 'AUD 1' });
  S.p = await ok('owner', 'post', '/products', { name: 'Audit Part', price_retail: 100000 }); // 1,000 บาท
  S.p2 = await ok('owner', 'post', '/products', { name: 'Audit Last Unit', price_retail: 50000 });
  S.supThb = await ok('owner', 'post', '/suppliers', { name: 'Audit THB Co', currency: 'THB' });
  S.supLak = await ok('owner', 'post', '/suppliers', { name: 'Audit LAK Co', currency: 'LAK' });
  // stock ตั้งต้นผ่านใบรับ PO บาท: Audit Part 20 ชิ้น ทุน 600 · Last Unit 1 ชิ้น ทุน 300
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, currency: 'THB', items: [{ product_id: S.p.id, qty: 20, unit_price: 600 }, { product_id: S.p2.id, qty: 1, unit_price: 300 }] });
  await ok('owner', 'post', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
});

after(async () => {
  const out = process.env.AUDIT_OUT || path.join(require('os').tmpdir(), 'tk-audit-results.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(`AUDIT results → ${out}`);
  const fails = results.filter((r) => r.result === 'FAIL');
  console.log(`AUDIT: ${results.length} cases, ${results.length - fails.length} pass, ${fails.length} fail`);
  for (const f of fails) console.log(`  FAIL ${f.id} ${f.scenario} → expected ${f.expected}, got ${f.actual}`);
  await m.sequelize.close();
});

test('V: input validation matrix (qty / price / discount / payment amount / stock adjust)', async () => {
  const item = (over) => ({ item_type: 'product', product_id: S.p.id, qty: 1, ...over });
  const order = (it, extra = {}) => ({ customer_id: S.cust.id, items: [it], ...extra });
  const cases = [
    ['qty=100', { qty: 100 }, 200], ['qty=0', { qty: 0 }, 400], ['qty=-1', { qty: -1 }, 400], ['qty=1.5', { qty: 1.5 }, 400],
    ['qty="ABC"', { qty: 'ABC' }, 400], ['qty="100ABC"', { qty: '100ABC' }, 400], ['qty=""', { qty: '' }, 400], ['qty=null', { qty: null }, 400],
    ['qty=1e20', { qty: 1e20 }, 400], ['qty="0x10"', { qty: '0x10' }, 400], ['qty=" 2 "', { qty: ' 2 ' }, 200],
  ];
  let n = 0;
  for (const [label, over, st] of cases) await probe(`V-QTY-${String(n += 1).padStart(2, '0')}`, 'Sales/order', `item ${label}`, 'owner', 'post', '/sales-orders', order(item(over)), st, st === 400 ? 'INVALID_NUMBER' : undefined);
  n = 0;
  for (const [label, v, st] of [['100000', 100000, 200], ['0', 0, 200], ['-1', -1, 400], ['1.5 (satang)', 1.5, 400], ['"ABC"', 'ABC', 400], ['1e20', 1e20, 400], ['"" (→ list?)', '', 400]]) {
    await probe(`V-PRICE-${String(n += 1).padStart(2, '0')}`, 'Sales/order', `unit_price_thb ${label} (owner)`, 'owner', 'post', '/sales-orders', order(item({ unit_price_thb: v })), st);
  }
  n = 0;
  for (const [label, v, st, code] of [['item disc 0', 0, 200], ['item disc = line', 100000, 200], ['item disc > line (>100%)', 100001, 400, 'INVALID_DISCOUNT'], ['item disc -1', -1, 400, 'INVALID_NUMBER'], ['item disc 1.5', 1.5, 400, 'INVALID_NUMBER']]) {
    await probe(`V-DISC-${String(n += 1).padStart(2, '0')}`, 'Sales/discount', label, 'owner', 'post', '/sales-orders', order(item({ discount_thb: v })), st, code);
  }
  await probe('V-DISC-06', 'Sales/discount', 'bill disc > subtotal', 'owner', 'post', '/sales-orders', order(item({}), { discount_thb: 100001 }), 400, 'INVALID_DISCOUNT');
  await probe('V-DISC-07', 'Sales/discount', 'bill disc negative', 'owner', 'post', '/sales-orders', order(item({}), { discount_thb: -5 }), 400, 'INVALID_NUMBER');
  await probe('V-DISC-08', 'Sales/discount', 'sales role item discount (no price_override)', 'sales', 'post', '/sales-orders', order(item({ discount_thb: 100 })), 403, 'PRICE_OVERRIDE_DENIED');
  await probe('V-DISC-09', 'Sales/discount', 'sales role bill discount', 'sales', 'post', '/sales-orders', order(item({}), { discount_thb: 100 }), 403, 'PRICE_OVERRIDE_DENIED');
  await probe('V-TAMP-01', 'Sales/price', 'sales role sends price below list (tamper)', 'sales', 'post', '/sales-orders', order(item({ unit_price_thb: 1 })), 403, 'PRICE_OVERRIDE_DENIED');
  const hi = await probe('V-TAMP-02', 'Sales/price', 'sales role sends price ABOVE list', 'sales', 'post', '/sales-orders', order(item({ unit_price_thb: 999999 })), 200);
  rec('V-TAMP-03', 'Sales/price', 'total computed server-side from DB price', { unit_price_thb: 999999 }, 'total = 999999 (server copies accepted price; list price not used)', hi.body.total_thb, hi.body.total_thb === 999999);
  await probe('V-DESC-01', 'Sales/order', 'description is a number (not string)', 'owner', 'post', '/sales-orders', order(item({ description: 12345 })), 400);

  // payment amounts on a fresh 1,000-baht order
  const o = await ok('owner', 'post', '/sales-orders', order(item({})));
  n = 0;
  for (const [label, line, st] of [
    ['THB "1.555"', { amount: '1.555' }, 400], ['THB -1', { amount: -1 }, 400], ['THB 0', { amount: 0 }, 400], ['THB "ABC"', { amount: 'ABC' }, 400],
    ['THB 1e13', { amount: 1e13 }, 400], ['LAK 1.5', { currency: 'LAK', amount: 1.5 }, 400], ['USD "0x10"', { currency: 'USD', amount: '0x10' }, 400],
    ['method "card"', { method: 'card', amount: 10 }, 400], ['transfer not confirmed', { method: 'transfer', amount: 10 }, 400],
  ]) {
    await probe(`V-PAY-${String(n += 1).padStart(2, '0')}`, 'Payments', label, 'owner', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'cash', currency: 'THB', ...line }] }, st);
  }
  await probe('V-PAY-10', 'Payments', 'transfer over balance (no change from transfer)', 'owner', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'transfer', received: true, currency: 'THB', amount: 2000 }] }, 409, 'OVER_PAYMENT');

  // stock adjust bounds
  n = 0;
  for (const [label, qty, st] of [['adjust +1', 1, 200], ['adjust 0', 0, 400], ['adjust 1.5', 1.5, 400], ['adjust "ABC"', 'ABC', 400], ['adjust 3e9 (INT overflow)', 3e9, 400], ['adjust -999 (more than on hand)', -999, 409]]) {
    await probe(`V-ADJ-${String(n += 1).padStart(2, '0')}`, 'Stock/adjust', label, 'warehouse', 'post', '/stock/adjustments', { type: 'adjust', warehouse_id: S.wh.id, items: [{ product_id: S.p2.id, qty }] }, st);
  }
  await probe('V-ADJ-07', 'Stock/adjust', 'damage qty 3e9', 'warehouse', 'post', '/stock/adjustments', { type: 'damage', warehouse_id: S.wh.id, items: [{ product_id: S.p2.id, qty: 3e9 }] }, 400, 'INVALID_NUMBER');
  // วงเงินเครดิตตั้งได้เฉพาะผู้มี sales.approve_credit (security SEC-05) → ตรวจค่าผิดด้วยผู้จัดการ
  await probe('V-CUS-01', 'Customers', 'credit_limit -1', 'manager', 'post', '/customers', { name: 'x', credit_limit: -1 }, 400);
  await probe('V-CUS-02', 'Customers', 'credit_limit 1.5', 'manager', 'post', '/customers', { name: 'x', credit_limit: 1.5 }, 400);
  await probe('V-CUS-03', 'Customers', 'name 300 chars', 'sales', 'post', '/customers', { name: 'x'.repeat(300) }, 400);
  await probe('V-SET-01', 'Settings', 'vat_rate 150', 'owner', 'put', '/settings', { vat_rate: 150 }, 400);
  await probe('V-SET-02', 'Settings', 'vat_rate "ABC"', 'owner', 'put', '/settings', { vat_rate: 'ABC' }, 400);
  await probe('V-RATE-01', 'Rates', 'rate 0', 'accountant', 'post', '/rates', { currency: 'LAK', rate: 0 }, 400);
  await probe('V-RATE-02', 'Rates', 'rate -600', 'accountant', 'post', '/rates', { currency: 'LAK', rate: -600 }, 400);
  await probe('V-PO-01', 'Purchasing', 'PO unit_price 1.555', 'owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: S.p.id, qty: 1, unit_price: '1.555' }] }, 400);
  await probe('V-PO-02', 'Purchasing', 'PO discount > line', 'owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: S.p.id, qty: 1, unit_price: 10, discount_amount: 11 }] }, 400);
  await probe('V-PO-03', 'Purchasing', 'PO tax_rate 101', 'owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: S.p.id, qty: 1, unit_price: 10, tax_rate: 101 }] }, 400);
  await probe('V-ACC-01', 'Cash accounts', 'transfer to_amount "ABC" (cross currency)', 'owner', 'post', '/finance/transfers', { from_account_id: 1, to_account_id: 2, from_amount: 10, to_amount: 'ABC' }, 400);
});

test('F: money — VAT after discount, rounding, returns', async () => {
  await ok('owner', 'put', '/settings', { vat_enabled: true, vat_rate: 7 });
  const o = await ok('owner', 'post', '/sales-orders', { customer_id: S.cust.id, deliver_now: true, items: [{ item_type: 'product', product_id: S.p.id, qty: 3, discount_thb: 10000 }], discount_thb: 5000, payments: cashThb(285000) });
  // 3 × 1,000 = 3,000 − 100 − 50 = 2,850 · VAT included = round(285000 × 7 / 107) = 18645
  rec('F-VAT-01', 'Finance/VAT', 'VAT included computed on total after item + bill discount', '3×1000 −100 −50, VAT 7% incl', 'total 285000, vat 18645', `${o.total_thb}/${o.vat_thb}`, o.total_thb === 285000 && o.vat_thb === 18645);
  rec('F-INV-01', 'Payments', 'invoice total = paid + outstanding', o.number, 'paid 285000 balance 0', `${o.paid_thb}/${o.balance_thb}`, o.paid_thb === 285000 && o.balance_thb === 0);
  await ok('owner', 'put', '/settings', { vat_enabled: false });
  // คืนทีละชิ้น 3 ครั้ง: รวมคืนต้องเท่ายอดสุทธิของบรรทัด (285000)
  const itemId = o.items[0].id;
  for (let i = 0; i < 3; i += 1) await ok('owner', 'post', `/sales-orders/${o.id}/return`, { items: [{ order_item_id: itemId, qty: 1 }], refund_method: 'cash', refund_currency: 'THB' });
  const after3 = await ok('owner', 'get', `/sales-orders/${o.id}`);
  rec('F-RET-01', 'Sales/return', 'return 1+1+1 of 3: returned total = line net', 'net 285000 / qty 3', 'returned 285000, paid 0', `returned ${after3.returned_thb}, paid ${after3.paid_thb}, balance ${after3.balance_thb}`, after3.returned_thb === 285000 && after3.paid_thb === 0);
});

test('P: POS — double submit, client_ref, concurrency, price', async () => {
  const body = { customer_id: S.cust.id, deliver_now: true, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], payments: cashThb(100000), client_ref: 'audit-dup-0001' };
  const [a, b] = await Promise.all([call('sales', 'post', '/sales-orders', body), call('sales', 'post', '/sales-orders', body)]);
  const n = (await q("SELECT COUNT(*) n FROM payments WHERE client_ref = 'audit-dup-0001'"))[0].n;
  const orders = (await q('SELECT COUNT(DISTINCT order_id) n FROM payments WHERE client_ref = :r', { r: 'audit-dup-0001' }))[0].n;
  rec('P-DUP-01', 'POS', 'same client_ref sent twice in parallel', 'client_ref audit-dup-0001 ×2', '1 payment, both responses same order id', `status ${a.status}/${b.status}, payments ${n}, ids ${a.body.id}/${b.body.id}`, n === 1 && a.body.id === b.body.id);
  const so = (await q("SELECT COUNT(*) n FROM sales_orders WHERE note IS NULL AND id IN (SELECT order_id FROM payments WHERE client_ref='audit-dup-0001')"))[0].n;
  rec('P-DUP-02', 'POS', 'no orphan order from the losing request', 'parallel dup', 'losing tx rolled back', `orders linked ${orders}/${so}`, orders === 1);

  // pre-order (no payment) with client_ref, sent twice in sequence
  const pre = { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }], client_ref: 'audit-pre-0001' };
  const c1 = await call('sales', 'post', '/sales-orders', pre);
  const c2 = await call('sales', 'post', '/sales-orders', pre);
  rec('P-DUP-03', 'POS', 'pre-order without payment, same client_ref twice', 'client_ref audit-pre-0001 ×2, no payments', 'same order id (idempotent)', `ids ${c1.body.id}/${c2.body.id}`, c1.body.id === c2.body.id);

  // pay twice same ref
  const o = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }] });
  const pb = { lines: cashThb(50000), client_ref: 'audit-pay-0001' };
  const [p1, p2] = await Promise.all([call('sales', 'post', `/sales-orders/${o.id}/pay`, pb), call('sales', 'post', `/sales-orders/${o.id}/pay`, pb)]);
  const od = await ok('owner', 'get', `/sales-orders/${o.id}`);
  rec('P-DUP-04', 'Payments', 'deposit with same client_ref twice in parallel', pb, 'paid 50000 once', `status ${p1.status}/${p2.status}, paid ${od.paid_thb}`, od.paid_thb === 50000);
  await probe('P-DUP-05', 'Payments', 'reuse client_ref on another order', 'sales', 'post', `/sales-orders/${(await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.p.id, qty: 1 }] })).id}/pay`, pb, 409, 'DUPLICATE_REF');

  // concurrency: 3 parallel sales of the last unit
  const last = { customer_id: S.cust.id, deliver_now: true, items: [{ item_type: 'product', product_id: S.p2.id, qty: 1 }], payments: cashThb(50000) };
  const rs = await Promise.all([1, 2, 3].map(() => call('sales', 'post', '/sales-orders', last)));
  const okN = rs.filter((r) => r.status === 200).length;
  const left = await qtyOf(S.p2.id);
  const pre2 = (await q('SELECT qty_in FROM stock_lots WHERE product_id = :p ORDER BY id', { p: S.p2.id }));
  rec('P-CONC-01', 'POS/stock', '3 parallel sales of 1 remaining unit (after V-ADJ-01 +1 = 2 on hand)', 'qty 1 ×3 parallel', 'success = units on hand, stock never < 0', `ok ${okN}, statuses ${rs.map((r) => r.status).join('/')}, left ${left}, lots ${pre2.map((x) => x.qty_in).join('+')}`, left >= 0 && okN <= 2);
  const orphanCash = (await q("SELECT COUNT(*) n FROM cash_transactions ct LEFT JOIN payments p ON ct.ref_type='payment' AND p.id = ct.ref_id WHERE ct.ref_type='payment' AND p.id IS NULL"))[0].n;
  rec('P-CONC-02', 'POS/cash', 'failed parallel sales leave no cash rows', 'after P-CONC-01', '0 orphan cash rows', orphanCash, orphanCash === 0);
});

test('R: repair order must not be delivered / cancelled / returned through the plain sales API', async () => {
  await ok('owner', 'put', '/settings', { qc_mode: 'off' });
  const tech = S.technicianId;
  const job = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: S.car.id, odometer_in: 1000, symptom: 'audit', technician_ids: [tech] });
  let r = await ok('manager', 'post', `/jobs/${job.id}/estimate-lines`, { line_type: 'part', product_id: S.p.id, qty: 2 });
  r = await ok('manager', 'post', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.filter((x) => x.status === 'pending').map((x) => x.id) });
  const orderId = r.order_id;
  const line = r.estimate_lines[0];
  await ok('sales', 'post', `/sales-orders/${orderId}/pay`, { lines: cashThb(200000) }); // จ่ายเต็ม 2,000
  await ok('technician', 'post', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
  const before = await qtyOf(S.p.id);
  await ok('technician', 'post', `/jobs/${job.id}/part-issues`, { estimate_line_id: line.id, qty: 2 });
  const afterIssue = await qtyOf(S.p.id);
  rec('R-ISS-01', 'Repair/parts', 'issue 2 parts deducts stock once', 'issue qty 2', `stock ${before} → ${before - 2}`, `${before} → ${afterIssue}`, afterIssue === before - 2);
  const d = await call('sales', 'post', `/sales-orders/${orderId}/deliver`, {});
  const afterDeliver = await qtyOf(S.p.id);
  rec('R-BYP-01', 'Repair/sales bypass', 'POST /sales-orders/:id/deliver on a repair bill (sales role)', `order ${orderId}`, '409 (must use repair close) and stock unchanged', `${d.status} ${d.body?.error?.code || ''} · stock ${afterIssue} → ${afterDeliver}`, d.status === 409 && afterDeliver === afterIssue);
  const ledger = (await q('SELECT CAST(SUM(qty) AS SIGNED) n FROM stock_movements WHERE product_id = :p', { p: S.p.id }))[0].n;
  rec('R-BYP-02', 'Repair/stock ledger', 'movements sum = lots remaining after bypass attempt', `product ${S.p.id}`, 'equal', `movements ${ledger} vs lots ${afterDeliver}`, Number(ledger) === afterDeliver);

  // second job: cancel bill via sales route after issuing
  const car2 = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Ford', model: 'Ranger', plate: 'AUD 2' });
  const job2 = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car2.id, odometer_in: 1000, symptom: 'audit2', technician_ids: [tech] });
  let r2 = await ok('manager', 'post', `/jobs/${job2.id}/estimate-lines`, { line_type: 'part', product_id: S.p.id, qty: 1 });
  r2 = await ok('manager', 'post', `/jobs/${job2.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r2.estimate_lines.filter((x) => x.status === 'pending').map((x) => x.id) });
  await ok('owner', 'post', `/jobs/${job2.id}/deposit-waiver`, { reason: 'audit' }).catch(() => null);
  await ok('technician', 'post', `/jobs/${job2.id}/repair-status`, { status: 'repairing' });
  await ok('technician', 'post', `/jobs/${job2.id}/part-issues`, { estimate_line_id: r2.estimate_lines[0].id, qty: 1 });
  const s1 = await qtyOf(S.p.id);
  const c = await call('sales', 'post', `/sales-orders/${r2.order_id}/cancel`, {});
  const s2 = await qtyOf(S.p.id);
  const j2 = (await q('SELECT status, repair_status FROM job_orders WHERE id = :id', { id: job2.id }))[0];
  rec('R-BYP-03', 'Repair/sales bypass', 'POST /sales-orders/:id/cancel on a repair bill with issued parts', `order ${r2.order_id}`, '409 (cancel through the job) — or parts returned + job cancelled', `${c.status} ${c.body?.error?.code || ''} · stock ${s1} → ${s2} · job ${j2.status}/${j2.repair_status}`, c.status === 409 || (s2 === s1 + 1 && j2.repair_status === 'cancelled'));
});

test('B: purchasing in LAK — lot cost must use kip per baht rate', async () => {
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.supLak.id, currency: 'LAK', items: [{ product_id: S.p.id, qty: 1, unit_price: 600000 }] });
  rec('B-LAK-01', 'Purchasing/LAK', 'PO in LAK stores shop rate', '600,000 LAK', 'exchange_rate 600', po.exchange_rate, Number(po.exchange_rate) === 600);
  const after = await ok('owner', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 1 }] });
  const gr = after.receipts[0];
  rec('B-LAK-02', 'Purchasing/LAK', 'receive LAK PO: goods_thb = 600,000 ÷ 600 = 1,000 baht', '600,000 LAK @600', 'goods_thb 100000, unit_cost_thb 100000', `rate ${gr.exchange_rate}, goods_thb ${gr.goods_thb}, unit_cost ${gr.items[0].unit_cost_thb}`, gr.goods_thb === 100000 && gr.items[0].unit_cost_thb === 100000);
});

test('C: cash accounts F9 + opening balance edit', async () => {
  const acc = await ok('owner', 'post', '/finance/accounts', { code: 'AUDUSD2', name: 'Audit drawer USD 2', type: 'cash', currency: 'USD', opening_balance: 100 });
  const cat = (await ok('owner', 'get', '/finance-categories')).rows.find((x) => x.kind === 'expense');
  await ok('owner', 'post', '/finance/entries', { kind: 'expense', category_id: cat.id, method: 'cash', currency: 'USD', amount: 80, account_id: acc.id });
  await probe('C-F9-01', 'Cash/F9', 'expense more than balance', 'owner', 'post', '/finance/entries', { kind: 'expense', category_id: cat.id, method: 'cash', currency: 'USD', amount: 50, account_id: acc.id }, 409, 'INSUFFICIENT_FUNDS');
  const res = await call('owner', 'put', `/finance/accounts/${acc.id}`, { opening_balance: 0 });
  const bal = (await ok('owner', 'get', '/finance/accounts')).rows?.find?.((x) => x.id === acc.id) || (await ok('owner', 'get', '/finance/accounts')).find((x) => x.id === acc.id);
  rec('C-F9-02', 'Cash/F9', 'lower opening balance below money already spent', 'opening 100 → 0 after spending 80', '409 (balance would be −80)', `${res.status} · balance ${bal?.balance}`, res.status === 409);
});

test('S: security — RBAC, IDOR, mass assignment, SQL injection, sensitive data', async () => {
  await probe('S-RBAC-01', 'RBAC', 'technician lists sales orders', 'technician', 'get', '/sales-orders', undefined, 403);
  await probe('S-RBAC-02', 'RBAC', 'auditor creates order', 'auditor', 'post', '/sales-orders', { items: [] }, 403);
  await probe('S-RBAC-03', 'RBAC', 'auditor voids payment', 'auditor', 'post', '/payments/1/void', {}, 403);
  await probe('S-RBAC-04', 'RBAC', 'sales views profit report', 'sales', 'get', '/reports/profit', undefined, 403);
  await probe('S-RBAC-05', 'RBAC', 'warehouse pays supplier', 'warehouse', 'post', '/purchase-orders/1/pay', { amount: 1 }, 403);
  await probe('S-RBAC-06', 'RBAC', 'accountant changes settings', 'accountant', 'put', '/settings', { vat_rate: 1 }, 403);
  await probe('S-RBAC-07', 'RBAC', 'no token', null, 'get', '/sales-orders', undefined, 401);
  await probe('S-RBAC-08', 'RBAC', 'forged token', null, 'get', '/auth/me', undefined, 401);
  const tj = (await q("SELECT id FROM job_orders WHERE job_type='repair' ORDER BY id LIMIT 1"))[0];
  // RQ-19: ช่างคนอื่นเปิดงานช่วง QC ได้ (ตรวจงานของคนอื่น) แต่ต้องไม่เห็นราคา/ต้นทุน
  const ij = await call('technician2', 'get', `/jobs/${tj.id}`);
  const leaked = ['unit_price_thb', 'total_thb', 'unit_cost_thb', 'issued_cost_thb'].filter((k) => JSON.stringify(ij.body).includes(`"${k}"`));
  rec('S-IDOR-01', 'IDOR', 'technician2 opens a repair job in QC phase (RQ-19)', `/jobs/${tj.id}`, '200 without prices/cost (or 403)', `${ij.status} leaked: ${leaked.join(',') || 'none'}`, ij.status === 403 || (ij.status === 200 && leaked.length === 0));
  const tp = await call('technician', 'get', '/products');
  rec('S-DATA-01', 'Sensitive data', 'technician product list hides cost', '/products', 'no cost_price', JSON.stringify(tp.body).includes('cost_price') ? 'cost_price present' : 'hidden', !JSON.stringify(tp.body).includes('cost_price'));
  const users = await call('owner', 'get', '/users');
  rec('S-DATA-02', 'Sensitive data', 'user list never returns password_hash', '/users', 'no password_hash', JSON.stringify(users.body).includes('password') ? 'present' : 'absent', !JSON.stringify(users.body).includes('password'));
  const ml = await call('sales', 'post', '/customers', { name: 'Mass', id: 999999, created_at: '2000-01-01', code: 'HACK-1' });
  rec('S-MASS-01', 'Mass assignment', 'POST /customers with id/created_at', { id: 999999 }, 'id ignored', `id ${ml.body.id}, code ${ml.body.code}`, ml.body.id !== 999999);
  await probe('S-MASS-02', 'Mass assignment', 'manager edits own role via PUT /users', 'manager', 'put', `/users/${S.managerId}`, { role: 'owner' }, 403);
  await probe('S-MASS-03', 'Mass assignment', 'owner demotes self', 'owner', 'put', `/users/${S.ownerId}`, { role: 'sales' }, 409, 'CANNOT_CHANGE_SELF');
  for (const [i, v] of ["' OR 1=1 -- ", '%\' UNION SELECT password_hash FROM users -- ', '"; DROP TABLE users; --'].entries()) {
    const res = await call('owner', 'get', `/customers?q=${encodeURIComponent(v)}`);
    rec(`S-SQLI-0${i + 1}`, 'SQL injection', 'customers ?q=', v, '200, 0 rows, no SQL error', `${res.status} rows ${res.body.count}`, res.status === 200 && res.body.count === 0);
  }
  const bal = await call('owner', 'get', `/stock/balances?q=${encodeURIComponent("x' OR '1'='1")}`);
  rec('S-SQLI-04', 'SQL injection', 'raw SQL replacement in stock balances', "x' OR '1'='1", '200, 0 rows', `${bal.status} rows ${Array.isArray(bal.body) ? bal.body.length : bal.body?.rows?.length}`, bal.status === 200 && (Array.isArray(bal.body) ? bal.body.length : 0) === 0);
  const big = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send(`{"username":"${'a'.repeat(2 * 1024 * 1024)}"}`);
  rec('S-BODY-01', 'API hardening', '2 MB JSON body', '2MB', '400/413 (limit 1mb)', big.status, [400, 413].includes(big.status));
});

test('I: integrity — ledger = balance, invoice equations, orphans, no negatives', async () => {
  const stockDiff = await q(`SELECT p.id, COALESCE(mv.n,0) mv, COALESCE(l.n,0) lots FROM products p
    LEFT JOIN (SELECT product_id, SUM(qty) n FROM stock_movements GROUP BY product_id) mv ON mv.product_id = p.id
    LEFT JOIN (SELECT product_id, SUM(qty_remaining) n FROM stock_lots GROUP BY product_id) l ON l.product_id = p.id
    WHERE COALESCE(mv.n,0) <> COALESCE(l.n,0)`);
  rec('I-STK-01', 'Integrity/stock', 'Σ stock_movements.qty = Σ stock_lots.qty_remaining per product', 'all products', '0 mismatches', stockDiff, stockDiff.length === 0);
  const negLots = (await q('SELECT COUNT(*) n FROM stock_lots WHERE qty_remaining < 0 OR qty_remaining > qty_in'))[0].n;
  rec('I-STK-02', 'Integrity/stock', 'no lot below 0 or above qty_in', 'stock_lots', '0', negLots, negLots === 0);
  const paidMismatch = await q(`SELECT o.id, o.number, o.paid_thb*100 AS paid, COALESCE(SUM(CASE WHEN p.status='posted' THEN p.total_thb END),0)*100 AS payments
    FROM sales_orders o LEFT JOIN payments p ON p.order_id = o.id GROUP BY o.id HAVING ROUND(paid) <> ROUND(
      COALESCE(SUM(CASE WHEN p.status='posted' AND p.type <> 'refund' THEN p.total_thb END),0)*100 - COALESCE(SUM(CASE WHEN p.status='posted' AND p.type = 'refund' THEN p.total_thb END),0)*100)`);
  rec('I-PAY-01', 'Integrity/payments', 'order.paid_thb = Σ posted payments − refunds', 'all orders', '0 mismatches', paidMismatch.map((x) => x.number), paidMismatch.length === 0);
  const lineMismatch = await q(`SELECT o.number, o.discount_thb, o.total_thb FROM sales_orders o JOIN sales_order_items i ON i.order_id = o.id GROUP BY o.id
    HAVING ROUND(SUM(i.line_total_thb)*100) - ROUND(o.discount_thb*100) <> ROUND(o.total_thb*100) OR ROUND(SUM(i.net_total_thb)*100) <> ROUND(o.total_thb*100)`);
  rec('I-INV-01', 'Integrity/invoice', 'Σ line_total − bill discount = total; Σ net_total = total', 'all orders', '0 mismatches', lineMismatch.map((x) => x.number), lineMismatch.length === 0);
  const payLines = await q(`SELECT p.number, p.type, p.total_thb, p.rounding_thb FROM payments p JOIN payment_lines l ON l.payment_id = p.id GROUP BY p.id
    HAVING ROUND(SUM(l.amount_thb)*100) <> ROUND((CASE WHEN p.type='refund' THEN -p.total_thb ELSE p.total_thb + p.rounding_thb END)*100)`);
  rec('I-PAY-02', 'Integrity/payments', 'Σ payment_lines.amount_thb = applied + rounding (refund = −total)', 'all payments', '0 mismatches', payLines.map((x) => x.number), payLines.length === 0);
  const poPaid = await q(`SELECT po.number, po.paid_amount FROM purchase_orders po LEFT JOIN supplier_payments sp ON sp.po_id = po.id AND sp.status = 'posted'
    GROUP BY po.id HAVING ROUND(po.paid_amount*100) <> ROUND(COALESCE(SUM(IF(sp.type = 'refund', -sp.amount, sp.amount)), 0)*100) OR po.paid_amount < 0`);
  rec('I-PO-01', 'Integrity/purchase', 'po.paid_amount = Σ supplier payments − supplier refunds (C47), never < 0', 'all POs', '0 mismatches', poPaid.map((x) => x.number), poPaid.length === 0);
  const cashVsPay = await q(`SELECT p.number FROM payments p JOIN cash_transactions c ON c.ref_type='payment' AND c.ref_id = p.id
    GROUP BY p.id HAVING ROUND(SUM(CASE WHEN c.direction='in' THEN c.amount_thb ELSE -c.amount_thb END)*100) <> (SELECT ROUND(SUM(l.amount_thb)*100) FROM payment_lines l WHERE l.payment_id = p.id)`);
  rec('I-CASH-01', 'Integrity/cash', 'cash ledger per payment = payment lines', 'all payments', '0 mismatches', cashVsPay.map((x) => x.number), cashVsPay.length === 0);
  const noAcct = (await q('SELECT COUNT(*) n FROM cash_transactions WHERE account_id IS NULL'))[0].n;
  rec('I-CASH-02', 'Integrity/cash', 'every cash row has an account (F2)', 'cash_transactions', '0', noAcct, noAcct === 0);
  const neg = await q(`SELECT a.code, a.opening_balance + COALESCE(SUM(CASE WHEN c.direction='in' THEN c.amount ELSE -c.amount END),0) bal
    FROM financial_accounts a LEFT JOIN cash_transactions c ON c.account_id = a.id AND c.voided = 0 AND (a.opening_date IS NULL OR c.txn_date >= a.opening_date)
    GROUP BY a.id HAVING bal < 0`);
  rec('I-CASH-03', 'Integrity/cash', 'no account balance below 0 (F9)', 'financial_accounts', '0 negative', neg, neg.length === 0);
  const fks = (await q(`SELECT COUNT(*) n FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE()`))[0].n;
  rec('I-FK-01', 'Integrity/schema', 'foreign keys exist', 'information_schema', '> 0', fks, fks > 0);
  const floats = await q(`SELECT table_name t, column_name c, data_type d FROM information_schema.columns WHERE table_schema = DATABASE() AND data_type IN ('float','double')`);
  rec('I-DEC-01', 'Integrity/schema', 'no FLOAT/DOUBLE columns', 'information_schema', '0', floats.map((x) => `${x.t}.${x.c}`), floats.length === 0);
  const uq = (await q(`SELECT COUNT(*) n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name='payments' AND column_name='client_ref' AND non_unique = 0`))[0].n;
  rec('I-UQ-01', 'Integrity/schema', 'payments.client_ref unique index', 'information_schema', '1', uq, uq >= 1);
  const docNo = await q(`SELECT number FROM sales_orders GROUP BY number HAVING COUNT(*) > 1`);
  rec('I-UQ-02', 'Integrity/doc numbers', 'no duplicate SO numbers', 'sales_orders', '0', docNo, docNo.length === 0);
});
