// ตรวจกฎขั้นตอนงานซ่อมผ่าน API (docs/auto-repair/WORKFLOW_AUDIT_2026-12.md): สิทธิ์, เบิกอะไหล่, มัดจำ, ใบประเมิน, QC, ปิดบิล, ส่งรถ, บันทึกการใช้งาน
// ฐานทิ้งเท่านั้น (ล้างฐานทุกครั้ง): DB_NAME=tk_autoservice_flow_test node --test tests/repair-rules.test.js
process.env.ENV_FILE = '.env.test';
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'tk-flow-uploads');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');

if (!env.isTestDb || env.DB_NAME === 'tk_autoservice_test') throw new Error(`Needs a throwaway *_test DB, not ${env.DB_NAME}`);

let app; let m; let n = 0;
const tk = {}; const S = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const call = (role, method, url, body) => {
  const r = request(app)[method](`/api${url}`).set('Authorization', `Bearer ${tk[role]}`);
  return body !== undefined ? r.send(body) : r;
};
const ok = async (role, method, url, body) => {
  const r = await call(role, method, url, body);
  assert.equal(r.status, 200, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const fail = async (role, method, url, body, status, code) => {
  const r = await call(role, method, url, body);
  assert.equal(r.status, status, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  if (code) assert.equal(r.body.error.code, code);
  return r.body;
};
const q = (sql, replacements = {}) => m.sequelize.query(sql, { replacements, type: m.sequelize.QueryTypes.SELECT });
const stockOf = async (id) => Number((await q('SELECT COALESCE(SUM(qty_remaining),0) n FROM stock_lots WHERE product_id = :id', { id }))[0].n);
const movesOf = async (id) => Number((await q('SELECT COALESCE(SUM(qty),0) n FROM stock_movements WHERE product_id = :id', { id }))[0].n);
const logs = async (job, action) => (await q('SELECT * FROM audit_logs WHERE entity = "job_order" AND entity_id = :job AND action = :action', { job, action }));

async function product(qty) {
  n += 1;
  const p = await ok('owner', 'post', '/products', { name: `Flow part ${n}`, price_retail: 100000 });
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: p.id, qty, unit_price: 500 }] });
  await ok('owner', 'post', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
  return p;
}
async function newJob(techs = [S.technicianId], extra = {}) {
  n += 1;
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', plate: `FL ${n}` });
  return ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car.id, odometer_in: 50000, symptom: 'noise', system_ids: [], technician_ids: techs, ...extra });
}
const addLine = (id, line) => ok('sales', 'post', `/jobs/${id}/estimate-lines`, line);
async function approveAll(id) {
  const j = await ok('sales', 'get', `/jobs/${id}`);
  const ids = j.estimate_lines.filter((l) => l.status === 'pending').map((l) => l.id);
  return ok('sales', 'post', `/jobs/${id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: ids, declined_ids: [] });
}
const labor = { line_type: 'labor', description: 'Fit', qty: 1, unit_price_thb: 50000 };
const start = (id, role = 'technician') => ok(role, 'post', `/jobs/${id}/repair-status`, { status: 'repairing' });
async function startedJob({ part, qty = 1, techs } = {}) {
  const j = await newJob(techs);
  await addLine(j.id, labor);
  if (part) await addLine(j.id, { line_type: 'part', product_id: part.id, qty });
  const a = await approveAll(j.id);
  await start(j.id, techs && !techs.includes(S.technicianId) ? 'sales' : 'technician');
  return { id: j.id, order_id: a.order_id, part: a.estimate_lines.find((l) => l.line_type === 'part'), labor: a.estimate_lines.find((l) => l.line_type === 'labor') };
}
async function qc(id, status = 'pass', role = 'manager', note) {
  const j = await ok(role, 'post', `/jobs/${id}/checks`, { kind: 'qc' });
  const c = j.checks.filter((x) => x.kind === 'qc').at(-1);
  return { check: c, res: await call(role, 'post', `/job-checks/${c.id}/finish`, { results: c.results.map((r, i) => ({ id: r.id, status: i === 0 ? status : 'pass', ...(i === 0 && note ? { note } : {}) })) }) };
}

before(async () => {
  m = await initDb({ reset: true, profile: 'full' });
  await m.FinancialAccount.update({ opening_balance: '1000000.00' }, { where: { currency: 'THB' } });
  app = require('../src/app');
  const who = { owner: [env.ADMIN_USERNAME, env.ADMIN_PASSWORD] };
  for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant', 'auditor']) who[r] = [r, env.TEST_PASSWORD];
  for (const [r, [username, password]] of Object.entries(who)) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    assert.equal(res.status, 200, `login ${r}`);
    tk[r] = res.body.token; S[`${r}Id`] = res.body.user.id;
  }
  S.cust = await ok('sales', 'post', '/customers', { name: 'Flow Customer', phone: '02055557777' });
  S.sup = await ok('owner', 'post', '/suppliers', { name: 'Flow Supplier', currency: 'THB' });
});
after(async () => { if (m) await m.sequelize.close(); });

test('ช่างไม่เห็นราคา ต้นทุน และเบอร์ลูกค้า', async () => {
  const p = await product(2);
  const j = await startedJob({ part: p });
  for (const url of [`/jobs/${j.id}`, '/jobs?job_type=repair&open=1']) {
    const s = JSON.stringify(await ok('technician', 'get', url));
    for (const k of ['unit_price_thb', 'line_total_thb', 'total_thb', 'paid_thb', 'issued_cost_thb', 'unit_cost_thb', '02055557777']) assert.ok(!s.includes(k), `${url} leaks ${k}`);
  }
  await fail('technician', 'get', '/customers', undefined, 403);
  await fail('technician', 'get', `/sales-orders/${j.order_id}`, undefined, 403);
});

test('ช่างเข้า/แก้งานที่ไม่ได้รับมอบหมายไม่ได้', async () => {
  const j = await newJob([S.technician2Id]);
  await fail('technician', 'get', `/jobs/${j.id}`, undefined, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'awaiting_approval' }, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'inspection' }, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', `/jobs/${j.id}/estimate-lines`, labor, 403);
  const p = await product(2);
  const k = await startedJob({ part: p, techs: [S.technician2Id] });
  await fail('technician', 'post', `/jobs/${k.id}/part-issues`, { estimate_line_id: k.part.id, qty: 1 }, 403, 'NOT_ASSIGNED');
});

test('ฝ่ายขายเบิกอะไหล่ไม่ได้ ทั้งทางตรงและผ่านการปิดบิล (RQ-10)', async () => {
  const p = await product(3);
  const j = await startedJob({ part: p });
  await fail('sales', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 1 }, 403);
  assert.equal((await qc(j.id)).res.status, 200);
  await fail('sales', 'post', `/jobs/${j.id}/repair-close`, { lines: [{ id: j.part.id, used_qty: 1 }] }, 403, 'ISSUE_DENIED');
  assert.equal(await stockOf(p.id), 3);
});

test('เบิกเกินที่อนุมัติ, คืนเกินที่เบิก, stock ไม่พอ, ยังไม่อนุมัติ', async () => {
  const p = await product(1);
  const j = await startedJob({ part: p, qty: 2 });
  const url = `/jobs/${j.id}/part-issues`;
  await fail('technician', 'post', url, { estimate_line_id: j.part.id, qty: 3 }, 409, 'OVER_APPROVED');
  await fail('technician', 'post', url, { estimate_line_id: j.part.id, qty: 2 }, 409, 'INSUFFICIENT_STOCK');
  await ok('technician', 'post', url, { estimate_line_id: j.part.id, qty: 1 });
  await fail('technician', 'post', url, { estimate_line_id: j.part.id, qty: -2 }, 409, 'OVER_RETURN');
  const x = await addLine(j.id, { line_type: 'part', product_id: p.id, qty: 1 });
  await fail('technician', 'post', url, { estimate_line_id: x.estimate_lines.at(-1).id, qty: 1 }, 409, 'NOT_ISSUABLE');
  assert.equal(await stockOf(p.id), 0);
});

test('เบิกพร้อมกัน 6 คำขอ ของมี 2: สำเร็จ 2 ไม่ติดลบ และยอดตรงกับประวัติ', async () => {
  const p = await product(2);
  const jobs = [];
  for (let i = 0; i < 6; i += 1) jobs.push(await startedJob({ part: p }));
  const rs = await Promise.all(jobs.map((j) => call('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 1 })));
  assert.equal(rs.filter((r) => r.status === 200).length, 2, rs.map((r) => r.status).join());
  assert.equal(await stockOf(p.id), 0);
  assert.equal(await movesOf(p.id), 0);
});

test('กดเบิกซ้ำพร้อมกันในงานเดียว: ไม่เกินที่อนุมัติ', async () => {
  const p = await product(5);
  const j = await startedJob({ part: p });
  const rs = await Promise.all([1, 2, 3].map(() => call('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 1 })));
  assert.equal(rs.filter((r) => r.status === 200).length, 1);
  assert.equal(await stockOf(p.id), 4);
});

test('มัดจำ: เริ่มซ่อมไม่ได้จนครบ, เฉพาะผู้จัดการ/เจ้าของอนุญาต และต้องมีเหตุผล', async () => {
  const rule = await ok('owner', 'post', '/deposit-rules', { min_total_thb: 0, percent: 30, is_active: true });
  try {
    const j = await newJob();
    await addLine(j.id, labor);
    await approveAll(j.id);
    for (const r of ['technician', 'sales', 'manager']) await fail(r, 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'DEPOSIT_REQUIRED');
    for (const r of ['technician', 'sales', 'warehouse', 'accountant']) await fail(r, 'post', `/jobs/${j.id}/deposit-waiver`, { reason: 'x' }, 403);
    await fail('manager', 'post', `/jobs/${j.id}/deposit-waiver`, { reason: '  ' }, 400, 'REASON_REQUIRED');
    await ok('manager', 'post', `/jobs/${j.id}/deposit-waiver`, { reason: 'regular customer' });
    const [log] = await logs(j.id, 'deposit_waiver');
    assert.equal(log.user_id, S.managerId);
    const d = typeof log.detail === 'string' ? JSON.parse(log.detail) : log.detail;
    assert.deepEqual([d.required_thb, d.paid_thb, d.reason], [15000, 0, 'regular customer']);
    // ยอดอนุมัติเพิ่มก่อนเริ่มซ่อม: การอนุญาตเดิมครอบคลุมเฉพาะยอดตอนอนุญาต
    await addLine(j.id, { ...labor, unit_price_thb: 5000000 });
    await approveAll(j.id);
    await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'DEPOSIT_REQUIRED');
    await ok('manager', 'post', `/jobs/${j.id}/deposit-waiver`, { reason: 'bigger job agreed' });
    await start(j.id);
  } finally { await ok('owner', 'put', `/deposit-rules/${rule.id}`, { is_active: false }); }
});

test('แก้รายการหลังลูกค้าอนุมัติไม่ได้ และแก้ผ่านบิลขายไม่ได้', async () => {
  const j = await startedJob();
  for (const r of ['sales', 'owner']) {
    await fail(r, 'put', `/jobs/${j.id}/estimate-lines/${j.labor.id}`, { unit_price_thb: 90000 }, 409, 'LINE_DECIDED');
    await fail(r, 'delete', `/jobs/${j.id}/estimate-lines/${j.labor.id}`, undefined, 409, 'LINE_DECIDED');
  }
  await fail('owner', 'post', `/sales-orders/${j.order_id}/deliver`, {}, 409, 'REPAIR_BILL');
  await fail('owner', 'post', `/sales-orders/${j.order_id}/cancel`, {}, 409, 'REPAIR_BILL');
});

test('QC: เฉพาะผู้จัดการ เจ้าของ หรือช่างที่ไม่ได้ทำงานนั้น (RQ-19)', async () => {
  const p = await product(3);
  const j = await startedJob({ part: p });
  await fail('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'qc' }, 403, 'QC_SELF_CHECK');
  for (const r of ['sales', 'warehouse', 'accountant', 'auditor']) await fail(r, 'post', `/jobs/${j.id}/checks`, { kind: 'qc' }, 403);
  // ฝ่ายขายปิดใบ QC ที่ผู้จัดการเปิดไว้ก็ไม่ได้
  const d = await ok('manager', 'post', `/jobs/${j.id}/checks`, { kind: 'qc' });
  const c = d.checks.find((x) => x.kind === 'qc');
  await fail('sales', 'post', `/job-checks/${c.id}/finish`, { results: c.results.map((r) => ({ id: r.id, status: 'pass' })) }, 403);
  // ช่างที่เบิกอะไหล่งานนี้แล้วถูกเอาออกจากทีม ยังตรวจงานตัวเองไม่ได้
  await ok('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 1 });
  await ok('sales', 'put', `/jobs/${j.id}`, { technician_ids: [S.technician2Id] });
  await fail('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'qc' }, 403, 'QC_SELF_CHECK');
});

test('QC ไม่ผ่าน: ต้องบอกเหตุผล งานกลับไปซ่อม และเก็บรอบเดิม', async () => {
  const j = await startedJob();
  await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'inspecting' }); // ขั้นใดก็ได้ที่ไม่ใช่กำลังซ่อม
  const bad = await qc(j.id, 'fail');
  assert.equal(bad.res.status, 400, JSON.stringify(bad.res.body).slice(0, 200));
  assert.equal(bad.res.body.error.code, 'QC_REASON_REQUIRED');
  const f = await qc(j.id, 'fail', 'manager', 'brake noise');
  assert.equal(f.res.status, 200);
  assert.equal(f.res.body.repair_status, 'repairing');
  await fail('manager', 'post', `/jobs/${j.id}/repair-close`, {}, 409, 'QC_REQUIRED');
  assert.equal((await qc(j.id)).res.status, 200);
  const job = await ok('manager', 'get', `/jobs/${j.id}`);
  assert.deepEqual(job.checks.filter((c) => c.kind === 'qc').map((c) => c.result), ['fail', 'pass']);
});

test('ปิดบิลก่อน QC ไม่ได้, ส่งรถทั้งที่ค้างเงินไม่ได้, จ่ายครบแล้วส่งซ้ำไม่คิดเงินซ้ำ', async () => {
  const j = await startedJob();
  for (const r of ['sales', 'manager', 'owner']) await fail(r, 'post', `/jobs/${j.id}/repair-close`, {}, 409, 'QC_REQUIRED');
  await fail('owner', 'post', `/jobs/${j.id}/handover`, {}, 409, 'NOT_READY');
  await qc(j.id);
  await ok('sales', 'post', `/jobs/${j.id}/repair-close`, {});
  for (const r of ['sales', 'owner']) {
    await fail(r, 'post', `/jobs/${j.id}/handover`, {}, 409, 'PAYMENT_REQUIRED');
    await fail(r, 'post', `/jobs/${j.id}/handover`, { payments: [{ method: 'cash', currency: 'THB', amount: '100.00' }] }, 409, 'PAYMENT_REQUIRED');
  }
  const pay = { payments: [{ method: 'cash', currency: 'THB', amount: '500.00' }], client_ref: 'flow-handover-01' };
  const rs = await Promise.all([1, 2].map(() => call('sales', 'post', `/jobs/${j.id}/handover`, pay)));
  assert.ok(rs.some((r) => r.status === 200) && rs.every((r) => [200, 409].includes(r.status))); // กดพร้อมกัน: คำขอที่สองถูกปฏิเสธหรือได้ผลเดิม
  await ok('sales', 'post', `/jobs/${j.id}/handover`, pay); // ส่งซ้ำด้วยเลขอ้างอิงเดิม = ผลเดิม
  const [{ paid }] = await q('SELECT paid_thb paid FROM sales_orders WHERE id = :o', { o: j.order_id });
  const [{ c }] = await q('SELECT COUNT(*) c FROM payments WHERE order_id = :o', { o: j.order_id });
  assert.deepEqual([Number(paid), Number(c)], [500, 1]);
});

test('อะไหล่ที่เบิกแต่ไม่ได้ใช้ กลับคลังตอนปิดบิล', async () => {
  const p = await product(4);
  const j = await startedJob({ part: p, qty: 3 });
  await ok('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 3 });
  await qc(j.id);
  const r = await ok('sales', 'post', `/jobs/${j.id}/repair-close`, { lines: [{ id: j.part.id, used_qty: 2 }] });
  assert.equal(await stockOf(p.id), 2);
  assert.equal(await movesOf(p.id), 2);
  assert.equal(r.order.total_thb, 250000); // 500 + 2 × 1,000
});

test('ค่าผิด: ข้อความ ติดลบ ทศนิยม เกินช่วง', async () => {
  const p = await product(2);
  const j = await startedJob({ part: p });
  for (const qty of ['abc', 0, 1.5, '1e3', null]) await fail('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty }, 400);
  for (const unit_price_thb of ['abc', -1, 1.5]) await fail('sales', 'post', `/jobs/${j.id}/estimate-lines`, { ...labor, unit_price_thb }, 400);
  for (const qty of ['abc', -1, 0]) await fail('sales', 'post', `/jobs/${j.id}/estimate-lines`, { ...labor, qty }, 400);
  await fail('sales', 'post', `/jobs/${j.id}/estimate-lines`, { ...labor, discount_thb: 60000 }, 400, 'INVALID_DISCOUNT');
  assert.equal(await stockOf(p.id), 2);
});

test('รูปงาน: เพิ่ม/ลบมีบันทึก และลบหลังปิดบิลไม่ได้', async () => {
  const j = await startedJob();
  const up = () => request(app).post(`/api/jobs/${j.id}/photos`).set('Authorization', `Bearer ${tk.technician}`).field('kind', 'before').attach('file', PNG, 'a.png');
  assert.equal((await up()).status, 200);
  assert.equal((await up()).status, 200);
  const ids = (await ok('owner', 'get', `/jobs/${j.id}`)).photos.map((x) => x.id);
  await ok('technician', 'delete', `/jobs/${j.id}/photos/${ids[0]}`);
  assert.equal((await logs(j.id, 'photo_add')).length, 2);
  assert.equal((await logs(j.id, 'photo_remove')).length, 1);
  await qc(j.id);
  await ok('sales', 'post', `/jobs/${j.id}/repair-close`, {});
  await fail('technician', 'delete', `/jobs/${j.id}/photos/${ids[1]}`, undefined, 409);
});

test('บันทึกการใช้งาน: ทุกขั้นมีผู้ทำ', async () => {
  const p = await product(1);
  const j = await startedJob({ part: p });
  await ok('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 1 });
  await qc(j.id);
  await ok('sales', 'post', `/jobs/${j.id}/repair-close`, {});
  await ok('sales', 'post', `/jobs/${j.id}/handover`, { payments: [{ method: 'cash', currency: 'THB', amount: '1500.00' }] });
  const rows = await q('SELECT action, user_id FROM audit_logs WHERE entity = "job_order" AND entity_id = :id', { id: j.id });
  for (const a of ['create', 'estimate_add', 'estimate_approval', 'repair_status', 'part_issue', 'check_start', 'check_done', 'repair_close', 'handover']) assert.ok(rows.some((r) => r.action === a && r.user_id), `no log for ${a}`);
});
