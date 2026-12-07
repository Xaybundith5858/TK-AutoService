// จัดซื้อ P2 (กฎ D47): ใบขอราคา (RFQ) → ส่งให้ supplier หลายราย → บันทึกใบเสนอราคา → เทียบ → เลือกต่อรายการ → สร้าง PO
// RFQ / ใบเสนอราคา ไม่กระทบเงินหรือสต็อก · PO ที่สร้างใช้ purchaseService.createPO เดิมทั้งหมด (ตรวจราคา/ส่วนลด/VAT ที่เดียว)
// ระบบไม่เลือก supplier ถูกสุดให้อัตโนมัติ: แสดงป้าย "ຖືກສຸດ" แต่คนเลือกเอง · ใบเสนอหมดอายุ = เตือน ยืนยันแล้วสร้าง PO ได้
const {
  Op, tx, sequelize, Product, Supplier, User, SupplierProductCode, SupplierVariantSetting,
  PurchaseOrder, PurchaseOrderItem, Rfq, RfqItem, RfqSupplier, SupplierQuote, SupplierQuoteItem,
} = require('../models');
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const purchase = require('./purchaseService');

const r2 = (d) => d.toDecimalPlaces(2, 4 /* ROUND_HALF_UP */);
const MAX_ITEMS = 200;
const MAX_SUPPLIERS = 20;
const text = (v, len) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, len));

async function lockRfq(id, t) {
  const rfq = await Rfq.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!rfq) throw notFound('RFQ not found');
  return rfq;
}
const mustBeOpen = (rfq) => { if (rfq.status !== 'open') throw conflict('RFQ_LOCKED', `${rfq.number} is ${rfq.status}`); };

async function parseSuppliers(list, t) {
  if (!Array.isArray(list) || !list.length) throw bad('NO_SUPPLIERS', 'Pick at least one supplier', { field: 'supplier_ids' });
  if (list.length > MAX_SUPPLIERS) throw bad('INVALID_NUMBER', `At most ${MAX_SUPPLIERS} suppliers`, { field: 'supplier_ids' });
  const ids = [...new Set(list.map((v, i) => money.int(v, `supplier_ids[${i}]`, 1)))];
  const found = await Supplier.findAll({ where: { id: ids }, attributes: ['id'], transaction: t });
  if (found.length !== ids.length) throw bad('INVALID_SUPPLIER', 'Supplier not found', { field: 'supplier_ids' });
  return ids;
}

async function parseItems(list, t) {
  if (!Array.isArray(list) || !list.length) throw bad('NO_ITEMS', 'At least one item is required');
  if (list.length > MAX_ITEMS) throw bad('INVALID_NUMBER', `At most ${MAX_ITEMS} items`, { field: 'items' });
  const seen = new Set();
  const out = [];
  for (const [i, it] of list.entries()) {
    const f = (k) => `items[${i}].${k}`;
    const product_id = money.int(it.product_id, f('product_id'), 1);
    if (seen.has(product_id)) throw bad('DUPLICATE_ITEM', `Product ${product_id} appears twice`);
    seen.add(product_id);
    if (!await Product.findByPk(product_id, { attributes: ['id'], transaction: t })) throw bad('INVALID_PRODUCT', `Product ${product_id} not found`);
    out.push({ product_id, qty: money.int(it.qty, f('qty'), 1, 100000), note: text(it.note, 255) });
  }
  return out;
}

function create(data, user) {
  return tx(null, async (t) => {
    const supplierIds = await parseSuppliers(data.supplier_ids, t);
    const items = await parseItems(data.items, t);
    const rfq_date = common.docDate(data.rfq_date, user, 'rfq_date');
    const needed_by = data.needed_by ? money.dateOnly(data.needed_by, 'needed_by') : null;
    const number = await common.nextNumber('RFQ', t);
    const rfq = await Rfq.create({ number, rfq_date, needed_by, note: text(data.note, 2000), user_id: user.id }, { transaction: t });
    await RfqItem.bulkCreate(items.map((x) => ({ ...x, rfq_id: rfq.id })), { transaction: t });
    await RfqSupplier.bulkCreate(supplierIds.map((supplier_id) => ({ rfq_id: rfq.id, supplier_id })), { transaction: t });
    await common.audit(user, 'create', 'rfq', rfq.id, { number, items: items.length, suppliers: supplierIds.length }, t);
    return rfq.id;
  });
}

/**
 * แก้ RFQ ที่ยังเปิดอยู่: รายการเดิม (ตามสินค้า) คงไว้พร้อมราคาที่ supplier เสนอแล้ว · รายการที่ลบ = ลบราคาเสนอของรายการนั้นด้วย
 * ลบรายการที่สั่งซื้อไปแล้วไม่ได้ · ลบ supplier ที่ส่งใบเสนอราคามาแล้วไม่ได้ (ยกเลิกใบเสนอก่อน)
 */
function update(id, data, user) {
  return tx(null, async (t) => {
    const rfq = await lockRfq(id, t);
    mustBeOpen(rfq);
    const supplierIds = await parseSuppliers(data.supplier_ids, t);
    const items = await parseItems(data.items, t);
    const old = await RfqItem.findAll({ where: { rfq_id: rfq.id }, transaction: t });
    const keep = new Map(items.map((x) => [x.product_id, x]));
    for (const o of old) {
      const n = keep.get(o.product_id);
      if (n) {
        if (o.po_item_id && n.qty !== o.qty) throw conflict('RFQ_ITEM_ORDERED', 'An ordered item cannot be changed', { rfq_item_id: o.id });
        await o.update({ qty: n.qty, note: n.note }, { transaction: t });
        keep.delete(o.product_id);
      } else {
        if (o.po_item_id) throw conflict('RFQ_ITEM_ORDERED', 'An ordered item cannot be removed', { rfq_item_id: o.id });
        await SupplierQuoteItem.destroy({ where: { rfq_item_id: o.id }, transaction: t });
        await o.destroy({ transaction: t });
      }
    }
    if (keep.size) await RfqItem.bulkCreate([...keep.values()].map((x) => ({ ...x, rfq_id: rfq.id })), { transaction: t });

    const quoted = new Set((await SupplierQuote.findAll({ where: { rfq_id: rfq.id, status: 'active' }, attributes: ['supplier_id'], transaction: t })).map((q) => q.supplier_id));
    const gone = (await RfqSupplier.findAll({ where: { rfq_id: rfq.id }, transaction: t })).filter((s) => !supplierIds.includes(s.supplier_id));
    for (const s of gone) {
      if (quoted.has(s.supplier_id)) throw conflict('SUPPLIER_HAS_QUOTE', 'Void the quote of this supplier first', { supplier_id: s.supplier_id });
      await s.destroy({ transaction: t });
    }
    await RfqSupplier.bulkCreate(supplierIds.map((supplier_id) => ({ rfq_id: rfq.id, supplier_id })), { transaction: t, ignoreDuplicates: true });
    await rfq.update({
      needed_by: data.needed_by ? money.dateOnly(data.needed_by, 'needed_by') : null, note: text(data.note, 2000),
    }, { transaction: t });
    await common.audit(user, 'update', 'rfq', rfq.id, { items: items.length, suppliers: supplierIds.length }, t);
    return rfq.id;
  });
}

/** ยอดบรรทัดของราคาเสนอ (สกุลใบเสนอ) แบบเดียวกับ PO: (qty × ราคา − ส่วนลด) + VAT */
function quoteLine(it) {
  if (it.unit_price == null) return null;
  const net = money.dec(it.unit_price).mul(it.qty).minus(it.discount_amount || 0);
  return r2(net.add(r2(net.mul(it.tax_rate || 0).div(100))));
}

function parseQuoteItems(list, rfqItems) {
  if (!Array.isArray(list) || !list.length) throw bad('NO_ITEMS', 'At least one item is required');
  const byId = new Map(rfqItems.map((x) => [x.id, x]));
  const seen = new Set();
  const out = [];
  for (const [i, it] of list.entries()) {
    const f = (k) => `items[${i}].${k}`;
    const rfq_item_id = money.int(it.rfq_item_id, f('rfq_item_id'), 1);
    const ri = byId.get(rfq_item_id);
    if (!ri) throw bad('INVALID_ITEM', `${f('rfq_item_id')} is not in this RFQ`, { field: f('rfq_item_id') });
    if (seen.has(rfq_item_id)) throw bad('DUPLICATE_ITEM', `Item ${rfq_item_id} appears twice`);
    seen.add(rfq_item_id);
    const qty = it.qty == null || it.qty === '' ? ri.qty : money.int(it.qty, f('qty'), 1, 100000);
    // ราคาว่าง = supplier ไม่เสนอรายการนี้ · 0 = ตั้งใจ (ของแถม)
    const unpriced = it.unit_price == null || it.unit_price === '';
    const unit_price = unpriced ? null : money.amount(it.unit_price, f('unit_price'), { allowZero: true });
    const discount_amount = it.discount_amount == null || it.discount_amount === '' ? '0.00' : money.amount(it.discount_amount, f('discount_amount'), { allowZero: true });
    const gross = unpriced ? money.dec(0) : money.dec(unit_price).mul(qty);
    if (unpriced && money.dec(discount_amount).gt(0)) throw bad('INVALID_NUMBER', `${f('discount_amount')} needs a unit price`, { field: f('discount_amount') });
    if (money.dec(discount_amount).gt(gross)) throw bad('INVALID_NUMBER', `${f('discount_amount')} is more than the line amount`, { field: f('discount_amount') });
    let tax_rate = '0';
    if (it.tax_rate != null && it.tax_rate !== '') {
      const d = money.dec(money.amount(it.tax_rate, f('tax_rate'), { allowZero: true }));
      if (d.gt(100)) throw bad('INVALID_NUMBER', `${f('tax_rate')} must be 0-100`, { field: f('tax_rate') });
      tax_rate = d.toFixed(2);
    }
    const lead_days = it.lead_days == null || it.lead_days === '' ? null : money.int(it.lead_days, f('lead_days'), 0, 3650);
    out.push({ rfq_item_id, product_id: ri.product_id, qty, unit_price, discount_amount, tax_rate, lead_days, note: text(it.note, 255) });
  }
  if (!out.some((x) => x.unit_price != null)) throw bad('NO_PRICES', 'Enter at least one price');
  return out;
}

/** รายการของใบเสนอนี้ที่ถูกเลือกและสั่งซื้อแล้ว (ห้ามแก้/ยกเลิกใบเสนอ) */
async function orderedFrom(quoteId, t) {
  const ids = (await SupplierQuoteItem.findAll({ where: { quote_id: quoteId }, attributes: ['id'], transaction: t })).map((x) => x.id);
  if (!ids.length) return 0;
  return RfqItem.count({ where: { selected_quote_item_id: ids, po_item_id: { [Op.ne]: null } }, transaction: t });
}

/**
 * บันทึกใบเสนอราคาของ supplier หนึ่งราย (1 ใบที่ใช้งานต่อ supplier ต่อ RFQ — บันทึกซ้ำ = แก้ใบเดิม)
 * supplier ที่ไม่ได้อยู่ในรายชื่อ RFQ ก็บันทึกได้ (ถูกเพิ่มเข้ารายชื่อให้) · ไฟล์แนบ: รูป/PDF ไม่บังคับ
 * คืน { id, oldFile } — controller ลบไฟล์เก่าหลัง commit
 */
function saveQuote(rfqId, data, fileUrl, fileName, user) {
  return tx(null, async (t) => {
    const rfq = await lockRfq(rfqId, t);
    mustBeOpen(rfq);
    const supplier_id = money.int(data.supplier_id, 'supplier_id', 1);
    const supplier = await Supplier.findByPk(supplier_id, { transaction: t });
    if (!supplier) throw bad('INVALID_SUPPLIER', 'Supplier not found', { field: 'supplier_id' });
    const rfqItems = await RfqItem.findAll({ where: { rfq_id: rfq.id }, transaction: t });
    const items = parseQuoteItems(data.items, rfqItems);
    const currency = common.oneOf(data.currency || supplier.currency, common.CURRENCIES, 'currency');
    const quote_date = money.dateOnly(data.quote_date, 'quote_date');
    if (quote_date > money.today()) throw bad('FUTURE_DATE', 'quote_date cannot be in the future', { field: 'quote_date' });
    const valid_until = data.valid_until ? money.dateOnly(data.valid_until, 'valid_until') : null;
    if (valid_until && valid_until < quote_date) throw bad('INVALID_DATE', 'valid_until is before quote_date', { field: 'valid_until' });
    const head = {
      quote_ref: text(data.quote_ref, 60), quote_date, valid_until, currency,
      shipping_amount: data.shipping_amount == null || data.shipping_amount === '' ? '0.00' : money.amount(data.shipping_amount, 'shipping_amount', { allowZero: true }),
      lead_days: data.lead_days == null || data.lead_days === '' ? null : money.int(data.lead_days, 'lead_days', 0, 3650),
      note: text(data.note, 255),
    };

    let quote = await SupplierQuote.findOne({ where: { rfq_id: rfq.id, supplier_id, status: 'active' }, transaction: t, lock: t.LOCK.UPDATE });
    let oldFile = null;
    if (quote) {
      if (await orderedFrom(quote.id, t)) throw conflict('QUOTE_ORDERED', 'Items of this quote are already on a purchase order');
      if (fileUrl) { oldFile = quote.attachment_url; Object.assign(head, { attachment_url: fileUrl, attachment_name: text(fileName, 191) }); }
      await quote.update(head, { transaction: t });
      const old = await SupplierQuoteItem.findAll({ where: { quote_id: quote.id }, transaction: t });
      const next = new Map(items.map((x) => [x.rfq_item_id, x]));
      for (const o of old) {
        const n = next.get(o.rfq_item_id);
        if (n) { await o.update(n, { transaction: t }); next.delete(o.rfq_item_id); continue; }
        await RfqItem.update({ selected_quote_item_id: null }, { where: { selected_quote_item_id: o.id }, transaction: t });
        await o.destroy({ transaction: t });
      }
      if (next.size) await SupplierQuoteItem.bulkCreate([...next.values()].map((x) => ({ ...x, quote_id: quote.id })), { transaction: t });
      // ราคาที่ถูกลบออก (เว้นว่าง) ไม่ควรค้างเป็นตัวที่เลือก
      const unpricedIds = (await SupplierQuoteItem.findAll({ where: { quote_id: quote.id, unit_price: null }, attributes: ['id'], transaction: t })).map((x) => x.id);
      if (unpricedIds.length) await RfqItem.update({ selected_quote_item_id: null }, { where: { selected_quote_item_id: unpricedIds }, transaction: t });
    } else {
      quote = await SupplierQuote.create({ ...head, rfq_id: rfq.id, supplier_id, attachment_url: fileUrl || null, attachment_name: fileUrl ? text(fileName, 191) : null, user_id: user.id }, { transaction: t });
      await SupplierQuoteItem.bulkCreate(items.map((x) => ({ ...x, quote_id: quote.id })), { transaction: t });
    }
    await RfqSupplier.findOrCreate({ where: { rfq_id: rfq.id, supplier_id }, transaction: t });
    await common.audit(user, 'save', 'supplier_quote', quote.id, { rfq: rfq.number, supplier_id, priced: items.filter((x) => x.unit_price != null).length }, t);
    return { id: rfq.id, oldFile };
  });
}

function voidQuote(rfqId, quoteId, user) {
  return tx(null, async (t) => {
    const rfq = await lockRfq(rfqId, t);
    mustBeOpen(rfq);
    const quote = await SupplierQuote.findOne({ where: { id: quoteId, rfq_id: rfq.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!quote) throw notFound('Quote not found');
    if (quote.status === 'void') throw conflict('ALREADY_VOID', 'Quote is already void');
    if (await orderedFrom(quote.id, t)) throw conflict('QUOTE_ORDERED', 'Items of this quote are already on a purchase order');
    const ids = (await SupplierQuoteItem.findAll({ where: { quote_id: quote.id }, attributes: ['id'], transaction: t })).map((x) => x.id);
    if (ids.length) await RfqItem.update({ selected_quote_item_id: null }, { where: { selected_quote_item_id: ids }, transaction: t });
    await quote.update({ status: 'void', voided_by: user.id }, { transaction: t });
    await common.audit(user, 'void', 'supplier_quote', quote.id, { rfq: rfq.number }, t);
    return rfq.id;
  });
}

/** เลือก supplier ต่อรายการ (quote_item_id null = ยกเลิกการเลือก) · รายการที่สั่งแล้วเปลี่ยนไม่ได้ */
function select(rfqId, data, user) {
  return tx(null, async (t) => {
    const rfq = await lockRfq(rfqId, t);
    mustBeOpen(rfq);
    if (!Array.isArray(data.items) || !data.items.length) throw bad('NO_ITEMS', 'At least one item is required');
    for (const [i, it] of data.items.entries()) {
      const ri = await RfqItem.findOne({ where: { id: money.int(it.rfq_item_id, `items[${i}].rfq_item_id`, 1), rfq_id: rfq.id }, transaction: t });
      if (!ri) throw bad('INVALID_ITEM', `items[${i}].rfq_item_id is not in this RFQ`);
      if (ri.po_item_id) throw conflict('RFQ_ITEM_ORDERED', 'This item is already on a purchase order', { rfq_item_id: ri.id });
      let qid = null;
      if (it.quote_item_id != null && it.quote_item_id !== '') {
        qid = money.int(it.quote_item_id, `items[${i}].quote_item_id`, 1);
        const qi = await SupplierQuoteItem.findOne({
          where: { id: qid, rfq_item_id: ri.id }, transaction: t,
          include: [{ model: SupplierQuote, as: 'quote', where: { rfq_id: rfq.id, status: 'active' }, attributes: ['id'] }],
        });
        if (!qi) throw bad('INVALID_QUOTE', `items[${i}].quote_item_id is not a quote for this item`);
        if (qi.unit_price == null) throw bad('QUOTE_UNPRICED', 'This supplier did not quote a price for the item');
      }
      await ri.update({ selected_quote_item_id: qid }, { transaction: t });
    }
    await common.audit(user, 'select', 'rfq', rfq.id, { items: data.items.length }, t);
    return rfq.id;
  });
}

/**
 * สร้าง PO จากรายการที่เลือกและยังไม่ได้สั่ง: 1 PO ต่อใบเสนอราคา (supplier)
 * ราคา/ส่วนลด/VAT/สกุล ตามใบเสนอ · เรต = เรตร้านวันสั่ง (createPO เดิม) · ค่าขนส่งของใบเสนอใส่ใน PO แรกที่สร้างจากใบเสนอนั้นเท่านั้น
 * ใบเสนอหมดอายุ (valid_until < วันนี้) → 409 QUOTE_EXPIRED จนกว่าส่ง confirm_expired (กฎ D47 เตือน ไม่บล็อก)
 */
function createPOs(rfqId, data, user) {
  return tx(null, async (t) => {
    const rfq = await lockRfq(rfqId, t);
    mustBeOpen(rfq);
    const only = Array.isArray(data.supplier_ids) && data.supplier_ids.length ? data.supplier_ids.map((v, i) => money.int(v, `supplier_ids[${i}]`, 1)) : null;
    const items = await RfqItem.findAll({ where: { rfq_id: rfq.id, po_item_id: null, selected_quote_item_id: { [Op.ne]: null } }, transaction: t });
    const qItems = await SupplierQuoteItem.findAll({
      where: { id: items.map((x) => x.selected_quote_item_id) }, transaction: t,
      include: [{ model: SupplierQuote, as: 'quote', where: { status: 'active' } }],
    });
    const byQuote = new Map();
    for (const qi of qItems) {
      if (only && !only.includes(qi.quote.supplier_id)) continue;
      if (!byQuote.has(qi.quote_id)) byQuote.set(qi.quote_id, { quote: qi.quote, lines: [] });
      byQuote.get(qi.quote_id).lines.push({ qi, ri: items.find((x) => x.selected_quote_item_id === qi.id) });
    }
    if (!byQuote.size) throw bad('NOTHING_SELECTED', 'Select a supplier for at least one item first');
    const today = money.today();
    const expired = [...byQuote.values()].filter((g) => g.quote.valid_until && g.quote.valid_until < today);
    if (expired.length && !data.confirm_expired) {
      throw conflict('QUOTE_EXPIRED', 'Some selected quotes have expired', { quotes: expired.map((g) => ({ id: g.quote.id, supplier_id: g.quote.supplier_id, valid_until: g.quote.valid_until })) });
    }
    const poIds = [];
    let linked = 0;
    for (const { quote, lines } of byQuote.values()) {
      const allQuoteItemIds = (await SupplierQuoteItem.findAll({ where: { quote_id: quote.id }, attributes: ['id'], transaction: t })).map((x) => x.id);
      const shippingUsed = await PurchaseOrderItem.count({
        where: { quote_item_id: allQuoteItemIds }, transaction: t,
        include: [{ model: PurchaseOrder, as: 'po', where: { status: { [Op.ne]: 'cancelled' } }, attributes: [] }],
      });
      const lead = Math.max(0, ...lines.map((l) => l.qi.lead_days ?? quote.lead_days ?? 0));
      const poId = await purchase.createPO({
        supplier_id: quote.supplier_id, currency: quote.currency, order_date: data.order_date,
        expected_date: lead ? new Date(Date.parse(`${today}T00:00:00Z`) + lead * 86400000).toISOString().slice(0, 10) : null,
        shipping_amount: shippingUsed ? 0 : quote.shipping_amount,
        note: [rfq.number, quote.quote_ref].filter(Boolean).join(' · '),
        items: lines.map(({ qi }) => ({ product_id: qi.product_id, qty: qi.qty, unit_price: qi.unit_price, discount_amount: qi.discount_amount, tax_rate: qi.tax_rate })),
      }, user, t);
      await PurchaseOrder.update({ rfq_id: rfq.id }, { where: { id: poId }, transaction: t });
      const poItems = await PurchaseOrderItem.findAll({ where: { po_id: poId }, transaction: t });
      for (const { qi, ri } of lines) {
        const pi = poItems.find((x) => x.product_id === qi.product_id);
        await pi.update({ quote_item_id: qi.id }, { transaction: t });
        await ri.update({ po_item_id: pi.id }, { transaction: t });
      }
      // C57: ผูกบิลสั่งจองที่ยังไม่มี PO ให้เอง เหมือน PO จากหน้าแนะนำ (กันสั่งซ้ำ, หน้าบิลเห็นว่าของกำลังมา)
      linked += await require('./purchaseSuggestService').autoLink(poId, user, t);
      poIds.push(poId);
    }
    if (!await RfqItem.count({ where: { rfq_id: rfq.id, po_item_id: null }, transaction: t })) await rfq.update({ status: 'closed' }, { transaction: t });
    await common.audit(user, 'create_po', 'rfq', rfq.id, { purchase_orders: poIds, linked_preorder_qty: linked, confirm_expired: !!(expired.length && data.confirm_expired) }, t);
    return poIds;
  });
}

function setStatus(rfqId, status, user) {
  return tx(null, async (t) => {
    const rfq = await lockRfq(rfqId, t);
    mustBeOpen(rfq);
    await rfq.update({ status, ...(status === 'cancelled' ? { cancelled_by: user.id } : {}) }, { transaction: t });
    await common.audit(user, status === 'cancelled' ? 'cancel' : 'close', 'rfq', rfq.id, { number: rfq.number }, t);
    return rfq.id;
  });
}

/** เรตร้านปัจจุบันต่อสกุล (ใช้เทียบราคาเป็นบาทเท่านั้น) — ไม่มีเรต = เทียบไม่ได้ (null) */
async function compareRates(currencies) {
  const out = { THB: '1' };
  for (const c of currencies) {
    if (out[c]) continue;
    try { out[c] = await common.shopRate(c, money.today()); } catch { out[c] = null; }
  }
  return out;
}

async function get(id) {
  const rfq = await Rfq.findByPk(id, {
    include: [
      { model: User, as: 'user', attributes: ['id', 'full_name', 'phone'] },
      { model: RfqItem, as: 'items', include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit', 'min_stock', 'mpn'] }] },
      // ผู้ติดต่อ/อีเมล/ที่อยู่ ใช้ในเอกสารใบขอราคาที่ส่งให้ supplier
      { model: RfqSupplier, as: 'suppliers', include: [{ model: Supplier, as: 'supplier', attributes: ['id', 'code', 'name', 'currency', 'phone', 'contact_name', 'email', 'address'] }] },
      { model: SupplierQuote, as: 'quotes', include: [{ model: SupplierQuoteItem, as: 'items' }, { model: Supplier, as: 'supplier', attributes: ['id', 'code', 'name'] }] },
    ],
    order: [[{ model: RfqItem, as: 'items' }, 'id', 'ASC'], [{ model: SupplierQuote, as: 'quotes' }, 'id', 'ASC']],
  });
  if (!rfq) throw notFound('RFQ not found');
  const out = rfq.toJSON();
  const today = money.today();
  const active = out.quotes.filter((q) => q.status === 'active');
  const rates = await compareRates(active.map((q) => q.currency));
  for (const q of out.quotes) {
    q.expired = !!(q.valid_until && q.valid_until < today);
    let sum = money.dec(0);
    for (const it of q.items) { const l = quoteLine(it); it.line_total = l == null ? null : l.toFixed(2); if (l) sum = sum.add(l); }
    q.items_total = sum.toFixed(2);
    q.quote_total = sum.add(q.shipping_amount || 0).toFixed(2);
  }
  // ราคาซื้อล่าสุดจาก supplier ต่อสินค้า (D31) ไว้เทียบ
  const codes = await SupplierProductCode.findAll({
    where: { supplier_id: out.suppliers.map((s) => s.supplier_id), variant_id: out.items.map((i) => i.product_id) },
    attributes: ['supplier_id', 'variant_id', 'last_purchase_price', 'currency_code', 'last_purchase_date', 'supplier_sku', 'supplier_part_no'],
  });
  // เอกสารใบขอราคาต่อ supplier: รหัสสินค้าของ supplier + หน่วยซื้อ (จำนวนใน RFQ นับเป็นหน่วยซื้อของ supplier เหมือน PO) — ไม่มีเงิน
  const settings = await SupplierVariantSetting.findAll({
    where: { supplier_id: out.suppliers.map((s) => s.supplier_id), variant_id: out.items.map((i) => i.product_id) },
    attributes: ['supplier_id', 'variant_id', 'purchase_unit'],
  });
  for (const ri of out.items) {
    ri.supplier_refs = {};
    for (const rs of out.suppliers) {
      const c = codes.find((x) => x.supplier_id === rs.supplier_id && x.variant_id === ri.product_id);
      const st = settings.find((x) => x.supplier_id === rs.supplier_id && x.variant_id === ri.product_id);
      ri.supplier_refs[rs.supplier_id] = { code: c?.supplier_sku || c?.supplier_part_no || null, unit: st?.purchase_unit || null };
    }
  }
  for (const ri of out.items) {
    ri.offers = [];
    for (const q of active) {
      const it = q.items.find((x) => x.rfq_item_id === ri.id);
      if (!it) continue;
      const line = it.line_total == null ? null : money.dec(it.line_total);
      const unitNet = line == null ? null : r2(line.div(it.qty));
      const rate = rates[q.currency];
      const last = codes.find((c) => c.supplier_id === q.supplier_id && c.variant_id === ri.product_id);
      ri.offers.push({
        quote_id: q.id, quote_item_id: it.id, supplier_id: q.supplier_id, supplier_name: q.supplier?.name, currency: q.currency,
        qty: it.qty, unit_price: it.unit_price, discount_amount: it.discount_amount, tax_rate: it.tax_rate, line_total: it.line_total,
        unit_net: unitNet == null ? null : unitNet.toFixed(2),
        unit_net_thb: unitNet == null || rate == null ? null : money.toBase(unitNet, q.currency, rate),
        lead_days: it.lead_days ?? q.lead_days, expired: q.expired, note: it.note,
        last_price: last?.last_purchase_price ?? null, last_currency: last?.currency_code ?? null, last_date: last?.last_purchase_date ?? null,
      });
    }
    const priced = ri.offers.filter((o) => o.unit_net_thb != null);
    const min = priced.length ? Math.min(...priced.map((o) => o.unit_net_thb)) : null;
    for (const o of ri.offers) o.lowest = priced.length > 1 && o.unit_net_thb === min;
  }
  out.compare_rates = rates;
  out.purchase_orders = await PurchaseOrder.findAll({
    where: { rfq_id: rfq.id }, attributes: ['id', 'number', 'status', 'supplier_id', 'currency', 'total_amount', 'order_date'],
    include: [{ model: Supplier, as: 'supplier', attributes: ['id', 'name'] }], order: [['id', 'ASC']],
  });
  return out;
}

async function list(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.q) where.number = { [Op.like]: `%${String(query.q).slice(0, 50)}%` };
  const sub = (sql) => sequelize.literal(`(${sql})`);
  const { rows, count } = await Rfq.findAndCountAll({
    where, limit, offset, order: [['id', 'DESC']],
    attributes: { include: [
      [sub('SELECT COUNT(*) FROM rfq_items x WHERE x.rfq_id = `Rfq`.`id`'), 'item_count'],
      [sub('SELECT COUNT(*) FROM rfq_suppliers x WHERE x.rfq_id = `Rfq`.`id`'), 'supplier_count'],
      [sub("SELECT COUNT(*) FROM supplier_quotes x WHERE x.rfq_id = `Rfq`.`id` AND x.status = 'active'"), 'quote_count'],
      [sub('SELECT COUNT(*) FROM rfq_items x WHERE x.rfq_id = `Rfq`.`id` AND x.po_item_id IS NOT NULL'), 'ordered_count'],
    ] },
    include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }],
    distinct: true,
  });
  return { rows, count, page, limit };
}

module.exports = { create, update, saveQuote, voidQuote, select, createPOs, setStatus, get, list, quoteLine };
