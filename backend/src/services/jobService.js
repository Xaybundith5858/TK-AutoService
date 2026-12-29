// ใบงานบริการ: นัดหมาย → มอบหมายช่าง → เริ่มงาน → จบงาน (ตัด stock อะไหล่ + เริ่มรับประกัน)
const {
  Op, tx, JobOrder, JobTechnician, JobPhoto, Warranty, SalesOrder, SalesOrderItem, Service, Customer, Vehicle, User, Product, RepairSystem,
  JobEstimateLine, JobApproval, JobPartIssue, Warehouse, StockLot, ItemSerial, Category, JobCheck,
} = require('../models');
const estimate = require('./repairEstimateService');
const repairClose = require('./repairCloseService');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const sales = require('./salesService');
const { notifyJob } = require('./notificationService');
const techWork = require('./technicianWorkService');
const leave = require('./handoverService');
const injectors = require('./injectorService');

function dateTime(v, name) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad('INVALID_DATE', `${name} is not a valid date-time`, { field: name });
  return d;
}

async function setTechnicians(jobId, ids, t) {
  if (!Array.isArray(ids)) return null;
  const unique = [...new Set(ids.map(Number))];
  if (unique.length) {
    const found = await User.count({ where: { id: { [Op.in]: unique }, is_active: true }, transaction: t });
    if (found !== unique.length) throw bad('INVALID_USER', 'Technician not found');
  }
  // ทีมช่างเดิม = เก็บสัดส่วนคอมที่ตั้งไว้ · เปลี่ยนทีม = กลับไปแบ่งเท่ากัน (ข้อสมมติ C39)
  const had = (await JobTechnician.findAll({ where: { job_id: jobId }, transaction: t })).map((x) => x.user_id).sort();
  if (had.length === unique.length && [...unique].sort().every((v, i) => v === had[i])) return null;
  await JobTechnician.destroy({ where: { job_id: jobId }, transaction: t });
  await JobTechnician.bulkCreate(unique.map((user_id) => ({ job_id: jobId, user_id })), { transaction: t });
  return { technicians_before: had, technicians: unique, added: unique.filter((x) => !had.includes(x)) };
}

/**
 * สัดส่วนค่าคอมของช่างในงาน (RQ-3: ตั้งต้นแบ่งเท่ากัน แก้ต่องานได้) — ผู้จัดการ
 * shares = [{ user_id, share_bp }] ครบทุกคนในงาน รวม 10,000 (100%) · ส่ง [] = กลับไปแบ่งเท่ากัน
 */
function setShares(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (job.status === 'cancelled') throw conflict('JOB_CLOSED', 'Job is cancelled');
    const rows = await JobTechnician.findAll({ where: { job_id: job.id }, transaction: t });
    const list = Array.isArray(data.shares) ? data.shares : [];
    if (!list.length) {
      await JobTechnician.update({ share_bp: null }, { where: { job_id: job.id }, transaction: t });
    } else {
      const byUser = new Map(list.map((x, i) => [Number(x.user_id), money.int(x.share_bp, `shares[${i}].share_bp`, 0, 10000)]));
      if (byUser.size !== rows.length || rows.some((r) => !byUser.has(r.user_id))) throw bad('INVALID_SHARES', 'Shares must list every technician of the job once');
      const total = [...byUser.values()].reduce((a, b) => a + b, 0);
      if (total !== 10000) throw bad('INVALID_SHARES', 'Shares must add up to 100%', { total });
      for (const r of rows) await r.update({ share_bp: byUser.get(r.user_id) }, { transaction: t });
    }
    await common.audit(user, 'update', 'job_order', job.id, { number: job.number, shares: list.map((x) => ({ user_id: Number(x.user_id), share_bp: Number(x.share_bp) })) }, t);
    return job.id;
  });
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
      number, job_type: 'install', order_id: order.id, customer_id: order.customer_id, vehicle_id,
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

// ---------- งานซ่อม (หมวด J, Phase R-1: ใบรับรถ + สถานะ) ----------
// ขั้นตอนที่ย้ายเองได้ในกระดานงาน · "ส่งรถแล้ว" ต้องผ่านการออกบิล+รับเงิน (Phase R-3) · ยกเลิกใช้ปุ่มยกเลิก
const REPAIR_MANUAL = ['inspecting', 'awaiting_approval', 'awaiting_parts', 'repairing', 'ready'];
const REPAIR_CLOSED = ['delivered', 'cancelled'];
// status เดิมของใบงาน (ใช้กับรายการ/สรุปของงานติดตั้ง) ตามขั้นตอนงานซ่อม
const legacyStatus = (rs) => ({ inspecting: 'scheduled', delivered: 'completed', cancelled: 'cancelled' }[rs] || 'in_progress');

function intField(v, name, { min = 0, max = 9999999, required = false } = {}) {
  if (v == null || v === '') {
    if (required) throw bad('REQUIRED', `${name} is required`, { field: name });
    return null;
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad('INVALID_VALUE', `${name} must be a whole number ${min}-${max}`, { field: name });
  return n;
}

/** ตรวจช่องของใบรับรถ (partial = แก้บางช่อง) */
async function repairFields(data, partial, t, current = [], loose = false) {
  const out = {};
  const has = (k) => !partial || data[k] !== undefined;
  if (has('odometer_in')) out.odometer_in = loose ? null : intField(data.odometer_in, 'odometer_in', { required: true });
  if (loose && has('loose_items')) {
    out.loose_items = String(data.loose_items ?? '').trim().slice(0, 255);
    if (!out.loose_items) throw bad('REQUIRED', 'loose_items is required', { field: 'loose_items' });
  }
  if (has('symptom')) {
    const v = String(data.symptom ?? '').trim();
    if (!v) throw bad('REQUIRED', 'symptom is required', { field: 'symptom' });
    if (v.length > 2000) throw bad('INVALID_VALUE', 'symptom is too long', { field: 'symptom' });
    out.symptom = v;
  }
  if (has('fuel_level')) out.fuel_level = intField(data.fuel_level, 'fuel_level', { max: 4 });
  if (has('belongings')) out.belongings = String(data.belongings ?? '').trim().slice(0, 255) || null;
  if (has('promised_at')) out.promised_at = dateTime(data.promised_at, 'promised_at');
  if (has('system_ids')) {
    const ids = [...new Set((Array.isArray(data.system_ids) ? data.system_ids : []).map(Number))];
    // ระบบที่ปิดใช้ภายหลัง: ใบเดิมที่ใช้อยู่แล้วยังบันทึกต่อได้ แต่เลือกเพิ่มใหม่ไม่ได้
    const added = ids.filter((id) => !(current || []).includes(id));
    if (added.length && (await RepairSystem.count({ where: { id: { [Op.in]: added }, is_active: true }, transaction: t })) !== added.length) {
      throw bad('INVALID_VALUE', 'Unknown repair system', { field: 'system_ids' });
    }
    out.system_ids = ids;
  }
  return out;
}

/** ใบรับรถ: เปิดงานซ่อมโดยยังไม่มีบิล · ต้องมีลูกค้า รถของลูกค้าคนนั้น เลขไมล์ และอาการ */
function createRepair(data, user) {
  return tx(null, async (t) => {
    const customer = data.customer_id ? await Customer.findByPk(data.customer_id, { transaction: t }) : null;
    if (!customer) throw bad('REPAIR_CUSTOMER_REQUIRED', 'customer_id is required', { field: 'customer_id' });
    // C96: ลูกค้าถอดชิ้นส่วนมาเอง (เช่น หัวฉีด) = ไม่มีรถ ไม่มีเลขไมล์ แต่ต้องบอกว่ารับอะไรมา
    const loose = !data.vehicle_id && data.loose_items !== undefined;
    const vehicle = data.vehicle_id ? await Vehicle.findByPk(data.vehicle_id, { transaction: t }) : null;
    if (!vehicle && !loose) throw bad('VEHICLE_REQUIRED', 'vehicle_id is required', { field: 'vehicle_id' });
    if (vehicle && vehicle.customer_id !== customer.id) throw bad('VEHICLE_NOT_CUSTOMER', 'Vehicle does not belong to this customer', { field: 'vehicle_id' });
    // C41 (ตาม RQ-15/C32): รถที่มีใบงานซ่อมเปิดอยู่และยังไม่ปิดบิล → งานเพิ่มใส่ในใบประเมินของใบงานเดิม (รอบใหม่)
    // ปิดบิลแล้ว (รอรับรถ) → เปิดใบงานใหม่ได้ · ล็อกแถวรถกันกดสร้างพร้อมกัน 2 ใบ
    if (vehicle) await Vehicle.findByPk(vehicle.id, { transaction: t, lock: t.LOCK.UPDATE });
    const busyJob = vehicle && await JobOrder.findOne({
      where: { job_type: 'repair', vehicle_id: vehicle.id, closed_at: null, repair_status: { [Op.notIn]: REPAIR_CLOSED } },
      attributes: ['id', 'number'], transaction: t,
    });
    if (busyJob) throw conflict('REPAIR_OPEN_JOB', `Vehicle already has open repair job ${busyJob.number}`, { id: busyJob.id, number: busyJob.number });
    const fields = await repairFields(data, false, t, [], loose);
    const number = await common.nextNumber('RP', t);
    const job = await JobOrder.create({
      number, job_type: 'repair', order_id: null, customer_id: customer.id, vehicle_id: vehicle?.id || null,
      scheduled_at: new Date(), status: 'scheduled', repair_status: 'inspecting', ...fields,
      note: data.note || null, user_id: user.id,
    }, { transaction: t });
    const team = await setTechnicians(job.id, data.technician_ids || [], t);
    await common.audit(user, 'create', 'job_order', job.id, { number, type: 'repair', odometer_in: fields.odometer_in }, t);
    if (team?.added.length) await notifyJob(job, 'assigned', { user_ids: team.added }, user, t);
    return job.id;
  });
}

/** ย้ายขั้นตอนงานซ่อม (กระดานงาน) */
function setRepairStatus(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
    await assertCanWork(job, user, t);
    if (REPAIR_CLOSED.includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
    const to = data.status;
    if (to === 'delivered') throw conflict('REPAIR_NEEDS_BILL', 'Bill and payment are required before handing the car back');
    // R-3: ปิดบิลแล้วย้ายขั้นไม่ได้ (C34 งานเพิ่ม = ใบงานใหม่) · "ซ่อมเสร็จ" ต้องผ่านปิดงาน/ออกบิล
    if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is closed; hand the car back or open a new job');
    if (to === 'ready') throw conflict('REPAIR_NEEDS_CLOSE', 'Use “Repair done · close bill” to finish the job');
    if (!REPAIR_MANUAL.includes(to)) throw bad('INVALID_STATUS', 'Unknown repair status', { field: 'status' });
    if (to === job.repair_status) return job.id;
    const from = job.repair_status;
    // R-2: เริ่มซ่อมครั้งแรกได้เมื่อลูกค้าตอบใบประเมินแล้ว (C27) และมัดจำครบหรือผู้จัดการอนุญาต (RQ-1)
    // เริ่มไปแล้ว (ย้ายกลับมาซ่อมต่อ/ซ่อมเพิ่ม) ไม่ตรวจซ้ำ — ยอดมัดจำที่ขึ้นตามรอบซ่อมเพิ่มแสดงเป็นยอดค้าง ไม่หยุดงานที่ทำอยู่
    if (to === 'repairing' && !job.started_at) await estimate.assertCanStart(job, t);
    // C79: ขั้น "รอ…" ต้องมีสิ่งที่รอจริง — ไม่งั้นรถค้างบนกระดานโดยไม่มีใครตาม
    if (to === 'awaiting_approval' && !(await JobEstimateLine.count({ where: { job_id: job.id, status: 'pending' }, transaction: t }))) {
      throw conflict('NO_PENDING_LINES', 'Add estimate lines for the customer to answer first');
    }
    if (to === 'awaiting_parts' && !(await JobEstimateLine.count({ where: { job_id: job.id, status: 'approved', line_type: ['part', 'customer_part'] }, transaction: t }))) {
      throw conflict('NO_APPROVED_PARTS', 'No approved part to wait for');
    }
    const patch = { repair_status: to, status: legacyStatus(to) };
    if (to === 'repairing' && !job.started_at) patch.started_at = new Date();
    if (from === 'repairing') await techWork.stopJob(job.id, t); // ออกจากขั้นกำลังซ่อม = หยุดจับเวลา
    await job.update(patch, { transaction: t });
    await common.audit(user, 'repair_status', 'job_order', job.id, { from, to }, t);
    return job.id;
  });
}

/** ค่าของใบรับรถเป็นข้อความที่คนอ่านได้ (บันทึกค่าเดิม → ค่าใหม่) */
async function snapshot(job, t) {
  const at = (v) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Asia/Vientiane' }).slice(0, 16) : null);
  const [v, sys, techs] = await Promise.all([
    job.vehicle_id ? Vehicle.findByPk(job.vehicle_id, { transaction: t }) : null,
    (job.system_ids || []).length ? RepairSystem.findAll({ where: { id: { [Op.in]: job.system_ids } }, order: [['id', 'ASC']], transaction: t }) : [],
    JobTechnician.findAll({ where: { job_id: job.id }, include: [{ model: User, as: 'user', attributes: ['full_name'] }], order: [['user_id', 'ASC']], transaction: t }),
  ]);
  return {
    vehicle: v ? [v.plate, v.brand, v.model].filter(Boolean).join(' ') : job.loose_items || null, odometer_in: job.odometer_in ?? null, fuel_level: job.fuel_level ?? null,
    symptom: job.symptom || null, belongings: job.belongings || null, scheduled_at: at(job.scheduled_at), promised_at: at(job.promised_at), note: job.note || null,
    systems: sys.map((x) => x.name).join(', ') || null, technicians: techs.map((x) => x.user?.full_name).join(', ') || null,
  };
}

function update(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (['completed', 'cancelled'].includes(job.status)) throw conflict('JOB_CLOSED', `Job is ${job.status}`);
    const patch = {};
    if (data.scheduled_at !== undefined) patch.scheduled_at = dateTime(data.scheduled_at, 'scheduled_at');
    if (data.note !== undefined) patch.note = data.note;
    if (data.vehicle_id !== undefined) patch.vehicle_id = data.vehicle_id || null;
    if (job.job_type === 'repair') {
      if (data.vehicle_id !== undefined) {
        const v = await Vehicle.findByPk(data.vehicle_id, { transaction: t });
        if (!v) throw bad('VEHICLE_REQUIRED', 'vehicle_id is required', { field: 'vehicle_id' });
        if (v.customer_id !== job.customer_id) throw bad('VEHICLE_NOT_CUSTOMER', 'Vehicle does not belong to this customer', { field: 'vehicle_id' });
      }
      Object.assign(patch, await repairFields(data, true, t, job.system_ids, !job.vehicle_id));
    }
    const before = await snapshot(job, t);
    const systemsChanged = patch.system_ids !== undefined && JSON.stringify([...(job.system_ids || [])].sort()) !== JSON.stringify([...patch.system_ids].sort());
    const depBefore = systemsChanged && !job.started_at ? await estimate.depositInfo(job, t) : null;
    await job.update(patch, { transaction: t });
    if (depBefore) {
      // W-4: เปลี่ยนระบบงานซ่อมแล้วมัดจำที่ต้องเก็บลดลง = เลี่ยงมัดจำได้ → เฉพาะผู้จัดการ
      const dep = await estimate.depositInfo(job, t);
      if (dep.required_thb < depBefore.required_thb && !can(user.role, 'jobs.approve')) throw forbidden('SYSTEM_CHANGE_DENIED', 'This change lowers the required deposit; a manager must do it');
      await estimate.resetWaiver(job, depBefore, dep, user, t);
    }
    // รายการ QC มาจากระบบงานซ่อม → เปลี่ยนระบบหลัง QC ผ่าน = ต้อง QC ใหม่
    if (systemsChanged) await JobCheck.update({ work_key: 'systems-changed' }, { where: { job_id: job.id, kind: 'qc', status: 'done', result: 'pass' }, transaction: t });
    const team = data.technician_ids !== undefined ? await setTechnicians(job.id, data.technician_ids, t) : null;
    if (team) await techWork.stopRemoved(job.id, team.technicians, t);
    const after = await snapshot(job, t);
    const diff = Object.keys(after).filter((k) => before[k] !== after[k]);
    await common.audit(user, 'update', 'job_order', job.id, {
      fields: Object.keys(data), before: Object.fromEntries(diff.map((k) => [k, before[k]])), after: Object.fromEntries(diff.map((k) => [k, after[k]])),
    }, t);
    if (team?.added.length && job.job_type === 'repair') await notifyJob(job, 'assigned', { user_ids: team.added }, user, t);
    return job.id;
  });
}

function start(id, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (job.job_type === 'repair') throw conflict('JOB_TYPE', 'Use repair status for repair jobs');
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
    if (job.job_type === 'repair') throw conflict('JOB_TYPE', 'Use repair status for repair jobs');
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

/** C94: ตรวจวินิจฉัยไปแล้ว ลูกค้าไม่ซ่อมก็ยังต้องจ่ายค่าตรวจ → ปิดบิลค่าตรวจ ไม่ใช่ยกเลิกงาน · ผู้จัดการยกเลิกได้ */
async function assertFeeSettled(job, user, t) {
  if (can(user.role, 'jobs.approve')) return;
  if (!(await JobEstimateLine.count({ where: { job_id: job.id, status: 'approved', is_diagnosis: true, line_total_thb: { [Op.gt]: 0 } }, transaction: t }))) return;
  const done = (await JobCheck.count({ where: { job_id: job.id, kind: 'diagnosis', status: 'done' }, transaction: t })) > 0 || await injectors.tested(job.id, t);
  if (done) throw conflict('DIAGNOSIS_FEE_DUE', 'The check was done; close the bill for its fee instead');
}

function cancel(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (!['scheduled', 'in_progress'].includes(job.status)) throw conflict('JOB_STATE', `Job is ${job.status}`);
    // R-3: ปิดบิลแล้วยกเลิกไม่ได้ ใช้คืนสินค้า/คืนเงินของบิล · เบิกอะไหล่แล้ว คืนเข้าล็อตเดิมก่อน (C36)
    if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is closed; use a sales return instead');
    if (job.job_type === 'repair') {
      await leave.assertCanLeave(job, t); // C97: ยกเลิกงาน = รถออกจากร้านเหมือนกัน
      await assertFeeSettled(job, user, t);
    }
    if (job.job_type === 'repair') { await techWork.stopJob(job.id, t); await repairClose.returnAllParts(job, user, t); }
    // C31: งานซ่อมที่มีบิลแล้ว ยกเลิกบิลด้วย — รับมัดจำแล้วต้องเลือกริบ (D17) หรือคืนเงิน เหมือนยกเลิกสั่งจอง
    if (job.job_type === 'repair' && job.order_id) {
      const order = await SalesOrder.findByPk(job.order_id, { transaction: t });
      if (order && order.status !== 'cancelled') {
        if (order.paid_thb > 0 && !can(user.role, 'sales.manage')) throw forbidden('FORBIDDEN', 'Cancelling a job with a deposit needs sales permission');
        await sales.cancelOrder(order.id, data || {}, user, t);
      }
    }
    await job.update({ status: 'cancelled', ...(job.job_type === 'repair' ? { repair_status: 'cancelled' } : {}) }, { transaction: t });
    await common.audit(user, 'cancel', 'job_order', job.id, null, t);
    return job.id;
  });
}

// A / RQ-27, RQ-28: ส่งรถคืน ไม่ซ่อม — แยกจากยกเลิก (เหตุผล, เลขไมล์ออก, ผู้ส่ง, เวลา) · รายงานนับแยกด้วย returned_at
// ใช้ได้เมื่อยังไม่มีบิลที่มีรายการอนุมัติ (ไม่มีเงินค้าง/ไม่มีอะไหล่เบิก) · มีบิล = ปิดบิล+ส่งรถตามปกติ (เช่นเก็บค่าวินิจฉัย) หรือยกเลิกงาน
const RETURN_REASONS = ['not_wanted', 'diagnosis_declined', 'repair_declined', 'other'];
function returnCar(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
    if (REPAIR_CLOSED.includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
    if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is closed; hand the car back with payment');
    if (job.order_id) {
      const order = await SalesOrder.findByPk(job.order_id, { transaction: t });
      if (order && order.status !== 'cancelled') throw conflict('RETURN_HAS_BILL', 'This job has approved work on a bill; close the bill and hand over, or cancel the job', { order_id: order.id });
    }
    if (await JobPartIssue.count({ where: { job_id: job.id }, transaction: t })) throw conflict('RETURN_HAS_PARTS', 'Parts were issued to this job; return them first');
    const unsafe = await leave.assertCanLeave(job, t); // C97
    const return_reason = common.oneOf(data.reason, RETURN_REASONS, 'reason');
    const return_note = data.note ? String(data.note).trim().slice(0, 255) || null : null;
    if (return_reason === 'other' && !return_note) throw bad('REQUIRED', 'Write the reason', { field: 'note' });
    let odometer_out = null;
    if (data.odometer_out != null && data.odometer_out !== '') {
      odometer_out = money.int(data.odometer_out, 'odometer_out', 0, 9999999);
      if (job.odometer_in != null && odometer_out < job.odometer_in) throw bad('ODOMETER_LOWER', 'Odometer out is lower than at check-in', { field: 'odometer_out', odometer_in: job.odometer_in });
    }
    // งานที่ยังรอลูกค้าตอบ: บรรทัดค้างเปลี่ยนเป็น "ไม่อนุมัติ" ไม่ได้ทำที่นี่ — คงไว้ตามจริง (ไม่มีผลต่อเงิน)
    const from = job.repair_status;
    const now = new Date();
    await job.update({ repair_status: 'cancelled', status: 'cancelled', returned_at: now, returned_by: user.id, return_reason, return_note, odometer_out }, { transaction: t });
    await common.audit(user, 'repair_return', 'job_order', job.id, { from, reason: return_reason, note: return_note, odometer_out, ...(unsafe ? { unsafe: true } : {}) }, t);
    return job.id;
  });
}

async function addPhoto(id, kind, path, user) {
  common.oneOf(kind, ['before', 'during', 'after'], 'kind');
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    await assertCanWork(job, user, t);
    const p = await JobPhoto.create({ job_id: job.id, kind, path, user_id: user.id }, { transaction: t });
    await common.audit(user, 'photo_add', 'job_order', job.id, { photo: p.id, kind }, t);
    return p;
  });
}

async function removePhoto(id, photoId, user) {
  return tx(null, async (t) => {
    const job = await lockJob(id, t);
    await assertCanWork(job, user, t);
    const p = await JobPhoto.findOne({ where: { id: photoId, job_id: job.id }, transaction: t });
    if (!p) throw notFound('Photo');
    // รูปเป็นหลักฐานสภาพรถ: ปิดบิล/จบงานแล้วลบไม่ได้
    if (job.closed_at || ['completed', 'cancelled'].includes(job.status)) throw conflict('JOB_CLOSED', 'The job is closed; photos cannot be removed');
    await p.destroy({ transaction: t });
    await common.audit(user, 'photo_remove', 'job_order', job.id, { photo: p.id, kind: p.kind }, t);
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
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, w[k] ?? null]));
  await w.update(patch);
  await common.audit(user, 'update', 'warranty', w.id, { before, after: patch });
  return w;
}

const jobInclude = (full) => [
  { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'phone', 'price_level'] },
  { model: Vehicle, as: 'vehicle' },
  { model: JobTechnician, as: 'technicians', include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] },
  { model: SalesOrder, as: 'order', attributes: ['id', 'number', 'status', 'total_thb', 'paid_thb', 'returned_thb', 'payment_term'],
    ...(full ? { include: [{ model: SalesOrderItem, as: 'items', attributes: ['id', 'item_type', 'product_id', 'service_id', 'description', 'qty', 'unit_price_thb', 'line_total_thb', 'delivered_qty', 'returned_qty', 'warranty_months', 'warranty_km'],
      include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'unit'] }, { model: ItemSerial, as: 'serials', attributes: ['id', 'serial', 'status'], separate: true, order: [['id', 'ASC']] }] }] } : {}) },
  ...(full ? [{ model: JobPhoto, as: 'photos' }, { model: Warranty, as: 'warranties' },
    { model: JobEstimateLine, as: 'estimate_lines', include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'unit'], include: [{ model: Category, as: 'category', attributes: ['id', 'track_serial'] }] }, { model: Service, as: 'service', attributes: ['id', 'code', 'pricing'] }] },
    { model: JobApproval, as: 'approvals', include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] },
    { model: User, as: 'waived_by', attributes: ['id', 'full_name'] },
    { model: User, as: 'returned_user', attributes: ['id', 'full_name'] },
    { model: JobPartIssue, as: 'part_issues', include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }, { model: Warehouse, as: 'warehouse', attributes: ['id', 'name'] }] }] : []),
];

/** R-5 RQ-19: งานซ่อมที่เริ่มแล้วแต่ยังไม่ปิดบิล — ช่างคนอื่น (ไม่ได้อยู่ในงาน) เปิดดูได้เพื่อทำ QC (ช่างไม่เห็นราคาอยู่แล้ว) */
const inQcPhase = (job) => job.job_type === 'repair' && !!job.started_at && !job.closed_at && !['delivered', 'cancelled'].includes(job.repair_status);
const QC_PHASE_WHERE = { job_type: 'repair', started_at: { [Op.ne]: null }, closed_at: null, repair_status: { [Op.notIn]: ['delivered', 'cancelled'] } };

async function get(id, user) {
  const job = await JobOrder.findByPk(id, { include: jobInclude(true) });
  if (!job) throw notFound('Job order');
  if (!can(user.role, 'jobs.view') && !job.technicians.some((x) => x.user_id === user.id) && !inQcPhase(job)) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
  if (job.job_type === 'repair') {
    for (const [k, v] of Object.entries(await estimate.meta(job))) job.setDataValue(k, v);
    job.setDataValue('vehicle_warranties', await repairClose.vehicleWarranties(job));
    // คงเหลือในคลังของอะไหล่ในใบประเมิน (หน้าเบิก) — จำนวนอย่างเดียว ไม่มีต้นทุน
    const pids = [...new Set(job.estimate_lines.filter((l) => l.product_id).map((l) => l.product_id))];
    const onHand = {};
    if (pids.length) {
      const rows = await StockLot.findAll({ where: { product_id: { [Op.in]: pids } }, attributes: ['product_id', [StockLot.sequelize.fn('SUM', StockLot.sequelize.col('qty_remaining')), 'qty']], group: ['product_id'], raw: true });
      for (const r of rows) onHand[r.product_id] = Number(r.qty) || 0;
    }
    job.setDataValue('parts_on_hand', onHand);
    // R-5: ใบตรวจรถ / QC + สถานะ QC (ปุ่มปิดบิลบอกเหตุผล)
    const c = await require('./checkService').forJob(job);
    job.setDataValue('checks', c.checks);
    job.setDataValue('qc', c.qc);
    // W-1…W-3: รออะไรอยู่, บันทึกของช่าง, คำขอเบิก + สถานะอะไหล่ต่อบรรทัด
    const flow = require('./repairFlowService');
    const parts = require('./partRequestService');
    const [states, notes, reqs, logs, test] = await Promise.all([require('./checkService').boardStates([job]), flow.notesOf(job.id), parts.forJob(job.id), techWork.logsOf(job.id), techWork.testState(job)]);
    // T-1/T-3 หน้างานช่าง: เวลาที่จับ, ผลทดสอบล่าสุด, เวลา server (นาฬิกามือถือไม่ตรงก็นับถูก)
    job.setDataValue('work_logs', logs);
    job.setDataValue('test', test);
    job.setDataValue('server_time', new Date());
    job.setDataValue('attention', (await flow.attention([job], states)).get(job.id) || []);
    job.setDataValue('notes', notes);
    const unsafe = flow.unsafeOf(notes, job.estimate_lines, c.qc?.state === 'pass');
    job.setDataValue('unsafe', unsafe);
    job.setDataValue('handover', await leave.forJob(job, unsafe));
    job.setDataValue('injectors', await injectors.forJob(job.id));
    job.setDataValue('part_requests', reqs);
    for (const l of job.estimate_lines) l.setDataValue('part_status', parts.lineStatus(l, job.part_issues, reqs, !!job.closed_at));
  }
  return job;
}

async function list(query, user) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.job_type) where.job_type = common.oneOf(query.job_type, ['install', 'repair'], 'job_type');
  if (query.repair_status) where.repair_status = { [Op.in]: String(query.repair_status).split(',') };
  // งานซ่อมที่ยังอยู่ในร้าน (ยังไม่ส่งรถ/ไม่ยกเลิก)
  if (query.open === '1') where.repair_status = { [Op.in]: REPAIR_MANUAL };
  // เกินกำหนด: ผ่านวันนัดแล้ว (ก่อนวันนี้) แต่ยังไม่จบ/ไม่ยกเลิก
  if (query.overdue === '1') {
    where.status = { [Op.in]: ['scheduled', 'in_progress'] };
    where.scheduled_at = { [Op.lt]: `${money.today()} 00:00:00` };
    where.job_type = 'install'; // งานซ่อม scheduled_at = เวลารับรถ ไม่ใช่วันนัด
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
    const own = { id: { [Op.in]: mine.map((x) => x.job_id) } };
    // ช่างดูกระดานงานซ่อม: งานตัวเอง + งานคนอื่นที่รอ QC (RQ-19) · ผู้จัดการกรองตามช่าง = งานของช่างคนนั้นเท่านั้น
    if (!can(user.role, 'jobs.view') && query.job_type === 'repair') where[Op.and] = [{ [Op.or]: [own, QC_PHASE_WHERE] }];
    else Object.assign(where, own);
  }
  const { rows, count } = await JobOrder.findAndCountAll({
    where, limit, offset, distinct: true, include: jobInclude(false),
    order: [['scheduled_at', query.sort === 'asc' ? 'ASC' : 'DESC'], ['id', 'DESC']],
  });
  // งานซ่อม: รถคันนี้มีประกันอื่นที่ยังไม่หมด (ตามวันที่) → ป้าย "ໃນປະກັນ" บนกระดาน
  const vIds = [...new Set(rows.filter((r) => r.job_type === 'repair' && r.vehicle_id).map((r) => r.vehicle_id))];
  if (vIds.length) {
    // R-3: ดูทั้งวันและ กม. (C37) เทียบเลขไมล์ตอนรับรถของงานนั้น
    const ws = await Warranty.findAll({ where: { vehicle_id: { [Op.in]: vIds }, [Op.or]: [{ end_date: null }, { end_date: { [Op.gte]: money.today() } }] }, attributes: ['vehicle_id', 'job_id', 'end_date', 'end_km'], raw: true });
    for (const r of rows) r.setDataValue('active_warranty', ws.some((w) => w.vehicle_id === r.vehicle_id && w.job_id !== r.id && repairClose.warrantyActive(w, r.odometer_in)));
  }
  // R-5 RQ-21: ป้าย QC บนกระดาน (ไม่เพิ่มคอลัมน์) pending|draft|fail|pass|stale
  const qc = await require('./checkService').boardStates(rows);
  for (const r of rows) if (qc.has(r.id)) r.setDataValue('qc_state', qc.get(r.id));
  await require('./myTurnService').mark(rows, user, qc); // รออะไรอยู่ · ถึงคิวใคร · งานที่กำลังจับเวลา
  return { rows, count, page, limit };
}

async function warranties(query) {
  const where = {};
  if (query.customer_id) where.customer_id = query.customer_id;
  if (query.vehicle_id) where.vehicle_id = query.vehicle_id;
  if (query.active === '1') where[Op.or] = [{ end_date: null }, { end_date: { [Op.gte]: money.today() } }];
  return Warranty.findAll({
    where, order: [['end_date', 'DESC']], limit: 500,
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'name', 'phone'] }, { model: Vehicle, as: 'vehicle' },
      { model: JobOrder, as: 'job', attributes: ['id', 'number'] },
    ],
  });
}

module.exports = { setShares, create, createRepair, setRepairStatus, REPAIR_MANUAL, RETURN_REASONS, returnCar, update, start, complete, cancel, addPhoto, removePhoto, updateWarranty, get, list, warranties };
