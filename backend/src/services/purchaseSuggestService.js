// จัดซื้อ P3: แนะนำสั่งซื้อ + ผูกบรรทัด PO กับบิลสั่งจอง (กฎ C52–C54)
//
// ต่อสินค้า (หน่วย stock):
//   คาดว่าจะเหลือ = คงเหลือทุกคลัง + กำลังมา (PO ค้างรับ × ตัวคูณ) − ลูกค้าสั่งจองที่ยังไม่ส่ง − อะไหล่งานซ่อมที่อนุมัติแล้วยังไม่เบิก
//   ต้องสั่งเมื่อ  คาดว่าจะเหลือ < 0  หรือ (เก็บ stock และมีจุดแจ้งเตือน และ คาดว่าจะเหลือ ≤ จุดแจ้งเตือน)
//   แนะนำ = เป้า − คาดว่าจะเหลือ   เป้า = target_stock หรือ (ไม่ตั้ง) จุดแจ้งเตือน × 2 · สินค้าไม่เก็บ stock เป้า = 0 (สั่งเท่าที่ลูกค้าต้องการ)
// ระบบแนะนำเท่านั้น คนแก้จำนวน/เลือก supplier เอง · ไม่จองสต็อก (D45)
const m = require('../models');
const { Op, sequelize } = m;
const { bad, conflict } = require('../utils/errors');
const money = require('../utils/money');
const pms = require('./productMasterService');

const SELECT = { type: sequelize.QueryTypes.SELECT };
const OPEN_PO = "po.status IN ('ordered','partial')";
// บิลสั่งจอง/ขายที่ยังส่งไม่ครบ · บิลงานซ่อมไม่นับตรงนี้ (อะไหล่ตัดตอนเบิก นับจากใบประเมินแทน)
const PREORDER_WHERE = `i.item_type = 'product' AND o.status IN ('open','partial') AND i.qty > i.delivered_qty
  AND NOT EXISTS (SELECT 1 FROM job_orders j WHERE j.order_id = o.id AND j.job_type = 'repair')`;

const targetOf = (r) => (!r.is_stocked ? 0 : r.target_stock != null ? Math.max(r.target_stock, r.min_stock) : r.min_stock * 2);

async function suggestions(query = {}) {
  const rep = {
    q: query.q ? `%${String(query.q).trim()}%` : null,
    cid: query.category_id ? money.int(query.category_id, 'category_id', 1) : null,
  };
  const rows = await sequelize.query(`
    SELECT p.id AS product_id, p.sku, p.name, p.unit, p.min_stock, p.target_stock, p.is_stocked, p.default_supplier_id, p.category_id,
      CAST(COALESCE((SELECT SUM(l.qty_remaining) FROM stock_lots l WHERE l.product_id = p.id AND l.qty_remaining > 0), 0) AS SIGNED) AS on_hand,
      CAST(COALESCE((SELECT SUM((poi.qty - poi.received_qty - poi.closed_qty) * poi.conversion_factor) FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.po_id
        WHERE poi.product_id = p.id AND ${OPEN_PO} AND poi.qty > poi.received_qty + poi.closed_qty), 0) AS SIGNED) AS incoming,
      CAST(COALESCE((SELECT SUM(i.qty - i.delivered_qty) FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
        WHERE i.product_id = p.id AND ${PREORDER_WHERE}), 0) AS SIGNED) AS preorder_qty,
      CAST(COALESCE((SELECT SUM(CEIL(e.qty) - e.issued_qty) FROM job_estimate_lines e JOIN job_orders j ON j.id = e.job_id
        WHERE e.product_id = p.id AND e.line_type = 'part' AND e.status = 'approved' AND j.job_type = 'repair'
          AND j.status IN ('scheduled','in_progress') AND j.closed_at IS NULL AND CEIL(e.qty) > e.issued_qty), 0) AS SIGNED) AS repair_qty
    FROM products p
    WHERE p.is_active = 1
      AND (:q IS NULL OR p.name LIKE :q OR p.sku LIKE :q OR p.barcode LIKE :q)
      AND (:cid IS NULL OR p.category_id = :cid)`, { ...SELECT, replacements: rep });

  let out = rows.map((r) => {
    const n = { ...r, on_hand: Number(r.on_hand), incoming: Number(r.incoming), preorder_qty: Number(r.preorder_qty), repair_qty: Number(r.repair_qty), is_stocked: !!r.is_stocked };
    n.demand = n.preorder_qty + n.repair_qty;
    n.projected = n.on_hand + n.incoming - n.demand;
    n.target = targetOf(n);
    const need = n.projected < 0 || (n.is_stocked && n.min_stock > 0 && n.projected <= n.min_stock);
    n.suggested = need ? Math.max(n.target - n.projected, n.projected < 0 ? -n.projected : 1) : 0;
    n.reason = !need ? null : n.projected < 0 && n.demand > 0 ? 'customer' : n.on_hand <= 0 ? 'out' : 'low';
    return n;
  });
  if (!(query.all === '1' || query.all === 'true')) out = out.filter((r) => r.suggested > 0);
  if (!out.length) return { rows: [], suppliers: [] };

  // supplier ที่แนะนำ = supplier หลักของสินค้า → ไม่มี: ร้านที่ซื้อล่าสุด · ราคาล่าสุดของร้านนั้น
  const ids = out.map((r) => r.product_id);
  const codes = await m.SupplierProductCode.findAll({
    where: { variant_id: { [Op.in]: ids } },
    attributes: ['supplier_id', 'variant_id', 'last_purchase_price', 'currency_code', 'last_purchase_date', 'last_purchase_unit'],
    order: [['last_purchase_date', 'DESC'], ['id', 'DESC']],
  });
  const byProduct = new Map();
  for (const c of codes) { if (!byProduct.has(c.variant_id)) byProduct.set(c.variant_id, []); byProduct.get(c.variant_id).push(c); }

  // บิลสั่งจองที่ค้าง + ที่ผูก PO แล้ว (PO ไม่ยกเลิก)
  const pre = await sequelize.query(`
    SELECT i.id AS order_item_id, i.product_id, o.id AS order_id, o.number, o.order_date, c.name AS customer_name,
      CAST(i.qty - i.delivered_qty AS SIGNED) AS outstanding,
      CAST(COALESCE((SELECT SUM(k.qty) FROM po_item_links k JOIN purchase_order_items poi ON poi.id = k.po_item_id JOIN purchase_orders po ON po.id = poi.po_id
        WHERE k.order_item_id = i.id AND po.status <> 'cancelled'), 0) AS SIGNED) AS linked
    FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id LEFT JOIN customers c ON c.id = o.customer_id
    WHERE i.product_id IN (:ids) AND ${PREORDER_WHERE}
    ORDER BY o.order_date, o.id`, { ...SELECT, replacements: { ids } });
  const preBy = new Map();
  for (const p of pre) { p.outstanding = Number(p.outstanding); p.linked = Number(p.linked); if (!preBy.has(p.product_id)) preBy.set(p.product_id, []); preBy.get(p.product_id).push(p); }

  for (const r of out) {
    const list = byProduct.get(r.product_id) || [];
    const sid = r.default_supplier_id || list[0]?.supplier_id || null;
    const code = list.find((c) => c.supplier_id === sid) || null;
    r.supplier_id = sid;
    r.last_price = code?.last_purchase_price ?? null;
    r.last_currency = code?.currency_code || null;
    r.last_date = code?.last_purchase_date || null;
    r.preorders = preBy.get(r.product_id) || [];
  }
  const supIds = [...new Set(out.map((r) => r.supplier_id).filter(Boolean))];
  const suppliers = supIds.length ? await m.Supplier.findAll({ where: { id: { [Op.in]: supIds } }, attributes: ['id', 'code', 'name', 'currency'] }) : [];
  const sname = new Map(suppliers.map((s) => [s.id, s]));
  for (const r of out) r.supplier = r.supplier_id ? sname.get(r.supplier_id) || null : null;

  if (query.supplier_id) { const sid = Number(query.supplier_id); out = out.filter((r) => r.supplier_id === sid); }
  const rank = { customer: 0, out: 1, low: 2 };
  out.sort((a, b) => (rank[a.reason] ?? 3) - (rank[b.reason] ?? 3) || a.name.localeCompare(b.name));
  return { rows: out, suppliers };
}

/** ร่าง PO จากหน้าแนะนำ: สินค้าที่เลือก + รหัส/หน่วยซื้อ/ราคาล่าสุดของ supplier นี้ (รูปเดียวกับสั่งซ้ำ) */
async function draft(query) {
  const sid = money.int(query.supplier_id, 'supplier_id', 1);
  const supplier = await m.Supplier.findByPk(sid);
  if (!supplier) throw bad('INVALID_SUPPLIER', 'Supplier not found');
  const ids = String(query.product_ids || '').split(',').filter(Boolean).slice(0, 200).map((x, i) => money.int(x, `product_ids[${i}]`, 1));
  if (!ids.length) throw bad('NO_ITEMS', 'No products');
  const variants = await m.Product.findAll({ where: { id: { [Op.in]: ids }, is_active: true }, include: pms.variantInclude(sid) });
  const items = variants.map((v) => {
    const s = pms.shapeVariant(v, sid);
    return { ...s, product_id: s.id, unit_price: s.currency_code === supplier.currency && s.last_purchase_price != null ? s.last_purchase_price : null };
  });
  return { supplier_id: sid, supplier, currency: supplier.currency, items };
}

/**
 * ผูกบรรทัด PO ใหม่กับบิลสั่งจอง (ใน transaction ของการสร้าง PO)
 * links ต่อบรรทัด = [{ order_item_id, qty }] หน่วย stock · รวมต่อบรรทัดบิล ≤ ค้างส่ง − ที่ผูก PO อื่นแล้ว · รวมต่อบรรทัด PO ≤ จำนวน × ตัวคูณ
 */
async function linkItems(poId, dataItems, user, t) {
  const want = (Array.isArray(dataItems) ? dataItems : []).filter((it) => Array.isArray(it?.links) && it.links.length);
  if (!want.length) return;
  const poItems = await m.PurchaseOrderItem.findAll({ where: { po_id: poId }, transaction: t });
  const byProduct = new Map(poItems.map((p) => [p.product_id, p]));
  for (const it of want) {
    const poi = byProduct.get(Number(it.product_id));
    if (!poi) continue;
    let lineTotal = 0;
    for (const [j, l] of it.links.entries()) {
      const qty = money.int(l.qty, `links[${j}].qty`, 1, 1000000);
      const oid = money.int(l.order_item_id, `links[${j}].order_item_id`, 1);
      const oi = await m.SalesOrderItem.findByPk(oid, { transaction: t, lock: t.LOCK.UPDATE, include: [{ model: m.SalesOrder, as: 'order', attributes: ['id', 'number', 'status'] }] });
      if (!oi || oi.item_type !== 'product' || oi.product_id !== poi.product_id || !['open', 'partial'].includes(oi.order?.status)) {
        throw bad('INVALID_LINK', 'Order line not found, not open, or a different product', { order_item_id: oid });
      }
      const [{ linked }] = await sequelize.query(`SELECT CAST(COALESCE(SUM(k.qty), 0) AS SIGNED) AS linked FROM po_item_links k
        JOIN purchase_order_items poi ON poi.id = k.po_item_id JOIN purchase_orders po ON po.id = poi.po_id
        WHERE k.order_item_id = :oid AND po.status <> 'cancelled'`, { ...SELECT, replacements: { oid }, transaction: t });
      const left = oi.qty - oi.delivered_qty - Number(linked);
      if (qty > left) throw conflict('LINK_OVER', `Only ${Math.max(left, 0)} left to order for ${oi.order.number}`, { order_item_id: oid, left: Math.max(left, 0) });
      lineTotal += qty;
      await m.PoItemLink.create({ po_item_id: poi.id, order_item_id: oid, qty, user_id: user.id }, { transaction: t });
    }
    if (lineTotal > poi.qty * poi.conversion_factor) throw conflict('LINK_OVER_LINE', 'Linked quantity is more than the PO line', { product_id: poi.product_id });
  }
}

/**
 * ผูกให้เอง (C54 ขยาย C57): บรรทัด PO ใหม่ → บรรทัดบิลสั่งจองสินค้าเดียวกันที่ยังไม่มี PO เรียงวันที่บิล ไม่เกินจำนวนที่สั่ง (หน่วย stock)
 * ใช้ตอนสร้าง PO จากใบขอราคา (RFQ → PO) · ตรวจซ้ำ/ล็อกแถวบิลผ่าน linkItems เหมือนเส้นทางหน้าแนะนำ · คืนจำนวนหน่วยที่ผูก
 */
async function autoLink(poId, user, t) {
  const poItems = await m.PurchaseOrderItem.findAll({ where: { po_id: poId }, transaction: t });
  const items = [];
  let total = 0;
  for (const poi of poItems) {
    let left = poi.qty * (poi.conversion_factor || 1);
    const open = await sequelize.query(`
      SELECT i.id, CAST(i.qty - i.delivered_qty - COALESCE((SELECT SUM(k.qty) FROM po_item_links k JOIN purchase_order_items x ON x.id = k.po_item_id
        JOIN purchase_orders po ON po.id = x.po_id WHERE k.order_item_id = i.id AND po.status <> 'cancelled'), 0) AS SIGNED) AS open_qty
      FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
      WHERE i.product_id = :pid AND ${PREORDER_WHERE} ORDER BY o.order_date, o.id, i.id`, { ...SELECT, replacements: { pid: poi.product_id }, transaction: t });
    const links = [];
    for (const r of open) {
      const q = Math.min(Number(r.open_qty), left);
      if (q <= 0) continue;
      links.push({ order_item_id: r.id, qty: q });
      left -= q; total += q;
      if (!left) break;
    }
    if (links.length) items.push({ product_id: poi.product_id, links });
  }
  await linkItems(poId, items, user, t);
  return total;
}

/** PO ที่ซื้อให้บรรทัดบิลเหล่านี้ (สำหรับหน้าบิล) */
async function linksForOrder(orderId, t) {
  return sequelize.query(`
    SELECT k.order_item_id, CAST(k.qty AS SIGNED) AS qty, po.id AS po_id, po.number, po.status, po.expected_date,
      CAST(poi.received_qty * poi.conversion_factor AS SIGNED) AS received_stock, CAST(poi.qty * poi.conversion_factor AS SIGNED) AS ordered_stock
    FROM po_item_links k JOIN purchase_order_items poi ON poi.id = k.po_item_id JOIN purchase_orders po ON po.id = poi.po_id
    JOIN sales_order_items i ON i.id = k.order_item_id
    WHERE i.order_id = :orderId AND po.status <> 'cancelled' ORDER BY k.id`, { ...SELECT, replacements: { orderId }, transaction: t });
}

module.exports = { suggestions, draft, linkItems, autoLink, linksForOrder, targetOf };
