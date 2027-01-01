// งานซ่อม W-1…W-4: แจ้งเตือน, รออะไรอยู่, บันทึกของช่าง, ประวัติ, ขอเบิก → คลังจ่าย, กันเลี่ยงมัดจำ (docs/auto-repair/WORKFLOW_AUDIT_2026-12.md)
// ฐานทิ้งเท่านั้น (ล้างฐานทุกครั้ง): DB_NAME=tk_autoservice_flow2_test node --test tests/repair-flow.test.js
process.env.ENV_FILE = '.env.test';
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'tk-flow2-uploads');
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
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', plate: `FW ${n}` });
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
  S.cust = await ok('sales', 'post', '/customers', { name: 'Flow Customer', phone: '02055557777' });
  S.sup = await ok('owner', 'post', '/suppliers', { name: 'Flow Supplier', currency: 'THB' });
});
after(async () => { if (m) await m.sequelize.close(); });

test('W-1 แจ้งเตือนไปถูกคนตลอดงาน ไม่มีราคา/เบอร์ลูกค้า และอ่านได้เฉพาะของตัวเอง', async () => {
  const j = await newJob();
  assert.deepEqual(await got('technician', j.id), ['assigned']);
  assert.deepEqual(await got('technician2', j.id), []);
  const c = (await ok('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'inspection' })).checks[0];
  await ok('technician', 'post', `/job-checks/${c.id}/finish`, { na_reason: 'not_requested', results: [{ id: c.results[0].id, status: 'critical', note: 'worn' }] });
  assert.deepEqual(await got('sales', j.id), ['inspection_done']);
  assert.deepEqual(await need(j.id), ['pending_quote']);
  await addLine(j.id, labor);
  assert.deepEqual(await need(j.id), ['pending_approval']);
  await approveAll(j.id);
  assert.deepEqual(await got('technician', j.id), ['customer_answered', 'assigned']);
  await start(j.id);
  await fail('sales', 'post', `/jobs/${j.id}/qc-request`, {}, 403);
  await fail('technician2', 'post', `/jobs/${j.id}/qc-request`, {}, 403, 'NOT_ASSIGNED');
  await ok('technician', 'post', `/jobs/${j.id}/qc-request`, {});
  await ok('technician', 'post', `/jobs/${j.id}/qc-request`, {}); // กดซ้ำ = แจ้งครั้งเดียว
  assert.equal((await got('manager', j.id)).filter((x) => x === 'qc_ready').length, 1);
  assert.deepEqual(await need(j.id), ['qc_pending']);
  await qc(j.id, 'fail', 'manager', 'still noisy');
  assert.equal((await got('technician', j.id))[0], 'qc_failed');
  assert.deepEqual(await need(j.id), ['qc_failed']);
  await fail('technician', 'post', `/jobs/${j.id}/qc-request`, {}, 409, 'QC_USE_REWORK');
  await qc(j.id);
  assert.equal((await got('sales', j.id))[0], 'qc_passed');
  assert.equal((await close(j.id)).status, 200);
  assert.equal((await got('sales', j.id))[0], 'ready');
  assert.deepEqual(await need(j.id), ['ready']);

  const raw = JSON.stringify(await q('SELECT data FROM notifications WHERE job_id = :id', { id: j.id }));
  assert.ok(!/_thb|0205555/.test(raw), raw);
  const mine = await ok('technician', 'get', '/notifications');
  const other = (await ok('sales', 'get', '/notifications')).unread;
  assert.ok(mine.unread > 0 && mine.rows.every((x) => x.user_id === S.technicianId));
  await ok('technician', 'post', '/notifications/read', { ids: (await q('SELECT id FROM notifications WHERE user_id = :u', { u: S.salesId })).map((x) => x.id) });
  assert.equal((await ok('sales', 'get', '/notifications')).unread, other);
  assert.equal((await ok('technician', 'post', '/notifications/read', { all: true })).unread, 0);
  await fail('technician', 'post', '/notifications/read', {}, 400);
});

test('W-1 มัดจำ: รอเก็บ → จ่ายครบแจ้งช่าง, ผู้จัดการเห็นข้อยกเว้นบน Dashboard คนอื่นไม่เห็น', async () => {
  const rule = await ok('owner', 'post', '/deposit-rules', { min_total_thb: 0, percent: 30, is_active: true });
  try {
    const j = await newJob();
    await addLine(j.id, labor);
    const a = await approveAll(j.id);
    assert.deepEqual(a.attention, ['pending_deposit']);
    assert.ok((await got('manager', j.id)).includes('deposit_needed'));
    await ok('sales', 'post', `/sales-orders/${a.order_id}/pay`, { lines: [{ method: 'cash', currency: 'THB', amount: '150.00' }] });
    assert.equal((await got('technician', j.id))[0], 'deposit_paid');
    assert.deepEqual(await need(j.id), []);
    const k = await newJob(undefined, { promised_at: '2026-01-01T09:00:00+07:00' });
    await addLine(k.id, labor);
    await approveAll(k.id);
    assert.deepEqual(await need(k.id), ['pending_deposit', 'overdue']);
    await ok('manager', 'post', `/jobs/${k.id}/deposit-waiver`, { reason: 'regular' });
    assert.ok((await got('technician', k.id)).includes('deposit_waived'));
    assert.ok((await got('owner', k.id)).includes('deposit_waived'));
    const mg = (await ok('manager', 'get', '/dashboard/summary')).repairs;
    assert.deepEqual(mg.exceptions.filter((x) => x.job_id === k.id).map((x) => x.type), ['overdue', 'deposit_waived']);
    assert.equal(mg.counts.overdue, 1);
    const sl = (await ok('sales', 'get', '/dashboard/summary')).repairs;
    assert.ok(sl.counts && sl.exceptions === undefined);
    // กระดาน: ส่งป้ายเดียวกัน
    const row = (await ok('sales', 'get', '/jobs?job_type=repair&open=1&limit=200')).rows.find((x) => x.id === k.id);
    assert.deepEqual(row.attention, ['overdue']);
  } finally { await ok('owner', 'put', `/deposit-rules/${rule.id}`, { is_active: false }); }
});

test('W-2 ใบตรวจ: ข้อที่ไม่ตรวจต้องมีเหตุผล เลือกครั้งเดียวใช้กับที่เหลือได้', async () => {
  const j = await newJob();
  const c = (await ok('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'inspection' })).checks[0];
  const [a, b] = c.results;
  const e = await fail('technician', 'post', `/job-checks/${c.id}/finish`, { results: [{ id: a.id, status: 'good' }] }, 400, 'NA_REASON_REQUIRED');
  assert.equal(e.error.details.count, c.results.length - 1);
  await fail('technician', 'post', `/job-checks/${c.id}/finish`, { na_reason: 'lazy' }, 400);
  const d = await ok('technician', 'post', `/job-checks/${c.id}/finish`, { na_reason: 'no_tool', results: [{ id: a.id, status: 'good' }, { id: b.id, na_reason: 'cannot_access' }] });
  const rs = d.checks[0].results;
  assert.equal(rs.find((r) => r.id === a.id).na_reason, null);
  assert.equal(rs.find((r) => r.id === b.id).na_reason, 'cannot_access');
  assert.ok(rs.filter((r) => ![a.id, b.id].includes(r.id)).every((r) => r.na_reason === 'no_tool'));
});

test('W-2 กวดวิเคราะ: สาเหตุ + เวลาที่ใช้', async () => {
  const j = await newJob();
  await addLine(j.id, { line_type: 'labor', description: 'Diagnosis', qty: 1, unit_price_thb: 20000, is_diagnosis: true });
  await approveAll(j.id);
  const c = (await ok('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'diagnosis' })).checks.at(-1);
  for (const bad of [0, -5, 1.5, 'x']) await fail('technician', 'post', `/job-checks/${c.id}/finish`, { findings: 'leak', minutes_spent: bad }, 400);
  const d = (await ok('technician', 'post', `/job-checks/${c.id}/finish`, { findings: 'leak', root_cause: 'old seal', minutes_spent: 45 })).checks.at(-1);
  assert.deepEqual([d.root_cause, d.minutes_spent], ['old seal', 45]);
  assert.deepEqual(await need(j.id), ['pending_quote']);
  assert.ok((await got('sales', j.id)).includes('diagnosis_done'));
});

test('W-2 บันทึกของช่าง: ชั่วโมงรวมเป็นค่าตั้งต้นตอนปิดบิล, ยกเลิกไม่นับ, พบเพิ่มเข้าใบเสนอราคาครั้งเดียว', async () => {
  const j = await startedJob({ techs: [S.technicianId, S.technician2Id], work: { line_type: 'labor', pricing: 'hourly', description: 'Engine', qty: 3, unit_price_thb: 10000 } });
  const url = `/jobs/${j.id}/notes`;
  const hours = (h, role = 'technician') => ok(role, 'post', url, { kind: 'hours', estimate_line_id: j.labor.id, hours: h });
  for (const h of ['0', '-1', '25', '1.234', 'abc', null]) await fail('technician', 'post', url, { kind: 'hours', estimate_line_id: j.labor.id, hours: h }, 400);
  await fail('technician', 'post', url, { kind: 'hours', estimate_line_id: 999999, hours: '1' }, 400, 'INVALID_LINE');
  await fail('sales', 'post', url, { kind: 'work', text: 'x' }, 403);
  await fail('technician', 'post', url, { kind: 'work', text: '  ' }, 400, 'REQUIRED');
  await hours('1.25'); await hours('0.50', 'technician2');
  const wrong = (await hours('9')).notes.at(-1);
  await fail('technician2', 'post', `/job-notes/${wrong.id}/void`, {}, 403);
  await ok('technician', 'post', `/job-notes/${wrong.id}/void`, {});
  await fail('technician', 'post', `/job-notes/${wrong.id}/void`, {}, 409, 'NOTE_VOIDED');
  const f = (await ok('technician', 'post', url, { kind: 'finding', text: 'Rear seal leaks' })).notes.at(-1);
  assert.ok((await got('sales', j.id)).includes('finding'));
  await fail('technician', 'post', `/job-notes/${f.id}/estimate`, {}, 403);
  const e = await ok('sales', 'post', `/job-notes/${f.id}/estimate`, {});
  const added = e.estimate_lines.at(-1);
  assert.deepEqual([added.description, added.status, added.unit_price_thb], ['Rear seal leaks', 'pending', 0]);
  await fail('sales', 'post', `/job-notes/${f.id}/estimate`, {}, 409, 'ALREADY_IN_ESTIMATE');
  await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [], declined_ids: [added.id] });
  await qc(j.id);
  const r = await close(j.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(Number(r.body.estimate_lines.find((l) => l.id === j.labor.id).actual_hours), 1.75);
  assert.equal(r.body.order.total_thb, 17500); // 1.25 + 0.50 = 1.75 ชม. × ฿100
  await fail('technician', 'post', url, { kind: 'work', text: 'late' }, 409, 'BILL_CLOSED');
});

test('W-2 ประวัติงาน: ครบทุกขั้น ช่างไม่เห็นยอดเงิน คนนอกงานดูไม่ได้', async () => {
  const p = await product(1);
  const j = await startedJob({ part: p });
  await ok('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 1 });
  const rows = await ok('sales', 'get', `/jobs/${j.id}/history`);
  const acts = rows.map((x) => x.action);
  for (const a of ['create', 'estimate_add', 'estimate_approval', 'repair_status', 'part_issue']) assert.ok(acts.includes(a), `${a} in ${acts}`);
  assert.ok(rows.every((x) => x.user?.full_name && x.at));
  const s = JSON.stringify(await ok('technician', 'get', `/jobs/${j.id}/history`));
  assert.ok(!/_thb"|02055557777/.test(s), s);
  await fail('technician2', 'get', `/jobs/${j.id}/history`, undefined, 403, 'NOT_ASSIGNED');
});

test('W-3 ค่าตั้งต้น direct: ช่างเบิกเองได้เหมือนเดิม และไม่มีขั้นขอเบิก', async () => {
  assert.equal((await ok('owner', 'get', '/settings')).parts_flow, 'direct');
  const p = await product(2);
  const j = await startedJob({ part: p, qty: 2 });
  await fail('technician', 'post', `/jobs/${j.id}/part-requests`, { estimate_line_id: j.part.id, qty: 1 }, 409, 'REQUEST_OFF');
  const st = async () => (await ok('technician', 'get', `/jobs/${j.id}`)).estimate_lines.find((l) => l.id === j.part.id).part_status;
  assert.equal(await st(), null);
  await ok('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 2 });
  assert.equal(await st(), 'issued');
  await ok('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: -1 });
  assert.equal(await st(), 'partially_returned');
  await ok('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: -1 });
  assert.equal(await st(), 'returned');
  await fail('manager', 'put', '/settings', { parts_flow: 'request' }, 403);
  await fail('owner', 'put', '/settings', { parts_flow: 'free' }, 400);
});

test('W-3 ขอเบิก → คลังจ่าย → คืน → ปิดบิล: stock ตัดครั้งเดียว บันทึกครบทุกคน', async () => {
  await flowMode('request');
  try {
    const p = await product(5);
    const j = await startedJob({ part: p, qty: 3 });
    const req = (qty, role = 'technician') => call(role, 'post', `/jobs/${j.id}/part-requests`, { estimate_line_id: j.part.id, qty });
    await fail('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: 1 }, 403, 'REQUEST_REQUIRED');
    assert.equal((await req(1, 'technician2')).body.error.code, 'NOT_ASSIGNED');
    assert.equal((await req(1, 'sales')).status, 403);
    for (const v of [0, -1, 1.5, 'x']) assert.equal((await req(v)).status, 400);
    assert.equal((await req(4)).body.error.code, 'OVER_APPROVED');
    // กดขอพร้อมกัน 3 ครั้ง ครั้งละ 2 จากที่อนุมัติ 3 → ได้ครั้งเดียว
    const rs = await Promise.all([1, 2, 3].map(() => req(2)));
    assert.equal(rs.filter((r) => r.status === 200).length, 1, rs.map((r) => r.status).join());
    assert.equal(await stockOf(p.id), 5);
    assert.ok((await got('warehouse', j.id)).includes('parts_requested'));
    assert.ok((await need(j.id)).includes('pending_parts'));
    const row = (await ok('warehouse', 'get', '/part-requests')).find((x) => x.job_id === j.id);
    assert.deepEqual([row.qty, row.on_hand], [2, 5]);
    assert.ok(!/price|cost|_thb/.test(JSON.stringify(row)));
    await fail('technician', 'get', '/part-requests', undefined, 403);
    await fail('technician', 'post', `/part-requests/${row.id}/issue`, {}, 403);
    await fail('sales', 'post', `/part-requests/${row.id}/issue`, {}, 403);
    await fail('warehouse', 'post', `/part-requests/${row.id}/issue`, { qty: 3 }, 400);
    // คลังกดจ่ายพร้อมกัน 3 ครั้ง → ตัด stock ครั้งเดียว
    const is = await Promise.all([1, 2, 3].map(() => call('warehouse', 'post', `/part-requests/${row.id}/issue`, { qty: 2 })));
    assert.deepEqual(is.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal(await stockOf(p.id), 3);
    assert.equal((await got('technician', j.id))[0], 'parts_issued');
    // ไม่จ่ายต้องมีเหตุผล · ผู้ขอยกเลิกเองได้
    const r2 = (await req(1)).body.part_requests[0];
    await fail('warehouse', 'post', `/part-requests/${r2.id}/decline`, {}, 400, 'REASON_REQUIRED');
    await ok('warehouse', 'post', `/part-requests/${r2.id}/decline`, { reason: 'wrong size' });
    assert.equal((await got('technician', j.id))[0], 'parts_rejected');
    const r3 = (await req(1)).body.part_requests[0];
    await qc(j.id);
    assert.equal((await close(j.id)).body.error.code, 'PART_REQUEST_OPEN');
    await fail('technician2', 'post', `/part-requests/${r3.id}/decline`, { reason: 'x' }, 403);
    assert.equal((await ok('technician', 'post', `/part-requests/${r3.id}/decline`, {})).part_requests[0].status, 'cancelled');
    // ของที่ไม่ได้ใช้: ช่างบันทึกคืนเองไม่ได้ ปิดบิลไม่ได้จนคลังรับคืน
    await fail('technician', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: -1 }, 403, 'STORE_RETURN');
    assert.equal((await close(j.id, { lines: [{ id: j.part.id, used_qty: 1 }] })).body.error.code, 'PARTS_NOT_RETURNED');
    const back = await ok('warehouse', 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: j.part.id, qty: -1 });
    assert.equal(back.part_requests.find((x) => x.id === row.id).status, 'partially_returned');
    await qc(j.id);
    const c = await close(j.id);
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const [db] = await q('SELECT * FROM job_part_requests WHERE id = :id', { id: row.id });
    assert.deepEqual([db.status, db.requested_by, db.issued_by, db.returned_by, db.issued_qty, db.returned_qty], ['consumed', S.technicianId, S.warehouseId, S.warehouseId, 2, 1]);
    assert.equal(await stockOf(p.id), 4);
    assert.equal(await movesOf(p.id), 4);
  } finally { await flowMode('direct'); }
});

test('W-3 stock ไม่พอ = จ่ายไม่ได้ คำขอยังอยู่ · ยกเลิกงาน = คำขอค้างยกเลิก ของคืนคลังครบ', async () => {
  await flowMode('request');
  try {
    const p = await product(1);
    const j = await startedJob({ part: p, qty: 3 });
    const r = (await ok('technician', 'post', `/jobs/${j.id}/part-requests`, { estimate_line_id: j.part.id, qty: 2 })).part_requests[0];
    await fail('warehouse', 'post', `/part-requests/${r.id}/issue`, {}, 409, 'INSUFFICIENT_STOCK');
    assert.equal((await q('SELECT status FROM job_part_requests WHERE id = :id', { id: r.id }))[0].status, 'requested');
    await ok('warehouse', 'post', `/part-requests/${r.id}/issue`, { qty: 1 });
    await ok('technician', 'post', `/jobs/${j.id}/part-requests`, { estimate_line_id: j.part.id, qty: 1 });
    await ok('manager', 'post', `/jobs/${j.id}/cancel`, { reason: 'x' });
    assert.deepEqual((await q('SELECT status FROM job_part_requests WHERE job_id = :id ORDER BY id', { id: j.id })).map((x) => x.status), ['returned', 'cancelled']);
    assert.equal(await stockOf(p.id), 1);
  } finally { await flowMode('direct'); }
});

test('W-4 เริ่มซ่อมโดยไม่มีช่างไม่ได้', async () => {
  const j = await newJob([]);
  await addLine(j.id, labor);
  await approveAll(j.id);
  await fail('manager', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'NO_TECHNICIAN');
  await ok('sales', 'put', `/jobs/${j.id}`, { technician_ids: [S.technicianId] });
  assert.ok((await got('technician', j.id)).includes('assigned'));
  await start(j.id);
});

test('W-4 เปลี่ยนระบบงานซ่อมให้มัดจำลด: เฉพาะผู้จัดการ · เพิ่มขึ้น = ต้องอนุญาตใหม่ · หลัง QC ผ่าน = QC ใหม่ · บันทึกค่าเดิม/ใหม่', async () => {
  const [sys, other] = (await ok('owner', 'get', '/repair-systems?limit=10')).rows;
  const rule = await ok('owner', 'post', '/deposit-rules', { repair_system_id: sys.id, percent: 50, is_active: true });
  try {
    const j = await newJob(undefined, { system_ids: [sys.id] });
    await addLine(j.id, labor);
    assert.equal((await approveAll(j.id)).deposit.required_thb, 25000);
    await fail('sales', 'put', `/jobs/${j.id}`, { system_ids: [other.id] }, 403, 'SYSTEM_CHANGE_DENIED');
    assert.deepEqual((await ok('sales', 'get', `/jobs/${j.id}`)).system_ids, [sys.id]);
    await ok('manager', 'put', `/jobs/${j.id}`, { system_ids: [other.id], symptom: 'squeak' });
    const d = detail((await logs(j.id, 'update')).at(-1));
    assert.deepEqual([d.before.symptom, d.after.symptom], ['noise', 'squeak']);
    assert.ok(d.before.systems && d.after.systems && d.before.systems !== d.after.systems);
    assert.ok(!('odometer_in' in d.after));
    const k = await newJob(undefined, { system_ids: [sys.id] });
    await addLine(k.id, labor);
    await approveAll(k.id);
    await ok('manager', 'post', `/jobs/${k.id}/deposit-waiver`, { reason: 'ok' });
    await start(k.id);
    await qc(k.id);
    await ok('sales', 'put', `/jobs/${k.id}`, { system_ids: [sys.id, other.id] });
    assert.equal((await close(k.id)).body.error.code, 'QC_REQUIRED');
  } finally { await ok('owner', 'put', `/deposit-rules/${rule.id}`, { is_active: false }); }
});

/** บทบาทที่งานนี้ "ถึงคิว" (C90) · เลขรวมที่เมนูต้องเท่ากับจำนวนงานที่ติดธงบนกระดานของคนนั้นเสมอ */
async function turnOf(job) {
  const out = [];
  for (const role of ['owner', 'manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant', 'auditor']) {
    const rows = (await ok(role, 'get', '/jobs?job_type=repair&open=1&limit=500')).rows;
    if (['accountant', 'auditor'].includes(role)) { assert.ok(rows.every((r) => !r.my_turn)); continue; }
    assert.equal((await ok(role, 'get', '/notifications')).todo, rows.filter((r) => r.my_turn).length, `${role}: menu number = board`);
    if (rows.find((r) => r.id === job)?.my_turn) out.push(role);
  }
  return out;
}
const BOSS = ['owner', 'manager'];

test('C90 เลขงานที่ต้องทำย้ายตามขั้นตอนจริง อ่านแจ้งเตือนแล้วเลขไม่หาย', async () => {
  await flowMode('request');
  try {
    const p = await product(3);
    const j = await newJob([]);
    assert.deepEqual(await turnOf(j.id), [...BOSS, 'sales']); // ยังไม่มีช่าง
    await ok('sales', 'put', `/jobs/${j.id}`, { technician_ids: [S.technicianId] });
    assert.deepEqual(await turnOf(j.id), ['technician']); // ตรวจรถ
    await ok('technician', 'post', '/notifications/read', { all: true });
    assert.deepEqual(await turnOf(j.id), ['technician']); // อ่านแล้วแต่ยังไม่ทำ = ยังนับ
    const c = (await ok('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'inspection' })).checks[0];
    await ok('technician', 'post', `/job-checks/${c.id}/finish`, { na_reason: 'not_requested', results: [{ id: c.results[0].id, status: 'critical', note: 'worn' }] });
    assert.deepEqual(await turnOf(j.id), [...BOSS, 'sales']); // เสนอราคา
    await addLine(j.id, labor);
    await addLine(j.id, { line_type: 'part', product_id: p.id, qty: 1 });
    assert.deepEqual(await turnOf(j.id), ['sales']); // ถามลูกค้า
    const a = await approveAll(j.id);
    assert.deepEqual(await turnOf(j.id), ['technician']); // เริ่มซ่อมได้
    await start(j.id);
    assert.deepEqual(await turnOf(j.id), ['technician']);
    const line = a.estimate_lines.find((l) => l.line_type === 'part');
    const r = (await ok('technician', 'post', `/jobs/${j.id}/part-requests`, { estimate_line_id: line.id, qty: 1 })).part_requests[0];
    assert.deepEqual(await turnOf(j.id), ['warehouse', 'technician']);
    await ok('warehouse', 'post', `/part-requests/${r.id}/issue`, {});
    assert.deepEqual(await turnOf(j.id), ['technician']);
    await ok('technician', 'post', `/jobs/${j.id}/qc-request`, {});
    assert.deepEqual(await turnOf(j.id), BOSS); // ตรวจ QC
    await qc(j.id, 'fail', 'manager', 'noisy');
    assert.deepEqual(await turnOf(j.id), ['technician']);
    const last = (await ok('technician', 'get', `/jobs/${j.id}`)).checks.filter((x) => x.kind === 'qc').at(-1);
    await ok('technician', 'post', `/job-checks/${last.id}/rework-done`, {});
    assert.deepEqual(await turnOf(j.id), BOSS);
    await qc(j.id);
    assert.deepEqual(await turnOf(j.id), ['sales']); // ปิดบิล
    assert.equal((await close(j.id)).status, 200);
    assert.deepEqual(await turnOf(j.id), ['sales']); // โทรแจ้ง ส่งรถ
    await ok('sales', 'post', `/jobs/${j.id}/handover`, { payments: [{ method: 'cash', currency: 'THB', amount: String((await ok('sales', 'get', `/sales-orders/${a.order_id}`)).total_thb / 100) }] });
    assert.deepEqual(await turnOf(j.id), []);
  } finally { await flowMode('direct'); }
});

test('C90 มัดจำค้าง = ฝ่ายขายและผู้จัดการ · ร้านไม่มีฝ่ายขาย = ผู้จัดการรับคิวแทน · ร้านไม่ใช้ QC ช่างทำครบ = ปิดบิล', async () => {
  const [sys] = (await ok('owner', 'get', '/repair-systems?limit=1')).rows;
  const rule = await ok('owner', 'post', '/deposit-rules', { repair_system_id: sys.id, percent: 50, is_active: true });
  try {
    const j = await newJob(undefined, { system_ids: [sys.id] });
    await addLine(j.id, labor);
    assert.deepEqual(await turnOf(j.id), ['sales']);
    await m.User.update({ is_active: false }, { where: { id: S.salesId } });
    try {
      assert.equal((await ok('manager', 'get', '/jobs?job_type=repair&open=1&limit=500')).rows.find((r) => r.id === j.id).my_turn, true);
    } finally { await m.User.update({ is_active: true }, { where: { id: S.salesId } }); }
    await approveAll(j.id);
    assert.deepEqual(await turnOf(j.id), [...BOSS, 'sales']);
    await ok('manager', 'post', `/jobs/${j.id}/deposit-waiver`, { reason: 'ok' });
    assert.deepEqual(await turnOf(j.id), ['technician']);
  } finally { await ok('owner', 'put', `/deposit-rules/${rule.id}`, { is_active: false }); }
  await ok('owner', 'put', '/settings', { qc_mode: 'off' });
  try {
    const k = await startedJob();
    assert.deepEqual(await turnOf(k.id), ['technician']);
    await ok('technician', 'post', `/jobs/${k.id}/work`, { action: 'start', estimate_line_id: k.labor.id });
    await ok('technician', 'post', `/jobs/${k.id}/work`, { action: 'done', estimate_line_id: k.labor.id });
    assert.deepEqual(await turnOf(k.id), ['sales']);
  } finally { await ok('owner', 'put', '/settings', { qc_mode: 'all' }); }
});
