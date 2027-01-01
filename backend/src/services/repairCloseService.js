// งานซ่อม Phase R-3: เบิก/คืนอะไหล่ → ปิดงาน/ออกบิล → ส่งรถ/รับเงิน → ประกันวัน+กม.
// docs/REPAIR_R3_DESIGN.md · กฎ RQ-8…RQ-15, C33–C37 (BUSINESS_RULES หมวด J)
const Decimal = require('decimal.js');
const {
  Op, tx, JobOrder, JobTechnician, JobEstimateLine, JobPartIssue, StockLot, StockMovement, SalesOrderItem, Warranty, JobCheck, ItemSerial,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const sales = require('./salesService');
const stock = require('./stockService');
const requests = require('./partRequestService');
const { notifyJob } = require('./notificationService');
const leave = require('./handoverService');

async function lockRepair(id, t) {
  const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
  if (['delivered', 'cancelled'].includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
  return job;
}

/** RQ-10: เบิกได้ = ช่างที่ได้รับงาน + คลัง (stock.manage) + ผู้จัดการ (jobs.approve — เจ้าของ/ผู้จัดการ) · ฝ่ายขายเบิกไม่ได้ */
async function assertCanIssue(job, user, t) {
  if (can(user.role, 'jobs.approve') || can(user.role, 'stock.manage')) return;
  const mine = await JobTechnician.count({ where: { job_id: job.id, user_id: user.id }, transaction: t });
  if (!mine) throw forbidden('NOT_ASSIGNED', 'You are not assigned to this job');
}

const jobRef = (job) => ({ type: 'job_order', id: job.id, no: job.number });

/** ยอดเบิกสุทธิต่อล็อตของบรรทัด (เบิก − คืน) เรียงล็อตที่เบิกล่าสุดก่อน (คืนแบบเข้าหลังออกก่อน) */
async function netLots(line, t) {
  const rows = await JobPartIssue.findAll({ where: { estimate_line_id: line.id }, order: [['id', 'ASC']], transaction: t });
  const by = new Map();
  for (const r of rows) {
    const x = by.get(r.lot_id) || { lot_id: r.lot_id, warehouse_id: r.warehouse_id, qty: 0, unit_cost_thb: r.unit_cost_thb, last: 0 };
    x.qty += r.qty;
    if (r.qty > 0) x.last = r.id;
    by.set(r.lot_id, x);
  }
  return [...by.values()].filter((x) => x.qty > 0).sort((a, b) => b.last - a.last);
}

/** คลังที่งานนี้เบิกอยู่ (งานเดียวเบิกจากคลังเดียว ปิดบิลจะส่งมอบจากคลังนั้น) */
async function jobWarehouseId(job, t) {
  const first = await JobPartIssue.findOne({ where: { job_id: job.id }, order: [['id', 'ASC']], transaction: t });
  return first ? first.warehouse_id : null;
}

/** เบิก qty ชิ้น ตัด FIFO (movement repair_issue) · ของไม่พอ = INSUFFICIENT_STOCK ไม่ตัดติดลบ */
async function issueInner(job, line, qty, warehouseInput, user, t) {
  const current = await jobWarehouseId(job, t);
  if (current && warehouseInput && Number(warehouseInput) !== current) {
    throw conflict('WAREHOUSE_MISMATCH', 'This job already takes parts from another warehouse', { warehouse_id: current });
  }
  const warehouse = await stock.mustWarehouse(current || warehouseInput || (await stock.defaultWarehouseId(t)), t);
  const r = await stock.consumeFifo({ product_id: line.product_id, warehouse_id: warehouse.id, qty, type: 'repair_issue', ref: jobRef(job), user }, t);
  for (const p of r.parts) {
    await JobPartIssue.create({
      job_id: job.id, estimate_line_id: line.id, product_id: line.product_id, warehouse_id: warehouse.id,
      lot_id: p.lot_id, qty: p.qty, unit_cost_thb: p.unit_cost_thb, user_id: user.id,
    }, { transaction: t });
  }
  return r.cost_thb;
}

/**
 * คืน qty ชิ้นเข้าล็อตเดิมด้วยต้นทุนเดิม (C35) movement repair_return
 * log = true → บันทึกในประวัติเบิก/คืน (ช่างคืนเอง / คืนตอนปิดงาน / ยกเลิกงาน) · false = แปลงเป็นการขายตอนปิดบิล
 */
async function returnInner(job, line, qty, user, t, { log = true, note = null } = {}) {
  let rest = qty;
  let cost = 0;
  for (const x of await netLots(line, t)) {
    if (rest === 0) break;
    const take = Math.min(rest, x.qty);
    const lot = await StockLot.findByPk(x.lot_id, { transaction: t, lock: t.LOCK.UPDATE });
    lot.qty_remaining += take;
    await lot.save({ transaction: t });
    const ref = jobRef(job);
    await StockMovement.create({
      product_id: line.product_id, warehouse_id: lot.warehouse_id, lot_id: lot.id, type: 'repair_return', qty: take, unit_cost_thb: lot.unit_cost_thb,
      ref_type: ref.type, ref_id: ref.id, ref_no: ref.no, user_id: user.id, note,
    }, { transaction: t });
    if (log) {
      await JobPartIssue.create({
        job_id: job.id, estimate_line_id: line.id, product_id: line.product_id, warehouse_id: lot.warehouse_id,
        lot_id: lot.id, qty: -take, unit_cost_thb: lot.unit_cost_thb, user_id: user.id,
      }, { transaction: t });
    }
    cost += take * lot.unit_cost_thb;
    rest -= take;
  }
  if (rest > 0) throw conflict('OVER_RETURN', `Only ${qty - rest} issued`, { max: qty - rest });
  return cost;
}

/** เลข S/N ที่ใส่ไว้ของบรรทัด (C62) — คืน/ใช้น้อยกว่าจำนวนเลข ต้องลบเลขที่ไม่ได้ใช้ก่อน (ไม่รู้ว่าชิ้นไหนกลับคลัง) */
async function assertSerialsFit(line, keep, t) {
  if (!line.order_item_id) return;
  const n = await ItemSerial.count({ where: { order_item_id: line.order_item_id, status: 'sold' }, transaction: t });
  if (n > keep) throw conflict('SERIALS_OVER', `${n} S/N recorded but only ${keep} part(s) stay on the car — remove the S/N of the parts coming back first`, { count: n, max: keep, line: line.id });
}

/**
 * ใส่/แก้เลข S/N ของอะไหล่ที่เบิกแล้ว จากหน้างานซ่อม (C62) — ช่างที่ได้รับงาน / คลัง / ผู้จัดการ (เหมือนสิทธิ์เบิก)
 * ใส่ได้ไม่เกินจำนวนที่เบิก เช่น เบิกกล้อง 2 ตัว → ใส่ได้ 2 เลข · ยังไม่เบิก → NOT_DELIVERED · ใช้ตรวจเลขซ้ำแบบเดียวกับหน้าบิล
 */
function setLineSerials(jobId, data, user) {
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    await assertCanIssue(job, user, t);
    const line = await JobEstimateLine.findOne({ where: { id: money.int(data.estimate_line_id, 'estimate_line_id', 1), job_id: job.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!line) throw notFound('Estimate line');
    if (line.line_type !== 'part' || !line.order_item_id) throw conflict('SERIAL_NOT_TRACKED', 'Only shop parts on the bill take S/N');
    await sales.setSerials(line.order_item_id, { serials: data.serials }, user, t);
    return job.id;
  });
}

async function partLine(job, lineId, t) {
  const line = await JobEstimateLine.findOne({ where: { id: lineId, job_id: job.id }, transaction: t, lock: t.LOCK.UPDATE });
  if (!line) throw notFound('Estimate line');
  if (line.line_type !== 'part' || line.status !== 'approved') throw conflict('NOT_ISSUABLE', 'Only approved shop parts can be taken from stock');
  return line;
}

/**
 * ① เบิก (qty > 0) / คืน (qty < 0) อะไหล่ของบรรทัดที่อนุมัติ (RQ-8: ตัด stock ตอนเบิก)
 * เบิกเกินจำนวนที่ลูกค้าอนุมัติไม่ได้ — เกิน = เพิ่มบรรทัดรอบใหม่ให้ลูกค้าอนุมัติก่อน
 * เช่น อนุมัติน้ำยาแอร์ 2 · เบิก 2 (ล็อต 280 + 280 = 560) · คืน 1 → เหลือเบิก 1 ต้นทุน 280
 */
function issueParts(jobId, data, user) {
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    await assertCanIssue(job, user, t);
    if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is closed; parts cannot change');
    const line = await partLine(job, money.int(data.estimate_line_id, 'estimate_line_id', 1), t);
    const qty = money.int(data.qty, 'qty', -100000, 100000);
    if (qty === 0) throw bad('INVALID_NUMBER', 'qty must not be 0', { field: 'qty' });
    // W-3 โหมดขอเบิก: ของออก/เข้าคลังผ่านคลังหรือผู้จัดการเท่านั้น ช่างใช้คำขอ
    if ((await requests.needsRequest(t)) && !requests.isStore(user)) {
      throw forbidden(qty > 0 ? 'REQUEST_REQUIRED' : 'STORE_RETURN', qty > 0 ? 'Send a part request; the store issues it' : 'Hand the part to the store; they record the return');
    }
    if (qty > 0) {
      await issueLine(job, line, qty, data.warehouse_id, user, t);
      if (await requests.needsRequest(t)) await requests.recordDirect(job, line, qty, user, t);
    } else {
      if (-qty > line.issued_qty) throw conflict('OVER_RETURN', `Only ${line.issued_qty} taken`, { max: line.issued_qty });
      await assertSerialsFit(line, line.issued_qty + qty, t);
      const back = await returnInner(job, line, -qty, user, t);
      await line.update({ issued_qty: line.issued_qty + qty, issued_cost_thb: line.issued_cost_thb - back }, { transaction: t });
      await requests.onReturn(line, -qty, user, t);
      await common.audit(user, 'part_return', 'job_order', job.id, { line: line.id, description: line.description, qty: -qty, issued_qty: line.issued_qty }, t);
    }
    return job.id;
  });
}

/** เบิก qty ชิ้นของบรรทัด (ล็อกงาน+บรรทัดแล้ว): เบิกแล้ว + คำขอที่ค้าง + ครั้งนี้ ≤ ที่ลูกค้าอนุมัติ */
async function issueLine(job, line, qty, warehouseInput, user, t, extra = {}) {
  const waiting = await requests.openQty(line.id, t);
  if (line.issued_qty + waiting + qty > line.qty) {
    throw conflict('OVER_APPROVED', `The customer approved ${line.qty}; ${line.issued_qty} already taken`, { approved: line.qty, issued: line.issued_qty, requested: waiting });
  }
  const cost = await issueInner(job, line, qty, warehouseInput, user, t);
  await line.update({ issued_qty: line.issued_qty + qty, issued_cost_thb: line.issued_cost_thb + cost }, { transaction: t });
  await common.audit(user, 'part_issue', 'job_order', job.id, { line: line.id, description: line.description, qty, issued_qty: line.issued_qty, ...extra }, t);
}

/** ชั่วโมงจริง ≥ 0 ทศนิยมไม่เกิน 2 */
function actualHours(v, name) {
  let d;
  try { d = new Decimal(v); } catch { throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name }); }
  if (!d.isFinite() || d.lt(0) || d.decimalPlaces() > 2 || d.gt(999.99)) throw bad('INVALID_NUMBER', `${name} must be 0–999.99 with max 2 decimals`, { field: name });
  return d;
}

/**
 * ② ปิดงาน / ออกบิล → "ซ่อมเสร็จ รอรับ"
 * - ค่าแรงชั่วโมง: คิดชั่วโมงจริง แต่ไม่เกินที่ลูกค้าอนุมัติ (RQ-9) เช่น อนุมัติ 1.5 ชม. × 400 · จริง 1.25 → 500 · จริง 2 → 600
 * - อะไหล่ร้าน: จำนวนที่ใช้ (ตั้งต้น = ที่เบิก) ≤ ที่อนุมัติ · ใช้น้อยกว่าเบิก = คืนคลังอัตโนมัติ · ไม่ได้ใช้ = ออกจากบิล (RQ-11)
 * - ส่งมอบทุกบรรทัดของบิล: รายได้ + ต้นทุนเข้ารายงานกำไรวันปิดงาน (C33) · อะไหล่ตัดจากล็อตเดียวกับที่เบิก
 * - ปิดแล้วแก้รายการไม่ได้ (C34) · ยอดค้าง = บิลสุดท้าย − มัดจำ (รับตอนส่งรถ)
 */
async function diagnosisDone(job, t) {
  const checks = require('./checkService');
  if (!(await checks.diagnosisOnly(job, t))) return false;
  return (await JobCheck.count({ where: { job_id: job.id, kind: 'diagnosis', status: 'done' }, transaction: t })) > 0;
}

function close(jobId, data, user) {
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is already closed');
    // C: งานค่าวินิจฉัยอย่างเดียวที่ปิดผลวินิจฉัยแล้ว ออกบิลได้โดยไม่ต้องเริ่มซ่อม (ลูกค้าไม่ซ่อมต่อ RQ-25/26)
    if (!job.started_at && !(await diagnosisDone(job, t))) throw conflict('NOT_STARTED', 'Start the repair first');
    const pending = await JobEstimateLine.count({ where: { job_id: job.id, status: 'pending' }, transaction: t });
    if (pending) throw conflict('PENDING_LINES', 'Some estimate lines still wait for the customer answer', { pending });
    if (await requests.openCount(job.id, t)) throw conflict('PART_REQUEST_OPEN', 'A part request still waits for the store');
    const storeMode = await requests.needsRequest(t);
    await require('./technicianWorkService').stopJob(job.id, t); // เวลาที่ยังจับอยู่ลงเป็นชั่วโมงก่อนคิดบิล
    const logged = await require('./repairFlowService').loggedHours(job.id, t); // W-2: ชั่วโมงที่ช่างบันทึก = ค่าตั้งต้นของชั่วโมงจริง
    await require('./checkService').assertQcPassed(job, t); // R-5 Q4/Q5: QC ต้องผ่าน (ตามค่าตั้ง qc_mode) และงานไม่เปลี่ยนหลังผ่าน
    const lines = await JobEstimateLine.findAll({ where: { job_id: job.id, status: 'approved' }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
    const input = new Map();
    if (data.lines != null) {
      if (!Array.isArray(data.lines)) throw bad('INVALID_VALUE', 'lines must be an array', { field: 'lines' });
      for (const [i, x] of data.lines.entries()) {
        const id = money.int(x?.id, `lines[${i}].id`, 1);
        if (!lines.some((l) => l.id === id) || input.has(id)) throw bad('INVALID_LINE', `lines[${i}].id is not an approved line of this job`, { field: `lines[${i}].id` });
        input.set(id, x);
      }
    }
    const order = job.order_id ? await sales.lockOrder(job.order_id, t) : null;
    if (order && order.status !== 'open') throw conflict('ORDER_CLOSED', `Order is ${order.status}`);
    const before = order ? order.total_thb : 0;
    const items = order ? new Map((await SalesOrderItem.findAll({ where: { order_id: order.id }, transaction: t, lock: t.LOCK.UPDATE })).map((x) => [x.id, x])) : new Map();
    const lotWhere = new Map();
    const changes = [];

    for (const [i, l] of lines.entries()) {
      const x = input.get(l.id) || {};
      const item = l.order_item_id ? items.get(l.order_item_id) : null;
      if (l.line_type === 'labor' && l.pricing === 'hourly') {
        const actual = x.actual_hours == null || x.actual_hours === '' ? (logged.get(l.id) || new Decimal(l.qty)) : actualHours(x.actual_hours, `lines[${i}].actual_hours`);
        const charged = Decimal.min(actual, l.qty);
        const gross = charged.mul(l.unit_price_thb).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
        const discount = Math.min(l.discount_thb, gross);
        await l.update({ actual_hours: actual.toNumber() }, { transaction: t });
        if (item) {
          await item.update({
            description: `${l.description} · ${charged.toNumber()} h`.slice(0, 255), qty: charged.gt(0) ? 1 : 0,
            unit_price_thb: gross, discount_thb: discount, line_total_thb: gross - discount,
          }, { transaction: t });
        }
        changes.push({ line: l.id, hours: actual.toNumber(), charged: charged.toNumber(), total_thb: gross - discount });
      } else if (l.line_type === 'part') {
        const used = x.used_qty == null || x.used_qty === '' ? l.issued_qty : money.int(x.used_qty, `lines[${i}].used_qty`, 0, l.qty);
        let cost = l.issued_cost_thb;
        await assertSerialsFit(l, used, t);
        // W-3 โหมดขอเบิก: ของที่ไม่ได้ใช้ต้องให้คลังรับคืนจริงก่อน ไม่คืนอัตโนมัติจากตัวเลข
        if (storeMode && used !== l.issued_qty) throw conflict(used < l.issued_qty ? 'PARTS_NOT_RETURNED' : 'ISSUE_DENIED', 'Taken and used parts differ; the store must record it first', { line: l.id, issued: l.issued_qty, used });
        // ใช้มากกว่าที่เบิก = เบิกเพิ่มตอนปิดบิล → ต้องเป็นคนที่เบิกได้ (RQ-10 ฝ่ายขายเบิกไม่ได้)
        if (used > l.issued_qty && !can(user.role, 'jobs.approve') && !can(user.role, 'stock.manage')) {
          throw forbidden('ISSUE_DENIED', 'Parts used are more than parts taken; a technician or the store must take them first', { line: l.id, issued: l.issued_qty, used });
        }
        if (used > l.issued_qty) cost += await issueInner(job, l, used - l.issued_qty, data.warehouse_id, user, t);
        else if (used < l.issued_qty) {
          cost -= await returnInner(job, l, l.issued_qty - used, user, t, { note: 'close' });
          await requests.onReturn(l, l.issued_qty - used, user, t);
        }
        await l.update({ used_qty: used, issued_qty: used, issued_cost_thb: cost }, { transaction: t });
        if (item) {
          const gross = used * l.unit_price_thb;
          const discount = Math.min(l.discount_thb, gross);
          await item.update({ qty: used, discount_thb: discount, line_total_thb: gross - discount }, { transaction: t });
          if (used > 0) {
            // แปลงของที่เบิกเป็นการขาย: คืนเข้าล็อตเดิม แล้วส่งมอบตัดจากล็อตเหล่านั้น (ต้นทุนเท่าตอนเบิก รายงาน stock/ต้นทุนตรงกัน)
            const lots = (await netLots(l, t)).map((n) => n.lot_id);
            await returnInner(job, l, used, user, t, { log: false, note: 'bill' });
            lotWhere.set(item.id, { id: { [Op.in]: lots } });
          }
        }
        changes.push({ line: l.id, used, approved: l.qty });
      } else if (l.line_type === 'customer_part') {
        await l.update({ used_qty: l.qty }, { transaction: t });
      }
    }

    let final = 0;
    if (order) {
      final = await sales.recalcOrder(order, t);
      const open = [...items.values()].some((it) => it.delivered_qty < it.qty);
      if (open) {
        await sales.deliverInner(order, {
          delivery_date: money.today(), warehouse_id: (await jobWarehouseId(job, t)) || data.warehouse_id || undefined,
          skipCreditCheck: true, lotWhere, note: job.number,
        }, user, t);
      } else {
        await order.update({ status: 'delivered' }, { transaction: t }); // ไม่มีรายการคิดเงินเหลือ (เช่น ไม่ได้ใช้อะไหล่เลย)
      }
    }
    const now = new Date();
    await job.update({ repair_status: 'ready', status: 'in_progress', ready_at: now, closed_at: now, closed_by: user.id }, { transaction: t });
    await requests.onClose(job.id, t);
    await notifyJob(job, 'ready', { roles: ['sales'] }, user, t);
    await leave.onClose(job, user, t);
    await common.audit(user, 'repair_close', 'job_order', job.id, {
      order: order?.number, approved_thb: before, final_thb: final, paid_thb: order ? order.paid_thb : 0,
      balance_thb: order ? sales.balanceOf(order) : 0, lines: changes,
    }, t);
    return job.id;
  });
}

const addDays = (date, days) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const addMonths = (date, months) => {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
};

/**
 * ③ ส่งรถ + รับเงิน: ต้องจ่ายครบก่อนส่งรถ (RQ-14 / D16) · มัดจำเกินบิล = คืนเงิน
 * ใบรับประกันเริ่มวันส่งรถ (RQ-12) ต่อบรรทัด: ค่าแรง = วัน/กม. ของบรรทัด · อะไหล่ร้าน = ประกันสินค้าในบิล (เดือน/กม.)
 * อะไหล่ลูกค้าไม่ประกันตัวชิ้น (RQ-4) · บรรทัดเคลมไม่ออกประกันใหม่ · กม. สิ้นสุด = เลขไมล์ตอนส่ง (หรือตอนรับ) + กม.
 * เช่น ส่งรถ 26/11/2026 ที่ 120,512 km ประกันค่าแรง 90 วัน / 5,000 km → ถึง 24/02/2027 หรือ 125,512 km
 */
function handover(jobId, data, user) {
  const ref = sales.clientRef(data.client_ref);
  return sales.once(ref, async (p) => {
    const job = await JobOrder.findOne({ where: { order_id: p.order_id } });
    if (!job || job.id !== Number(jobId)) throw conflict('DUPLICATE_REF', 'client_ref already used for another order');
    return job.id;
  }, () => tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    if (!job.closed_at || job.repair_status !== 'ready') throw conflict('NOT_READY', 'Close the job and bill first');
    const unsafe = await leave.assertCanLeave(job, t); // C97
    let odometer_out = null;
    if (data.odometer_out != null && data.odometer_out !== '') {
      odometer_out = money.int(data.odometer_out, 'odometer_out', 0, 9999999);
      if (job.odometer_in != null && odometer_out < job.odometer_in) throw bad('ODOMETER_LOWER', 'Odometer out is lower than at check-in', { field: 'odometer_out', odometer_in: job.odometer_in });
    }
    const today = money.today();
    const order = job.order_id ? await sales.lockOrder(job.order_id, t) : null;
    let paid = 0;
    let refunded = 0;
    if (order) {
      const balance = sales.balanceOf(order);
      if (balance > 0) {
        if (!Array.isArray(data.payments) || !data.payments.length) throw conflict('PAYMENT_REQUIRED', `Collect ${balance} before handing the car back`, { balance });
        const before = order.paid_thb;
        await sales.payInner(order, { lines: data.payments, change_currency: data.change_currency, pay_date: today, type: 'payment', client_ref: ref, note: job.number }, user, t);
        paid = order.paid_thb - before;
        const left = sales.balanceOf(order);
        if (left > 0) throw conflict('PAYMENT_REQUIRED', `Still ${left} to collect before handing the car back`, { balance: left });
      } else if (balance < 0) {
        if (!data.refund_method) throw bad('REFUND_METHOD_REQUIRED', `Deposit is ${-balance} more than the bill; choose how to refund`, { refund_thb: -balance });
        refunded = -balance;
        await sales.refundInner(order, refunded, data.refund_method, today, user, t, job.number, data.refund_currency, data.refund_account_id);
      }
    }
    const startKm = odometer_out ?? job.odometer_in ?? null;
    const lines = await JobEstimateLine.findAll({ where: { job_id: job.id, status: 'approved', warranty_id: null }, order: [['id', 'ASC']], transaction: t });
    const items = order ? new Map((await SalesOrderItem.findAll({ where: { order_id: order.id }, transaction: t })).map((x) => [x.id, x])) : new Map();
    let issued = 0;
    for (const l of lines) {
      const item = l.order_item_id ? items.get(l.order_item_id) : null;
      let end_date = null; let km = 0; let covers;
      if (l.line_type === 'labor') {
        if (l.pricing === 'hourly' && l.actual_hours === 0) continue;
        if (!(l.warranty_days > 0 || l.warranty_km > 0)) continue;
        covers = 'labor'; km = l.warranty_km;
        if (l.warranty_days > 0) end_date = addDays(today, l.warranty_days);
      } else if (l.line_type === 'part') {
        if (!item || !(item.qty > 0) || !(item.warranty_months > 0 || item.warranty_km > 0)) continue;
        covers = 'part'; km = item.warranty_km;
        if (item.warranty_months > 0) end_date = addMonths(today, item.warranty_months);
      } else continue;
      const end_km = km > 0 && startKm != null ? startKm + km : null;
      if (!end_date && end_km == null) continue; // กม. อย่างเดียวแต่ไม่รู้เลขไมล์ → ออกไม่ได้
      await Warranty.create({
        job_id: job.id, order_item_id: item?.id || null, customer_id: job.customer_id, vehicle_id: job.vehicle_id,
        description: l.description, start_date: today, end_date, estimate_line_id: l.id, start_km: startKm, end_km, covers,
      }, { transaction: t });
      issued += 1;
    }
    await job.update({
      repair_status: 'delivered', status: 'completed', completed_at: new Date(), delivered_by: user.id,
      ...(odometer_out != null ? { odometer_out } : {}),
    }, { transaction: t });
    await common.audit(user, 'handover', 'job_order', job.id, { order: order?.number, paid_thb: paid, refund_thb: refunded, odometer_out, warranties: issued, ...(unsafe ? { unsafe: true } : {}) }, t);
    return job.id;
  }));
}

/** ยกเลิกงาน: คืนอะไหล่ที่เบิกทั้งหมดเข้าล็อตเดิม (C36) — เรียกใน transaction ของการยกเลิก */
async function returnAllParts(job, user, t) {
  const lines = await JobEstimateLine.findAll({ where: { job_id: job.id, issued_qty: { [Op.gt]: 0 } }, transaction: t, lock: t.LOCK.UPDATE });
  // ยกเลิก = อะไหล่ทุกชิ้นกลับคลัง → เลข S/N ที่ใส่ไว้ไม่อยู่กับลูกค้าแล้ว ลบทิ้ง (เลขนั้นขายใหม่ได้)
  const items = lines.map((l) => l.order_item_id).filter(Boolean);
  const gone = items.length ? await ItemSerial.findAll({ where: { order_item_id: { [Op.in]: items }, status: 'sold' }, transaction: t }) : [];
  if (gone.length) {
    await ItemSerial.destroy({ where: { id: gone.map((s) => s.id) }, transaction: t });
    await common.audit(user, 'update', 'item_serials', job.id, { job: job.number, removed: gone.map((s) => s.serial), note: 'cancel' }, t);
  }
  await requests.onCancel(job.id, user, t);
  for (const l of lines) {
    await returnInner(job, l, l.issued_qty, user, t, { note: 'cancel' });
    await requests.onReturn(l, l.issued_qty, user, t);
    await l.update({ issued_qty: 0, issued_cost_thb: 0 }, { transaction: t });
  }
  return lines.length;
}

/** สถานะประกัน ณ เลขไมล์ที่รับรถ (C37): หมดเมื่อเลยวัน หรือเลย กม. อย่างไหนถึงก่อน · ไม่มีเลขไมล์ = ดูวันอย่างเดียว */
function warrantyActive(w, odometer, today = money.today()) {
  if (w.end_date && w.end_date < today) return false;
  if (w.end_km != null && odometer != null && odometer > w.end_km) return false;
  return true;
}

/** ประกันของรถคันนี้จากงานอื่น (หน้างานซ่อม: แสดง + เลือกเคลม) */
async function vehicleWarranties(job) {
  // C96: ไม่มีรถ → ประกันชิ้นส่วนของลูกค้าคนเดียวกันที่ไม่ผูกรถ
  if (!job.vehicle_id && !job.customer_id) return [];
  const rows = await Warranty.findAll({
    where: { vehicle_id: job.vehicle_id, ...(job.vehicle_id ? {} : { customer_id: job.customer_id }), job_id: { [Op.ne]: job.id } },
    include: [{ model: JobOrder, as: 'job', attributes: ['id', 'number', 'job_type'] }],
    order: [['start_date', 'DESC'], ['id', 'DESC']], limit: 50,
  });
  return rows.map((w) => ({
    id: w.id, description: w.description, start_date: w.start_date, end_date: w.end_date, start_km: w.start_km, end_km: w.end_km, covers: w.covers,
    job: w.job ? { id: w.job.id, number: w.job.number } : null,
    active: warrantyActive(w, job.odometer_in),
    km_left: w.end_km != null && job.odometer_in != null ? w.end_km - job.odometer_in : null,
  }));
}

Object.assign(module.exports, { lockRepair, partLine, issueLine, setLineSerials, issueParts, close, handover, returnAllParts, warrantyActive, vehicleWarranties });
