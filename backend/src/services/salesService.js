// ขาย: ใบเสนอราคา → ใบสั่งขาย → ส่งสินค้า (ตัด stock FIFO, รับรู้รายได้) → รับชำระ → คืนสินค้า
const {
  sequelize, Op, tx, Product, Service, Customer, Vehicle, User, Warehouse,
  Quotation, QuotationItem, SalesOrder, SalesOrderItem, Delivery, DeliveryItem,
  Payment, PaymentLine, Installment, SalesReturn, SalesReturnItem, JobOrder, DepositForfeit, OrderContact, ItemSerial, Category, JobEstimateLine,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');

const CHANNELS = ['store', 'phone', 'online', 'wholesale'];
const TERMS = ['cash', 'credit', 'installment'];

// ---------- คำนวณรายการและยอดรวม ----------

async function buildItems(input, customer, user, t) {
  if (!Array.isArray(input) || input.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
  const level = customer?.price_level || 'retail';
  const mayOverride = can(user.role, 'sales.price_override');
  const rows = [];
  for (const [i, it] of input.entries()) {
    const item_type = common.oneOf(it.item_type, ['product', 'service'], `items[${i}].item_type`);
    const qty = money.int(it.qty, `items[${i}].qty`, 1, 100000);
    let list; let description; let product_id = null; let service_id = null;
    let warranty = { warranty_months: 0, warranty_km: 0, warranty_terms: null };
    if (item_type === 'product') {
      const p = await Product.findByPk(it.product_id, { transaction: t });
      if (!p || !p.is_active) throw bad('INVALID_PRODUCT', `items[${i}]: product not found`);
      const v = p[`price_${level}`]; // ระดับที่ไม่ได้ตั้งราคา → ใช้ราคาปลีก
      list = v > 0 ? v : p.price_retail; description = p.name; product_id = p.id;
      // ประกันตอนขาย: คัดลอกจากสินค้า แก้สินค้าทีหลังไม่กระทบบิลนี้
      warranty = { warranty_months: p.warranty_months || 0, warranty_km: p.warranty_km || 0, warranty_terms: p.warranty_terms || null };
    } else {
      const s = await Service.findByPk(it.service_id, { transaction: t });
      if (!s || !s.is_active) throw bad('INVALID_SERVICE', `items[${i}]: service not found`);
      list = s.price; description = s.name; service_id = s.id;
    }
    if (it.description != null && typeof it.description !== 'string') throw bad('INVALID_VALUE', `items[${i}].description must be text`, { field: `items[${i}].description` });
    const unit_price_thb = it.unit_price_thb == null ? list : money.int(it.unit_price_thb, `items[${i}].unit_price_thb`, 0, 1e10);
    const discount_thb = it.discount_thb == null ? 0 : money.int(it.discount_thb, `items[${i}].discount_thb`, 0);
    if ((unit_price_thb < list || discount_thb > 0) && !mayOverride) {
      throw forbidden('PRICE_OVERRIDE_DENIED', `items[${i}]: price below list or discount needs approval`);
    }
    const gross = qty * unit_price_thb;
    if (discount_thb > gross) throw bad('INVALID_DISCOUNT', `items[${i}]: discount exceeds line amount`);
    rows.push({
      item_type, product_id, service_id, description: ((it.description && it.description.trim()) || description).slice(0, 255),
      qty, unit_price_thb, discount_thb, line_total_thb: gross - discount_thb, ...warranty,
    });
  }
  return rows;
}

async function buildTotals(rows, discountInput, user, t) {
  const subtotal_thb = rows.reduce((a, r) => a + r.line_total_thb, 0);
  const discount_thb = discountInput == null ? 0 : money.int(discountInput, 'discount_thb', 0);
  if (discount_thb > subtotal_thb) throw bad('INVALID_DISCOUNT', 'Discount exceeds subtotal');
  if (discount_thb > 0 && !can(user.role, 'sales.price_override')) throw forbidden('PRICE_OVERRIDE_DENIED', 'Bill discount needs approval');
  const total_thb = subtotal_thb - discount_thb;
  const s = await common.getSettings(t);
  const vat_thb = s.vat_enabled ? money.vatIncluded(total_thb, s.vat_rate) : 0;
  const nets = money.allocate(total_thb, rows.map((r) => r.line_total_thb));
  rows.forEach((r, i) => { r.net_total_thb = nets[i]; });
  return { subtotal_thb, discount_thb, total_thb, vat_thb };
}

async function loadParty(data, t) {
  let customer = null; let vehicle = null;
  if (data.customer_id) {
    customer = await Customer.findByPk(data.customer_id, { transaction: t });
    if (!customer) throw bad('INVALID_CUSTOMER', 'Customer not found');
  }
  if (data.vehicle_id) {
    vehicle = await Vehicle.findByPk(data.vehicle_id, { transaction: t });
    if (!vehicle || (customer && vehicle.customer_id !== customer.id)) throw bad('INVALID_VEHICLE', 'Vehicle not found for this customer');
  }
  return { customer, vehicle };
}

// ---------- ใบเสนอราคา ----------
function createQuotation(data, user) {
  return tx(null, async (t) => {
    const { customer, vehicle } = await loadParty(data, t);
    const quote_date = common.docDate(data.quote_date, user, 'quote_date');
    const rows = await buildItems(data.items, customer, user, t);
    const free = common.confirmZero(freeServices(rows), data.confirm_zero);
    const totals = await buildTotals(rows, data.discount_thb, user, t);
    const number = await common.nextNumber('QT', t);
    const q = await Quotation.create({
      number, customer_id: customer?.id || null, vehicle_id: vehicle?.id || null,
      quote_date,
      valid_until: data.valid_until ? money.dateOnly(data.valid_until, 'valid_until') : null,
      ...totals, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    await QuotationItem.bulkCreate(rows.map(({ net_total_thb, ...r }) => ({ ...r, quotation_id: q.id })), { transaction: t });
    if (free.zero_price) await common.audit(user, 'create', 'quotation', q.id, { number, total_thb: totals.total_thb, ...free }, t);
    return q.id;
  });
}

async function getQuotation(id) {
  const q = await Quotation.findByPk(id, {
    include: [
      { model: QuotationItem, as: 'items' }, { model: Customer, as: 'customer' }, { model: Vehicle, as: 'vehicle' },
      { model: User, as: 'user', attributes: ['id', 'full_name'] },
    ],
    order: [[{ model: QuotationItem, as: 'items' }, 'id', 'ASC']],
  });
  if (!q) throw notFound('Quotation');
  return q;
}

async function listQuotations(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.q) where.number = { [Op.like]: `%${query.q}%` };
  const { rows, count } = await Quotation.findAndCountAll({
    where, limit, offset, order: [['id', 'DESC']], include: [{ model: Customer, as: 'customer', attributes: ['id', 'code', 'name'] }],
  });
  return { rows, count, page, limit };
}

function cancelQuotation(id, user) {
  return tx(null, async (t) => {
    const q = await Quotation.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!q) throw notFound('Quotation');
    if (q.status !== 'open') throw conflict('QUOTATION_CLOSED', `Quotation is ${q.status}`);
    await q.update({ status: 'cancelled' }, { transaction: t });
    await common.audit(user, 'cancel', 'quotation', q.id, { number: q.number }, t);
    return q.id;
  });
}

/** แปลงใบเสนอราคาเป็นใบสั่งขาย (คงราคาตามใบเสนอราคา) */
function convertQuotation(id, data, user) {
  return tx(null, async (t) => {
    const q = await Quotation.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE, include: [{ model: QuotationItem, as: 'items' }] });
    if (!q) throw notFound('Quotation');
    if (q.status !== 'open') throw conflict('QUOTATION_CLOSED', `Quotation is ${q.status}`);
    const orderId = await createOrder({
      ...data, customer_id: q.customer_id, vehicle_id: q.vehicle_id, discount_thb: q.discount_thb, quotation_id: q.id,
      items: q.items.map((i) => ({
        item_type: i.item_type, product_id: i.product_id, service_id: i.service_id, description: i.description,
        qty: i.qty, unit_price_thb: i.unit_price_thb, discount_thb: i.discount_thb,
      })),
    }, user, t, { trustedPrices: true });
    await q.update({ status: 'converted', sales_order_id: orderId }, { transaction: t });
    return orderId;
  });
}

// ---------- กันรับเงินซ้ำ (กฎ E9) ----------
function clientRef(v) {
  if (v == null || v === '') return null;
  const s = String(v);
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(s)) throw bad('INVALID_VALUE', 'client_ref must be 8-40 chars [A-Za-z0-9_-]', { field: 'client_ref' });
  return s;
}
const findByRef = (client_ref, t) => (client_ref ? Payment.findOne({ where: { client_ref }, transaction: t }) : null);

/** ส่ง client_ref เดิมซ้ำ (กดซ้ำ/เน็ตหลุดแล้วส่งใหม่) → คืนผลเดิม ไม่สร้างเอกสารใหม่ */
async function once(ref, pick, fn) {
  const prev = await findByRef(ref);
  if (prev) return pick(prev);
  try {
    return await fn();
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError' && ref) { const p = await findByRef(ref); if (p) return pick(p); }
    throw e;
  }
}

// ---------- ใบสั่งขาย ----------
/** บิลที่ใช้ client_ref นี้แล้ว (บิลเก็บเอง audit MED-2 · บิลเก่าก่อน migration 022 ดูจากใบรับเงิน) */
async function orderIdByRef(ref) {
  const o = await SalesOrder.findOne({ where: { client_ref: ref }, attributes: ['id'] });
  if (o) return o.id;
  const p = await findByRef(ref);
  return p ? p.order_id : null;
}
/** สร้างบิลซ้ำด้วย client_ref เดิม (กดซ้ำ/เน็ตหลุด) → คืนบิลเดิม แม้บิลนั้นยังไม่รับเงิน */
async function onceOrder(ref, fn) {
  const prev = await orderIdByRef(ref);
  if (prev) return prev;
  try {
    return await fn();
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError') { const id = await orderIdByRef(ref); if (id) return id; }
    throw e;
  }
}

function createOrder(data, user, t0, opts = {}) {
  const ref = clientRef(data.client_ref);
  if (ref && !t0 && !opts.refChecked) return onceOrder(ref, () => createOrder(data, user, null, { ...opts, refChecked: true }));
  return tx(t0, async (t) => {
    const { customer, vehicle } = await loadParty(data, t);
    const payment_term = common.oneOf(data.payment_term || 'cash', TERMS, 'payment_term');
    if (payment_term !== 'cash' && !(await common.getSettings(t)).credit_enabled) {
      // กฎ D16: ร้านไม่ขายติดหนี้ — ปิดไว้เป็นค่าเริ่มต้น เปิดได้ที่ตั้งค่า › ร้าน (บิลติดหนี้/ผ่อนเดิมยังรับชำระ/ส่งของได้ตามปกติ)
      throw bad('CREDIT_DISABLED', 'Credit and installment sales are turned off in shop settings', { field: 'payment_term' });
    }
    if (payment_term !== 'cash' && !customer) throw bad('CUSTOMER_REQUIRED', 'Credit or installment sale needs a customer');
    // ราคาจากใบเสนอราคาผ่านการตรวจสิทธิ์มาแล้วตอนสร้าง จึงไม่ตรวจซ้ำ
    const pricingUser = opts.trustedPrices ? { ...user, role: 'owner' } : user;
    const order_date = common.docDate(data.order_date, user, 'order_date');
    const rows = await buildItems(data.items, customer, pricingUser, t);
    const free = common.confirmZero(freeServices(rows), data.confirm_zero);
    const totals = await buildTotals(rows, data.discount_thb, pricingUser, t);
    const warehouse = await stock.mustWarehouse(data.warehouse_id || (await stock.defaultWarehouseId(t)), t);

    let due_date = null;
    if (payment_term === 'credit') {
      const d = new Date(`${order_date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + (customer.credit_days || 0));
      due_date = d.toISOString().slice(0, 10);
    }
    let plan = [];
    if (payment_term === 'installment') {
      if (!Array.isArray(data.installments) || data.installments.length === 0) throw bad('INSTALLMENTS_REQUIRED', 'Installment plan is required');
      plan = data.installments.map((x, i) => ({
        seq: i + 1, due_date: money.dateOnly(x.due_date, `installments[${i}].due_date`), amount_thb: money.int(x.amount_thb, `installments[${i}].amount_thb`, 1),
      }));
      const sum = plan.reduce((a, x) => a + x.amount_thb, 0);
      if (sum !== totals.total_thb) throw bad('INSTALLMENT_MISMATCH', `Installments total ${sum} must equal bill total ${totals.total_thb}`);
      due_date = plan[plan.length - 1].due_date;
    }
    if (data.salesperson_id && !(await User.findByPk(data.salesperson_id, { transaction: t }))) throw bad('INVALID_USER', 'Salesperson not found');
    // ตรวจหลังข้อมูลรายการ/ราคาผ่านแล้ว
    // กฎ D19 (เจ้าของยืนยัน 2026-11-17): บิลสั่งจอง (ยังไม่ส่งสินค้า) ต้องมีลูกค้าที่มีเบอร์โทร ไว้โทรแจ้งมารับของ (D18)
    // ไม่ใช้กับใบงานบริการ (รถอยู่ที่ร้าน) · บิลสั่งจองเดิมที่สร้างก่อนกฎนี้ไม่กระทบ
    const isPreorder = !data.deliver_now && !opts.job && (data.items || []).some((i) => (i.item_type || 'product') === 'product');
    if (isPreorder && !customer) throw bad('PREORDER_CUSTOMER_REQUIRED', 'A pre-order needs a customer with a phone number', { field: 'customer_id' });
    if (isPreorder && !String(customer.phone || '').trim()) throw bad('PREORDER_PHONE_REQUIRED', 'The customer needs a phone number for a pre-order', { field: 'customer_id', customer_id: customer.id });

    const number = await common.nextNumber('SO', t);
    const order = await SalesOrder.create({
      number, quotation_id: data.quotation_id || null, customer_id: customer?.id || null, vehicle_id: vehicle?.id || null,
      warehouse_id: warehouse.id, order_date, channel: common.oneOf(data.channel || 'store', CHANNELS, 'channel'),
      ...totals, payment_term, due_date, salesperson_id: data.salesperson_id || user.id, note: data.note || null, user_id: user.id, client_ref: ref,
    }, { transaction: t });
    await SalesOrderItem.bulkCreate(rows.map((r) => ({ ...r, order_id: order.id })), { transaction: t });
    if (plan.length) await Installment.bulkCreate(plan.map((p) => ({ ...p, order_id: order.id })), { transaction: t });
    await common.audit(user, 'create', 'sales_order', order.id, { number, total_thb: totals.total_thb, ...free }, t);

    const locked = await lockOrder(order.id, t);
    if (Array.isArray(data.payments) && data.payments.length) {
      await payInner(locked, { lines: data.payments, change_currency: data.change_currency, client_ref: data.client_ref, pay_date: order_date, type: data.deliver_now ? 'payment' : undefined }, user, t);
    }
    if (data.deliver_now) {
      await deliverInner(locked, { delivery_date: order_date, approve_credit: data.approve_credit }, user, t);
    }
    return order.id;
  });
}

// ---------- บิลของงานซ่อม (R-2) ----------
/** เปิดบิลว่าง (สถานะ open) ให้งานซ่อม — รายการเข้าเมื่อลูกค้าอนุมัติใบประเมิน · ไม่ใช่สั่งจอง (กฎ D19 ไม่ใช้: รถอยู่ที่ร้าน) */
async function openJobOrder({ customer_id, vehicle_id, note }, user, t) {
  const warehouse = await stock.mustWarehouse(await stock.defaultWarehouseId(t), t);
  const number = await common.nextNumber('SO', t);
  const order = await SalesOrder.create({
    number, customer_id, vehicle_id, warehouse_id: warehouse.id, order_date: money.today(), channel: 'store', status: 'open',
    subtotal_thb: 0, discount_thb: 0, total_thb: 0, vat_thb: 0, payment_term: 'cash', salesperson_id: user.id, note: note || null, user_id: user.id,
  }, { transaction: t });
  await common.audit(user, 'create', 'sales_order', order.id, { number, total_thb: 0, source: 'repair' }, t);
  return order;
}

/**
 * เพิ่มรายการที่ลูกค้าอนุมัติเข้าบิลเปิดของงานซ่อม แล้วคำนวณยอดรวม/VAT/ยอดสุทธิต่อบรรทัดใหม่ทั้งบิล
 * rows ผ่านการตรวจราคาและสิทธิ์มาแล้วตอนสร้างบรรทัดใบประเมิน · คืน id ของบรรทัดบิลตามลำดับ rows
 */
async function appendJobItems(order, rows, user, t) {
  if (order.status !== 'open') throw conflict('ORDER_CLOSED', `Order is ${order.status}`);
  const created = [];
  for (const r of rows) created.push(await SalesOrderItem.create({ ...r, order_id: order.id }, { transaction: t }));
  const total_thb = await recalcOrder(order, t);
  await common.audit(user, 'append_items', 'sales_order', order.id, { number: order.number, added: rows.length, total_thb }, t);
  return created.map((x) => x.id);
}

/** คำนวณยอดบิลใหม่จากบรรทัด (ยอดรวม, VAT รวมใน, กระจายส่วนลดท้ายบิลลงบรรทัด) — บิลงานที่ยังเปิด */
async function recalcOrder(order, t) {
  const all = await SalesOrderItem.findAll({ where: { order_id: order.id }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
  const subtotal_thb = all.reduce((a, r) => a + r.line_total_thb, 0);
  const total_thb = subtotal_thb - order.discount_thb;
  if (total_thb < 0) throw bad('INVALID_DISCOUNT', 'Discount exceeds subtotal');
  const st = await common.getSettings(t);
  const vat_thb = st.vat_enabled ? money.vatIncluded(total_thb, st.vat_rate) : 0;
  const nets = money.allocate(total_thb, all.map((r) => r.line_total_thb));
  for (const [i, r] of all.entries()) if (r.net_total_thb !== nets[i]) await r.update({ net_total_thb: nets[i] }, { transaction: t });
  await order.update({ subtotal_thb, total_thb, vat_thb }, { transaction: t });
  return total_thb;
}

async function lockOrder(id, t) {
  const order = await SalesOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!order) throw notFound('Sales order');
  return order;
}

const balanceOf = (o) => o.total_thb - o.returned_thb - o.paid_thb;

/** ยอดค้างรวมของลูกค้า (เฉพาะบิลที่ส่งสินค้าแล้วบางส่วน/ทั้งหมด) ไม่รวมบิล excludeId */
async function customerExposure(customer_id, excludeId, t) {
  const where = { customer_id, status: { [Op.in]: ['partial', 'delivered'] } };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  const rows = await SalesOrder.findAll({ where, attributes: ['total_thb', 'returned_thb', 'paid_thb'], transaction: t });
  return rows.reduce((a, o) => a + Math.max(balanceOf(o), 0), 0);
}

// ---------- ส่งสินค้า ----------
async function deliverInner(order, data, user, t) {
  if (!['open', 'partial'].includes(order.status)) throw conflict('ORDER_CLOSED', `Order is ${order.status}`);
  const items = await SalesOrderItem.findAll({ where: { order_id: order.id }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
  const byId = new Map(items.map((x) => [x.id, x]));
  let lines;
  if (Array.isArray(data.items) && data.items.length) {
    const seen = new Set();
    lines = data.items.map((it, i) => {
      const item = byId.get(Number(it.order_item_id));
      if (!item || seen.has(item.id)) throw bad('INVALID_ORDER_ITEM', `items[${i}].order_item_id invalid or duplicated`);
      seen.add(item.id);
      const qty = money.int(it.qty, `items[${i}].qty`, 1);
      if (qty > item.qty - item.delivered_qty) throw conflict('OVER_DELIVERY', `Only ${item.qty - item.delivered_qty} left to deliver`, { order_item_id: item.id });
      return { item, qty };
    });
  } else {
    lines = items.filter((x) => x.delivered_qty < x.qty).map((item) => ({ item, qty: item.qty - item.delivered_qty }));
  }
  if (lines.length === 0) throw conflict('NOTHING_TO_DELIVER', 'All items already delivered');

  const warehouse = await stock.mustWarehouse(data.warehouse_id || order.warehouse_id, t);
  // C99: ของที่จองให้ใบงานติดตั้งอื่นขายไม่ได้ · ของที่งานซ่อม/ติดตั้งใช้ไปแล้ว (lotWhere) ไม่ต้องตรวจ
  if (!data.lotWhere && !data.fromJob) await require('./installJobService').assertSellable(order, lines, warehouse.id, t);
  const delivery_date = common.docDate(data.delivery_date, user, 'delivery_date');
  const number = await common.nextNumber('DN', t);
  const delivery = await Delivery.create({
    number, order_id: order.id, warehouse_id: warehouse.id, delivery_date, note: data.note || null, user_id: user.id,
    ...(await common.rateSnapshot(delivery_date, t)),
  }, { transaction: t });
  const ref = { type: 'delivery', id: delivery.id, no: number };

  for (const { item, qty } of lines) {
    let cost_thb = 0;
    if (item.item_type === 'product') {
      // lotWhere (งานซ่อม R-3): ตัดจากล็อตเดียวกับที่ช่างเบิกไป ต้นทุนตรงกับตอนเบิก
      const r = await stock.consumeFifo({ product_id: item.product_id, warehouse_id: warehouse.id, qty, type: 'sale', ref, user, lot_where: data.lotWhere?.get(item.id) }, t);
      cost_thb = r.cost_thb;
    }
    const delivered = item.delivered_qty + qty;
    // บรรทัดสุดท้ายรับเศษที่เหลือ เพื่อให้รายได้รวมเท่ากับ net_total พอดี
    const revenue_thb = delivered === item.qty ? item.net_total_thb - item.revenue_thb : money.mulDiv(item.net_total_thb, qty, item.qty);
    await item.update({
      delivered_qty: delivered, revenue_thb: item.revenue_thb + revenue_thb, cost_thb: item.cost_thb + cost_thb,
    }, { transaction: t });
    await DeliveryItem.create({
      delivery_id: delivery.id, order_item_id: item.id, item_type: item.item_type, product_id: item.product_id, service_id: item.service_id,
      qty, revenue_thb, cost_thb,
    }, { transaction: t });
  }

  const done = items.every((x) => x.delivered_qty >= x.qty);
  const patch = { status: done ? 'delivered' : 'partial' };

  // ตรวจเงิน: บิลเงินสดต้องจ่ายครบ, บิลเชื่อ/ผ่อนต้องไม่เกินวงเงิน (กฎ A5)
  const balance = balanceOf(order);
  // C106: ใบงานติดตั้งส่งมอบค้างจ่ายได้เมื่อผู้จัดการอนุญาต (ตรวจยอดที่อนุญาตแล้วใน installJobService.handover) · บันทึกผู้อนุญาตไว้ที่บิล
  if (balance > 0 && data.unpaidApprovedBy) patch.credit_approved_by = data.unpaidApprovedBy;
  if (balance > 0 && !data.skipCreditCheck && !data.unpaidApprovedBy) {
    if (order.payment_term === 'cash' || !order.customer_id) {
      throw conflict('PAYMENT_REQUIRED', `Cash sale must be fully paid before delivery (outstanding ${balance})`, { balance });
    }
    const customer = await Customer.findByPk(order.customer_id, { transaction: t, lock: t.LOCK.UPDATE });
    const exposure = (await customerExposure(customer.id, order.id, t)) + balance;
    if (exposure > customer.credit_limit && !order.credit_approved_by) {
      if (data.approve_credit && can(user.role, 'sales.approve_credit')) patch.credit_approved_by = user.id;
      else throw conflict('CREDIT_LIMIT_EXCEEDED', `Outstanding ${exposure} exceeds credit limit ${customer.credit_limit}`, { exposure, credit_limit: customer.credit_limit });
    }
  }
  if (done && !order.tax_invoice_no) {
    const s = await common.getSettings(t);
    if (s.vat_enabled) patch.tax_invoice_no = await common.nextNumber('TX', t);
  }
  await order.update(patch, { transaction: t });
  await common.audit(user, 'create', 'delivery', delivery.id, { number, order: order.number }, t);
  return delivery.id;
}

/**
 * บิลของงานซ่อม: ส่งมอบ/ยกเลิกต้องทำผ่านหน้างานซ่อมเท่านั้น (ปิดบิล = ส่งมอบจากล็อตที่ช่างเบิก, ยกเลิกงาน = คืนอะไหล่ที่เบิก)
 * ถ้าส่งมอบผ่านหน้าบิลขาย อะไหล่ที่เบิกไปแล้วจะถูกตัด stock ซ้ำ · ยกเลิกผ่านหน้าบิลขาย อะไหล่ที่เบิกไม่กลับเข้าคลัง (audit 2026-11-27)
 * openOnly = true → กันเฉพาะงานที่ยังไม่ส่งรถ (คืนสินค้าหลังส่งรถทำได้ตามปกติ)
 */
async function assertNotRepairBill(order, t, { openOnly = false } = {}) {
  const job = await JobOrder.findOne({ where: { order_id: order.id, job_type: 'repair' }, attributes: ['id', 'number', 'repair_status'], transaction: t });
  if (job && !(openOnly && ['delivered', 'cancelled'].includes(job.repair_status))) {
    throw conflict('REPAIR_BILL', `This bill belongs to repair job ${job.number}; use the repair job page`, { job_id: job.id, job_number: job.number });
  }
  // C105: บิลของใบงานติดตั้งที่ยังไม่ส่งมอบ — ส่งของ/ยกเลิก/คืนผ่านหน้าใบงาน (ของจอง/ของที่ช่างใช้ไม่หลุด)
  const ins = await JobOrder.findOne({ where: { order_id: order.id, job_type: 'install', install_status: { [Op.in]: ['scheduled', 'in_progress', 'paused', 'qc', 'ready'] } }, attributes: ['id', 'number'], transaction: t });
  if (ins) throw conflict('INSTALL_BILL', `This bill belongs to installation job ${ins.number}; use the job page`, { job_id: ins.id, job_number: ins.number });
}

function deliver(orderId, data, user, t0) {
  return tx(t0, async (t) => {
    const order = await lockOrder(orderId, t);
    await assertNotRepairBill(order, t);
    if (Array.isArray(data.payments) && data.payments.length) await payInner(order, { lines: data.payments, change_currency: data.change_currency, pay_date: data.delivery_date, type: 'payment' }, user, t);
    return deliverInner(order, { ...data, skipCreditCheck: false }, user, t);
  });
}

// ---------- รับชำระ ----------
async function recomputeInstallments(order, t) {
  const rows = await Installment.findAll({ where: { order_id: order.id }, order: [['seq', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
  let rest = order.paid_thb;
  for (const r of rows) {
    const paid = Math.min(r.amount_thb, Math.max(rest, 0));
    rest -= paid;
    if (paid !== r.paid_thb) await r.update({ paid_thb: paid }, { transaction: t });
  }
}

async function payInner(order, data, user, t) {
  if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Order is cancelled');
  const balance = balanceOf(order);
  if (balance <= 0) throw conflict('NOTHING_TO_PAY', 'Order is already fully paid');
  if (!Array.isArray(data.lines) || data.lines.length === 0) throw bad('NO_PAYMENT_LINES', 'At least one payment line is required');
  const pay_date = common.docDate(data.pay_date, user, 'pay_date');
  const steps = await common.currencySteps(t);

  // แต่ละบรรทัด: ยอดที่รับจริง + สกุล + เรตร้าน ณ ตอนรับ (สแนปช็อต) + ยอดเทียบบาท (กฎ E2)
  const lines = [];
  for (const [i, l] of data.lines.entries()) {
    const method = common.method(l.method, `lines[${i}].method`);
    // กฎ D39: เงินโอน/QR ต้องมีคนยืนยันว่าเงินเข้าบัญชีแล้ว (ดูสลิป/แอปธนาคาร) ก่อนบันทึก — กันบันทึกเงินที่ยังไม่เข้า
    if (method !== 'cash' && l.received !== true) {
      throw bad('TRANSFER_NOT_CONFIRMED', 'Confirm the transfer has arrived before saving', { field: `lines[${i}].received` });
    }
    const currency = common.oneOf(l.currency || 'THB', common.CURRENCIES, `lines[${i}].currency`);
    if (steps[currency] && !steps[currency].active) throw conflict('CURRENCY_INACTIVE', `${currency} is not accepted`, { currency });
    const amount = currency === 'LAK' ? String(money.int(l.amount, `lines[${i}].amount`, 1)) : money.amount(l.amount, `lines[${i}].amount`);
    const { rate, id } = await common.shopRateRow(currency, pay_date, t); // ไม่มีเรต → RATE_NOT_SET
    lines.push({ method, currency, amount, exchange_rate: rate, rate_id: id, amount_thb: money.toBase(amount, currency, rate), account_id: l.account_id ?? null });
  }
  const received = lines.reduce((a, l) => a + l.amount_thb, 0);
  // รับเกิน → ทอนเงินสด (กฎ E5): สกุลที่เลือก ปัดลงตาม change_step แล้วส่วนที่เหลือทอนเป็นกีบ เศษที่ทอนไม่ได้ = rounding
  // เช่น บิล 5,700 บาท รับ 6,000 บาท ทอน 300 บาท · รับ 3,500,000 กีบ (5,833.33) ทอน 80,000 กีบ
  const over = Math.max(received - balance, 0);
  const changeCurrency = common.oneOf(data.change_currency || 'LAK', common.CURRENCIES, 'change_currency');
  const outs = [];
  let rest = over;
  for (const c of changeCurrency === 'LAK' ? ['LAK'] : [changeCurrency, 'LAK']) {
    if (rest <= 0) break;
    let row;
    try { row = await common.shopRateRow(c, pay_date, t); } catch (e) { if (e.code === 'RATE_NOT_SET' && c !== changeCurrency) break; throw e; }
    const amount = money.changeIn(rest, c, row.rate, steps[c]?.change || '1');
    if (Number(amount) <= 0) continue;
    const v = money.toBase(amount, c, row.rate);
    outs.push({ currency: c, amount, exchange_rate: row.rate, rate_id: row.id, amount_thb: v });
    rest -= v;
  }
  const rounding = rest;
  const change = over - rounding;
  const cashIn = lines.filter((l) => l.method === 'cash').reduce((a, l) => a + l.amount_thb, 0);
  if (change > cashIn) throw conflict('OVER_PAYMENT', `Payment ${received} exceeds outstanding ${balance}`, { balance, received });
  const applied = received - change - rounding;
  const type = data.type || (order.status === 'open' ? 'deposit' : 'payment');
  const number = await common.nextNumber(type === 'deposit' ? 'DP' : 'RC', t);
  const payment = await Payment.create({
    number, type, customer_id: order.customer_id, order_id: order.id, pay_date, total_thb: applied, rounding_thb: rounding,
    client_ref: clientRef(data.client_ref), note: data.note || null, user_id: user.id,
  }, { transaction: t });
  const base = { ref_type: 'payment', ref_id: payment.id, ref_no: number, user_id: user.id, txn_date: pay_date };
  for (const l of lines) {
    const { rate_id, account_id, ...c } = l;
    await PaymentLine.create({ ...c, rate_id, payment_id: payment.id }, { transaction: t });
    await common.cash({ ...base, direction: 'in', source: type === 'deposit' ? 'deposit' : 'sale', ...c, account_id }, t);
  }
  for (const o of outs) { // เงินทอน (เงินสด) เป็นบรรทัดติดลบ
    const c = { method: 'cash', currency: o.currency, exchange_rate: o.exchange_rate };
    await PaymentLine.create({ ...c, rate_id: o.rate_id, payment_id: payment.id, amount: money.dec(o.amount).neg().toFixed(2), amount_thb: -o.amount_thb }, { transaction: t });
    await common.cash({ ...base, ...c, direction: 'out', source: 'change', amount: o.amount, amount_thb: o.amount_thb }, t);
  }
  await order.update({ paid_thb: order.paid_thb + applied }, { transaction: t });
  await recomputeInstallments(order, t);
  await common.audit(user, 'create', 'payment', payment.id, { number, applied, order: order.number }, t);
  await require('./repairFlowService').onPaid(order, user, t); // งานซ่อม: มัดจำครบแล้ว แจ้งช่างเริ่มได้
  return payment.id;
}

function pay(orderId, data, user) {
  const ref = clientRef(data.client_ref);
  return once(ref, (p) => {
    if (p.order_id !== Number(orderId)) throw conflict('DUPLICATE_REF', 'client_ref already used for another order');
    return p.id;
  }, () => tx(null, async (t) => payInner(await lockOrder(orderId, t), data, user, t)));
}

function voidPayment(paymentId, data, user) {
  return tx(null, async (t) => {
    const p = await Payment.findByPk(paymentId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!p) throw notFound('Payment');
    if (p.status === 'void') throw conflict('ALREADY_VOID', 'Payment already void');
    if (p.type === 'refund') throw conflict('CANNOT_VOID_REFUND', 'Refunds cannot be voided');
    const order = await lockOrder(p.order_id, t);
    if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Order is cancelled; its payments are settled (refunded or kept)');
    if (order.paid_thb < p.total_thb) throw conflict('PAYMENT_ALREADY_REFUNDED', 'Part of this payment was refunded');
    // MED-3 (เจ้าของเลือก 2026-11-27, กฎ C46): บิลที่ส่งของแล้ว ยกเลิกเงินแล้วยอดกลายเป็นค้างจ่าย → ต้องมีเหตุผล (ขึ้นในรายงานรายการยกเลิก)
    const reason = data?.reason == null ? '' : String(data.reason).trim().slice(0, 255);
    if (!reason && ['partial', 'delivered'].includes(order.status)) {
      throw bad('REASON_REQUIRED', 'A reason is required to void a payment of a delivered bill', { field: 'reason' });
    }
    await order.update({ paid_thb: order.paid_thb - p.total_thb }, { transaction: t });
    await p.update({ status: 'void', voided_by: user.id }, { transaction: t });
    await common.voidCash('payment', p.id, t);
    await recomputeInstallments(order, t);
    await common.audit(user, 'void', 'payment', p.id, { number: p.number, total_thb: p.total_thb, order: order.number, reason: reason || undefined }, t);
    return p.id;
  });
}

/** สกุลที่ลูกค้าจ่ายมาล่าสุดของบิล (ค่าเริ่มต้นของการคืนเงิน กฎ E10) */
async function lastPaidCurrency(order, t) {
  const line = await PaymentLine.findOne({
    include: [{ model: Payment, as: 'payment', where: { order_id: order.id, status: 'posted', type: { [Op.ne]: 'refund' } }, attributes: [] }],
    where: { amount: { [Op.gt]: 0 } }, order: [['id', 'DESC']], transaction: t,
  });
  return line?.currency || 'THB';
}

/**
 * คืนเงินลูกค้า amount สตางค์ เป็นสกุล currency ด้วยเรตปัจจุบัน (กฎ E10)
 * ยอดสกุลอื่นปัดครึ่งขึ้นตามทศนิยมของสกุล (LAK จำนวนเต็ม) · amount_thb ของบรรทัด = ยอดที่ตัดบิลพอดี
 */
async function refundInner(order, amount, method, date, user, t, note, currency, account_id) {
  method = common.method(method, 'refund_method');
  const cur = common.oneOf(currency || (await lastPaidCurrency(order, t)), common.CURRENCIES, 'refund_currency');
  const { rate, id } = await common.shopRateRow(cur, date, t);
  const foreign = money.fromBase(amount, cur, rate).toDecimalPlaces(money.DECIMALS[cur], 4 /* ROUND_HALF_UP */).toFixed(2);
  const number = await common.nextNumber('RF', t);
  const payment = await Payment.create({
    number, type: 'refund', customer_id: order.customer_id, order_id: order.id, pay_date: date, total_thb: amount, note: note || null, user_id: user.id,
  }, { transaction: t });
  const line = { method, currency: cur, exchange_rate: rate };
  await PaymentLine.create({ ...line, rate_id: id, payment_id: payment.id, amount: money.dec(foreign).neg().toFixed(2), amount_thb: -amount }, { transaction: t });
  await common.cash({
    ...line, account_id, amount: foreign, amount_thb: amount, direction: 'out', source: 'refund', txn_date: date,
    ref_type: 'payment', ref_id: payment.id, ref_no: number, user_id: user.id,
  }, t);
  await order.update({ paid_thb: order.paid_thb - amount }, { transaction: t });
  await recomputeInstallments(order, t);
  return payment.id;
}

// ---------- คืนสินค้า ----------
function returnItems(orderId, data, user) {
  return tx(null, async (t) => {
    const order = await lockOrder(orderId, t);
    if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Order is cancelled');
    await assertNotRepairBill(order, t, { openOnly: true });
    if (!Array.isArray(data.items) || data.items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
    const items = await SalesOrderItem.findAll({ where: { order_id: order.id }, transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(items.map((x) => [x.id, x]));
    const warehouse = await stock.mustWarehouse(data.warehouse_id || order.warehouse_id, t);
    const return_date = common.docDate(data.return_date, user, 'return_date');
    const number = await common.nextNumber('RT', t);
    const doc = await SalesReturn.create({
      number, order_id: order.id, customer_id: order.customer_id, warehouse_id: warehouse.id, return_date, note: data.note || null, user_id: user.id,
      ...(await common.rateSnapshot(return_date, t)),
    }, { transaction: t });
    const ref = { type: 'sales_return', id: doc.id, no: number };

    let total = 0;
    const seen = new Set();
    for (const [i, it] of data.items.entries()) {
      const item = byId.get(Number(it.order_item_id));
      if (!item || seen.has(item.id)) throw bad('INVALID_ORDER_ITEM', `items[${i}].order_item_id invalid or duplicated`);
      seen.add(item.id);
      const qty = money.int(it.qty, `items[${i}].qty`, 1);
      const max = item.delivered_qty - item.returned_qty;
      if (qty > max) throw conflict('OVER_RETURN', `Returning ${qty} but only ${max} delivered`, { order_item_id: item.id, max });
      // คิดสะสม (audit LOW-4): คืน 1+1+1 ของบรรทัด 1,000.00 × 3 ชิ้น = 333.33 + 333.34 + 333.33 รวมเท่ายอดบรรทัดพอดี
      const amount_thb = money.mulDiv(item.net_total_thb, item.returned_qty + qty, item.qty) - money.mulDiv(item.net_total_thb, item.returned_qty, item.qty);
      const restock = item.item_type === 'product' && it.restock !== false;
      let cost_thb = 0;
      if (restock) { // รับเข้าด้วยต้นทุนเฉลี่ยของรายการที่ขาย (กฎ C10)
        const unit = money.mulDiv(item.cost_thb, 1, item.delivered_qty);
        cost_thb = unit * qty;
        await stock.addLot({
          product_id: item.product_id, warehouse_id: warehouse.id, qty, unit_cost_thb: unit,
          source_type: 'sale_return', type: 'sale_return', ref, user,
        }, t);
      }
      await item.update({ returned_qty: item.returned_qty + qty }, { transaction: t });
      await returnSerials(item, it.serials, qty, doc, i, t);
      await SalesReturnItem.create({
        return_id: doc.id, order_item_id: item.id, product_id: item.product_id, service_id: item.service_id, qty, amount_thb, cost_thb, restock,
      }, { transaction: t });
      total += amount_thb;
    }
    await order.update({ returned_thb: order.returned_thb + total }, { transaction: t });

    // จ่ายเกินหลังคืนสินค้า → ต้องคืนเงิน
    const over = -balanceOf(order);
    let refund = 0;
    if (over > 0) {
      if (!data.refund_method) throw bad('REFUND_METHOD_REQUIRED', `Customer overpaid ${over}; refund_method is required`, { refund_thb: over });
      refund = over;
      await refundInner(order, refund, data.refund_method, return_date, user, t, number, data.refund_currency, data.refund_account_id);
    }
    await doc.update({ total_thb: total, refund_thb: refund }, { transaction: t });
    await common.audit(user, 'create', 'sales_return', doc.id, { number, total, refund }, t);
    return doc.id;
  });
}

/**
 * ยกเลิกได้เฉพาะบิลที่ยังไม่ส่งสินค้า · รับเงินแล้วเลือกได้ 2 ทาง:
 *  - deposit_action = 'forfeit' (D17): ริบมัดจำ ไม่คืนเงิน → ยอดที่รับไว้ทั้งหมดเป็นรายได้ ณ วันยกเลิก ต้องมีเหตุผล
 *    เช่น สั่งจองล้อ 70,000 มัดจำ 21,000 ลูกค้าไม่มารับ → ยกเลิก ริบ 21,000 (เงินอยู่ในบัญชีแล้ว ไม่มีเงินเข้า/ออกเพิ่ม)
 *  - คืนเงิน (refund_method) ตามสกุลที่รับ (กฎเดิม)
 */
function cancelOrder(orderId, data, user, t0) {
  return tx(t0, async (t) => {
    const order = await lockOrder(orderId, t);
    if (order.status !== 'open') throw conflict('ORDER_CLOSED', `Order is ${order.status}; use return instead`);
    if (!t0) await assertNotRepairBill(order, t); // งานซ่อมยกเลิกผ่าน jobService.cancel (ส่ง t0 มา) ซึ่งคืนอะไหล่ก่อน
    const reason = data.reason == null ? '' : String(data.reason).trim().slice(0, 255);
    let forfeited = 0;
    if (order.paid_thb > 0) {
      if (data.deposit_action === 'forfeit') {
        if (!reason) throw bad('REASON_REQUIRED', 'A reason is required to keep the deposit', { field: 'reason' });
        const date = money.today();
        // C107: หักไว้บางส่วน (keep_thb) คืนที่เหลือ · ไม่ส่ง keep_thb = ริบทั้งหมดแบบเดิม (D17)
        const keepGiven = data.keep_thb != null && data.keep_thb !== '';
        forfeited = keepGiven ? money.int(data.keep_thb, 'keep_thb', 1, order.paid_thb) : order.paid_thb;
        await DepositForfeit.create({ order_id: order.id, forfeit_date: date, amount_thb: forfeited, reason, user_id: user.id, ...(await common.rateSnapshot(date, t)) }, { transaction: t });
        if (forfeited < order.paid_thb) {
          if (!data.refund_method) throw bad('REFUND_METHOD_REQUIRED', `Refund the other ${order.paid_thb - forfeited}`, { refund_thb: order.paid_thb - forfeited });
          await refundInner(order, order.paid_thb - forfeited, data.refund_method, date, user, t, 'cancel', data.refund_currency, data.refund_account_id);
        }
      } else {
        if (!data.refund_method) throw bad('REFUND_METHOD_REQUIRED', `Deposit ${order.paid_thb} must be refunded or kept`, { refund_thb: order.paid_thb });
        await refundInner(order, order.paid_thb, data.refund_method, money.today(), user, t, 'cancel', data.refund_currency, data.refund_account_id);
      }
    }
    await order.update({ status: 'cancelled' }, { transaction: t });
    await JobOrder.update({ status: 'cancelled' }, { where: { order_id: order.id, status: { [Op.in]: ['scheduled', 'in_progress'] } }, transaction: t });
    await common.audit(user, 'cancel', 'sales_order', order.id, { number: order.number, reason: reason || undefined, ...(forfeited ? { forfeited_thb: forfeited } : {}) }, t);
    return order.id;
  });
}

/** บันทึกว่าโทร/แจ้งลูกค้าให้มารับของแล้ว (D18) — บิลที่ยังส่งไม่ครบเท่านั้น */
function addContact(orderId, data, user) {
  return tx(null, async (t) => {
    const order = await lockOrder(orderId, t);
    if (!['open', 'partial'].includes(order.status)) throw conflict('ORDER_CLOSED', `Order is ${order.status}`);
    const note = data.note == null ? null : String(data.note).trim().slice(0, 255) || null;
    const c = await OrderContact.create({ order_id: order.id, note, user_id: user.id }, { transaction: t });
    await common.audit(user, 'create', 'order_contact', c.id, { number: order.number, note }, t);
    return order.id;
  });
}

/** ตั้ง/ล้างวันกำหนดรับของ (D18) · เกินกำหนดแล้วระบบไม่ยกเลิกเอง — ผู้ใช้กดยกเลิก + ริบมัดจำเอง */
function setPickupDeadline(orderId, data, user) {
  return tx(null, async (t) => {
    const order = await lockOrder(orderId, t);
    if (!['open', 'partial'].includes(order.status)) throw conflict('ORDER_CLOSED', `Order is ${order.status}`);
    const deadline = data.date ? money.dateOnly(data.date, 'date') : null;
    if (deadline && deadline < order.order_date) throw bad('INVALID_DATE', 'Deadline is before the order date', { field: 'date' });
    const before = order.pickup_deadline;
    await order.update({ pickup_deadline: deadline }, { transaction: t });
    await common.audit(user, 'update', 'pickup_deadline', order.id, { number: order.number, from: before || null, to: deadline }, t);
    return order.id;
  });
}

/** พิมพ์ใบเสร็จ 80mm (H3): นับครั้ง — ครั้งที่ 2 ขึ้นไปหน้าใบเสร็จพิมพ์ "ສຳເນົາ" · บิลยกเลิกพิมพ์ไม่ได้ */
function markReceiptPrinted(orderId, user) {
  return tx(null, async (t) => {
    const order = await lockOrder(orderId, t);
    if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Order is cancelled');
    const n = (order.receipt_prints || 0) + 1;
    await order.update({ receipt_prints: n }, { transaction: t });
    await common.audit(user, 'print', 'receipt', order.id, { number: order.number, copy: n }, t);
    return { id: order.id, number: order.number, receipt_prints: n, copy: n > 1 };
  });
}

// ---------- queries ----------
async function getOrder(id) {
  const o = await SalesOrder.findByPk(id, {
    include: [
      { model: Customer, as: 'customer' }, { model: Vehicle, as: 'vehicle' },
      { model: User, as: 'salesperson', attributes: ['id', 'full_name'] },
      { model: Warehouse, as: 'warehouse', attributes: ['id', 'name'] },
      { model: SalesOrderItem, as: 'items', include: [
        { model: Product, as: 'product', attributes: ['id', 'sku', 'unit'], include: [{ model: Category, as: 'category', attributes: ['id', 'track_serial'] }] },
        { model: ItemSerial, as: 'serials', attributes: ['id', 'serial', 'status', 'returned_at'], separate: true, order: [['id', 'ASC']] },
      ] },
      { model: Delivery, as: 'deliveries', include: [{ model: DeliveryItem, as: 'items' }] },
      { model: Payment, as: 'payments', include: [{ model: PaymentLine, as: 'lines' }, { model: User, as: 'user', attributes: ['id', 'full_name'] }] },
      { model: Installment, as: 'installments' },
      { model: SalesReturn, as: 'returns', include: [{ model: SalesReturnItem, as: 'items' }] },
      { model: JobOrder, as: 'jobs', attributes: ['id', 'number', 'status', 'scheduled_at', 'job_type', 'repair_status'] },
      { model: DepositForfeit, as: 'forfeit', include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] },
      { model: OrderContact, as: 'contacts', include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] },
    ],
    order: [[{ model: SalesOrderItem, as: 'items' }, 'id', 'ASC'], [{ model: Installment, as: 'installments' }, 'seq', 'ASC'], [{ model: OrderContact, as: 'contacts' }, 'id', 'DESC']],
  });
  if (!o) throw notFound('Sales order');
  const json = o.toJSON();
  json.balance_thb = balanceOf(o);
  // เลข serial (C62): หมวดที่เปิด track_serial → บอกว่าต้องใส่กี่เลข (= ส่งแล้ว − คืนแล้ว) ใส่แล้วกี่เลข
  // บิลงานซ่อมก่อนส่งรถ: นับตามจำนวนที่ช่างเบิกแล้ว (issued_qty) — ใส่เลขได้ตั้งแต่ติดตั้ง
  const pending = json.items.filter((it) => it.product?.category?.track_serial && !it.delivered_qty).map((it) => it.id);
  const issued = new Map(pending.length
    ? (await JobEstimateLine.findAll({ where: { order_item_id: { [Op.in]: pending } }, attributes: ['order_item_id', 'issued_qty'] })).map((l) => [l.order_item_id, l.issued_qty])
    : []);
  for (const it of json.items) {
    it.track_serial = !!it.product?.category?.track_serial;
    it.serial_need = it.track_serial ? Math.max(it.delivered_qty ? it.delivered_qty - it.returned_qty : (issued.get(it.id) || 0), 0) : 0;
    it.serial_count = (it.serials || []).filter((s) => s.status === 'sold').length;
  }
  json.serials_missing = json.items.reduce((a, it) => a + Math.max(it.serial_need - it.serial_count, 0), 0);
  return json;
}

// ---------- เลข serial ต่อชิ้น (ข้อสมมติ C62) ----------
const SERIAL_MAX = 80;
/** ทำความสะอาดรายการเลข: ตัดช่องว่างหัวท้าย/ซ้อน · ว่างทิ้ง · ยาวเกิน 80 หรือซ้ำในรายการ = ผิด (ตัวพิมพ์เล็ก/ใหญ่ถือว่าเหมือนกัน) */
function cleanSerials(list, field = 'serials') {
  if (!Array.isArray(list)) throw bad('INVALID_VALUE', `${field} must be a list`, { field });
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const s = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!s) continue;
    if (s.length > SERIAL_MAX) throw bad('TOO_LONG', `Serial "${s.slice(0, 20)}…" is longer than ${SERIAL_MAX}`, { field, max: SERIAL_MAX });
    const k = s.toUpperCase();
    if (seen.has(k)) throw bad('DUPLICATE_SERIAL', `Serial ${s} is listed twice`, { field, serial: s });
    seen.add(k);
    out.push(s);
  }
  return out;
}

/**
 * บันทึกเลข serial ของบรรทัดบิล (แทนรายการเดิมทั้งหมด — แก้พิมพ์ผิดได้) · ใส่ได้ไม่เกินจำนวนที่ส่งแล้ว − คืนแล้ว
 * เลขที่อยู่กับลูกค้าคนอื่น (sold) ของสินค้าเดียวกันใช้ไม่ได้ (SERIAL_TAKEN บอกเลขบิล) · เลขที่ลูกค้าคืนแล้วขายใหม่ได้
 * เช่น ขายกล้อง 2 ตัว ส่งแล้ว 2 → ใส่ได้ 2 เลข · ยังไม่ส่ง → ใส่ไม่ได้ (NOT_DELIVERED)
 */
/** จำนวนชิ้นที่ใส่เลขได้: ส่งแล้ว − คืนแล้ว · บิลงานซ่อมที่ยังไม่ส่งรถ = จำนวนที่เบิกจากคลังแล้ว (ของอยู่บนรถลูกค้าแล้ว) */
async function serialMax(item, t) {
  if (item.delivered_qty > 0) return item.delivered_qty - item.returned_qty;
  const line = await JobEstimateLine.findOne({ where: { order_item_id: item.id }, attributes: ['issued_qty'], transaction: t });
  return line ? line.issued_qty : 0;
}

function setSerials(orderItemId, data, user, outer = null) {
  return tx(outer, async (t) => {
    const item = await SalesOrderItem.findByPk(orderItemId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!item) throw notFound('Order item');
    const order = await SalesOrder.findByPk(item.order_id, { transaction: t });
    if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Order is cancelled');
    const product = item.product_id ? await Product.findByPk(item.product_id, { include: [{ model: Category, as: 'category' }], transaction: t }) : null;
    if (!product?.category?.track_serial) throw conflict('SERIAL_NOT_TRACKED', 'This product category does not record serial numbers');
    const serials = cleanSerials(data.serials);
    const max = await serialMax(item, t);
    if (serials.length && max <= 0) throw conflict('NOT_DELIVERED', 'Serial numbers can be added after the item is delivered');
    if (serials.length > max) throw bad('TOO_MANY_SERIALS', `Only ${max} item(s) delivered — got ${serials.length} serials`, { max });
    if (serials.length) {
      const taken = await ItemSerial.findOne({
        where: { product_id: item.product_id, status: 'sold', serial: { [Op.in]: serials }, order_item_id: { [Op.ne]: item.id } },
        include: [{ model: SalesOrder, as: 'order', attributes: ['id', 'number'] }], transaction: t,
      });
      if (taken) throw conflict('SERIAL_TAKEN', `Serial ${taken.serial} is already on bill ${taken.order?.number}`, { serial: taken.serial, order_id: taken.order_id, number: taken.order?.number });
    }
    const current = await ItemSerial.findAll({ where: { order_item_id: item.id, status: 'sold' }, transaction: t });
    const want = new Set(serials.map((s) => s.toUpperCase()));
    const have = new Set(current.map((s) => s.serial.toUpperCase()));
    const removed = current.filter((s) => !want.has(s.serial.toUpperCase()));
    const added = serials.filter((s) => !have.has(s.toUpperCase()));
    if (removed.length) await ItemSerial.destroy({ where: { id: removed.map((s) => s.id) }, transaction: t });
    for (const serial of added) {
      await ItemSerial.create({ order_item_id: item.id, order_id: order.id, product_id: item.product_id, serial, user_id: user.id }, { transaction: t });
    }
    if (removed.length || added.length) {
      await common.audit(user, 'update', 'item_serials', item.id, { number: order.number, product: product.sku, added, removed: removed.map((s) => s.serial) }, t);
    }
    return order.id;
  });
}

/** ลูกค้าคืนของหมวด serial: เลือกเลขที่คืน (it.serials = id หรือเลข) · ต้องเลือกพอให้เลขที่เหลือ ≤ จำนวนที่ยังอยู่กับลูกค้า (SERIALS_REQUIRED) */
async function returnSerials(item, picked, qty, doc, i, t) {
  const sold = await ItemSerial.findAll({ where: { order_item_id: item.id, status: 'sold' }, transaction: t, lock: t.LOCK.UPDATE });
  if (!sold.length) return;
  const keys = (Array.isArray(picked) ? picked : []).map((x) => String(x).trim().toUpperCase()).filter(Boolean);
  const chosen = sold.filter((s) => keys.includes(String(s.id)) || keys.includes(s.serial.toUpperCase()));
  if (chosen.length < keys.length) throw bad('INVALID_SERIAL', `items[${i}].serials has a serial that is not on this line`, { field: `items[${i}].serials` });
  if (chosen.length > qty) throw bad('TOO_MANY_SERIALS', `items[${i}]: returning ${qty} but ${chosen.length} serials picked`, { max: qty });
  const need = sold.length - (item.delivered_qty - item.returned_qty); // returned_qty อัปเดตแล้ว
  if (chosen.length < need) throw bad('SERIALS_REQUIRED', `items[${i}]: pick which ${need} serial(s) come back`, { field: `items[${i}].serials`, need, order_item_id: item.id });
  if (chosen.length) {
    await ItemSerial.update({ status: 'returned', return_id: doc.id, returned_at: new Date() }, { where: { id: chosen.map((s) => s.id) }, transaction: t });
  }
}

/** ค้นเลข serial (Ctrl+K / หน้ารับประกัน): เลขบางส่วนก็เจอ · ล่าสุดก่อน · บอกบิล ลูกค้า วันส่งของ ประกัน */
async function searchSerials(query) {
  const q = String(query.q || '').trim();
  if (q.length < 2) return { rows: [] };
  const limit = Math.min(parseInt(query.limit, 10) || 20, 100);
  const rows = await ItemSerial.findAll({
    where: { serial: { [Op.like]: `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` } },
    include: [
      { model: SalesOrder, as: 'order', attributes: ['id', 'number', 'status'], include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'] }] },
      { model: SalesOrderItem, as: 'order_item', attributes: ['id', 'description', 'warranty_months', 'warranty_km', 'warranty_terms'] },
      { model: Product, as: 'product', attributes: ['id', 'sku'] },
    ],
    order: [['id', 'DESC']], limit,
  });
  return { rows: rows.map((r) => r.toJSON()) };
}

// ประเภทบิล (อ่านอย่างเดียว ไม่มีช่องใน DB — ข้อสมมติ C58): งานซ่อม / งานติดตั้ง มาจาก job_orders.order_id ·
// ขาย = ส่งของพร้อมตอนสร้างบิล (หน้าขาย / deliver_now: ใบส่งของสร้างใน transaction เดียวกัน ห่างไม่เกิน 5 วินาที) ·
// สั่งจอง = บิลที่มีสินค้าแต่ไม่ได้ส่งตอนสร้าง · บิลบริการอย่างเดียวที่ไม่ใช่งาน = ขาย
const KINDS = ['sale', 'preorder', 'repair', 'install'];
const KIND_SQL = `(CASE
  WHEN EXISTS (SELECT 1 FROM job_orders j WHERE j.order_id = \`SalesOrder\`.\`id\` AND j.job_type = 'repair') THEN 'repair'
  WHEN EXISTS (SELECT 1 FROM job_orders j WHERE j.order_id = \`SalesOrder\`.\`id\` AND j.job_type = 'install') THEN 'install'
  WHEN EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = \`SalesOrder\`.\`id\` AND d.created_at <= \`SalesOrder\`.\`created_at\` + INTERVAL 5 SECOND) THEN 'sale'
  WHEN EXISTS (SELECT 1 FROM sales_order_items i WHERE i.order_id = \`SalesOrder\`.\`id\` AND i.item_type = 'product') THEN 'preorder'
  ELSE 'sale' END)`;

async function listOrders(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.customer_id) where.customer_id = query.customer_id;
  if (query.q) where.number = { [Op.like]: `%${query.q}%` };
  if (query.from || query.to) {
    where.order_date = {};
    if (query.from) where.order_date[Op.gte] = money.dateOnly(query.from);
    if (query.to) where.order_date[Op.lte] = money.dateOnly(query.to);
  }
  const and = [];
  if (query.unpaid === '1' || query.unpaid === 'true') {
    where.status = where.status || { [Op.ne]: 'cancelled' };
    and.push(sequelize.literal('`SalesOrder`.`total_thb` - `SalesOrder`.`returned_thb` - `SalesOrder`.`paid_thb` > 0'));
  }
  // ของพร้อม รอลูกค้ามารับ (C25): บิลที่ยังส่งไม่ครบ และสินค้าที่ค้างส่งทุกรายการมีในคลังของบิลพอ
  // นับแยกต่อบิล (ถ้าหลายบิลรอสินค้าตัวเดียวกัน อาจขึ้นพร้อมทุกบิล — ดูยอดคงเหลือก่อนโทรเรียก)
  if (query.ready === '1' || query.ready === 'true') {
    where.status = { [Op.in]: ['open', 'partial'] };
    and.push(sequelize.literal(`EXISTS (SELECT 1 FROM sales_order_items i WHERE i.order_id = \`SalesOrder\`.\`id\` AND i.item_type = 'product' AND i.qty > i.delivered_qty)
      AND NOT EXISTS (SELECT 1 FROM sales_order_items i WHERE i.order_id = \`SalesOrder\`.\`id\` AND i.item_type = 'product' AND i.qty - i.delivered_qty >
        COALESCE((SELECT SUM(l.qty_remaining) FROM stock_lots l WHERE l.product_id = i.product_id AND l.warehouse_id = \`SalesOrder\`.\`warehouse_id\`), 0))`));
  }
  // เกินกำหนดรับ (D18): ยังส่งไม่ครบ และวันกำหนดรับผ่านไปแล้ว
  if (query.pickup_overdue === '1' || query.pickup_overdue === 'true') {
    where.status = { [Op.in]: ['open', 'partial'] };
    and.push({ pickup_deadline: { [Op.lt]: money.today() } });
  }
  if (query.kind) and.push(sequelize.where(sequelize.literal(KIND_SQL), common.oneOf(query.kind, KINDS, 'kind')));
  if (and.length) where[Op.and] = and;
  const { rows, count } = await SalesOrder.findAndCountAll({
    where, limit, offset, order: [['id', 'DESC']],
    attributes: {
      exclude: ['note'],
      include: [
        [sequelize.literal('(SELECT COUNT(*) FROM order_contacts c WHERE c.order_id = `SalesOrder`.`id`)'), 'contact_count'],
        [sequelize.literal('(SELECT MAX(c.created_at) FROM order_contacts c WHERE c.order_id = `SalesOrder`.`id`)'), 'last_contact_at'],
        [sequelize.literal(KIND_SQL), 'bill_kind'],
      ],
    },
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'phone'] },
      { model: User, as: 'salesperson', attributes: ['id', 'full_name'] },
    ],
  });
  return { rows: rows.map((o) => ({ ...o.toJSON(), balance_thb: balanceOf(o) })), count, page, limit };
}

async function getPayment(id) {
  const p = await Payment.findByPk(id, {
    include: [
      { model: PaymentLine, as: 'lines' }, { model: Customer, as: 'customer' },
      { model: SalesOrder, as: 'order', attributes: ['id', 'number', 'total_thb', 'paid_thb', 'returned_thb'] },
      { model: User, as: 'user', attributes: ['id', 'full_name'] },
    ],
  });
  if (!p) throw notFound('Payment');
  return p;
}

/** C93: ชื่อค่าบริการที่ราคา 0 */
const freeServices = (rows) => rows.filter((r) => r.item_type === 'service' && !r.unit_price_thb).map((r) => r.description);

module.exports = {
  recalcOrder, payInner, refundInner, once, clientRef, buildItems,
  createQuotation, getQuotation, listQuotations, cancelQuotation, convertQuotation,
  createOrder, deliver, deliverInner, lockOrder, openJobOrder, appendJobItems, pay, voidPayment, returnItems, cancelOrder, addContact, setPickupDeadline, markReceiptPrinted,
  getOrder, listOrders, getPayment, customerExposure, balanceOf, CHANNELS, TERMS, setSerials, searchSerials,
};
