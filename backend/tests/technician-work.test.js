// หน้างานของช่าง T-1…T-3 (กฎ C81–C84): จับเวลา, พบปัญหาแบบแตะเลือก, ทดสอบก่อนส่ง QC
// ฐานทิ้งเท่านั้น (ล้างฐานทุกครั้ง): DB_NAME=tk_autoservice_tech_test node --test tests/technician-work.test.js
process.env.ENV_FILE = '.env.test';
process.env.UPLOAD_DIR = require('node:fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'tk-tech-uploads-'));
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const request = require('supertest');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');

if (!env.isTestDb || env.DB_NAME === 'tk_autoservice_test') throw new Error(`Needs a throwaway *_test DB, not ${env.DB_NAME}`);

let app; let m; let n = 0;
const tk = {}; const S = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const call = (role, method, url, body) => { const r = request(app)[method](`/api${url}`).set('Authorization', `Bearer ${tk[role]}`); return body !== undefined ? r.send(body) : r; };
const ok = async (role, method, url, body) => { const r = await call(role, method, url, body); assert.equal(r.status, 200, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const fail = async (role, method, url, body, status, code) => { const r = await call(role, method, url, body); assert.equal(r.status, status, `${role} ${method} ${url} → ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); if (code) assert.equal(r.body.error.code, code); return r.body; };
const q = (sql, replacements = {}) => m.sequelize.query(sql, { replacements, type: m.sequelize.QueryTypes.SELECT });
const count = async (table, where = '1=1') => Number((await q(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`))[0].n);
const got = async (role, job) => (await ok(role, 'get', '/notifications')).rows.filter((x) => x.job_id === job).map((x) => x.type);

/** งานที่เริ่มซ่อมแล้ว มีค่าแรง 2 รายการ (อัตราชั่วโมง 2 ชม. + เหมา) */
async function started({ techs = [S.t1, S.t2], start = true } = {}) {
  n += 1;
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', plate: `TW ${n}` });
  const j = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car.id, odometer_in: 50000, symptom: 'noise', system_ids: [], technician_ids: techs });
  await ok('sales', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', description: 'Shock', pricing: 'hourly', qty: 2, unit_price_thb: 50000 });
  const e = await ok('sales', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', description: 'Align', qty: 1, unit_price_thb: 30000 });
  await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: e.estimate_lines.map((l) => l.id), declined_ids: [] });
  if (start) await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' });
  return { id: j.id, a: e.estimate_lines[0].id, b: e.estimate_lines[1].id };
}
const work = (id, line, action, role = 'technician') => ok(role, 'post', `/jobs/${id}/work`, { action, estimate_line_id: line });
/** ย้อนเวลาเริ่มของเวลาที่จับอยู่ (จำลองว่าทำมานานแล้ว) */
const ago = (id, min) => q2(`UPDATE job_work_logs SET started_at = DATE_SUB(started_at, INTERVAL ${min} MINUTE) WHERE job_id = ${id} AND ended_at IS NULL`);
const q2 = (sql) => m.sequelize.query(sql);
const doneAll = async (j) => { await work(j.id, j.a, 'done'); return work(j.id, j.b, 'done'); };
const results = (j, fail2) => [{ estimate_line_id: j.a, status: 'pass' }, fail2 ? { estimate_line_id: j.b, status: 'fail', note: fail2 } : { estimate_line_id: j.b, status: 'pass' }];
async function qc(id, bad) {
  const j = await ok('manager', 'post', `/jobs/${id}/checks`, { kind: 'qc' });
  const c = j.checks.filter((x) => x.kind === 'qc').at(-1);
  return ok('manager', 'post', `/job-checks/${c.id}/finish`, { results: c.results.map((r, i) => ({ id: r.id, status: i === 0 && bad ? 'fail' : 'pass', ...(i === 0 && bad ? { note: 'loose', ...bad } : {}) })) });
}

before(async () => {
  m = await initDb({ reset: true, profile: 'full' });
  app = require('../src/app').createApp ? require('../src/app').createApp() : require('../src/app');
  for (const r of ['owner', 'manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant']) {
    const res = await request(app).post('/api/auth/login').send({ username: r === 'owner' ? env.ADMIN_USERNAME : r, password: r === 'owner' ? env.ADMIN_PASSWORD : process.env.TEST_PASSWORD });
    tk[r] = res.body.token;
  }
  const staff = await ok('owner', 'get', '/users');
  const rows = staff.rows || staff;
  S.t1 = rows.find((u) => u.username === 'technician').id; S.t2 = rows.find((u) => u.username === 'technician2').id;
  S.cust = await ok('sales', 'post', '/customers', { name: 'Tech cust', phone: '02055554444' });
  S.part = await ok('owner', 'post', '/products', { name: 'Pad', price_retail: 120000 });
});
after(async () => { await m?.sequelize.close(); });

test('timer: start, pause and done log the hours; pressing twice changes nothing; bill still capped at the approved hours', async () => {
  const j = await started();
  await work(j.id, j.a, 'start'); await work(j.id, j.a, 'start');
  assert.equal(await count('job_work_logs', `job_id=${j.id}`), 1);
  await ago(j.id, 84);
  let r = await work(j.id, j.a, 'pause'); r = await work(j.id, j.a, 'pause');
  const hours = r.notes.filter((x) => x.kind === 'hours');
  assert.deepEqual(hours.map((x) => x.hours), [1.4]);
  await work(j.id, j.a, 'start'); await ago(j.id, 90);
  r = await work(j.id, j.a, 'done');
  assert.deepEqual(r.notes.filter((x) => x.kind === 'hours').map((x) => x.hours), [1.4, 1.5]);
  assert.ok(r.estimate_lines.find((l) => l.id === j.a).work_done_at);
  await work(j.id, j.b, 'done');
  await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: results(j) });
  await qc(j.id);
  const c = await ok('manager', 'post', `/jobs/${j.id}/repair-close`, {});
  const l = c.estimate_lines.find((x) => x.id === j.a);
  assert.equal(l.actual_hours, 2.9);
  assert.equal(c.order.total_thb, 2 * 50000 + 30000); // 2.9 ชม. คิดเงิน 2 ชม. ที่อนุมัติ
});

test('timer: one task at a time for a technician, also across jobs; two technicians can share a task', async () => {
  const x = await started(); const y = await started();
  await work(x.id, x.a, 'start'); await ago(x.id, 60);
  await work(x.id, x.a, 'start', 'technician2');
  await work(y.id, y.a, 'start');
  assert.equal(await count('job_work_logs', `user_id=${S.t1} AND ended_at IS NULL`), 1);
  assert.equal(await count('job_work_logs', `job_id=${x.id} AND ended_at IS NULL`), 1); // technician2 ยังทำอยู่
  assert.deepEqual((await ok('technician', 'get', `/jobs/${x.id}`)).notes.map((v) => v.hours), [1]);
  const list = await ok('technician', 'get', '/jobs?job_type=repair&open=1&limit=200');
  assert.deepEqual(list.rows.filter((v) => v.my_running).map((v) => v.id), [y.id]);
  await work(x.id, x.a, 'done');
  assert.equal(await count('job_work_logs', `job_id=${x.id} AND ended_at IS NULL`), 0);
  await Promise.all([work(y.id, y.a, 'start'), work(y.id, y.b, 'start'), work(x.id, x.b, 'start')].map((p) => p.catch(() => {})));
  assert.equal(await count('job_work_logs', `user_id=${S.t1} AND ended_at IS NULL`), 1);
});

test('timer left running overnight is not logged; typing the hours clears the reminder', async () => {
  const j = await started();
  await work(j.id, j.a, 'start'); await ago(j.id, 15 * 60);
  let r = await work(j.id, j.a, 'pause');
  assert.equal(r.notes.length, 0); assert.equal(r.work_logs[0].needs_hours, true);
  r = await ok('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'hours', estimate_line_id: j.a, hours: '2' });
  assert.equal(r.work_logs[0].needs_hours, false);
});

test('timer stops when the job leaves repairing, the technician is removed, or the job is cancelled', async () => {
  const j = await started();
  await work(j.id, j.a, 'start'); await work(j.id, j.b, 'start', 'technician2');
  await ok('sales', 'put', `/jobs/${j.id}`, { technician_ids: [S.t1] });
  assert.equal(await count('job_work_logs', `job_id=${j.id} AND ended_at IS NULL AND user_id=${S.t2}`), 0);
  await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'inspecting' });
  assert.equal(await count('job_work_logs', `job_id=${j.id} AND ended_at IS NULL`), 0);
  await fail('technician', 'post', `/jobs/${j.id}/work`, { action: 'start', estimate_line_id: j.a }, 409, 'NOT_REPAIRING');
  const k = await started(); await work(k.id, k.a, 'start');
  await ok('manager', 'post', `/jobs/${k.id}/cancel`, {});
  assert.equal(await count('job_work_logs', `job_id=${k.id} AND ended_at IS NULL`), 0);
});

test('permissions: only people on the job; no price or decision reachable for a technician', async () => {
  const j = await started({ techs: [S.t1] });
  for (const u of ['work', 'test']) {
    await fail('technician2', 'post', `/jobs/${j.id}/${u}`, { action: 'start', estimate_line_id: j.a, round: 1, results: results(j) }, 403);
    for (const r of ['sales', 'warehouse', 'accountant']) await fail(r, 'post', `/jobs/${j.id}/${u}`, { action: 'done', estimate_line_id: j.a, round: 1, results: [] }, 403);
  }
  await fail('manager', 'post', `/jobs/${j.id}/work`, { action: 'start', estimate_line_id: j.a }, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', description: 'x', unit_price_thb: 1 }, 403);
  await fail('technician', 'put', `/jobs/${j.id}/estimate-lines/${j.a}`, { unit_price_thb: 1 }, 403);
  await fail('technician', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', approved_ids: [], declined_ids: [] }, 403);
  await fail('technician', 'post', '/repair-problems', { kind: 'test_fail', name: 'x' }, 403);
  const mine = JSON.stringify(await ok('technician', 'get', `/jobs/${j.id}`));
  assert.ok(!/unit_price_thb|line_total_thb|02055554444/.test(mine));
  const other = await started({ techs: [S.t1] });
  await fail('technician', 'post', `/jobs/${j.id}/work`, { action: 'start', estimate_line_id: other.a }, 400, 'INVALID_LINE');
});

test('testing: every task done, every item answered, reason for a fail; fail reopens the task; pass sends to QC', async () => {
  const j = await started();
  await fail('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: results(j) }, 409, 'WORK_NOT_DONE');
  await fail('technician', 'post', `/jobs/${j.id}/qc-request`, {}, 409, 'TEST_REQUIRED');
  await doneAll(j);
  await fail('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: [results(j)[0]] }, 400, 'TEST_INCOMPLETE');
  await fail('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: [results(j)[0], { estimate_line_id: j.b, status: 'fail' }] }, 400, 'TEST_REASON_REQUIRED');
  let r = await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: results(j, 'Steering pulls') });
  assert.equal(r.test.state, 'fail'); assert.equal(r.qc_requested_at, null);
  assert.ok(r.estimate_lines.find((l) => l.id === j.a).work_done_at); assert.equal(r.estimate_lines.find((l) => l.id === j.b).work_done_at, null);
  await work(j.id, j.b, 'done');
  const two = await Promise.all([1, 2].map(() => call('technician', 'post', `/jobs/${j.id}/test`, { round: 2, results: results(j) })));
  assert.deepEqual(two.map((x) => x.status).sort(), [200, 409]);
  r = await ok('technician', 'get', `/jobs/${j.id}`);
  assert.equal(r.test.state, 'pass'); assert.ok(r.qc_requested_at);
  assert.equal(r.checks.filter((c) => c.kind === 'test').length, 2);
  assert.ok((await got('manager', j.id)).includes('qc_ready'));
});

test('QC failure sends the named task back; the technician must fix and test again before it returns to QC', async () => {
  const j = await started();
  await doneAll(j); await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: results(j) });
  let r = await qc(j.id, { estimate_line_id: j.b, assignee_id: S.t1 });
  assert.equal(r.qc.state, 'fail'); assert.equal(r.test.state, 'stale'); assert.equal(r.estimate_lines.find((l) => l.id === j.b).work_done_at, null);
  const qid = r.qc.check_id;
  await fail('technician', 'post', `/job-checks/${qid}/rework-done`, {}, 409, 'TEST_REQUIRED');
  await work(j.id, j.b, 'start'); await work(j.id, j.b, 'done');
  r = await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 2, results: results(j) });
  assert.ok(r.qc.rework_done_at);
  r = await qc(j.id); assert.equal(r.qc.state, 'pass');
  await fail('technician', 'post', `/jobs/${j.id}/work`, { action: 'start', estimate_line_id: j.a }, 409, 'QC_PASSED');
  await fail('technician', 'post', `/jobs/${j.id}/checks`, { kind: 'test' }, 400);
});

test('only the technician named by QC can send the rework back; home list says which job can start', async () => {
  const j = await started();
  await doneAll(j); await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 1, results: results(j) });
  await qc(j.id, { estimate_line_id: j.b, assignee_id: S.t1 });
  await work(j.id, j.b, 'done');
  await fail('technician2', 'post', `/jobs/${j.id}/test`, { round: 2, results: results(j) }, 403, 'NOT_ASSIGNED');
  assert.equal(await count('job_checks', `job_id=${j.id} AND kind='test'`), 1); // ไม่เหลือผลครึ่งทาง
  await ok('technician', 'post', `/jobs/${j.id}/test`, { round: 2, results: results(j) });
  const k = await started({ start: false });
  const rows = (await ok('technician', 'get', '/jobs?job_type=repair&open=1&limit=200')).rows;
  assert.equal(rows.find((x) => x.id === k.id).can_start, true);
});

test('test setting off = send to QC directly as before', async () => {
  await ok('owner', 'put', '/settings', { tech_test_required: false });
  const j = await started();
  assert.ok((await ok('technician', 'post', `/jobs/${j.id}/qc-request`, {})).qc_requested_at);
  await ok('owner', 'put', '/settings', { tech_test_required: true });
});

test('finding by tapping: system + problems + urgency + photo + part; same send twice is one note; becomes estimate lines without money until approved', async () => {
  const j = await started();
  const all = (await ok('technician', 'get', '/repair-problems?limit=500')).rows;
  assert.ok(all.filter((x) => x.kind === 'problem').length >= 30 && all.some((x) => x.kind === 'test_fail'));
  const brake = all.filter((x) => x.system?.name_en === 'Brakes'); const engine = all.find((x) => x.system?.name_en === 'Engine');
  const data = { kind: 'finding', client_ref: 'ref-1', repair_system_id: brake[0].repair_system_id, problem_ids: [brake[0].id, brake[1].id], severity: 'critical', severity_reason: 'Brakes do not hold', product_id: S.part.id, product_qty: 2 };
  const send = (d) => request(app).post(`/api/jobs/${j.id}/notes`).set('Authorization', `Bearer ${tk.technician}`).field('data', JSON.stringify(d)).attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });
  const a = await send(data); assert.equal(a.status, 200, JSON.stringify(a.body));
  const b = await send(data); assert.equal(b.status, 200);
  const f = b.body.notes.filter((x) => x.kind === 'finding');
  assert.equal(f.length, 1); assert.equal(f[0].text, `${brake[0].system.name}: ${brake[0].name}, ${brake[1].name}`); assert.equal(f[0].severity, 'critical'); assert.equal(f[0].product.name, 'Pad');
  assert.equal(fs.readdirSync(process.env.UPLOAD_DIR, { recursive: true }).filter((x) => String(x).endsWith('.png')).length, 1);
  await fail('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'finding', repair_system_id: brake[0].repair_system_id, problem_ids: [engine.id] }, 400);
  await fail('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'finding', repair_system_id: brake[0].repair_system_id }, 400, 'REQUIRED');
  await fail('technician', 'post', `/job-notes/${f[0].id}/estimate`, {}, 403);
  const r = await ok('sales', 'post', `/job-notes/${f[0].id}/estimate`, {});
  const add = r.estimate_lines.slice(-2);
  assert.deepEqual(add.map((l) => [l.line_type, l.status, l.qty]), [['labor', 'pending', 1], ['part', 'pending', 2]]);
  assert.equal(r.order.total_thb, 130000);
});

const finding = (id, d, role = 'technician') => call(role, 'post', `/jobs/${id}/notes`, { kind: 'finding', text: 'Leak', allow_same: true, ...d });
const lastF = (r) => r.body.notes.filter((x) => x.kind === 'finding').at(-1);
test('urgency: four levels, monitor is advice only, critical needs a reason, fields are checked and stored', async () => {
  const j = await started();
  const bill = (await ok('sales', 'get', `/jobs/${j.id}`)).order.total_thb;
  for (const severity of ['normal', 'recommended', 'urgent']) {
    const r = await finding(j.id, { severity, advice: 'monitor', locations: ['front_left', 'underbody', 'front_left'], observed: 'Oil on the arm' });
    assert.equal(r.status, 200); const f = lastF(r);
    assert.deepEqual([f.severity, f.severity_reason, f.advice, f.locations, f.observed], [severity, null, 'monitor', ['front_left', 'underbody'], 'Oil on the arm']);
    assert.deepEqual(r.body.unsafe, []);
  }
  await fail('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'finding', text: 'x', severity: 'critical' }, 400, 'REQUIRED');
  await fail('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'finding', text: 'x', severity: 'critical', severity_reason: '   ' }, 400, 'REQUIRED');
  for (const d of [{ severity: 'watch' }, { severity: 'monitor' }, { severity: 'urgent', advice: 'sell' }, { severity: 'urgent', locations: ['moon'] }, { severity: 'urgent', locations: 'front_left' }]) await fail('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'finding', text: 'x', ...d }, 400);
  const c = await finding(j.id, { severity: 'critical', severity_reason: 'Brakes do not hold' });
  assert.deepEqual(c.body.unsafe.map((x) => x.reason), ['Brakes do not hold']);
  assert.equal((await finding(j.id, { text: undefined, severity: 'normal', observed: 'Only seen' })).body.notes.at(-1).text, 'Only seen');
  const after2 = await ok('sales', 'get', `/jobs/${j.id}`);
  assert.equal(after2.order.total_thb, bill); assert.equal(after2.estimate_lines.length, 2); // ไม่อนุมัติ/ไม่เพิ่มรายการเอง
  const n1 = (await ok('manager', 'get', '/notifications')).rows.find((x) => x.job_id === j.id && x.data.severity === 'critical'); assert.ok(n1);
});

test('urgency history keeps who, when, from and to; leaving critical needs a reason; roles are enforced', async () => {
  const j = await started({ techs: [S.t1] });
  const f = lastF(await finding(j.id, { severity: 'recommended' }));
  const url = `/job-notes/${f.id}/urgency`;
  await fail('sales', 'post', url, { severity: 'normal' }, 403);
  await fail('technician2', 'post', url, { severity: 'normal' }, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', url, { severity: 'critical' }, 400, 'REQUIRED');
  await fail('technician', 'post', url, {}, 400);
  await ok('technician', 'post', url, { severity: 'critical', severity_reason: 'Wheel loose' });
  await ok('technician', 'post', url, { severity: 'critical', severity_reason: 'Wheel loose' }); // กดซ้ำ
  await fail('manager', 'post', url, { severity: 'normal' }, 400, 'REQUIRED');
  const r = await ok('manager', 'post', url, { severity: 'normal', severity_reason: 'Tightened and tested' });
  const n1 = r.notes.find((x) => x.id === f.id);
  assert.deepEqual(n1.urgency_log.map((h) => [h.from_level, h.to_level, h.reason]), [[null, 'recommended', null], ['recommended', 'critical', 'Wheel loose'], ['critical', 'normal', 'Tightened and tested']]);
  assert.equal(new Set(n1.urgency_log.map((h) => h.user.id)).size, 2); assert.ok(n1.urgency_log.every((h) => h.created_at || h.createdAt));
  assert.deepEqual([n1.severity, n1.severity_reason, r.unsafe.length], ['normal', null, 0]);
  await ok('technician', 'post', `/job-notes/${f.id}/void`);
  await fail('technician', 'post', url, { severity: 'urgent' }, 409, 'NOTE_VOIDED');
});

test('unsafe warning stays until the approved repair is done; a declined repair keeps it', async () => {
  for (const approve of [true, false]) {
    const j = await started();
    const f = lastF(await finding(j.id, { severity: 'critical', severity_reason: 'Fuel leak' }));
    let r = await ok('sales', 'post', `/job-notes/${f.id}/estimate`, {});
    const line = r.estimate_lines.at(-1);
    assert.equal(r.unsafe.length, 1);
    r = await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, confirm_zero: true, approved_ids: approve ? [line.id] : [], declined_ids: approve ? [] : [line.id] });
    assert.equal(r.unsafe.length, 1);
    if (approve) { await work(j.id, line.id, 'start'); assert.equal((await work(j.id, line.id, 'done')).unsafe.length, 0); }
  }
});

test('several photos: all kept in order, more than 6 or one fake file saves nothing', async () => {
  const j = await started();
  const files = () => fs.readdirSync(process.env.UPLOAD_DIR).length;
  const send = (n1, extra) => { const r = request(app).post(`/api/jobs/${j.id}/notes`).set('Authorization', `Bearer ${tk.technician}`).field('data', JSON.stringify({ kind: 'finding', text: 'x', severity: 'urgent' })); for (let i = 0; i < n1; i += 1) r.attach('file', PNG, { filename: `${i}.png`, contentType: 'image/png' }); if (extra) r.attach('file', extra, { filename: 'z.png', contentType: 'image/png' }); return r; };
  const start = files(); const notes = await count('job_notes');
  const r = await send(3); assert.equal(r.status, 200, JSON.stringify(r.body));
  const f = lastF(r); assert.equal(f.photos.length, 3); assert.equal(f.photo_path, f.photos[0]); assert.equal(files(), start + 3);
  assert.equal((await send(7)).status, 400); assert.equal((await send(2, Buffer.from('<script>not an image</script>'))).status, 400);
  await new Promise((res) => { setTimeout(res, 200); });
  assert.equal(files(), start + 3); assert.equal(await count('job_notes'), notes + 1);
});

test('several suggested parts: kept in order, same part adds up, wrong ones save nothing, all go to the estimate and no stock moves', async () => {
  const j = await started();
  const mk = (name) => ok('manager', 'post', '/products', { name, price_retail: 10000 });
  const oil = await mk('Oil'); const filter = await mk('Filter');
  const notes = await count('job_notes'); const rows = await count('job_note_parts');
  for (const parts of ['x', [{ product_id: 999999, qty: 1 }], [{ product_id: oil.id, qty: 0 }], [{ product_id: oil.id, qty: 1.5 }], [{ product_id: oil.id, qty: 600 }, { product_id: oil.id, qty: 600 }], [{}], [null], Array.from({ length: 31 }, () => ({ product_id: oil.id, qty: 1 }))]) {
    const r = await finding(j.id, { severity: 'urgent', parts }); assert.equal(r.status, 400, JSON.stringify(parts).slice(0, 80));
  }
  assert.deepEqual([await count('job_notes'), await count('job_note_parts')], [notes, rows]);
  const r = await finding(j.id, { severity: 'urgent', parts: [{ product_id: oil.id, qty: 4 }, { product_id: filter.id }, { product_id: S.part.id, qty: 2 }, { product_id: oil.id, qty: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body)); const f = lastF(r);
  assert.deepEqual(f.parts.map((p) => [p.product.name, p.qty]), [['Oil', 5], ['Filter', 1], ['Pad', 2]]);
  assert.equal(/price|cost/.test(JSON.stringify(f.parts)), false); // ช่างไม่เห็นราคา
  const moves = await count('stock_movements'); const bill = (await ok('sales', 'get', `/jobs/${j.id}`)).order.total_thb;
  const e = await ok('sales', 'post', `/job-notes/${f.id}/estimate`, {});
  assert.deepEqual(e.estimate_lines.slice(-4).map((l) => [l.line_type, l.product_id, l.qty, l.status]), [['labor', null, 1, 'pending'], ['part', oil.id, 5, 'pending'], ['part', filter.id, 1, 'pending'], ['part', S.part.id, 2, 'pending']]);
  assert.deepEqual([e.order.total_thb, await count('stock_movements')], [bill, moves]);
  await fail('sales', 'post', `/job-notes/${f.id}/estimate`, {}, 409, 'ALREADY_IN_ESTIMATE');
  assert.equal(lastF(await finding(j.id, { severity: 'normal' })).parts.length, 0);
});

test('migration 033 copies the single part of old reports and can run twice', async () => {
  const mig = require('../src/migrations/033_note_parts');
  const j = await started(); const f = lastF(await finding(j.id, { severity: 'normal', product_id: S.part.id, product_qty: 3 }));
  await q2('DROP TABLE job_note_parts'); await mig.up(m.sequelize); await mig.up(m.sequelize);
  assert.deepEqual(await q(`SELECT product_id, qty FROM job_note_parts WHERE note_id=${f.id}`), [{ product_id: S.part.id, qty: 3 }]);
});

test('migration 032 turns the old watch level into normal + monitor, writes first history rows and can run twice', async () => {
  const mig = require('../src/migrations/032_finding_urgency');
  const j = await started(); const f = lastF(await finding(j.id, { severity: 'normal' }));
  const before = await count('job_notes');
  await q2('DROP TABLE job_note_urgency'); await q2("DELETE FROM repair_problems WHERE kind='unsafe'"); await q2("ALTER TABLE repair_problems MODIFY kind ENUM('problem','test_fail') NOT NULL");
  await q2("UPDATE job_notes SET severity = NULL WHERE severity IN ('normal','recommended','urgent')"); await q2("ALTER TABLE job_notes MODIFY severity ENUM('watch','critical') NULL");
  for (const c of ['severity_reason', 'advice', 'locations', 'observed', 'photos']) await q2(`ALTER TABLE job_notes DROP COLUMN ${c}`);
  await q2(`UPDATE job_notes SET severity='watch' WHERE id=${f.id}`);
  await mig.up(m.sequelize); await mig.up(m.sequelize);
  const [row] = await q(`SELECT severity, advice FROM job_notes WHERE id=${f.id}`);
  assert.deepEqual(row, { severity: 'normal', advice: 'monitor' });
  assert.equal(await count('job_notes'), before); assert.equal(await count('job_note_urgency', `note_id=${f.id}`), 1);
  assert.equal(await count('repair_problems', "kind='unsafe'"), 6);
});

test('during photos, and the problem list is managed in master data', async () => {
  const j = await started();
  const up = await request(app).post(`/api/jobs/${j.id}/photos`).set('Authorization', `Bearer ${tk.technician}`).field('kind', 'during').attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });
  assert.equal(up.status, 200);
  await fail('manager', 'post', '/repair-problems', { kind: 'problem', name: 'No system' }, 400, 'REQUIRED');
  const sys = (await ok('manager', 'get', '/repair-systems')).rows[0];
  const p = await ok('manager', 'post', '/repair-problems', { kind: 'problem', name: 'New one', repair_system_id: sys.id });
  await ok('manager', 'put', `/repair-problems/${p.id}`, { is_active: false });
  await fail('technician', 'post', `/jobs/${j.id}/notes`, { kind: 'finding', repair_system_id: sys.id, problem_ids: [p.id] }, 400);
});

test('migration 031 on a database without it adds everything, keeps rows and can run twice', async () => {
  const before = await count('job_notes');
  await q2('ALTER TABLE job_estimate_lines DROP COLUMN work_done_at, DROP COLUMN work_done_by');
  await q2("DELETE r FROM job_check_results r JOIN job_checks c ON c.id = r.check_id WHERE c.kind = 'test'");
  await q2("DELETE FROM job_checks WHERE kind = 'test'"); await q2("ALTER TABLE job_checks MODIFY kind ENUM('inspection','qc','diagnosis') NOT NULL");
  await q2('DROP TABLE repair_problems'); await q2('ALTER TABLE job_notes DROP INDEX client_ref, DROP COLUMN client_ref');
  const mig = require('../src/migrations/031_technician_work');
  await mig.up(m.sequelize); const seeded = await count('repair_problems'); await mig.up(m.sequelize);
  assert.equal(await count('repair_problems'), seeded); assert.ok(seeded > 30); assert.equal(await count('job_notes'), before);
  const cols = (await q('SHOW COLUMNS FROM job_estimate_lines')).map((c) => c.Field);
  assert.ok(cols.includes('work_done_at')); assert.match((await q("SHOW COLUMNS FROM job_checks LIKE 'kind'"))[0].Type, /test/);
});

test('C91 ปัญหาเดียวกันแจ้งซ้ำ: เตือนก่อน ไม่บันทึก ไม่แจ้งฝ่ายขายซ้ำ · คนละตำแหน่ง/ยืนยันแล้ว/ลบแล้ว/ซ่อมเสร็จแล้ว = แจ้งได้', async () => {
  const j = await started();
  const all = (await ok('technician', 'get', '/repair-problems?limit=500')).rows.filter((x) => x.kind === 'problem');
  const [a, b, c] = all.filter((x) => x.system?.name_en === 'Brakes');
  const other = all.find((x) => x.system?.name_en === 'Engine');
  const body = (ids, d = {}) => ({ kind: 'finding', repair_system_id: a.repair_system_id, problem_ids: ids, severity: 'normal', ...d });
  const url = `/jobs/${j.id}/notes`;
  const dup = async (d) => (await fail('technician', 'post', url, d, 409, 'SAME_FINDING')).error.details;
  const first = lastF(await call('technician', 'post', url, body([a.id, b.id], { locations: ['front_left'] })));
  const bell = await count('notifications'); const files = () => fs.readdirSync(process.env.UPLOAD_DIR).length; const had = files();
  const d = await dup(body([b.id]));
  assert.deepEqual([d.note_id, d.text, !!d.by, !!d.at], [first.id, first.text, true, true]);
  await dup(body([c.id, a.id], { locations: ['front_left', 'rear_left'] }));
  const up = await request(app).post(`/api${url}`).set('Authorization', `Bearer ${tk.technician}`).field('data', JSON.stringify(body([a.id]))).attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });
  assert.deepEqual([up.status, up.body.error.code, files()], [409, 'SAME_FINDING', had]); // รูปไม่ค้างในเครื่อง
  assert.equal(await count('notifications'), bell);
  await ok('technician', 'post', url, body([c.id])); // ปัญหาอื่นของระบบเดียวกัน
  await ok('technician', 'post', url, body([a.id], { locations: ['rear_right'] })); // คนละล้อ
  await ok('technician', 'post', url, body([other.id], { repair_system_id: other.repair_system_id }));
  await ok('technician', 'post', url, body([b.id], { allow_same: true }));
  // พิมพ์เอง: ข้อความตรงกันเท่านั้น
  const text = (x) => ({ kind: 'finding', text: x, severity: 'normal' });
  await ok('technician', 'post', url, text('Oil  leak'));
  await dup(text(' oil leak '));
  await ok('technician', 'post', url, text('Oil leak at gearbox'));
  // ลบแล้วแจ้งใหม่ได้ · เข้าใบเสนอราคาแล้วลบไม่ได้
  const k = await started();
  const url2 = `/jobs/${k.id}/notes`;
  const n1 = lastF(await call('technician', 'post', url2, body([a.id])));
  await ok('technician', 'post', `/job-notes/${n1.id}/void`, {});
  const n2 = lastF(await call('technician', 'post', url2, body([a.id])));
  const est = await ok('sales', 'post', `/job-notes/${n2.id}/estimate`, {});
  await fail('technician', 'post', `/job-notes/${n2.id}/void`, {}, 409, 'ALREADY_IN_ESTIMATE');
  await fail('technician', 'post', url2, body([a.id]), 409, 'SAME_FINDING');
  // ฝ่ายขายเอาออกจากใบเสนอราคาแล้ว = ลบเรื่องได้
  const n3 = lastF(await call('technician', 'post', url2, body([b.id])));
  const est3 = await ok('sales', 'post', `/job-notes/${n3.id}/estimate`, {});
  await ok('sales', 'delete', `/jobs/${k.id}/estimate-lines/${est3.estimate_lines.at(-1).id}`);
  await ok('technician', 'post', `/job-notes/${n3.id}/void`, {});
  // ซ่อมเสร็จแล้วอาการกลับมา = แจ้งใหม่ได้
  const line = est.estimate_lines.at(-1);
  await m.JobEstimateLine.update({ work_done_at: new Date() }, { where: { id: line.id } });
  await ok('technician', 'post', url2, body([a.id]));
});

test('estimate line removed: the report is "not added" again everywhere, back in the quote queue, can be added again without double parts or deleted', async () => {
  const car = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', plate: 'TW EST' });
  const j = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: 'AC', technician_ids: [S.t1] });
  const n = lastF(await finding(j.id, { severity: 'normal', parts: [{ product_id: S.part.id, qty: 2 }] }));
  const get = async () => { const r = await ok('sales', 'get', `/jobs/${j.id}`); return { link: r.notes.find((x) => x.id === n.id).estimate_line_id, lines: r.estimate_lines, need: r.attention }; };
  assert.ok((await get()).need.includes('pending_quote'));
  const add = () => ok('sales', 'post', `/job-notes/${n.id}/estimate`, {});
  const del = (l) => ok('sales', 'delete', `/jobs/${j.id}/estimate-lines/${l.id}`);
  await add();
  let s = await get();
  const labor = s.lines.find((l) => l.line_type === 'labor');
  assert.equal(s.link, labor.id); assert.equal(s.lines.length, 2);
  await fail('sales', 'post', `/job-notes/${n.id}/estimate`, {}, 409, 'ALREADY_IN_ESTIMATE');
  await del(labor);
  s = await get(); assert.deepEqual([s.link, s.lines.length], [null, 1]);
  await add(); // อะไหล่ที่ยังอยู่ไม่เพิ่มซ้ำ
  s = await get(); assert.ok(s.link); assert.deepEqual(s.lines.map((l) => l.line_type).sort(), ['labor', 'part']);
  for (const l of s.lines) await del(l);
  s = await get(); assert.deepEqual([s.link, s.lines.length], [null, 0]);
  assert.ok(s.need.includes('pending_quote')); // เดิมหลุดจากคิวรอเสนอราคา
  await add(); s = await get(); assert.equal(s.lines.length, 2); // ลบครบแล้วเพิ่มใหม่ = มาครบ
  for (const l of s.lines) await del(l);
  await ok('technician', 'post', `/job-notes/${n.id}/void`, {});
  assert.ok(!(await get()).need.includes('pending_quote'));
});
