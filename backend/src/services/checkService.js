// งานซ่อม Phase R-5: ใบตรวจรถ (ฟรี) + QC ก่อนปิดบิล — docs/REPAIR_R5_DESIGN.md · กฎ Q1–Q8, RQ-16…RQ-23
// Q1 ไม่สร้างเงิน/บิล/stock movement ใด ๆ · ผลเก็บสแนปช็อตชื่อ/หมวด/หน่วย ณ วันตรวจ
const Decimal = require('decimal.js');
const {
  Op, tx, JobOrder, JobTechnician, JobEstimateLine, JobPartIssue, JobPartRequest, JobNote, JobWorkLog, CheckItem, JobCheck, JobCheckResult, User, AuditLog,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const { notifyJob } = require('./notificationService');

// diagnosis (workflow C): ผลกวดวิเคราะที่ลูกค้าจ่าย — ข้อความอิสระ + คำแนะนำทีละข้อ (ควรดู/เร่งด่วน) ไม่มีรายการตั้งต้น
const KINDS = ['inspection', 'qc', 'diagnosis'];
const STATUS = { inspection: ['good', 'watch', 'critical', 'not_checked'], qc: ['pass', 'fail', 'na'], diagnosis: ['watch', 'critical'] };
const TEXT_MAX = 5000;
const longText = (v) => (v ? String(v).trim().slice(0, TEXT_MAX) || null : null);
// W-2 (WD-3): ข้อที่ไม่ได้ตรวจต้องบอกเหตุผล (เลือกจากรายการ หรือเขียนหมายเหตุเอง)
const NA_REASONS = ['no_tool', 'cannot_access', 'not_requested', 'not_fitted', 'no_time'];
const QC_MODES = ['all', 'systems', 'off'];

async function lockRepair(id, t) {
  const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
  if (['delivered', 'cancelled'].includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
  return job;
}

const assigned = async (job, user, t) => (await JobTechnician.count({ where: { job_id: job.id, user_id: user.id }, transaction: t })) > 0;

/** เคยลงมือในงานนี้ (เบิกอะไหล่ / ย้ายขั้นงาน / แจ้งแก้แล้ว) — ถูกเอาออกจากทีมภายหลังก็ยังตรวจงานตัวเองไม่ได้ */
async function workedOn(job, user, t) {
  if (await JobPartIssue.count({ where: { job_id: job.id, user_id: user.id }, transaction: t })) return true;
  if (await JobPartRequest.count({ where: { job_id: job.id, requested_by: user.id }, transaction: t })) return true;
  if (await JobWorkLog.count({ where: { job_id: job.id, user_id: user.id }, transaction: t })) return true;
  if (await JobNote.count({ where: { job_id: job.id, user_id: user.id, voided_at: null }, transaction: t })) return true;
  return (await AuditLog.count({ where: { entity: 'job_order', entity_id: job.id, user_id: user.id, action: { [Op.in]: ['repair_status', 'qc_rework_done', 'qc_request'] } }, transaction: t })) > 0;
}

/** ใบตรวจรถ: ผู้จัดการใบงาน (jobs.manage) หรือช่างที่ได้รับงาน */
async function assertCanInspect(job, user, t) {
  if (can(user.role, 'jobs.manage')) return;
  if (!(await assigned(job, user, t))) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
}

/** RQ-19: QC = ผู้จัดการ/เจ้าของ (jobs.approve) หรือช่างที่ไม่ได้อยู่ในงานนั้น (qc_self_check เปิด = ช่างในงานตรวจเองได้) */
async function assertCanQc(job, user, t) {
  if (can(user.role, 'jobs.approve')) return;
  if (!can(user.role, 'jobs.work')) throw forbidden('FORBIDDEN', 'Only a manager or a technician can do QC'); // ฝ่ายขายมี jobs.manage แต่ QC ไม่ได้
  const s = await common.getSettings(t);
  if (!s.qc_self_check && ((await assigned(job, user, t)) || (await workedOn(job, user, t)))) throw forbidden('QC_SELF_CHECK', 'A technician on this job cannot QC their own work');
}

/** รายการ QC ของงาน: ทั่วไป (ไม่ผูกระบบ) + ระบบงานซ่อมของงานนี้ */
async function qcItems(job, t) {
  return qcItemsFor(Array.isArray(job.system_ids) ? job.system_ids : [], t);
}
/** ข้อ QC ทั่วไป + ของประเภทงานที่ให้มา (query เดียว ข้อไม่ซ้ำ) · ใช้กับงานติดตั้งด้วย (C110) */
function qcItemsFor(sys, t) {
  return CheckItem.findAll({
    where: { kind: 'qc', is_active: true, [Op.or]: [{ repair_system_id: null }, ...(sys.length ? [{ repair_system_id: { [Op.in]: sys } }] : [])] },
    order: [['repair_system_id', 'ASC'], ['sort', 'ASC'], ['id', 'ASC']], transaction: t,
  });
}

/** RQ-26: รายการที่อนุมัติทั้งหมดเป็นค่าวินิจฉัย (ลูกค้าไม่ซ่อมต่อ) */
async function diagnosisOnly(job, t) {
  const approved = await JobEstimateLine.findAll({ where: { job_id: job.id, status: 'approved' }, attributes: ['is_diagnosis'], transaction: t });
  return approved.length > 0 && approved.every((l) => l.is_diagnosis);
}

/** RQ-18: ต้อง QC ไหม — all = ทุกงานซ่อม · systems = เมื่อมีรายการ QC ของระบบงานในงานนี้ · off = ไม่บังคับ · RQ-26 งานค่าวินิจฉัยอย่างเดียว = ไม่ต้อง */
async function qcRequired(job, t) {
  const { qc_mode: mode } = await common.getSettings(t);
  if (mode === 'off') return false;
  if (await diagnosisOnly(job, t)) return false;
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
  // RQ-30: ช่างแจ้ง "แก้แล้ว" = ป้ายบนกระดานเท่านั้น ผู้ตรวจเปิดรอบใหม่ได้ทุกเมื่อ
  return { required, state, round: last.round, check_id: last.id, done_at: last.done_at, rework_done_at: state === 'fail' ? last.rework_done_at : null };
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
  is_required: it.is_required !== false, // C109 ค่า ณ วันตรวจ
});

/**
 * C109 กฎปิด QC (งานซ่อม + งานติดตั้ง ใช้ร่วมกัน) · rows = แถวผลหลังบันทึก
 * ข้อบังคับต้องตอบ · ไม่ผ่านต้องมีเหตุผล (หมายเหตุ/วิธีแก้) · N/A ของข้อบังคับต้องมีเหตุผล · ข้อไม่บังคับไม่ตอบได้
 * ข้อที่ไม่ผ่าน (บังคับหรือไม่) = ใบไม่ผ่าน
 */
function qcVerdict(rows, codes = {}) {
  const open = rows.filter((r) => !r.status && r.is_required !== false);
  if (open.length) throw conflict('QC_INCOMPLETE', 'Answer every required QC item first', { unanswered: open.length, names: open.slice(0, 5).map((r) => r.name) });
  const noReason = rows.filter((r) => r.status === 'fail' && !r.note && !r.action);
  if (noReason.length) throw bad(codes.fail || 'QC_REASON_REQUIRED', 'Write why each failed item failed', { names: noReason.slice(0, 5).map((r) => r.name), id: noReason[0].id, field: 'note' });
  const naNoReason = rows.filter((r) => r.status === 'na' && r.is_required !== false && !r.note);
  if (naNoReason.length) throw bad('QC_NA_REASON_REQUIRED', 'Say why each required item is not applicable', { names: naNoReason.slice(0, 5).map((r) => r.name), id: naNoReason[0].id, field: 'note' });
  return rows.some((r) => r.status === 'fail') ? 'fail' : 'pass';
}

/** เริ่มใบตรวจ · มีร่างของชนิดนี้อยู่แล้ว = คืนใบเดิม (กดซ้ำไม่สร้างซ้ำ) */
function start(jobId, data, user) {
  const kind = common.oneOf(data.kind, KINDS, 'kind');
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    if (kind === 'qc') await assertCanQc(job, user, t); else await assertCanInspect(job, user, t);
    const draft = await JobCheck.findOne({ where: { job_id: job.id, kind, status: 'draft' }, transaction: t });
    if (draft) return draft.id;
    if (kind === 'diagnosis') {
      // C: เริ่มกวดวิเคราะได้เมื่อลูกค้าอนุมัติค่าวินิจฉัยแล้ว (RQ-24) · ไม่มีรายการตั้งต้น
      if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is already closed');
      const ok = await JobEstimateLine.count({ where: { job_id: job.id, is_diagnosis: true, status: 'approved' }, transaction: t });
      if (!ok) throw conflict('DIAGNOSIS_NOT_APPROVED', 'The customer has not approved the diagnosis fee yet');
      const round = (await JobCheck.count({ where: { job_id: job.id, kind }, transaction: t })) + 1;
      const check = await JobCheck.create({ job_id: job.id, kind, round, status: 'draft', inspector_id: user.id }, { transaction: t });
      await common.audit(user, 'check_start', 'job_order', job.id, { check: check.id, kind, round }, t);
      return check.id;
    }
    let round = 1;
    let carry = new Map();
    if (kind === 'qc') {
      if (!job.started_at) throw conflict('NOT_STARTED', 'Start the repair first');
      if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is already closed');
      const q = await qcState(job, t);
      if (q.state === 'pass') throw conflict('QC_PASSED', 'QC already passed');
      await require('./technicianWorkService').stopJob(job.id, t);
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
  if (check.kind === 'qc') await assertCanQc(job, user, t); else await assertCanInspect(job, user, t);
  return { check, job };
}

function valueOf(v, name) {
  if (v == null || v === '') return null;
  const d = new Decimal(String(v).replace(/,/g, ''));
  if (!d.isFinite() || d.isNeg() || d.gt(9999999999) || d.decimalPlaces() > 2) throw bad('INVALID_NUMBER', `${name} must be 0 or more with up to 2 decimals`, { field: name });
  return d.toNumber();
}

/** F / RQ-29: ข้อ QC ไม่ผ่าน — รายการงาน (บรรทัดที่อนุมัติของงานนี้) / ช่างที่ต้องแก้ (อยู่ในงาน) / วิธีแก้ ไม่บังคับ */
async function reworkFields(job, x, i, t) {
  const patch = {};
  if (x.estimate_line_id !== undefined) {
    if (x.estimate_line_id === null || x.estimate_line_id === '') patch.estimate_line_id = null;
    else {
      const id = money.int(x.estimate_line_id, `results[${i}].estimate_line_id`, 1);
      const ok = await JobEstimateLine.count({ where: { id, job_id: job.id, status: 'approved' }, transaction: t });
      if (!ok) throw bad('INVALID_LINE', `results[${i}].estimate_line_id is not approved work of this job`, { field: `results[${i}].estimate_line_id` });
      patch.estimate_line_id = id;
    }
  }
  if (x.assignee_id !== undefined) {
    if (x.assignee_id === null || x.assignee_id === '') patch.assignee_id = null;
    else {
      const id = money.int(x.assignee_id, `results[${i}].assignee_id`, 1);
      const ok = await JobTechnician.count({ where: { job_id: job.id, user_id: id }, transaction: t });
      if (!ok) throw bad('NOT_ASSIGNED', `results[${i}].assignee_id is not a technician on this job`, { field: `results[${i}].assignee_id` });
      patch.assignee_id = id;
    }
  }
  if (x.action !== undefined) patch.action = x.action ? String(x.action).trim().slice(0, 255) || null : null;
  return patch;
}

async function applyResults(check, data, t, job) {
  if (data.results != null && !Array.isArray(data.results)) throw bad('INVALID_VALUE', 'results must be an array', { field: 'results' });
  if (data.remove != null && !Array.isArray(data.remove)) throw bad('INVALID_VALUE', 'remove must be an array', { field: 'remove' });
  const rows = new Map((await JobCheckResult.findAll({ where: { check_id: check.id }, transaction: t })).map((r) => [r.id, r]));
  // ผลวินิจฉัย: ลบคำแนะนำ (ใบยังเป็นร่าง จึงยังไม่มีบรรทัดใบประเมินจากข้อนี้)
  if (check.kind === 'diagnosis') {
    for (const [i, rid] of (data.remove || []).entries()) {
      const r = rows.get(Number(rid));
      if (!r) throw bad('INVALID_LINE', `remove[${i}] is not in this check`, { field: `remove[${i}]` });
      await r.destroy({ transaction: t });
      rows.delete(r.id);
    }
  }
  let sort = Math.max(0, ...[...rows.values()].map((r) => r.sort || 0));
  for (const [i, x] of (data.results || []).entries()) {
    // ผลวินิจฉัย: แถวไม่มี id = คำแนะนำใหม่ (ชื่อ + ควรดู/เร่งด่วน)
    if (check.kind === 'diagnosis' && (x?.id == null || x.id === '')) {
      const name = String(x?.name ?? '').trim().slice(0, 150);
      if (!name) throw bad('REQUIRED', `results[${i}].name is required`, { field: `results[${i}].name` });
      sort += 10;
      const created = await JobCheckResult.create({
        check_id: check.id, name, sort, status: common.oneOf(x.status || 'watch', STATUS.diagnosis, `results[${i}].status`),
        note: x.note ? String(x.note).trim().slice(0, 255) || null : null,
      }, { transaction: t });
      rows.set(created.id, created);
      continue;
    }
    const r = rows.get(Number(x?.id));
    if (!r) throw bad('INVALID_LINE', `results[${i}].id is not in this check`, { field: `results[${i}].id` });
    const patch = {};
    if (x.status !== undefined) {
      if (x.status === null && check.kind === 'qc') patch.status = null;
      else patch.status = common.oneOf(x.status, STATUS[check.kind], `results[${i}].status`);
    }
    if (check.kind === 'diagnosis' && x.name !== undefined) {
      const name = String(x.name ?? '').trim().slice(0, 150);
      if (!name) throw bad('REQUIRED', `results[${i}].name is required`, { field: `results[${i}].name` });
      patch.name = name;
    }
    if (x.value !== undefined) patch.value = r.unit ? valueOf(x.value, `results[${i}].value`) : null;
    if (x.note !== undefined) patch.note = x.note ? String(x.note).trim().slice(0, 255) || null : null;
    if (check.kind === 'inspection') {
      if (x.na_reason !== undefined) patch.na_reason = x.na_reason ? common.oneOf(x.na_reason, NA_REASONS, `results[${i}].na_reason`) : null;
      if ((patch.status !== undefined ? patch.status : r.status) !== 'not_checked') patch.na_reason = null;
    }
    if (check.kind === 'qc') {
      Object.assign(patch, await reworkFields(job, x, i, t));
      // ข้อที่ไม่ใช่ "ไม่ผ่าน" ไม่มีงานต้องแก้
      if ((patch.status !== undefined ? patch.status : r.status) !== 'fail') Object.assign(patch, { estimate_line_id: null, assignee_id: null, action: null });
    }
    if (Object.keys(patch).length) await r.update(patch, { transaction: t });
  }
  const patch = {};
  if (data.note !== undefined) patch.note = data.note ? String(data.note).trim().slice(0, 500) || null : null;
  if (check.kind === 'diagnosis') for (const k of ['findings', 'procedure', 'recommendation', 'root_cause']) if (data[k] !== undefined) patch[k] = longText(data[k]);
  if (check.kind === 'diagnosis' && data.minutes_spent !== undefined) patch.minutes_spent = data.minutes_spent === null || data.minutes_spent === '' ? null : money.int(data.minutes_spent, 'minutes_spent', 1, 10000);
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
    const { check, job } = await lockDraft(checkId, user, t);
    await applyResults(check, data, t, job);
    return check.job_id;
  });
}

/** W-1: ตรวจเสร็จ → ฝ่ายขายทำใบเสนอราคา · QC ไม่ผ่าน → ช่างที่ถูกระบุ (ไม่ระบุ = ทุกคนในงาน) · QC ผ่าน → ฝ่ายขายปิดบิล */
async function notifyDone(job, check, rows, result, user, t) {
  if (check.kind !== 'qc') {
    const found = rows.filter((r) => ['watch', 'critical'].includes(r.status)).length;
    return notifyJob(job, check.kind === 'diagnosis' ? 'diagnosis_done' : 'inspection_done', { roles: ['sales', 'manager'], data: { found } }, user, t);
  }
  if (result === 'pass') return notifyJob(job, 'qc_passed', { roles: ['sales'] }, user, t);
  const fails = rows.filter((r) => r.status === 'fail');
  const named = fails.map((r) => r.assignee_id).filter(Boolean);
  const team = (await JobTechnician.findAll({ where: { job_id: job.id }, attributes: ['user_id'], raw: true, transaction: t })).map((x) => x.user_id);
  return notifyJob(job, 'qc_failed', { user_ids: named.length === fails.length ? named : team, data: { count: fails.length, text: (fails[0].action || fails[0].note || '').slice(0, 120) } }, user, t);
}

/** ปิดใบ (Q3: ปิดแล้วแก้ไม่ได้) · QC ต้องตอบครบ (Q2) ผล = fail ถ้ามีข้อไม่ผ่าน (Q4) */
function finish(checkId, data, user) {
  return tx(null, async (t) => {
    const { check, job } = await lockDraft(checkId, user, t);
    const rows = await applyResults(check, data, t, job);
    const fresh = await JobCheckResult.findAll({ where: { check_id: check.id }, transaction: t });
    // C: ปิดผลวินิจฉัยต้องมี "สิ่งที่พบ"
    if (check.kind === 'diagnosis' && !check.findings) throw bad('REQUIRED', 'Write what was found', { field: 'findings' });
    // W-2: เหตุผลเดียวใช้กับทุกข้อที่เหลือได้ (na_reason ระดับใบ) · ไม่มีเหตุผลเลย = ปิดใบไม่ได้
    if (check.kind === 'inspection') {
      const all = data.na_reason ? common.oneOf(data.na_reason, NA_REASONS, 'na_reason') : null;
      const blank = fresh.filter((r) => r.status === 'not_checked' && !r.na_reason && !r.note);
      if (blank.length && !all) throw bad('NA_REASON_REQUIRED', 'Say why the remaining items were not checked', { count: blank.length, names: blank.slice(0, 5).map((r) => r.name) });
      if (blank.length) await JobCheckResult.update({ na_reason: all }, { where: { id: { [Op.in]: blank.map((r) => r.id) } }, transaction: t });
    }
    const patch = { status: 'done', done_at: new Date(), inspector_id: user.id };
    const summary = {};
    for (const r of fresh) summary[r.status || 'unanswered'] = (summary[r.status || 'unanswered'] || 0) + 1;
    if (check.kind === 'qc') {
      patch.work_key = await workKey(job, t);
      // ข้อที่ไม่ผ่านต้องบอกเหตุผล (หมายเหตุ หรือวิธีแก้) ช่างจะได้รู้ว่าต้องแก้อะไร · C109 ข้อบังคับ/N/A
      patch.result = qcVerdict(fresh);
    }
    await check.update(patch, { transaction: t });
    // QC ไม่ผ่าน = งานกลับไปขั้น "กำลังซ่อม"
    // รายการที่ QC ระบุว่าไม่ผ่าน = ยังไม่เสร็จ (หน้างานช่าง)
    const redo = check.kind === 'qc' ? fresh.filter((r) => r.status === 'fail' && r.estimate_line_id).map((r) => r.estimate_line_id) : [];
    if (redo.length) await JobEstimateLine.update({ work_done_at: null, work_done_by: null }, { where: { id: { [Op.in]: redo } }, transaction: t });
    if (patch.result === 'fail' && job.repair_status !== 'repairing') {
      await common.audit(user, 'repair_status', 'job_order', job.id, { from: job.repair_status, to: 'repairing', qc_failed: check.round }, t);
      await job.update({ repair_status: 'repairing', status: 'in_progress' }, { transaction: t });
    }
    if (check.kind === 'qc') await job.update({ qc_requested_at: null, qc_requested_by: null }, { transaction: t });
    await notifyDone(job, check, fresh, patch.result, user, t);
    await common.audit(user, 'check_done', 'job_order', job.id, { check: check.id, kind: check.kind, round: check.round, result: patch.result || null, summary, items: rows.length }, t);
    return check.job_id;
  });
}

/** รูปต่อข้อ (RQ-22 ไม่บังคับ) · คืน path เดิมเพื่อลบไฟล์ */
function setPhoto(resultId, path, user) {
  return tx(null, async (t) => {
    const r = await JobCheckResult.findByPk(resultId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!r) throw notFound('Check item');
    const test = await JobCheck.findByPk(r.check_id, { transaction: t });
    if (test?.kind === 'test') {
      // C111 ผลทดสอบหลังซ่อม: แนบรูปหลักฐานข้อที่ไม่ผ่าน ของรอบล่าสุด · ใส่ได้ครั้งเดียว (ไม่ทับหลักฐานเดิม) · คนที่บันทึกผล หรือผู้จัดการ
      const job = await lockRepair(test.job_id, t);
      if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is already closed');
      const last = await JobCheck.findOne({ where: { job_id: job.id, kind: 'test' }, order: [['round', 'DESC'], ['id', 'DESC']], transaction: t });
      if (last.id !== test.id) throw conflict('CHECK_DONE', 'Only the latest test can take photos');
      if (r.status !== 'fail') throw conflict('NOT_FAILED', 'Photos are for failed items only');
      if (r.photo_path) throw conflict('PHOTO_EXISTS', 'This item already has a photo');
      if (!can(user.role, 'jobs.approve') && test.inspector_id !== user.id) throw forbidden('FORBIDDEN', 'Only the technician who tested can add the photo');
      await r.update({ photo_path: path }, { transaction: t });
      await common.audit(user, 'test_photo', 'job_order', job.id, { check: test.id, result: r.id }, t);
      return { job_id: job.id, old: null };
    }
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
  // C3: ผลวินิจฉัยใช้ปุ่มเดียวกัน → บรรทัดใบเสนอราคาซ่อมรอลูกค้าตอบ
  if (!['inspection', 'diagnosis'].includes(r.check.kind) || r.check.status !== 'done') throw conflict('CHECK_NOT_DONE', 'Finish the inspection first');
  if (!['watch', 'critical'].includes(r.status)) throw conflict('NOT_A_FINDING', 'Only items marked watch or critical can be added');
  const estimate = require('./repairEstimateService'); // ไม่ require ตอนโหลด (กันวงวน)
  const description = `${r.name} (${r.check.kind === 'diagnosis' ? 'ຈາກຜົນກວດວິເຄາະ' : 'ຈາກໃບກວດ'})`.slice(0, 255);
  return estimate.addLine(r.check.job_id, { line_type: 'labor', pricing: 'flat', description, qty: 1, unit_price_thb: 0 }, user, { check_result_id: r.id });
}

/**
 * F / RQ-30: ช่างกด "แก้แล้ว ส่ง QC" บน QC รอบล่าสุดที่ไม่ผ่าน — แจ้งเท่านั้น (บันทึกผู้กด/เวลา) ผู้ตรวจไม่ต้องรอ
 * ใครกดได้: ผู้จัดการ/เจ้าของ (jobs.approve) · ช่างที่ถูกระบุในข้อที่ไม่ผ่าน · ไม่มีใครถูกระบุ = ช่างทุกคนในงาน (RQ-29) · กดซ้ำ = ไม่เปลี่ยน
 */
function reworkDone(checkId, user) {
  return tx(null, async (t) => {
    const check = await JobCheck.findByPk(checkId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!check || check.kind !== 'qc') throw notFound('QC check');
    const job = await lockRepair(check.job_id, t);
    if (!can(user.role, 'jobs.approve') && !check.rework_done_at) await require('./technicianWorkService').assertTested(job, t);
    return markReworked(job, check.id, user, t);
  });
}
/** ใน transaction ที่ล็อกงานแล้ว (ใช้ร่วมกับ "ทดสอบผ่าน → ส่ง QC") */
async function markReworked(job, checkId, user, t) {
    const check = await JobCheck.findByPk(checkId, { transaction: t, lock: t.LOCK.UPDATE });
    const last = await JobCheck.findOne({ where: { job_id: job.id, kind: 'qc' }, order: [['round', 'DESC'], ['id', 'DESC']], transaction: t });
    if (last.id !== check.id || check.status !== 'done' || check.result !== 'fail') throw conflict('NOT_REWORK', 'Only the latest failed QC can be marked as fixed');
    if (check.rework_done_at) return job.id;
    await assertReworker(job, check, user, t);
    await check.update({ rework_done_at: new Date(), rework_by: user.id }, { transaction: t });
    await common.audit(user, 'qc_rework_done', 'job_order', job.id, { check: check.id, round: check.round }, t);
    await notifyJob(job, 'qc_ready', { roles: ['manager'], user_ids: [check.inspector_id] }, user, t);
    return job.id;
}
/** RQ-29: ช่างที่ QC ระบุชื่อ (ไม่ระบุ = ทุกคนในงาน) หรือผู้จัดการ เท่านั้นที่ส่งงานแก้กลับไป QC ได้ */
async function assertReworker(job, check, user, t) {
    if (!can(user.role, 'jobs.approve')) {
      const fails = await JobCheckResult.findAll({ where: { check_id: check.id, status: 'fail' }, attributes: ['assignee_id'], transaction: t });
      const named = [...new Set(fails.map((f) => f.assignee_id).filter(Boolean))];
      const allowed = named.length ? named.includes(user.id) : await assigned(job, user, t);
      if (!allowed) throw forbidden('NOT_ASSIGNED', 'This rework is not assigned to you');
    }
}

/** ใบตรวจ + ผล ของงาน (หน้างาน) */
async function forJob(job) {
  const checks = await JobCheck.findAll({
    where: { job_id: job.id }, order: [['kind', 'ASC'], ['round', 'ASC'], ['id', 'ASC']],
    include: [
      { model: JobCheckResult, as: 'results', separate: true, order: [['sort', 'ASC'], ['id', 'ASC']], include: [{ model: User, as: 'assignee', attributes: ['id', 'full_name'] }] },
      { model: User, as: 'inspector', attributes: ['id', 'full_name'] }, { model: User, as: 'rework_user', attributes: ['id', 'full_name'] },
    ],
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
    if (q.required || q.state !== 'none') out.set(j.id, q.state === 'none' ? 'pending' : (q.state === 'fail' && q.rework_done_at ? 'fixed' : q.state));
  }
  return out;
}

module.exports = { qcVerdict, qcItemsFor, snap, NA_REASONS, start, save, finish, setPhoto, addToEstimate, reworkDone, markReworked, workKey, forJob, qcState, assertQcPassed, diagnosisOnly, boardStates, QC_MODES, KINDS };
