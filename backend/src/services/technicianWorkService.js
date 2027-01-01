// หน้างานของช่าง (T-1…T-3, กฎ C81–C84): จับเวลาต่อรายการซ่อม + ทดสอบหลังซ่อมก่อนส่ง QC — docs/auto-repair/TECHNICIAN_WORK_DESIGN.md
// ไม่แตะเงิน/stock: เวลาที่จับได้กลายเป็นบันทึกชั่วโมง (C76) ซึ่งคิดเงินไม่เกินที่ลูกค้าอนุมัติเหมือนเดิม
const Decimal = require('decimal.js');
const {
  Op, tx, JobEstimateLine, JobCheck, JobCheckResult, JobNote, JobWorkLog, User,
} = require('../models');
const { bad, conflict, forbidden } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const { notifyJob } = require('./notificationService');

// จับเวลาเกินนี้ = ลืมกดพัก (เช่น ข้ามคืน) → ไม่ลงชั่วโมงให้ ช่างใส่เอง
const MAX_AUTO_HOURS = 12;
const flow = () => require('./repairFlowService');
const checks = () => require('./checkService');

/** งานซ่อมที่ช่างต้องทำ = ค่าแรงที่อนุมัติ (ไม่รวมค่ากวดวิเคราะ) */
const tasksOf = (jobId, t) => JobEstimateLine.findAll({ where: { job_id: jobId, line_type: 'labor', status: 'approved', is_diagnosis: false }, order: [['id', 'ASC']], transaction: t });
/** รายการที่ต้องทดสอบ: ค่าแรง · งานที่มีแต่อะไหล่ = ทดสอบอะไหล่ */
async function testLines(jobId, t) {
  const tasks = await tasksOf(jobId, t);
  if (tasks.length) return tasks;
  return JobEstimateLine.findAll({ where: { job_id: jobId, status: 'approved', is_diagnosis: false }, order: [['id', 'ASC']], transaction: t });
}

/** หยุดเวลา 1 รายการ → ลงชั่วโมงให้ (1 ชม. 24 นาที = 1.40) · สั้นกว่า 18 วินาที = 0 ไม่ลง · เกิน 12 ชม. = ให้ช่างใส่เอง */
async function stopLog(log, t, now = new Date()) {
  const secs = Math.max(0, Math.floor((now.getTime() - new Date(log.started_at).getTime()) / 1000));
  const hours = new Decimal(secs).div(3600).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const patch = { ended_at: now };
  if (hours.gt(MAX_AUTO_HOURS)) patch.needs_hours = true;
  else if (hours.gt(0)) {
    const note = await JobNote.create({ job_id: log.job_id, kind: 'hours', estimate_line_id: log.estimate_line_id, hours: hours.toFixed(2), user_id: log.user_id }, { transaction: t });
    patch.note_id = note.id;
  }
  await log.update(patch, { transaction: t });
  return hours.toNumber();
}
async function stopWhere(where, t) {
  const logs = await JobWorkLog.findAll({ where: { ...where, ended_at: null }, transaction: t, lock: t.LOCK.UPDATE });
  for (const l of logs) await stopLog(l, t);
  return logs.length;
}
/** งานออกจากขั้น "กำลังซ่อม" / ปิดบิล / ยกเลิก / เริ่ม QC → หยุดเวลาทุกคนในงาน */
const stopJob = (jobId, t) => stopWhere({ job_id: jobId }, t);
/** ช่างที่ถูกเอาออกจากทีม → หยุดเวลาของคนนั้น */
const stopRemoved = (jobId, teamIds, t) => stopWhere({ job_id: jobId, ...(teamIds.length ? { user_id: { [Op.notIn]: teamIds } } : {}) }, t);

/** งานที่ตรวจ QC แล้ว/กำลังตรวจ แก้ต่อไม่ได้ (ไม่งั้น QC ที่ผ่านไม่ตรงกับงานจริง) */
async function assertNotInQc(job, t) {
  const q = await checks().qcState(job, t);
  if (q.state === 'pass') throw conflict('QC_PASSED', 'QC already passed');
  if (q.state === 'draft') throw conflict('QC_IN_PROGRESS', 'QC is being done on this job');
  return q;
}

/**
 * เริ่ม / พัก / แล้ว ต่อรายการ · กดซ้ำไม่เปลี่ยน
 * ช่างหนึ่งคนจับเวลาได้ทีละรายการ: เริ่มรายการใหม่ = พักรายการเดิมให้ (ข้ามงานด้วย)
 */
function work(jobId, data, user) {
  const action = common.oneOf(data.action, ['start', 'pause', 'done'], 'action');
  return tx(null, async (t) => {
    const job = await flow().lockOpen(jobId, t);
    await flow().assertHandsOn(job, user, t);
    const line = (await tasksOf(job.id, t)).find((l) => l.id === money.int(data.estimate_line_id, 'estimate_line_id', 1));
    if (!line) throw bad('INVALID_LINE', 'Choose approved labour of this job', { field: 'estimate_line_id' });
    if (action === 'pause') {
      if (await stopWhere({ job_id: job.id, estimate_line_id: line.id, user_id: user.id }, t)) await common.audit(user, 'work_pause', 'job_order', job.id, { line: line.id, description: line.description }, t);
      return job.id;
    }
    if (!job.started_at || job.repair_status !== 'repairing') throw conflict('NOT_REPAIRING', 'The job is not in the repairing step');
    if (action === 'done') {
      if (line.work_done_at) return job.id;
      await stopWhere({ job_id: job.id, estimate_line_id: line.id }, t);
      await line.update({ work_done_at: new Date(), work_done_by: user.id }, { transaction: t });
      await common.audit(user, 'work_done', 'job_order', job.id, { line: line.id, description: line.description }, t);
      return job.id;
    }
    // ผู้จัดการที่ไม่ได้อยู่ในทีม กด "แล้ว" แทนได้ แต่ไม่จับเวลาเป็นชื่อตัวเอง
    if (!(await flow().techIds(job, t)).includes(user.id)) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
    await assertNotInQc(job, t);
    await User.findByPk(user.id, { transaction: t, lock: t.LOCK.UPDATE }); // กันกดเริ่มพร้อมกัน 2 เครื่อง
    const running = await JobWorkLog.findOne({ where: { user_id: user.id, job_id: job.id, estimate_line_id: line.id, ended_at: null }, transaction: t });
    if (running) return job.id;
    await stopWhere({ user_id: user.id }, t);
    await JobWorkLog.create({ job_id: job.id, estimate_line_id: line.id, user_id: user.id, started_at: new Date() }, { transaction: t });
    if (line.work_done_at) await line.update({ work_done_at: null, work_done_by: null }, { transaction: t });
    if (job.qc_requested_at) await job.update({ qc_requested_at: null, qc_requested_by: null }, { transaction: t }); // กลับมาทำต่อ = ยังไม่พร้อม QC
    await common.audit(user, 'work_start', 'job_order', job.id, { line: line.id, description: line.description }, t);
    return job.id;
  });
}

/** ผลทดสอบล่าสุด: none | pass | fail | stale (งาน/อะไหล่เปลี่ยน, กลับมาทำต่อ หรือ QC ไม่ผ่านหลังทดสอบ = ทดสอบใหม่) */
async function testState(job, t) {
  const lines = await testLines(job.id, t);
  const last = await JobCheck.findOne({ where: { job_id: job.id, kind: 'test' }, order: [['id', 'DESC']], transaction: t });
  const required = lines.length > 0 && (await common.getSettings(t)).tech_test_required;
  if (!last) return { required, state: 'none', round: 0 };
  let state = last.result;
  if (state === 'pass') {
    const qcAfter = await JobCheck.count({ where: { job_id: job.id, kind: 'qc', status: 'done', result: 'fail', id: { [Op.gt]: last.id } }, transaction: t });
    const open = lines.some((l) => l.line_type === 'labor' && !l.work_done_at);
    if (qcAfter || open || last.work_key !== await checks().workKey(job, t)) state = 'stale';
  }
  return { required, state, round: last.round, done_at: last.done_at };
}

/** ใช้ก่อนแจ้งส่ง QC (ช่าง) · ผู้จัดการข้ามได้ (เปิด QC เองได้อยู่แล้ว RQ-30) */
async function assertTested(job, t) {
  const s = await testState(job, t);
  if (s.required && s.state !== 'pass') throw conflict('TEST_REQUIRED', 'Test the repair and record the result first', { state: s.state });
}

/**
 * บันทึกผลทดสอบครั้งเดียวจบ: ผ่าน/ไม่ผ่าน ทุกรายการ
 * ไม่ผ่าน → รายการนั้นกลับไป "ยังไม่เสร็จ" · ผ่านหมด → ส่ง QC ให้เลย (หรือแจ้งฝ่ายขายเมื่อร้านไม่ใช้ QC)
 * round = เลขครั้งที่หน้าจอเห็น + 1 (กันส่งซ้ำเมื่อเน็ตหลุดหรือกด 2 เครื่อง)
 */
function test(jobId, data, user) {
  return tx(null, async (t) => {
    const job = await flow().lockOpen(jobId, t);
    await flow().assertHandsOn(job, user, t);
    if (!job.started_at || job.repair_status !== 'repairing') throw conflict('NOT_REPAIRING', 'The job is not in the repairing step');
    const q = await assertNotInQc(job, t);
    const lines = await testLines(job.id, t);
    if (!lines.length) throw conflict('NOTHING_TO_TEST', 'No approved work to test');
    const open = lines.filter((l) => l.line_type === 'labor' && !l.work_done_at);
    if (open.length) throw conflict('WORK_NOT_DONE', 'Finish every task first', { names: open.slice(0, 5).map((l) => l.description) });
    const round = (await JobCheck.count({ where: { job_id: job.id, kind: 'test' }, transaction: t })) + 1;
    if (money.int(data.round, 'round', 1) !== round) throw conflict('TEST_ALREADY_SAVED', 'This test was already saved; reload the job');
    const input = new Map((Array.isArray(data.results) ? data.results : []).map((x) => [Number(x?.estimate_line_id), x]));
    if (input.size !== lines.length || lines.some((l) => !input.has(l.id))) throw bad('TEST_INCOMPLETE', 'Record a result for every item', { field: 'results' });
    const rows = lines.map((l, i) => {
      const x = input.get(l.id);
      const status = common.oneOf(x.status, ['pass', 'fail'], `results[${i}].status`);
      const note = x.note ? String(x.note).trim().slice(0, 255) || null : null;
      if (status === 'fail' && !note) throw bad('TEST_REASON_REQUIRED', 'Say why it failed', { names: [l.description] });
      return { name: l.description.slice(0, 150), estimate_line_id: l.id, sort: (i + 1) * 10, status, note };
    });
    const fails = rows.filter((r) => r.status === 'fail');
    const result = fails.length ? 'fail' : 'pass';
    const check = await JobCheck.create({
      job_id: job.id, kind: 'test', round, status: 'done', result, inspector_id: user.id, done_at: new Date(), work_key: await checks().workKey(job, t),
      note: data.note ? String(data.note).trim().slice(0, 500) || null : null,
    }, { transaction: t });
    await JobCheckResult.bulkCreate(rows.map((r) => ({ ...r, check_id: check.id })), { transaction: t });
    await common.audit(user, 'check_done', 'job_order', job.id, { check: check.id, kind: 'test', round, result, ...(fails.length ? { note: fails.map((r) => `${r.name}: ${r.note}`).join(', ').slice(0, 300) } : {}) }, t);
    if (result === 'fail') {
      await JobEstimateLine.update({ work_done_at: null, work_done_by: null }, { where: { id: { [Op.in]: fails.map((r) => r.estimate_line_id) } }, transaction: t });
      if (job.qc_requested_at) await job.update({ qc_requested_at: null, qc_requested_by: null }, { transaction: t });
      return job.id;
    }
    if (q.state === 'fail') await checks().markReworked(job, q.check_id, user, t);
    else if (q.required) await flow().requestQcIn(job, user, t);
    else await notifyJob(job, 'test_passed', { roles: ['sales'] }, user, t);
    return job.id;
  });
}

const logsOf = (jobId) => JobWorkLog.findAll({ where: { job_id: jobId }, order: [['id', 'ASC']], include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] });
/** งานที่ช่างคนนี้กำลังจับเวลาอยู่ (หน้าแรก) → { job_id, started_at } */
async function runningOf(userId) {
  const run = await JobWorkLog.findOne({ where: { user_id: userId, ended_at: null }, attributes: ['job_id', 'estimate_line_id', 'started_at'], raw: true });
  if (!run) return null;
  const line = await JobEstimateLine.findByPk(run.estimate_line_id, { attributes: ['description'], raw: true });
  return { ...run, description: line?.description || '' };
}
/** หน้าแรกช่าง: ลูกค้าอนุมัติครบ มัดจำไม่ค้าง ยังไม่เริ่ม → can_start (เริ่มจริง server ตรวจซ้ำ) */
async function markReady(rows) {
  const jobs = rows.filter((r) => r.job_type === 'repair' && !r.started_at && !r.closed_at && !['delivered', 'cancelled'].includes(r.repair_status));
  if (!jobs.length) return;
  const lines = await JobEstimateLine.findAll({ where: { job_id: { [Op.in]: jobs.map((r) => r.id) } }, attributes: ['job_id', 'status', 'is_diagnosis'], raw: true });
  for (const j of jobs) {
    const ls = lines.filter((l) => l.job_id === j.id);
    const need = j.get('attention') || [];
    j.setDataValue('can_start', ls.some((l) => l.status === 'approved' && !l.is_diagnosis) && !ls.some((l) => l.status === 'pending') && !need.includes('pending_deposit'));
  }
}

module.exports = { MAX_AUTO_HOURS, work, test, testState, assertTested, stopLog, stopJob, stopRemoved, logsOf, runningOf, markReady };
