// จัดซื้อ: PO → รับสินค้า (ครบ/บางส่วน) + ค่าใช้จ่ายนำเข้า → ล็อต FIFO → จ่าย supplier → คืน supplier
const {
  Op, tx, Product, Supplier, Warehouse, User, StockLot, StockMovement,
  PurchaseOrder, PurchaseOrderItem, GoodsReceipt, GoodsReceiptItem, LandedCost,
  SupplierPayment, SupplierReturn, SupplierReturnItem,
} = require('../models');
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');

const LANDED_TYPES = ['freight', 'import_tax', 'handling', 'bank_fee', 'other'];

async function parsePoItems(items, t) {
  if (!Array.isArray(items) || items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
  const seen = new Set();
  const out = [];
  let total = money.dec(0);
  for (const [i, it] of items.entries()) {
    const product_id = money.int(it.product_id, `items[${i}].product_id`, 1);
    if (seen.has(product_id)) throw bad('DUPLICATE_ITEM', `Product ${product_id} appears twice`);
    seen.add(product_id);
    if (!(await Product.findByPk(product_id, { transaction: t }))) throw bad('INVALID_PRODUCT', `Product ${product_id} not found`);
    const qty = money.int(it.qty, `items[${i}].qty`, 1, 100000);
    const unit_price = money.amount(it.unit_price, `items[${i}].unit_price`, { allowZero: true });
    total = total.add(money.dec(unit_price).mul(qty));
    out.push({ product_id, qty, unit_price });
  }
  return { items: out, total: total.toFixed(2) };
}

/** ค่าขนส่งที่ผู้ขายเก็บรวมในใบเดียวกัน (สกุลของ PO) */
const parseShipping = (v) => (v === undefined || v === null || v === '' ? '0.00' : money.amount(v, 'shipping_amount', { allowZero: true }));

/**
 * ส่วนของค่าขนส่งที่ตกกับใบรับนี้ คิดแบบสะสม เพื่อให้ผลรวมทุกใบรับเท่ากับค่าขนส่งพอดี:
 * ส่วนใบนี้ = round(ค่าขนส่ง × มูลค่าที่รับสะสมหลังใบนี้ / มูลค่าสินค้าทั้ง PO) − ที่กระจายไปแล้ว
 * ใบที่รับครบ PO ได้ส่วนที่เหลือทั้งหมด
 */
function shippingShare(shipping, itemsTotal, receivedAfter, allocatedBefore, complete) {
  const ship = money.dec(shipping);
  if (ship.isZero()) return '0.00';
  if (complete) return ship.minus(allocatedBefore).toFixed(2);
  if (money.dec(itemsTotal).isZero()) return '0.00';
  const target = ship.mul(receivedAfter).div(itemsTotal).toDecimalPlaces(2, 4 /* ROUND_HALF_UP */);
  const share = target.minus(allocatedBefore);
  return (share.isNegative() ? money.dec(0) : share).toFixed(2);
}

function createPO(data, user, t0) {
  return tx(t0, async (t) => {
    const supplier = await Supplier.findByPk(data.supplier_id, { transaction: t });
    if (!supplier) throw bad('INVALID_SUPPLIER', 'Supplier not found');
    const currency = common.oneOf(data.currency || supplier.currency, common.CURRENCIES, 'currency');
    const order_date = common.docDate(data.order_date, user, 'order_date');
    const exchange_rate = await common.givenOrShopRate(currency, data.exchange_rate, order_date, t);
    const { items, total: itemsTotal } = await parsePoItems(data.items, t);
    const shipping_amount = parseShipping(data.shipping_amount);
    const total = money.dec(itemsTotal).add(shipping_amount).toFixed(2);
    const number = await common.nextNumber('PO', t);
    const po = await PurchaseOrder.create({
      number, supplier_id: supplier.id, order_date,
      expected_date: data.expected_date ? money.dateOnly(data.expected_date, 'expected_date') : null,
      currency, exchange_rate, is_import: !!data.is_import, shipping_amount, total_amount: total,
      sales_order_id: data.sales_order_id || null, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    await PurchaseOrderItem.bulkCreate(items.map((it) => ({ ...it, po_id: po.id })), { transaction: t });
    await common.audit(user, 'create', 'purchase_order', po.id, { number, total, shipping_amount, currency }, t);
    return po.id;
  });
}

async function lockPO(id, t) {
  const po = await PurchaseOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!po) throw notFound('Purchase order');
  return po;
}

/** แก้ PO ได้เฉพาะที่ยังไม่รับสินค้าและยังไม่จ่ายเงิน */
function updatePO(id, data, user) {
  return tx(null, async (t) => {
    const po = await lockPO(id, t);
    if (po.status !== 'ordered' || Number(po.paid_amount) > 0) throw conflict('PO_LOCKED', 'PO already received or paid');
    const { items, total: itemsTotal } = await parsePoItems(data.items, t);
    const shipping_amount = data.shipping_amount === undefined ? po.shipping_amount : parseShipping(data.shipping_amount);
    const total = money.dec(itemsTotal).add(shipping_amount).toFixed(2);
    await PurchaseOrderItem.destroy({ where: { po_id: po.id }, transaction: t });
    await PurchaseOrderItem.bulkCreate(items.map((it) => ({ ...it, po_id: po.id })), { transaction: t });
    const patch = { total_amount: total, shipping_amount };
    if (data.expected_date !== undefined) patch.expected_date = data.expected_date ? money.dateOnly(data.expected_date) : null;
    if (data.note !== undefined) patch.note = data.note;
    if (data.is_import !== undefined) patch.is_import = !!data.is_import;
    if (data.exchange_rate && po.currency !== 'THB') patch.exchange_rate = money.rate(data.exchange_rate);
    await po.update(patch, { transaction: t });
    await common.audit(user, 'update', 'purchase_order', po.id, { total, shipping_amount }, t);
    return po.id;
  });
}

function cancelPO(id, user) {
  return tx(null, async (t) => {
    const po = await lockPO(id, t);
    if (po.status !== 'ordered') throw conflict('PO_LOCKED', 'PO already received or cancelled');
    if (Number(po.paid_amount) > 0) throw conflict('PO_HAS_PAYMENT', 'Void supplier payments first');
    await po.update({ status: 'cancelled' }, { transaction: t });
    await common.audit(user, 'cancel', 'purchase_order', po.id, { number: po.number }, t);
    return po.id;
  });
}

async function parseLanded(list, date, t) {
  const out = [];
  for (const [i, c] of (list || []).entries()) {
    const type = common.oneOf(c.type, LANDED_TYPES, `landed_costs[${i}].type`);
    const currency = common.oneOf(c.currency || 'THB', common.CURRENCIES, 'currency');
    const amount = money.amount(c.amount, `landed_costs[${i}].amount`);
    const exchange_rate = await common.givenOrShopRate(currency, c.exchange_rate, date, t);
    const method = common.method(c.method || 'cash');
    out.push({ type, currency, amount, exchange_rate, method, note: c.note || null, amount_thb: money.toBase(amount, currency, exchange_rate), account_id: c.account_id ?? null });
  }
  return out;
}

async function saveLanded(receipt, costs, user, t) {
  for (const { account_id, ...c } of costs) {
    const row = await LandedCost.create({ ...c, receipt_id: receipt.id, user_id: user.id }, { transaction: t });
    await common.cash({
      txn_date: receipt.receipt_date, direction: 'out', source: 'landed_cost', method: c.method, currency: c.currency,
      amount: c.amount, exchange_rate: c.exchange_rate, amount_thb: c.amount_thb,
      ref_type: 'landed_cost', ref_id: row.id, ref_no: receipt.number, user_id: user.id, account_id,
    }, t);
  }
}

/**
 * รับสินค้าเข้าคลัง
 * ต้นทุนล็อต/หน่วย = round((มูลค่าสินค้า LAK + ค่าใช้จ่ายนำเข้าที่กระจายตามมูลค่า) / จำนวน)
 */
function receive(poId, data, user, t0) {
  return tx(t0, async (t) => {
    const po = await lockPO(poId, t);
    if (!['ordered', 'partial'].includes(po.status)) throw conflict('PO_CLOSED', `PO is ${po.status}`);
    const warehouse = await stock.mustWarehouse(data.warehouse_id || (await stock.defaultWarehouseId(t)), t);
    const receipt_date = common.docDate(data.receipt_date, user, 'receipt_date', { allowBackdate: true });
    const exchange_rate = po.currency === 'LAK' ? '1' : money.rate(data.exchange_rate || po.exchange_rate);
    if (!Array.isArray(data.items) || data.items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');

    const poItems = await PurchaseOrderItem.findAll({ where: { po_id: po.id }, transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(poItems.map((x) => [x.id, x]));
    const lines = [];
    const seen = new Set();
    for (const [i, it] of data.items.entries()) {
      const poItem = byId.get(Number(it.po_item_id));
      if (!poItem) throw bad('INVALID_PO_ITEM', `items[${i}].po_item_id not in this PO`);
      if (seen.has(poItem.id)) throw bad('DUPLICATE_ITEM', 'PO item appears twice');
      seen.add(poItem.id);
      const qty = money.int(it.qty, `items[${i}].qty`, 1);
      const open = poItem.qty - poItem.received_qty;
      if (qty > open) throw conflict('OVER_RECEIPT', `Receiving ${qty} but only ${open} outstanding`, { po_item_id: poItem.id, open });
      const foreign = money.dec(poItem.unit_price).mul(qty);
      // DOT/ล็อต (ไม่บังคับ): ตัวอักษร ตัวเลข ช่องว่าง - / . ยาวไม่เกิน 40
      const lot_code = it.lot_code == null ? '' : String(it.lot_code).trim();
      if (lot_code && !/^[\p{L}\p{N} ./-]{1,40}$/u.test(lot_code)) throw bad('INVALID_VALUE', `items[${i}].lot_code is invalid`, { field: 'lot_code' });
      lines.push({ poItem, qty, foreign, lot_code: lot_code || null, goods_thb: money.toBase(foreign, po.currency, exchange_rate) });
    }

    // ค่าขนส่งใน PO: กระจายตามมูลค่าที่รับสะสม (ผู้ขายเก็บรวมในยอด PO จึงไม่ลงเงินสดที่นี่ จ่ายผ่านการจ่าย supplier)
    const itemsTotal = poItems.reduce((a, x) => a.add(money.dec(x.unit_price).mul(x.qty)), money.dec(0));
    const receivingQty = new Map(lines.map((l) => [l.poItem.id, l.qty]));
    const receivedAfter = poItems.reduce((a, x) => a.add(money.dec(x.unit_price).mul(x.received_qty + (receivingQty.get(x.id) || 0))), money.dec(0));
    const complete = poItems.every((x) => x.received_qty + (receivingQty.get(x.id) || 0) >= x.qty);
    const allocatedBefore = (await GoodsReceipt.sum('shipping_amount', { where: { po_id: po.id }, transaction: t })) || 0;
    const shipping_amount = shippingShare(po.shipping_amount, itemsTotal, receivedAfter, allocatedBefore, complete);
    const shipping_thb = money.toBase(shipping_amount, po.currency, exchange_rate);

    const costs = await parseLanded(data.landed_costs, receipt_date, t);
    const landedTotal = shipping_thb + costs.reduce((a, c) => a + c.amount_thb, 0);
    const shares = money.allocate(landedTotal, lines.map((l) => l.goods_thb));

    const number = await common.nextNumber('GR', t);
    const receipt = await GoodsReceipt.create({
      number, po_id: po.id, warehouse_id: warehouse.id, receipt_date, exchange_rate, shipping_amount, shipping_thb,
      goods_thb: lines.reduce((a, l) => a + l.goods_thb, 0), landed_thb: landedTotal, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    const ref = { type: 'goods_receipt', id: receipt.id, no: number };

    let receivedForeign = money.dec(0);
    for (const [i, l] of lines.entries()) {
      const unit_cost_thb = money.mulDiv(l.goods_thb + shares[i], 1, l.qty);
      const gri = await GoodsReceiptItem.create({
        receipt_id: receipt.id, po_item_id: l.poItem.id, product_id: l.poItem.product_id, qty: l.qty,
        unit_price: l.poItem.unit_price, goods_thb: l.goods_thb, landed_thb: shares[i], unit_cost_thb, lot_code: l.lot_code,
      }, { transaction: t });
      await stock.addLot({
        product_id: l.poItem.product_id, warehouse_id: warehouse.id, qty: l.qty, unit_cost_thb,
        source_type: 'receipt', goods_receipt_item_id: gri.id, lot_code: l.lot_code, type: 'receipt', ref, user,
      }, t);
      await l.poItem.update({ received_qty: l.poItem.received_qty + l.qty }, { transaction: t });
      await Product.update({ cost_price: unit_cost_thb }, { where: { id: l.poItem.product_id }, transaction: t });
      receivedForeign = receivedForeign.add(l.foreign);
    }
    await saveLanded(receipt, costs, user, t);

    const allIn = poItems.every((x) => x.received_qty >= x.qty);
    await po.update({
      received_amount: money.dec(po.received_amount).add(receivedForeign).add(shipping_amount).toFixed(2),
      status: allIn ? 'received' : 'partial',
    }, { transaction: t });
    await common.audit(user, 'create', 'goods_receipt', receipt.id, { number, po: po.number }, t);
    return receipt.id;
  });
}

/** เพิ่มค่าใช้จ่ายนำเข้าย้อนหลัง — ได้เฉพาะเมื่อล็อตของใบรับนี้ยังไม่ถูกใช้ (กฎ C4) */
function addLandedCosts(receiptId, data, user) {
  return tx(null, async (t) => {
    const receipt = await GoodsReceipt.findByPk(receiptId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!receipt) throw notFound('Goods receipt');
    const items = await GoodsReceiptItem.findAll({ where: { receipt_id: receipt.id }, transaction: t });
    const lots = await StockLot.findAll({
      where: { goods_receipt_item_id: { [Op.in]: items.map((x) => x.id) } }, transaction: t, lock: t.LOCK.UPDATE,
    });
    if (lots.length !== items.length || lots.some((l) => l.qty_remaining !== l.qty_in)) {
      throw conflict('LOT_ALREADY_USED', 'Stock from this receipt was already sold or moved; landed cost cannot be changed');
    }
    const costs = await parseLanded(data.landed_costs, receipt.receipt_date, t);
    if (costs.length === 0) throw bad('NO_ITEMS', 'landed_costs is required');
    const landedTotal = receipt.landed_thb + costs.reduce((a, c) => a + c.amount_thb, 0);
    const shares = money.allocate(landedTotal, items.map((x) => x.goods_thb));
    for (const [i, it] of items.entries()) {
      const unit_cost_thb = money.mulDiv(it.goods_thb + shares[i], 1, it.qty);
      await it.update({ landed_thb: shares[i], unit_cost_thb }, { transaction: t });
      const lot = lots.find((l) => l.goods_receipt_item_id === it.id);
      await lot.update({ unit_cost_thb }, { transaction: t });
      await StockMovement.update({ unit_cost_thb }, { where: { lot_id: lot.id, type: 'receipt' }, transaction: t });
      await Product.update({ cost_price: unit_cost_thb }, { where: { id: it.product_id }, transaction: t });
    }
    await saveLanded(receipt, costs, user, t);
    await receipt.update({ landed_thb: landedTotal }, { transaction: t });
    await common.audit(user, 'add_landed_cost', 'goods_receipt', receipt.id, { landedTotal }, t);
    return receipt.id;
  });
}

/** จ่ายเงิน supplier (สกุลเดียวกับ PO) จ่ายเกินยอด PO ไม่ได้ */
function pay(poId, data, user) {
  return tx(null, async (t) => {
    const po = await lockPO(poId, t);
    if (po.status === 'cancelled') throw conflict('PO_CLOSED', 'PO is cancelled');
    const amount = money.amount(data.amount, 'amount');
    const paid = money.dec(po.paid_amount).add(amount);
    if (paid.gt(po.total_amount)) {
      throw conflict('OVER_PAYMENT', 'Payment exceeds PO total', { remaining: money.dec(po.total_amount).minus(po.paid_amount).toFixed(2) });
    }
    const pay_date = common.docDate(data.pay_date, user, 'pay_date');
    const exchange_rate = await common.givenOrShopRate(po.currency, data.exchange_rate, pay_date, t);
    const method = common.method(data.method || 'transfer');
    const amount_thb = money.toBase(amount, po.currency, exchange_rate);
    const number = await common.nextNumber('SP', t);
    const p = await SupplierPayment.create({
      number, supplier_id: po.supplier_id, po_id: po.id, pay_date, method, currency: po.currency, amount, exchange_rate, amount_thb,
      note: data.note || null, user_id: user.id,
    }, { transaction: t });
    await po.update({ paid_amount: paid.toFixed(2) }, { transaction: t });
    await common.cash({
      txn_date: pay_date, direction: 'out', source: 'supplier_payment', method, currency: po.currency, amount, exchange_rate, amount_thb,
      ref_type: 'supplier_payment', ref_id: p.id, ref_no: number, user_id: user.id, account_id: data.account_id,
    }, t);
    await common.audit(user, 'create', 'supplier_payment', p.id, { number, amount, currency: po.currency }, t);
    return p.id;
  });
}

function voidPayment(paymentId, user) {
  return tx(null, async (t) => {
    const p = await SupplierPayment.findByPk(paymentId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!p) throw notFound('Supplier payment');
    if (p.status === 'void') throw conflict('ALREADY_VOID', 'Payment already void');
    const po = await lockPO(p.po_id, t);
    await po.update({ paid_amount: money.dec(po.paid_amount).minus(p.amount).toFixed(2) }, { transaction: t });
    await p.update({ status: 'void', voided_by: user.id }, { transaction: t });
    await common.voidCash('supplier_payment', p.id, t);
    await common.audit(user, 'void', 'supplier_payment', p.id, { number: p.number }, t);
    return p.id;
  });
}

/** คืนสินค้าให้ supplier: ตัด stock FIFO และลดมูลค่าที่รับ (ลดเจ้าหนี้) */
function returnToSupplier(poId, data, user) {
  return tx(null, async (t) => {
    const po = await lockPO(poId, t);
    const warehouse = await stock.mustWarehouse(data.warehouse_id || (await stock.defaultWarehouseId(t)), t);
    if (!Array.isArray(data.items) || data.items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
    const poItems = await PurchaseOrderItem.findAll({ where: { po_id: po.id }, transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(poItems.map((x) => [x.id, x]));
    const number = await common.nextNumber('SR', t);
    const doc = await SupplierReturn.create({
      number, supplier_id: po.supplier_id, po_id: po.id, warehouse_id: warehouse.id,
      return_date: common.docDate(data.return_date, user, 'return_date', { allowBackdate: true }), note: data.note || null, user_id: user.id,
    }, { transaction: t });
    const ref = { type: 'supplier_return', id: doc.id, no: number };
    let total = money.dec(0);
    const seen = new Set();
    for (const [i, it] of data.items.entries()) {
      const poItem = byId.get(Number(it.po_item_id));
      if (!poItem || seen.has(poItem.id)) throw bad('INVALID_PO_ITEM', `items[${i}].po_item_id invalid or duplicated`);
      seen.add(poItem.id);
      const qty = money.int(it.qty, `items[${i}].qty`, 1);
      const max = poItem.received_qty - poItem.returned_qty;
      if (qty > max) throw conflict('OVER_RETURN', `Returning ${qty} but only ${max} received`, { po_item_id: poItem.id, max });
      const r = await stock.consumeFifo({ product_id: poItem.product_id, warehouse_id: warehouse.id, qty, type: 'supplier_return', ref, user }, t);
      await poItem.update({ returned_qty: poItem.returned_qty + qty }, { transaction: t });
      await SupplierReturnItem.create({
        return_id: doc.id, po_item_id: poItem.id, product_id: poItem.product_id, qty, unit_price: poItem.unit_price, cost_thb: r.cost_thb,
      }, { transaction: t });
      total = total.add(money.dec(poItem.unit_price).mul(qty));
    }
    await doc.update({ amount: total.toFixed(2) }, { transaction: t });
    await po.update({ received_amount: money.dec(po.received_amount).minus(total).toFixed(2) }, { transaction: t });
    await common.audit(user, 'create', 'supplier_return', doc.id, { number, amount: total.toFixed(2) }, t);
    return doc.id;
  });
}

// ---------- queries ----------
const productAttr = ['id', 'sku', 'name', 'unit'];
async function getPO(id) {
  const po = await PurchaseOrder.findByPk(id, {
    include: [
      { model: Supplier, as: 'supplier' },
      { model: User, as: 'user', attributes: ['id', 'full_name'] },
      { model: PurchaseOrderItem, as: 'items', include: [{ model: Product, as: 'product', attributes: productAttr }] },
      { model: GoodsReceipt, as: 'receipts', include: [
        { model: GoodsReceiptItem, as: 'items', include: [{ model: Product, as: 'product', attributes: productAttr }] },
        { model: LandedCost, as: 'landed_costs' },
        { model: Warehouse, as: 'warehouse', attributes: ['id', 'name'] },
      ] },
      { model: SupplierPayment, as: 'payments' },
      { model: SupplierReturn, as: 'returns', include: [{ model: SupplierReturnItem, as: 'items', include: [{ model: Product, as: 'product', attributes: productAttr }] }] },
    ],
    order: [[{ model: PurchaseOrderItem, as: 'items' }, 'id', 'ASC']],
  });
  if (!po) throw notFound('Purchase order');
  return po;
}

async function listPO(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.supplier_id) where.supplier_id = query.supplier_id;
  if (query.q) where.number = { [Op.like]: `%${query.q}%` };
  if (query.from || query.to) {
    where.order_date = {};
    if (query.from) where.order_date[Op.gte] = money.dateOnly(query.from);
    if (query.to) where.order_date[Op.lte] = money.dateOnly(query.to);
  }
  const { rows, count } = await PurchaseOrder.findAndCountAll({
    where, limit, offset, order: [['id', 'DESC']],
    include: [{ model: Supplier, as: 'supplier', attributes: ['id', 'code', 'name'] }],
  });
  return { rows, count, page, limit };
}

module.exports = { shippingShare, createPO, updatePO, cancelPO, receive, addLandedCosts, pay, voidPayment, returnToSupplier, getPO, listPO, LANDED_TYPES };
