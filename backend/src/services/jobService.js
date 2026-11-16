// ใบงานบริการ: นัดหมาย → มอบหมายช่าง → เริ่มงาน → จบงาน (ตัด stock อะไหล่ + เริ่มรับประกัน)
const {
  Op, tx, JobOrder, JobTechnician, JobPhoto, Warranty, SalesOrder, SalesOrderItem, Service, Customer, Vehicle, User, Product,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const sales = require('./salesService');

function dateTime(v, name) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad('INVALID_DATE', `${name} is not a valid date-time`, { field: name });
  return d;
}

async function setTechnicians(jobId, ids, t) {
  if (!Array.isArray(ids)) return;
  const unique = [...new Set(ids.map(Number))];
  if (unique.length) {
    const found = await User.count({ where: { id: { [Op.in]: unique }, is_active: true }, transaction: t });
    if (found !== unique.length) throw bad('INVALID_USER', 'Technician not found');
  }
  await JobTechnician.destroy({ where: { job_id: jobId }, transaction: t });
  await JobTechnician.bulkCreate(unique.map((user_id) => ({ job_id: jobId, user_id })), { transaction: t });
}

/** สร้างใบงานจากใบสั่งขายที่มีอยู่ (order_id) หรือสร้างใบสั่งขายพร้อมกัน (order) */
function create(data, user) {
  return tx(null, async (t) => {
    let orderId = data.order_id;
    if (!orderId) {
      if (!data.order) throw bad('ORDER_REQUIRED', 'order_id or order is required');
      orderId = await sales.createOrder({ ...data.order, deliver_now: false }, user, t, { job: true });
    }
    const order = await SalesOrder.findByPk(orderId, { transaction: t });
    if (!order) throw bad('INVALID_ORDER', 'Sales order not found');
    if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Sales order is cancelled');
    const vehicle_id = data.vehicle_id || order.vehicle_id || null;
    if (vehicle_id && !(await Vehicle.findByPk(vehicle_id, { transaction: t }))) throw bad('INVALID_VEHICLE', 'Vehicle not found');
    const number = await common.nextNumber('JOB', t);
    const job = await JobOrder.create({
      number, order_id: order.id, customer_id: order.customer_id, vehicle_id,
      scheduled_at: dateTime(data.scheduled_at, 'scheduled_at'), note: data.note || null, user_id: user.id,
    }, { transaction: t });
    await setTechnicians(job.id, data.technician_ids || [], t);
    await common.audit(user, 'create', 'job_order', job.id, { number, order: order.number }, t);
    return job.id;
  });
}

async function lockJob(id, t) {
  const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  return job;
}

/** ช่างที่ไม่มีสิทธิ์ jobs.manage ทำได้เฉพาะงานที่ตัวเองถูกมอบหมาย */
async function assertCanWork(job, user, t) {
  if (can(user.role, 'jobs.manage')) return;
  const mine = await JobTechnician.count({ where: { job_id: job.id, user_id: user.id }, transaction: t });
  if (!mine) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
}

function update(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (['completed', 'cancelled'].includes(job.status)) throw conflict('JOB_CLOSED', `Job is ${job.status}`);
    const patch = {};
    if (data.scheduled_at !== undefined) patch.scheduled_at = dateTime(data.scheduled_at, 'scheduled_at');
    if (data.note !== undefined) patch.note = data.note;
    if (data.vehicle_id !== undefined) patch.vehicle_id = data.vehicle_id || null;
    await job.update(patch, { transaction: t });
    if (data.technician_ids !== undefined) await setTechnicians(job.id, data.technician_ids, t);
    await common.audit(user, 'update', 'job_order', job.id, { fields: Object.keys(data) }, t);
    return job.id;
  });
}

function start(id, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    await assertCanWork(job, user, t);
    if (job.status !== 'scheduled') throw conflict('JOB_STATE', `Job is ${job.status}`);
    await job.update({ status: 'in_progress', started_at: new Date() }, { transaction: t });
    await common.audit(user, 'start', 'job_order', job.id, null, t);
    return job.id;
  });
}

/** จบงาน: ส่งมอบรายการที่เหลือของใบสั่งขาย (ตัด stock อะไหล่) และออกใบรับประกันตามบริการ */
function complete(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    await assertCanWork(job, user, t);
    if (!['scheduled', 'in_progress'].includes(job.status)) throw conflict('JOB_STATE', `Job is ${job.status}`);
    const order = await sales.lockOrder(job.order_id, t);
    if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Sales order is cancelled');
    const today = money.today();
    if (['open', 'partial'].includes(order.status)) {
      await sales.deliverInner(order, { delivery_date: today, warehouse_id: data.warehouse_id, skipCreditCheck: true }, user, t);
    }
    const items = await SalesOrderItem.findAll({
      where: { order_id: order.id, item_type: 'service' }, include: [{ model: Service, as: 'service' }], transaction: t,
    });
    for (const it of items) {
      const days = it.service?.warranty_days || 0;
      if (days <= 0) continue;
      const end = new Date(`${today}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() + days);
      await Warranty.create({
        job_id: job.id, order_item_id: it.id, customer_id: job.customer_id, vehicle_id: job.vehicle_id,
        description: it.description, start_date: today, end_date: end.toISOString().slice(0, 10),
      }, { transaction: t });
    }
    const now = new Date();
    await job.update({ status: 'completed', started_at: job.started_at || now, completed_at: now }, { transaction: t });
    await common.audit(user, 'complete', 'job_order', job.id, null, t);
    return job.id;
  });
}

function cancel(id, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (!['scheduled', 'in_progress'].includes(job.status)) throw conflict('JOB_STATE', `Job is ${job.status}`);
    await job.update({ status: 'cancelled' }, { transaction: t });
    await common.audit(user, 'cancel', 'job_order', job.id, null, t);
    return job.id;
  });
}

async function addPhoto(id, kind, path, user) {
  common.oneOf(kind, ['before', 'after'], 'kind');
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    await assertCanWork(job, user, t);
    return JobPhoto.create({ job_id: job.id, kind, path, user_id: user.id }, { transaction: t });
  });
}

async function removePhoto(id, photoId, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    await assertCanWork(job, user, t);
    const p = await JobPhoto.findOne({ where: { id: photoId, job_id: job.id }, transaction: t });
    if (!p) throw notFound('Photo');
    await p.destroy({ transaction: t });
    return p.path;
  });
}

async function updateWarranty(id, data, user) {
  const w = await Warranty.findByPk(id);
  if (!w) throw notFound('Warranty');
  const patch = {};
  if (data.end_date !== undefined) patch.end_date = money.dateOnly(data.end_date, 'end_date');
  if (data.note !== undefined) patch.note = data.note;
  if (patch.end_date && patch.end_date < w.start_date) throw bad('INVALID_DATE', 'end_date is before start_date');
  await w.update(patch);
  await common.audit(user, 'update', 'warranty', w.id, patch);
  return w;
}

const jobInclude = (full) => [
  { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'phone'] },
  { model: Vehicle, as: 'vehicle' },
  { model: JobTechnician, as: 'technicians', include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] },
  { model: SalesOrder, as: 'order', attributes: ['id', 'number', 'status', 'total_thb', 'paid_thb', 'returned_thb', 'payment_term'],
    ...(full ? { include: [{ model: SalesOrderItem, as: 'items', attributes: ['id', 'item_type', 'product_id', 'service_id', 'description', 'qty', 'unit_price_thb', 'line_total_thb', 'delivered_qty'],
      include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'unit'] }] }] } : {}) },
  ...(full ? [{ model: JobPhoto, as: 'photos' }, { model: Warranty, as: 'warranties' }] : []),
];

async function get(id, user) {
  const job = await JobOrder.findByPk(id, { include: jobInclude(true) });
  if (!job) throw notFound('Job order');
  if (!can(user.role, 'jobs.view') && !job.technicians.some((x) => x.user_id === user.id)) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
  return job;
}

async function list(query, user) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.status) where.status = query.status;
  // เกินกำหนด: ผ่านวันนัดแล้ว (ก่อนวันนี้) แต่ยังไม่จบ/ไม่ยกเลิก
  if (query.overdue === '1') {
    where.status = { [Op.in]: ['scheduled', 'in_progress'] };
    where.scheduled_at = { [Op.lt]: `${money.today()} 00:00:00` };
  }
  if (query.vehicle_id) where.vehicle_id = query.vehicle_id;
  if (query.customer_id) where.customer_id = query.customer_id;
  if (query.q) where.number = { [Op.like]: `%${query.q}%` };
  if (query.from || query.to) {
    where.scheduled_at = { ...(where.scheduled_at || {}) };
    if (query.from) where.scheduled_at[Op.gte] = `${money.dateOnly(query.from)} 00:00:00`;
    if (query.to) where.scheduled_at[Op.lte] = `${money.dateOnly(query.to)} 23:59:59`;
  }
  const techId = can(user.role, 'jobs.view') ? query.technician_id : user.id;
  if (techId) {
    const mine = await JobTechnician.findAll({ where: { user_id: techId }, attributes: ['job_id'], raw: true });
    where.id = { [Op.in]: mine.map((x) => x.job_id) };
  }
  const { rows, count } = await JobOrder.findAndCountAll({
    where, limit, offset, distinct: true, include: jobInclude(false),
    order: [['scheduled_at', query.sort === 'asc' ? 'ASC' : 'DESC'], ['id', 'DESC']],
  });
  return { rows, count, page, limit };
}

async function warranties(query) {
  const where = {};
  if (query.customer_id) where.customer_id = query.customer_id;
  if (query.vehicle_id) where.vehicle_id = query.vehicle_id;
  if (query.active === '1') where.end_date = { [Op.gte]: money.today() };
  return Warranty.findAll({
    where, order: [['end_date', 'DESC']], limit: 500,
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'name', 'phone'] }, { model: Vehicle, as: 'vehicle' },
      { model: JobOrder, as: 'job', attributes: ['id', 'number'] },
    ],
  });
}

module.exports = { create, update, start, complete, cancel, addPhoto, removePhoto, updateWarranty, get, list, warranties };
