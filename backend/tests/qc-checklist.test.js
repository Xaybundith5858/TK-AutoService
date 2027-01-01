// QC ตามประเภทงาน + ปัญหาที่พบ + ทดสอบหลังซ่อม (กฎ C108–C113, docs/auto-repair/QC_FINDING_TEST_PLAN.md)
// ฐานทิ้งเท่านั้น (ล้างฐานทุกครั้ง): DB_NAME=tk_autoservice_qc_test node --test tests/qc-checklist.test.js
process.env.ENV_FILE = '.env.test';
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'tk-qc-uploads');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');

if (!env.isTestDb || env.DB_NAME === 'tk_autoservice_test') throw new Error(`Needs a throwaway *_test DB, not ${env.DB_NAME}`);

let app; let m; let n = 0;
const tk = {}; const S = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const call = (role, method, url, body) => { const r = request(app)[method](`/api${url}`).set('Authorization', `Bearer ${tk[role]}`); return body !== undefined ? r.send(body) : r; };
const ok = async (role, method, url, body) => { const r = await call(role, method, url, body); assert.equal(r.status, 200, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`); return r.body; };
const fail = async (role, method, url, body, status, code) => { const r = await call(role, method, url, body); assert.equal(r.status, status, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`); if (code) assert.equal(r.body.error.code, code); return r.body; };
const q = (sql, replacements = {}) => m.sequelize.query(sql, { replacements, type: m.sequelize.QueryTypes.SELECT });
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const sysId = async (name) => (await q('SELECT id FROM repair_systems WHERE name = :name', { name }))[0].id;
const qcItemIds = async (sys) => (await q(`SELECT id FROM check_items WHERE kind = 'qc' AND is_active = 1 AND (repair_system_id IS NULL ${sys.length ? `OR repair_system_id IN (${sys.join(',')})` : ''})`)).map((r) => r.id).sort((a, b) => a - b);

/** งานซ่อมที่เริ่มแล้ว ค่าแรง 1 รายการ · systems = ประเภทงาน */
async function started(systems, techs = [S.t1]) {
  n += 1;
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', plate: `QC ${n}` });
  const j = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car.id, odometer_in: 50000, symptom: 'noise', system_ids: systems, technician_ids: techs });
  const e = await ok('sales', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', description: 'Fit', qty: 1, unit_price_thb: 50000 });
  await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: e.estimate_lines.map((l) => l.id), declined_ids: [] });
  await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' });
  return { id: j.id, line: e.estimate_lines[0].id };
}
const openQc = async (id, role = 'manager') => (await ok(role, 'post', `/jobs/${id}/checks`, { kind: 'qc' })).checks.filter((c) => c.kind === 'qc').at(-1);
const answer = (c, fn) => c.results.map((r) => ({ id: r.id, ...fn(r) }));
const finish = (c, results, role = 'manager') => call(role, 'post', `/job-checks/${c.id}/finish`, { results });

before(async () => {
  m = await initDb({ reset: true, profile: 'full' });
  await m.FinancialAccount.update({ opening_balance: '1000000.00' }, { where: { currency: 'THB' } });
  app = require('../src/app');
  for (const r of ['owner', 'manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant', 'auditor']) {
    const res = await request(app).post('/api/auth/login').send({ username: r === 'owner' ? env.ADMIN_USERNAME : r, password: r === 'owner' ? env.ADMIN_PASSWORD : env.TEST_PASSWORD });
    assert.equal(res.status, 200, `login ${r}`);
    tk[r] = res.body.token;
    S[r] = res.body.user.id;
  }
  S.t1 = S.technician; S.t2 = S.technician2;
  S.cust = await ok('sales', 'post', '/customers', { name: 'QC cust', phone: '02055553333' });
  S.susp = await sysId('ຊ່ວງລ່າງ');
  S.wheel = await sysId('ລໍ້ແມັກ ແລະ ຢາງລົດ');
  S.light = await sysId('ໄຟລົດ ແລະ LED');
});
after(async () => { await m?.sequelize.close(); });

test('ข้อมูลตั้งต้น: ประเภทงานติดตั้ง 3 + ข้อ QC/ปัญหา · รันซ้ำไม่เพิ่ม', async () => {
  const before = (await q('SELECT COUNT(*) n FROM check_items'))[0].n;
  await require('../src/migrations/036_qc_checklists').up(m.sequelize);
  assert.equal((await q('SELECT COUNT(*) n FROM check_items'))[0].n, before);
  assert.equal((await q("SELECT COUNT(*) n FROM check_items WHERE kind='qc' AND repair_system_id = :s", { s: S.wheel }))[0].n, 8);
  assert.equal((await q("SELECT COUNT(*) n FROM check_items WHERE kind='qc' AND repair_system_id = :s AND is_required = 0", { s: S.wheel }))[0].n, 2);
  assert.equal((await q("SELECT COUNT(*) n FROM repair_problems WHERE kind='problem' AND repair_system_id = :s", { s: S.light }))[0].n, 5);
  assert.equal((await q("SELECT repair_system_id s FROM services WHERE code = 'SV-WHEEL'"))[0].s, S.wheel);
  for (const name of ['ຈໍ Android ແລະ ເຄື່ອງສຽງ']) assert.equal((await q('SELECT COUNT(*) n FROM repair_systems WHERE name = :name', { name }))[0].n, 0, 'OD-1 ไม่ใส่');
});

test('ประเภทเดียว / หลายประเภท: ข้อทั่วไป + ของประเภทงาน ไม่ซ้ำ · เก็บข้อบังคับ ณ วันตรวจ', async () => {
  const one = await started([S.susp]);
  let c = await openQc(one.id);
  assert.deepEqual(c.results.map((r) => r.item_id).sort((a, b) => a - b), await qcItemIds([S.susp]));
  const two = await started([S.susp, S.wheel, S.susp]);
  c = await openQc(two.id);
  const ids = c.results.map((r) => r.item_id);
  assert.equal(new Set(ids).size, ids.length, 'ไม่มีข้อซ้ำ');
  assert.deepEqual([...ids].sort((a, b) => a - b), await qcItemIds([S.susp, S.wheel]));
  const opt = (await q('SELECT id FROM check_items WHERE is_required = 0')).map((r) => r.id);
  for (const r of c.results) assert.equal(r.is_required, !opt.includes(r.item_id));
});

test('ข้อบังคับข้ามไม่ได้ · ไม่ผ่าน/N/A บังคับต้องมีเหตุผล · ข้อไม่บังคับไม่ตอบได้', async () => {
  const j = await started([S.wheel]);
  const c = await openQc(j.id);
  const req = c.results.find((r) => r.is_required);
  const opt = c.results.find((r) => !r.is_required);
  let r = await finish(c, answer(c, (x) => ({ status: x.id === req.id ? null : 'pass' })));
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'QC_INCOMPLETE');
  r = await finish(c, answer(c, (x) => ({ status: x.id === req.id ? 'fail' : 'pass', note: null })));
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'QC_REASON_REQUIRED');
  r = await finish(c, answer(c, (x) => ({ status: x.id === req.id ? 'na' : 'pass', note: null })));
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'QC_NA_REASON_REQUIRED');
  // ข้อไม่บังคับ: ว่าง / N/A ไม่มีเหตุผล = ได้ · ข้อบังคับ N/A มีเหตุผล = ได้
  r = await finish(c, answer(c, (x) => ({ status: x.id === opt.id ? null : (x.id === req.id ? 'na' : 'pass'), note: x.id === req.id ? 'no TPMS on this car' : null })));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const done = r.body.checks.find((x) => x.id === c.id);
  assert.equal(done.result, 'pass');
  await fail('manager', 'post', `/job-checks/${c.id}/finish`, { results: [] }, 409, 'CHECK_DONE');
});

test('ช่างในงาน QC เองไม่ได้ · ผู้ตรวจไม่ผ่าน → กลับไปให้ช่าง → รอบใหม่ · ประวัติรอบเดิมไม่เปลี่ยน แม้แก้ข้อมูลหลัก', async () => {
  const j = await started([S.susp]);
  await fail('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'qc' }, 403, 'QC_SELF_CHECK');
  for (const r of ['sales', 'warehouse', 'accountant', 'auditor']) await fail(r, 'post', `/jobs/${j.id}/checks`, { kind: 'qc' }, 403);
  const c1 = await openQc(j.id, 'technician2');
  const bad = c1.results[c1.results.length - 1];
  let r = await finish(c1, answer(c1, (x) => ({ status: x.id === bad.id ? 'fail' : 'pass', note: x.id === bad.id ? 'noise over bumps' : null })), 'technician2');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.repair_status, 'repairing');
  const snap = await q('SELECT id, name, status, note, is_required FROM job_check_results WHERE check_id = :c ORDER BY id', { c: c1.id });
  await ok('owner', 'put', `/check-items/${bad.item_id}`, { name: 'Renamed item', is_required: false });
  const c2 = await openQc(j.id);
  assert.equal(c2.round, 2);
  const again = c2.results.find((x) => x.item_id === bad.item_id);
  assert.equal(again.status, null, 'ข้อที่ไม่ผ่านต้องตรวจใหม่');
  assert.ok(c2.results.filter((x) => x.item_id !== bad.item_id).every((x) => x.status === 'pass' && x.copied));
  r = await finish(c2, [{ id: again.id, status: 'pass' }]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(await q('SELECT id, name, status, note, is_required FROM job_check_results WHERE check_id = :c ORDER BY id', { c: c1.id }), snap, 'รอบ 1 ไม่เปลี่ยน');
  const rounds = r.body.checks.filter((x) => x.kind === 'qc').map((x) => [x.round, x.result]);
  assert.deepEqual(rounds, [[1, 'fail'], [2, 'pass']]);
});

test('งานติดตั้ง: ใบ QC ตามประเภทของบริการ + บริการที่ไม่ผูกประเภท 1 ข้อ · กฎเดียวกับงานซ่อม', async () => {
  const wheelSvc = await ok('owner', 'post', '/services', { name: 'Wheel fit', price: 50000, qc_required: true, repair_system_id: S.wheel });
  const plainSvc = await ok('owner', 'post', '/services', { name: 'Plain fit', price: 30000, qc_required: true });
  const noQc = await ok('owner', 'post', '/services', { name: 'No QC fit', price: 10000, repair_system_id: S.light });
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Ford', plate: 'QC INS' });
  let j = await ok('sales', 'post', '/jobs', {
    scheduled_at: `${today}T10:00:00+07:00`, technician_ids: [S.t1],
    order: { customer_id: S.cust.id, vehicle_id: car.id, items: [wheelSvc, plainSvc, noQc].map((s) => ({ item_type: 'service', service_id: s.id, qty: 1 })) },
  });
  await ok('technician', 'post', `/jobs/${j.id}/start`);
  await ok('technician', 'post', `/jobs/${j.id}/complete`, {});
  await fail('technician', 'post', `/jobs/${j.id}/install-qc`, undefined, 403, 'QC_SELF_CHECK');
  j = await ok('technician2', 'post', `/jobs/${j.id}/install-qc`);
  let c = j.qc_checks.at(-1);
  const items = c.results.filter((r) => r.item_id).map((r) => r.item_id).sort((a, b) => a - b);
  assert.deepEqual(items, await qcItemIds([S.wheel]), 'ทั่วไป + ล้อ ไม่มีของไฟ (บริการไม่ต้อง QC)');
  assert.deepEqual(c.results.filter((r) => !r.item_id).map((r) => r.name), ['Plain fit']);
  const req = c.results.find((r) => r.is_required && r.item_id);
  await fail('technician2', 'post', `/jobs/${j.id}/install-qc/finish`, { results: answer(c, (x) => ({ status: x.id === req.id ? null : 'pass' })) }, 409, 'QC_INCOMPLETE');
  await fail('technician2', 'post', `/jobs/${j.id}/install-qc/finish`, { results: answer(c, (x) => ({ status: x.id === req.id ? 'fail' : 'pass' })) }, 400, 'QC_FAIL_REASON');
  await fail('technician2', 'post', `/jobs/${j.id}/install-qc/finish`, { results: answer(c, (x) => ({ status: x.id === req.id ? 'na' : 'pass' })) }, 400, 'QC_NA_REASON_REQUIRED');
  await fail('technician2', 'post', `/jobs/${j.id}/install-qc/finish`, { results: [{ id: 999999, status: 'pass' }] }, 400, 'INVALID_LINE');
  j = await ok('technician2', 'post', `/jobs/${j.id}/install-qc/finish`, { results: answer(c, (x) => ({ status: x.id === req.id ? 'fail' : (x.is_required ? 'pass' : null), note: x.id === req.id ? 'wrong offset' : null })) });
  assert.equal(j.install_status, 'in_progress');
  await ok('technician', 'post', `/jobs/${j.id}/complete`, {});
  j = await ok('manager', 'post', `/jobs/${j.id}/install-qc`);
  c = j.qc_checks.at(-1);
  assert.equal(c.round, 2);
  assert.equal(c.results.find((r) => r.item_id === req.item_id).status, null);
  assert.ok(c.results.filter((r) => r.is_required && r.item_id !== req.item_id).every((r) => r.status === 'pass'));
  j = await ok('manager', 'post', `/jobs/${j.id}/install-qc/finish`, { results: [{ id: c.results.find((r) => r.item_id === req.item_id).id, status: 'pass' }] });
  assert.equal(j.install_status, 'ready');
  assert.deepEqual(j.qc_checks.map((x) => x.result), ['fail', 'pass']);
});

test('ปัญหาที่พบบอกขั้นที่พบ: ตอนรับรถ / ระหว่างซ่อม / ตอน QC (server ใส่เอง)', async () => {
  const prob = (await q("SELECT id FROM repair_problems WHERE kind = 'problem' AND repair_system_id = :s ORDER BY id LIMIT 3", { s: S.wheel })).map((r) => r.id);
  n += 1;
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Isuzu', plate: `QC ${n}` });
  const j = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: 'vibration', system_ids: [S.wheel], technician_ids: [S.t1] });
  const add = (pid, role = 'technician', extra = {}) => ok(role, 'post', `/jobs/${j.id}/notes`, { kind: 'finding', repair_system_id: S.wheel, problem_ids: [pid], stage: 'qc', ...extra });
  await add(prob[0]);
  const e = await ok('sales', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', description: 'Balance', qty: 1, unit_price_thb: 20000 });
  await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: e.estimate_lines.map((l) => l.id), declined_ids: [] });
  await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' });
  await add(prob[1]);
  await openQc(j.id, 'technician2');
  const x = await add(prob[2], 'manager');
  const stages = x.notes.filter((r) => r.kind === 'finding').sort((a, b) => a.id - b.id).map((r) => r.stage);
  assert.deepEqual(stages, ['intake', 'repair', 'qc'], 'ค่า stage ที่ส่งมาไม่ใช้');
  const lines = (await ok('sales', 'get', `/jobs/${j.id}`)).estimate_lines;
  assert.equal(lines.filter((l) => l.status === 'approved').length, 1, 'ปัญหาที่พบไม่เข้าบิลเอง');
});

test('ผลทดสอบหลังซ่อม: แนบรูปข้อที่ไม่ผ่านได้ครั้งเดียว โดยคนที่ทดสอบหรือผู้จัดการ · ไม่ผ่าน = ส่ง QC ไม่ได้', async () => {
  const j = await started([S.susp], [S.t1, S.t2]);
  await ok('technician', 'post', `/jobs/${j.id}/work`, { action: 'done', estimate_line_id: j.line });
  let x = await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: [{ estimate_line_id: j.line, status: 'fail', note: 'still pulls' }] });
  await fail('technician', 'post', `/jobs/${j.id}/qc-request`, {}, 409, 'TEST_REQUIRED');
  const t1 = x.checks.filter((c) => c.kind === 'test').at(-1);
  const row = t1.results[0];
  const photo = (role, id = row.id) => request(app).post(`/api/job-check-results/${id}/photo`).set('Authorization', `Bearer ${tk[role]}`).attach('file', PNG, 'a.png');
  assert.equal((await photo('technician2')).status, 403);
  let r = await photo('technician');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await photo('technician');
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'PHOTO_EXISTS');
  await ok('technician', 'post', `/jobs/${j.id}/work`, { action: 'done', estimate_line_id: j.line });
  x = await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 2, results: [{ estimate_line_id: j.line, status: 'pass' }] });
  const t2 = x.checks.filter((c) => c.kind === 'test').at(-1);
  r = await photo('technician', t2.results[0].id);
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'NOT_FAILED');
  r = await photo('manager');
  assert.equal(r.status, 409, 'รอบเก่าแก้ไม่ได้'); assert.equal(r.body.error.code, 'CHECK_DONE');
  assert.ok((await q('SELECT photo_path p FROM job_check_results WHERE id = :id', { id: row.id }))[0].p);
});

test('OD-2 ค่าตั้งปิด = แบบเดิม · เปิด = งานเพิ่มต้องผ่านผู้จัดการก่อนลูกค้าตอบ · แก้แล้วต้องอนุมัติใหม่', async () => {
  const j = await started([S.susp]);
  const extra = (role = 'sales', price = 30000) => ok(role, 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', description: `Extra ${price}`, qty: 1, unit_price_thb: price });
  const answerAll = async (role = 'sales') => {
    const p = (await ok('sales', 'get', `/jobs/${j.id}`)).estimate_lines.filter((l) => l.status === 'pending').map((l) => l.id);
    return call(role, 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: p, declined_ids: [] });
  };
  await extra();
  assert.equal((await answerAll()).status, 200, 'ปิด = ลูกค้าตอบได้เลย');
  await ok('owner', 'put', '/settings', { extra_work_manager_approval: true });
  try {
    let e = await extra();
    const line = e.estimate_lines.filter((l) => l.status === 'pending').at(-1);
    let r = await answerAll();
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'MANAGER_APPROVAL_REQUIRED');
    for (const role of ['sales', 'technician']) await fail(role, 'post', `/jobs/${j.id}/estimate-lines/${line.id}/manager-approve`, {}, 403);
    await ok('manager', 'post', `/jobs/${j.id}/estimate-lines/${line.id}/manager-approve`, {});
    await ok('sales', 'put', `/jobs/${j.id}/estimate-lines/${line.id}`, { unit_price_thb: 45000 });
    r = await answerAll();
    assert.equal(r.body.error?.code, 'MANAGER_APPROVAL_REQUIRED', 'แก้ราคาแล้วต้องอนุมัติใหม่');
    await ok('manager', 'post', `/jobs/${j.id}/estimate-lines/${line.id}/manager-approve`, {});
    await ok('manager', 'post', `/jobs/${j.id}/estimate-lines/${line.id}/manager-approve`, {}); // กดซ้ำไม่เปลี่ยน
    assert.equal((await answerAll()).status, 200);
    e = await extra('manager', 10000);
    assert.ok(e.estimate_lines.filter((l) => l.status === 'pending').at(-1).manager_approved_at, 'ผู้จัดการเพิ่มเอง = ผ่านแล้ว');
    assert.equal((await answerAll()).status, 200);
    const approved = (await q("SELECT COUNT(*) n FROM audit_logs WHERE action = 'estimate_manager_approve' AND entity_id = :id", { id: j.id }))[0].n;
    assert.equal(Number(approved), 2);
  } finally {
    await ok('owner', 'put', '/settings', { extra_work_manager_approval: false });
  }
});

test('ข้อมูลหลัก: ข้อบังคับ/ประเภทงานของบริการแก้ได้เฉพาะสิทธิ์ข้อมูลหลัก · ค่าผิดถูกปฏิเสธ', async () => {
  const item = (await q("SELECT id FROM check_items WHERE kind = 'qc' LIMIT 1"))[0].id;
  for (const role of ['technician', 'sales', 'auditor']) await fail(role, 'put', `/check-items/${item}`, { is_required: false }, 403);
  const svc = (await q("SELECT id FROM services WHERE code = 'SV-WHEEL'"))[0].id;
  for (const role of ['technician', 'sales']) await fail(role, 'put', `/services/${svc}`, { repair_system_id: S.light }, 403);
  await fail('owner', 'put', `/services/${svc}`, { repair_system_id: 'abc' }, 400);
  await fail('owner', 'put', '/repair-systems/' + S.wheel, { sort: -1 }, 400);
  const s = await ok('owner', 'put', `/services/${svc}`, { repair_system_id: S.light });
  assert.equal(s.repair_system_id, S.light);
});
