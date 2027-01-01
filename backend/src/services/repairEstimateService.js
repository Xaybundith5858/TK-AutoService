// งานซ่อม Phase R-2: ใบประเมินราคา → ลูกค้าตอบ (หน้าร้าน / WhatsApp / ภายในวงเงิน) → รายการที่อนุมัติเข้าบิลเปิด → มัดจำตามกฎ
// docs/REPAIR_R2_DESIGN.md · กฎ R2–R5, R7, RQ-1…RQ-7 (BUSINESS_RULES หมวด J)
const Decimal = require('decimal.js');
const {
  Op, tx, JobOrder, JobTechnician, JobEstimateLine, JobApproval, DepositRule, Service, Product, SalesOrder, Warranty,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const sales = require('./salesService');
const { notifyJob } = require('./notificationService');

const CLOSED = ['delivered', 'cancelled'];
const LINE_TYPES = ['labor', 'part', 'customer_part'];
const CHANNELS = ['in_store', 'whatsapp', 'within_limit'];

async function lockRepair(id, t) {
  const job = await JobOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!job) throw notFound('Job order');
  if (job.job_type !== 'repair') throw conflict('JOB_TYPE', 'Not a repair job');
  if (CLOSED.includes(job.repair_status)) throw conflict('JOB_CLOSED', `Job is ${job.repair_status}`);
  if (job.closed_at) throw conflict('BILL_CLOSED', 'The bill is closed; open a new job for extra work'); // C34 / RQ-15
  return job;
}

/** ชั่วโมง > 0 ทศนิยมไม่เกิน 2 ไม่เกิน 999.99 → Decimal */
function hours(v, name) {
  let d;
  try { d = new Decimal(v); } catch { throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name }); }
  if (!d.isFinite() || d.lte(0) || d.decimalPlaces() > 2 || d.gt(999.99)) {
    throw bad('INVALID_NUMBER', `${name} must be more than 0 with max 2 decimals`, { field: name });
  }
  return d;
}

/**
 * ตรวจและคำนวณบรรทัดใบประเมิน (ใช้ทั้งเพิ่มและแก้) · คืนแถวพร้อมบันทึก
 * ค่าแรงชั่วโมง: 1.5 ชม. × อัตรา 350.00 บาท = 525.00 บาท (ปัดเศษสตางค์ครึ่งขึ้น) · อัตรา = ของบริการ ถ้าว่างใช้อัตราร้าน
 */
async function buildLine(input, job, user, t) {
  const line_type = common.oneOf(input.line_type, LINE_TYPES, 'line_type');
  const mayOverride = can(user.role, 'sales.price_override');
  const description = String(input.description ?? '').trim().slice(0, 255);
  const row = {
    line_type, service_id: null, product_id: null, pricing: 'flat', qty: 1,
    unit_price_thb: 0, discount_thb: 0, line_total_thb: 0, warranty_days: 0, warranty_km: 0, description,
    is_diagnosis: false, scope: null, expected_minutes: null,
  };
  let list = null; // ราคาตั้งต่อหน่วย (ต่ำกว่านี้หรือมีส่วนลด ต้องมีสิทธิ์ sales.price_override)
  if (line_type === 'customer_part') {
    // R3 + RQ-4: ลูกค้าเอาอะไหล่มาเอง ราคา 0 ไม่ประกันตัวชิ้น ไม่ตัด stock ไม่เข้าบิล
    if (!description) throw bad('REQUIRED', 'description is required', { field: 'description' });
    row.qty = money.int(input.qty ?? 1, 'qty', 1, 100000);
    return row;
  }
  if (line_type === 'part') {
    const p = await Product.findByPk(input.product_id, { transaction: t });
    if (!p || !p.is_active) throw bad('INVALID_PRODUCT', 'Product not found', { field: 'product_id' });
    const customer = job.customer_id ? await job.getCustomer({ transaction: t }) : null;
    const level = customer?.price_level || 'retail';
    const v = p[`price_${level}`];
    list = v > 0 ? v : p.price_retail;
    Object.assign(row, { product_id: p.id, description: description || p.name, qty: money.int(input.qty ?? 1, 'qty', 1, 100000) });
  } else {
    // ค่าแรง: เลือกบริการ (ราคา/แบบคิดเงิน/ประกันจากบริการ) หรือพิมพ์ชื่อเอง (R1)
    const s = input.service_id ? await Service.findByPk(input.service_id, { transaction: t }) : null;
    if (input.service_id && (!s || !s.is_active)) throw bad('INVALID_SERVICE', 'Service not found', { field: 'service_id' });
    if (!s && !description) throw bad('REQUIRED', 'service_id or description is required', { field: 'service_id' });
    row.service_id = s?.id || null;
    row.description = description || s.name;
    row.pricing = common.oneOf(input.pricing || s?.pricing || 'flat', ['flat', 'hourly'], 'pricing');
    if (row.pricing === 'hourly') {
      const shop = (await common.getSettings(t)).repair_hourly_rate_thb;
      const rate = s?.hourly_rate_thb > 0 ? s.hourly_rate_thb : shop;
      if (!(rate > 0) && input.unit_price_thb == null) throw conflict('HOURLY_RATE_NOT_SET', 'Set the hourly labour rate in shop settings or on the service', { field: 'unit_price_thb' });
      list = rate || 0;
      row.qty = hours(input.qty ?? 1, 'qty').toNumber();
    } else {
      list = s ? s.price : null;
      row.qty = money.int(input.qty ?? 1, 'qty', 1, 1000);
    }
    // RQ-2: ประกันตั้งต้นจากบริการ (0 ถ้าไม่ได้ตั้ง) แก้ได้ในบรรทัด
    row.warranty_days = input.warranty_days == null || input.warranty_days === '' ? (s?.warranty_days || 0) : money.int(input.warranty_days, 'warranty_days', 0, 3650);
    row.warranty_km = input.warranty_km == null || input.warranty_km === '' ? (s?.warranty_km || 0) : money.int(input.warranty_km, 'warranty_km', 0, 1000000);
    // B/C RQ-24: ค่าวินิจฉัย = ค่าแรงที่ติ๊ก (ตั้งต้นจากบริการ) · ขอบเขตงาน + เวลาที่คาด · ไม่มีประกันงาน
    row.is_diagnosis = input.is_diagnosis == null ? !!s?.is_diagnosis : input.is_diagnosis === true || input.is_diagnosis === 1 || input.is_diagnosis === '1' || input.is_diagnosis === 'true';
    row.scope = input.scope ? String(input.scope).trim().slice(0, 500) || null : null;
    row.expected_minutes = input.expected_minutes == null || input.expected_minutes === '' ? null : money.int(input.expected_minutes, 'expected_minutes', 1, 10000);
    if (row.is_diagnosis) { row.warranty_days = 0; row.warranty_km = 0; }
  }
  // R-3 / RQ-13: เคลมประกัน — ค่าแรงและอะไหล่ราคา 0 (ร้านรับต้นทุนอะไหล่) ไม่ออกประกันใหม่ · ยังต้องให้ลูกค้าตอบ (C27)
  if (input.warranty_id != null && input.warranty_id !== '') {
    const w = await Warranty.findByPk(money.int(input.warranty_id, 'warranty_id', 1), { transaction: t });
    if (!w || w.vehicle_id !== job.vehicle_id || (!job.vehicle_id && w.customer_id !== job.customer_id)) throw bad('INVALID_WARRANTY', 'Warranty not found for this car', { field: 'warranty_id' });
    if (w.end_date && w.end_date < money.today()) throw conflict('WARRANTY_EXPIRED', 'This warranty has ended', { field: 'warranty_id' });
    if (w.end_km != null && job.odometer_in != null && job.odometer_in > w.end_km) throw conflict('WARRANTY_EXPIRED', 'This warranty has ended (km)', { field: 'warranty_id' });
    Object.assign(row, { unit_price_thb: 0, discount_thb: 0, line_total_thb: 0, warranty_days: 0, warranty_km: 0, warranty_id: w.id });
    return row;
  }
  row.warranty_id = null;
  row.unit_price_thb = input.unit_price_thb == null || input.unit_price_thb === '' ? (list ?? 0) : money.int(input.unit_price_thb, 'unit_price_thb', 0, 1e10);
  row.discount_thb = input.discount_thb == null || input.discount_thb === '' ? 0 : money.int(input.discount_thb, 'discount_thb', 0, 1e10);
  if (list != null && (row.unit_price_thb < list || row.discount_thb > 0) && !mayOverride) {
    throw forbidden('PRICE_OVERRIDE_DENIED', 'Price below list or discount needs approval');
  }
  const gross = new Decimal(row.qty).mul(row.unit_price_thb).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  if (row.discount_thb > gross) throw bad('INVALID_DISCOUNT', 'Discount exceeds line amount', { field: 'discount_thb' });
  row.line_total_thb = gross - row.discount_thb;
  return row;
}

const approvalCount = (jobId, t) => JobApproval.count({ where: { job_id: jobId }, transaction: t });

/** link.check_result_id (R-5 Q7): บรรทัดที่สร้างจากข้อในใบตรวจรถ — ข้อละครั้ง (ล็อกงานแล้วจึงตรวจซ้ำได้แน่นอน) */
function addLine(jobId, data, user, link = {}) {
  return tx(null, async (t) => { const job = await lockRepair(jobId, t); await addLineIn(job, data, user, link, t); return job.id; });
}
/** ใน transaction ที่ล็อกงานแล้ว → คืนเลขบรรทัด */
async function addLineIn(job, data, user, link, t) {
    if (link.check_result_id && await JobEstimateLine.count({ where: { job_id: job.id, check_result_id: link.check_result_id }, transaction: t })) {
      throw conflict('ALREADY_IN_ESTIMATE', 'This finding is already in the estimate');
    }
    const row = await buildLine(data, job, user, t);
    const round = (await approvalCount(job.id, t)) + 1;
    // C113 งานเพิ่ม (หลังลูกค้าตอบใบแรกแล้ว) + เปิดค่าตั้ง: ผู้จัดการเพิ่มเอง = ผ่านผู้จัดการแล้ว · คนอื่น = รอผู้จัดการ
    const mgr = round > 1 && can(user.role, 'jobs.approve') && (await common.getSettings(t)).extra_work_manager_approval ? { manager_approved_by: user.id, manager_approved_at: new Date() } : {};
    const line = await JobEstimateLine.create({ ...row, ...mgr, job_id: job.id, round, status: 'pending', user_id: user.id, check_result_id: link.check_result_id || null }, { transaction: t });
    await common.audit(user, 'estimate_add', 'job_order', job.id, { line: line.id, type: row.line_type, description: row.description, qty: row.qty, total_thb: row.line_total_thb, round }, t);
    return line.id;
}

async function pendingLine(job, lineId, t) {
  const line = await JobEstimateLine.findOne({ where: { id: lineId, job_id: job.id }, transaction: t, lock: t.LOCK.UPDATE });
  if (!line) throw notFound('Estimate line');
  if (line.status !== 'pending') throw conflict('LINE_DECIDED', 'The customer already answered this line'); // C30
  return line;
}

function updateLine(jobId, lineId, data, user) {
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    const line = await pendingLine(job, lineId, t);
    const merged = {
      line_type: line.line_type, service_id: line.service_id, product_id: line.product_id, pricing: line.pricing,
      description: line.description, qty: line.qty, unit_price_thb: line.unit_price_thb, discount_thb: line.discount_thb,
      warranty_days: line.warranty_days, warranty_km: line.warranty_km, warranty_id: line.warranty_id,
      is_diagnosis: line.is_diagnosis, scope: line.scope, expected_minutes: line.expected_minutes, ...data,
    };
    const row = await buildLine(merged, job, user, t);
    const before = { qty: line.qty, unit_price_thb: line.unit_price_thb, discount_thb: line.discount_thb, total_thb: line.line_total_thb };
    // C113 แก้บรรทัดที่ผู้จัดการอนุมัติแล้ว = ต้องอนุมัติใหม่ (เว้นผู้จัดการแก้เอง)
    const reMgr = line.manager_approved_at ? (can(user.role, 'jobs.approve') ? { manager_approved_by: user.id, manager_approved_at: new Date() } : { manager_approved_by: null, manager_approved_at: null }) : {};
    await line.update({ ...row, ...reMgr }, { transaction: t });
    await common.audit(user, 'estimate_update', 'job_order', job.id, { line: line.id, before, after: { qty: row.qty, unit_price_thb: row.unit_price_thb, discount_thb: row.discount_thb, total_thb: row.line_total_thb } }, t);
    return job.id;
  });
}

function removeLine(jobId, lineId, user) {
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    const line = await pendingLine(job, lineId, t);
    await line.destroy({ transaction: t });
    await common.audit(user, 'estimate_remove', 'job_order', job.id, { line: line.id, description: line.description, total_thb: line.line_total_thb }, t);
    return job.id;
  });
}

/**
 * มัดจำที่ต้องเก็บ (R4) = กฎที่ตรงและ % สูงสุด × ยอดที่ลูกค้าอนุมัติแล้ว (ปัดขึ้นเป็นสตางค์) · ไม่มีกฎ = 0
 * เช่น อนุมัติ 12,345.00 บาท กฎ "≥ 10,000 บาท เก็บ 30%" → 3,703.50 บาท
 */
async function depositInfo(job, t) {
  const approved = await JobEstimateLine.sum('line_total_thb', { where: { job_id: job.id, status: 'approved' }, transaction: t });
  const approved_thb = new Decimal(approved || 0).mul(100).toNumber();
  const systems = Array.isArray(job.system_ids) ? job.system_ids.map(Number) : [];
  const rules = await DepositRule.findAll({ where: { is_active: true }, transaction: t });
  let rule = null;
  for (const r of rules) {
    if (r.repair_system_id && !systems.includes(r.repair_system_id)) continue;
    if (approved_thb < r.min_total_thb) continue;
    if (!rule || r.percent > rule.percent) rule = r;
  }
  const required_thb = rule ? new Decimal(approved_thb).mul(rule.percent).div(100).ceil().toNumber() : 0;
  const order = job.order_id ? await SalesOrder.findByPk(job.order_id, { attributes: ['id', 'paid_thb', 'status'], transaction: t }) : null;
  const paid_thb = order ? order.paid_thb : 0;
  return {
    approved_thb, required_thb, paid_thb, short_thb: Math.max(required_thb - paid_thb, 0),
    rule: rule ? { id: rule.id, percent: rule.percent, min_total_thb: rule.min_total_thb, repair_system_id: rule.repair_system_id } : null,
    waived: !!job.deposit_waived_at,
  };
}

/**
 * บันทึกคำตอบลูกค้า (R7, C28): ทุกบรรทัดที่รอต้องตอบในครั้งเดียว อนุมัติ/ไม่อนุมัติ
 * in_store = พนักงานยืนยันว่าลูกค้ายืนยันบนจอแล้ว · whatsapp = ต้องแนบภาพหน้าจอคำตอบ
 * within_limit (RQ-6) = ซ่อมเพิ่มที่ยอดรอบนี้ไม่เกินวงเงินที่ร้านตั้ง (ตั้งต้น 0 = ปิด) และเคยอนุมัติมาก่อนแล้ว
 */
function approve(jobId, data, evidencePath, user) {
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    const pending = await JobEstimateLine.findAll({ where: { job_id: job.id, status: 'pending' }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
    if (!pending.length) throw conflict('NOTHING_TO_APPROVE', 'There are no lines waiting for the customer');
    const ids = (v, name) => {
      if (v == null) return [];
      if (!Array.isArray(v)) throw bad('INVALID_VALUE', `${name} must be an array`, { field: name });
      return [...new Set(v.map((x) => money.int(x, name, 1)))];
    };
    const approvedIds = ids(data.approved_ids, 'approved_ids');
    const declinedIds = ids(data.declined_ids, 'declined_ids');
    const pendingIds = pending.map((l) => l.id);
    const answered = [...approvedIds, ...declinedIds];
    if (approvedIds.some((x) => declinedIds.includes(x)) || answered.length !== pendingIds.length || !pendingIds.every((x) => answered.includes(x))) {
      throw bad('APPROVAL_INCOMPLETE', 'Answer every waiting line once (approve or decline)', { field: 'approved_ids', pending: pendingIds });
    }
    if ((await common.getSettings(t)).extra_work_manager_approval) {
      const waiting = pending.filter((l) => l.round > 1 && !l.manager_approved_at);
      if (waiting.length) throw conflict('MANAGER_APPROVAL_REQUIRED', 'A manager must approve the extra work before the customer answers', { names: waiting.slice(0, 5).map((l) => l.description), ids: waiting.map((l) => l.id) });
    }
    const channel = common.oneOf(data.channel, CHANNELS, 'channel');
    const approvedLines = pending.filter((l) => approvedIds.includes(l.id));
    const approved_thb = approvedLines.reduce((a, l) => a + l.line_total_thb, 0);
    const declined_thb = pending.filter((l) => declinedIds.includes(l.id)).reduce((a, l) => a + l.line_total_thb, 0);
    if (channel === 'in_store' && data.customer_confirmed !== true) throw bad('CONFIRM_REQUIRED', 'Tick that the customer confirmed on screen', { field: 'customer_confirmed' });
    if (channel === 'whatsapp' && !evidencePath) throw bad('EVIDENCE_REQUIRED', 'Attach a screenshot of the customer reply', { field: 'file' });
    if (channel === 'within_limit') {
      const limit = (await common.getSettings(t)).repair_extra_auto_approve_thb;
      if (!(limit > 0)) throw conflict('WITHIN_LIMIT_OFF', 'The shop has not set an extra-repair limit; ask the customer');
      if (!(await approvalCount(job.id, t))) throw conflict('WITHIN_LIMIT_FIRST', 'The first estimate must be approved by the customer');
      if (approved_thb > limit) throw conflict('OVER_LIMIT', `Extra repair ${approved_thb} is over the limit ${limit}; ask the customer`, { limit, approved_thb });
    }
    const free = common.confirmZero(approvedLines.filter((l) => l.line_type === 'labor' && !l.warranty_id && !l.unit_price_thb).map((l) => l.description), data.confirm_zero);
    const note = data.note == null ? null : String(data.note).trim().slice(0, 255) || null;
    const approval = await JobApproval.create({
      job_id: job.id, channel, approved_ids: approvedIds, declined_ids: declinedIds, approved_thb, declined_thb,
      evidence_path: evidencePath || null, note, user_id: user.id,
    }, { transaction: t });

    // ค่าแรง + อะไหล่ร้านที่อนุมัติ → บิลเปิดของงาน (สร้างครั้งแรก) · อะไหล่ลูกค้าไม่เข้าบิล
    const depBefore = job.deposit_waived_at && !job.started_at ? await depositInfo(job, t) : null;
    const billable = approvedLines.filter((l) => l.line_type !== 'customer_part');
    let order = null;
    if (billable.length) {
      order = job.order_id ? await sales.lockOrder(job.order_id, t) : await sales.openJobOrder({ customer_id: job.customer_id, vehicle_id: job.vehicle_id, note: job.number }, user, t);
      const products = new Map((await Product.findAll({ where: { id: { [Op.in]: billable.filter((l) => l.product_id).map((l) => l.product_id) } }, transaction: t })).map((p) => [p.id, p]));
      const rows = billable.map((l) => {
        const hourly = l.pricing === 'hourly';
        const gross = l.line_total_thb + l.discount_thb;
        const p = products.get(l.product_id);
        return {
          item_type: l.line_type === 'part' ? 'product' : 'service', product_id: l.product_id, service_id: l.service_id,
          // บิลเก็บจำนวนเต็ม: ค่าแรงชั่วโมงเป็น 1 รายการ ราคา = ชั่วโมง × อัตรา (ชั่วโมงอยู่ในชื่อรายการ)
          description: (hourly ? `${l.description} · ${l.qty} h` : l.description).slice(0, 255),
          qty: hourly ? 1 : l.qty, unit_price_thb: hourly ? gross : l.unit_price_thb, discount_thb: l.discount_thb, line_total_thb: l.line_total_thb,
          warranty_months: p?.warranty_months || 0, warranty_km: p?.warranty_km || 0, warranty_terms: p?.warranty_terms || null,
        };
      });
      const itemIds = await sales.appendJobItems(order, rows, user, t);
      for (const [i, l] of billable.entries()) l.order_item_id = itemIds[i];
      if (!job.order_id) await job.update({ order_id: order.id }, { transaction: t });
    }
    for (const l of pending) {
      const ok = approvedIds.includes(l.id);
      await l.update({ status: ok ? 'approved' : 'declined', approval_id: approval.id, ...(ok && l.order_item_id ? { order_item_id: l.order_item_id } : {}) }, { transaction: t });
    }
    const dep = await depositInfo(job, t);
    // การอนุญาตเริ่มโดยมัดจำไม่ครบใช้กับยอดตอนที่อนุญาตเท่านั้น — ก่อนเริ่มซ่อมถ้ามัดจำที่ต้องเก็บสูงขึ้น ผู้จัดการต้องอนุญาตใหม่
    await resetWaiver(job, depBefore, dep, user, t);
    await common.audit(user, 'estimate_approval', 'job_order', job.id, {
      approval: approval.id, channel, approved_ids: approvedIds, declined_ids: declinedIds, approved_thb, declined_thb,
      order: order?.number, deposit_required_thb: dep.required_thb, evidence: !!evidencePath, ...free,
    }, t);
    // แจ้งช่างว่าลูกค้าตอบแล้ว · มัดจำยังไม่ครบ = ฝ่ายขายเก็บ / ผู้จัดการตัดสิน (ไม่มียอดเงินในข้อความ)
    await notifyJob(job, 'customer_answered', { user_ids: await techIds(job, t), data: { approved: approvedIds.length, declined: declinedIds.length } }, user, t);
    if (!job.started_at && dep.short_thb > 0 && !job.deposit_waived_at) await notifyJob(job, 'deposit_needed', { roles: ['sales', 'manager'] }, user, t);
    return job.id;
  });
}

const techIds = async (job, t) => (await JobTechnician.findAll({ where: { job_id: job.id }, attributes: ['user_id'], raw: true, transaction: t })).map((x) => x.user_id);

/** การอนุญาตเริ่มโดยมัดจำไม่ครบใช้กับยอดตอนที่อนุญาต: ก่อนเริ่มซ่อม ยอดที่ต้องเก็บสูงขึ้น = ผู้จัดการต้องอนุญาตใหม่ (C72) */
async function resetWaiver(job, before, after, user, t) {
  if (!before || !job.deposit_waived_at || job.started_at || after.required_thb <= before.required_thb || after.short_thb <= 0) return;
  await common.audit(user, 'deposit_waiver_reset', 'job_order', job.id, { reason: job.deposit_waive_reason, waived_by: job.deposit_waived_by, required_before_thb: before.required_thb, required_thb: after.required_thb }, t);
  await job.update({ deposit_waived_by: null, deposit_waived_at: null, deposit_waive_reason: null }, { transaction: t });
}

/** RQ-1: มัดจำไม่ครบ ผู้จัดการ (jobs.approve) อนุญาตให้เริ่มซ่อมได้ — ต้องมีเหตุผล บันทึกผู้อนุญาต เวลา และยอดตอนอนุญาต */
function waiveDeposit(jobId, data, user) {
  return tx(null, async (t) => {
    if (!can(user.role, 'jobs.approve')) throw forbidden('FORBIDDEN', 'Only a manager can allow work without the deposit');
    const job = await lockRepair(jobId, t);
    const reason = String(data.reason ?? '').trim().slice(0, 255);
    if (!reason) throw bad('REASON_REQUIRED', 'A reason is required', { field: 'reason' });
    const dep = await depositInfo(job, t);
    if (dep.short_thb <= 0) throw conflict('DEPOSIT_NOT_SHORT', 'The deposit is already paid or not required');
    if (job.deposit_waived_at) throw conflict('DEPOSIT_WAIVED', 'Already allowed');
    await job.update({ deposit_waived_by: user.id, deposit_waived_at: new Date(), deposit_waive_reason: reason }, { transaction: t });
    await common.audit(user, 'deposit_waiver', 'job_order', job.id, { reason, required_thb: dep.required_thb, paid_thb: dep.paid_thb, short_thb: dep.short_thb }, t);
    await notifyJob(job, 'deposit_waived', { roles: ['owner'], user_ids: await techIds(job, t), data: { text: reason } }, user, t);
    return job.id;
  });
}

/** ก่อนย้ายไป "กำลังซ่อม": ต้องมีคำตอบลูกค้าแล้ว (C27) และมัดจำครบ หรือผู้จัดการอนุญาต (RQ-1) */
async function assertCanStart(job, t) {
  if (!(await approvalCount(job.id, t))) throw conflict('APPROVAL_REQUIRED', 'Record the customer answer to the estimate first');
  // C42: ลูกค้าไม่อนุมัติรายการซ่อมเลย (ปฏิเสธทั้งหมด หรืออนุมัติแค่ค่ากวดวิเคราะ) → เริ่มซ่อมไม่ได้
  // ทางออก: เพิ่มรายการแล้วขอคำตอบใหม่ · ปิดบิลค่ากวดวิเคราะ · หรือส่งรถคืนไม่ซ่อม
  if (!(await JobEstimateLine.count({ where: { job_id: job.id, status: 'approved', is_diagnosis: false }, transaction: t }))) {
    throw conflict('NO_APPROVED_WORK', 'The customer approved no repair work');
  }
  // C73: ต้องมีช่างรับผิดชอบก่อนเริ่มซ่อม (เบิกอะไหล่ ชั่วโมง ค่าคอม และ QC อ้างถึงช่างในงาน)
  if (!(await techIds(job, t)).length) throw conflict('NO_TECHNICIAN', 'Assign a technician before starting the repair');
  const dep = await depositInfo(job, t);
  if (dep.short_thb > 0 && !job.deposit_waived_at) {
    throw conflict('DEPOSIT_REQUIRED', `Deposit ${dep.required_thb} required, received ${dep.paid_thb}`, { required_thb: dep.required_thb, paid_thb: dep.paid_thb, short_thb: dep.short_thb });
  }
}

/** ข้อมูลเสริมของหน้างานซ่อม */
async function meta(job) {
  const s = await common.getSettings();
  return {
    deposit: await depositInfo(job),
    estimate_meta: { hourly_rate_thb: s.repair_hourly_rate_thb, extra_auto_approve_thb: s.repair_extra_auto_approve_thb, next_round: (await approvalCount(job.id)) + 1 },
  };
}

/** C113 ผู้จัดการอนุมัติงานเพิ่ม (ก่อนส่งให้ลูกค้า) · ไม่สร้างเงิน · กดซ้ำ = ไม่เปลี่ยน */
function managerApprove(jobId, lineId, user) {
  return tx(null, async (t) => {
    const job = await lockRepair(jobId, t);
    const line = await pendingLine(job, lineId, t);
    if (line.manager_approved_at) return job.id;
    await line.update({ manager_approved_by: user.id, manager_approved_at: new Date() }, { transaction: t });
    await common.audit(user, 'estimate_manager_approve', 'job_order', job.id, { line: line.id, description: line.description, total_thb: line.line_total_thb }, t);
    return job.id;
  });
}

module.exports = { managerApprove, addLine, addLineIn, resetWaiver, updateLine, removeLine, approve, waiveDeposit, depositInfo, assertCanStart, meta, buildLine };
