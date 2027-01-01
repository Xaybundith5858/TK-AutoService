// รถที่ยังห้ามขับ ต้องให้ผู้จัดการอนุญาตก่อนออกจากร้านทุกครั้ง (กฎ C97)
// ช่างแจ้ง "ห้ามขับ" → ขออนุญาต → ผู้จัดการอนุญาต/ไม่อนุญาต (มีเหตุผล) → บันทึกว่าเตือนลูกค้าแล้ว + หลักฐานที่ลูกค้ารับทราบ → ส่งมอบได้
// การอนุญาตไม่ทำให้รถปลอดภัย: job.unsafe คิดจากปัญหาจริงเท่านั้น ไม่ดูตารางนี้ · ตารางเพิ่มอย่างเดียว
const { Op, tx, JobOrder, JobNote, JobEstimateLine, JobHandoverDecision, User } = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const common = require('./commonService');
const { notifyJob } = require('./notificationService');

const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;
/** การตัดสินใช้กับปัญหาชุดนั้นเท่านั้น: พบเพิ่มหรือเปลี่ยนเหตุผล = ต้องขอใหม่ */
const keyOf = (risks) => (risks || []).map((x) => `${x.note_id}|${x.reason || ''}`).sort().join('\n');

/** ปัญหาห้ามขับที่ยังไม่พ้นของงาน (คิดแบบเดียวกับ job.unsafe) */
async function unsafeNow(job, t) {
  const notes = await JobNote.findAll({ where: { job_id: job.id, kind: 'finding', severity: 'critical', voided_at: null }, order: [['id', 'ASC']], transaction: t });
  if (!notes.length) return [];
  const lines = await JobEstimateLine.findAll({ where: { job_id: job.id }, transaction: t });
  const qc = await require('./checkService').qcState(job, t);
  return require('./repairFlowService').unsafeOf(notes, lines, qc.state === 'pass');
}

/** needed ยังไม่ขอ · waiting รอผู้จัดการ · approved / refused · ack = ลูกค้ารับทราบแล้ว (หลังอนุญาต) */
function stateOf(job, unsafe, rows) {
  if (!unsafe.length) return { required: false, state: 'none', ack: false };
  const key = keyOf(unsafe);
  const same = rows.filter((r) => keyOf(r.risks) === key).sort((a, b) => a.id - b.id);
  const decision = same.filter((r) => r.kind === 'approved' || r.kind === 'refused').at(-1);
  const asked = same.filter((r) => r.kind === 'requested').at(-1);
  let state = decision?.kind || (asked || job.closed_at ? 'waiting' : 'needed');
  if (state === 'refused' && asked && asked.id > decision.id) state = 'waiting';
  return { required: true, state, ack: state === 'approved' && same.some((r) => r.kind === 'acknowledged' && r.id > decision.id) };
}

const rowsOf = (jobId, t) => JobHandoverDecision.findAll({ where: { job_id: jobId }, order: [['id', 'ASC']], include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }], transaction: t });

/** ข้อมูลหน้างาน */
async function forJob(job, unsafe) {
  const rows = await rowsOf(job.id);
  return { ...stateOf(job, unsafe, rows), rows };
}

/** งานที่รอผู้จัดการตัดสิน → Set(job.id) (กระดาน / Dashboard / ถึงคิวใคร) */
async function waitingIds(jobs) {
  const out = new Set();
  if (!jobs.length) return out;
  const where = { job_id: { [Op.in]: jobs.map((j) => j.id) } };
  const ids = new Set((await JobNote.findAll({ where: { ...where, kind: 'finding', severity: 'critical', voided_at: null }, attributes: ['job_id'], raw: true })).map((x) => x.job_id));
  for (const j of jobs.filter((x) => ids.has(x.id))) {
    const unsafe = await unsafeNow(j);
    if (unsafe.length && stateOf(j, unsafe, await rowsOf(j.id)).state === 'waiting') out.add(j.id);
  }
  return out;
}

async function lock(jobId, t) {
  const job = await JobOrder.findByPk(jobId, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
  if (['delivered', 'cancelled'].includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
  const unsafe = await unsafeNow(job, t);
  if (!unsafe.length) throw conflict('NOT_UNSAFE', 'This job has no unsafe problem');
  return { job, unsafe, now: stateOf(job, unsafe, await rowsOf(job.id, t)) };
}
const front = (user) => can(user.role, 'jobs.manage') || can(user.role, 'sales.manage') || can(user.role, 'jobs.approve');

/** หน้าร้านขอให้ผู้จัดการตัดสิน · กดซ้ำไม่แจ้งซ้ำ */
function request(jobId, data, user) {
  return tx(null, async (t) => {
    if (!front(user)) throw forbidden('FORBIDDEN', 'Not allowed');
    const { job, unsafe, now } = await lock(jobId, t);
    if (now.state === 'approved') throw conflict('HANDOVER_APPROVED', 'Already approved');
    const reason = text(data.reason, 500);
    if (now.state === 'refused' && !reason) throw bad('REASON_REQUIRED', 'Say why it should be looked at again', { field: 'reason' });
    if (now.state === 'waiting') return job.id;
    await JobHandoverDecision.create({ job_id: job.id, kind: 'requested', reason, risks: unsafe, user_id: user.id }, { transaction: t });
    await common.audit(user, 'handover_request', 'job_order', job.id, { reason, risks: unsafe.map((x) => x.text) }, t);
    await notifyJob(job, 'handover_approval', { roles: ['manager'] }, user, t);
    return job.id;
  });
}

/** ผู้จัดการ/เจ้าของตัดสิน · note_ids = ปัญหาที่เห็นบนจอตอนกด (พบเพิ่มระหว่างนั้น = ต้องดูใหม่) */
function decide(jobId, data, user) {
  return tx(null, async (t) => {
    if (!can(user.role, 'jobs.approve')) throw forbidden('FORBIDDEN', 'Only a manager can decide');
    const { job, unsafe, now } = await lock(jobId, t);
    const kind = common.oneOf(data.decision, ['approved', 'refused'], 'decision');
    const reason = text(data.reason, 500);
    if (!reason) throw bad('REASON_REQUIRED', 'A reason is required', { field: 'reason' });
    const seen = (Array.isArray(data.note_ids) ? data.note_ids : []).map(Number).sort((a, b) => a - b);
    if (JSON.stringify(seen) !== JSON.stringify(unsafe.map((x) => x.note_id).sort((a, b) => a - b))) throw conflict('RISKS_CHANGED', 'The unsafe problems changed; look again');
    if (now.state === kind) throw conflict(kind === 'approved' ? 'HANDOVER_APPROVED' : 'HANDOVER_REFUSED', `Already ${kind}`);
    await JobHandoverDecision.create({ job_id: job.id, kind, reason, risks: unsafe, user_id: user.id }, { transaction: t });
    await common.audit(user, `handover_${kind}`, 'job_order', job.id, { reason, risks: unsafe.map((x) => x.text) }, t);
    await notifyJob(job, `handover_${kind}`, { roles: ['sales'], data: { text: reason.slice(0, 120) } }, user, t);
    return job.id;
  });
}

/** หลังอนุญาต: คำเตือนที่บอกลูกค้า + ชื่อผู้รับทราบ + หลักฐาน (ใบที่เซ็น / ภาพหน้าจอคำตอบ) */
function acknowledge(jobId, data, evidence, user) {
  return tx(null, async (t) => {
    if (!front(user)) throw forbidden('FORBIDDEN', 'Not allowed');
    const { job, unsafe, now } = await lock(jobId, t);
    if (now.state === 'refused') throw conflict('HANDOVER_REFUSED', 'The manager refused this hand-over');
    if (now.state !== 'approved') throw conflict('HANDOVER_APPROVAL_REQUIRED', 'A manager must approve first');
    const warning = text(data.warning, 2000);
    const person = text(data.person, 150);
    if (!warning) throw bad('REQUIRED', 'warning is required', { field: 'warning' });
    if (!person) throw bad('REQUIRED', 'person is required', { field: 'person' });
    if (!evidence) throw bad('EVIDENCE_REQUIRED', 'Attach the signed form or the customer reply', { field: 'file' });
    await JobHandoverDecision.create({ job_id: job.id, kind: 'acknowledged', risks: unsafe, warning, person, evidence_path: evidence, user_id: user.id }, { transaction: t });
    await common.audit(user, 'handover_acknowledged', 'job_order', job.id, { person, risks: unsafe.map((x) => x.text) }, t);
    return job.id;
  });
}

/** ด่านก่อนรถออกจากร้าน: ส่งรถ / ส่งคืนไม่ซ่อม / ยกเลิกงาน · คืน true = ส่งทั้งที่ยังห้ามขับ (ลงบันทึก) */
async function assertCanLeave(job, t) {
  const unsafe = await unsafeNow(job, t);
  const s = stateOf(job, unsafe, unsafe.length ? await rowsOf(job.id, t) : []);
  if (!s.required) return false;
  if (s.state === 'refused') throw conflict('HANDOVER_REFUSED', 'The manager refused this hand-over');
  if (s.state !== 'approved') throw conflict('HANDOVER_APPROVAL_REQUIRED', 'This car must not be driven; a manager must approve the hand-over');
  if (!s.ack) throw conflict('RISK_ACK_REQUIRED', 'Record the warning and the customer acknowledgement first');
  return true;
}

/** ปิดบิลแล้วรถยังห้ามขับ → แจ้งผู้จัดการเอง ไม่ต้องรอหน้าร้านกดขอ */
async function onClose(job, user, t) {
  const unsafe = await unsafeNow(job, t);
  if (unsafe.length && stateOf(job, unsafe, await rowsOf(job.id, t)).state === 'waiting') await notifyJob(job, 'handover_approval', { roles: ['manager'] }, user, t);
}

module.exports = { forJob, waitingIds, request, decide, acknowledge, assertCanLeave, onClose };
