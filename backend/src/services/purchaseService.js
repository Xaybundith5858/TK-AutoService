// จัดซื้อ: PO → รับสินค้า (ครบ/บางส่วน) + ค่าใช้จ่ายนำเข้า → ล็อต FIFO → จ่าย supplier → คืน supplier
const {
  Op, tx, sequelize, Product, Supplier, Warehouse, User, StockLot, StockMovement, PartNumber, SupplierProductCode, SupplierVariantSetting, ProductImage,
  PurchaseOrder, PurchaseOrderItem, GoodsReceipt, GoodsReceiptItem, LandedCost,
  SupplierPayment, SupplierReturn, SupplierReturnItem, Rfq, PoItemLink, SalesOrderItem, SalesOrder, Customer, GoodsReceiptIssue,
} = require('../models');
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');

const LANDED_TYPES = ['freight', 'import_tax', 'handling', 'bank_fee', 'other'];

const HALF_UP = 4; // Decimal.ROUND_HALF_UP
const r2 = (d) => money.dec(d).toDecimalPlaces(2, HALF_UP);
/** มูลค่าสุทธิ (สกุล PO) ของ k หน่วยซื้อจากรายการ: round(line_total × k ÷ qty) — คิดสะสมเพื่อให้รับ/คืนหลายครั้งรวมกันเท่ายอดรายการพอดี */
const lineValue = (item, k) => (k >= item.qty ? money.dec(item.line_total) : r2(money.dec(item.line_total).mul(k).div(item.qty)));
const valueBetween = (item, from, to) => lineValue(item, to).minus(lineValue(item, from));

/**
 * รายการ PO + สแนปช็อต (เจ้าของ 2026-11-20):
 * - qty เป็นหน่วยซื้อ · หน่วย/ตัวคูณ/รหัส supplier มาจากเงื่อนไขของ supplier นี้ (ไม่มี → หน่วยสินค้า × 1)
 * - ส่วนลดเป็นจำนวนเงินต่อรายการ ≤ ยอดก่อนลด · VAT ซื้อ % ต่อรายการ รวมเข้าต้นทุน
 * - รหัส supplier: ใช้ของ supplier นี้เท่านั้น · ยังไม่มี mapping และส่ง supplier_code มา → บันทึกให้ (ถามครั้งเดียว)
 *   mapping มีรหัสแล้วแต่ส่งรหัสอื่นมา → SUPPLIER_CODE_MISMATCH (ไม่เขียนทับเงียบ ๆ)
 */
async function parsePoItems(items, supplier, t) {
  if (!Array.isArray(items) || items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
  const seen = new Set();
  const out = [];
  let total = money.dec(0);
  for (const [i, it] of items.entries()) {
    const f = (k) => `items[${i}].${k}`;
    const product_id = money.int(it.product_id ?? it.variant_id, f('product_id'), 1);
    if (seen.has(product_id)) throw bad('DUPLICATE_ITEM', `Product ${product_id} appears twice`);
    seen.add(product_id);
    const p = await Product.findByPk(product_id, { transaction: t, include: [{ model: PartNumber, as: 'part_numbers', attributes: ['type', 'part_no', 'is_primary'] }] });
    if (!p) throw bad('INVALID_PRODUCT', `Product ${product_id} not found`);
    const qty = money.int(it.qty, f('qty'), 1, 100000);
    // ราคาว่าง = ยังไม่ได้ราคาจาก supplier (D44): ยอดบรรทัด 0, ห้ามมีส่วนลด, รับของไม่ได้จนใส่ราคา · 0 = ตั้งใจ (ของแถม)
    const unpriced = it.unit_price == null || it.unit_price === '';
    const unit_price = unpriced ? null : money.amount(it.unit_price, f('unit_price'), { allowZero: true });
    const gross = unpriced ? money.dec(0) : money.dec(unit_price).mul(qty);
    const discount_amount = it.discount_amount == null || it.discount_amount === '' ? '0.00' : money.amount(it.discount_amount, f('discount_amount'), { allowZero: true });
    if (unpriced && money.dec(discount_amount).gt(0)) throw bad('INVALID_NUMBER', `${f('discount_amount')} needs a unit price`, { field: f('discount_amount') });
    if (money.dec(discount_amount).gt(gross)) throw bad('INVALID_NUMBER', `${f('discount_amount')} is more than the line amount`, { field: f('discount_amount') });
    let tax_rate = '0';
    if (it.tax_rate != null && it.tax_rate !== '') {
      const d = money.dec(money.amount(it.tax_rate, f('tax_rate'), { allowZero: true }));
      if (d.gt(100)) throw bad('INVALID_NUMBER', `${f('tax_rate')} must be 0-100`, { field: f('tax_rate') });
      tax_rate = d.toFixed(2);
    }
    const net = gross.minus(discount_amount);
    const tax_amount = r2(net.mul(tax_rate).div(100));
    const line_total = net.add(tax_amount);
    total = total.add(line_total);

    const code = await SupplierProductCode.findOne({ where: { supplier_id: supplier.id, variant_id: p.id }, transaction: t });
    const st = await SupplierVariantSetting.findOne({ where: { supplier_id: supplier.id, variant_id: p.id }, transaction: t });
    const givenCode = it.supplier_code == null ? '' : String(it.supplier_code).trim().slice(0, 80);
    if (givenCode && code?.supplier_sku && code.supplier_sku !== givenCode) {
      throw conflict('SUPPLIER_CODE_MISMATCH', `${p.sku}: ${supplier.name} code is ${code.supplier_sku}, not ${givenCode}`, { sku: p.sku, saved: code.supplier_sku, given: givenCode });
    }
    const conversion_factor = it.conversion_factor != null && it.conversion_factor !== '' ? money.int(it.conversion_factor, f('conversion_factor'), 1, 10000) : (st?.conversion_factor || 1);
    const purchase_unit = (it.purchase_unit && String(it.purchase_unit).trim().slice(0, 30)) || st?.purchase_unit || p.unit || null;
    const parts = p.part_numbers || [];
    const mpn = (parts.find((x) => x.type === 'MPN' && x.is_primary) || parts.find((x) => x.type === 'MPN') || parts.find((x) => x.type === 'OEM'))?.part_no || p.mpn || null;
    out.push({
      product_id, qty, unit_price, discount_amount, tax_rate, tax_amount: tax_amount.toFixed(2), line_total: line_total.toFixed(2),
      sku: p.sku, name: p.name, mpn, supplier_code: code?.supplier_sku || givenCode || null, purchase_unit, conversion_factor,
      _newCode: !code?.supplier_sku && givenCode ? givenCode : null, _variant: p,
    });
  }
  return { items: out, total: total.toFixed(2) };
}

/** หลังบันทึก PO: mapping ของ supplier นี้ (สร้างถ้ายังไม่มี + รหัสที่ถามครั้งเดียว) และราคาซื้อล่าสุด */
async function rememberMappings(supplier, items, t) {
  const pms = require('./productMasterService');
  for (const it of items) {
    if (it._newCode) await pms.upsertSupplier(it._variant, { supplier_id: supplier.id, supplier_sku: it._newCode, supplier_part_no: null, settings: {} }, t);
    else if (!(await SupplierProductCode.findOne({ where: { supplier_id: supplier.id, variant_id: it.product_id }, transaction: t }))) {
      await SupplierProductCode.create({ supplier_id: supplier.id, variant_id: it.product_id, currency_code: supplier.currency, is_preferred: false }, { transaction: t });
    }
    await refreshLastPrice(supplier.id, it.product_id, t);
  }
}

/**
 * ราคาซื้อล่าสุดของ (supplier, variant, หน่วยซื้อปัจจุบัน) — กฎ D31 (คำนวณจากประวัติจริงทุกครั้ง):
 *   1) ราคาที่รับของจริงล่าสุด (ใบรับล่าสุดของ PO ที่ไม่ยกเลิก) → source = 'received'
 *   2) ยังไม่เคยรับ → รายการ PO ล่าสุดที่ไม่ยกเลิก → source = 'ordered'
 *   หน่วยซื้อต้องตรงกับหน่วยปัจจุบันของ supplier นี้ (ไม่มีเงื่อนไข → หน่วยสินค้า) ราคาคนละหน่วยไม่นำมาใช้
 *   เก็บสกุล, เรต, หน่วย, ส่วนลดของรายการ, VAT %, จำนวน ของรายการนั้นไว้ด้วย
 */
async function refreshLastPrice(supplierId, variantId, t) {
  const p = await Product.findByPk(variantId, { attributes: ['id', 'unit'], transaction: t });
  const st = await SupplierVariantSetting.findOne({ where: { supplier_id: supplierId, variant_id: variantId }, transaction: t });
  const unit = st?.purchase_unit || p?.unit || null;
  const poInc = () => ({ model: PurchaseOrder, as: 'po', where: { supplier_id: supplierId, status: { [Op.ne]: 'cancelled' } }, attributes: ['id', 'order_date', 'currency', 'exchange_rate'] });
  const itemWhere = { product_id: variantId, purchase_unit: unit, unit_price: { [Op.ne]: null } }; // รายการที่ยังไม่มีราคาไม่ใช่ราคาซื้อล่าสุด
  const gri = await GoodsReceiptItem.findOne({
    where: { product_id: variantId }, transaction: t,
    include: [
      { model: GoodsReceipt, as: 'receipt', attributes: ['id', 'receipt_date', 'exchange_rate'] },
      { model: PurchaseOrderItem, as: 'po_item', where: itemWhere, include: [poInc()] },
    ],
    order: [[{ model: GoodsReceipt, as: 'receipt' }, 'receipt_date', 'DESC'], [{ model: GoodsReceipt, as: 'receipt' }, 'id', 'DESC'], ['id', 'DESC']],
  });
  let line = null;
  if (gri) line = { item: gri.po_item, source: 'received', date: gri.receipt.receipt_date, rate: gri.receipt.exchange_rate };
  else {
    const last = await PurchaseOrderItem.findOne({
      where: itemWhere, transaction: t, include: [poInc()],
      order: [[{ model: PurchaseOrder, as: 'po' }, 'order_date', 'DESC'], [{ model: PurchaseOrder, as: 'po' }, 'id', 'DESC'], ['id', 'DESC']],
    });
    if (last) line = { item: last, source: 'ordered', date: last.po.order_date, rate: last.po.exchange_rate };
  }
  const i = line?.item;
  await SupplierProductCode.update(i
    ? {
      last_purchase_price: i.unit_price, last_purchase_date: line.date, last_po_id: i.po.id, currency_code: i.po.currency, last_price_source: line.source,
      last_purchase_unit: i.purchase_unit, last_exchange_rate: line.rate, last_tax_rate: i.tax_rate, last_discount_amount: i.discount_amount, last_qty: i.qty,
    }
    : { last_purchase_price: null, last_purchase_date: null, last_po_id: null, last_price_source: null, last_purchase_unit: null, last_exchange_rate: null, last_tax_rate: null, last_discount_amount: null, last_qty: null },
  { where: { supplier_id: supplierId, variant_id: variantId }, transaction: t });
}
const dbRow = ({ _newCode, _variant, ...rest }) => rest;

/** ค่าขนส่งที่ผู้ขายเก็บรวมในใบเดียวกัน (สกุลของ PO) */
const parseShipping = (v) => (v === undefined || v === null || v === '' ? '0.00' : money.amount(v, 'shipping_amount', { allowZero: true }));
/** ค่าใช้จ่ายอื่นจาก supplier (กฎ D34) เช่น ยอดที่ใบเสนอราคาเขียนว่า VAT แต่ไม่เท่า 7% — ยึดยอดที่ supplier ยืนยัน ไม่คำนวณใหม่ */
const parseCharge = (v) => (v === undefined || v === null || v === '' ? '0.00' : money.amount(v, 'supplier_charge_amount', { allowZero: true }));
const chargeNote = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, 200));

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
    const { items, total: itemsTotal } = await parsePoItems(data.items, supplier, t);
    const shipping_amount = parseShipping(data.shipping_amount);
    const supplier_charge_amount = parseCharge(data.supplier_charge_amount);
    const supplier_charge_note = chargeNote(data.supplier_charge_note);
    const total = money.dec(itemsTotal).add(shipping_amount).add(supplier_charge_amount).toFixed(2);
    const number = await common.nextNumber('PO', t);
    const po = await PurchaseOrder.create({
      number, supplier_id: supplier.id, order_date,
      expected_date: data.expected_date ? money.dateOnly(data.expected_date, 'expected_date') : null,
      currency, exchange_rate, is_import: !!data.is_import, shipping_amount, supplier_charge_amount, supplier_charge_note, total_amount: total,
      sales_order_id: data.sales_order_id || null, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    await PurchaseOrderItem.bulkCreate(items.map((it) => ({ ...dbRow(it), po_id: po.id })), { transaction: t });
    await rememberMappings(supplier, items, t);
    await require('./purchaseSuggestService').linkItems(po.id, data.items, user, t); // P3: ผูกบิลสั่งจอง
    await common.audit(user, 'create', 'purchase_order', po.id, { number, total, shipping_amount, supplier_charge_amount, currency, ...(data.reorder_of ? { reorder_of: data.reorder_of } : {}) }, t);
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
    const supplier = await Supplier.findByPk(po.supplier_id, { transaction: t });
    const oldIds = (await PurchaseOrderItem.findAll({ where: { po_id: po.id }, attributes: ['product_id'], transaction: t })).map((x) => x.product_id);
    const { items, total: itemsTotal } = await parsePoItems(data.items, supplier, t);
    const shipping_amount = data.shipping_amount === undefined ? po.shipping_amount : parseShipping(data.shipping_amount);
    const supplier_charge_amount = data.supplier_charge_amount === undefined ? po.supplier_charge_amount : parseCharge(data.supplier_charge_amount);
    const total = money.dec(itemsTotal).add(shipping_amount).add(supplier_charge_amount).toFixed(2);
    await PurchaseOrderItem.destroy({ where: { po_id: po.id }, transaction: t });
    await PurchaseOrderItem.bulkCreate(items.map((it) => ({ ...dbRow(it), po_id: po.id })), { transaction: t });
    await rememberMappings(supplier, items, t);
    for (const pid of oldIds) if (!items.some((x) => x.product_id === pid)) await refreshLastPrice(supplier.id, pid, t);
    const patch = { total_amount: total, shipping_amount, supplier_charge_amount };
    if (data.supplier_charge_note !== undefined) patch.supplier_charge_note = chargeNote(data.supplier_charge_note);
    if (data.expected_date !== undefined) patch.expected_date = data.expected_date ? money.dateOnly(data.expected_date) : null;
    if (data.note !== undefined) patch.note = data.note;
    if (data.is_import !== undefined) patch.is_import = !!data.is_import;
    if (data.exchange_rate && po.currency !== 'THB') patch.exchange_rate = money.rate(data.exchange_rate);
    await po.update(patch, { transaction: t });
    await common.audit(user, 'update', 'purchase_order', po.id, { total, shipping_amount, supplier_charge_amount }, t);
    return po.id;
  });
}

function cancelPO(id, user) {
  return tx(null, async (t) => {
    const po = await lockPO(id, t);
    if (po.status !== 'ordered') throw conflict('PO_LOCKED', 'PO already received or cancelled');
    if (Number(po.paid_amount) > 0) throw conflict('PO_HAS_PAYMENT', 'Void supplier payments first');
    await po.update({ status: 'cancelled' }, { transaction: t });
    for (const it of await PurchaseOrderItem.findAll({ where: { po_id: po.id }, attributes: ['product_id'], transaction: t })) await refreshLastPrice(po.supplier_id, it.product_id, t);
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
    // THB = 1 · LAK = กีบต่อ 1 บาท (600) · USD = บาทต่อ 1 ดอลลาร์ (กฎ E4) — เดิม LAK ใช้ '1' (ค้างจากยุคกีบเป็นฐาน) ทำให้ต้นทุนล็อตสูง 600 เท่า
    const exchange_rate = po.currency === 'THB' ? '1' : money.rate(data.exchange_rate || po.exchange_rate);
    if (!Array.isArray(data.items) || data.items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');

    const poItems = await PurchaseOrderItem.findAll({ where: { po_id: po.id }, transaction: t, lock: t.LOCK.UPDATE });
    // D44: ต้นทุนล็อต/เจ้าหนี้มาจากราคาใน PO → ทุกรายการต้องมีราคาก่อนรับ (ค่าขนส่งกระจายตามมูลค่าทั้งใบด้วย)
    const unpricedItems = poItems.filter((x) => x.unit_price === null);
    if (unpricedItems.length) throw conflict('PO_UNPRICED', `Enter prices for ${unpricedItems.length} item(s) before receiving`, { po_item_ids: unpricedItems.map((x) => x.id) });
    const byId = new Map(poItems.map((x) => [x.id, x]));
    const lines = [];
    const issues = []; // P4 (D46): ของเสีย/ปฏิเสธ ไม่เข้าสต็อก ไม่เป็นเจ้าหนี้ ยังค้างใน PO
    const seen = new Set();
    for (const [i, it] of data.items.entries()) {
      const poItem = byId.get(Number(it.po_item_id));
      if (!poItem) throw bad('INVALID_PO_ITEM', `items[${i}].po_item_id not in this PO`);
      if (seen.has(poItem.id)) throw bad('DUPLICATE_ITEM', 'PO item appears twice');
      seen.add(poItem.id);
      const damaged = it.damaged_qty == null || it.damaged_qty === '' ? 0 : money.int(it.damaged_qty, `items[${i}].damaged_qty`, 0);
      const rejected = it.rejected_qty == null || it.rejected_qty === '' ? 0 : money.int(it.rejected_qty, `items[${i}].rejected_qty`, 0);
      const qty = money.int(it.qty ?? 0, `items[${i}].qty`, damaged + rejected > 0 ? 0 : 1);
      const open = poItem.qty - poItem.received_qty - poItem.closed_qty;
      if (qty + damaged + rejected > open) throw conflict('OVER_RECEIPT', `Receiving ${qty + damaged + rejected} but only ${open} outstanding`, { po_item_id: poItem.id, open });
      const issueNote = it.issue_note == null ? '' : String(it.issue_note).trim().slice(0, 255);
      if (damaged + rejected > 0) {
        if (!issueNote) throw bad('ISSUE_NOTE_REQUIRED', `items[${i}]: say what was wrong with the damaged/rejected goods`, { field: 'issue_note', po_item_id: poItem.id });
        issues.push({ poItem, damaged, rejected, note: issueNote });
      }
      if (qty === 0) continue;
      // มูลค่าสุทธิของจำนวนที่รับ (หลังส่วนลด + VAT ซื้อ) สกุล PO · stock เข้า = qty หน่วยซื้อ × ตัวคูณ
      const foreign = valueBetween(poItem, poItem.received_qty, poItem.received_qty + qty);
      const stock_qty = qty * (poItem.conversion_factor || 1);
      // DOT/ล็อต (ไม่บังคับ): ตัวอักษร ตัวเลข ช่องว่าง - / . ยาวไม่เกิน 40
      const lot_code = it.lot_code == null ? '' : String(it.lot_code).trim();
      if (lot_code && !/^[\p{L}\p{N} ./-]{1,40}$/u.test(lot_code)) throw bad('INVALID_VALUE', `items[${i}].lot_code is invalid`, { field: 'lot_code' });
      lines.push({ poItem, qty, stock_qty, foreign, lot_code: lot_code || null, goods_thb: money.toBase(foreign, po.currency, exchange_rate) });
    }

    // ค่าขนส่งใน PO: กระจายตามมูลค่าที่รับสะสม (ผู้ขายเก็บรวมในยอด PO จึงไม่ลงเงินสดที่นี่ จ่ายผ่านการจ่าย supplier)
    const itemsTotal = poItems.reduce((a, x) => a.add(x.line_total), money.dec(0));
    const receivingQty = new Map(lines.map((l) => [l.poItem.id, l.qty]));
    const receivedAfter = poItems.reduce((a, x) => a.add(lineValue(x, x.received_qty + (receivingQty.get(x.id) || 0))), money.dec(0));
    const complete = lines.length > 0 && poItems.every((x) => x.received_qty + x.closed_qty + (receivingQty.get(x.id) || 0) >= x.qty);
    const allocatedBefore = (await GoodsReceipt.sum('shipping_amount', { where: { po_id: po.id }, transaction: t })) || 0;
    const shipping_amount = shippingShare(po.shipping_amount, itemsTotal, receivedAfter, allocatedBefore, complete);
    const shipping_thb = money.toBase(shipping_amount, po.currency, exchange_rate);
    // ค่าใช้จ่ายอื่นจาก supplier (D34): กระจายแบบเดียวกับค่าขนส่งใน PO · จ่ายผ่านการจ่าย supplier
    const chargeBefore = (await GoodsReceipt.sum('charge_amount', { where: { po_id: po.id }, transaction: t })) || 0;
    const charge_amount = shippingShare(po.supplier_charge_amount, itemsTotal, receivedAfter, chargeBefore, complete);
    const charge_thb = money.toBase(charge_amount, po.currency, exchange_rate);

    const costs = await parseLanded(data.landed_costs, receipt_date, t);
    if (!lines.length && costs.length) throw bad('NO_GOODS_FOR_COST', 'Landed costs need at least one received item');
    const landedTotal = shipping_thb + charge_thb + costs.reduce((a, c) => a + c.amount_thb, 0);
    const goods_amount = lines.reduce((a, l) => a.add(l.foreign), money.dec(0)).toFixed(2);
    const shares = money.allocate(landedTotal, lines.map((l) => l.goods_thb));

    const number = await common.nextNumber('GR', t);
    const receipt = await GoodsReceipt.create({
      number, po_id: po.id, warehouse_id: warehouse.id, receipt_date, exchange_rate, shipping_amount, shipping_thb, charge_amount, charge_thb, goods_amount,
      goods_thb: lines.reduce((a, l) => a + l.goods_thb, 0), landed_thb: landedTotal, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    const ref = { type: 'goods_receipt', id: receipt.id, no: number };

    let receivedForeign = money.dec(0);
    for (const [i, l] of lines.entries()) {
      // ต้นทุนต่อหน่วย stock = (มูลค่าสินค้าบาท + ค่าใช้จ่ายที่กระจายมา) ÷ จำนวนหน่วย stock ที่รับจริง
      const unit_cost_thb = money.mulDiv(l.goods_thb + shares[i], 1, l.stock_qty);
      const gri = await GoodsReceiptItem.create({
        receipt_id: receipt.id, po_item_id: l.poItem.id, product_id: l.poItem.product_id, qty: l.qty,
        unit_price: l.poItem.unit_price, goods_thb: l.goods_thb, landed_thb: shares[i], unit_cost_thb, lot_code: l.lot_code,
        conversion_factor: l.poItem.conversion_factor || 1, stock_qty: l.stock_qty,
      }, { transaction: t });
      await stock.addLot({
        product_id: l.poItem.product_id, warehouse_id: warehouse.id, qty: l.stock_qty, unit_cost_thb,
        source_type: 'receipt', goods_receipt_item_id: gri.id, lot_code: l.lot_code, type: 'receipt', ref, user,
      }, t);
      await l.poItem.update({ received_qty: l.poItem.received_qty + l.qty }, { transaction: t });
      await Product.update({ cost_price: unit_cost_thb }, { where: { id: l.poItem.product_id }, transaction: t });
      receivedForeign = receivedForeign.add(l.foreign);
    }
    if (issues.length) await GoodsReceiptIssue.bulkCreate(issues.map((x) => ({ receipt_id: receipt.id, po_item_id: x.poItem.id, product_id: x.poItem.product_id, damaged_qty: x.damaged, rejected_qty: x.rejected, note: x.note })), { transaction: t });
    await saveLanded(receipt, costs, user, t);
    for (const pid of new Set(lines.map((l) => l.poItem.product_id))) await refreshLastPrice(po.supplier_id, pid, t);
    await require('./installJobService').reserveWaiting([...new Set(lines.map((l) => l.poItem.product_id))], user, t); // C99 ของเข้า → จองให้ใบงานที่รอ

    const allIn = poItems.every((x) => x.received_qty + x.closed_qty >= x.qty);
    const anyIn = poItems.some((x) => x.received_qty > 0);
    await po.update({
      received_amount: money.dec(po.received_amount).add(receivedForeign).add(shipping_amount).add(charge_amount).toFixed(2),
      status: allIn ? 'received' : anyIn ? 'partial' : po.status,
    }, { transaction: t });
    await common.audit(user, 'create', 'goods_receipt', receipt.id, { number, po: po.number, ...(issues.length ? { issues: issues.map((x) => ({ po_item_id: x.poItem.id, damaged: x.damaged, rejected: x.rejected })) } : {}) }, t);
    return receipt.id;
  });
}

/**
 * ปิดส่วนที่ค้าง (P4, กฎ D46/C55): ไม่รอ supplier ส่งของที่เหลือ (รวมของเสีย/ปฏิเสธที่ยังไม่ส่งแทน)
 * ต้องรับของแล้วอย่างน้อย 1 ครั้ง (ยังไม่รับเลย = ยกเลิก PO) · ต้องใส่เหตุผล · PO เป็น "รับแล้ว" · จ่ายได้เท่าที่รับจริง
 */
function closeRemaining(poId, data, user) {
  return tx(null, async (t) => {
    const po = await lockPO(poId, t);
    if (po.status === 'ordered') throw conflict('NOTHING_RECEIVED', 'Nothing received yet — cancel the PO instead');
    if (po.status !== 'partial') throw conflict('PO_CLOSED', `PO is ${po.status}`);
    const note = data?.note == null ? '' : String(data.note).trim();
    if (note.length < 3) throw bad('REASON_REQUIRED', 'Give a reason for closing the outstanding quantity', { field: 'note' });
    const items = await PurchaseOrderItem.findAll({ where: { po_id: po.id }, transaction: t, lock: t.LOCK.UPDATE });
    const closed = [];
    for (const it of items) {
      const left = it.qty - it.received_qty - it.closed_qty;
      if (left > 0) { await it.update({ closed_qty: it.closed_qty + left }, { transaction: t }); closed.push({ po_item_id: it.id, qty: left }); }
    }
    await po.update({ status: 'received', closed_at: new Date(), closed_by: user.id, close_note: note.slice(0, 255) }, { transaction: t });
    await common.audit(user, 'close_remaining', 'purchase_order', po.id, { number: po.number, note, closed }, t);
    return po.id;
  });
}

/** เพิ่มรายการใน PO ที่ยังไม่รับและยังไม่จ่าย (สินค้าซ้ำกับที่มีอยู่ไม่ได้) */
function addItems(poId, data, user) {
  return tx(null, async (t) => {
    const po = await lockPO(poId, t);
    if (po.status !== 'ordered' || Number(po.paid_amount) > 0) throw conflict('PO_LOCKED', 'PO already received or paid');
    const supplier = await Supplier.findByPk(po.supplier_id, { transaction: t });
    const existing = await PurchaseOrderItem.findAll({ where: { po_id: po.id }, transaction: t });
    const { items, total } = await parsePoItems(data.items, supplier, t);
    const dup = items.find((it) => existing.some((x) => x.product_id === it.product_id));
    if (dup) throw bad('DUPLICATE_ITEM', `${dup.sku} is already in this PO`, { sku: dup.sku });
    await PurchaseOrderItem.bulkCreate(items.map((it) => ({ ...dbRow(it), po_id: po.id })), { transaction: t });
    await rememberMappings(supplier, items, t);
    await po.update({ total_amount: money.dec(po.total_amount).add(total).toFixed(2) }, { transaction: t });
    await common.audit(user, 'add_items', 'purchase_order', po.id, { skus: items.map((i) => i.sku), added: total }, t);
    return po.id;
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
      const unit_cost_thb = money.mulDiv(it.goods_thb + shares[i], 1, it.stock_qty || it.qty);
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

/** มูลค่าสินค้าที่คืน supplier แล้วของ PO นี้ (สกุล PO, DECIMAL ไม่ผ่าน float) */
async function returnedValue(poId, t) {
  const rows = await SupplierReturn.findAll({ where: { po_id: poId }, attributes: ['amount'], transaction: t });
  return rows.reduce((a, r) => a.add(r.amount), money.dec(0));
}

/**
 * จ่ายเงิน supplier (สกุลเดียวกับ PO) · เพดาน = ยอด PO − มูลค่าที่คืนแล้ว (กฎ C48)
 * จ่ายล่วงหน้าก่อนรับของยังได้ แต่จ่ายค่าของที่คืนไปแล้วไม่ได้
 */
/**
 * กันกดจ่าย/รับคืนซ้ำ (SEC-04): client_ref เดิม → คืนรายการเดิม ไม่สร้างใหม่ · ref ของ PO อื่น = DUPLICATE_REF
 */
async function onceSupplier(poId, data, fn) {
  const ref = require('./salesService').clientRef(data.client_ref);
  const prev = async () => {
    if (!ref) return null;
    const p = await SupplierPayment.findOne({ where: { client_ref: ref } });
    if (p && p.po_id !== Number(poId)) throw conflict('DUPLICATE_REF', 'client_ref already used for another PO');
    return p ? p.id : null;
  };
  const found = await prev();
  if (found) return found;
  try { return await fn(ref); } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError' && ref) { const id = await prev(); if (id) return id; }
    throw e;
  }
}

function pay(poId, data, user) {
  return onceSupplier(poId, data, (client_ref) => payInner(poId, data, user, client_ref));
}
function payInner(poId, data, user, client_ref) {
  return tx(null, async (t) => {
    const po = await lockPO(poId, t);
    if (po.status === 'cancelled') throw conflict('PO_CLOSED', 'PO is cancelled');
    const amount = money.amount(data.amount, 'amount');
    const paid = money.dec(po.paid_amount).add(amount);
    // ปิดส่วนที่ค้างแล้ว (P4) → จ่ายได้เท่าที่รับจริง (รวมค่าขนส่ง/ค่าใช้จ่ายที่กระจายแล้ว, หักคืนแล้ว) กฎ C55
    const cap = po.closed_at ? money.dec(po.received_amount) : money.dec(po.total_amount).minus(await returnedValue(po.id, t));
    if (paid.gt(cap)) {
      const remaining = cap.minus(po.paid_amount);
      throw conflict('OVER_PAYMENT', 'Payment exceeds PO total less returned goods', { remaining: (remaining.gt(0) ? remaining : money.dec(0)).toFixed(2) });
    }
    const pay_date = common.docDate(data.pay_date, user, 'pay_date');
    const exchange_rate = await common.givenOrShopRate(po.currency, data.exchange_rate, pay_date, t);
    const method = common.method(data.method || 'transfer');
    const amount_thb = money.toBase(amount, po.currency, exchange_rate);
    const number = await common.nextNumber('SP', t);
    const p = await SupplierPayment.create({
      number, supplier_id: po.supplier_id, po_id: po.id, pay_date, method, currency: po.currency, amount, exchange_rate, amount_thb,
      note: data.note || null, user_id: user.id, client_ref,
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
    const isRefund = p.type === 'refund';
    // ยกเลิกเงินจ่าย → ยอดจ่ายลด · ยกเลิกเงินรับคืน → ยอดจ่ายกลับมา (เงินออกจากบัญชีที่รับไว้ ตรวจ F9 ใน voidCash)
    const paid = isRefund ? money.dec(po.paid_amount).add(p.amount) : money.dec(po.paid_amount).minus(p.amount);
    if (paid.lt(0)) throw conflict('VOID_REFUND_FIRST', 'Void the supplier refund of this PO first');
    if (paid.gt(po.total_amount)) throw conflict('OVER_PAYMENT', 'Paid amount would exceed PO total');
    await po.update({ paid_amount: paid.toFixed(2) }, { transaction: t });
    await p.update({ status: 'void', voided_by: user.id }, { transaction: t });
    await common.voidCash('supplier_payment', p.id, t);
    await common.audit(user, 'void', isRefund ? 'supplier_refund' : 'supplier_payment', p.id, { number: p.number }, t);
    return p.id;
  });
}

/** ยอดที่จ่าย supplier เกินมูลค่าที่รับจริง (หลังคืนของ) = เงินที่ supplier ต้องคืน */
function refundDue(po) {
  const due = money.dec(po.paid_amount).minus(po.received_amount);
  return due.gt(0) ? due : money.dec(0);
}

/**
 * รับเงินคืนจาก supplier (กฎ C47): คืนของหลังจ่ายครบ → จ่ายเกินยอดรับ · เงินเข้าบัญชีที่เลือก สกุลเดียวกับ PO
 * รับคืนได้ไม่เกินยอดจ่ายเกิน · paid_amount ลดลง (เจ้าหนี้ = รับ − จ่ายสุทธิ กลับเป็น 0)
 */
function refund(poId, data, user) {
  return onceSupplier(poId, data, (client_ref) => refundInner(poId, data, user, client_ref));
}
function refundInner(poId, data, user, client_ref) {
  return tx(null, async (t) => {
    const po = await lockPO(poId, t);
    const amount = money.amount(data.amount, 'amount');
    const due = refundDue(po);
    if (due.lte(0)) throw conflict('NO_REFUND_DUE', 'Nothing paid over the received value');
    if (money.dec(amount).gt(due)) throw conflict('OVER_REFUND', 'Refund exceeds the amount paid over the received value', { max: due.toFixed(2) });
    const pay_date = common.docDate(data.pay_date, user, 'pay_date');
    const exchange_rate = await common.givenOrShopRate(po.currency, data.exchange_rate, pay_date, t);
    const method = common.method(data.method || 'transfer');
    const amount_thb = money.toBase(amount, po.currency, exchange_rate);
    const number = await common.nextNumber('SF', t);
    const p = await SupplierPayment.create({
      number, type: 'refund', supplier_id: po.supplier_id, po_id: po.id, pay_date, method, currency: po.currency, amount, exchange_rate, amount_thb,
      note: data.note || null, user_id: user.id, client_ref,
    }, { transaction: t });
    await po.update({ paid_amount: money.dec(po.paid_amount).minus(amount).toFixed(2) }, { transaction: t });
    await common.cash({
      txn_date: pay_date, direction: 'in', source: 'supplier_refund', method, currency: po.currency, amount, exchange_rate, amount_thb,
      ref_type: 'supplier_payment', ref_id: p.id, ref_no: number, user_id: user.id, account_id: data.account_id,
    }, t);
    await common.audit(user, 'create', 'supplier_refund', p.id, { number, amount, currency: po.currency }, t);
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
      // คืนจากล็อตของใบรับ PO นี้เท่านั้น (ต้นทุนตรงกับที่รับมา) — ล็อตถูกขาย/ย้ายไปแล้ว → RECEIPT_STOCK_USED
      const griIds = (await GoodsReceiptItem.findAll({ where: { po_item_id: poItem.id }, attributes: ['id'], transaction: t })).map((x) => x.id);
      const stockQty = qty * (poItem.conversion_factor || 1);
      const r = await stock.consumeFifo({
        product_id: poItem.product_id, warehouse_id: warehouse.id, qty: stockQty, type: 'supplier_return', ref, user,
        lot_where: { goods_receipt_item_id: { [Op.in]: griIds.length ? griIds : [0] } }, short_code: 'RECEIPT_STOCK_USED',
      }, t);
      const amount = valueBetween(poItem, poItem.returned_qty, poItem.returned_qty + qty);
      await poItem.update({ returned_qty: poItem.returned_qty + qty }, { transaction: t });
      // 1 แถวต่อล็อตที่ตัด: จำนวนหน่วยซื้อ/ยอดเงินแบ่งตามสัดส่วนหน่วย stock (ผลรวมเท่ายอดพอดี)
      const qtyParts = money.allocate(qty, r.parts.map((p) => p.qty));
      const amtParts = money.allocate(Math.round(amount.mul(100).toNumber()), r.parts.map((p) => p.qty));
      for (const [k, p] of r.parts.entries()) {
        await SupplierReturnItem.create({
          return_id: doc.id, po_item_id: poItem.id, product_id: poItem.product_id, goods_receipt_item_id: p.goods_receipt_item_id,
          qty: qtyParts[k], stock_qty: p.qty, unit_price: poItem.unit_price, amount: money.dec(amtParts[k]).div(100).toFixed(2), cost_thb: p.qty * p.unit_cost_thb,
        }, { transaction: t });
      }
      total = total.add(amount);
    }
    await doc.update({ amount: total.toFixed(2) }, { transaction: t });
    await po.update({ received_amount: money.dec(po.received_amount).minus(total).toFixed(2) }, { transaction: t });
    await common.audit(user, 'create', 'supplier_return', doc.id, { number, amount: total.toFixed(2) }, t);
    return doc.id;
  });
}

// ---------- queries ----------
const productAttr = ['id', 'sku', 'name', 'unit', 'variant_name'];
async function getPO(id) {
  const po = await PurchaseOrder.findByPk(id, {
    include: [
      { model: Supplier, as: 'supplier' },
      { model: User, as: 'user', attributes: ['id', 'full_name'] },
      { model: Rfq, as: 'rfq', attributes: ['id', 'number'] },
      { model: PurchaseOrderItem, as: 'items', include: [
        { model: Product, as: 'product', attributes: productAttr, include: [{ model: ProductImage, as: 'images', attributes: ['id', 'path'] }] },
        { model: PoItemLink, as: 'links', attributes: ['id', 'order_item_id', 'qty'], include: [{ model: SalesOrderItem, as: 'order_item', attributes: ['id', 'qty', 'delivered_qty'],
          include: [{ model: SalesOrder, as: 'order', attributes: ['id', 'number', 'status'], include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'] }] }] }] },
      ] },
      { model: GoodsReceipt, as: 'receipts', include: [
        { model: GoodsReceiptItem, as: 'items', include: [{ model: Product, as: 'product', attributes: productAttr }] },
        { model: GoodsReceiptIssue, as: 'issues', include: [{ model: Product, as: 'product', attributes: productAttr }] },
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
    // D44: จำนวนรายการที่ยังไม่มีราคา (แสดงป้ายในรายการ PO)
    attributes: { include: [[sequelize.literal('(SELECT COUNT(*) FROM purchase_order_items poi WHERE poi.po_id = `PurchaseOrder`.`id` AND poi.unit_price IS NULL)'), 'unpriced_count']] },
  });
  return { rows, count, page, limit };
}

/** แนบรูป/PDF กับใบรับ (P4) — ไฟล์ใหม่แทนไฟล์เดิม · คืน path ไฟล์เดิมให้ controller ลบ */
async function setReceiptFile(receiptId, url, name, user) {
  const r = await GoodsReceipt.findByPk(receiptId);
  if (!r) throw notFound('Goods receipt');
  const old = r.attachment_url;
  await r.update({ attachment_url: url, attachment_name: name ? String(name).slice(0, 191) : null });
  await common.audit(user, 'attach', 'goods_receipt', r.id, { number: r.number, file: name || null });
  return { po_id: r.po_id, old };
}

module.exports = { shippingShare, lineValue, refreshLastPrice, addItems, createPO, updatePO, cancelPO, closeRemaining, setReceiptFile, receive, addLandedCosts, pay, voidPayment, refund, returnToSupplier, getPO, listPO, LANDED_TYPES };
