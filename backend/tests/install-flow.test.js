// ใบงานติดตั้งแบบใหม่ (กฎ C98–C107, docs/INSTALL_JOB_FLOW.md): จองอะไหล่ → เริ่ม/พัก → ใช้จริง → [QC] → ส่งมอบ+รับเงิน → ประกัน
// ฐานทิ้งเท่านั้น (ล้างฐานทุกครั้ง): DB_NAME=tk_autoservice_install_test node --test tests/install-flow.test.js
process.env.ENV_FILE = '.env.test';
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'tk-install-uploads');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');

if (!env.isTestDb || env.DB_NAME === 'tk_autoservice_test') throw new Error(`Needs a throwaway *_test DB, not ${env.DB_NAME}`);

let app; let m; let n = 0;
const tk = {}; const S = {};
const call = (role, method, url, body) => {
  const r = request(app)[method](`/api${url}`).set('Authorization', `Bearer ${tk[role]}`);
  return body !== undefined ? r.send(body) : r;
};
const ok = async (role, method, url, body) => {
  const r = await call(role, method, url, body);
  assert.equal(r.status, 200, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
  return r.body;
};
const fail = async (role, method, url, body, status, code) => {
  const r = await call(role, method, url, body);
  assert.equal(r.status, status, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
  if (code) assert.equal(r.body.error.code, code);
  return r.body;
};
const q = (sql, replacements = {}) => m.sequelize.query(sql, { replacements, type: m.sequelize.QueryTypes.SELECT });
const num = async (sql, r) => Number((await q(sql, r))[0].n);
const stockOf = (id) => num('SELECT COALESCE(SUM(qty_remaining),0) n FROM stock_lots WHERE product_id = :id', { id });
const movesOf = (id) => num('SELECT COALESCE(SUM(qty),0) n FROM stock_movements WHERE product_id = :id', { id });
const movesBy = (id, type) => num('SELECT COALESCE(SUM(qty),0) n FROM stock_movements WHERE product_id = :id AND type = :type', { id, type });
const reservedOf = (id) => num(`SELECT COALESCE(SUM(r.qty),0) n FROM job_reservations r JOIN job_orders j ON j.id = r.job_id
  WHERE r.product_id = :id AND j.install_status IN ('scheduled','in_progress','paused','qc','ready')`, { id });
const cash = (amount) => [{ method: 'cash', currency: 'THB', amount: String(amount), received: true }];
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

/** สินค้าใหม่ + รับเข้าตามล็อต [[qty, ราคา], ...] (ล็อตแรก = เก่าสุด) */
async function product(lots) {
  n += 1;
  const p = await ok('owner', 'post', '/products', { name: `Install part ${n}`, price_retail: 100000 });
  for (const [qty, price] of lots) await receive(p, qty, price);
  return p;
}
async function receive(p, qty, price = 500) {
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: p.id, qty, unit_price: price }] });
  await ok('owner', 'post', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
}
/** ใบงานติดตั้ง: items = [[product|service, qty], ...] */
async function newJob(items, { techs = [S.technicianId], role = 'sales' } = {}) {
  n += 1;
  return ok(role, 'post', '/jobs', {
    scheduled_at: `${today}T10:00:00+07:00`, technician_ids: techs,
    order: {
      customer_id: S.cust.id, vehicle_id: S.car.id,
      items: items.map(([x, qty]) => (x.sku ? { item_type: 'product', product_id: x.id, qty } : { item_type: 'service', service_id: x.id, qty })),
    },
  });
}
const partOf = (job, p) => job.parts.find((x) => x.product_id === p.id);
const itemOf = (job, p) => job.order.items.find((x) => x.product_id === p.id);
const start = (id, role = 'technician') => ok(role, 'post', `/jobs/${id}/start`);
const done = (id, body = {}, role = 'technician') => ok(role, 'post', `/jobs/${id}/complete`, body);

before(async () => {
  m = await initDb({ reset: true, profile: 'full' });
  await m.FinancialAccount.update({ opening_balance: '1000000.00' }, { where: { currency: 'THB' } });
  app = require('../src/app');
  const who = { owner: [env.ADMIN_USERNAME, env.ADMIN_PASSWORD] };
  for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant']) who[r] = [r, env.TEST_PASSWORD];
  for (const [r, [username, password]] of Object.entries(who)) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    assert.equal(res.status, 200, `login ${r}`);
    tk[r] = res.body.token; S[`${r}Id`] = res.body.user.id;
  }
  S.cust = await ok('sales', 'post', '/customers', { name: 'Install Customer', phone: '02055558888' });
  S.car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Ford', model: 'Ranger', plate: 'INS 1' });
  S.sup = await ok('owner', 'post', '/suppliers', { name: 'Install Supplier', currency: 'THB' });
  S.fit = await ok('owner', 'post', '/services', { name: 'Fit accessory', price: 50000, warranty_days: 30 });
  S.audio = await ok('owner', 'post', '/services', { name: 'Audio install', price: 80000, warranty_days: 90, qc_required: true });
  S.photo = await ok('owner', 'post', '/services', { name: 'Body kit', price: 60000, after_photo_required: true });
  assert.equal(S.audio.qc_required, true);
});
after(async () => { if (m) await m.sequelize.close(); });

test('จองอะไหล่: ของพอจองครบ · ไม่พอ = รอของ เริ่มไม่ได้ · ใบงานหลายใบจองไม่เกินของจริง · ของเข้าแล้วจองให้เอง', async () => {
  const p = await product([[3, 500]]);
  const a = await newJob([[S.fit, 1], [p, 2]]);
  assert.equal(a.install_status, 'scheduled');
  assert.deepEqual([partOf(a, p).reserved, partOf(a, p).short], [2, 0]);
  const b = await newJob([[S.fit, 1], [p, 2]]);
  assert.deepEqual([partOf(b, p).reserved, partOf(b, p).short], [1, 1], 'เหลือว่าง 1 จาก 3');
  assert.equal(await reservedOf(p.id), 3);
  assert.equal(await stockOf(p.id), 3, 'จองไม่ตัด stock');
  const list = (await ok('sales', 'get', '/jobs?job_type=install&limit=100')).rows;
  assert.equal(list.find((x) => x.id === b.id).waiting_parts, true);
  assert.equal(list.find((x) => x.id === a.id).waiting_parts, false);
  const e = await fail('technician', 'post', `/jobs/${b.id}/start`, undefined, 409, 'PARTS_SHORT');
  assert.equal(e.error.details.short[0].short, 1);
  // ขายหน้าร้านแย่งของที่จองไม่ได้ (ค่าตั้ง reserve_blocks_sale ตั้งต้น = กัน)
  const sold = await fail('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: true, payments: cash(1000) }, 409, 'STOCK_RESERVED');
  assert.ok(sold.error.details.jobs.length >= 1);
  // ของเข้า → ใบงานที่รอของได้จองเอง → เริ่มได้
  await receive(p, 1, 700);
  const b2 = await ok('sales', 'get', `/jobs/${b.id}`);
  assert.deepEqual([partOf(b2, p).reserved, partOf(b2, p).short], [2, 0]);
  assert.equal((await start(b.id)).install_status, 'in_progress');
  S.a = a; S.b = b; S.p = p;
});

test('สิทธิ์: ฝ่ายขายเริ่ม/จบงานแทนช่างไม่ได้ · ช่างที่ไม่ได้รับงานไม่ได้ · จบก่อนเริ่มไม่ได้ · ช่างส่งมอบ/อนุญาตค้างจ่ายไม่ได้', async () => {
  const { a } = S;
  await fail('sales', 'post', `/jobs/${a.id}/start`, undefined, 403, 'TECH_ONLY');
  await fail('technician2', 'post', `/jobs/${a.id}/start`, undefined, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', `/jobs/${a.id}/complete`, {}, 409, 'INSTALL_NOT_STARTED');
  await fail('technician', 'put', `/jobs/${a.id}/install-items`, { items: [] }, 403);
  await fail('technician', 'post', `/jobs/${a.id}/install-handover`, {}, 403);
  await fail('sales', 'post', `/jobs/${a.id}/unpaid-approval`, { reason: 'x' }, 403);
  await fail('sales', 'post', `/jobs/${a.id}/pause`, { reason: 'other', note: 'x' }, 403);
  await fail('sales', 'put', `/jobs/${a.id}/install-use`, { order_item_id: itemOf(a, S.p).id, used_qty: 1 }, 403);
  await start(a.id);
  await fail('sales', 'post', `/jobs/${a.id}/complete`, {}, 403, 'TECH_ONLY');
  await fail('technician', 'post', `/jobs/${a.id}/start`, undefined, 409, 'JOB_STATE');
});

test('พักงาน/ทำต่อ: ต้องมีเหตุผล · พักอยู่กดติดตั้งเสร็จไม่ได้', async () => {
  const { a } = S;
  await fail('technician', 'post', `/jobs/${a.id}/pause`, {}, 400);
  await fail('technician', 'post', `/jobs/${a.id}/pause`, { reason: 'other' }, 400, 'REQUIRED');
  const pz = await ok('technician', 'post', `/jobs/${a.id}/pause`, { reason: 'wrong_part', note: 'bracket does not fit' });
  assert.equal(pz.install_status, 'paused');
  assert.equal(pz.pause_reason, 'wrong_part');
  await fail('technician', 'post', `/jobs/${a.id}/complete`, {}, 409, 'JOB_PAUSED');
  await fail('technician', 'post', `/jobs/${a.id}/pause`, { reason: 'other', note: 'x' }, 409, 'JOB_STATE');
  const r = await ok('technician', 'post', `/jobs/${a.id}/resume`);
  assert.equal(r.install_status, 'in_progress');
  const logs = await q('SELECT action FROM audit_logs WHERE entity = "job_order" AND entity_id = :id AND action IN ("pause","resume") ORDER BY id', { id: a.id });
  assert.deepEqual(logs.map((x) => x.action), ['pause', 'resume']);
});

test('ใช้อะไหล่จริง: ตั้งจำนวนซ้ำไม่ตัดซ้ำ · FIFO ล็อตเก่าก่อน · ช่างลดเองไม่ได้ คลังแก้คืนได้ · ใช้ไม่ครบ = ปล่อยจอง+บิลตามที่ใช้', async () => {
  const { b, p } = S; // b: ต้องติดตั้ง 2 · ล็อต 500 (3 ชิ้น, a จองไว้ 2) + ล็อต 700
  const it = itemOf(b, p);
  const before = await stockOf(p.id);
  await ok('technician', 'put', `/jobs/${b.id}/install-use`, { order_item_id: it.id, used_qty: 1 });
  await ok('technician', 'put', `/jobs/${b.id}/install-use`, { order_item_id: it.id, used_qty: 1 }); // กดซ้ำ
  assert.equal(await stockOf(p.id), before - 1);
  const used = await q('SELECT unit_cost_thb FROM install_part_uses WHERE job_id = :id', { id: b.id });
  assert.deepEqual(used.map((x) => Number(x.unit_cost_thb)), [500], 'ล็อตเก่า 500 บาท ก่อน (ไม่ใช่ล็อต 700)');
  await fail('technician', 'put', `/jobs/${b.id}/install-use`, { order_item_id: it.id, used_qty: 0 }, 403, 'RETURN_NEEDS_STORE');
  await ok('warehouse', 'put', `/jobs/${b.id}/install-use`, { order_item_id: it.id, used_qty: 0 });
  assert.equal(await stockOf(p.id), before);
  assert.equal(await movesBy(p.id, 'install_return'), 1);
  await fail('technician', 'put', `/jobs/${b.id}/install-use`, { order_item_id: it.id, used_qty: 3 }, 400);
  // ติดตั้งเสร็จ ใช้ 1 จาก 2 → บิลคิด 1 · ยอดจองเหลือ 0
  const fin = await done(b.id, { uses: [{ order_item_id: it.id, used_qty: 1 }] });
  assert.equal(fin.install_status, 'ready');
  assert.equal(itemOf(await ok('sales', 'get', `/jobs/${b.id}`), p).qty, 1);
  assert.equal(partOf(fin, p).reserved, 0);
  assert.equal(await stockOf(p.id), before - 1);
  assert.equal(await movesOf(p.id), await stockOf(p.id), 'ผลรวม movement = ยอดในล็อต');
  assert.equal(await movesBy(p.id, 'sale'), 0, 'ยังไม่ขายจนส่งมอบ');
});

test('QC ตามบริการ: ต้องผ่านก่อนส่งมอบ · ช่างในงานตรวจเองไม่ได้ · ไม่ผ่านต้องมีเหตุผล → กลับไปแก้', async () => {
  const p = await product([[2, 900]]);
  const j = await newJob([[S.audio, 1], [p, 1]]);
  assert.deepEqual(j.qc_required, ['Audio install']);
  await start(j.id);
  const c = await done(j.id);
  assert.equal(c.install_status, 'qc');
  await ok('sales', 'post', `/sales-orders/${j.order.id}/pay`, { lines: cash(1800) });
  await fail('sales', 'post', `/jobs/${j.id}/install-handover`, {}, 409, 'INSTALL_QC_REQUIRED');
  await fail('technician', 'post', `/jobs/${j.id}/install-qc`, undefined, 403, 'QC_SELF_CHECK');
  await fail('sales', 'post', `/jobs/${j.id}/install-qc`, undefined, 403);
  let x = await ok('technician2', 'post', `/jobs/${j.id}/install-qc`);
  let check = x.qc_checks.at(-1);
  await fail('technician2', 'post', `/jobs/${j.id}/install-qc/finish`, { results: [{ id: check.results[0].id, status: 'fail' }] }, 400, 'QC_FAIL_REASON');
  x = await ok('technician2', 'post', `/jobs/${j.id}/install-qc/finish`, { results: [{ id: check.results[0].id, status: 'fail', note: 'left speaker silent' }] });
  assert.equal(x.install_status, 'in_progress');
  await done(j.id);
  x = await ok('manager', 'post', `/jobs/${j.id}/install-qc`);
  check = x.qc_checks.at(-1);
  assert.equal(check.round, 2);
  x = await ok('manager', 'post', `/jobs/${j.id}/install-qc/finish`, { results: [{ id: check.results[0].id, status: 'pass' }] });
  assert.equal(x.install_status, 'ready');
  assert.equal(await stockOf(p.id), 1, 'ติดตั้งเสร็จ 2 รอบ ตัด stock ครั้งเดียว');
  const h = await ok('sales', 'post', `/jobs/${j.id}/install-handover`, {});
  assert.equal(h.install_status, 'delivered');
});

test('รูปหลังติดตั้งตามบริการ: ไม่มีรูป = ติดตั้งเสร็จไม่ได้', async () => {
  const j = await newJob([[S.photo, 1]]);
  await start(j.id);
  await fail('technician', 'post', `/jobs/${j.id}/complete`, {}, 409, 'AFTER_PHOTO_REQUIRED');
  await m.JobPhoto.create({ job_id: j.id, kind: 'after', path: 'test/after.jpg', user_id: S.technicianId });
  assert.equal((await done(j.id)).install_status, 'ready');
});

test('ส่งมอบ: ค้างจ่ายต้องให้ผู้จัดการอนุญาต (ผู้อนุญาต เวลา เหตุผล) · เงินที่รับจริงไม่เปลี่ยน · กดซ้ำไม่ส่งซ้ำ · ประกันเริ่มวันส่งมอบครั้งเดียว · รายได้/ต้นทุนครั้งเดียว', async () => {
  const { b, p } = S; // พร้อมส่ง: ค่าติดตั้ง 500 + อะไหล่ 1 × 1000 = 1500 บาท (ต้องติดตั้ง 2 ใช้จริง 1)
  const order = await ok('sales', 'get', `/sales-orders/${b.order.id}`);
  assert.equal(order.total_thb, 150000);
  await fail('sales', 'post', `/jobs/${b.id}/install-handover`, {}, 409, 'UNPAID_NEEDS_APPROVAL');
  await fail('sales', 'post', `/jobs/${b.id}/install-handover`, { payments: cash(500) }, 409, 'UNPAID_NEEDS_APPROVAL');
  assert.equal((await ok('sales', 'get', `/sales-orders/${b.order.id}`)).paid_thb, 0, 'รับเงินแล้วส่งมอบไม่ผ่าน = ยกเลิกทั้งรายการ');
  await ok('sales', 'post', `/sales-orders/${b.order.id}/pay`, { lines: cash(500) });
  await fail('manager', 'post', `/jobs/${b.id}/unpaid-approval`, {}, 400, 'REQUIRED');
  const ap = await ok('manager', 'post', `/jobs/${b.id}/unpaid-approval`, { reason: 'Regular customer pays Friday' });
  assert.equal(ap.unpaid_amount_thb, 100000);
  assert.equal(ap.unpaid_approver.id, S.managerId);
  const ref = `ho-${Date.now()}`;
  const h = await ok('sales', 'post', `/jobs/${b.id}/install-handover`, { client_ref: ref });
  assert.equal(h.install_status, 'delivered');
  assert.ok(h.handover_at);
  const o = await ok('sales', 'get', `/sales-orders/${b.order.id}`);
  assert.equal(o.status, 'delivered');
  assert.equal(o.paid_thb, 50000, 'อนุญาตค้างจ่ายไม่ทำให้เป็นจ่ายครบ');
  assert.equal(o.credit_approved_by, S.managerId);
  await ok('sales', 'post', `/jobs/${b.id}/install-handover`, { client_ref: ref }); // กดซ้ำ client_ref เดิม = ผลเดิม
  await fail('sales', 'post', `/jobs/${b.id}/install-handover`, {}, 409, 'JOB_CLOSED');
  assert.equal(await num('SELECT COUNT(*) n FROM deliveries WHERE order_id = :o', { o: b.order.id }), 1);
  assert.equal(await num('SELECT COUNT(*) n FROM warranties WHERE job_id = :j', { j: b.id }), 1);
  const w = (await q('SELECT start_date, end_date FROM warranties WHERE job_id = :j', { j: b.id }))[0];
  assert.equal(String(w.start_date).slice(0, 10), today);
  // ต้นทุน = ล็อตที่ช่างใช้ (500 บาท) · รายได้ = ยอดบิล · movement ขาย 1 ชิ้น ไม่ตัดซ้ำ
  const it = (await q('SELECT qty, delivered_qty, revenue_thb, cost_thb FROM sales_order_items WHERE order_id = :o AND item_type = "product"', { o: b.order.id }))[0];
  assert.deepEqual([it.qty, it.delivered_qty, Number(it.cost_thb)], [1, 1, 500]);
  assert.equal(await movesBy(p.id, 'sale'), -1);
  assert.equal(await movesOf(p.id), await stockOf(p.id));
  const rep = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}`);
  assert.ok(rep.total.revenue >= 150000);
  assert.equal(await num('SELECT COUNT(*) n FROM audit_logs WHERE entity = "job_order" AND entity_id = :j AND action = "unpaid_approve"', { j: b.id }), 1);
});

test('แก้รายการ: ก่อนเริ่มฝ่ายขายแก้ได้ · หลังเริ่มฝ่ายขายเพิ่มได้ ลด/เปลี่ยนราคาต้องผู้จัดการ · ต่ำกว่าที่ใช้ไม่ได้ · มีประวัติ', async () => {
  const p = await product([[5, 400]]);
  const j = await newJob([[S.fit, 1], [p, 2]]);
  const items = (job) => job.order.items.map((x) => ({ id: x.id, item_type: x.item_type, product_id: x.product_id || undefined, service_id: x.service_id || undefined, qty: x.qty }));
  let x = await ok('sales', 'put', `/jobs/${j.id}/install-items`, { items: items(j).map((r) => (r.product_id ? { ...r, qty: 1 } : r)) });
  assert.equal(partOf(x, p).reserved, 1);
  await start(j.id);
  await ok('technician', 'put', `/jobs/${j.id}/install-use`, { order_item_id: itemOf(x, p).id, used_qty: 1 });
  x = await ok('sales', 'put', `/jobs/${j.id}/install-items`, { items: items(x).map((r) => (r.product_id ? { ...r, qty: 3 } : r)) });
  assert.equal(partOf(x, p).reserved, 2);
  await fail('sales', 'put', `/jobs/${j.id}/install-items`, { items: items(x).map((r) => (r.product_id ? { ...r, qty: 2 } : r)) }, 403, 'EDIT_NEEDS_MANAGER');
  await fail('manager', 'put', `/jobs/${j.id}/install-items`, { items: items(x).map((r) => (r.product_id ? { ...r, qty: 0 } : r)) }, 400);
  x = await ok('manager', 'put', `/jobs/${j.id}/install-items`, { items: items(x).map((r) => (r.product_id ? { ...r, qty: 2 } : r)) });
  assert.equal(partOf(x, p).reserved, 1);
  await fail('manager', 'put', `/jobs/${j.id}/install-items`, { items: items(x).filter((r) => !r.product_id) }, 409, 'BELOW_USED');
  assert.ok(await num('SELECT COUNT(*) n FROM audit_logs WHERE entity = "job_order" AND entity_id = :j AND action = "install_items"', { j: j.id }) >= 3);
  // บิลของใบงานที่ยังไม่ส่งมอบ: ส่งของ/ยกเลิกจากหน้าบิลไม่ได้
  await fail('sales', 'post', `/sales-orders/${x.order.id}/deliver`, {}, 409, 'INSTALL_BILL');
  await fail('sales', 'post', `/sales-orders/${x.order.id}/cancel`, { refund_method: 'cash' }, 409, 'INSTALL_BILL');
  S.edit = { j: x, p };
});

test('ยกเลิก: ต้องมีเหตุผล · ปล่อยยอดจอง · บิลไม่ค้าง open', async () => {
  const p = await product([[1, 300]]);
  const j = await newJob([[S.fit, 1], [p, 1]]);
  assert.equal(await reservedOf(p.id), 1);
  await fail('sales', 'post', `/jobs/${j.id}/cancel`, {}, 400, 'REASON_REQUIRED');
  const c = await ok('sales', 'post', `/jobs/${j.id}/cancel`, { reason: 'Customer changed mind' });
  assert.equal(c.install_status, 'cancelled');
  assert.equal(c.cancel_reason, 'Customer changed mind');
  assert.equal(c.order.status, 'cancelled');
  assert.equal(await reservedOf(p.id), 0);
  const k = await newJob([[S.fit, 1], [p, 1]]);
  assert.equal(partOf(k, p).reserved, 1, 'ใบงานใหม่จองของที่ปล่อยแล้วได้');
  await fail('sales', 'post', `/jobs/${j.id}/cancel`, { reason: 'again' }, 409, 'JOB_CLOSED');
});

test('ยกเลิกหลังใช้ของบางส่วน: ผู้จัดการเท่านั้น · ต้องเลือกคืนคลัง/ตัดเสีย ทีละบรรทัด · หักมัดจำบางส่วน คืนที่เหลือ · ประวัติเดิมไม่หาย', async () => {
  const { j, p } = S.edit; // ใช้ไป 1 · ต้องติดตั้ง 2
  await ok('sales', 'post', `/sales-orders/${j.order.id}/pay`, { lines: cash(300) });
  const stockBefore = await stockOf(p.id);
  const usesBefore = await num('SELECT COUNT(*) n FROM install_part_uses WHERE job_id = :j', { j: j.id });
  await fail('sales', 'post', `/jobs/${j.id}/cancel`, { reason: 'Car sold' }, 403, 'CANCEL_NEEDS_MANAGER');
  const e = await fail('manager', 'post', `/jobs/${j.id}/cancel`, { reason: 'Car sold' }, 409, 'USED_PARTS_ACTION');
  assert.equal(e.error.details.items[0].used, 1);
  const it = itemOf(j, p);
  const c = await ok('manager', 'post', `/jobs/${j.id}/cancel`, {
    reason: 'Car sold', used_parts: [{ order_item_id: it.id, action: 'damage' }], keep_thb: 10000, refund_method: 'cash',
  });
  assert.equal(c.install_status, 'cancelled');
  assert.equal(c.order.status, 'cancelled');
  assert.equal(await stockOf(p.id), stockBefore, 'ของที่ใช้แล้วไม่กลับเข้าคลังเป็นของใหม่');
  assert.equal(await movesBy(p.id, 'damage'), -1);
  assert.equal(await movesOf(p.id), await stockOf(p.id));
  assert.equal(await num('SELECT COUNT(*) n FROM stock_adjustments WHERE type = "damage" AND note LIKE :x', { x: `${j.number}%` }), 1);
  assert.equal(await num('SELECT ROUND(SUM(amount_thb)*100) n FROM deposit_forfeits WHERE order_id = :o', { o: j.order.id }), 10000);
  assert.equal(await num("SELECT ROUND(SUM(total_thb)*100) n FROM payments WHERE order_id = :o AND type = 'refund'", { o: j.order.id }), 20000);
  assert.ok(await num('SELECT COUNT(*) n FROM install_part_uses WHERE job_id = :j', { j: j.id }) > usesBefore, 'เพิ่มแถว ไม่ลบแถวเดิม');
  assert.equal(await reservedOf(p.id), 0);
});

test('งานซ่อมเดิมไม่กระทบ: ปุ่มเริ่ม/จบงานติดตั้งใช้กับงานซ่อมไม่ได้ · บิลงานซ่อมยังกันเหมือนเดิม', async () => {
  const r = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: S.car.id, odometer_in: 1000, symptom: 'noise', system_ids: [], technician_ids: [S.technicianId] });
  await fail('technician', 'post', `/jobs/${r.id}/start`, undefined, 409, 'JOB_TYPE');
  await fail('technician', 'post', `/jobs/${r.id}/complete`, {}, 409, 'JOB_TYPE');
  await fail('technician', 'post', `/jobs/${r.id}/pause`, { reason: 'other', note: 'x' }, 409, 'JOB_TYPE');
  await fail('sales', 'post', `/jobs/${r.id}/install-handover`, {}, 409, 'JOB_TYPE');
  assert.equal(r.install_status, null);
});

test('กดซ้ำ/พร้อมกัน: เปิดใบงาน 2 ใบพร้อมกันแย่งของชิ้นเดียว จองรวมไม่เกินของจริง · ตั้งจำนวนใช้พร้อมกันตัด stock ครั้งเดียว · ส่งมอบพร้อมกัน 2 ครั้งส่งครั้งเดียว', async () => {
  const p = await product([[1, 800]]);
  const body = () => ({ scheduled_at: `${today}T11:00:00+07:00`, technician_ids: [S.technicianId], order: { customer_id: S.cust.id, items: [{ item_type: 'service', service_id: S.fit.id, qty: 1 }, { item_type: 'product', product_id: p.id, qty: 1 }] } });
  const [r1, r2] = await Promise.all([call('sales', 'post', '/jobs', body()), call('sales', 'post', '/jobs', body())]);
  assert.deepEqual([r1.status, r2.status], [200, 200]);
  assert.equal(await reservedOf(p.id), 1, 'ของ 1 ชิ้น จองได้ใบเดียว');
  const [j] = [r1.body, r2.body].filter((x) => partOf(x, p).reserved === 1);
  await start(j.id);
  const it = itemOf(j, p);
  const rs = await Promise.all([1, 2, 3].map(() => call('technician', 'put', `/jobs/${j.id}/install-use`, { order_item_id: it.id, used_qty: 1 })));
  assert.ok(rs.every((r) => r.status === 200 || r.status === 409), rs.map((r) => r.status).join());
  assert.equal(await stockOf(p.id), 0);
  assert.equal(await movesBy(p.id, 'install_issue'), -1, 'ตัดครั้งเดียว');
  await done(j.id);
  await ok('sales', 'post', `/sales-orders/${j.order.id}/pay`, { lines: cash(1500) });
  const hs = await Promise.all([1, 2].map((k) => call('sales', 'post', `/jobs/${j.id}/install-handover`, { client_ref: `dup-handover-${Date.now()}-${k}` })));
  assert.equal(hs.filter((r) => r.status === 200).length, 1, hs.map((r) => `${r.status}:${r.body?.error?.code}`).join());
  assert.equal(await num('SELECT COUNT(*) n FROM deliveries WHERE order_id = :o', { o: j.order.id }), 1);
  assert.equal(await movesBy(p.id, 'sale'), -1);
  assert.equal(await movesOf(p.id), await stockOf(p.id));
});

test('ค่าตั้ง reserve_blocks_sale ปิด = ขายของที่จองได้ (ใบงานกลายเป็นรอของ) · แก้จำนวนบรรทัดที่ผู้จัดการให้ส่วนลดไว้ ฝ่ายขายทำได้โดยไม่ติดสิทธิ์ลดราคา', async () => {
  const p = await product([[1, 600]]);
  const j = await newJob([[S.fit, 1], [p, 1]]);
  assert.equal(partOf(j, p).reserved, 1);
  await ok('owner', 'put', '/settings', { reserve_blocks_sale: false });
  await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: true, payments: cash(1000) });
  await ok('owner', 'put', '/settings', { reserve_blocks_sale: true });
  const after = await ok('sales', 'get', `/jobs/${j.id}`);
  assert.equal(partOf(after, p).on_hand, 0);
  await fail('technician', 'post', `/jobs/${j.id}/start`, undefined, 409, 'PARTS_SHORT');
  // ผู้จัดการให้ส่วนลดบรรทัดบริการ → ฝ่ายขายเพิ่มจำนวนอะไหล่ (ไม่แตะราคา) ได้
  const svcLine = after.order.items.find((x) => x.item_type === 'service');
  const items = after.order.items.map((x) => ({ id: x.id, item_type: x.item_type, product_id: x.product_id || undefined, service_id: x.service_id || undefined, qty: x.qty }));
  await ok('manager', 'put', `/jobs/${j.id}/install-items`, { items: items.map((r) => (r.id === svcLine.id ? { ...r, discount_thb: 5000 } : r)) });
  const x = await ok('sales', 'put', `/jobs/${j.id}/install-items`, { items: items.map((r) => (r.product_id ? { ...r, qty: 2 } : r)) });
  assert.equal(await num('SELECT ROUND(discount_thb*100) n FROM sales_order_items WHERE id = :i', { i: svcLine.id }), 5000, 'ส่วนลดเดิมคงอยู่');
  assert.equal(itemOf(x, p).qty, 2);
  await fail('sales', 'put', `/jobs/${j.id}/install-items`, { items: items.map((r) => (r.id === svcLine.id ? { ...r, discount_thb: 9000 } : r)) }, 403, 'PRICE_OVERRIDE_DENIED');
});
