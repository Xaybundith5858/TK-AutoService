// ใบงานติดตั้ง (job_type = install) แบบใหม่ — docs/INSTALL_JOB_FLOW.md · กฎ C98–C107
// ขั้นงาน: scheduled (จองอะไหล่) → in_progress ⇄ paused → [qc] → ready → delivered | cancelled
// เงิน/stock: จอง = ยังอยู่ในคลัง (job_reservations) · ใช้จริง = ออกจากคลัง (install_issue, install_part_uses)
//            ส่งมอบ = รายได้+ต้นทุน (deliverInner จากล็อตที่ใช้ เหมือนงานซ่อม R-3) + รับเงิน + เริ่มประกัน
const {
  Op, sequelize, tx, JobOrder, JobTechnician, JobReservation, InstallPartUse, JobPhoto, JobCheck, JobCheckResult,
  SalesOrderItem, Service, Product, StockLot, StockMovement, StockAdjustment, StockAdjustmentItem, Warranty, AuditLog, User,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');

const OPEN = ['scheduled', 'in_progress', 'paused', 'qc', 'ready'];
const WORKING = ['in_progress', 'paused'];
const LEGACY = { scheduled: 'scheduled', in_progress: 'in_progress', paused: 'in_progress', qc: 'in_progress', ready: 'in_progress', delivered: 'completed', cancelled: 'cancelled' };
const PAUSE_REASONS = ['waiting_parts', 'wrong_part', 'customer_decision', 'other'];
const SELECT = { type: sequelize.QueryTypes.SELECT };

const jobRef = (job) => ({ type: 'job_order', id: job.id, no: job.number });
const statusOf = (job) => job.install_status || LEGACY_TO_INSTALL[job.status] || 'scheduled';
const LEGACY_TO_INSTALL = { scheduled: 'scheduled', in_progress: 'in_progress', completed: 'delivered', cancelled: 'cancelled' };

async function lockInstall(id, t, { open = true } = {}) {
  const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  if (job.job_type !== 'install') throw conflict('JOB_TYPE', 'Not an installation job');
  if (!job.install_status) job.install_status = statusOf(job);
  if (open && !OPEN.includes(job.install_status)) throw conflict('JOB_CLOSED', `Job is ${job.install_status}`);
  return job;
}

async function setStatus(job, to, patch, t) {
  await job.update({ install_status: to, status: LEGACY[to], ...patch }, { transaction: t });
}

const assigned = async (job, user, t) => (await JobTechnician.count({ where: { job_id: job.id, user_id: user.id }, transaction: t })) > 0;

/** C104: เริ่ม/พัก/ใช้อะไหล่/ติดตั้งเสร็จ = ช่างที่ได้รับงาน หรือผู้จัดการ/เจ้าของ (jobs.approve) · ฝ่ายขายทำแทนช่างไม่ได้ */
async function assertTech(job, user, t) {
  if (can(user.role, 'jobs.approve')) return;
  if (!can(user.role, 'jobs.work')) throw forbidden('TECH_ONLY', 'Only the technician on this job (or a manager) can do this');
  if (!(await assigned(job, user, t))) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
}

/** บรรทัดสินค้าของบิล · need = ที่ต้องติดตั้ง (บรรทัดที่ส่งของจากหน้าบิลไปแล้วแบบเดิม ไม่นับ) */
async function productItems(job, t, lock = false) {
  if (!job.order_id) return [];
  const rows = await SalesOrderItem.findAll({ where: { order_id: job.order_id, item_type: 'product' }, order: [['id', 'ASC']], transaction: t, ...(lock ? { lock: t.LOCK.UPDATE } : {}) });
  for (const r of rows) r.need = Math.max(r.qty - r.delivered_qty, 0);
  return rows;
}

/** ใช้จริงสุทธิต่อบรรทัดบิล { qty, cost } */
async function usedMap(jobId, t) {
  const rows = await InstallPartUse.findAll({ where: { job_id: jobId }, transaction: t });
  const by = new Map();
  for (const r of rows) {
    const x = by.get(r.order_item_id) || { qty: 0, cost: 0 };
    x.qty += r.qty; x.cost += r.qty * r.unit_cost_thb;
    by.set(r.order_item_id, x);
  }
  return by;
}

/** ล็อตที่ใช้สุทธิของบรรทัด เรียงล็อตที่ใช้ล่าสุดก่อน (คืนแบบเข้าหลังออกก่อน) */
async function netLots(job, itemId, t) {
  const rows = await InstallPartUse.findAll({ where: { job_id: job.id, order_item_id: itemId }, order: [['id', 'ASC']], transaction: t });
  const by = new Map();
  for (const r of rows) {
    const x = by.get(r.lot_id) || { lot_id: r.lot_id, warehouse_id: r.warehouse_id, qty: 0, last: 0 };
    x.qty += r.qty;
    if (r.qty > 0) x.last = r.id;
    by.set(r.lot_id, x);
  }
  return [...by.values()].filter((x) => x.qty > 0).sort((a, b) => b.last - a.last);
}

/**
 * อ่านยอดล่าสุดจริง (FOR SHARE = current read) ไม่ใช่ snapshot ของ transaction — ใช้หลังล็อกแถวสินค้าแล้วเท่านั้น
 * (REPEATABLE READ: SELECT ธรรมดาเห็นข้อมูลตั้งแต่ก่อนรอล็อก → สองใบงานจองของชิ้นเดียวกันได้ทั้งคู่)
 */
async function onHandNow(productId, warehouseId, t) {
  const [r] = await sequelize.query('SELECT COALESCE(SUM(qty_remaining), 0) n FROM stock_lots WHERE product_id = :p AND warehouse_id = :w FOR SHARE',
    { replacements: { p: productId, w: warehouseId }, ...SELECT, transaction: t });
  return Number(r.n) || 0;
}

/** ยอดจองของสินค้านี้ในคลังนี้ ของใบงานติดตั้งที่ยังเปิด ยกเว้นแถวจอง exceptId */
async function reservedQty(productId, warehouseId, t, { exceptId = 0, exceptJob = 0 } = {}) {
  const [r] = await sequelize.query(`SELECT COALESCE(SUM(r.qty), 0) n FROM job_reservations r JOIN job_orders j ON j.id = r.job_id
    WHERE r.product_id = :p AND r.warehouse_id = :w AND r.id <> :x AND r.job_id <> :j AND j.install_status IN (:open) FOR SHARE`,
  { replacements: { p: productId, w: warehouseId, x: exceptId, j: exceptJob, open: OPEN }, ...SELECT, transaction: t });
  return Number(r.n) || 0;
}

async function warehouseOf(job, t) {
  const order = job.order_id ? await require('../models').SalesOrder.findByPk(job.order_id, { attributes: ['warehouse_id'], transaction: t }) : null;
  return order?.warehouse_id || stock.defaultWarehouseId(t);
}

/**
 * C99 จอง/ปล่อยอะไหล่ให้ตรงกับที่ต้องใช้: ต้องการ = need − ใช้แล้ว · จองเพิ่มได้ไม่เกิน คงเหลือ − ที่ใบงานอื่นจองไว้
 * ล็อกแถวสินค้าก่อนอ่านยอด → สองใบงานจองพร้อมกันไม่เกินของจริง · คืน [{ order_item_id, short }]
 */
async function reserve(job, user, t, { release = false } = {}) {
  const items = await productItems(job, t);
  const used = await usedMap(job.id, t);
  const warehouse_id = await warehouseOf(job, t);
  const changes = [];
  const shortList = [];
  for (const it of items) {
    let row = await JobReservation.findOne({ where: { order_item_id: it.id }, transaction: t, lock: t.LOCK.UPDATE });
    const want = release ? 0 : Math.max(it.need - (used.get(it.id)?.qty || 0), 0);
    const have = row?.qty || 0;
    // ยอดจองต้องไม่เกินของที่มีจริง (ขายหน้าร้านได้เมื่อปิด reserve_blocks_sale / ตัดเสีย / โอนคลัง) → ตรวจทุกครั้งที่จอง
    let next = Math.min(have, want);
    if (want > 0) {
      await Product.findByPk(it.product_id, { transaction: t, lock: t.LOCK.UPDATE });
      const onHand = await onHandNow(it.product_id, warehouse_id, t);
      const free = onHand - (await reservedQty(it.product_id, warehouse_id, t, { exceptId: row?.id || 0 }));
      next = Math.max(0, Math.min(want, free));
    }
    if (next !== have) {
      if (row) await row.update({ qty: next }, { transaction: t });
      else row = await JobReservation.create({ job_id: job.id, order_item_id: it.id, product_id: it.product_id, warehouse_id, qty: next }, { transaction: t });
      changes.push({ item: it.id, description: it.description, from: have, to: next });
    }
    if (want > next) shortList.push({ order_item_id: it.id, product_id: it.product_id, description: it.description, short: want - next });
  }
  if (changes.length) await common.audit(user, release ? 'release' : 'reserve', 'job_order', job.id, { changes }, t);
  return shortList;
}

/** ปล่อยยอดจองที่เหลือทั้งหมดของงาน (ติดตั้งเสร็จ / ยกเลิก / ส่งมอบ) */
const releaseAll = (job, user, t) => reserve(job, user, t, { release: true });

/** C99 ส่งของ/ขายหน้าร้าน: ของที่จองให้ใบงานติดตั้งอื่น ขายไม่ได้ (ค่าตั้ง reserve_blocks_sale) */
async function assertSellable(order, lines, warehouseId, t) {
  if (!(await common.getSettings(t)).reserve_blocks_sale) return;
  const own = await JobOrder.findAll({ where: { order_id: order.id, job_type: 'install' }, attributes: ['id'], transaction: t });
  const exceptJob = own[0]?.id || 0;
  const need = new Map();
  for (const { item, qty } of lines) if (item.item_type === 'product') need.set(item.product_id, (need.get(item.product_id) || 0) + qty);
  for (const [pid, qty] of need) {
    await Product.findByPk(pid, { transaction: t, lock: t.LOCK.UPDATE });
    const reserved = await reservedQty(pid, warehouseId, t, { exceptJob });
    if (!reserved) continue;
    const onHand = await onHandNow(pid, warehouseId, t);
    if (onHand - reserved < qty) {
      const p = await Product.findByPk(pid, { attributes: ['sku', 'name'], transaction: t });
      const jobs = await sequelize.query(`SELECT DISTINCT j.number FROM job_reservations r JOIN job_orders j ON j.id = r.job_id
        WHERE r.product_id = :p AND r.warehouse_id = :w AND r.qty > 0 AND j.install_status IN (:open) AND j.id <> :j`,
      { replacements: { p: pid, w: warehouseId, open: OPEN, j: exceptJob }, ...SELECT, transaction: t });
      throw conflict('STOCK_RESERVED', `${p?.sku}: ${reserved} reserved for installation jobs; only ${Math.max(onHand - reserved, 0)} free`, {
        product_id: pid, sku: p?.sku, name: p?.name, need: qty, available: Math.max(onHand - reserved, 0), reserved, jobs: jobs.map((x) => x.number),
      });
    }
  }
}

/** ใช้อะไหล่ qty ชิ้นของบรรทัด: ตัด FIFO ออกจากคลัง (install_issue) จากยอดที่จองไว้ */
async function issue(job, it, qty, user, t) {
  const warehouse_id = await warehouseOf(job, t);
  const find = () => JobReservation.findOne({ where: { order_item_id: it.id }, transaction: t, lock: t.LOCK.UPDATE });
  let res = await find();
  if ((res?.qty || 0) < qty) { await reserve(job, user, t); res = await find(); }
  if ((res?.qty || 0) < qty) throw conflict('PARTS_SHORT', `Only ${res?.qty || 0} reserved for ${it.description}`, { order_item_id: it.id, reserved: res?.qty || 0, need: qty });
  const r = await stock.consumeFifo({ product_id: it.product_id, warehouse_id, qty, type: 'install_issue', ref: jobRef(job), user }, t);
  for (const p of r.parts) {
    await InstallPartUse.create({ job_id: job.id, order_item_id: it.id, product_id: it.product_id, warehouse_id, lot_id: p.lot_id, qty: p.qty, unit_cost_thb: p.unit_cost_thb, user_id: user.id }, { transaction: t });
  }
  await res.update({ qty: res.qty - qty }, { transaction: t });
  return r.cost_thb;
}

/** คืนของที่ใช้ qty ชิ้นเข้าล็อตเดิม ต้นทุนเดิม (install_return) · log = บันทึก install_part_uses (−) */
async function giveBack(job, it, qty, user, t, { note, log = true } = {}) {
  let rest = qty;
  const lots = [];
  for (const x of await netLots(job, it.id, t)) {
    if (rest === 0) break;
    const take = Math.min(rest, x.qty);
    const lot = await StockLot.findByPk(x.lot_id, { transaction: t, lock: t.LOCK.UPDATE });
    lot.qty_remaining += take;
    await lot.save({ transaction: t });
    const ref = jobRef(job);
    await StockMovement.create({
      product_id: it.product_id, warehouse_id: lot.warehouse_id, lot_id: lot.id, type: 'install_return', qty: take, unit_cost_thb: lot.unit_cost_thb,
      ref_type: ref.type, ref_id: ref.id, ref_no: ref.no, user_id: user.id, note,
    }, { transaction: t });
    if (log) await InstallPartUse.create({ job_id: job.id, order_item_id: it.id, product_id: it.product_id, warehouse_id: lot.warehouse_id, lot_id: lot.id, qty: -take, unit_cost_thb: lot.unit_cost_thb, note, user_id: user.id }, { transaction: t });
    lots.push({ lot_id: lot.id, qty: take });
    rest -= take;
  }
  if (rest > 0) throw conflict('OVER_RETURN', `Only ${qty - rest} used`, { max: qty - rest });
  return lots;
}

/**
 * C100 ตั้งจำนวนที่ใช้จริงของบรรทัด (ค่าสุดท้าย ไม่ใช่บวกเพิ่ม → กดซ้ำไม่ตัดซ้ำ)
 * เพิ่ม = ตัดจากยอดจอง · ลด = แก้ที่บันทึกผิด คืนเข้าล็อตเดิม — ของที่ติดตั้งไปแล้วไม่คืนเอง ต้องเป็นคลัง/ผู้จัดการ (C101)
 */
async function applyUse(job, it, usedQty, user, t, used) {
  const current = used.get(it.id)?.qty || 0;
  const target = money.int(usedQty, 'used_qty', 0, it.need);
  if (target === current) return null;
  if (target > current) {
    await issue(job, it, target - current, user, t);
  } else {
    if (!can(user.role, 'jobs.approve') && !can(user.role, 'stock.manage')) throw forbidden('RETURN_NEEDS_STORE', 'Only the store or a manager can take a used part back');
    await giveBack(job, it, current - target, user, t, { note: 'correction' });
    await reserve(job, user, t);
  }
  return { item: it.id, description: it.description, from: current, to: target };
}

function setUse(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (!can(user.role, 'stock.manage')) await assertTech(job, user, t); // คลังจ่าย/รับคืนอะไหล่ของงานได้
    if (!WORKING.includes(job.install_status)) throw conflict('INSTALL_NOT_STARTED', 'Start the job first');
    const items = await productItems(job, t, true);
    const it = items.find((x) => x.id === money.int(data.order_item_id, 'order_item_id', 1));
    if (!it) throw bad('INVALID_ORDER_ITEM', 'Not a part of this job');
    const ch = await applyUse(job, it, data.used_qty, user, t, await usedMap(job.id, t));
    if (ch) await common.audit(user, 'install_use', 'job_order', job.id, ch, t);
    return job.id;
  });
}

/** C99/C105 เริ่มงาน: ต้องจองอะไหล่ครบและของอยู่ในคลังจริง */
function start(id, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    await assertTech(job, user, t);
    if (job.install_status !== 'scheduled') throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    const short = await reserve(job, user, t);
    if (short.length) throw conflict('PARTS_SHORT', 'Some parts are not in stock yet', { short });
    await setStatus(job, 'in_progress', { started_at: new Date() }, t);
    await common.audit(user, 'start', 'job_order', job.id, null, t);
    return job.id;
  });
}

function pause(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    await assertTech(job, user, t);
    if (job.install_status !== 'in_progress') throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    const reason = common.oneOf(data.reason, PAUSE_REASONS, 'reason');
    const note = data.note == null ? '' : String(data.note).trim().slice(0, 255);
    if (reason === 'other' && !note) throw bad('REQUIRED', 'Write the reason', { field: 'note' });
    await setStatus(job, 'paused', { paused_at: new Date(), pause_reason: reason, pause_note: note || null }, t);
    await common.audit(user, 'pause', 'job_order', job.id, { reason, note: note || undefined }, t);
    return job.id;
  });
}

function resume(id, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    await assertTech(job, user, t);
    if (job.install_status !== 'paused') throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    const minutes = job.paused_at ? Math.round((Date.now() - new Date(job.paused_at).getTime()) / 60000) : null;
    await setStatus(job, 'in_progress', { paused_at: null }, t);
    await common.audit(user, 'resume', 'job_order', job.id, { reason: job.pause_reason, minutes }, t);
    return job.id;
  });
}

/** บริการในบิลของงาน (พร้อมค่าตั้ง QC/รูป) */
async function serviceItems(job, t) {
  if (!job.order_id) return [];
  return SalesOrderItem.findAll({ where: { order_id: job.order_id, item_type: 'service' }, include: [{ model: Service, as: 'service' }], order: [['id', 'ASC']], transaction: t });
}
const qcNeeded = (svc) => svc.filter((s) => s.service?.qc_required && s.qty > 0);

/**
 * C100/C102/C103 ติดตั้งเสร็จ: ยืนยันจำนวนที่ใช้จริงทุกบรรทัด (ไม่ส่ง = ใช้ตามที่ต้องติดตั้ง) → ปล่อยยอดจองที่เหลือ
 * บิลแก้จำนวนสินค้าเป็นที่ใช้จริง (ไม่ได้ใช้ = ไม่คิดเงิน เหมือนงานซ่อม RQ-11) · บริการที่ต้องมีรูป = ต้องมีรูปหลังติดตั้ง
 * บริการที่ต้อง QC → รอ QC · ไม่มี → พร้อมส่งมอบ
 */
function complete(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    await assertTech(job, user, t);
    if (job.install_status === 'scheduled' || !job.started_at) throw conflict('INSTALL_NOT_STARTED', 'Start the job first');
    if (job.install_status === 'paused') throw conflict('JOB_PAUSED', 'Resume the job first');
    if (job.install_status !== 'in_progress') throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    const svc = await serviceItems(job, t);
    if (svc.some((s) => s.service?.after_photo_required && s.qty > 0) && !(await JobPhoto.count({ where: { job_id: job.id, kind: 'after' }, transaction: t }))) {
      throw conflict('AFTER_PHOTO_REQUIRED', 'Add a photo after installation first');
    }
    const items = await productItems(job, t, true);
    const input = new Map();
    if (data.uses != null) {
      if (!Array.isArray(data.uses)) throw bad('INVALID_VALUE', 'uses must be an array', { field: 'uses' });
      for (const [i, u] of data.uses.entries()) {
        const itemId = money.int(u?.order_item_id, `uses[${i}].order_item_id`, 1);
        if (!items.some((x) => x.id === itemId) || input.has(itemId)) throw bad('INVALID_ORDER_ITEM', `uses[${i}] is not a part of this job`);
        input.set(itemId, u.used_qty);
      }
    }
    const used = await usedMap(job.id, t);
    const changes = [];
    for (const it of items) {
      const target = input.has(it.id) ? input.get(it.id) : it.need;
      const ch = await applyUse(job, it, target, user, t, used);
      if (ch) changes.push(ch);
    }
    await releaseAll(job, user, t);
    // บิล = ที่ใช้จริง (ส่งของจากหน้าบิลไปแล้วแบบเดิม นับรวม)
    const final = await usedMap(job.id, t);
    const billed = [];
    for (const it of items) {
      const qty = it.delivered_qty + (final.get(it.id)?.qty || 0);
      const was = it.qty;
      if (qty === was) continue;
      const gross = qty * it.unit_price_thb;
      await it.update({ qty, discount_thb: Math.min(it.discount_thb, gross), line_total_thb: gross - Math.min(it.discount_thb, gross) }, { transaction: t });
      billed.push({ item: it.id, description: it.description, from: was, to: qty });
    }
    let total = null;
    if (billed.length) {
      const sales = require('./salesService');
      total = await sales.recalcOrder(await sales.lockOrder(job.order_id, t), t);
    }
    const now = new Date();
    const to = qcNeeded(svc).length ? 'qc' : 'ready';
    await setStatus(job, to, { completed_at: now, ...(to === 'ready' ? { ready_at: now } : {}) }, t);
    await common.audit(user, 'complete', 'job_order', job.id, { uses: changes, bill: billed.length ? billed : undefined, total_thb: total ?? undefined, next: to }, t);
    return job.id;
  });
}

// ---------- QC (C102) ใช้ตาราง job_checks / job_check_results เดิม ----------
// C110: ใบ QC = ข้อทั่วไป + ข้อของประเภทงานของบริการที่ต้อง QC (ไม่ซ้ำ) · บริการที่ยังไม่ผูกประเภท = 1 ข้อต่อบริการ (แบบเดิม)
// รอบก่อนไม่ผ่าน → คัดลอกข้อที่ผ่าน/N/A (RQ-20 เหมือนงานซ่อม) ตรวจซ้ำเฉพาะข้อที่ไม่ผ่าน
async function workedOn(job, user, t) {
  if (await InstallPartUse.count({ where: { job_id: job.id, user_id: user.id }, transaction: t })) return true;
  return (await AuditLog.count({ where: { entity: 'job_order', entity_id: job.id, user_id: user.id, action: { [Op.in]: ['start', 'complete', 'install_use', 'pause', 'resume'] } }, transaction: t })) > 0;
}

/** QC = ผู้จัดการ/เจ้าของ หรือช่างที่ไม่ได้ทำงานนี้ (ค่าตั้ง qc_self_check เดิม) */
async function assertCanQc(job, user, t) {
  if (can(user.role, 'jobs.approve')) return;
  if (!can(user.role, 'jobs.work')) throw forbidden('FORBIDDEN', 'Only a manager or a technician can do QC');
  if (!(await common.getSettings(t)).qc_self_check && ((await assigned(job, user, t)) || (await workedOn(job, user, t)))) {
    throw forbidden('QC_SELF_CHECK', 'A technician on this job cannot QC their own work');
  }
}

function startQc(id, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (job.install_status !== 'qc') throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    await assertCanQc(job, user, t);
    const draft = await JobCheck.findOne({ where: { job_id: job.id, kind: 'qc', status: 'draft' }, transaction: t });
    if (draft) return job.id; // กดซ้ำ = ใบเดิม
    const round = ((await JobCheck.max('round', { where: { job_id: job.id, kind: 'qc' }, transaction: t })) || 0) + 1;
    const c = await JobCheck.create({ job_id: job.id, kind: 'qc', round, inspector_id: user.id }, { transaction: t });
    const svc = qcNeeded(await serviceItems(job, t));
    const checks = require('./checkService');
    const sys = [...new Set(svc.map((s) => s.service?.repair_system_id).filter(Boolean))];
    const items = sys.length ? await checks.qcItemsFor(sys, t) : [];
    const prev = round > 1 ? await JobCheck.findOne({ where: { job_id: job.id, kind: 'qc', status: 'done' }, order: [['round', 'DESC']], transaction: t }) : null;
    const carry = new Map();
    if (prev?.result === 'fail') {
      for (const r of await JobCheckResult.findAll({ where: { check_id: prev.id }, transaction: t })) if (['pass', 'na'].includes(r.status)) carry.set(r.item_id ? `i${r.item_id}` : `n${r.name}`, r);
    }
    const rows = [...items.map((it) => checks.snap(it)), ...svc.filter((s) => !s.service?.repair_system_id).map((s) => ({ item_id: null, name: s.description.slice(0, 150), is_required: true }))];
    await JobCheckResult.bulkCreate(rows.map((r, i) => {
      const p = carry.get(r.item_id ? `i${r.item_id}` : `n${r.name}`);
      return { ...r, check_id: c.id, sort: (i + 1) * 10, status: p ? p.status : null, note: p ? p.note : null, copied: !!p };
    }), { transaction: t });
    await common.audit(user, 'qc_start', 'job_order', job.id, { round }, t);
    return job.id;
  });
}

/** ปิด QC: ทุกข้อต้องตอบ · ไม่ผ่านต้องบอกเหตุผล → กลับไปให้ช่างแก้ (in_progress) · ผ่าน → พร้อมส่งมอบ */
function finishQc(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (job.install_status !== 'qc') throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    await assertCanQc(job, user, t);
    const c = await JobCheck.findOne({ where: { job_id: job.id, kind: 'qc', status: 'draft' }, transaction: t, lock: t.LOCK.UPDATE });
    if (!c) throw conflict('QC_NOT_STARTED', 'Start QC first');
    const rows = await JobCheckResult.findAll({ where: { check_id: c.id }, order: [['sort', 'ASC']], transaction: t });
    if (data.results != null && !Array.isArray(data.results)) throw bad('INVALID_VALUE', 'results must be an array', { field: 'results' });
    const input = new Map((data.results || []).map((r) => [Number(r?.id), r]));
    for (const id of input.keys()) if (!rows.some((r) => r.id === id)) throw bad('INVALID_LINE', 'A result is not in this QC', { field: 'results', id });
    // C109 ส่งเฉพาะข้อที่ตอบ · ไม่ส่ง = คงค่าเดิม (ข้อที่คัดลอกจากรอบก่อน) · status ว่าง = ยังไม่ตอบ
    for (const r of rows) {
      const x = input.get(r.id);
      if (!x) continue;
      const status = x.status == null || x.status === '' ? null : common.oneOf(x.status, ['pass', 'fail', 'na'], 'status');
      const note = x.note == null ? null : String(x.note).trim().slice(0, 255) || null;
      if (status !== r.status || note !== r.note) await r.update({ status, note, copied: false }, { transaction: t });
    }
    const result = require('./checkService').qcVerdict(rows, { fail: 'QC_FAIL_REASON' });
    const failed = rows.filter((r) => r.status === 'fail').length;
    const now = new Date();
    await c.update({ status: 'done', result, done_at: now, inspector_id: user.id, note: data.note ? String(data.note).slice(0, 500) : null }, { transaction: t });
    if (result === 'pass') await setStatus(job, 'ready', { ready_at: now }, t);
    else await setStatus(job, 'in_progress', { completed_at: null }, t);
    await common.audit(user, 'qc_finish', 'job_order', job.id, { round: c.round, result, failed }, t);
    return job.id;
  });
}

/** ฝ่ายขายตรวจแล้วไม่ถูก → ส่งกลับให้ช่าง (ต้องบอกเหตุผล) */
function sendBack(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (!['qc', 'ready'].includes(job.install_status)) throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    const reason = data.reason == null ? '' : String(data.reason).trim().slice(0, 255);
    if (!reason) throw bad('REQUIRED', 'Write what needs fixing', { field: 'reason' });
    const from = job.install_status;
    await setStatus(job, 'in_progress', { completed_at: null, ready_at: null }, t);
    await common.audit(user, 'send_back', 'job_order', job.id, { from, reason }, t);
    return job.id;
  });
}

/** C106 ผู้จัดการอนุญาตส่งมอบค้างจ่าย (ยอดค้าง ณ ตอนนี้) · ไม่เปลี่ยนเงินที่รับจริง · ยอดค้างเพิ่มภายหลัง = ต้องอนุญาตใหม่ */
function approveUnpaid(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (job.install_status !== 'ready') throw conflict('INSTALL_NOT_READY', 'The job is not ready for handover');
    const reason = data.reason == null ? '' : String(data.reason).trim().slice(0, 255);
    if (!reason) throw bad('REQUIRED', 'Write the reason', { field: 'reason' });
    const sales = require('./salesService');
    const order = await sales.lockOrder(job.order_id, t);
    const balance = sales.balanceOf(order);
    if (balance <= 0) throw conflict('NOTHING_DUE', 'Nothing is left to pay');
    await job.update({ unpaid_approved_by: user.id, unpaid_approved_at: new Date(), unpaid_reason: reason, unpaid_amount_thb: balance }, { transaction: t });
    await common.audit(user, 'unpaid_approve', 'job_order', job.id, { order: order.number, balance_thb: balance, reason }, t);
    return job.id;
  });
}

/**
 * C106/C107 ส่งมอบรถ: ต้องพร้อมส่ง (QC ผ่านถ้ากำหนด) · รับเงินให้ครบ หรือผู้จัดการอนุญาตค้างไว้ไม่เกินยอดที่อนุญาต
 * ของที่ช่างใช้ → ขาย (คืนเข้าล็อตเดิมแล้วส่งมอบจากล็อตนั้น ต้นทุนเท่าตอนใช้ ไม่ตัดซ้ำ) · ประกันเริ่มวันส่งมอบ
 */
async function handover(jobId, data, user) {
  const sales = require('./salesService');
  const ref = sales.clientRef(data.client_ref);
  // กดซ้ำ/เน็ตหลุด: client_ref เดิมของการส่งมอบที่สำเร็จแล้ว = ผลเดิม (ส่งมอบค้างจ่ายไม่มีใบรับเงินให้ once() หา)
  if (ref) {
    const prev = await AuditLog.findAll({ where: { entity: 'job_order', entity_id: Number(jobId), action: 'handover' }, attributes: ['detail'] });
    if (prev.some((x) => x.detail?.client_ref === ref)) return Number(jobId);
  }
  return sales.once(ref, async (p) => {
    const job = await JobOrder.findOne({ where: { order_id: p.order_id } });
    if (!job || job.id !== Number(jobId)) throw conflict('DUPLICATE_REF', 'client_ref already used for another order');
    return job.id;
  }, () => tx(null, async (t) => {
    const job = await lockInstall(jobId, t);
    if (job.install_status === 'qc') throw conflict('INSTALL_QC_REQUIRED', 'QC has not passed yet');
    if (job.install_status !== 'ready') throw conflict('INSTALL_NOT_READY', 'The job is not ready for handover');
    const order = await sales.lockOrder(job.order_id, t);
    if (!['open', 'partial'].includes(order.status) && order.status !== 'delivered') throw conflict('ORDER_CLOSED', `Order is ${order.status}`);
    const today = money.today();
    let paid = 0; let refunded = 0; let unpaid = 0;
    let balance = sales.balanceOf(order);
    if (balance > 0 && Array.isArray(data.payments) && data.payments.length) {
      const before = order.paid_thb;
      await sales.payInner(order, { lines: data.payments, change_currency: data.change_currency, pay_date: today, type: 'payment', client_ref: ref, note: job.number }, user, t);
      paid = order.paid_thb - before;
      balance = sales.balanceOf(order);
    }
    if (balance > 0) {
      if (!job.unpaid_approved_by || job.unpaid_amount_thb == null || balance > job.unpaid_amount_thb) {
        throw conflict('UNPAID_NEEDS_APPROVAL', `Collect ${balance} or ask a manager to approve handing over unpaid`, { balance, approved_thb: job.unpaid_amount_thb || 0 });
      }
      unpaid = balance;
    } else if (balance < 0) {
      if (!data.refund_method) throw bad('REFUND_METHOD_REQUIRED', `Paid ${-balance} more than the bill; choose how to refund`, { refund_thb: -balance });
      refunded = -balance;
      await sales.refundInner(order, refunded, data.refund_method, today, user, t, job.number, data.refund_currency, data.refund_account_id);
    }
    // ของที่ใช้ → ขาย จากล็อตเดิม
    const items = await productItems(job, t, true);
    const lotWhere = new Map();
    for (const it of items) {
      const lots = await netLots(job, it.id, t);
      const qty = lots.reduce((a, x) => a + x.qty, 0);
      if (!qty) continue;
      await giveBack(job, it, qty, user, t, { note: 'bill', log: false });
      lotWhere.set(it.id, { id: { [Op.in]: lots.map((x) => x.lot_id) } });
    }
    const all = await SalesOrderItem.findAll({ where: { order_id: order.id }, transaction: t });
    if (['open', 'partial'].includes(order.status) && all.some((x) => x.delivered_qty < x.qty)) {
      await sales.deliverInner(order, {
        delivery_date: today, warehouse_id: await warehouseOf(job, t), lotWhere, note: job.number,
        unpaidApprovedBy: unpaid > 0 ? job.unpaid_approved_by : undefined, fromJob: true,
      }, user, t);
    } else if (order.status === 'open') {
      await order.update({ status: 'delivered' }, { transaction: t }); // ไม่มีรายการคิดเงินเหลือ
    }
    // ประกันบริการเริ่มวันส่งมอบ · ออกครั้งเดียวต่อบรรทัด
    let issued = 0;
    for (const s of await serviceItems(job, t)) {
      const days = s.service?.warranty_days || 0;
      if (days <= 0 || !(s.qty > 0)) continue;
      if (await Warranty.count({ where: { job_id: job.id, order_item_id: s.id }, transaction: t })) continue;
      const end = new Date(`${today}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() + days);
      await Warranty.create({
        job_id: job.id, order_item_id: s.id, customer_id: job.customer_id, vehicle_id: job.vehicle_id,
        description: s.description, start_date: today, end_date: end.toISOString().slice(0, 10), covers: 'labor',
      }, { transaction: t });
      issued += 1;
    }
    await releaseAll(job, user, t);
    await setStatus(job, 'delivered', { handover_at: new Date(), delivered_by: user.id }, t);
    await common.audit(user, 'handover', 'job_order', job.id, {
      order: order.number, paid_thb: paid, refund_thb: refunded, warranties: issued, client_ref: ref || undefined,
      ...(unpaid ? { unpaid_thb: unpaid, approved_by: job.unpaid_approved_by } : {}),
    }, t);
    return job.id;
  }));
}

/**
 * C107 ยกเลิกใบงาน: ต้องมีเหตุผล · ปล่อยยอดจอง · ของที่ใช้ไปแล้วต้องเลือกทีละบรรทัด
 *   return = คืนเข้าคลัง (ของยังใหม่ ไม่ได้ติดตั้ง) · damage = ตัดเป็นของเสีย (ใบปรับยอด DMG จากล็อตเดิม)
 * บิล: ยกเลิกด้วย (ไม่ค้าง open) · มัดจำ = คืน / ริบทั้งหมด / หักบางส่วนคืนที่เหลือ
 * มีของที่ใช้แล้ว หรือเก็บมัดจำไว้ = ผู้จัดการ (jobs.approve)
 */
function cancel(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (job.install_status === 'ready' && !can(user.role, 'jobs.approve')) throw forbidden('CANCEL_NEEDS_MANAGER', 'The job is finished; a manager must cancel it');
    const reason = data.reason == null ? '' : String(data.reason).trim().slice(0, 255);
    if (!reason) throw bad('REASON_REQUIRED', 'Write why the job is cancelled', { field: 'reason' });
    const sales = require('./salesService');
    const order = job.order_id ? await sales.lockOrder(job.order_id, t) : null;
    if (order && order.status !== 'open' && order.status !== 'cancelled') throw conflict('ORDER_DELIVERED', 'Goods on this bill were already handed over; use a sales return');
    const items = await productItems(job, t, true);
    const used = await usedMap(job.id, t);
    const usedItems = items.filter((it) => (used.get(it.id)?.qty || 0) > 0);
    const keeping = data.deposit_action === 'forfeit' || (data.keep_thb != null && data.keep_thb !== '' && Number(data.keep_thb) > 0);
    if ((usedItems.length || keeping) && !can(user.role, 'jobs.approve')) throw forbidden('CANCEL_NEEDS_MANAGER', 'Parts were used or the deposit is kept; a manager must cancel');
    const actions = new Map((Array.isArray(data.used_parts) ? data.used_parts : []).map((x) => [Number(x?.order_item_id), x?.action]));
    const missing = usedItems.filter((it) => !['return', 'damage'].includes(actions.get(it.id)));
    if (missing.length) {
      throw conflict('USED_PARTS_ACTION', 'Choose what happens to each used part', { items: missing.map((it) => ({ order_item_id: it.id, description: it.description, used: used.get(it.id).qty })) });
    }
    const handled = [];
    let damageDoc = null;
    for (const it of usedItems) {
      const qty = used.get(it.id).qty;
      const action = actions.get(it.id);
      const lots = await giveBack(job, it, qty, user, t, { note: action === 'damage' ? 'damage' : 'cancel' });
      if (action === 'damage') {
        if (!damageDoc) {
          const number = await common.nextNumber('DMG', t);
          const warehouse_id = await warehouseOf(job, t);
          damageDoc = await StockAdjustment.create({ number, type: 'damage', warehouse_id, adjust_date: money.today(), note: `${job.number}: ${reason}`.slice(0, 255), user_id: user.id }, { transaction: t });
          await common.audit(user, 'create', 'stock_adjustment', damageDoc.id, { number, type: 'damage', job: job.number }, t);
        }
        const system_qty = await stock.onHand(it.product_id, damageDoc.warehouse_id, t);
        const r = await stock.consumeFifo({
          product_id: it.product_id, warehouse_id: damageDoc.warehouse_id, qty, type: 'damage',
          ref: { type: 'stock_adjustment', id: damageDoc.id, no: damageDoc.number }, user, note: job.number, lot_where: { id: { [Op.in]: lots.map((x) => x.lot_id) } },
        }, t);
        await StockAdjustmentItem.create({ adjustment_id: damageDoc.id, product_id: it.product_id, system_qty, qty_change: -qty, cost_thb: -r.cost_thb, reason: `${job.number}: ${reason}`.slice(0, 255) }, { transaction: t });
      }
      handled.push({ item: it.id, description: it.description, qty, action });
    }
    await releaseAll(job, user, t);
    if (order && order.status === 'open') {
      await sales.cancelOrder(order.id, {
        reason, deposit_action: keeping ? 'forfeit' : data.deposit_action, keep_thb: data.keep_thb,
        refund_method: data.refund_method, refund_currency: data.refund_currency, refund_account_id: data.refund_account_id,
      }, user, t);
    }
    await setStatus(job, 'cancelled', { cancelled_at: new Date(), cancelled_by: user.id, cancel_reason: reason }, t);
    await common.audit(user, 'cancel', 'job_order', job.id, { reason, used_parts: handled.length ? handled : undefined, damage: damageDoc?.number }, t);
    return job.id;
  });
}

/**
 * C101 แก้รายการบริการ/อะไหล่ของใบงาน (ฝ่ายขาย/ผู้จัดการ · ช่างแก้ไม่ได้ — route ต้องมี jobs.manage)
 * ก่อนเริ่มงาน: แก้ได้ทุกอย่าง · หลังเริ่ม: เพิ่มได้ ลดจำนวน/ลบ/เปลี่ยนราคา = ผู้จัดการ · ต่ำกว่าที่ใช้ไปแล้วไม่ได้
 * items = รายการทั้งหมดหลังแก้ ([{ id? , item_type, product_id|service_id, qty, unit_price_thb?, discount_thb?, description? }])
 */
function editItems(id, data, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (!['scheduled', 'in_progress', 'paused'].includes(job.install_status)) throw conflict('JOB_STATE', 'Items can only change before the job is finished');
    const sales = require('./salesService');
    const order = await sales.lockOrder(job.order_id, t);
    if (order.status !== 'open') throw conflict('ORDER_CLOSED', `Order is ${order.status}`);
    const started = job.install_status !== 'scheduled';
    const manager = can(user.role, 'jobs.approve');
    if (!Array.isArray(data.items) || !data.items.length) throw bad('NO_ITEMS', 'At least one item is required');
    const current = await SalesOrderItem.findAll({ where: { order_id: order.id }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(current.map((x) => [x.id, x]));
    const used = await usedMap(job.id, t);
    const customer = order.customer_id ? await require('../models').Customer.findByPk(order.customer_id, { transaction: t }) : null;
    const keep = new Set();
    const before = current.map((x) => ({ id: x.id, description: x.description, qty: x.qty, unit_price_thb: x.unit_price_thb, discount_thb: x.discount_thb }));
    const addInput = [];
    for (const [i, it] of data.items.entries()) {
      if (it?.id == null) { addInput.push(it); continue; }
      const x = byId.get(Number(it.id));
      if (!x || keep.has(x.id)) throw bad('INVALID_ORDER_ITEM', `items[${i}].id is not a line of this bill`);
      keep.add(x.id);
      const qty = money.int(it.qty, `items[${i}].qty`, 1, 100000);
      const price = it.unit_price_thb == null ? x.unit_price_thb : money.int(it.unit_price_thb, `items[${i}].unit_price_thb`, 0, 1e10);
      const discount = it.discount_thb == null ? x.discount_thb : money.int(it.discount_thb, `items[${i}].discount_thb`, 0);
      const u = used.get(x.id)?.qty || 0;
      if (qty < x.delivered_qty + u) throw conflict('BELOW_USED', `${x.description}: ${x.delivered_qty + u} already used`, { order_item_id: x.id, used: x.delivered_qty + u });
      const priceChanged = price !== x.unit_price_thb || discount !== x.discount_thb;
      if (started && !manager && (qty < x.qty || priceChanged)) throw forbidden('EDIT_NEEDS_MANAGER', 'After the job started, only a manager can lower a quantity or change a price');
      if (priceChanged) { // ราคาใหม่ = ตรวจสิทธิ์ลดราคาแบบเดียวกับบิลขาย
        await sales.buildItems([{ item_type: x.item_type, product_id: x.product_id, service_id: x.service_id, qty, unit_price_thb: price, discount_thb: discount }], customer, user, t);
      }
      if (discount > qty * price) throw bad('INVALID_DISCOUNT', `items[${i}]: discount exceeds line amount`);
      if (qty !== x.qty || priceChanged) {
        await x.update({ qty, unit_price_thb: price, discount_thb: discount, line_total_thb: qty * price - discount }, { transaction: t });
      }
    }
    const added = addInput.length ? await sales.buildItems(addInput, customer, user, t) : [];
    for (const x of current) {
      if (keep.has(x.id)) continue;
      if (x.delivered_qty > 0 || (used.get(x.id)?.qty || 0) > 0) throw conflict('BELOW_USED', `${x.description} was already used`, { order_item_id: x.id, used: x.delivered_qty + (used.get(x.id)?.qty || 0) });
      if (started && !manager) throw forbidden('EDIT_NEEDS_MANAGER', 'After the job started, only a manager can remove a line');
      await JobReservation.destroy({ where: { order_item_id: x.id }, transaction: t }); // ปล่อยยอดจองของบรรทัดที่ลบ
      await x.destroy({ transaction: t });
    }
    common.confirmZero(added.filter((r) => r.item_type === 'service' && !r.unit_price_thb).map((r) => r.description), data.confirm_zero);
    for (const r of added) await SalesOrderItem.create({ ...r, order_id: order.id }, { transaction: t });
    const total = await sales.recalcOrder(order, t);
    const short = await reserve(job, user, t);
    const after = (await SalesOrderItem.findAll({ where: { order_id: order.id }, order: [['id', 'ASC']], transaction: t })).map((x) => ({ id: x.id, description: x.description, qty: x.qty, unit_price_thb: x.unit_price_thb, discount_thb: x.discount_thb }));
    await common.audit(user, 'install_items', 'job_order', job.id, { order: order.number, before, after, total_thb: total, short: short.length ? short : undefined }, t);
    return job.id;
  });
}

/** ปุ่ม "ຈອງອີກຄັ້ງ" (ของเข้าแล้ว) */
function reserveAgain(id, user) {
  return tx(null, async (t) => {
    const job = await lockInstall(id, t);
    if (!['scheduled', 'in_progress', 'paused'].includes(job.install_status)) throw conflict('JOB_STATE', `Job is ${job.install_status}`);
    await reserve(job, user, t);
    return job.id;
  });
}

/** รับของเข้า (ใบรับ PO): จองให้ใบงานที่รอของนี้ เรียงตามวันนัด */
async function reserveWaiting(productIds, user, t) {
  if (!productIds.length) return;
  const jobs = await sequelize.query(`SELECT DISTINCT j.id, j.scheduled_at FROM job_orders j JOIN sales_order_items oi ON oi.order_id = j.order_id AND oi.item_type = 'product'
    WHERE j.job_type = 'install' AND j.install_status IN ('scheduled','in_progress','paused') AND oi.product_id IN (:p) ORDER BY j.scheduled_at, j.id`,
  { replacements: { p: productIds }, ...SELECT, transaction: t });
  for (const { id } of jobs) {
    const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    await reserve(job, user, t);
  }
}

/** สร้างใบงานแล้ว: ขั้นแรก + จองอะไหล่ */
async function onCreate(job, user, t) {
  await job.update({ install_status: 'scheduled' }, { transaction: t });
  return reserve(job, user, t);
}

/** สรุปอะไหล่ต่อบรรทัด (หน้าใบงาน): ต้องติดตั้ง / ใช้แล้ว / จองไว้ / ขาด / คงเหลือ */
async function partsOf(job) {
  const t = undefined;
  const items = await productItems(job, t);
  const used = await usedMap(job.id, t);
  const res = new Map((await JobReservation.findAll({ where: { job_id: job.id } })).map((r) => [r.order_item_id, r.qty]));
  const warehouse_id = await warehouseOf(job, t);
  const out = [];
  for (const it of items) {
    const u = used.get(it.id)?.qty || 0;
    const r = res.get(it.id) || 0;
    const open = OPEN.includes(job.install_status) && !['qc', 'ready'].includes(job.install_status);
    out.push({
      order_item_id: it.id, product_id: it.product_id, description: it.description, need: it.need, used: u, reserved: r,
      short: open ? Math.max(it.need - u - r, 0) : 0, on_hand: await stock.onHand(it.product_id, warehouse_id, t),
    });
  }
  return out;
}

/** ใบงานในรายการที่ยังรอของ (ป้าย "ລໍຖ້າເຄື່ອງ") */
async function waitingIds(jobIds) {
  if (!jobIds.length) return new Set();
  const rows = await sequelize.query(`SELECT j.id FROM job_orders j JOIN sales_order_items oi ON oi.order_id = j.order_id AND oi.item_type = 'product'
    LEFT JOIN job_reservations r ON r.order_item_id = oi.id
    LEFT JOIN (SELECT order_item_id, SUM(qty) q FROM install_part_uses GROUP BY order_item_id) u ON u.order_item_id = oi.id
    WHERE j.id IN (:ids) AND j.install_status IN ('scheduled','in_progress','paused')
    GROUP BY j.id HAVING SUM(GREATEST(oi.qty - oi.delivered_qty - COALESCE(r.qty, 0) - COALESCE(u.q, 0), 0)) > 0`, { replacements: { ids: jobIds }, ...SELECT });
  return new Set(rows.map((r) => r.id));
}

/** ข้อมูลเสริมของหน้าใบงานติดตั้ง */
async function detail(job) {
  const qc = await JobCheck.findAll({ where: { job_id: job.id, kind: 'qc' }, include: [{ model: JobCheckResult, as: 'results' }, { model: User, as: 'inspector', attributes: ['id', 'full_name'] }], order: [['round', 'ASC']] });
  const svc = await serviceItems(job);
  const who = async (uid) => (uid ? (await User.findByPk(uid, { attributes: ['id', 'full_name'] })) : null);
  return {
    install_status: job.install_status || statusOf(job),
    parts: await partsOf(job),
    qc_checks: qc,
    qc_required: qcNeeded(svc).map((s) => s.description),
    after_photo_required: svc.some((s) => s.service?.after_photo_required && s.qty > 0),
    unpaid_approver: await who(job.unpaid_approved_by),
    cancelled_user: await who(job.cancelled_by),
    pause_reasons: PAUSE_REASONS,
  };
}

module.exports = {
  OPEN, PAUSE_REASONS, statusOf, lockInstall, onCreate, reserve, reserveAgain, reserveWaiting, assertSellable,
  start, pause, resume, setUse, complete, startQc, finishQc, sendBack, approveUnpaid, handover, cancel, editItems, detail, waitingIds,
};
