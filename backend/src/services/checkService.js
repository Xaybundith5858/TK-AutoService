// งานซ่อม Phase R-5: ใบตรวจรถ (ฟรี) + QC ก่อนปิดบิล — docs/REPAIR_R5_DESIGN.md · กฎ Q1–Q8, RQ-16…RQ-23
// Q1 ไม่สร้างเงิน/บิล/stock movement ใด ๆ · ผลเก็บสแนปช็อตชื่อ/หมวด/หน่วย ณ วันตรวจ
const Decimal = require('decimal.js');
const {
  Op, tx, JobOrder, JobTechnician, JobEstimateLine, JobPartIssue, CheckItem, JobCheck, JobCheckResult, User,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');

const KINDS = ['inspection', 'qc'];
const STATUS = { inspection: ['good', 'watch', 'critical', 'not_checked'], qc: ['pass', 'fail', 'na'] };
const QC_MODES = ['all', 'systems', 'off'];

async function lockRepair(id, t) {
  const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
  if (['delivered', 'cancelled'].includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
  return job;
}

const assigned = async (job, user, t) => (await JobTechnician.count({ where: { job_id: job.id, user_id: user.id }, transaction: t })) > 0;

/** ใบตรวจรถ: ผู้จัดการใบงาน (jobs.manage) หรือช่างที่ได้รับงาน */
async function assertCanInspect(job, user, t) {
  if (can(user.role, 'jobs.manage')) return;
  if (!(await assigned(job, user, t))) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
}

/** RQ-19: QC = ผู้จัดการ/เจ้าของ (jobs.approve) หรือช่างที่ไม่ได้อยู่ในงานนั้น (qc_self_check เปิด = ช่างในงานตรวจเองได้) */
async function assertCanQc(job, user, t) {
  if (can(user.role, 'jobs.approve')) return;
  if (!can(user.role, 'jobs.work') && !can(user.role, 'jobs.manage')) throw forbidden('FORBIDDEN', 'No permission to do QC');
  const s = await common.getSettings(t);
  if (!s.qc_self_check && (await assigned(job, user, t))) throw forbidden('QC_SELF_CHECK', 'A technician on this job cannot QC their own work');
}

/** รายการ QC ของงาน: ทั่วไป (ไม่ผูกระบบ) + ระบบงานซ่อมของงานนี้ */
async function qcItems(job, t) {
  const sys = Array.isArray(job.system_ids) ? job.system_ids : [];
  return CheckItem.findAll({
    where: { kind: 'qc', is_active: true, [Op.or]: [{ repair_system_id: null }, ...(sys.length ? [{ repair_system_id: { [Op.in]: sys } }] : [])] },
    order: [['repair_system_id', 'ASC'], ['sort', 'ASC'], ['id', 'ASC']], transaction: t,
  });
}

/** RQ-18: ต้อง QC ไหม — all = ทุกงานซ่อม · systems = เมื่อมีรายการ QC ของระบบงานในงานนี้ · off = ไม่บังคับ */
async function qcRequired(job, t) {
  const { qc_mode: mode } = await common.getSettings(t);
  if (mode === 'off') return false;
  if (mode === 'all') return true;
  const sys = Array.isArray(job.system_ids) ? job.system_ids : [];
  if (!sys.length) return false;
  return (await CheckItem.count({ where: { kind: 'qc', is_active: true, repair_system_id: { [Op.in]: sys } }, transaction: t })) > 0;
}

/**
 * Q5: เลขเบิก/คืนอะไหล่ล่าสุด + เลขบรรทัดใบประเมินล่าสุดของงาน (ใช้เลขแทนเวลา เพราะ DATETIME ละเอียดแค่วินาที)
 * QC ผ่านแล้วถ้าเลขนี้เปลี่ยน (เบิก/คืนเพิ่ม หรือเพิ่ม/ลบบรรทัด) = ต้อง QC ใหม่
 */
async function workKey(job, t) {
  const a = await JobPartIssue.max('id', { where: { job_id: job.id }, transaction: t });
  const b = await JobEstimateLine.max('id', { where: { job_id: job.id }, transaction: t });
  const n = await JobEstimateLine.count({ where: { job_id: job.id }, transaction: t });
  return `${a || 0}:${b || 0}:${n}`;
}

/** สถานะ QC ของงาน: { required, state: none|draft|fail|pass|stale, round, check_id } */
async function qcState(job, t) {
  const required = await qcRequired(job, t);
  const last = await JobCheck.findOne({ where: { job_id: job.id, kind: 'qc' }, order: [['round', 'DESC'], ['id', 'DESC']], transaction: t });
  if (!last) return { required, state: 'none', round: 0, check_id: null };
  let state = last.status === 'draft' ? 'draft' : last.result;
  if (state === 'pass' && last.work_key !== await workKey(job, t)) state = 'stale';
  return { required, state, round: last.round, check_id: last.id, done_at: last.done_at };
}

/** ใช้ตอนปิดบิล (repairCloseService.close) */
async function assertQcPassed(job, t) {
  const q = await qcState(job, t);
  if (!q.required || q.state === 'pass') return;
  const msg = { none: 'QC has not been done', draft: 'QC is not finished', fail: 'QC failed — fix and run QC again', stale: 'Work changed after QC passed — run QC again' }[q.state];
  throw conflict('QC_REQUIRED', msg, { qc_state: q.state, round: q.round });
}

const snap = (it) => ({
  item_id: it.id, group_name: it.group_name, name: it.name, name_th: it.name_th, name_en: it.name_en, unit: it.unit, sort: it.sort,
});

/** เริ่มใบตรวจ · มีร่างของชนิดนี้อยู่แล้ว = คืนใบเดิม (กดซ้ำไม่สร้างซ้ำ) */
function start(jobId, data, user) {
  const kind = common.oneOf(data.kind, KINDS, 'kind');
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    if (kind === 'inspection') await assertCanInspect(job, user, t); else await assertCanQc(job, user, t);
    const draft = await JobCheck.findOne({ where: { job_id: job.id, kind, status: 'draft' }, transaction: t });
    if (draft) return draft.id;
    let round = 1;
    let carry = new Map();
    if (kind === 'qc') {
      if (!job.started_at) throw conflict('NOT_STARTED', 'Start the repair first');
      if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is already closed');
      const q = await qcState(job, t);
      if (q.state === 'pass') throw conflict('QC_PASSED', 'QC already passed');
      round = q.round + 1;
      // RQ-20: รอบก่อนไม่ผ่าน → คัดลอกข้อที่ผ่าน/ไม่เกี่ยว ตรวจซ้ำเฉพาะข้อที่ไม่ผ่าน (ผ่านแล้วแต่งานเปลี่ยน = ตรวจใหม่ทั้งใบ)
      if (q.state === 'fail') {
        const prev = await JobCheckResult.findAll({ where: { check_id: q.check_id }, transaction: t });
        carry = new Map(prev.filter((r) => r.item_id && ['pass', 'na'].includes(r.status)).map((r) => [r.item_id, r]));
      }
    } else {
      round = (await JobCheck.count({ where: { job_id: job.id, kind }, transaction: t })) + 1;
    }
    const items = kind === 'qc' ? await qcItems(job, t)
      : await CheckItem.findAll({ where: { kind, is_active: true }, order: [['sort', 'ASC'], ['id', 'ASC']], transaction: t });
    if (!items.length) throw conflict('NO_CHECK_ITEMS', 'No active check items — add them in master data first', { kind });
    const check = await JobCheck.create({ job_id: job.id, kind, round, status: 'draft', inspector_id: user.id }, { transaction: t });
    // ลำดับในใบ = ลำดับที่ดึงมา (QC: ทั่วไปก่อน แล้วตามระบบ) ไม่ใช้ sort ของแต่ละกลุ่มตรง ๆ เพื่อไม่ให้กลุ่มปนกัน
    await JobCheckResult.bulkCreate(items.map((it, i) => {
      const c = carry.get(it.id);
      // Q2: ใบตรวจรถตั้งต้น = ไม่ได้ตรวจ (ไม่เป็น "ดี" เอง) · QC ตั้งต้น = ยังไม่ตอบ
      return { check_id: check.id, ...snap(it), sort: (i + 1) * 10, status: c ? c.status : (kind === 'inspection' ? 'not_checked' : null), value: c ? c.value : null, note: c ? c.note : null, copied: !!c };
    }), { transaction: t });
    await common.audit(user, 'check_start', 'job_order', job.id, { check: check.id, kind, round, items: items.length }, t);
    return check.id;
  });
}

async function lockDraft(checkId, user, t) {
  const check = await JobCheck.findByPk(checkId, { transaction: t, lock: t.LOCK.UPDATE });
  if (!check) throw notFound('Check');
  const job = await lockRepair(check.job_id, t);
  if (check.status !== 'draft') throw conflict('CHECK_DONE', 'This check is finished and cannot be changed');
  if (check.kind === 'inspection') await assertCanInspect(job, user, t); else await assertCanQc(job, user, t);
  return { check, job };
}

function valueOf(v, name) {
  if (v == null || v === '') return null;
  const d = new Decimal(String(v).replace(/,/g, ''));
  if (!d.isFinite() || d.isNeg() || d.gt(9999999999) || d.decimalPlaces() > 2) throw bad('INVALID_NUMBER', `${name} must be 0 or more with up to 2 decimals`, { field: name });
  return d.toNumber();
}

async function applyResults(check, data, t) {
  if (data.results != null && !Array.isArray(data.results)) throw bad('INVALID_VALUE', 'results must be an array', { field: 'results' });
  const rows = new Map((await JobCheckResult.findAll({ where: { check_id: check.id }, transaction: t })).map((r) => [r.id, r]));
  for (const [i, x] of (data.results || []).entries()) {
    const r = rows.get(Number(x?.id));
    if (!r) throw bad('INVALID_LINE', `results[${i}].id is not in this check`, { field: `results[${i}].id` });
    const patch = {};
    if (x.status !== undefined) {
      if (x.status === null && check.kind === 'qc') patch.status = null;
      else patch.status = common.oneOf(x.status, STATUS[check.kind], `results[${i}].status`);
    }
    if (x.value !== undefined) patch.value = r.unit ? valueOf(x.value, `results[${i}].value`) : null;
    if (x.note !== undefined) patch.note = x.note ? String(x.note).trim().slice(0, 255) || null : null;
    if (Object.keys(patch).length) await r.update(patch, { transaction: t });
  }
  const patch = {};
  if (data.note !== undefined) patch.note = data.note ? String(data.note).trim().slice(0, 500) || null : null;
  if (data.odometer !== undefined) {
    if (data.odometer === null || data.odometer === '') patch.odometer = null;
    else patch.odometer = money.int(data.odometer, 'odometer', 0, 9999999);
  }
  if (Object.keys(patch).length) await check.update(patch, { transaction: t });
  return [...rows.values()];
}

/** บันทึกร่าง (กดได้หลายครั้ง) */
function save(checkId, data, user) {
  return tx(null, async (t) => {
    const { check } = await lockDraft(checkId, user, t);
    await applyResults(check, data, t);
    return check.job_id;
  });
}

/** ปิดใบ (Q3: ปิดแล้วแก้ไม่ได้) · QC ต้องตอบครบ (Q2) ผล = fail ถ้ามีข้อไม่ผ่าน (Q4) */
function finish(checkId, data, user) {
  return tx(null, async (t) => {
    const { check, job } = await lockDraft(checkId, user, t);
    const rows = await applyResults(check, data, t);
    const fresh = await JobCheckResult.findAll({ where: { check_id: check.id }, transaction: t });
    const patch = { status: 'done', done_at: new Date(), inspector_id: user.id };
    const summary = {};
    for (const r of fresh) summary[r.status || 'unanswered'] = (summary[r.status || 'unanswered'] || 0) + 1;
    if (check.kind === 'qc') {
      patch.work_key = await workKey(job, t);
      const open = fresh.filter((r) => !r.status);
      if (open.length) throw conflict('QC_INCOMPLETE', 'Answer every QC item first', { unanswered: open.length, names: open.slice(0, 5).map((r) => r.name) });
      patch.result = fresh.some((r) => r.status === 'fail') ? 'fail' : 'pass';
    }
    await check.update(patch, { transaction: t });
    await common.audit(user, 'check_done', 'job_order', job.id, { check: check.id, kind: check.kind, round: check.round, result: patch.result || null, summary, items: rows.length }, t);
    return check.job_id;
  });
}

/** รูปต่อข้อ (RQ-22 ไม่บังคับ) · คืน path เดิมเพื่อลบไฟล์ */
function setPhoto(resultId, path, user) {
  return tx(null, async (t) => {
    const r = await JobCheckResult.findByPk(resultId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!r) throw notFound('Check item');
    const { check } = await lockDraft(r.check_id, user, t);
    const old = r.photo_path;
    await r.update({ photo_path: path }, { transaction: t });
    return { job_id: check.job_id, old };
  });
}

/**
 * Q7: ข้อ "ควรดู/เร่งด่วน" ในใบตรวจรถที่ปิดแล้ว → บรรทัดค่าแรงเหมาราคา 0 สถานะรอลูกค้าตอบ (ผู้จัดการใส่ราคาเองในใบประเมิน)
 * ไม่สร้างเงินจนกว่าลูกค้าอนุมัติตามขั้นตอน R-2 เดิม
 */
async function addToEstimate(resultId, user) {
  const r = await JobCheckResult.findByPk(resultId, { include: [{ model: JobCheck, as: 'check' }] });
  if (!r) throw notFound('Check item');
  if (r.check.kind !== 'inspection' || r.check.status !== 'done') throw conflict('CHECK_NOT_DONE', 'Finish the inspection first');
  if (!['watch', 'critical'].includes(r.status)) throw conflict('NOT_A_FINDING', 'Only items marked watch or critical can be added');
  const estimate = require('./repairEstimateService'); // ไม่ require ตอนโหลด (กันวงวน)
  const description = `${r.name} (ຈາກໃບກວດ)`.slice(0, 255);
  return estimate.addLine(r.check.job_id, { line_type: 'labor', pricing: 'flat', description, qty: 1, unit_price_thb: 0 }, user, { check_result_id: r.id });
}

/** ใบตรวจ + ผล ของงาน (หน้างาน) */
async function forJob(job) {
  const checks = await JobCheck.findAll({
    where: { job_id: job.id }, order: [['kind', 'ASC'], ['round', 'ASC'], ['id', 'ASC']],
    include: [{ model: JobCheckResult, as: 'results', separate: true, order: [['sort', 'ASC'], ['id', 'ASC']] }, { model: User, as: 'inspector', attributes: ['id', 'full_name'] }],
  });
  const lines = await JobEstimateLine.findAll({ where: { job_id: job.id, check_result_id: { [Op.ne]: null } }, attributes: ['id', 'check_result_id', 'status'], raw: true });
  const linked = Object.fromEntries(lines.map((l) => [l.check_result_id, l]));
  for (const c of checks) for (const r of c.results) r.setDataValue('estimate_line', linked[r.id] || null);
  return { checks, qc: await qcState(job) };
}

/** ป้าย QC บนกระดาน (RQ-21): งานที่เริ่มซ่อมแล้วยังไม่ปิดบิล */
async function boardStates(rows) {
  const jobs = rows.filter((r) => r.job_type === 'repair' && r.started_at && !r.closed_at && !['delivered', 'cancelled'].includes(r.repair_status));
  const out = new Map();
  for (const j of jobs) {
    const q = await qcState(j);
    if (q.required || q.state !== 'none') out.set(j.id, q.state === 'none' ? 'pending' : q.state);
  }
  return out;
}

module.exports = { start, save, finish, setPhoto, addToEstimate, forJob, qcState, assertQcPassed, boardStates, QC_MODES, KINDS };
