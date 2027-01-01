// งานซ่อม W-1/W-2: ป้าย "รออะไรอยู่" บนกระดาน/Dashboard, ส่ง QC, บันทึกของช่างระหว่างซ่อม, ประวัติทั้งหมดของงาน
const Decimal = require('decimal.js');
const {
  Op, tx, JobOrder, JobTechnician, JobEstimateLine, JobCheck, JobNote, JobNotePart, JobNoteUrgency, URGENCY, JobPartRequest, JobWorkLog, RepairProblem, RepairSystem, Product, Notification, AuditLog, User, JobHandoverDecision,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const { notifyJob } = require('./notificationService');

// ลำดับ = ลำดับที่แสดงบนกระดานและ Dashboard
const NEEDS = ['pending_quote', 'pending_approval', 'pending_deposit', 'pending_parts', 'qc_pending', 'qc_failed', 'handover_approval', 'ready', 'overdue'];
const NOTE_KINDS = ['work', 'finding', 'hours'];
const MAX_PARTS = 30; // อะไหล่ต่อปัญหา (C89)
const LOCATIONS = ['front_left', 'front_right', 'rear_left', 'rear_right', 'engine_bay', 'underbody', 'cabin', 'body']; // ตำแหน่งบนตัวรถ

const techIds = async (job, t) => (await JobTechnician.findAll({ where: { job_id: job.id }, attributes: ['user_id'], raw: true, transaction: t })).map((x) => x.user_id);
const groupBy = (rows, key) => { const m = new Map(); for (const r of rows) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); } return m; };

/** งานซ่อมแต่ละใบ "รออะไรอยู่" → Map(job.id → [NEEDS…]) · คิดจากข้อมูลจริง ไม่เก็บสถานะซ้ำ */
async function attention(rows, qcStates) {
  const jobs = rows.filter((r) => r.job_type === 'repair' && !['delivered', 'cancelled'].includes(r.repair_status));
  const out = new Map();
  if (!jobs.length) return out;
  const where = { job_id: { [Op.in]: jobs.map((j) => j.id) } };
  const [lines, checks, reqs, found] = await Promise.all([
    JobEstimateLine.findAll({ where, attributes: ['job_id', 'status', 'is_diagnosis'], raw: true }),
    JobCheck.findAll({ where: { ...where, status: 'done', kind: { [Op.in]: ['inspection', 'diagnosis'] } }, attributes: ['job_id', 'kind'], raw: true }),
    JobPartRequest.findAll({ where: { ...where, status: 'requested' }, attributes: ['job_id'], raw: true }),
    JobNote.findAll({ where: { ...where, kind: 'finding', voided_at: null }, attributes: ['job_id'], raw: true }),
  ]);
  const F = groupBy(found, 'job_id'); // ช่างแจ้งปัญหาแล้ว (ร้านที่ไม่ใช้ใบตรวจ) · ใช้เฉพาะตอนใบเสนอราคายังไม่มีรายการซ่อม
  const L = groupBy(lines, 'job_id'); const C = groupBy(checks, 'job_id'); const R = groupBy(reqs, 'job_id');
  const waiting = await require('./handoverService').waitingIds(jobs); // C97
  const now = Date.now();
  const estimate = require('./repairEstimateService');
  for (const j of jobs) {
    const need = new Set();
    const ls = L.get(j.id) || [];
    const done = new Set((C.get(j.id) || []).map((c) => c.kind));
    const diag = ls.filter((l) => l.is_diagnosis);
    const work = ls.filter((l) => !l.is_diagnosis);
    if (waiting.has(j.id)) need.add('handover_approval');
    if (j.closed_at) need.add('ready');
    else {
      // ตรวจเสร็จแล้วแต่ยังไม่มีรายการซ่อมในใบเสนอราคา · มีค่ากวดวิเคราะที่อนุมัติ = รอผลกวดวิเคราะก่อน
      if (!j.started_at && !work.length && (diag.some((l) => l.status === 'approved') ? done.has('diagnosis') : (done.size > 0 || F.has(j.id)) && !diag.some((l) => l.status === 'pending'))) need.add('pending_quote');
      if (ls.some((l) => l.status === 'pending')) need.add('pending_approval');
      if (!j.started_at && !j.deposit_waived_at && work.some((l) => l.status === 'approved') && (await estimate.depositInfo(j)).short_thb > 0) need.add('pending_deposit');
      if (j.repair_status === 'awaiting_parts' || R.has(j.id)) need.add('pending_parts');
      const q = qcStates.get(j.id);
      if (q === 'fail') need.add('qc_failed');
      else if (['draft', 'fixed', 'stale'].includes(q) || (j.qc_requested_at && q !== 'pass')) need.add('qc_pending');
      if (j.promised_at && new Date(j.promised_at).getTime() < now) need.add('overdue');
    }
    out.set(j.id, NEEDS.filter((k) => need.has(k)));
  }
  return out;
}

/** Dashboard: จำนวนต่อเรื่อง · ผู้จัดการ/เจ้าของได้รายการข้อยกเว้นและเรื่องที่ต้องตัดสินใจด้วย (ไม่มียอดเงิน) */
async function dashboard(withExceptions) {
  const jobs = await JobOrder.findAll({
    where: { job_type: 'repair', repair_status: { [Op.notIn]: ['delivered', 'cancelled'] } },
    include: [{ association: 'vehicle', attributes: ['id', 'plate', 'brand', 'model'] }, { association: 'waived_by', attributes: ['id', 'full_name'] }],
    order: [['id', 'ASC']],
  });
  const qc = await require('./checkService').boardStates(jobs);
  const need = await attention(jobs, qc);
  const counts = Object.fromEntries(NEEDS.map((k) => [k, 0]));
  for (const list of need.values()) for (const k of list) counts[k] += 1;
  const out = { counts };
  if (withExceptions) {
    const rows = [];
    for (const j of jobs) {
      const car = j.vehicle?.plate || [j.vehicle?.brand, j.vehicle?.model].filter(Boolean).join(' ') || j.loose_items || '';
      const add = (type, extra = {}) => rows.push({ type, job_id: j.id, number: j.number, car, ...extra });
      const n = need.get(j.id) || [];
      for (const k of ['pending_deposit', 'qc_failed', 'handover_approval', 'overdue']) if (n.includes(k)) add(k);
      if (j.deposit_waived_at && !j.closed_at) add('deposit_waived', { reason: j.deposit_waive_reason, by: j.waived_by?.full_name || null, at: j.deposit_waived_at });
    }
    out.exceptions = rows.slice(0, 50);
    out.exceptions_count = rows.length;
  }
  return out;
}

async function lockOpen(id, t, billedOk = false) {
  const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
  if (['delivered', 'cancelled'].includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
  if (job.closed_at && !billedOk) throw conflict('BILL_CLOSED', 'The bill is already closed');
  return job;
}
/** ช่างในงาน หรือผู้จัดการ/เจ้าของ (งานลงมือ — ฝ่ายขายทำแทนไม่ได้) */
async function assertHandsOn(job, user, t) {
  if (can(user.role, 'jobs.approve')) return;
  if (!(await techIds(job, t)).includes(user.id)) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
}

/** ช่างแจ้ง "ซ่อมแล้ว ส่ง QC" → ผู้จัดการได้รับแจ้ง · กดซ้ำไม่เปลี่ยน */
function requestQc(jobId, user) {
  return tx(null, async (t) => {
    const job = await lockOpen(jobId, t);
    await assertHandsOn(job, user, t);
    if (!can(user.role, 'jobs.approve') && job.started_at && !job.qc_requested_at) await require('./technicianWorkService').assertTested(job, t);
    return requestQcIn(job, user, t);
  });
}
/** ใน transaction ที่ล็อกงานแล้ว (ใช้ร่วมกับ "ทดสอบผ่าน → ส่ง QC") */
async function requestQcIn(job, user, t) {
    if (!job.started_at) throw conflict('NOT_STARTED', 'Start the repair first');
    const q = await require('./checkService').qcState(job, t);
    if (q.state === 'pass') throw conflict('QC_PASSED', 'QC already passed');
    if (q.state === 'fail') throw conflict('QC_USE_REWORK', 'QC failed; use “Fixed, send to QC”');
    if (job.qc_requested_at) return job.id;
    await require('./technicianWorkService').stopJob(job.id, t);
    await job.update({ qc_requested_at: new Date(), qc_requested_by: user.id }, { transaction: t });
    await common.audit(user, 'qc_request', 'job_order', job.id, null, t);
    await notifyJob(job, 'qc_ready', { roles: ['manager'] }, user, t);
    return job.id;
}

/**
 * บันทึกระหว่างซ่อม (เพิ่มอย่างเดียว ยกเลิกได้ก่อนปิดบิล)
 * work = โน้ตการซ่อม · finding = พบปัญหาเพิ่ม → แจ้งฝ่ายขายไปเสนอราคา · hours = ชั่วโมงจริงของค่าแรงที่ลูกค้าอนุมัติ
 * เช่น ช่าง ก 1.25 ชม. + ช่าง ข 0.5 ชม. → ตอนปิดบิลขึ้นให้ 1.75 ชม. (คิดเงินไม่เกินที่อนุมัติ RQ-9)
 */
function addNote(jobId, data, user, photos = []) {
  return tx(null, async (t) => {
    const client_ref = data.client_ref ? String(data.client_ref).slice(0, 40) : null;
    const job = await lockOpen(jobId, t);
    await assertHandsOn(job, user, t);
    const kind = common.oneOf(data.kind, NOTE_KINDS, 'kind');
    if (client_ref) {
      const same = await JobNote.findOne({ where: { client_ref }, transaction: t });
      if (same && (same.job_id !== job.id || same.user_id !== user.id)) throw conflict('DUPLICATE_REF', 'client_ref already used');
      if (same) return { job_id: job.id, duplicate: true };
    }
    let text = String(data.text ?? '').trim().slice(0, 1000) || null;
    const picked = kind === 'finding' ? await findingFields(data, t) : {};
    if (picked.label) text = [picked.label, text].filter(Boolean).join(' — ').slice(0, 1000);
    const row = { job_id: job.id, kind, text, user_id: user.id, client_ref, photo_path: photos[0] || null, photos: photos.length ? photos : null, ...picked.row };
    if (!text && row.observed) text = row.text = row.observed;
    if (kind === 'hours') {
      if (!job.started_at) throw conflict('NOT_STARTED', 'Start the repair first');
      const line = await JobEstimateLine.findOne({ where: { id: money.int(data.estimate_line_id, 'estimate_line_id', 1), job_id: job.id, line_type: 'labor', status: 'approved' }, transaction: t });
      if (!line) throw bad('INVALID_LINE', 'Choose approved labour of this job', { field: 'estimate_line_id' });
      let h;
      try { h = new Decimal(data.hours); } catch { throw bad('INVALID_NUMBER', 'hours is not a number', { field: 'hours' }); }
      if (!h.isFinite() || h.lte(0) || h.gt(24) || h.decimalPlaces() > 2) throw bad('INVALID_NUMBER', 'hours must be more than 0 up to 24 with max 2 decimals', { field: 'hours' });
      Object.assign(row, { estimate_line_id: line.id, hours: h.toFixed(2) });
      await JobWorkLog.update({ needs_hours: false }, { where: { job_id: job.id, estimate_line_id: line.id, user_id: user.id }, transaction: t }); // ใส่เองแทนเวลาที่ลืมกดหยุดแล้ว
    } else if (!text) throw bad('REQUIRED', 'text is required', { field: 'text' });
    if (kind === 'finding') {
      // C112 พบขั้นไหน: ยังไม่เริ่มซ่อม = ตอนรับรถ · มีใบ QC เปิดอยู่ = ตอน QC · นอกนั้น = ระหว่างซ่อม (server ใส่เอง)
      const qcOpen = job.started_at ? await JobCheck.count({ where: { job_id: job.id, kind: 'qc', status: 'draft' }, transaction: t }) : 0;
      row.stage = !job.started_at ? 'intake' : (qcOpen ? 'qc' : 'repair');
    }
    if (kind === 'finding' && data.allow_same !== true) {
      const same = await sameFinding(job, row, picked.names, t);
      if (same) throw conflict('SAME_FINDING', 'This problem is already reported on this job', { note_id: same.id, text: same.text, by: same.user?.full_name || null, at: same.createdAt || same.created_at });
    }
    const note = await JobNote.create(row, { transaction: t });
    if (picked.parts?.length) await JobNotePart.bulkCreate(picked.parts.map((p) => ({ ...p, note_id: note.id })), { transaction: t });
    if (row.severity) await JobNoteUrgency.create({ note_id: note.id, to_level: row.severity, reason: row.severity_reason || null, user_id: user.id }, { transaction: t });
    await common.audit(user, `note_${kind}`, 'job_order', job.id, { id: note.id, note: text, ...(row.hours ? { hours: Number(row.hours), line: row.estimate_line_id } : {}) }, t);
    if (kind === 'finding') await notifyJob(job, 'finding', { roles: ['sales', 'manager'], data: { text: text.slice(0, 120), severity: row.severity || null } }, user, t);
    return { job_id: job.id, duplicate: false };
  });
}
/**
 * C91: ปัญหาเดียวกันแจ้งในงานนี้แล้วหรือยัง (กันเสนอราคาซ้ำ) → เตือนก่อน ยืนยันแล้วส่งเป็นคนละเรื่องได้ (allow_same)
 * เหมือนกัน = ระบบเดียวกัน มีปัญหาซ้ำอย่างน้อยหนึ่งข้อ และไม่ได้บอกคนละตำแหน่ง · พิมพ์เอง = ข้อความตรงกัน
 * ไม่นับ: ยกเลิกแล้ว หรือซ่อมเสร็จแล้ว (อาการกลับมาใหม่แจ้งได้)
 */
async function sameFinding(job, row, names, t) {
  const old = await JobNote.findAll({ where: { job_id: job.id, kind: 'finding', voided_at: null }, order: [['id', 'DESC']], include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }], transaction: t });
  if (!old.length) return null;
  const fixed = new Set((await JobEstimateLine.findAll({ where: { job_id: job.id, work_done_at: { [Op.ne]: null } }, attributes: ['id'], raw: true, transaction: t })).map((l) => l.id));
  const flat = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  // ข้อความที่เก็บ = "ระบบ: ปัญหา 1, ปัญหา 2 — รายละเอียด"
  const has = (text, name) => `, ${flat(text).replace(/^[^:]*: /, '').split(' — ')[0]}, `.includes(`, ${flat(name)}, `);
  return old.find((n) => {
    if (n.estimate_line_id && fixed.has(n.estimate_line_id)) return false;
    if (n.locations?.length && row.locations?.length && !n.locations.some((x) => row.locations.includes(x))) return false;
    if (names?.length) return n.repair_system_id === row.repair_system_id && names.some((x) => has(n.text, x));
    return flat(n.text) === flat(row.text);
  }) || null;
}

/** T-2: พบปัญหาแบบแตะเลือก — ระบบ + ปัญหา (จากข้อมูลหลัก) + ความด่วน + อะไหล่ที่ควรใช้ · ไม่มีราคา ไม่จองของ */
async function findingFields(data, t) {
  const row = {};
  let label = '';
  let names = [];
  if (data.severity) Object.assign(row, urgencyFields(data));
  if (data.advice) row.advice = common.oneOf(data.advice, ['monitor', 'inspect', 'repair', 'replace'], 'advice');
  if (data.locations?.length) {
    if (!Array.isArray(data.locations)) throw bad('INVALID_VALUE', 'locations must be a list', { field: 'locations' });
    row.locations = [...new Set(data.locations)].map((x) => common.oneOf(x, LOCATIONS, 'locations'));
  }
  row.observed = String(data.observed ?? '').trim().slice(0, 500) || null;
  if (data.repair_system_id) {
    const s = await RepairSystem.findOne({ where: { id: money.int(data.repair_system_id, 'repair_system_id', 1), is_active: true }, transaction: t });
    if (!s) throw bad('INVALID_VALUE', 'Unknown repair system', { field: 'repair_system_id' });
    row.repair_system_id = s.id;
    label = s.name;
  }
  const ids = [...new Set((Array.isArray(data.problem_ids) ? data.problem_ids : []).map(Number))];
  if (ids.length) {
    const found = await RepairProblem.findAll({ where: { id: { [Op.in]: ids }, kind: 'problem', is_active: true, repair_system_id: row.repair_system_id || 0 }, order: [['sort', 'ASC'], ['id', 'ASC']], transaction: t });
    if (found.length !== ids.length) throw bad('INVALID_VALUE', 'Unknown problem for this system', { field: 'problem_ids' });
    names = found.map((p) => p.name);
    label = `${label}: ${names.join(', ')}`;
  } else if (!String(data.text ?? '').trim() && !row.observed) label = ''; // เลือกแต่ระบบ ไม่บอกปัญหา = ยังไม่ครบ
  const parts = await suggestedParts(data, t);
  if (parts.length) Object.assign(row, { product_id: parts[0].product_id, product_qty: parts[0].qty });
  return { row, label, names, parts };
}

/** C89: อะไหล่ที่ควรใช้หลายรายการ parts: [{product_id, qty}] · ตัวเดิมซ้ำ = รวมจำนวน · product_id เดี่ยว (แบบเดิม) ยังรับ */
async function suggestedParts(data, t) {
  const list = data.parts ?? (data.product_id ? [{ product_id: data.product_id, qty: data.product_qty }] : []);
  if (!Array.isArray(list)) throw bad('INVALID_VALUE', 'parts must be a list', { field: 'parts' });
  if (list.length > MAX_PARTS) throw bad('INVALID_VALUE', `Up to ${MAX_PARTS} parts`, { field: 'parts' });
  const qty = new Map();
  for (const x of list) {
    const id = money.int(x?.product_id, 'product_id', 1);
    qty.set(id, money.int((qty.get(id) || 0) + money.int(x.qty ?? 1, 'qty', 1, 1000), 'qty', 1, 1000));
  }
  if (qty.size && await Product.count({ where: { id: { [Op.in]: [...qty.keys()] }, is_active: true }, transaction: t }) !== qty.size) throw bad('INVALID_PRODUCT', 'Product not found', { field: 'parts' });
  return [...qty].map(([product_id, n]) => ({ product_id, qty: n }));
}

/** C86: ห้ามขับ ต้องบอกเหตุผลเสมอ */
function urgencyFields(data) {
  const severity = common.oneOf(data.severity, URGENCY, 'severity');
  const reason = String(data.severity_reason ?? '').trim().slice(0, 255) || null;
  if (severity === 'critical' && !reason) throw bad('REQUIRED', 'Say why the car must not be driven', { field: 'severity_reason' });
  return { severity, severity_reason: severity === 'critical' ? reason : null };
}

/** C87: เปลี่ยนความด่วน (ช่างในงาน / ผู้จัดการ) · เข้าหรือออกจาก "ห้ามขับ" ต้องมีเหตุผล · ประวัติเพิ่มอย่างเดียว ไม่แตะราคา/การอนุมัติ */
function setUrgency(noteId, data, user) {
  return tx(null, async (t) => {
    // ปิดบิลแล้วแต่รถยังอยู่: ผู้จัดการแก้ความด่วนได้ (เช่น แก้แล้วในใบงานใหม่ C97)
    const { job, note } = await lockNote(noteId, t, can(user.role, 'jobs.approve'));
    await assertHandsOn(job, user, t);
    if (note.kind !== 'finding') throw conflict('NOT_A_FINDING', 'Only problems have an urgency');
    const next = urgencyFields(data);
    const reason = String(data.severity_reason ?? '').trim().slice(0, 255) || null;
    if (next.severity === note.severity && next.severity_reason === note.severity_reason) return job.id; // กดซ้ำ
    if (note.severity === 'critical' && !reason) throw bad('REQUIRED', 'Say why the car is safe now', { field: 'severity_reason' });
    const from = note.severity;
    if (from === 'critical') await assertNotInReview(job, user, t);
    await note.update(next, { transaction: t });
    await JobNoteUrgency.create({ note_id: note.id, from_level: from, to_level: next.severity, reason, user_id: user.id }, { transaction: t });
    await common.audit(user, 'note_urgency', 'job_order', job.id, { id: note.id, note: note.text, from, to: next.severity, reason }, t);
    if (next.severity === 'critical' && from !== 'critical') await notifyJob(job, 'finding', { roles: ['sales', 'manager'], data: { text: note.text.slice(0, 120), severity: 'critical' } }, user, t);
    return job.id;
  });
}

/** ปัญหา "ห้ามขับ" ที่ยังไม่ปลอดภัย: พ้นได้เมื่อรายการซ่อมที่ผูกไว้ลูกค้าอนุมัติแล้วและทำเสร็จ/QC ผ่าน หรือช่าง/ผู้จัดการลดระดับพร้อมเหตุผล */
function unsafeOf(notes, lines, qcPass) {
  return notes.filter((n) => {
    if (n.kind !== 'finding' || n.voided_at || n.severity !== 'critical') return false;
    const l = n.estimate_line_id && lines.find((x) => x.id === n.estimate_line_id);
    return !(l && l.status === 'approved' && (l.work_done_at || qcPass));
  }).map((n) => ({ note_id: n.id, text: n.text, reason: n.severity_reason }));
}

/** C97: เรื่องถึงผู้จัดการแล้ว ช่างลดระดับ/ลบเรื่องห้ามขับเองไม่ได้ (เลี่ยงคำสั่ง) */
async function assertNotInReview(job, user, t) {
  if (can(user.role, 'jobs.approve')) return;
  if (await JobHandoverDecision.count({ where: { job_id: job.id }, transaction: t })) throw forbidden('HANDOVER_IN_REVIEW', 'A manager is deciding on this car; only a manager can change this');
}

async function lockNote(noteId, t, billedOk = false) {
  const found = await JobNote.findByPk(noteId, { transaction: t });
  if (!found) throw notFound('Note');
  const job = await lockOpen(found.job_id, t, billedOk);
  const note = await JobNote.findByPk(noteId, { transaction: t, lock: t.LOCK.UPDATE });
  if (note.voided_at) throw conflict('NOTE_VOIDED', 'Already cancelled');
  return { job, note };
}

/** ปัญหานี้ยังอยู่ในใบเสนอราคาไหม: ดูจากรายการจริง (ฝ่ายขายลบรายการได้ก่อนลูกค้าตอบ) */
const inEstimate = async (note, t) => !!note.estimate_line_id && await JobEstimateLine.count({ where: { id: note.estimate_line_id }, transaction: t }) > 0;

/** ยกเลิกบันทึกที่ใส่ผิด: คนเขียนเอง หรือผู้จัดการ · แถวยังอยู่ (ขีดฆ่า) */
function voidNote(noteId, user) {
  return tx(null, async (t) => {
    const { job, note } = await lockNote(noteId, t);
    if (note.user_id !== user.id && !can(user.role, 'jobs.approve')) throw forbidden('FORBIDDEN', 'Only the writer or a manager can cancel this note');
    if (note.kind === 'finding' && await inEstimate(note, t)) throw conflict('ALREADY_IN_ESTIMATE', 'Remove it from the estimate instead'); // ใบเสนอราคาอ้างถึงอยู่
    if (note.severity === 'critical') await assertNotInReview(job, user, t);
    await note.update({ voided_at: new Date(), voided_by: user.id }, { transaction: t });
    await common.audit(user, 'note_void', 'job_order', job.id, { id: note.id, note: note.text, ...(note.hours ? { hours: note.hours } : {}) }, t);
    return job.id;
  });
}

/** สิ่งที่พบเพิ่ม → บรรทัดในใบเสนอราคา ราคา 0 รอลูกค้าตอบ (ข้อละครั้ง) */
async function noteToEstimate(noteId, user) {
  return tx(null, async (t) => {
    const { job, note } = await lockNote(noteId, t);
    if (note.kind !== 'finding') throw conflict('NOT_A_FINDING', 'Only extra findings can be added');
    if (await inEstimate(note, t)) throw conflict('ALREADY_IN_ESTIMATE', 'This finding is already in the estimate');
    // เคยเพิ่มแล้วฝ่ายขายลบค่าแรงออก: อะไหล่ที่ยังเหลือจากรอบก่อนไม่เพิ่มซ้ำ
    const left = note.estimate_line_id ? new Set((await JobEstimateLine.findAll({ where: { job_id: job.id, line_type: 'part', id: { [Op.gt]: note.estimate_line_id } }, attributes: ['product_id'], raw: true, transaction: t })).map((l) => l.product_id)) : new Set();
    const lineId = await require('./repairEstimateService').addLineIn(job, { line_type: 'labor', pricing: 'flat', description: note.text.slice(0, 255), qty: 1, unit_price_thb: 0 }, user, {}, t);
    // ช่างเสนออะไหล่ไว้ → เพิ่มบรรทัดอะไหล่ราคาตั้งให้ครบทุกรายการ (ฝ่ายขายแก้/ลบได้ก่อนลูกค้าตอบ)
    for (const p of await JobNotePart.findAll({ where: { note_id: note.id }, order: [['id', 'ASC']], transaction: t })) {
      if (left.has(p.product_id)) continue;
      await require('./repairEstimateService').addLineIn(job, { line_type: 'part', product_id: p.product_id, qty: p.qty }, user, {}, t);
    }
    await note.update({ estimate_line_id: lineId }, { transaction: t });
    return job.id;
  });
}

const loadNotes = (jobId) => JobNote.findAll({ where: { job_id: jobId }, order: [['id', 'ASC']], include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }, { model: Product, as: 'product', attributes: ['id', 'sku', 'name'] },
  { model: JobNotePart, as: 'parts', separate: true, attributes: ['id', 'note_id', 'product_id', 'qty'], order: [['id', 'ASC']], include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'name'] }] },
  { model: JobNoteUrgency, as: 'urgency_log', separate: true, order: [['id', 'ASC']], include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] }] });

/** บันทึกของงาน · รายการในใบเสนอราคาถูกลบแล้ว = ปัญหานั้นกลับเป็น "ยังไม่ได้เพิ่ม" ทุกหน้าจอ */
async function notesOf(jobId) {
  const [notes, lines] = await Promise.all([loadNotes(jobId), JobEstimateLine.findAll({ where: { job_id: jobId }, attributes: ['id'], raw: true })]);
  const live = new Set(lines.map((l) => l.id));
  for (const n of notes) if (n.kind === 'finding' && n.estimate_line_id && !live.has(n.estimate_line_id)) n.setDataValue('estimate_line_id', null);
  return notes;
}

/** ชั่วโมงที่ช่างบันทึกต่อบรรทัด → Map(line_id → Decimal) */
async function loggedHours(jobId, t) {
  const rows = await JobNote.findAll({ where: { job_id: jobId, kind: 'hours', voided_at: null }, attributes: ['estimate_line_id', 'hours'], transaction: t });
  const out = new Map();
  for (const r of rows) out.set(r.estimate_line_id, (out.get(r.estimate_line_id) || new Decimal(0)).plus(r.hours));
  return out;
}

const MONEY_KEY = /(_thb$|amount|price|cost|applied|payments?$)/;
const strip = (v) => {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !MONEY_KEY.test(k)).map(([k, x]) => [k, strip(x)]));
  return v;
};
/** ประวัติทั้งหมดของงาน (ใหม่ → เก่า) จากบันทึกการใช้งาน · คนที่ดูยอดขายไม่ได้ จะไม่ได้ยอดเงิน */
async function history(jobId, user) {
  const job = await JobOrder.findByPk(jobId, { attributes: ['id', 'order_id', 'job_type'] });
  if (!job) throw notFound('Job order');
  if (!can(user.role, 'jobs.view') && !(await techIds(job)).includes(user.id)) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
  const money_ok = can(user.role, 'sales.view');
  const scope = [{ entity: 'job_order', entity_id: job.id }];
  if (job.order_id && money_ok) scope.push({ entity: 'sales_order', entity_id: job.order_id, action: { [Op.notIn]: ['append_items', 'deliver', 'create'] } });
  const rows = await AuditLog.findAll({ where: { [Op.or]: scope }, order: [['id', 'DESC']], limit: 500, include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'role'] }] });
  return rows.map((r) => ({
    id: r.id, at: r.createdAt || r.created_at, action: r.action, entity: r.entity, user: r.user ? { id: r.user.id, full_name: r.user.full_name, role: r.user.role } : null,
    detail: money_ok ? r.detail : strip(r.detail),
  }));
}

/** รับเงินแล้วมัดจำครบ → ช่างในงานรู้ว่าเริ่มซ่อมได้ (แจ้งครั้งเดียวต่องาน) */
async function onPaid(order, user, t) {
  const job = await JobOrder.findOne({ where: { order_id: order.id, job_type: 'repair', started_at: null, closed_at: null }, transaction: t });
  if (!job) return;
  const dep = await require('./repairEstimateService').depositInfo(job, t);
  if (!(dep.required_thb > 0) || dep.short_thb > 0) return;
  if (await Notification.count({ where: { job_id: job.id, type: 'deposit_paid' }, transaction: t })) return;
  await notifyJob(job, 'deposit_paid', { user_ids: await techIds(job, t) }, user, t);
}

module.exports = { NEEDS, attention, dashboard, requestQc, addNote, setUrgency, unsafeOf, voidNote, noteToEstimate, notesOf, loggedHours, history, onPaid, techIds, lockOpen, assertHandsOn, requestQcIn };
