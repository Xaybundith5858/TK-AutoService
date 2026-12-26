// สินค้าแม่ (Product Master) → รุ่นย่อย (Variant = ตาราง products) → เลขอะไหล่ / บาร์โค้ด / รหัสและเงื่อนไขซื้อต่อ supplier
// กฎ: SKU สร้างอัตโนมัติแก้ไม่ได้ (hook ใน models) · เลขอะไหล่ไม่ใช่ SKU · รหัส supplier แต่ละร้านแยกกัน ห้ามคัดลอกข้ามร้าน
const m = require('../models');
const { Op, tx } = m;
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const { normPart } = require('../migrations/011_product_master');

const PART_TYPES = ['MPN', 'OEM', 'AFTERMARKET'];
const BARCODE_TYPES = ['EAN13', 'UPC', 'CODE128', 'OTHER'];
const blank = (v) => v === undefined || v === null || String(v).trim() === '';
const clean = (v, max, field) => {
  if (blank(v)) return null;
  const s = String(v).trim();
  if (s.length > max) throw bad('TOO_LONG', `${field} is too long`, { field });
  return s;
};
const req = (v, max, field) => {
  const s = clean(v, max, field);
  if (!s) throw bad('REQUIRED', `${field} is required`, { field });
  return s;
};

// ---------- บาร์โค้ด ----------
/** หลักตรวจสอบ EAN-13 ของเลข 12 หลัก */
function ean13Check(d12) {
  const sum = [...d12].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}
/** บาร์โค้ดภายในร้าน: EAN-13 ขึ้นต้น 20 (ช่วงเลขใช้ในร้าน) + id รุ่นย่อย 10 หลัก + หลักตรวจสอบ → ไม่ซ้ำกันเพราะ id ไม่ซ้ำ */
const internalBarcode = (variantId) => { const d = `20${String(variantId).padStart(10, '0')}`; return d + ean13Check(d); };
const validEan13 = (c) => /^\d{13}$/.test(c) && ean13Check(c.slice(0, 12)) === c[12];
const guessType = (c) => (/^\d{13}$/.test(c) ? 'EAN13' : /^\d{12}$/.test(c) ? 'UPC' : 'CODE128');

// ---------- ผู้ผลิต ----------
async function manufacturerId(row, t) {
  if (!blank(row.manufacturer_id)) {
    const id = money.int(row.manufacturer_id, 'manufacturer_id', 1);
    if (!(await m.Manufacturer.findByPk(id, { transaction: t }))) throw bad('INVALID_MANUFACTURER', 'Manufacturer not found', { field: 'manufacturer_id' });
    return id;
  }
  const name = clean(row.manufacturer, 100, 'manufacturer');
  if (!name) return null;
  const [man] = await m.Manufacturer.findOrCreate({ where: { name }, defaults: { name }, transaction: t });
  return man.id;
}

// ---------- ส่วนประกอบของรุ่นย่อย ----------
/** แทนรายการเลขอะไหล่ของรุ่นย่อยทั้งชุด · MPN หลักตัวแรก sync ไปที่ products.mpn (ใช้ค้นหา/แสดง) */
async function saveParts(variant, list, t) {
  if (!Array.isArray(list)) throw bad('INVALID_VALUE', 'part_numbers must be an array', { field: 'part_numbers' });
  const rows = [];
  const seen = new Set();
  for (const [i, p] of list.entries()) {
    const part_no = req(p.part_no, 80, `part_numbers[${i}].part_no`);
    const norm = normPart(part_no);
    if (!norm) throw bad('REQUIRED', `part_numbers[${i}].part_no is required`, { field: `part_numbers[${i}].part_no` });
    const type = common.oneOf(p.type || 'MPN', PART_TYPES, `part_numbers[${i}].type`);
    const manufacturer_id = await manufacturerId(p, t);
    const key = `${manufacturer_id}:${type}:${norm}`;
    if (seen.has(key)) throw bad('DUPLICATE_ITEM', `part_numbers[${i}] appears twice`, { field: `part_numbers[${i}].part_no` });
    seen.add(key);
    rows.push({ variant_id: variant.id, manufacturer_id, type, part_no, part_no_norm: norm, is_primary: !!p.is_primary });
  }
  // หลัก: เลือกได้ 1 ตัว · ไม่เลือก → ตัวแรก
  const primaries = rows.filter((r) => r.is_primary);
  if (primaries.length > 1) primaries.slice(1).forEach((r) => { r.is_primary = false; });
  if (rows.length && !rows.some((r) => r.is_primary)) rows[0].is_primary = true;
  await m.PartNumber.destroy({ where: { variant_id: variant.id }, transaction: t });
  if (rows.length) await m.PartNumber.bulkCreate(rows, { transaction: t });
  const main = rows.find((r) => r.is_primary);
  await variant.update({ mpn: main ? main.part_no : null }, { transaction: t, hooks: false });
  return rows;
}

/** แทนรายการบาร์โค้ดทั้งชุด · ตัวหลัก sync ไปที่ products.barcode (POS สแกนช่องนี้) · ซ้ำกับสินค้าอื่น = error */
async function saveBarcodes(variant, list, t) {
  if (!Array.isArray(list)) throw bad('INVALID_VALUE', 'barcodes must be an array', { field: 'barcodes' });
  const rows = [];
  const seen = new Set();
  for (const [i, b] of list.entries()) {
    const code = req(b.code, 50, `barcodes[${i}].code`).replace(/\s/g, '');
    if (seen.has(code)) throw bad('DUPLICATE_ITEM', `barcodes[${i}] appears twice`, { field: `barcodes[${i}].code` });
    seen.add(code);
    const type = common.oneOf(b.type || guessType(code), BARCODE_TYPES, `barcodes[${i}].type`);
    if (type === 'EAN13' && !validEan13(code)) throw bad('INVALID_BARCODE', `barcodes[${i}]: EAN-13 check digit is wrong`, { field: `barcodes[${i}].code` });
    const source = common.oneOf(b.source || 'manufacturer', ['manufacturer', 'internal'], `barcodes[${i}].source`);
    rows.push({ variant_id: variant.id, code, type, source, is_primary: !!b.is_primary });
  }
  if (rows.length) {
    const taken = await m.Barcode.findOne({ where: { code: { [Op.in]: rows.map((r) => r.code) }, variant_id: { [Op.ne]: variant.id } }, transaction: t, include: [{ model: m.Product, as: 'variant', attributes: ['sku'] }] });
    const legacy = taken ? null : await m.Product.findOne({ where: { barcode: { [Op.in]: rows.map((r) => r.code) }, id: { [Op.ne]: variant.id } }, attributes: ['sku', 'barcode'], transaction: t });
    if (taken || legacy) throw conflict('BARCODE_TAKEN', `Barcode ${taken?.code || legacy.barcode} belongs to ${taken?.variant?.sku || legacy.sku}`, { code: taken?.code || legacy.barcode, sku: taken?.variant?.sku || legacy.sku });
  }
  const primaries = rows.filter((r) => r.is_primary);
  if (primaries.length > 1) primaries.slice(1).forEach((r) => { r.is_primary = false; });
  if (rows.length && !rows.some((r) => r.is_primary)) rows[0].is_primary = true;
  await m.Barcode.destroy({ where: { variant_id: variant.id }, transaction: t });
  if (rows.length) await m.Barcode.bulkCreate(rows, { transaction: t });
  const main = rows.find((r) => r.is_primary);
  await variant.update({ barcode: main ? main.code : null }, { transaction: t, hooks: false });
  return rows;
}

/** สร้างบาร์โค้ดภายในให้รุ่นย่อย (ถ้ายังไม่มี) — เป็นตัวหลักเมื่อยังไม่มีบาร์โค้ดอื่น */
function addInternalBarcode(variantId, user) {
  return tx(null, async (t) => {
    const v = await m.Product.findByPk(variantId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!v) throw notFound('Variant');
    const existing = await m.Barcode.findOne({ where: { variant_id: v.id, source: 'internal' }, transaction: t });
    if (existing) return existing;
    const code = internalBarcode(v.id);
    if (await m.Barcode.findOne({ where: { code }, transaction: t })) throw conflict('BARCODE_TAKEN', `Barcode ${code} already used`, { code });
    const hasAny = await m.Barcode.count({ where: { variant_id: v.id }, transaction: t });
    const row = await m.Barcode.create({ variant_id: v.id, code, type: 'EAN13', source: 'internal', is_primary: !hasAny }, { transaction: t });
    if (!hasAny) await v.update({ barcode: code }, { transaction: t, hooks: false });
    await common.audit(user, 'create', 'barcodes', row.id, { sku: v.sku, code, internal: true }, t);
    return row;
  });
}

/**
 * ฉลากของใบรับสินค้า: รายการที่รับ (รวมตามสินค้า) + บาร์โค้ดหลัก + ราคาขาย + จำนวนหน่วย stock ที่รับ (= จำนวนฉลากตั้งต้น)
 * has_barcode = มีบาร์โค้ดแล้ว (ผู้ผลิตหรือร้าน) · ไม่มี → ต้องสร้างบาร์โค้ดร้านก่อนพิมพ์
 */
async function receiptLabels(receiptId) {
  const receipt = await m.GoodsReceipt.findByPk(receiptId, { attributes: ['id', 'number'] });
  if (!receipt) throw notFound('Goods receipt');
  const items = await m.GoodsReceiptItem.findAll({ where: { receipt_id: receipt.id }, attributes: ['id', 'product_id', 'stock_qty'], order: [['id', 'ASC']] });
  const ids = [...new Set(items.map((i) => i.product_id))];
  const products = await m.Product.findAll({ where: { id: { [Op.in]: ids.length ? ids : [0] } }, attributes: ['id', 'sku', 'name', 'variant_name', 'unit', 'price_retail', 'barcode'] });
  const codes = await m.Barcode.findAll({ where: { variant_id: { [Op.in]: ids.length ? ids : [0] } }, attributes: ['variant_id', 'code', 'source', 'is_primary'], order: [['is_primary', 'DESC'], ['id', 'ASC']] });
  const pmap = new Map(products.map((p) => [p.id, p]));
  const rows = [];
  for (const id of ids) {
    const p = pmap.get(id);
    const mine = codes.filter((c) => c.variant_id === id);
    const main = mine[0] || null;
    const code = main?.code || p.barcode || null;
    rows.push({
      product_id: id, sku: p.sku, name: p.variant_name ? `${p.name} ${p.variant_name}` : p.name, unit: p.unit, price_retail: p.price_retail,
      code, source: main?.source || (p.barcode ? 'manufacturer' : null), has_barcode: !!code,
      qty: items.filter((i) => i.product_id === id).reduce((a, i) => a + i.stock_qty, 0),
    });
  }
  return { receipt_id: receipt.id, number: receipt.number, rows };
}

/** สร้างบาร์โค้ดร้านให้สินค้าในใบรับที่ยังไม่มีบาร์โค้ดเลย (มีแล้วข้าม ไม่สร้างซ้ำ) แล้วคืนข้อมูลฉลาก */
async function createReceiptBarcodes(receiptId, data, user) {
  const before = await receiptLabels(receiptId);
  const inReceipt = new Map(before.rows.map((r) => [r.product_id, r]));
  const want = Array.isArray(data?.product_ids) ? data.product_ids.map((x, i) => money.int(x, `product_ids[${i}]`, 1)) : [];
  if (!want.length) throw bad('NO_ITEMS', 'product_ids is required');
  for (const id of want) if (!inReceipt.has(id)) throw bad('INVALID_PRODUCT', `Product ${id} is not in this receipt`, { product_id: id });
  for (const id of want) if (!inReceipt.get(id).has_barcode) await addInternalBarcode(id, user);
  return receiptLabels(receiptId);
}

// ---------- supplier ต่อรุ่นย่อย ----------
const SETTING_FIELDS = ['purchase_unit', 'conversion_factor', 'moq', 'pack_size', 'lead_time_days'];
function prepSupplierRow(s, i = 0) {
  const f = (k) => `suppliers[${i}].${k}`;
  const out = {
    supplier_id: money.int(s.supplier_id, f('supplier_id'), 1),
    supplier_sku: clean(s.supplier_sku, 80, f('supplier_sku')),
    supplier_part_no: clean(s.supplier_part_no, 80, f('supplier_part_no')),
    is_preferred: s.is_preferred === undefined ? undefined : !!s.is_preferred,
    settings: {},
  };
  if (s.purchase_unit !== undefined) out.settings.purchase_unit = clean(s.purchase_unit, 30, f('purchase_unit'));
  if (!blank(s.conversion_factor)) out.settings.conversion_factor = money.int(s.conversion_factor, f('conversion_factor'), 1, 10000);
  for (const k of ['moq', 'pack_size']) if (!blank(s[k])) out.settings[k] = money.int(s[k], f(k), 0, 1000000);
  if (!blank(s.lead_time_days)) out.settings.lead_time_days = money.int(s.lead_time_days, f('lead_time_days'), 0, 3650);
  return out;
}

/**
 * บันทึกรหัส+เงื่อนไขของ supplier คนเดียวกับรุ่นย่อยนี้ (upsert เฉพาะแถวของ supplier นั้น — ไม่แตะ supplier อื่น)
 * รหัส supplier ซ้ำกับรุ่นย่อยอื่นของ supplier เดียวกัน → SUPPLIER_CODE_TAKEN
 */
async function upsertSupplier(variant, input, t) {
  const r = input.settings ? input : prepSupplierRow(input);
  const supplier = await m.Supplier.findByPk(r.supplier_id, { transaction: t });
  if (!supplier) throw bad('INVALID_SUPPLIER', 'Supplier not found', { field: 'supplier_id' });
  if (r.supplier_sku) {
    const other = await m.SupplierProductCode.findOne({
      where: { supplier_id: supplier.id, supplier_sku: r.supplier_sku, variant_id: { [Op.ne]: variant.id } }, transaction: t,
      include: [{ model: m.Product, as: 'variant', attributes: ['id', 'sku', 'name'] }],
    });
    if (other) throw conflict('SUPPLIER_CODE_TAKEN', `${supplier.name}: code ${r.supplier_sku} is already ${other.variant?.sku}`, { supplier: supplier.name, code: r.supplier_sku, sku: other.variant?.sku, variant_id: other.variant_id });
  }
  let code = await m.SupplierProductCode.findOne({ where: { supplier_id: supplier.id, variant_id: variant.id }, transaction: t, lock: t.LOCK.UPDATE });
  const patch = { supplier_sku: r.supplier_sku, supplier_part_no: r.supplier_part_no };
  if (r.is_preferred !== undefined) patch.is_preferred = r.is_preferred;
  if (code) await code.update(patch, { transaction: t });
  else code = await m.SupplierProductCode.create({ supplier_id: supplier.id, variant_id: variant.id, currency_code: supplier.currency, ...patch, is_preferred: !!patch.is_preferred }, { transaction: t });
  if (Object.keys(r.settings).length) {
    const [st] = await m.SupplierVariantSetting.findOrCreate({ where: { supplier_id: supplier.id, variant_id: variant.id }, defaults: {}, transaction: t });
    const unitChanged = r.settings.purchase_unit !== undefined && (r.settings.purchase_unit || null) !== (st.purchase_unit || null);
    await st.update(r.settings, { transaction: t });
    // เปลี่ยนหน่วยซื้อ → ราคาล่าสุดต้องเป็นของหน่วยใหม่ (กฎ D31)
    if (unitChanged) await require('./purchaseService').refreshLastPrice(supplier.id, variant.id, t);
  }
  if (code.is_preferred) {
    await m.SupplierProductCode.update({ is_preferred: false }, { where: { variant_id: variant.id, id: { [Op.ne]: code.id } }, transaction: t });
  }
  await syncPreferred(variant, t);
  return code;
}

/** supplier หลัก → products.default_supplier_id / supplier_sku (ช่องเดิม ใช้ค้นหาและหน้าจอเดิม) */
async function syncPreferred(variant, t) {
  const pref = await m.SupplierProductCode.findOne({ where: { variant_id: variant.id, is_preferred: true }, transaction: t });
  await variant.update({ default_supplier_id: pref ? pref.supplier_id : null, supplier_sku: pref ? pref.supplier_sku : null }, { transaction: t, hooks: false });
}

/** แทนรายการ supplier ทั้งชุดจากฟอร์มสินค้า: แถวที่ไม่อยู่ในรายการถูกลบ (ไม่กระทบ PO เก่า เพราะ PO เก็บสแนปช็อต) */
async function saveSuppliers(variant, list, t) {
  if (!Array.isArray(list)) throw bad('INVALID_VALUE', 'suppliers must be an array', { field: 'suppliers' });
  const rows = list.map(prepSupplierRow);
  const ids = rows.map((r) => r.supplier_id);
  if (new Set(ids).size !== ids.length) throw bad('DUPLICATE_ITEM', 'A supplier appears twice', { field: 'suppliers' });
  if (rows.filter((r) => r.is_preferred).length > 1) throw bad('INVALID_VALUE', 'Only one preferred supplier', { field: 'suppliers' });
  const gone = { variant_id: variant.id, ...(ids.length ? { supplier_id: { [Op.notIn]: ids } } : {}) };
  await m.SupplierProductCode.destroy({ where: gone, transaction: t });
  await m.SupplierVariantSetting.destroy({ where: gone, transaction: t });
  // ล้างรหัสก่อน แล้วค่อยใส่ใหม่ (สลับรหัสระหว่างรุ่นย่อยของ supplier เดียวกันในฟอร์มเดียวได้)
  for (const r of rows) await upsertSupplier(variant, { ...r, is_preferred: r.is_preferred ?? false }, t);
  if (rows.length && !rows.some((r) => r.is_preferred)) {
    const first = await m.SupplierProductCode.findOne({ where: { variant_id: variant.id, supplier_id: rows[0].supplier_id }, transaction: t });
    await first.update({ is_preferred: true }, { transaction: t });
    await syncPreferred(variant, t);
  }
}

// ---------- สินค้าแม่ + รุ่นย่อย ----------
const VARIANT_FIELDS = ['variant_name', 'unit', 'specs', 'price_retail', 'price_wholesale', 'price_dealer', 'cost_price', 'min_stock', 'target_stock',
  'warranty_months', 'warranty_km', 'warranty_terms', 'is_stocked', 'is_active', 'model'];
const variantName = (master, v) => (v.variant_name ? `${master.name} ${v.variant_name}`.slice(0, 191) : master.name);

function prepMaster(data, isCreate) {
  const row = {};
  if (isCreate || data.name !== undefined) row.name = req(data.name, 191, 'name');
  for (const k of ['name_th', 'name_en']) if (data[k] !== undefined) row[k] = clean(data[k], 191, k);
  for (const k of ['category_id', 'brand_id']) if (data[k] !== undefined) row[k] = blank(data[k]) ? null : money.int(data[k], k, 1);
  if (data.description !== undefined) row.description = blank(data.description) ? null : String(data.description).slice(0, 5000);
  if (data.is_active !== undefined) row.is_active = !!data.is_active;
  return row;
}

function prepVariant(v, i) {
  if (v.sku !== undefined && v.sku !== null && v.sku !== '' && !v.id) throw bad('SKU_AUTO', 'SKU is generated automatically', { field: `variants[${i}].sku` });
  const row = {};
  for (const k of VARIANT_FIELDS) if (v[k] !== undefined) row[k] = v[k];
  if (row.variant_name !== undefined) row.variant_name = clean(row.variant_name, 100, `variants[${i}].variant_name`);
  if (row.unit !== undefined) row.unit = clean(row.unit, 30, `variants[${i}].unit`);
  if (row.model !== undefined) row.model = clean(row.model, 100, `variants[${i}].model`);
  if (row.warranty_terms !== undefined) row.warranty_terms = clean(row.warranty_terms, 255, `variants[${i}].warranty_terms`);
  for (const k of ['price_retail', 'price_wholesale', 'price_dealer', 'cost_price', 'min_stock']) if (row[k] != null) row[k] = money.int(row[k], `variants[${i}].${k}`, 0);
  if (row.target_stock !== undefined) row.target_stock = row.target_stock === null || row.target_stock === '' ? null : money.int(row.target_stock, `variants[${i}].target_stock`, 0, 1000000);
  if (row.warranty_months != null) row.warranty_months = money.int(row.warranty_months, 'warranty_months', 0, 600);
  if (row.warranty_km != null) row.warranty_km = money.int(row.warranty_km, 'warranty_km', 0, 10000000);
  if (row.specs !== undefined && (row.specs === null || typeof row.specs !== 'object' || Array.isArray(row.specs))) throw bad('INVALID_VALUE', 'specs must be an object', { field: `variants[${i}].specs` });
  for (const k of ['is_stocked', 'is_active']) if (row[k] !== undefined) row[k] = !!row[k];
  return row;
}

async function saveVariantParts(variant, v, t) {
  if (v.part_numbers !== undefined) await saveParts(variant, v.part_numbers, t);
  if (v.barcodes !== undefined) await saveBarcodes(variant, v.barcodes, t);
  if (v.suppliers !== undefined) await saveSuppliers(variant, v.suppliers, t);
  if (v.fitments !== undefined) {
    const ms = require('./masterService');
    await ms.saveFitments(variant.id, ms.prepFitments(v.fitments), t);
  }
}

const masterInclude = () => [
  { model: m.Category, as: 'category', attributes: ['id', 'name', 'name_th', 'name_en', 'spec_schema', 'sku_prefix'] },
  { model: m.Brand, as: 'brand', attributes: ['id', 'name'] },
  { model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] },
  { model: m.Product, as: 'variants', include: [
    { model: m.PartNumber, as: 'part_numbers', include: [{ model: m.Manufacturer, as: 'manufacturer', attributes: ['id', 'name'] }] },
    { model: m.Barcode, as: 'barcodes' },
    { model: m.SupplierProductCode, as: 'supplier_codes', include: [{ model: m.Supplier, as: 'supplier', attributes: ['id', 'code', 'name', 'currency'] }] },
    { model: m.SupplierVariantSetting, as: 'supplier_settings' },
    { model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] },
    { model: m.ProductFitment, as: 'fitments', attributes: ['id', 'make', 'model', 'chassis', 'year_from', 'year_to', 'engine', 'drive', 'position', 'note'] },
  ] },
];

/** รวม settings เข้าแถว supplier ของแต่ละรุ่นย่อย + ยอดคงเหลือ */
async function shapeMaster(pm) {
  const json = pm.toJSON();
  const ids = json.variants.map((v) => v.id);
  const sums = ids.length ? await m.StockLot.findAll({
    where: { product_id: { [Op.in]: ids }, qty_remaining: { [Op.gt]: 0 } },
    attributes: ['product_id', [m.sequelize.fn('SUM', m.sequelize.col('qty_remaining')), 'qty']], group: ['product_id'], raw: true,
  }) : [];
  const qty = new Map(sums.map((s) => [s.product_id, Number(s.qty)]));
  json.variants = json.variants.sort((a, b) => a.id - b.id).map((v) => {
    const settings = new Map((v.supplier_settings || []).map((s) => [s.supplier_id, s]));
    const suppliers = (v.supplier_codes || []).map((c) => {
      const s = settings.get(c.supplier_id) || {};
      return { ...c, purchase_unit: s.purchase_unit ?? null, conversion_factor: s.conversion_factor ?? 1, moq: s.moq ?? 0, pack_size: s.pack_size ?? 0, lead_time_days: s.lead_time_days ?? 0 };
    }).sort((a, b) => Number(b.is_preferred) - Number(a.is_preferred) || a.id - b.id);
    const { supplier_codes, supplier_settings, ...rest } = v;
    return { ...rest, suppliers, stock_qty: qty.get(v.id) || 0 };
  });
  return json;
}

async function getMaster(id, t) {
  const pm = await m.ProductMaster.findByPk(id, { include: masterInclude(), transaction: t });
  if (!pm) throw notFound('Product');
  return shapeMaster(pm);
}

async function listMasters(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.q) {
    const like = `%${query.q}%`;
    const esc = m.sequelize.escape(like);
    where[Op.or] = [{ name: { [Op.like]: like } }, { id: { [Op.in]: m.sequelize.literal(`(SELECT master_id FROM products WHERE sku LIKE ${esc} OR name LIKE ${esc} OR mpn LIKE ${esc})`) } }];
  }
  if (query.category_id) where.category_id = query.category_id;
  const { rows, count } = await m.ProductMaster.findAndCountAll({
    where, limit, offset, distinct: true, order: [['name', 'ASC']],
    include: [{ model: m.Category, as: 'category', attributes: ['id', 'name', 'name_th', 'name_en', 'sku_prefix'] }, { model: m.Brand, as: 'brand', attributes: ['id', 'name'] },
      { model: m.Product, as: 'variants', attributes: ['id', 'sku', 'variant_name', 'price_retail', 'is_active'] }],
  });
  return { rows, count, page, limit };
}

/** ชื่อ/หมวด/ยี่ห้อ/คำอธิบายของสินค้าแม่ → คัดลอกลงทุกรุ่นย่อย (หน้าขาย/รายงานอ่านจาก products) · SKU เดิมไม่เปลี่ยนแม้ย้ายหมวด */
async function syncVariants(pm, t) {
  for (const v of await m.Product.findAll({ where: { master_id: pm.id }, transaction: t })) {
    await v.update({ name: variantName(pm, v), category_id: pm.category_id, brand_id: pm.brand_id, description: pm.description }, { transaction: t });
  }
}

async function createVariantIn(pm, v, i, t) {
  const row = prepVariant(v, i);
  const variant = await m.Product.create({
    ...row, master_id: pm.id, name: variantName(pm, row), category_id: pm.category_id, brand_id: pm.brand_id, description: pm.description,
  }, { transaction: t });
  await saveVariantParts(variant, v, t);
  return variant;
}

function createMaster(data, actor) {
  return tx(null, async (t) => {
    const row = prepMaster(data, true);
    const variants = Array.isArray(data.variants) && data.variants.length ? data.variants : [{}];
    if (variants.length > 200) throw bad('TOO_MANY', 'At most 200 variants', { field: 'variants' });
    if (row.category_id) await m.skuPrefixFor(row.category_id, t); // หมวดไม่มี prefix → แจ้งก่อนสร้างอะไร
    const pm = await m.ProductMaster.create(row, { transaction: t });
    const created = [];
    for (const [i, v] of variants.entries()) created.push(await createVariantIn(pm, v, i, t));
    await common.audit(actor, 'create', 'product_masters', pm.id, { name: pm.name, skus: created.map((c) => c.sku) }, t);
    return pm.id;
  }).then((id) => getMaster(id));
}

/**
 * แก้สินค้าแม่: variants ที่มี id = แก้ (SKU แก้ไม่ได้), ไม่มี id = เพิ่มรุ่นใหม่ · รุ่นที่ไม่ได้ส่งมาไม่ถูกลบ (ปิดใช้งานด้วย is_active = false)
 */
function updateMaster(id, data, actor) {
  return tx(null, async (t) => {
    const pm = await m.ProductMaster.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!pm) throw notFound('Product');
    const patch = prepMaster(data, false);
    if (patch.category_id && patch.category_id !== pm.category_id) await m.skuPrefixFor(patch.category_id, t);
    await pm.update(patch, { transaction: t });
    await syncVariants(pm, t);
    const changes = { fields: Object.keys(patch), added: [], updated: [] };
    for (const [i, v] of (Array.isArray(data.variants) ? data.variants : []).entries()) {
      if (v.id) {
        const variant = await m.Product.findOne({ where: { id: v.id, master_id: pm.id }, transaction: t, lock: t.LOCK.UPDATE });
        if (!variant) throw bad('INVALID_VARIANT', `variants[${i}] does not belong to this product`, { field: `variants[${i}].id` });
        if (v.sku !== undefined && v.sku !== variant.sku) throw bad('SKU_LOCKED', 'SKU cannot be changed', { field: `variants[${i}].sku` });
        const row = prepVariant({ ...v, sku: undefined }, i);
        const before = { price_retail: variant.price_retail, price_wholesale: variant.price_wholesale, price_dealer: variant.price_dealer };
        common.assertPriceEdit(actor, variant, row); // SEC-10
        await variant.update({ ...row, name: variantName(pm, { variant_name: row.variant_name !== undefined ? row.variant_name : variant.variant_name }) }, { transaction: t });
        await saveVariantParts(variant, v, t);
        changes.updated.push({ sku: variant.sku, before, after: { price_retail: variant.price_retail, price_wholesale: variant.price_wholesale, price_dealer: variant.price_dealer } });
      } else {
        const c = await createVariantIn(pm, v, i, t);
        changes.added.push(c.sku);
      }
    }
    await common.audit(actor, 'update', 'product_masters', pm.id, changes, t);
    return pm.id;
  }).then((mid) => getMaster(mid));
}

async function addMasterImage(id, path) {
  if (!(await m.ProductMaster.findByPk(id))) throw notFound('Product');
  const sort = await m.ProductImage.count({ where: { master_id: id } });
  return m.ProductImage.create({ master_id: id, path, sort });
}
async function removeMasterImage(id, imageId) {
  const img = await m.ProductImage.findOne({ where: { id: imageId, master_id: id } });
  if (!img) throw notFound('Image');
  await img.destroy();
  return img.path;
}

/**
 * ทางเดิม POST/PUT /products (ฟอร์มเก่า, นำเข้า Excel): ช่องเดี่ยว mpn / barcode / default_supplier_id + supplier_sku
 * → บันทึกลงตารางใหม่เป็นค่า "หลัก" โดยไม่ลบค่าอื่นที่มีอยู่
 */
async function syncLegacy(variant, data, t) {
  if (data.mpn !== undefined) {
    const mpn = clean(data.mpn, 80, 'mpn');
    await m.PartNumber.update({ is_primary: false }, { where: { variant_id: variant.id }, transaction: t });
    if (mpn) {
      const norm = normPart(mpn);
      const ex = await m.PartNumber.findOne({ where: { variant_id: variant.id, part_no_norm: norm, type: 'MPN' }, transaction: t });
      if (ex) await ex.update({ is_primary: true, part_no: mpn }, { transaction: t });
      else {
        const brand = variant.brand_id ? await m.Brand.findByPk(variant.brand_id, { transaction: t }) : null;
        const manufacturer_id = brand ? (await m.Manufacturer.findOrCreate({ where: { name: brand.name }, defaults: { name: brand.name }, transaction: t }))[0].id : null;
        await m.PartNumber.create({ variant_id: variant.id, manufacturer_id, type: 'MPN', part_no: mpn, part_no_norm: norm, is_primary: true }, { transaction: t });
      }
    }
  }
  if (data.barcode !== undefined) {
    const code = clean(data.barcode, 50, 'barcode');
    await m.Barcode.update({ is_primary: false }, { where: { variant_id: variant.id }, transaction: t });
    if (code) {
      const ex = await m.Barcode.findOne({ where: { code }, transaction: t });
      if (ex && ex.variant_id !== variant.id) throw conflict('BARCODE_TAKEN', `Barcode ${code} already used`, { code });
      if (ex) await ex.update({ is_primary: true }, { transaction: t });
      else await m.Barcode.create({ variant_id: variant.id, code, type: guessType(code), source: 'manufacturer', is_primary: true }, { transaction: t });
    }
  }
  if (data.default_supplier_id !== undefined || data.supplier_sku !== undefined) {
    const supplierId = data.default_supplier_id !== undefined ? data.default_supplier_id : variant.default_supplier_id;
    if (supplierId) await upsertSupplier(variant, { supplier_id: supplierId, supplier_sku: data.supplier_sku !== undefined ? data.supplier_sku : variant.supplier_sku, is_preferred: true }, t);
    else await m.SupplierProductCode.update({ is_preferred: false }, { where: { variant_id: variant.id }, transaction: t });
  }
}

// ---------- ค้นหา ----------
const variantInclude = (supplierId) => [
  { model: m.ProductMaster, as: 'master', attributes: ['id', 'name'], include: [{ model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] }] },
  { model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] },
  { model: m.Category, as: 'category', attributes: ['id', 'name', 'name_th', 'name_en', 'sku_prefix'] },
  { model: m.Brand, as: 'brand', attributes: ['id', 'name'] },
  { model: m.PartNumber, as: 'part_numbers', attributes: ['id', 'type', 'part_no', 'is_primary', 'manufacturer_id'], include: [{ model: m.Manufacturer, as: 'manufacturer', attributes: ['id', 'name'] }] },
  ...(supplierId ? [
    { model: m.SupplierProductCode, as: 'supplier_codes', required: false, where: { supplier_id: supplierId } },
    { model: m.SupplierVariantSetting, as: 'supplier_settings', required: false, where: { supplier_id: supplierId } },
  ] : []),
];

/**
 * รุ่นย่อยในรูปที่หน้า PO ใช้: SKU, ชื่อ, MPN, รูป + (เมื่อระบุ supplier) รหัส/หน่วยซื้อ/ตัวคูณ/ราคาล่าสุด/MOQ ของ supplier นั้นเท่านั้น
 * ไม่มี mapping ของ supplier นี้ → has_mapping = false (หน้าจอถามรหัส supplier ครั้งเดียวแล้วบันทึก) · ไม่คัดลอกรหัสของร้านอื่น
 */
/** รายละเอียดราคาล่าสุด (กฎ D31): ที่มา received/ordered + หน่วย/เรต/VAT/ส่วนลด/จำนวน ของรายการนั้น */
const lastPriceInfo = (code) => ({
  last_price_source: code?.last_price_source || null, last_purchase_unit: code?.last_purchase_unit || null, last_po_id: code?.last_po_id || null,
  last_exchange_rate: code?.last_exchange_rate ?? null, last_tax_rate: code?.last_tax_rate ?? null, last_discount_amount: code?.last_discount_amount ?? null, last_qty: code?.last_qty ?? null,
});

function shapeVariant(v, supplierId) {
  const j = v.toJSON ? v.toJSON() : v;
  const code = (j.supplier_codes || [])[0] || null;
  const st = (j.supplier_settings || [])[0] || null;
  const images = j.images?.length ? j.images : (j.master?.images || []);
  const mpn = (j.part_numbers || []).find((p) => p.type === 'MPN' && p.is_primary) || (j.part_numbers || []).find((p) => p.type === 'MPN');
  const oem = (j.part_numbers || []).find((p) => p.type === 'OEM');
  const { supplier_codes, supplier_settings, ...rest } = j;
  return {
    ...rest, images, mpn: mpn?.part_no || j.mpn || null, oem: oem?.part_no || null, master_name: j.master?.name || j.name,
    ...(supplierId ? {
      has_mapping: !!code, supplier_code: code?.supplier_sku || null, supplier_part_no: code?.supplier_part_no || null,
      last_purchase_price: code?.last_purchase_price ?? null, last_purchase_date: code?.last_purchase_date || null, currency_code: code?.currency_code || null,
      ...lastPriceInfo(code),
      purchase_unit: st?.purchase_unit || j.unit || null, conversion_factor: st?.conversion_factor || 1, moq: st?.moq || 0, pack_size: st?.pack_size || 0, lead_time_days: st?.lead_time_days || 0,
    } : {}),
  };
}

/** ค้นแคตตาล็อก: ทุกคำต้องเจอในชื่อ / SKU / barcode / เลขอะไหล่ / รหัส supplier / สเปก */
async function search(query) {
  const { limit, offset, page } = common.paging({ limit: 30, ...query });
  const supplierId = query.supplier_id ? money.int(query.supplier_id, 'supplier_id', 1) : null;
  const words = String(query.q || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const and = [];
  for (const w of words) {
    const like = { [Op.like]: `%${w}%` };
    const esc = m.sequelize.escape(`%${w}%`);
    const escN = m.sequelize.escape(`%${normPart(w)}%`);
    and.push({ [Op.or]: [
      { name: like }, { sku: like }, { barcode: like }, { model: like }, { variant_name: like },
      { id: { [Op.in]: m.sequelize.literal(`(SELECT variant_id FROM part_numbers WHERE part_no_norm LIKE ${escN})`) } },
      { id: { [Op.in]: m.sequelize.literal(`(SELECT variant_id FROM barcodes WHERE code LIKE ${esc})`) } },
      { id: { [Op.in]: m.sequelize.literal(`(SELECT variant_id FROM supplier_product_codes WHERE supplier_sku LIKE ${esc} OR supplier_part_no LIKE ${esc})`) } },
      m.sequelize.where(m.sequelize.cast(m.sequelize.col('Product.specs'), 'CHAR'), { [Op.like]: `%${w}%` }),
    ] });
  }
  const where = { ...(and.length ? { [Op.and]: and } : {}), ...(query.active === '0' ? {} : { is_active: true }) };
  if (query.category_id) where.category_id = query.category_id;
  if (query.mapped === '1' && supplierId) (where[Op.and] ||= []).push({ id: { [Op.in]: m.sequelize.literal(`(SELECT variant_id FROM supplier_product_codes WHERE supplier_id = ${supplierId})`) } });
  const { rows, count } = await m.Product.findAndCountAll({ where, include: variantInclude(supplierId), limit, offset, order: [['name', 'ASC']], distinct: true });
  return { rows: rows.map((r) => shapeVariant(r, supplierId)), count, page, limit };
}

/**
 * หา variant ตัวเดียวจากรหัสที่สแกน/พิมพ์ เรียงความสำคัญ: barcode → SKU → รหัส supplier (ของ supplier ที่ระบุ) → เลขอะไหล่ (+ ผู้ผลิต)
 * เลขอะไหล่ที่ตรงหลายรุ่น (คนละผู้ผลิต) → คืน candidates ให้ผู้ใช้เลือก
 */
async function lookup(query) {
  const code = clean(query.code, 80, 'code');
  if (!code) throw bad('REQUIRED', 'code is required', { field: 'code' });
  const supplierId = query.supplier_id ? money.int(query.supplier_id, 'supplier_id', 1) : null;
  const inc = variantInclude(supplierId);
  const one = async (where, match_by) => {
    const v = await m.Product.findOne({ where, include: inc });
    return v ? { match_by, variant: shapeVariant(v, supplierId), candidates: [] } : null;
  };
  const bc = await m.Barcode.findOne({ where: { code } });
  let r = (bc && await one({ id: bc.variant_id }, 'barcode')) || await one({ barcode: code }, 'barcode') || await one({ sku: code }, 'sku');
  if (r) return r;
  if (supplierId) {
    const sc = await m.SupplierProductCode.findOne({ where: { supplier_id: supplierId, [Op.or]: [{ supplier_sku: code }, { supplier_part_no: code }] } });
    if (sc && (r = await one({ id: sc.variant_id }, 'supplier_code'))) return r;
  }
  const pnWhere = { part_no_norm: normPart(code) };
  if (query.manufacturer_id) pnWhere.manufacturer_id = query.manufacturer_id;
  else if (query.manufacturer) {
    const man = await m.Manufacturer.findOne({ where: { name: String(query.manufacturer).trim() } });
    if (man) pnWhere.manufacturer_id = man.id;
  }
  const ids = [...new Set((await m.PartNumber.findAll({ where: pnWhere, attributes: ['variant_id'] })).map((p) => p.variant_id))];
  if (ids.length === 1) return one({ id: ids[0] }, 'part_number');
  if (ids.length > 1) {
    const vs = await m.Product.findAll({ where: { id: { [Op.in]: ids } }, include: inc });
    return { match_by: 'part_number', variant: null, candidates: vs.map((v) => shapeVariant(v, supplierId)) };
  }
  throw notFound('Product');
}

// ---------- supplier ของรุ่นย่อย ----------
async function variantSuppliers(variantId) {
  const v = await m.Product.findByPk(variantId, { attributes: ['id', 'sku', 'name', 'unit'] });
  if (!v) throw notFound('Variant');
  const codes = await m.SupplierProductCode.findAll({ where: { variant_id: v.id }, include: [{ model: m.Supplier, as: 'supplier', attributes: ['id', 'code', 'name', 'currency'] }], order: [['is_preferred', 'DESC'], ['id', 'ASC']] });
  const settings = new Map((await m.SupplierVariantSetting.findAll({ where: { variant_id: v.id } })).map((s) => [s.supplier_id, s]));
  return {
    variant: v,
    rows: codes.map((c) => {
      const s = settings.get(c.supplier_id);
      return { ...c.toJSON(), purchase_unit: s?.purchase_unit || v.unit || null, conversion_factor: s?.conversion_factor || 1, moq: s?.moq || 0, pack_size: s?.pack_size || 0, lead_time_days: s?.lead_time_days || 0 };
    }),
  };
}

function saveVariantSupplier(variantId, data, actor) {
  return tx(null, async (t) => {
    const v = await m.Product.findByPk(variantId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!v) throw notFound('Variant');
    const row = prepSupplierRow(data);
    const code = await upsertSupplier(v, row, t);
    await common.audit(actor, 'save', 'supplier_product_codes', code.id, { sku: v.sku, supplier_id: row.supplier_id, supplier_sku: row.supplier_sku, settings: row.settings }, t);
    return code.id;
  }).then(() => variantSuppliers(variantId));
}

// ---------- ผู้ผลิต (ข้อมูลหลัก) ----------
const manufacturers = {
  async list(query) {
    const { limit, offset, page } = common.paging(query);
    const where = {};
    if (query.q) where.name = { [Op.like]: `%${query.q}%` };
    if (query.active === '1') where.is_active = true;
    const { rows, count } = await m.Manufacturer.findAndCountAll({ where, limit, offset, order: [['name', 'ASC']] });
    return { rows, count, page, limit };
  },
  async get(id) { const r = await m.Manufacturer.findByPk(id); if (!r) throw notFound('Manufacturer'); return r; },
  async create(data, actor) {
    const r = await m.Manufacturer.create({ name: req(data.name, 100, 'name'), country: clean(data.country, 60, 'country'), is_active: data.is_active ?? true });
    await common.audit(actor, 'create', 'manufacturers', r.id, { name: r.name });
    return r;
  },
  async update(id, data, actor) {
    const r = await m.Manufacturer.findByPk(id);
    if (!r) throw notFound('Manufacturer');
    const patch = {};
    if (data.name !== undefined) patch.name = req(data.name, 100, 'name');
    if (data.country !== undefined) patch.country = clean(data.country, 60, 'country');
    if (data.is_active !== undefined) patch.is_active = !!data.is_active;
    await r.update(patch);
    await common.audit(actor, 'update', 'manufacturers', r.id, { fields: Object.keys(patch) });
    return r;
  },
};

module.exports = {
  lastPriceInfo,
  internalBarcode, ean13Check, validEan13, normPart,
  listMasters, getMaster, createMaster, updateMaster, addMasterImage, removeMasterImage,
  saveParts, saveBarcodes, addInternalBarcode, receiptLabels, createReceiptBarcodes, upsertSupplier, saveSuppliers, syncLegacy,
  search, lookup, shapeVariant, variantInclude, variantSuppliers, saveVariantSupplier, manufacturers, prepSupplierRow,
};
