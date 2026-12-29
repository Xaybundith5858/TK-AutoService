// ประวัติการซื้อ, ซื้อบ่อย, สั่งซ้ำจาก PO เก่า, นำเข้าไฟล์ Excel ของ supplier (จับคู่สินค้า + บันทึก mapping)
// กฎ: อ่านจากรายการ PO จริงที่ไม่ยกเลิกเท่านั้น · สั่งซ้ำ = PO ใหม่ (PO เก่าไม่ถูกแตะ) · ไม่สร้าง variant ใหม่เพียงเพราะสั่งซื้อ
const crypto = require('crypto');
const m = require('../models');
const { Op, tx } = m;
const { bad, conflict, notFound, forbidden } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const purchase = require('./purchaseService');
const pms = require('./productMasterService');
const { normPart } = require('../migrations/011_product_master');

const lineInclude = (poWhere) => [
  { model: m.PurchaseOrder, as: 'po', where: { status: { [Op.ne]: 'cancelled' }, ...poWhere }, attributes: ['id', 'number', 'order_date', 'currency', 'status', 'supplier_id'],
    include: [{ model: m.Supplier, as: 'supplier', attributes: ['id', 'code', 'name'] }] },
  { model: m.Product, as: 'product', attributes: ['id', 'sku', 'name', 'unit', 'is_active', 'master_id'] },
];
/** รูปแรกของสินค้า (ของรุ่นย่อย ไม่มี → ของสินค้าแม่) โหลดแยก เพื่อไม่ให้การแบ่งหน้าเพี้ยน */
async function imageMap(products) {
  const ids = products.map((p) => p.id);
  const mids = products.map((p) => p.master_id).filter(Boolean);
  if (!ids.length) return new Map();
  const imgs = await m.ProductImage.findAll({ where: { [Op.or]: [{ product_id: { [Op.in]: ids } }, ...(mids.length ? [{ master_id: { [Op.in]: mids } }] : [])] }, order: [['sort', 'ASC'], ['id', 'ASC']] });
  const out = new Map();
  for (const p of products) {
    const own = imgs.find((i) => i.product_id === p.id) || imgs.find((i) => i.master_id && i.master_id === p.master_id);
    out.set(p.id, own?.path || null);
  }
  return out;
}
const withImages = async (lines) => {
  const map = await imageMap([...new Map(lines.filter((l) => l.product).map((l) => [l.product.id, l.product])).values()]);
  return lines.map((l) => ({ ...shapeLine(l), image: map.get(l.product_id) || null }));
};

function dateRange(query) {
  const w = {};
  if (query.from || query.to) {
    w.order_date = {};
    if (query.from) w.order_date[Op.gte] = money.dateOnly(query.from, 'from');
    if (query.to) w.order_date[Op.lte] = money.dateOnly(query.to, 'to');
  }
  return w;
}

/** แถวประวัติ 1 แถว = 1 รายการ PO (ใช้สแนปช็อตตอนสั่ง ไม่ใช่ชื่อสินค้าปัจจุบัน) */
const shapeLine = (i) => ({
  po_item_id: i.id, po_id: i.po.id, po_number: i.po.number, order_date: i.po.order_date, currency: i.po.currency, status: i.po.status,
  supplier: i.po.supplier, product_id: i.product_id, current_name: i.product?.name, is_active: i.product?.is_active,
  sku: i.sku || i.product?.sku, name: i.name || i.product?.name, mpn: i.mpn, supplier_code: i.supplier_code,
  purchase_unit: i.purchase_unit, conversion_factor: i.conversion_factor, qty: i.qty, received_qty: i.received_qty,
  unit_price: i.unit_price, discount_amount: i.discount_amount, tax_amount: i.tax_amount, line_total: i.line_total,
});

/**
 * ประวัติการซื้อ: กรอง supplier / สินค้า / ช่วงวันที่ / คำค้น
 * group=variant → แถวละสินค้า (รายการล่าสุด) + จำนวนครั้งที่ซื้อ — ใช้ในแท็บ "ประวัติซื้อ" ของ Smart PO
 */
async function history(query) {
  const { limit, offset, page } = common.paging(query);
  const poWhere = dateRange(query);
  if (query.supplier_id) poWhere.supplier_id = money.int(query.supplier_id, 'supplier_id', 1);
  const where = {};
  if (query.product_id) where.product_id = money.int(query.product_id, 'product_id', 1);
  if (query.q) {
    const like = { [Op.like]: `%${query.q}%` };
    where[Op.or] = [{ sku: like }, { name: like }, { mpn: like }, { supplier_code: like }];
  }
  const order = [[{ model: m.PurchaseOrder, as: 'po' }, 'order_date', 'DESC'], [{ model: m.PurchaseOrder, as: 'po' }, 'id', 'DESC'], ['id', 'DESC']];
  if (query.group !== 'variant') {
    const { rows, count } = await m.PurchaseOrderItem.findAndCountAll({ where, include: lineInclude(poWhere), order, limit, offset, subQuery: false });
    return { rows: await withImages(rows), count, page, limit };
  }
  // แถวละสินค้า: รายการล่าสุดของแต่ละสินค้า + จำนวน PO + จำนวนรวม
  const all = await m.PurchaseOrderItem.findAll({ where, include: lineInclude(poWhere), order });
  const by = new Map();
  for (const i of all) {
    const g = by.get(i.product_id);
    if (!g) by.set(i.product_id, { ...shapeLine(i), _line: i, times: 1, total_qty: i.qty });
    else { g.times += 1; g.total_qty += i.qty; }
  }
  const rows = [...by.values()];
  const pageRows = rows.slice(offset, offset + limit);
  const imgs = await imageMap(pageRows.map((r) => r._line.product).filter(Boolean));
  // ราคาที่จะใช้สั่ง = ราคาล่าสุดตามกฎ D31 ของ supplier นี้ (รับจริงก่อน) ไม่ใช่ราคาของ PO ล่าสุดที่อาจยังไม่รับ
  const codes = poWhere.supplier_id && pageRows.length
    ? new Map((await m.SupplierProductCode.findAll({ where: { supplier_id: poWhere.supplier_id, variant_id: { [Op.in]: pageRows.map((r) => r.product_id) } } })).map((c) => [c.variant_id, c]))
    : null;
  const price = (pid) => {
    if (!codes) return {};
    const c = codes.get(pid);
    return { last_purchase_price: c?.last_purchase_price ?? null, last_purchase_date: c?.last_purchase_date || null, currency_code: c?.currency_code || null, ...pms.lastPriceInfo(c) };
  };
  return { rows: pageRows.map(({ _line, ...r }) => ({ ...r, ...price(r.product_id), image: imgs.get(r.product_id) || null })), count: rows.length, page, limit };
}

/** ซื้อบ่อยจาก supplier นี้ (คำนวณจากประวัติจริงเท่านั้น): เรียงตามจำนวน PO ที่มีสินค้านั้น → จำนวนรวม → ล่าสุด */
async function frequent(supplierId, query = {}) {
  const sid = money.int(supplierId, 'supplier_id', 1);
  const months = query.months ? money.int(query.months, 'months', 1, 120) : 12;
  const from = new Date(Date.now() + 7 * 3600e3 - months * 30.44 * 86400e3).toISOString().slice(0, 10);
  const [rows] = await m.sequelize.query(`
    SELECT i.product_id, COUNT(DISTINCT po.id) AS times, SUM(i.qty) AS total_qty, MAX(po.order_date) AS last_date
    FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.po_id
    WHERE po.supplier_id = :sid AND po.status <> 'cancelled' AND po.order_date >= :from
    GROUP BY i.product_id ORDER BY times DESC, total_qty DESC, last_date DESC LIMIT 50`, { replacements: { sid, from } });
  if (!rows.length) return { rows: [], months };
  const variants = await m.Product.findAll({ where: { id: { [Op.in]: rows.map((r) => r.product_id) } }, include: pms.variantInclude(sid) });
  const vmap = new Map(variants.map((v) => [v.id, pms.shapeVariant(v, sid)]));
  return {
    months,
    rows: rows.filter((r) => vmap.has(r.product_id)).map((r) => ({ ...vmap.get(r.product_id), times: Number(r.times), total_qty: Number(r.total_qty), last_date: r.last_date })),
  };
}

/** สินค้าที่ supplier นี้มี mapping (แคตตาล็อกของ supplier) */
const supplierProducts = (supplierId, query) => pms.search({ ...query, supplier_id: supplierId, mapped: '1' });

/**
 * ร่างรายการสั่งซ้ำจาก PO เก่า: ใช้ variant เดิม + mapping/หน่วย/ตัวคูณ/ราคาล่าสุด "ปัจจุบัน" ของ supplier
 * ราคา: ราคาล่าสุดของ supplier นี้ (สกุลเดียวกับ supplier) ไม่มี → ราคาในรายการเดิม · สินค้าที่ปิดใช้งานแล้วถูกข้าม (แจ้งใน skipped)
 */
async function reorderDraft(poId) {
  const po = await m.PurchaseOrder.findByPk(poId, { include: [{ model: m.PurchaseOrderItem, as: 'items' }, { model: m.Supplier, as: 'supplier' }], order: [[{ model: m.PurchaseOrderItem, as: 'items' }, 'id', 'ASC']] });
  if (!po) throw notFound('Purchase order');
  const sid = po.supplier_id;
  const variants = await m.Product.findAll({ where: { id: { [Op.in]: po.items.map((i) => i.product_id) } }, include: pms.variantInclude(sid) });
  const vmap = new Map(variants.map((v) => [v.id, pms.shapeVariant(v, sid)]));
  const items = [];
  const skipped = [];
  for (const i of po.items) {
    const v = vmap.get(i.product_id);
    if (!v || !v.is_active) { skipped.push({ sku: i.sku, name: i.name, reason: 'INACTIVE' }); continue; }
    const sameCur = v.currency_code === po.supplier.currency && v.last_purchase_price != null;
    items.push({
      ...v, product_id: v.id, qty: i.qty, unit_price: sameCur ? v.last_purchase_price : i.unit_price,
      original: { qty: i.qty, unit_price: i.unit_price, purchase_unit: i.purchase_unit, conversion_factor: i.conversion_factor, supplier_code: i.supplier_code },
    });
  }
  return { source: { id: po.id, number: po.number, order_date: po.order_date, currency: po.currency }, supplier_id: sid, supplier: po.supplier, currency: po.supplier.currency, items, skipped };
}

/** สร้าง PO ใหม่จาก PO เก่า (แก้จำนวน/ราคาได้ผ่าน data.items) — PO เก่าไม่ถูกแก้ */
async function reorder(poId, data, user) {
  const draft = await reorderDraft(poId);
  const items = Array.isArray(data.items) && data.items.length
    ? data.items
    : draft.items.map((i) => ({ product_id: i.product_id, qty: i.qty, unit_price: i.unit_price }));
  if (!items.length) throw bad('NO_ITEMS', 'No active items to reorder');
  return purchase.createPO({
    supplier_id: draft.supplier_id, currency: data.currency || draft.currency, exchange_rate: data.exchange_rate, order_date: data.order_date,
    expected_date: data.expected_date, note: data.note ?? `Reorder ${draft.source.number}`, items, reorder_of: draft.source.number,
  }, user);
}

// ---------- นำเข้าไฟล์ Excel ของ supplier ----------
const MAX_ROWS = 2000;
const cell = (v, max) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));

/**
 * จับคู่แต่ละแถวตามลำดับ (เจ้าของ 2026-11-20):
 *   1) รหัสสินค้าของ supplier นี้ที่บันทึกไว้  2) ผู้ผลิต + เลขอะไหล่  3) แคตตาล็อก (SKU / บาร์โค้ด / ชื่อตรงทุกตัวอักษร)  4) จับคู่เอง
 * เลขอะไหล่ที่เจอหลายรุ่น → ไม่เดา ให้ผู้ใช้เลือก (candidates)
 */
async function matchRow(sid, r) {
  if (r.supplier_sku || r.supplier_part_no) {
    const codes = [r.supplier_sku, r.supplier_part_no].filter(Boolean);
    const sc = await m.SupplierProductCode.findOne({ where: { supplier_id: sid, [Op.or]: [{ supplier_sku: { [Op.in]: codes } }, { supplier_part_no: { [Op.in]: codes } }] } });
    if (sc) return { variant_id: sc.variant_id, match_by: 'supplier_code' };
  }
  const part = r.part_no || r.supplier_part_no;
  if (part) {
    const where = { part_no_norm: normPart(part) };
    if (r.manufacturer) {
      const man = await m.Manufacturer.findOne({ where: { name: r.manufacturer } });
      if (man) where.manufacturer_id = man.id;
    }
    const ids = [...new Set((await m.PartNumber.findAll({ where, attributes: ['variant_id'] })).map((p) => p.variant_id))];
    if (ids.length === 1) return { variant_id: ids[0], match_by: 'part_number' };
    if (ids.length > 1) return { variant_id: null, match_by: null, candidate_ids: ids };
  }
  for (const [where, by] of [[r.sku && { sku: r.sku }, 'sku'], [r.barcode && { barcode: r.barcode }, 'barcode'], [r.name && { name: r.name }, 'name']]) {
    if (!where) continue;
    const vs = await m.Product.findAll({ where, attributes: ['id'], limit: 2 });
    if (vs.length === 1) return { variant_id: vs[0].id, match_by: by };
  }
  return { variant_id: null, match_by: null };
}

function parseRows(rows) {
  if (!Array.isArray(rows) || !rows.length) throw bad('NO_ITEMS', 'rows is required');
  if (rows.length > MAX_ROWS) throw bad('TOO_MANY_ROWS', `max ${MAX_ROWS} rows per import`);
  return rows.map((r, idx) => {
    const out = {
      row: idx + 1, supplier_sku: cell(r.supplier_sku, 80), supplier_part_no: cell(r.supplier_part_no, 80), part_no: cell(r.part_no, 80),
      manufacturer: cell(r.manufacturer, 100), name: cell(r.name, 191), detail: cell(r.detail, 5000), sku: cell(r.sku, 50), barcode: cell(r.barcode, 50), purchase_unit: cell(r.purchase_unit, 30),
      unit_price: null, qty: null, conversion_factor: null, errors: [],
    };
    const num = (k, fn) => { if (cell(r[k], 30) === null) return null; try { return fn(String(r[k]).replace(/[,\s]/g, '')); } catch { out.errors.push(k); return null; } };
    out.unit_price = num('unit_price', (v) => money.amount(v, 'unit_price', { allowZero: true }));
    out.qty = num('qty', (v) => money.int(v, 'qty', 0, 100000));
    out.conversion_factor = num('conversion_factor', (v) => money.int(v, 'conversion_factor', 1, 10000));
    if (!out.supplier_sku && !out.supplier_part_no && !out.part_no && !out.name && !out.sku && !out.barcode) out.errors.push('empty');
    return out;
  });
}

/**
 * POST /suppliers/:id/import
 *   ขั้น 1 dry_run=true → ผลจับคู่ทุกแถว (matched / unmatched + candidates) ไม่บันทึกอะไร
 *   ขั้น 2 dry_run=false + mappings: [{ row, variant_id } | { row, create: { category_id, name? } }] → บันทึก mapping ของ supplier นี้
 *          (สร้างสินค้าใหม่เฉพาะแถวที่ผู้ใช้ยืนยัน และต้องมีสิทธิ์ products.manage) คืนรายการพร้อมใส่ PO
 *          detail ในไฟล์ → ช่องรายละเอียดของสินค้าที่สร้างใหม่เท่านั้น (สินค้าที่มีอยู่แล้วไม่ถูกแก้)
 *   นำเข้าไฟล์เดิมซ้ำ: แถวจับคู่ด้วยรหัส supplier ที่บันทึกไว้ → ไม่สร้างสินค้า/mapping ซ้ำ
 */
function importSupplierFile(supplierId, data, user, { canCreate }) {
  return tx(null, async (t) => {
    const supplier = await m.Supplier.findByPk(supplierId, { transaction: t });
    if (!supplier) throw notFound('Supplier');
    const rows = parseRows(data.rows);
    const manual = new Map((Array.isArray(data.mappings) ? data.mappings : []).map((x) => [Number(x.row), x]));
    const result = [];
    for (const r of rows) {
      const mt = r.errors.length ? { variant_id: null, match_by: null } : await matchRow(supplier.id, r);
      const man = manual.get(r.row);
      if (!mt.variant_id && man?.variant_id) { mt.variant_id = money.int(man.variant_id, `mappings[row ${r.row}].variant_id`, 1); mt.match_by = 'manual'; }
      if (!mt.variant_id && man?.create) mt.create = man.create;
      result.push({ ...r, ...mt });
    }
    // ผู้สมัครให้เลือกสำหรับแถวที่ไม่เจอ: เลขอะไหล่ที่ตรงหลายรุ่น หรือค้นจากชื่อ/เลข (สูงสุด 5)
    for (const r of result.filter((x) => !x.variant_id)) {
      const ids = r.candidate_ids || (await pms.search({ q: r.part_no || r.supplier_part_no || r.name || r.supplier_sku || '', limit: 5 })).rows.map((v) => v.id);
      r.candidates = ids.length ? (await m.Product.findAll({ where: { id: { [Op.in]: ids.slice(0, 5) } }, attributes: ['id', 'sku', 'name', 'mpn'] })).map((v) => v.toJSON()) : [];
      delete r.candidate_ids;
    }
    // แถวที่จับคู่ได้: แนบ SKU/ชื่อ ให้ผู้ใช้เห็นว่าคู่กับสินค้าไหน
    const hitIds = [...new Set(result.filter((x) => x.variant_id).map((x) => x.variant_id))];
    const hits = new Map(hitIds.length ? (await m.Product.findAll({ where: { id: { [Op.in]: hitIds } }, attributes: ['id', 'sku', 'name'], transaction: t })).map((v) => [v.id, v.toJSON()]) : []);
    for (const r of result) if (r.variant_id) r.variant = hits.get(r.variant_id) || null;
    const summary = {
      rows: rows.length, matched: result.filter((x) => x.variant_id && x.match_by !== 'manual').length,
      manual: result.filter((x) => x.match_by === 'manual').length, create: result.filter((x) => !x.variant_id && x.create).length,
      unmatched: result.filter((x) => !x.variant_id && !x.create).length, errors: result.filter((x) => x.errors.length).length,
    };
    if (data.dry_run !== false) return { ok: true, dry_run: true, summary, rows: result };
    if (summary.create && !canCreate) throw forbidden('FORBIDDEN', 'Creating products needs products.manage');

    let created = 0;
    let mapped = 0;
    const lines = [];
    for (const r of result) {
      if (r.errors.length) continue;
      let variant = r.variant_id ? await m.Product.findByPk(r.variant_id, { transaction: t }) : null;
      if (r.variant_id && !variant) throw bad('INVALID_VARIANT', `row ${r.row}: product not found`);
      if (!variant && r.create) {
        const name = cell(r.create.name, 191) || r.name;
        if (!name) throw bad('REQUIRED', `row ${r.row}: name is required to create a product`, { row: r.row });
        const category_id = r.create.category_id ? money.int(r.create.category_id, 'category_id', 1) : null;
        // หน่วยนับต้องมี (สินค้าไม่มีหน่วย = ขาย/นับสต็อกไม่ได้ชัด) · หน่วยใหม่ถูกเพิ่มในตารางหน่วยโดย hook ของ Product
        const unit = cell(r.create.unit, 30) || r.purchase_unit;
        if (!unit) throw bad('REQUIRED', `row ${r.row}: unit is required to create a product`, { row: r.row, field: 'unit' });
        variant = await m.Product.create({ name, category_id, unit, description: r.detail, is_active: true }, { transaction: t }); // hook: สินค้าแม่ + SKU
        if (r.part_no || r.supplier_part_no) await pms.saveParts(variant, [{ part_no: r.part_no || r.supplier_part_no, manufacturer: r.manufacturer, type: 'MPN', is_primary: true }], t);
        created += 1;
      }
      if (!variant) continue;
      // mapping ของ supplier นี้: ใส่รหัสจากไฟล์เมื่อยังไม่มีรหัส (มีแล้วไม่เขียนทับ) · ไม่แตะ mapping ของ supplier อื่น
      const ex = await m.SupplierProductCode.findOne({ where: { supplier_id: supplier.id, variant_id: variant.id }, transaction: t });
      const settings = {};
      if (r.purchase_unit) settings.purchase_unit = r.purchase_unit;
      if (r.conversion_factor) settings.conversion_factor = r.conversion_factor;
      const needCode = !ex || (!ex.supplier_sku && r.supplier_sku) || (!ex.supplier_part_no && r.supplier_part_no);
      if (needCode || Object.keys(settings).length) {
        await pms.upsertSupplier(variant, {
          supplier_id: supplier.id, supplier_sku: ex?.supplier_sku || r.supplier_sku, supplier_part_no: ex?.supplier_part_no || r.supplier_part_no,
          is_preferred: ex ? undefined : false, settings,
        }, t);
        if (needCode) mapped += 1;
      }
      lines.push({ row: r.row, product_id: variant.id, qty: r.qty, unit_price: r.unit_price });
    }
    const file_hash = data.file_hash ? String(data.file_hash).slice(0, 64) : crypto.createHash('sha256').update(JSON.stringify(data.rows)).digest('hex');
    const log = await m.SupplierImport.create({
      supplier_id: supplier.id, file_name: cell(data.file_name, 191), file_hash, rows: rows.length, matched: summary.matched, mapped, created_products: created, user_id: user.id,
    }, { transaction: t });
    await common.audit(user, 'import', 'supplier_imports', log.id, { supplier: supplier.name, ...summary, mapped, created }, t);
    // รายการสำหรับใส่ PO (shape เดียวกับแท็บอื่น)
    const vs = await m.Product.findAll({ where: { id: { [Op.in]: lines.map((l) => l.product_id) } }, include: pms.variantInclude(supplier.id), transaction: t });
    const vmap = new Map(vs.map((v) => [v.id, pms.shapeVariant(v, supplier.id)]));
    return {
      ok: true, summary: { ...summary, mapped, created }, import_id: log.id,
      items: lines.map((l) => ({ ...vmap.get(l.product_id), row: l.row, qty: l.qty, unit_price: l.unit_price })),
    };
  });
}

module.exports = { history, frequent, supplierProducts, reorderDraft, reorder, importSupplierFile, matchRow };
