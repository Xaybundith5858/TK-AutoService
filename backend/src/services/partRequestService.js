// งานซ่อม W-3: ช่างขอเบิก → คลังจ่าย (ค่าตั้ง parts_flow = request) · ค่าตั้งต้น direct = ช่างเบิกเองทันทีตาม RQ-10
// แถวต่อคำขอ: requested → issued → partially_returned / returned → consumed (ตอนปิดบิล) · rejected / cancelled
// ยอด stock จริงอยู่ที่ job_part_issues + stock_movements เท่านั้น ตารางนี้บอกว่าใครขอ ใครจ่าย ใครรับคืน
const { Op, tx, JobOrder, JobPartRequest, JobEstimateLine, User, Vehicle, Product } = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const { notifyJob } = require('./notificationService');

const isStore = (user) => can(user.role, 'stock.manage') || can(user.role, 'jobs.approve');
const needsRequest = async (t) => (await common.getSettings(t)).parts_flow === 'request';

const openQty = async (lineId, t) => Number(await JobPartRequest.sum('qty', { where: { estimate_line_id: lineId, status: 'requested' }, transaction: t })) || 0;

/** ช่างในงาน (หรือผู้จัดการ) ขอเบิกอะไหล่ที่ลูกค้าอนุมัติ · เบิกแล้ว + ที่ขอค้าง + ขอใหม่ ≤ ที่อนุมัติ */
function create(jobId, data, user) {
  const close = require('./repairCloseService');
  return tx(null, async (t) => {
    const job = await close.lockRepair(jobId, t);
    if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is closed; parts cannot change');
    if (!can(user.role, 'jobs.approve') && !(await require('./repairFlowService').techIds(job, t)).includes(user.id)) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
    if (!(await needsRequest(t))) throw conflict('REQUEST_OFF', 'Take parts directly; the request step is switched off');
    const line = await close.partLine(job, money.int(data.estimate_line_id, 'estimate_line_id', 1), t);
    const qty = money.int(data.qty, 'qty', 1, 100000);
    const waiting = await openQty(line.id, t);
    if (line.issued_qty + waiting + qty > line.qty) throw conflict('OVER_APPROVED', `The customer approved ${line.qty}; ${line.issued_qty} taken, ${waiting} requested`, { approved: line.qty, issued: line.issued_qty, requested: waiting });
    const r = await JobPartRequest.create({
      job_id: job.id, estimate_line_id: line.id, product_id: line.product_id, qty, status: 'requested', requested_by: user.id,
      note: data.note ? String(data.note).trim().slice(0, 255) || null : null,
    }, { transaction: t });
    await common.audit(user, 'part_request', 'job_order', job.id, { request: r.id, line: line.id, description: line.description, qty }, t);
    await notifyJob(job, 'parts_requested', { roles: ['warehouse'], data: { part: line.description, qty } }, user, t);
    return job.id;
  });
}

async function lockRequest(id, t) {
  const found = await JobPartRequest.findByPk(id, { transaction: t });
  if (!found) throw notFound('Part request');
  const job = await require('./repairCloseService').lockRepair(found.job_id, t); // ล็อกงานก่อนเสมอ (ลำดับเดียวกับเบิก/ปิดบิล)
  const r = await JobPartRequest.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (r.status !== 'requested') throw conflict('REQUEST_DONE', 'This request was already handled', { status: r.status });
  return { r, job };
}

/** คลังจ่ายตามจำนวนที่หยิบให้จริง (≤ ที่ขอ) → ตัด stock FIFO · จ่ายไม่ครบ = ส่วนที่เหลือช่างขอใหม่ */
function issue(id, data, user) {
  const close = require('./repairCloseService');
  return tx(null, async (t) => {
    if (!isStore(user)) throw forbidden('FORBIDDEN', 'Only the store or a manager can issue parts');
    const { r, job } = await lockRequest(id, t);
    const qty = data.qty == null || data.qty === '' ? r.qty : money.int(data.qty, 'qty', 1, r.qty);
    await r.update({ status: 'issued', issued_qty: qty, issued_by: user.id, issued_at: new Date() }, { transaction: t });
    const line = await close.partLine(job, r.estimate_line_id, t);
    await close.issueLine(job, line, qty, data.warehouse_id, user, t, { request: r.id, requested_qty: r.qty });
    await notifyJob(job, 'parts_issued', { user_ids: [r.requested_by], data: { part: line.description, qty } }, user, t);
    return job.id;
  });
}

/** คลังไม่จ่าย (ต้องมีเหตุผล) หรือผู้ขอยกเลิกคำขอเอง */
function decline(id, data, user) {
  return tx(null, async (t) => {
    const { r, job } = await lockRequest(id, t);
    const own = r.requested_by === user.id;
    if (!own && !isStore(user)) throw forbidden('FORBIDDEN', 'Only the store, a manager or the requester can do this');
    const reason = String(data.reason ?? '').trim().slice(0, 255) || null;
    if (!own && !reason) throw bad('REASON_REQUIRED', 'A reason is required', { field: 'reason' });
    await r.update({ status: own ? 'cancelled' : 'rejected', reason, handled_by: user.id, handled_at: new Date() }, { transaction: t });
    const line = await JobEstimateLine.findByPk(r.estimate_line_id, { transaction: t });
    await common.audit(user, own ? 'part_request_cancel' : 'part_request_reject', 'job_order', job.id, { request: r.id, description: line?.description, qty: r.qty, reason }, t);
    if (!own) await notifyJob(job, 'parts_rejected', { user_ids: [r.requested_by], data: { part: line?.description, qty: r.qty, text: reason } }, user, t);
    return job.id;
  });
}

/** คลังจ่ายเองโดยไม่มีคำขอ (โหมดขอเบิก) → เก็บแถวให้ครบว่าใครจ่าย */
const recordDirect = (job, line, qty, user, t) => JobPartRequest.create({
  job_id: job.id, estimate_line_id: line.id, product_id: line.product_id, qty, status: 'issued', requested_by: user.id,
  issued_qty: qty, issued_by: user.id, issued_at: new Date(),
}, { transaction: t });

/** รับคืน qty ชิ้นของบรรทัด → หักจากคำขอล่าสุดก่อน */
async function onReturn(line, qty, user, t) {
  let rest = qty;
  const rows = await JobPartRequest.findAll({ where: { estimate_line_id: line.id, status: { [Op.in]: ['issued', 'partially_returned'] } }, order: [['id', 'DESC']], transaction: t, lock: t.LOCK.UPDATE });
  for (const r of rows) {
    if (rest <= 0) break;
    const take = Math.min(rest, r.issued_qty - r.returned_qty);
    const back = r.returned_qty + take;
    await r.update({ returned_qty: back, returned_by: user.id, returned_at: new Date(), status: back >= r.issued_qty ? 'returned' : 'partially_returned' }, { transaction: t });
    rest -= take;
  }
}
/** ปิดบิล: ที่ยังอยู่กับรถ = ใช้ไปแล้ว */
const onClose = (jobId, t) => JobPartRequest.update({ status: 'consumed' }, { where: { job_id: jobId, status: { [Op.in]: ['issued', 'partially_returned'] } }, transaction: t });
/** ยกเลิกงาน: คำขอที่ค้างยกเลิกตาม */
const onCancel = (jobId, user, t) => JobPartRequest.update({ status: 'cancelled', handled_by: user.id, handled_at: new Date() }, { where: { job_id: jobId, status: 'requested' }, transaction: t });
const openCount = (jobId, t) => JobPartRequest.count({ where: { job_id: jobId, status: 'requested' }, transaction: t });

const who = (as) => ({ model: User, as, attributes: ['id', 'full_name'] });
const forJob = (jobId) => JobPartRequest.findAll({ where: { job_id: jobId }, order: [['id', 'DESC']], include: [who('requester'), who('issuer'), who('returner'), who('handler')] });

/** สถานะอะไหล่ต่อบรรทัด (ใช้ทั้ง 2 โหมด): requested | issued | partially_returned | returned | consumed */
function lineStatus(line, issues, requests, closed) {
  if (line.line_type !== 'part' || line.status !== 'approved') return null;
  const mine = issues.filter((x) => x.estimate_line_id === line.id);
  const back = mine.some((x) => x.qty < 0);
  if (closed) return line.issued_qty > 0 ? 'consumed' : (back ? 'returned' : null);
  if (requests.some((x) => x.estimate_line_id === line.id && x.status === 'requested')) return 'requested';
  if (line.issued_qty > 0) return back ? 'partially_returned' : 'issued';
  return back ? 'returned' : null;
}

/** คิวของคลัง: คำขอที่ยังไม่จ่าย เก่าก่อน พร้อมจำนวนคงเหลือ (ไม่มีราคา) */
async function queue() {
  const rows = await JobPartRequest.findAll({
    where: { status: 'requested' }, order: [['id', 'ASC']], limit: 200,
    include: [who('requester'), { model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit'] },
      { model: JobOrder, as: 'job', attributes: ['id', 'number'], include: [{ model: Vehicle, as: 'vehicle', attributes: ['id', 'plate', 'brand', 'model'] }] }],
  });
  const ids = [...new Set(rows.map((r) => r.product_id))];
  const { StockLot } = require('../models');
  const lots = ids.length ? await StockLot.findAll({ where: { product_id: { [Op.in]: ids } }, attributes: ['product_id', [StockLot.sequelize.fn('SUM', StockLot.sequelize.col('qty_remaining')), 'qty']], group: ['product_id'], raw: true }) : [];
  const have = new Map(lots.map((l) => [l.product_id, Number(l.qty) || 0]));
  return rows.map((r) => ({ ...r.toJSON(), on_hand: have.get(r.product_id) || 0 }));
}

module.exports = { isStore, needsRequest, openQty, create, issue, decline, recordDirect, onReturn, onClose, onCancel, openCount, forJob, lineStatus, queue };
