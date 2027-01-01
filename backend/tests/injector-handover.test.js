// C93–C97: ค่าบริการราคา 0, ค่าตรวจวินิจฉัย, ใบทดสอบหัวฉีดทีละหัว, รับเฉพาะชิ้นส่วน, รถห้ามขับต้องได้รับอนุญาตก่อนส่งมอบ
// ฐานทิ้งเท่านั้น (ล้างฐานทุกครั้ง): DB_NAME=tk_autoservice_mc_test node --test tests/injector-handover.test.js
process.env.ENV_FILE = '.env.test';
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'tk-inj-uploads');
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
const detail = (row) => (typeof row.detail === 'string' ? JSON.parse(row.detail) : row.detail);
const logs = (job, action) => q('SELECT * FROM audit_logs WHERE entity = "job_order" AND entity_id = :job AND action = :action ORDER BY id', { job, action });
/** ประเภทแจ้งเตือนของงานนี้ที่บทบาทนั้นได้รับ (ผ่าน API) */
const got = async (role, job) => (await ok(role, 'get', '/notifications')).rows.filter((x) => x.job_id === job).map((x) => x.type);
const need = async (job, role = 'manager') => (await ok(role, 'get', `/jobs/${job}`)).attention;
const flowMode = (v) => ok('owner', 'put', '/settings', { parts_flow: v });

async function product(qty) {
  n += 1;
  const p = await ok('owner', 'post', '/products', { name: `Flow part ${n}`, price_retail: 100000 });
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.sup.id, currency: 'THB', items: [{ product_id: p.id, qty, unit_price: 500 }] });
  await ok('owner', 'post', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
  return p;
}
async function newJob(techs = [S.technicianId], extra = {}) {
  n += 1;
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', plate: `IJ ${n}` });
  return ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car.id, odometer_in: 50000, symptom: 'noise', system_ids: [], technician_ids: techs, ...extra });
}
const addLine = (id, line) => ok('sales', 'post', `/jobs/${id}/estimate-lines`, line);
async function approveAll(id) {
  const j = await ok('sales', 'get', `/jobs/${id}`);
  return ok('sales', 'post', `/jobs/${id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: j.estimate_lines.filter((l) => l.status === 'pending').map((l) => l.id), declined_ids: [] });
}
const labor = { line_type: 'labor', description: 'Fit', qty: 1, unit_price_thb: 50000 };
const start = (id, role = 'technician') => ok(role, 'post', `/jobs/${id}/repair-status`, { status: 'repairing' });
async function startedJob({ part, qty = 1, techs, work = labor } = {}) {
  const j = await newJob(techs);
  await addLine(j.id, work);
  if (part) await addLine(j.id, { line_type: 'part', product_id: part.id, qty });
  const a = await approveAll(j.id);
  await start(j.id, techs && !techs.includes(S.technicianId) ? 'sales' : 'technician');
  return { id: j.id, order_id: a.order_id, part: a.estimate_lines.find((l) => l.line_type === 'part'), labor: a.estimate_lines.find((l) => l.line_type === 'labor') };
}
async function qc(id, status = 'pass', role = 'manager', note) {
  const j = await ok(role, 'post', `/jobs/${id}/checks`, { kind: 'qc' });
  const c = j.checks.filter((x) => x.kind === 'qc').at(-1);
  return ok(role, 'post', `/job-checks/${c.id}/finish`, { results: c.results.map((r, i) => ({ id: r.id, status: i === 0 ? status : 'pass', ...(i === 0 && note ? { note } : {}) })) });
}
const close = (id, body = {}, role = 'manager') => call(role, 'post', `/jobs/${id}/repair-close`, body);

before(async () => {
  m = await initDb({ reset: true, profile: 'full' });
  await m.FinancialAccount.update({ opening_balance: '1000000.00' }, { where: { currency: 'THB' } });
  await m.Setting.upsert({ key: 'tech_test_required', value: 'false' }); // ชุดนี้ตรวจขั้นตอนส่ง QC เดิม · ทดสอบก่อนส่ง QC อยู่ใน technician-work.test.js
  app = require('../src/app');
  const who = { owner: [env.ADMIN_USERNAME, env.ADMIN_PASSWORD] };
  for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant', 'auditor']) who[r] = [r, env.TEST_PASSWORD];
  for (const [r, [username, password]] of Object.entries(who)) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    assert.equal(res.status, 200, `login ${r}`);
    tk[r] = res.body.token; S[`${r}Id`] = res.body.user.id;
  }
  S.cust = await ok('sales', 'post', '/customers', { name: 'Inj Customer', phone: '02055557777' });
  S.sup = await ok('owner', 'post', '/suppliers', { name: 'Flow Supplier', currency: 'THB' });
});
after(async () => { if (m) await m.sequelize.close(); });

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const svc = (body) => ok('owner', 'post', '/services', { name: `Svc ${n += 1}`, price: 0, ...body });
const ack = (id, fields, file = true, role = 'sales') => {
  const r = request(app).post(`/api/jobs/${id}/risk-ack`).set('Authorization', `Bearer ${tk[role]}`);
  for (const [k, v] of Object.entries(fields)) r.field(k, v);
  return file ? r.attach('file', png, 'signed.png') : r;
};
const critical = (id, reason = 'Brakes do not hold') => ok('technician', 'post', `/jobs/${id}/notes`, { kind: 'finding', text: 'Brake worn', severity: 'critical', severity_reason: reason });
const audits = async (id, action) => (await logs(id, action)).map(detail);

test('C93 ค่าบริการราคา 0: ใบเสนอราคา บิลขาย และคำตอบลูกค้าต้องยืนยันก่อน', async () => {
  const free = await svc({}); const paid = await svc({ price: 20000 });
  const quote = (id, x = {}) => ({ customer_id: S.cust.id, items: [{ item_type: 'service', service_id: id, description: 'x', qty: 1 }], ...x });
  const e = await fail('sales', 'post', '/quotations', quote(free.id), 409, 'ZERO_PRICE_SERVICE');
  assert.equal(e.error.details.names.length, 1);
  await fail('sales', 'post', '/quotations', quote(free.id, { confirm_zero: 'yes' }), 409, 'ZERO_PRICE_SERVICE');
  await ok('sales', 'post', '/quotations', quote(paid.id));
  const qt = await ok('sales', 'post', '/quotations', quote(free.id, { confirm_zero: true }));
  await fail('sales', 'post', `/quotations/${qt.id}/convert`, {}, 409, 'ZERO_PRICE_SERVICE');
  assert.equal((await ok('sales', 'get', `/quotations/${qt.id}`)).status, 'open');
  await ok('sales', 'post', `/quotations/${qt.id}/convert`, { confirm_zero: true });
  const before = (await q('SELECT COUNT(*) n FROM sales_orders'))[0].n;
  await fail('sales', 'post', '/sales-orders', quote(free.id), 409, 'ZERO_PRICE_SERVICE');
  assert.equal((await q('SELECT COUNT(*) n FROM sales_orders'))[0].n, before);
  // งานซ่อม: เพิ่มบรรทัดราคา 0 ได้ (รอตั้งราคา) แต่บันทึกว่าลูกค้าอนุมัติไม่ได้ถ้าไม่ยืนยัน
  const j = await newJob();
  const l = (await addLine(j.id, { line_type: 'labor', service_id: free.id, description: 'Pump repair', qty: 1 })).estimate_lines[0];
  const answer = { channel: 'in_store', customer_confirmed: true, approved_ids: [l.id], declined_ids: [] };
  await fail('sales', 'post', `/jobs/${j.id}/estimate-approvals`, answer, 409, 'ZERO_PRICE_SERVICE');
  await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { ...answer, confirm_zero: true });
  // ไม่เอารายการนั้น = ไม่ต้องยืนยัน
  const k = await newJob();
  const x = (await addLine(k.id, { line_type: 'labor', service_id: free.id, description: 'Pump repair', qty: 1 })).estimate_lines[0];
  await ok('sales', 'post', `/jobs/${k.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [], declined_ids: [x.id] });
});

test('C94 ตรวจแล้วลูกค้าไม่ซ่อม: ยกเลิกงานหนีค่าตรวจไม่ได้ ปิดบิลเก็บค่าตรวจได้ · ผู้จัดการยกเลิกได้', async () => {
  const diag = await svc({ price: 15000, is_diagnosis: true });
  const make = async () => {
    const j = await newJob();
    await addLine(j.id, { line_type: 'labor', service_id: diag.id, description: 'Injector check', qty: 1 });
    await approveAll(j.id);
    return j;
  };
  const a = await make();
  const pt = (await ok('technician', 'get', '/check-items?kind=injector&pageSize=100')).rows;
  await ok('technician', 'put', `/jobs/${a.id}/injectors`, { rows: [{ position: 1, before: { result: 'repair', readings: [{ item_id: pt[0].id, value: '35.5' }] } }] });
  await fail('sales', 'post', `/jobs/${a.id}/cancel`, { reason: 'no repair' }, 409, 'DIAGNOSIS_FEE_DUE');
  await ok('manager', 'post', `/jobs/${a.id}/cancel`, { reason: 'manager lets it go' });
  const b = await make(); // ยังไม่ได้ตรวจ = ยกเลิกได้
  await ok('sales', 'post', `/jobs/${b.id}/cancel`, { reason: 'changed mind' });
});

test('C95 ใบทดสอบหัวฉีด: ทีละหัว ก่อน/หลัง ค่าถูกตรวจ สิทธิ์ถูก แก้มาสเตอร์ไม่กระทบใบเก่า', async () => {
  const pts = (await ok('technician', 'get', '/check-items?kind=injector&pageSize=100')).rows;
  assert.equal(pts.length, 5);
  const j = await newJob();
  const url = `/jobs/${j.id}/injectors`;
  const row = (p, x) => ({ rows: [{ position: p, ...x }] });
  const val = (v, i = 0) => [{ item_id: pts[i].id, value: v }];
  await fail('technician2', 'put', url, row(1, {}), 403, 'NOT_ASSIGNED');
  await fail('sales', 'put', url, row(1, {}), 403);
  for (const bad of ['-1', '1.234', 'abc', '12345678']) await fail('technician', 'put', url, row(1, { before: { readings: val(bad) } }), 400);
  await fail('technician', 'put', url, row(0, {}), 400); await fail('technician', 'put', url, row(25, {}), 400);
  await fail('technician', 'put', url, row(1, { before: { result: 'great' } }), 400);
  await fail('technician', 'put', url, row(1, { before: { readings: [{ item_id: 999999, value: 1 }] } }), 400);
  await fail('technician', 'put', url, row(1, { after: { result: 'pass' } }), 409, 'NOT_STARTED');
  let r = await ok('technician', 'put', url, { rows: [1, 2, 3, 4].map((p) => ({ position: p, brand: 'Denso', serial: `S${p}`, before: { result: p === 3 ? 'replace' : 'pass', readings: val(`4${p}.25`) } })) });
  assert.deepEqual(r.injectors.map((x) => [x.position, x.serial, x.tests[0].result, x.tests[0].readings[0].value]), [[1, 'S1', 'pass', 41.25], [2, 'S2', 'pass', 42.25], [3, 'S3', 'replace', 43.25], [4, 'S4', 'pass', 44.25]]);
  await addLine(j.id, labor); await approveAll(j.id); await start(j.id);
  await ok('owner', 'put', `/check-items/${pts[0].id}`, { name: 'Renamed' });
  r = await ok('technician', 'put', url, row(3, { after: { result: 'pass', readings: val('50'), note: 'new nozzle' } }));
  const three = r.injectors.find((x) => x.position === 3);
  assert.equal(three.tests.length, 2);
  assert.equal(three.tests.find((x) => x.phase === 'before').readings[0].name, pts[0].name);
  assert.equal(three.tests.find((x) => x.phase === 'after').readings[0].name, 'Renamed');
  await fail('technician', 'put', url, { remove: [3] }, 409, 'INJECTOR_TESTED');
  r = await ok('technician', 'put', url, row(4, { before: null }));
  assert.equal(r.injectors.find((x) => x.position === 4).tests.length, 0);
  r = await ok('technician', 'put', url, { remove: [4] });
  assert.deepEqual(r.injectors.map((x) => x.position), [1, 2, 3]);
  assert.ok((await audits(j.id, 'injector_test')).length >= 4);
  assert.equal((await q('SELECT COUNT(*) n FROM sales_order_items i JOIN job_orders j ON j.order_id=i.order_id WHERE j.id=:id', { id: j.id }))[0].n, 1);
});

test('C96 ลูกค้าถอดหัวฉีดมาเอง: ไม่มีรถ ไม่มีเลขไมล์ ทำจนส่งคืนได้ ประกันไม่ปนลูกค้าอื่น', async () => {
  const base = { customer_id: S.cust.id, symptom: 'smoke', system_ids: [], technician_ids: [S.technicianId] };
  await fail('sales', 'post', '/repairs', base, 400, 'VEHICLE_REQUIRED');
  await fail('sales', 'post', '/repairs', { ...base, loose_items: '  ' }, 400, 'REQUIRED');
  const s = await svc({ price: 30000, warranty_days: 90, warranty_km: 5000 });
  const j = await ok('sales', 'post', '/repairs', { ...base, loose_items: '4 x Denso injectors' });
  assert.deepEqual([j.vehicle_id, j.odometer_in, j.loose_items], [null, null, '4 x Denso injectors']);
  await ok('sales', 'post', '/repairs', { ...base, loose_items: '1 pump' }); // ไม่ติดกฎ 1 รถ 1 งาน
  assert.ok((await ok('sales', 'get', '/jobs?job_type=repair&search=Denso')).rows.some((x) => x.id === j.id));
  await addLine(j.id, { line_type: 'labor', service_id: s.id, description: 'Injector repair', qty: 1 });
  await approveAll(j.id); await start(j.id); await qc(j.id);
  let r = await close(j.id); assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await ok('sales', 'post', `/jobs/${j.id}/handover`, { client_ref: `hand-loose-${j.id}`, payments: [{ method: 'cash', currency: 'THB', amount: 300 }] });
  assert.equal(r.repair_status, 'delivered'); assert.equal(r.warranties.length, 1);
  const w = r.warranties[0];
  const other = await ok('sales', 'post', '/customers', { name: 'Other', phone: '02011112222' });
  const o = await ok('sales', 'post', '/repairs', { ...base, customer_id: other.id, loose_items: '1 pump' });
  assert.deepEqual(o.vehicle_warranties || [], []);
  await fail('sales', 'post', `/jobs/${o.id}/estimate-lines`, { line_type: 'labor', warranty_id: w.id, description: 'claim', qty: 1 }, 400);
  const same = await ok('sales', 'post', '/repairs', { ...base, loose_items: 'same injectors' });
  await ok('sales', 'post', `/jobs/${same.id}/estimate-lines`, { line_type: 'labor', warranty_id: w.id, description: 'claim', qty: 1 });
});

test('C97 รถห้ามขับ: ขอ → ไม่อนุญาต → อนุญาต → ลูกค้ารับทราบ → ส่งได้ และยังขึ้นห้ามขับ', async () => {
  const j = await startedJob();
  const note = (await critical(j.id)).notes?.[0] || (await ok('technician', 'get', `/jobs/${j.id}`)).notes[0];
  await qc(j.id);
  assert.equal((await close(j.id, {}, 'owner')).status, 200);
  assert.ok((await need(j.id)).includes('handover_approval'));
  assert.ok((await got('manager', j.id)).includes('handover_approval'));
  const hand = () => call('sales', 'post', `/jobs/${j.id}/handover`, { client_ref: `hand-unsafe-${j.id}`, payments: [{ method: 'cash', currency: 'THB', amount: 500 }] });
  const code = async (x) => { const r = await hand(); assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.error.code, x); };
  await code('HANDOVER_APPROVAL_REQUIRED');
  const dec = (decision, x = {}) => ({ decision, reason: 'because', note_ids: [note.id], ...x });
  const url = `/jobs/${j.id}/handover-decision`;
  await fail('sales', 'post', url, dec('approved'), 403); await fail('technician', 'post', url, dec('approved'), 403);
  await fail('manager', 'post', url, dec('approved', { reason: ' ' }), 400, 'REASON_REQUIRED');
  await fail('manager', 'post', url, dec('approved', { note_ids: [] }), 409, 'RISKS_CHANGED');
  assert.equal((await ack(j.id, { warning: 'w', person: 'p' })).body.error.code, 'HANDOVER_APPROVAL_REQUIRED');
  await ok('manager', 'post', url, dec('refused', { reason: 'Tow it' }));
  assert.ok(!(await need(j.id)).includes('handover_approval'));
  await code('HANDOVER_REFUSED');
  await fail('sales', 'post', `/jobs/${j.id}/handover-request`, {}, 400, 'REASON_REQUIRED');
  await ok('sales', 'post', `/jobs/${j.id}/handover-request`, { reason: 'Tow truck booked' });
  assert.ok((await need(j.id)).includes('handover_approval'));
  await code('HANDOVER_APPROVAL_REQUIRED');
  let r = await ok('manager', 'post', url, dec('approved', { reason: 'Leaves on a tow truck' }));
  assert.equal(r.unsafe.length, 1); // อนุญาตแล้วก็ยังห้ามขับ
  await code('RISK_ACK_REQUIRED');
  assert.equal((await ack(j.id, { warning: 'Do not drive', person: 'Mr A' }, false)).body.error.code, 'EVIDENCE_REQUIRED');
  assert.equal((await ack(j.id, { warning: 'Do not drive', person: '' })).status, 400);
  assert.equal((await ack(j.id, { warning: 'Do not drive', person: 'Mr A' })).status, 200);
  const done = await hand(); assert.equal(done.status, 200, JSON.stringify(done.body));
  r = await ok('sales', 'get', `/jobs/${j.id}`);
  assert.equal(r.unsafe.length, 1);
  assert.deepEqual(r.handover.rows.map((x) => x.kind), ['refused', 'requested', 'approved', 'acknowledged']);
  assert.match(r.handover.rows.at(-1).evidence_path, /^\/uploads\//);
  assert.equal((await audits(j.id, 'handover')).at(-1).unsafe, true);
});

test('C97 เลี่ยงไม่ได้: ส่งคืนไม่ซ่อม/ยกเลิกก็ต้องขอ · พบเพิ่ม = ขอใหม่ · ช่างลดความด่วนหนีคำสั่งผู้จัดการไม่ได้', async () => {
  const j = await newJob();
  await critical(j.id);
  const a = (await ok('technician', 'get', `/jobs/${j.id}`)).notes[0];
  assert.equal((await ok('sales', 'get', `/jobs/${j.id}`)).handover.state, 'needed');
  const back = { reason: 'not_wanted', note: 'x', odometer_out: 50000 };
  await fail('sales', 'post', `/jobs/${j.id}/return`, back, 409, 'HANDOVER_APPROVAL_REQUIRED');
  await fail('sales', 'post', `/jobs/${j.id}/cancel`, { reason: 'x' }, 409, 'HANDOVER_APPROVAL_REQUIRED');
  await ok('sales', 'post', `/jobs/${j.id}/handover-request`, {});
  await ok('sales', 'post', `/jobs/${j.id}/handover-request`, {}); // กดซ้ำ = แจ้งครั้งเดียว
  assert.equal((await got('manager', j.id)).filter((x) => x === 'handover_approval').length, 1);
  await fail('technician', 'post', `/job-notes/${a.id}/urgency`, { severity: 'normal', severity_reason: 'fine now' }, 403, 'HANDOVER_IN_REVIEW');
  await fail('technician', 'post', `/job-notes/${a.id}/void`, {}, 403, 'HANDOVER_IN_REVIEW');
  await ok('manager', 'post', `/jobs/${j.id}/handover-decision`, { decision: 'approved', reason: 'tow', note_ids: [a.id] });
  assert.equal((await ack(j.id, { warning: 'Do not drive', person: 'Mr A' })).status, 200);
  await ok('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'finding', text: 'Steering loose', severity: 'critical', severity_reason: 'Steering' });
  await fail('sales', 'post', `/jobs/${j.id}/return`, back, 409, 'HANDOVER_APPROVAL_REQUIRED');
  const all = (await ok('sales', 'get', `/jobs/${j.id}`)).unsafe.map((x) => x.note_id);
  await ok('manager', 'post', `/jobs/${j.id}/handover-decision`, { decision: 'approved', reason: 'tow', note_ids: all });
  await fail('sales', 'post', `/jobs/${j.id}/return`, back, 409, 'RISK_ACK_REQUIRED');
  assert.equal((await ack(j.id, { warning: 'Do not drive', person: 'Mr A' })).status, 200);
  assert.equal((await ok('sales', 'post', `/jobs/${j.id}/return`, back)).unsafe.length, 2);
  // งานปกติไม่ถูกบังคับ
  const k = await newJob();
  await ok('sales', 'post', `/jobs/${k.id}/return`, back);
});

test('migration 034 รันซ้ำบนฐานเดิมได้ ข้อมูลเดิมครบ', async () => {
  const mig = require('../src/migrations/034_injector_tests_unsafe_handover');
  const count = async () => Number((await q('SELECT COUNT(*) n FROM check_items'))[0].n);
  const b = await count();
  await mig.up(m.sequelize); await mig.up(m.sequelize);
  assert.equal(await count(), b);
});
