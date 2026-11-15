// ขาย: ใบเสนอราคา → ใบสั่งขาย → ส่งสินค้า (ตัด stock FIFO, รับรู้รายได้) → รับชำระ → คืนสินค้า
const {
  sequelize, Op, tx, Product, Service, Customer, Vehicle, User, Warehouse,
  Quotation, QuotationItem, SalesOrder, SalesOrderItem, Delivery, DeliveryItem,
  Payment, PaymentLine, Installment, SalesReturn, SalesReturnItem, JobOrder,
} = require('../models');
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');
const pricing = require('./pricingService');

const CHANNELS = ['store', 'phone', 'online', 'wholesale'];
const TERMS = ['cash', 'credit', 'installment'];

// ---------- คำนวณรายการและยอดรวม ----------

async function buildItems(input, customer, user, t, date = money.today()) {
  if (!Array.isArray(input) || input.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
  const level = customer?.price_level || 'retail';
  const mayOverride = can(user.role, 'sales.price_override');
  const rows = [];
  for (const [i, it] of input.entries()) {
    const item_type = common.oneOf(it.item_type, ['product', 'service'], `items[${i}].item_type`);
    const qty = money.int(it.qty, `items[${i}].qty`, 1, 100000);
    let list; let fx = null; let description; let product_id = null; let service_id = null;
    if (item_type === 'product') {
      const p = await Product.findByPk(it.product_id, { transaction: t });
      if (!p || !p.is_active) throw bad('INVALID_PRODUCT', `items[${i}]: product not found`);
      ({ lak: list, fx } = await pricing.listPrice(p, level, date, t)); description = p.name; product_id = p.id;
    } else {
      const s = await Service.findByPk(it.service_id, { transaction: t });
      if (!s || !s.is_active) throw bad('INVALID_SERVICE', `items[${i}]: service not found`);
      list = s.price; description = s.name; service_id = s.id;
    }
    const unit_price_lak = it.unit_price_lak == null ? list : money.int(it.unit_price_lak, `items[${i}].unit_price_lak`, 0, 1e10);
    const discount_lak = it.discount_lak == null ? 0 : money.int(it.discount_lak, `items[${i}].discount_lak`, 0);
    if ((unit_price_lak < list || discount_lak > 0) && !mayOverride) {
      throw forbidden('PRICE_OVERRIDE_DENIED', `items[${i}]: price below list or discount needs approval`);
    }
    const gross = qty * unit_price_lak;
    if (discount_lak > gross) throw bad('INVALID_DISCOUNT', `items[${i}]: discount exceeds line amount`);
    rows.push({
      item_type, product_id, service_id, description: (it.description || description).slice(0, 255),
      qty, unit_price_lak, discount_lak, line_total_lak: gross - discount_lak,
      ...(fx && unit_price_lak === list ? { fx_currency: fx.currency, fx_unit_price: fx.unit_price, fx_rate: fx.rate } : {}),
    });
  }
  return rows;
}

async function buildTotals(rows, discountInput, user, t) {
  const subtotal_lak = rows.reduce((a, r) => a + r.line_total_lak, 0);
  const discount_lak = discountInput == null ? 0 : money.int(discountInput, 'discount_lak', 0);
  if (discount_lak > subtotal_lak) throw bad('INVALID_DISCOUNT', 'Discount exceeds subtotal');
  if (discount_lak > 0 && !can(user.role, 'sales.price_override')) throw forbidden('PRICE_OVERRIDE_DENIED', 'Bill discount needs approval');
  const total_lak = subtotal_lak - discount_lak;
  const s = await common.getSettings(t);
  const vat_lak = s.vat_enabled ? money.vatIncluded(total_lak, s.vat_rate) : 0;
  const nets = money.allocate(total_lak, rows.map((r) => r.line_total_lak));
  rows.forEach((r, i) => { r.net_total_lak = nets[i]; });
  return { subtotal_lak, discount_lak, total_lak, vat_lak };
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
    const rows = await buildItems(data.items, customer, user, t, quote_date);
    const totals = await buildTotals(rows, data.discount_lak, user, t);
    const number = await common.nextNumber('QT', t);
    const q = await Quotation.create({
      number, customer_id: customer?.id || null, vehicle_id: vehicle?.id || null,
      quote_date,
      valid_until: data.valid_until ? money.dateOnly(data.valid_until, 'valid_until') : null,
      ...totals, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    await QuotationItem.bulkCreate(rows.map(({ net_total_lak, ...r }) => ({ ...r, quotation_id: q.id })), { transaction: t });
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
      ...data, customer_id: q.customer_id, vehicle_id: q.vehicle_id, discount_lak: q.discount_lak, quotation_id: q.id,
      items: q.items.map((i) => ({
        item_type: i.item_type, product_id: i.product_id, service_id: i.service_id, description: i.description,
        qty: i.qty, unit_price_lak: i.unit_price_lak, discount_lak: i.discount_lak,
      })),
    }, user, t, { trustedPrices: true });
    await q.update({ status: 'converted', sales_order_id: orderId }, { transaction: t });
    return orderId;
  });
}

// ---------- ใบสั่งขาย ----------
function createOrder(data, user, t0, opts = {}) {
  return tx(t0, async (t) => {
    const { customer, vehicle } = await loadParty(data, t);
    const payment_term = common.oneOf(data.payment_term || 'cash', TERMS, 'payment_term');
    if (payment_term !== 'cash' && !customer) throw bad('CUSTOMER_REQUIRED', 'Credit or installment sale needs a customer');
    // ราคาจากใบเสนอราคาผ่านการตรวจสิทธิ์มาแล้วตอนสร้าง จึงไม่ตรวจซ้ำ
    const pricingUser = opts.trustedPrices ? { ...user, role: 'owner' } : user;
    const order_date = common.docDate(data.order_date, user, 'order_date');
    const rows = await buildItems(data.items, customer, pricingUser, t, order_date);
    const totals = await buildTotals(rows, data.discount_lak, pricingUser, t);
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
        seq: i + 1, due_date: money.dateOnly(x.due_date, `installments[${i}].due_date`), amount_lak: money.int(x.amount_lak, `installments[${i}].amount_lak`, 1),
      }));
      const sum = plan.reduce((a, x) => a + x.amount_lak, 0);
      if (sum !== totals.total_lak) throw bad('INSTALLMENT_MISMATCH', `Installments total ${sum} must equal bill total ${totals.total_lak}`);
      due_date = plan[plan.length - 1].due_date;
    }
    if (data.salesperson_id && !(await User.findByPk(data.salesperson_id, { transaction: t }))) throw bad('INVALID_USER', 'Salesperson not found');

    const number = await common.nextNumber('SO', t);
    const order = await SalesOrder.create({
      number, quotation_id: data.quotation_id || null, customer_id: customer?.id || null, vehicle_id: vehicle?.id || null,
      warehouse_id: warehouse.id, order_date, channel: common.oneOf(data.channel || 'store', CHANNELS, 'channel'),
      ...totals, payment_term, due_date, salesperson_id: data.salesperson_id || user.id, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    await SalesOrderItem.bulkCreate(rows.map((r) => ({ ...r, order_id: order.id })), { transaction: t });
    if (plan.length) await Installment.bulkCreate(plan.map((p) => ({ ...p, order_id: order.id })), { transaction: t });
    await common.audit(user, 'create', 'sales_order', order.id, { number, total_lak: totals.total_lak }, t);

    const locked = await lockOrder(order.id, t);
    if (Array.isArray(data.payments) && data.payments.length) {
      await payInner(locked, { lines: data.payments, change_currency: data.change_currency, pay_date: order_date, type: data.deliver_now ? 'payment' : undefined }, user, t);
    }
    if (data.deliver_now) {
      await deliverInner(locked, { delivery_date: order_date, approve_credit: data.approve_credit }, user, t);
    }
    return order.id;
  });
}

async function lockOrder(id, t) {
  const order = await SalesOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!order) throw notFound('Sales order');
  return order;
}

const balanceOf = (o) => o.total_lak - o.returned_lak - o.paid_lak;

/** ยอดค้างรวมของลูกค้า (เฉพาะบิลที่ส่งสินค้าแล้วบางส่วน/ทั้งหมด) ไม่รวมบิล excludeId */
async function customerExposure(customer_id, excludeId, t) {
  const where = { customer_id, status: { [Op.in]: ['partial', 'delivered'] } };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  const rows = await SalesOrder.findAll({ where, attributes: ['total_lak', 'returned_lak', 'paid_lak'], transaction: t });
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
  const delivery_date = common.docDate(data.delivery_date, user, 'delivery_date');
  const number = await common.nextNumber('DN', t);
  const delivery = await Delivery.create({
    number, order_id: order.id, warehouse_id: warehouse.id, delivery_date, note: data.note || null, user_id: user.id,
  }, { transaction: t });
  const ref = { type: 'delivery', id: delivery.id, no: number };

  for (const { item, qty } of lines) {
    let cost_lak = 0;
    if (item.item_type === 'product') {
      const r = await stock.consumeFifo({ product_id: item.product_id, warehouse_id: warehouse.id, qty, type: 'sale', ref, user }, t);
      cost_lak = r.cost_lak;
    }
    const delivered = item.delivered_qty + qty;
    // บรรทัดสุดท้ายรับเศษที่เหลือ เพื่อให้รายได้รวมเท่ากับ net_total พอดี
    const revenue_lak = delivered === item.qty ? item.net_total_lak - item.revenue_lak : money.mulDiv(item.net_total_lak, qty, item.qty);
    await item.update({
      delivered_qty: delivered, revenue_lak: item.revenue_lak + revenue_lak, cost_lak: item.cost_lak + cost_lak,
    }, { transaction: t });
    await DeliveryItem.create({
      delivery_id: delivery.id, order_item_id: item.id, item_type: item.item_type, product_id: item.product_id, service_id: item.service_id,
      qty, revenue_lak, cost_lak,
    }, { transaction: t });
  }

  const done = items.every((x) => x.delivered_qty >= x.qty);
  const patch = { status: done ? 'delivered' : 'partial' };

  // ตรวจเงิน: บิลเงินสดต้องจ่ายครบ, บิลเชื่อ/ผ่อนต้องไม่เกินวงเงิน (กฎ A5)
  const balance = balanceOf(order);
  if (balance > 0 && !data.skipCreditCheck) {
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

function deliver(orderId, data, user, t0) {
  return tx(t0, async (t) => {
    const order = await lockOrder(orderId, t);
    if (Array.isArray(data.payments) && data.payments.length) await payInner(order, { lines: data.payments, pay_date: data.delivery_date, type: 'payment' }, user, t);
    return deliverInner(order, { ...data, skipCreditCheck: false }, user, t);
  });
}

// ---------- รับชำระ ----------
async function recomputeInstallments(order, t) {
  const rows = await Installment.findAll({ where: { order_id: order.id }, order: [['seq', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
  let rest = order.paid_lak;
  for (const r of rows) {
    const paid = Math.min(r.amount_lak, Math.max(rest, 0));
    rest -= paid;
    if (paid !== r.paid_lak) await r.update({ paid_lak: paid }, { transaction: t });
  }
}

async function payInner(order, data, user, t) {
  if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Order is cancelled');
  const balance = balanceOf(order);
  if (balance <= 0) throw conflict('NOTHING_TO_PAY', 'Order is already fully paid');
  if (!Array.isArray(data.lines) || data.lines.length === 0) throw bad('NO_PAYMENT_LINES', 'At least one payment line is required');
  const pay_date = common.docDate(data.pay_date, user, 'pay_date');

  const lines = [];
  for (const [i, l] of data.lines.entries()) {
    const method = common.method(l.method, `lines[${i}].method`);
    const currency = common.oneOf(l.currency || 'LAK', common.CURRENCIES, `lines[${i}].currency`);
    const amount = currency === 'LAK' ? String(money.int(l.amount, `lines[${i}].amount`, 1)) : money.amount(l.amount, `lines[${i}].amount`);
    const exchange_rate = await common.shopRate(currency, pay_date, t); // เรตร้านเท่านั้น (กฎ C6)
    lines.push({ method, currency, amount, exchange_rate, amount_lak: money.toLak(amount, exchange_rate) });
  }
  const received = lines.reduce((a, l) => a + l.amount_lak, 0);
  // รับเกิน: ทอนเป็นเงินสด ปัดลงทีละ 500 LAK เศษไม่ทอน (กฎ D14) เช่น จ่าย $159.07 = 3,420,005 บิล 3,420,000 → เศษ 5 ไม่ทอน
  const over = Math.max(received - balance, 0);
  const changeLak = Math.floor(over / common.CHANGE_STEP) * common.CHANGE_STEP;
  let rounding = over - changeLak;
  if (changeLak > 0) {
    const cashIn = lines.filter((l) => l.method === 'cash').reduce((a, l) => a + l.amount_lak, 0);
    if (changeLak > cashIn) throw conflict('OVER_PAYMENT', `Payment ${received} exceeds outstanding ${balance}`, { balance, received });
  }
  // ทอนเป็นสกุลที่เลือก (เต็มหน่วย เช่น 300 บาท) ส่วนที่เหลือทอนเป็นกีบ (กฎ D15)
  const changeCurrency = common.oneOf(data.change_currency || 'LAK', common.CURRENCIES, 'change_currency');
  const outs = [];
  let rest = changeLak;
  if (rest > 0 && changeCurrency !== 'LAK') {
    const r = await common.shopRate(changeCurrency, pay_date, t);
    let units = money.dec(rest).div(r).floor().toNumber();
    let unitsLak = money.toLak(units, r);
    if (unitsLak > rest) { units -= 1; unitsLak = money.toLak(units, r); }
    if (units > 0) { outs.push({ currency: changeCurrency, amount: units.toFixed(2), exchange_rate: r, amount_lak: unitsLak }); rest -= unitsLak; }
  }
  const restLak = Math.floor(rest / common.CHANGE_STEP) * common.CHANGE_STEP;
  rounding += rest - restLak;
  if (restLak > 0) outs.push({ currency: 'LAK', amount: String(restLak), exchange_rate: '1', amount_lak: restLak });
  const change = outs.reduce((a, o) => a + o.amount_lak, 0);
  const applied = received - change - rounding;
  const type = data.type || (order.status === 'open' ? 'deposit' : 'payment');
  const number = await common.nextNumber(type === 'deposit' ? 'DP' : 'RC', t);
  const payment = await Payment.create({
    number, type, customer_id: order.customer_id, order_id: order.id, pay_date, total_lak: applied, rounding_lak: rounding, note: data.note || null, user_id: user.id,
  }, { transaction: t });
  const base = { ref_type: 'payment', ref_id: payment.id, ref_no: number, user_id: user.id, txn_date: pay_date };
  for (const l of lines) {
    await PaymentLine.create({ ...l, payment_id: payment.id }, { transaction: t });
    await common.cash({ ...base, direction: 'in', source: type === 'deposit' ? 'deposit' : 'sale', ...l }, t);
  }
  for (const o of outs) { // เงินทอน (เงินสด) เป็นบรรทัดติดลบ
    const c = { method: 'cash', currency: o.currency, exchange_rate: o.exchange_rate };
    await PaymentLine.create({ ...c, payment_id: payment.id, amount: money.dec(o.amount).neg().toFixed(2), amount_lak: -o.amount_lak }, { transaction: t });
    await common.cash({ ...base, ...c, direction: 'out', source: 'change', amount: o.amount, amount_lak: o.amount_lak }, t);
  }
  await order.update({ paid_lak: order.paid_lak + applied }, { transaction: t });
  await recomputeInstallments(order, t);
  await common.audit(user, 'create', 'payment', payment.id, { number, applied, order: order.number }, t);
  return payment.id;
}

function pay(orderId, data, user) {
  return tx(null, async (t) => payInner(await lockOrder(orderId, t), data, user, t));
}

function voidPayment(paymentId, user) {
  return tx(null, async (t) => {
    const p = await Payment.findByPk(paymentId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!p) throw notFound('Payment');
    if (p.status === 'void') throw conflict('ALREADY_VOID', 'Payment already void');
    if (p.type === 'refund') throw conflict('CANNOT_VOID_REFUND', 'Refunds cannot be voided');
    const order = await lockOrder(p.order_id, t);
    if (order.paid_lak < p.total_lak) throw conflict('PAYMENT_ALREADY_REFUNDED', 'Part of this payment was refunded');
    await order.update({ paid_lak: order.paid_lak - p.total_lak }, { transaction: t });
    await p.update({ status: 'void', voided_by: user.id }, { transaction: t });
    await common.voidCash('payment', p.id, t);
    await recomputeInstallments(order, t);
    await common.audit(user, 'void', 'payment', p.id, { number: p.number, total_lak: p.total_lak }, t);
    return p.id;
  });
}

/** คืนเงินลูกค้าเป็น LAK */
async function refundInner(order, amount, method, date, user, t, note) {
  method = common.method(method, 'refund_method');
  const number = await common.nextNumber('RF', t);
  const payment = await Payment.create({
    number, type: 'refund', customer_id: order.customer_id, order_id: order.id, pay_date: date, total_lak: amount, note: note || null, user_id: user.id,
  }, { transaction: t });
  const line = { method, currency: 'LAK', exchange_rate: '1' };
  await PaymentLine.create({ ...line, payment_id: payment.id, amount: String(-amount), amount_lak: -amount }, { transaction: t });
  await common.cash({
    ...line, amount: String(amount), amount_lak: amount, direction: 'out', source: 'refund', txn_date: date,
    ref_type: 'payment', ref_id: payment.id, ref_no: number, user_id: user.id,
  }, t);
  await order.update({ paid_lak: order.paid_lak - amount }, { transaction: t });
  await recomputeInstallments(order, t);
  return payment.id;
}

// ---------- คืนสินค้า ----------
function returnItems(orderId, data, user) {
  return tx(null, async (t) => {
    const order = await lockOrder(orderId, t);
    if (order.status === 'cancelled') throw conflict('ORDER_CLOSED', 'Order is cancelled');
    if (!Array.isArray(data.items) || data.items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
    const items = await SalesOrderItem.findAll({ where: { order_id: order.id }, transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(items.map((x) => [x.id, x]));
    const warehouse = await stock.mustWarehouse(data.warehouse_id || order.warehouse_id, t);
    const return_date = common.docDate(data.return_date, user, 'return_date');
    const number = await common.nextNumber('RT', t);
    const doc = await SalesReturn.create({
      number, order_id: order.id, customer_id: order.customer_id, warehouse_id: warehouse.id, return_date, note: data.note || null, user_id: user.id,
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
      const amount_lak = money.mulDiv(item.net_total_lak, qty, item.qty);
      const restock = item.item_type === 'product' && it.restock !== false;
      let cost_lak = 0;
      if (restock) { // รับเข้าด้วยต้นทุนเฉลี่ยของรายการที่ขาย (กฎ C10)
        const unit = money.mulDiv(item.cost_lak, 1, item.delivered_qty);
        cost_lak = unit * qty;
        await stock.addLot({
          product_id: item.product_id, warehouse_id: warehouse.id, qty, unit_cost_lak: unit,
          source_type: 'sale_return', type: 'sale_return', ref, user,
        }, t);
      }
      await item.update({ returned_qty: item.returned_qty + qty }, { transaction: t });
      await SalesReturnItem.create({
        return_id: doc.id, order_item_id: item.id, product_id: item.product_id, service_id: item.service_id, qty, amount_lak, cost_lak, restock,
      }, { transaction: t });
      total += amount_lak;
    }
    await order.update({ returned_lak: order.returned_lak + total }, { transaction: t });

    // จ่ายเกินหลังคืนสินค้า → ต้องคืนเงิน
    const over = -balanceOf(order);
    let refund = 0;
    if (over > 0) {
      if (!data.refund_method) throw bad('REFUND_METHOD_REQUIRED', `Customer overpaid ${over}; refund_method is required`, { refund_lak: over });
      refund = over;
      await refundInner(order, refund, data.refund_method, return_date, user, t, number);
    }
    await doc.update({ total_lak: total, refund_lak: refund }, { transaction: t });
    await common.audit(user, 'create', 'sales_return', doc.id, { number, total, refund }, t);
    return doc.id;
  });
}

/** ยกเลิกได้เฉพาะบิลที่ยังไม่ส่งสินค้า ถ้ารับเงินแล้วต้องคืนเงิน */
function cancelOrder(orderId, data, user) {
  return tx(null, async (t) => {
    const order = await lockOrder(orderId, t);
    if (order.status !== 'open') throw conflict('ORDER_CLOSED', `Order is ${order.status}; use return instead`);
    if (order.paid_lak > 0) {
      if (!data.refund_method) throw bad('REFUND_METHOD_REQUIRED', `Deposit ${order.paid_lak} must be refunded`, { refund_lak: order.paid_lak });
      await refundInner(order, order.paid_lak, data.refund_method, money.today(), user, t, 'cancel');
    }
    await order.update({ status: 'cancelled' }, { transaction: t });
    await JobOrder.update({ status: 'cancelled' }, { where: { order_id: order.id, status: { [Op.in]: ['scheduled', 'in_progress'] } }, transaction: t });
    await common.audit(user, 'cancel', 'sales_order', order.id, { number: order.number, reason: data.reason }, t);
    return order.id;
  });
}

// ---------- queries ----------
async function getOrder(id) {
  const o = await SalesOrder.findByPk(id, {
    include: [
      { model: Customer, as: 'customer' }, { model: Vehicle, as: 'vehicle' },
      { model: User, as: 'salesperson', attributes: ['id', 'full_name'] },
      { model: Warehouse, as: 'warehouse', attributes: ['id', 'name'] },
      { model: SalesOrderItem, as: 'items', include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'unit'] }] },
      { model: Delivery, as: 'deliveries', include: [{ model: DeliveryItem, as: 'items' }] },
      { model: Payment, as: 'payments', include: [{ model: PaymentLine, as: 'lines' }, { model: User, as: 'user', attributes: ['id', 'full_name'] }] },
      { model: Installment, as: 'installments' },
      { model: SalesReturn, as: 'returns', include: [{ model: SalesReturnItem, as: 'items' }] },
      { model: JobOrder, as: 'jobs', attributes: ['id', 'number', 'status', 'scheduled_at'] },
    ],
    order: [[{ model: SalesOrderItem, as: 'items' }, 'id', 'ASC'], [{ model: Installment, as: 'installments' }, 'seq', 'ASC']],
  });
  if (!o) throw notFound('Sales order');
  const json = o.toJSON();
  json.balance_lak = balanceOf(o);
  return json;
}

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
  if (query.unpaid === '1' || query.unpaid === 'true') {
    where.status = where.status || { [Op.ne]: 'cancelled' };
    where[Op.and] = sequelize.literal('`SalesOrder`.`total_lak` - `SalesOrder`.`returned_lak` - `SalesOrder`.`paid_lak` > 0');
  }
  const { rows, count } = await SalesOrder.findAndCountAll({
    where, limit, offset, order: [['id', 'DESC']],
    attributes: { exclude: ['note'] },
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'phone'] },
      { model: User, as: 'salesperson', attributes: ['id', 'full_name'] },
    ],
  });
  return { rows: rows.map((o) => ({ ...o.toJSON(), balance_lak: balanceOf(o) })), count, page, limit };
}

async function getPayment(id) {
  const p = await Payment.findByPk(id, {
    include: [
      { model: PaymentLine, as: 'lines' }, { model: Customer, as: 'customer' },
      { model: SalesOrder, as: 'order', attributes: ['id', 'number', 'total_lak', 'paid_lak', 'returned_lak'] },
      { model: User, as: 'user', attributes: ['id', 'full_name'] },
    ],
  });
  if (!p) throw notFound('Payment');
  return p;
}

module.exports = {
  createQuotation, getQuotation, listQuotations, cancelQuotation, convertQuotation,
  createOrder, deliver, deliverInner, lockOrder, pay, voidPayment, returnItems, cancelOrder,
  getOrder, listOrders, getPayment, customerExposure, balanceOf, CHANNELS, TERMS,
};
