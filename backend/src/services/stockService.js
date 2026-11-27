// คลังสินค้า: ทุกการเปลี่ยนยอดต้องผ่าน addLot / consumeFifo เท่านั้น
const {
  sequelize, Op, tx, Product, Warehouse, StockLot, StockMovement, User,
  StockAdjustment, StockAdjustmentItem, StockTransfer, StockTransferItem,
} = require('../models');
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');

const MAX_QTY = 1000000; // เพดานจำนวนต่อบรรทัด (คอลัมน์ INT) — เกินนี้ตอบ 400 แทน 500 (audit LOW-3)

/** รับเข้า: สร้างล็อตใหม่ + movement */
async function addLot({ product_id, warehouse_id, qty, unit_cost_thb, received_at, source_type, goods_receipt_item_id, lot_code, type, ref, user, note }, t) {
  const lot = await StockLot.create({
    product_id, warehouse_id, qty_in: qty, qty_remaining: qty, unit_cost_thb,
    received_at: received_at || new Date(), source_type, goods_receipt_item_id: goods_receipt_item_id || null, lot_code: lot_code || null,
  }, { transaction: t });
  await StockMovement.create({
    product_id, warehouse_id, lot_id: lot.id, type, qty, unit_cost_thb,
    ref_type: ref?.type, ref_id: ref?.id, ref_no: ref?.no, user_id: user?.id, note,
  }, { transaction: t });
  return lot;
}

/**
 * ตัดออกแบบ FIFO (ล็อตเก่าก่อน) คืนต้นทุนรวมและรายการล็อตที่ตัด — stock ไม่พอ = error
 * lot_where (ไม่บังคับ): จำกัดเฉพาะบางล็อต เช่น คืน supplier ตัดจากล็อตของใบรับ PO นั้นเท่านั้น
 */
async function consumeFifo({ product_id, warehouse_id, qty, type, ref, user, note, lot_where, short_code }, t) {
  const lots = await StockLot.findAll({
    where: { product_id, warehouse_id, qty_remaining: { [Op.gt]: 0 }, ...(lot_where || {}) },
    order: [['received_at', 'ASC'], ['id', 'ASC']],
    transaction: t, lock: t.LOCK.UPDATE,
  });
  const available = lots.reduce((a, l) => a + l.qty_remaining, 0);
  if (available < qty) {
    const p = await Product.findByPk(product_id, { transaction: t });
    throw conflict(short_code || 'INSUFFICIENT_STOCK', `Not enough stock for ${p?.sku || product_id}: need ${qty}, have ${available}`,
      { product_id, sku: p?.sku, name: p?.name, need: qty, available });
  }
  let rest = qty;
  let cost_thb = 0;
  const parts = [];
  for (const lot of lots) {
    if (rest === 0) break;
    const take = Math.min(rest, lot.qty_remaining);
    lot.qty_remaining -= take;
    await lot.save({ transaction: t });
    await StockMovement.create({
      product_id, warehouse_id, lot_id: lot.id, type, qty: -take, unit_cost_thb: lot.unit_cost_thb,
      ref_type: ref?.type, ref_id: ref?.id, ref_no: ref?.no, user_id: user?.id, note,
    }, { transaction: t });
    cost_thb += take * lot.unit_cost_thb;
    parts.push({ lot_id: lot.id, goods_receipt_item_id: lot.goods_receipt_item_id, qty: take, unit_cost_thb: lot.unit_cost_thb, received_at: lot.received_at, lot_code: lot.lot_code });
    rest -= take;
  }
  return { cost_thb, parts };
}

async function onHand(product_id, warehouse_id, t) {
  const where = { product_id };
  if (warehouse_id) where.warehouse_id = warehouse_id;
  return Number(await StockLot.sum('qty_remaining', { where, transaction: t })) || 0;
}

/** ต้นทุนอ้างอิงเมื่อปรับยอดเข้าโดยไม่มีล็อต: ล็อตล่าสุด → cost_price */
async function referenceCost(product_id, t) {
  const last = await StockLot.findOne({ where: { product_id }, order: [['received_at', 'DESC'], ['id', 'DESC']], transaction: t });
  if (last) return last.unit_cost_thb;
  const p = await Product.findByPk(product_id, { transaction: t });
  return p ? p.cost_price : 0;
}

async function mustWarehouse(id, t) {
  const w = await Warehouse.findByPk(id, { transaction: t });
  if (!w || !w.is_active) throw bad('INVALID_WAREHOUSE', 'Warehouse not found');
  return w;
}

async function defaultWarehouseId(t) {
  const w = await Warehouse.findOne({ where: { is_active: true }, order: [['id', 'ASC']], transaction: t });
  if (!w) throw conflict('NO_WAREHOUSE', 'No active warehouse');
  return w.id;
}

// ---------- queries ----------
/** ยอดคงเหลือต่อสินค้า (+มูลค่าตามต้นทุนล็อต) */
async function balances({ warehouse_id, q, category_id, low_only, in_stock_only } = {}) {
  const rep = { wid: warehouse_id ? Number(warehouse_id) : null, q: q ? `%${q}%` : null, cid: category_id ? Number(category_id) : null };
  const rows = await sequelize.query(`
    SELECT p.id AS product_id, p.sku, p.barcode, p.name, p.unit, p.min_stock, p.is_stocked,
           c.name AS category_name, b.name AS brand_name,
           CAST(COALESCE(SUM(l.qty_remaining), 0) AS SIGNED) AS qty,
           CAST(COALESCE(ROUND(SUM(l.qty_remaining * l.unit_cost_thb)*100), 0) AS SIGNED) AS value_thb,
           GROUP_CONCAT(DISTINCT l.lot_code ORDER BY l.lot_code SEPARATOR ', ') AS lot_codes
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN stock_lots l ON l.product_id = p.id AND l.qty_remaining > 0 AND (:wid IS NULL OR l.warehouse_id = :wid)
    WHERE p.is_active = 1
      AND (:q IS NULL OR p.name LIKE :q OR p.sku LIKE :q OR p.barcode LIKE :q)
      AND (:cid IS NULL OR p.category_id = :cid)
    GROUP BY p.id
    ORDER BY p.name`, { replacements: rep, type: sequelize.QueryTypes.SELECT });
  return rows
    // สถานะ (เจ้าของกำหนด 2026-11-16): คงเหลือ 0 = หมด (out) · มากกว่า 0 แต่ ≤ จุดแจ้งเตือน = ใกล้หมด (low) · is_low รวมทั้งสองแบบ
    .map((r) => {
      const qty = Number(r.qty);
      const stock_status = !r.is_stocked ? 'ok' : qty <= 0 ? 'out' : qty <= r.min_stock ? 'low' : 'ok';
      return { ...r, qty, value_thb: Number(r.value_thb), stock_status, is_low: stock_status !== 'ok' };
    })
    .filter((r) => (!low_only || r.is_low) && (!in_stock_only || r.qty > 0));
}

async function movements(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.product_id) where.product_id = query.product_id;
  if (query.warehouse_id) where.warehouse_id = query.warehouse_id;
  if (query.type) where.type = query.type;
  if (query.from || query.to) {
    where.created_at = {};
    if (query.from) where.created_at[Op.gte] = `${money.dateOnly(query.from)} 00:00:00`;
    if (query.to) where.created_at[Op.lte] = `${money.dateOnly(query.to)} 23:59:59`;
  }
  const { rows, count } = await StockMovement.findAndCountAll({
    where, limit, offset, order: [['id', 'DESC']],
    include: [
      { model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit'] },
      { model: Warehouse, as: 'warehouse', attributes: ['id', 'name'] },
      { model: User, as: 'user', attributes: ['id', 'full_name'] },
    ],
  });
  return { rows, count, page, limit };
}

async function lots(query) {
  const where = { qty_remaining: { [Op.gt]: 0 } };
  if (query.product_id) where.product_id = query.product_id;
  if (query.warehouse_id) where.warehouse_id = query.warehouse_id;
  return StockLot.findAll({
    where, order: [['received_at', 'ASC'], ['id', 'ASC']], limit: 500,
    include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'name'] }, { model: Warehouse, as: 'warehouse', attributes: ['id', 'name'] }],
  });
}

// ---------- documents ----------
function parseItems(items, withQty = 'qty') {
  if (!Array.isArray(items) || items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
  const seen = new Set();
  return items.map((it, i) => {
    const product_id = money.int(it.product_id, `items[${i}].product_id`, 1);
    if (seen.has(product_id)) throw bad('DUPLICATE_ITEM', `Product ${product_id} appears twice`);
    seen.add(product_id);
    return { ...it, product_id, [withQty]: it[withQty] };
  });
}

/**
 * ปรับยอด: type=damage (ตัดออกเป็นของชำรุด), adjust (qty_change +/−), count (ตรวจนับ: counted_qty)
 */
function createAdjustment(data, user, t0) {
  return tx(t0, async (t) => {
    const type = common.oneOf(data.type, ['damage', 'adjust', 'count'], 'type');
    const warehouse = await mustWarehouse(data.warehouse_id, t);
    const items = parseItems(data.items, type === 'count' ? 'counted_qty' : 'qty');
    const number = await common.nextNumber(type === 'count' ? 'CNT' : type === 'damage' ? 'DMG' : 'ADJ', t);
    const doc = await StockAdjustment.create({
      number, type, warehouse_id: warehouse.id, adjust_date: common.docDate(data.adjust_date, user, 'adjust_date') /* ย้อนวันต้องมี finance.manage (audit LOW-7) */, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    const ref = { type: 'stock_adjustment', id: doc.id, no: number };

    for (const it of items) {
      const product = await Product.findByPk(it.product_id, { transaction: t });
      if (!product) throw bad('INVALID_PRODUCT', `Product ${it.product_id} not found`);
      // ล็อกล็อตของสินค้านี้ก่อนอ่านยอด เพื่อไม่ให้ยอดเปลี่ยนระหว่างนับ
      await StockLot.findAll({ where: { product_id: product.id, warehouse_id: warehouse.id }, transaction: t, lock: t.LOCK.UPDATE });
      const system_qty = await onHand(product.id, warehouse.id, t);
      let change;
      let counted = null;
      if (type === 'count') {
        counted = money.int(it.counted_qty, 'counted_qty', 0, MAX_QTY);
        change = counted - system_qty;
      } else if (type === 'damage') {
        change = -money.int(it.qty, 'qty', 1, MAX_QTY);
      } else {
        change = money.int(it.qty, 'qty', -MAX_QTY, MAX_QTY);
        if (change === 0) throw bad('INVALID_NUMBER', 'qty must be a non-zero integer', { field: 'qty' });
      }
      let cost_thb = 0;
      if (change < 0) {
        const r = await consumeFifo({
          product_id: product.id, warehouse_id: warehouse.id, qty: -change,
          type: type === 'damage' ? 'damage' : 'adjust_out', ref, user, note: it.reason,
        }, t);
        cost_thb = -r.cost_thb;
      } else if (change > 0) {
        const unit = await referenceCost(product.id, t);
        await addLot({
          product_id: product.id, warehouse_id: warehouse.id, qty: change, unit_cost_thb: unit,
          source_type: 'adjust', type: 'adjust_in', ref, user, note: it.reason,
        }, t);
        cost_thb = unit * change;
      }
      await StockAdjustmentItem.create({
        adjustment_id: doc.id, product_id: product.id, system_qty, counted_qty: counted, qty_change: change, cost_thb, reason: it.reason || null,
      }, { transaction: t });
    }
    await common.audit(user, 'create', 'stock_adjustment', doc.id, { number, type }, t);
    return doc.id;
  });
}

/** โอนระหว่างคลัง: ล็อตปลายทางคงต้นทุนและวันรับเดิม เพื่อให้ลำดับ FIFO ไม่เปลี่ยน */
function createTransfer(data, user, t0) {
  return tx(t0, async (t) => {
    const from = await mustWarehouse(data.from_warehouse_id, t);
    const to = await mustWarehouse(data.to_warehouse_id, t);
    if (from.id === to.id) throw bad('SAME_WAREHOUSE', 'Source and destination must differ');
    const items = parseItems(data.items);
    const number = await common.nextNumber('TRF', t);
    const doc = await StockTransfer.create({
      number, from_warehouse_id: from.id, to_warehouse_id: to.id, transfer_date: common.docDate(data.transfer_date, user, 'transfer_date'),
      note: data.note || null, user_id: user.id,
    }, { transaction: t });
    const ref = { type: 'stock_transfer', id: doc.id, no: number };
    for (const it of items) {
      const qty = money.int(it.qty, 'qty', 1, MAX_QTY);
      const r = await consumeFifo({ product_id: it.product_id, warehouse_id: from.id, qty, type: 'transfer_out', ref, user }, t);
      for (const p of r.parts) {
        await addLot({
          product_id: it.product_id, warehouse_id: to.id, qty: p.qty, unit_cost_thb: p.unit_cost_thb,
          received_at: p.received_at, lot_code: p.lot_code, source_type: 'transfer', type: 'transfer_in', ref, user,
        }, t);
      }
      await StockTransferItem.create({ transfer_id: doc.id, product_id: it.product_id, qty, cost_thb: r.cost_thb }, { transaction: t });
    }
    await common.audit(user, 'create', 'stock_transfer', doc.id, { number }, t);
    return doc.id;
  });
}

const adjInclude = [
  { model: StockAdjustmentItem, as: 'items', include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit'] }] },
  { model: Warehouse, as: 'warehouse', attributes: ['id', 'name'] },
  { model: User, as: 'user', attributes: ['id', 'full_name'] },
];
async function getAdjustment(id) {
  const d = await StockAdjustment.findByPk(id, { include: adjInclude });
  if (!d) throw notFound('Adjustment');
  return d;
}
async function listAdjustments(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.type) where.type = query.type;
  const { rows, count } = await StockAdjustment.findAndCountAll({ where, limit, offset, order: [['id', 'DESC']], include: adjInclude.slice(1), distinct: true });
  return { rows, count, page, limit };
}
const trfInclude = [
  { model: StockTransferItem, as: 'items', include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit'] }] },
  { model: Warehouse, as: 'from_warehouse', attributes: ['id', 'name'] },
  { model: Warehouse, as: 'to_warehouse', attributes: ['id', 'name'] },
];
async function getTransfer(id) {
  const d = await StockTransfer.findByPk(id, { include: trfInclude });
  if (!d) throw notFound('Transfer');
  return d;
}
async function listTransfers(query) {
  const { limit, offset, page } = common.paging(query);
  const { rows, count } = await StockTransfer.findAndCountAll({ limit, offset, order: [['id', 'DESC']], include: trfInclude.slice(1), distinct: true });
  return { rows, count, page, limit };
}

module.exports = {
  addLot, consumeFifo, onHand, referenceCost, mustWarehouse, defaultWarehouseId,
  balances, movements, lots,
  createAdjustment, createTransfer, getAdjustment, listAdjustments, getTransfer, listTransfers,
};
