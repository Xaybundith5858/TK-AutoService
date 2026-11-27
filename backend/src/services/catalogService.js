// แคตตาล็อกสำหรับหน้าขาย: ชุดสินค้า (product sets) และการนำเข้าสินค้า + ยอดยกมา
const m = require('../models');
const { Op, tx } = m;
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');

const PRODUCT_ATTR = ['id', 'sku', 'name', 'unit', 'price_retail', 'price_wholesale', 'price_dealer', 'is_active', 'is_stocked'];

// ---------- ชุดสินค้า ----------
const setInclude = [
  { model: m.ProductSetItem, as: 'items', include: [{ model: m.Product, as: 'product', attributes: PRODUCT_ATTR,
    include: [{ model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] }] }] },
  { model: m.Category, as: 'category', attributes: ['id', 'name', 'name_th', 'name_en'] },
  { model: m.Brand, as: 'brand', attributes: ['id', 'name'] },
];

async function stockMap(productIds, t) {
  if (!productIds.length) return new Map();
  const sums = await m.StockLot.findAll({
    where: { product_id: { [Op.in]: productIds }, qty_remaining: { [Op.gt]: 0 } },
    attributes: ['product_id', [m.sequelize.fn('SUM', m.sequelize.col('qty_remaining')), 'qty']], group: ['product_id'], raw: true, transaction: t,
  });
  return new Map(sums.map((s) => [s.product_id, Number(s.qty)]));
}

/** เติมยอดคงเหลือของแต่ละรายการ และจำนวนชุดที่ขายได้ = min(คงเหลือ ÷ จำนวนต่อชุด) */
async function withStock(sets) {
  const ids = [...new Set(sets.flatMap((s) => s.items.map((i) => i.product_id)))];
  const qty = await stockMap(ids);
  const out = sets.map((s) => {
    const json = s.toJSON();
    json.items = json.items.map((i) => ({ ...i, product: { ...i.product, stock_qty: qty.get(i.product_id) || 0 } }));
    json.available = json.items.length ? Math.min(...json.items.map((i) => Math.floor((qty.get(i.product_id) || 0) / i.qty))) : 0;
    return json;
  });
  return out;
}

async function listSets(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.q) where[Op.or] = [{ name: { [Op.like]: `%${query.q}%` } }, { code: { [Op.like]: `%${query.q}%` } }];
  if (query.active === '1') where.is_active = true;
  if (query.category_id) where.category_id = query.category_id;
  const { rows, count } = await m.ProductSet.findAndCountAll({ where, limit, offset, order: [['name', 'ASC'], [{ model: m.ProductSetItem, as: 'items' }, 'id', 'ASC']], include: setInclude, distinct: true });
  return { rows: await withStock(rows), count, page, limit };
}

async function getSet(id) {
  const s = await m.ProductSet.findByPk(id, { include: setInclude, order: [[{ model: m.ProductSetItem, as: 'items' }, 'id', 'ASC']] });
  if (!s) throw notFound('Product set');
  return (await withStock([s]))[0];
}

async function parseSet(data, isCreate, t) {
  const row = {};
  if (isCreate || data.name !== undefined) {
    if (typeof data.name !== 'string' || !data.name.trim()) throw bad('REQUIRED', 'name is required', { field: 'name' });
    row.name = data.name.trim().slice(0, 191);
  }
  for (const k of ['category_id', 'brand_id']) if (data[k] !== undefined) row[k] = data[k] ? money.int(data[k], k, 1) : null;
  if (data.note !== undefined) row.note = data.note ? String(data.note).slice(0, 255) : null;
  if (data.is_active !== undefined) row.is_active = !!data.is_active;
  if (data.code) row.code = String(data.code).trim().slice(0, 30);
  let items;
  if (isCreate || data.items !== undefined) {
    if (!Array.isArray(data.items) || data.items.length === 0) throw bad('NO_ITEMS', 'At least one item is required');
    const seen = new Set();
    items = [];
    for (const [i, it] of data.items.entries()) {
      const product_id = money.int(it.product_id, `items[${i}].product_id`, 1);
      if (seen.has(product_id)) throw bad('DUPLICATE_ITEM', `Product ${product_id} appears twice`);
      seen.add(product_id);
      if (!(await m.Product.findByPk(product_id, { transaction: t }))) throw bad('INVALID_PRODUCT', `Product ${product_id} not found`);
      items.push({ product_id, qty: money.int(it.qty, `items[${i}].qty`, 1, 100) });
    }
  }
  return { row, items };
}

function createSet(data, user) {
  return tx(null, async (t) => {
    const { row, items } = await parseSet(data, true, t);
    if (!row.code) row.code = await common.nextNumber('SET', t);
    const s = await m.ProductSet.create(row, { transaction: t });
    await m.ProductSetItem.bulkCreate(items.map((i) => ({ ...i, set_id: s.id })), { transaction: t });
    await common.audit(user, 'create', 'product_sets', s.id, { code: s.code, items }, t);
    return s.id;
  }).then(getSet);
}

function updateSet(id, data, user) {
  return tx(null, async (t) => {
    const s = await m.ProductSet.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!s) throw notFound('Product set');
    const { row, items } = await parseSet(data, false, t);
    await s.update(row, { transaction: t });
    if (items) {
      await m.ProductSetItem.destroy({ where: { set_id: s.id }, transaction: t });
      await m.ProductSetItem.bulkCreate(items.map((i) => ({ ...i, set_id: s.id })), { transaction: t });
    }
    await common.audit(user, 'update', 'product_sets', s.id, { fields: Object.keys(row), items }, t);
    return s.id;
  }).then(getSet);
}

// ---------- นำเข้าสินค้า + ยอดยกมา ----------
const MAX_IMPORT = 2000;
const master = () => require('./masterService'); // โหลดตอนใช้ (กันวน require)
const blank = (v) => v === undefined || v === null || String(v).trim() === '';
const cleanText = (v, max) => (blank(v) ? null : String(v).trim().slice(0, max));

/** ตัวเลขจาก Excel: ตัดคอมมา/ช่องว่าง ต้องเป็นจำนวนเต็ม >= 0 */
function intCell(v, field, max) {
  if (blank(v)) return null;
  const s = String(v).replace(/[,\s]/g, '');
  if (!/^\d+$/.test(s)) throw bad('INVALID_NUMBER', field, { field });
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n > max) throw bad('INVALID_NUMBER', field, { field });
  return n;
}

/**
 * รถที่ใส่ได้ในไฟล์นำเข้า: "ยี่ห้อ|รุ่น|ปีเริ่ม-ปีสิ้นสุด|ตำแหน่ง" หลายคันคั่นด้วย ; เช่น "Toyota|Hilux Revo|2015-2024|ໜ້າ; Isuzu|D-Max|2020-"
 * ช่องหลังยี่ห้อเว้นได้ · ปี "2020-" = 2020 ขึ้นไป · "2020" = ปีเดียว
 */
function parseFitmentCell(v) {
  if (blank(v)) return null;
  return String(v).split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [make, model, years, position] = s.split('|').map((x) => (x || '').trim());
    const f = { make, model, position };
    if (years) {
      const mt = years.match(/^(\d{4})?\s*(-)?\s*(\d{4})?$/);
      if (!mt || (!mt[1] && !mt[3])) throw bad('INVALID_VALUE', 'fitment', { field: 'fitment' });
      f.year_from = mt[1] || null;
      f.year_to = mt[2] ? (mt[3] || null) : (mt[3] || mt[1]);
    }
    return f;
  });
}

/**
 * rows: [{ sku, name, category, brand, model, mpn, supplier_sku, unit, barcode, price_retail, price_wholesale, price_dealer, min_stock,
 *          warranty_months, warranty_km, fitment, specs, opening_qty, opening_cost }]
 * - SKU ใหม่ → สร้างสินค้า; SKU ที่มีแล้ว → แก้ข้อมูลเมื่อ update_existing = true ไม่งั้นแจ้ง error
 * - ยอดยกมา (opening_qty > 0) ต้องมีต้นทุนต่อหน่วย และสินค้านั้นต้องยังไม่เคยมีการเคลื่อนไหวของ stock
 * - ตรวจทุกแถวก่อน ถ้ามี error แม้แถวเดียว จะไม่บันทึกอะไรเลย (คืนรายการ error ต่อแถว)
 * - dry_run = true ตรวจอย่างเดียว
 */
function importProducts(data, user, { allowOpening }) {
  return tx(null, async (t) => {
    const rows = data.rows;
    if (!Array.isArray(rows) || rows.length === 0) throw bad('NO_ITEMS', 'rows is required');
    if (rows.length > MAX_IMPORT) throw bad('TOO_MANY_ROWS', `max ${MAX_IMPORT} rows per import`);
    const updateExisting = !!data.update_existing;
    const warehouse = await stock.mustWarehouse(data.warehouse_id || (await stock.defaultWarehouseId(t)), t);

    const categories = await m.Category.findAll({ transaction: t });
    const catByName = new Map();
    for (const c of categories) for (const n of [c.name, c.name_th, c.name_en]) if (n) catByName.set(n.trim().toLowerCase(), c);
    const brands = await m.Brand.findAll({ transaction: t });
    const brandByName = new Map(brands.map((b) => [b.name.trim().toLowerCase(), b]));
    const skus = rows.map((r) => String(r.sku ?? '').trim()).filter(Boolean);
    const existing = new Map((await m.Product.findAll({ where: { sku: { [Op.in]: skus } }, transaction: t })).map((p) => [p.sku, p]));
    const moved = new Set((await m.StockMovement.findAll({
      where: { product_id: { [Op.in]: [...existing.values()].map((p) => p.id) } }, attributes: ['product_id'], group: ['product_id'], raw: true, transaction: t,
    })).map((x) => x.product_id));

    const errors = [];
    const parsed = [];
    const seenSku = new Set();
    const seenBarcode = new Set();
    rows.forEach((r, idx) => {
      const line = idx + 1;
      const err = (field, code) => errors.push({ row: line, field, code });
      try {
        const sku = cleanText(r.sku, 50);
        const name = cleanText(r.name, 191);
        // SKU อัตโนมัติ (เจ้าของ 2026-11-20): ช่อง SKU ว่าง = สินค้าใหม่ · มี SKU = ใช้จับคู่สินค้าที่มีอยู่เท่านั้น
        if (sku && !existing.has(sku)) err('sku', 'SKU_NOT_FOUND');
        if (!name) err('name', 'REQUIRED');
        if (sku && seenSku.has(sku)) err('sku', 'DUPLICATE_IN_FILE');
        if (sku) seenSku.add(sku);
        const barcode = cleanText(r.barcode, 50);
        if (barcode && seenBarcode.has(barcode)) err('barcode', 'DUPLICATE_IN_FILE');
        if (barcode) seenBarcode.add(barcode);
        let category = null;
        if (!blank(r.category)) {
          category = catByName.get(String(r.category).trim().toLowerCase()) || null;
          if (!category) err('category', 'UNKNOWN_CATEGORY');
          else if (!category.sku_prefix && !(sku && existing.has(sku))) err('category', 'CATEGORY_NO_PREFIX');
        }
        const num = (k, max) => { try { return intCell(r[k], k, max); } catch { err(k, 'INVALID_NUMBER'); return null; } };
        // ราคาและต้นทุนในไฟล์เป็นบาท ทศนิยมได้ 2 ตำแหน่ง (กฎ E1) → เก็บเป็นสตางค์
        const baht = (k) => { if (blank(r[k])) return null; try { return money.toBase(money.amount(String(r[k]).replace(/[,\s]/g, ''), k, { allowZero: true }), 'THB', '1'); } catch { err(k, 'INVALID_NUMBER'); return null; } };
        const prices = { price_retail: baht('price_retail'), price_wholesale: baht('price_wholesale'), price_dealer: baht('price_dealer') };
        const min_stock = num('min_stock', 100000);
        const warranty_months = num('warranty_months', 600);
        const warranty_km = num('warranty_km', 10000000);
        let fitments = null;
        try { fitments = parseFitmentCell(r.fitment); if (fitments) fitments = master().prepFitments(fitments); } catch { err('fitment', 'INVALID_FITMENT'); }
        const opening_qty = num('opening_qty', 100000);
        const opening_cost = baht('opening_cost');
        const specs = r.specs && typeof r.specs === 'object' && !Array.isArray(r.specs)
          ? Object.fromEntries(Object.entries(r.specs).filter(([, v]) => !blank(v)).map(([k, v]) => [String(k).slice(0, 50), String(v).trim().slice(0, 100)]))
          : {};
        const prev = sku ? existing.get(sku) : null;
        if (prev && !updateExisting) err('sku', 'SKU_EXISTS');
        if (opening_qty) {
          if (!allowOpening) err('opening_qty', 'FORBIDDEN');
          if (opening_cost === null || opening_cost === 0) err('opening_cost', 'REQUIRED');
          if (prev && moved.has(prev.id)) err('opening_qty', 'HAS_STOCK_HISTORY');
        }
        parsed.push({
          line, prev, brandName: cleanText(r.brand, 100), opening_qty: opening_qty || 0, opening_cost: opening_cost || 0, fitments,
          fields: {
            sku, name, barcode, category_id: category?.id ?? (prev ? prev.category_id : null),
            model: cleanText(r.model, 100), mpn: cleanText(r.mpn, 80), supplier_sku: cleanText(r.supplier_sku, 80), unit: cleanText(r.unit, 30), specs,
            ...(warranty_months !== null ? { warranty_months } : {}), ...(warranty_km !== null ? { warranty_km } : {}),
            ...Object.fromEntries(Object.entries(prices).filter(([, v]) => v !== null)),
            ...(min_stock !== null ? { min_stock } : {}),
          },
        });
      } catch (e) { err('row', e.code || 'INVALID'); }
    });

    // barcode ซ้ำกับสินค้าตัวอื่นในระบบ
    const barcodes = parsed.map((p) => p.fields.barcode).filter(Boolean);
    if (barcodes.length) {
      const taken = await m.Product.findAll({ where: { barcode: { [Op.in]: barcodes } }, attributes: ['sku', 'barcode'], transaction: t });
      for (const tk of taken) {
        const p = parsed.find((x) => x.fields.barcode === tk.barcode);
        if (p && p.fields.sku !== tk.sku) errors.push({ row: p.line, field: 'barcode', code: 'BARCODE_TAKEN' });
      }
    }

    const summary = {
      rows: rows.length,
      create: parsed.filter((p) => !p.prev).length,
      update: parsed.filter((p) => p.prev).length,
      opening_qty: parsed.reduce((a, p) => a + p.opening_qty, 0),
      opening_value_thb: parsed.reduce((a, p) => a + p.opening_qty * p.opening_cost, 0),
      new_brands: [...new Map(parsed.map((p) => p.brandName).filter((b) => b && !brandByName.has(b.toLowerCase()))
        .map((b) => [b.toLowerCase(), b])).values()],
    };
    if (errors.length) return { ok: false, errors, summary };
    if (data.dry_run) return { ok: true, dry_run: true, summary };

    const brandId = async (nameRaw) => {
      if (!nameRaw) return null;
      const key = nameRaw.toLowerCase();
      if (!brandByName.has(key)) brandByName.set(key, await m.Brand.create({ name: nameRaw }, { transaction: t }));
      return brandByName.get(key).id;
    };

    const opening = [];
    for (const p of parsed) {
      const f = { ...p.fields };
      const bid = await brandId(p.brandName);
      if (bid) f.brand_id = bid;
      let product;
      if (p.prev) {
        for (const k of ['barcode', 'model', 'mpn', 'supplier_sku', 'unit']) if (f[k] === null) delete f[k];
        if (!Object.keys(f.specs).length) delete f.specs;
        else f.specs = { ...(p.prev.specs || {}), ...f.specs };
        common.assertPriceEdit(user, p.prev, f); // SEC-10 นำเข้าไฟล์ทับราคาขายเดิม ต้องมีสิทธิ์ราคา
        await p.prev.update(f, { transaction: t });
        product = p.prev;
      } else {
        delete f.sku;
        product = await m.Product.create(f, { transaction: t }); // hook: สินค้าแม่ + SKU อัตโนมัติ
      }
      // เลขอะไหล่/บาร์โค้ดในไฟล์ → ตารางใหม่เป็นค่าหลัก (ค่าอื่นที่มีอยู่ไม่ถูกลบ)
      const legacy = {};
      if (p.fields.mpn) legacy.mpn = p.fields.mpn;
      if (p.fields.barcode) legacy.barcode = p.fields.barcode;
      if (Object.keys(legacy).length) await require('./productMasterService').syncLegacy(product, legacy, t);
      if (p.fitments) await master().saveFitments(product.id, p.fitments, t); // มีช่องรถในไฟล์ → แทนรายการรถเดิมของสินค้านั้น
      if (p.opening_qty) opening.push({ product, qty: p.opening_qty, unit: p.opening_cost });
    }

    let adjustment = null;
    if (opening.length) {
      const number = await common.nextNumber('OPN', t);
      adjustment = await m.StockAdjustment.create({
        number, type: 'adjust', warehouse_id: warehouse.id, adjust_date: money.today(), note: 'ຍອດຍົກມາ / ยอดยกมา / Opening stock', user_id: user.id,
      }, { transaction: t });
      const ref = { type: 'stock_adjustment', id: adjustment.id, no: number };
      for (const o of opening) {
        await stock.addLot({
          product_id: o.product.id, warehouse_id: warehouse.id, qty: o.qty, unit_cost_thb: o.unit,
          source_type: 'adjust', type: 'adjust_in', ref, user, note: 'opening',
        }, t);
        await m.StockAdjustmentItem.create({
          adjustment_id: adjustment.id, product_id: o.product.id, system_qty: 0, counted_qty: null, qty_change: o.qty, cost_thb: o.qty * o.unit, reason: 'opening',
        }, { transaction: t });
        if (!o.product.cost_price) await o.product.update({ cost_price: o.unit }, { transaction: t });
      }
    }
    await common.audit(user, 'import', 'products', null, { ...summary, adjustment: adjustment?.number || null }, t);
    return { ok: true, summary, adjustment: adjustment ? { id: adjustment.id, number: adjustment.number } : null };
  });
}

/**
 * ค่าที่เคยใช้จริง สำหรับช่องเลือก (ไม่ hardcode): หน่วยสินค้า, ค่าสเปกแต่ละช่อง (แยกหมวด), หน่วยของช่องสเปก
 * เรียงตามจำนวนครั้งที่ใช้มาก → น้อย
 */
async function valueOptions() {
  const { Product, Category } = require('../models');
  const count = (map, v) => { const s = String(v ?? '').trim(); if (s) map.set(s, (map.get(s) || 0) + 1); };
  const sorted = (map) => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  const units = new Map(); const specs = new Map(); const specUnits = new Map();
  for (const p of await Product.findAll({ attributes: ['unit', 'specs', 'category_id'], raw: true })) {
    count(units, p.unit);
    const sp = typeof p.specs === 'string' ? JSON.parse(p.specs || '{}') : (p.specs || {});
    for (const [k, v] of Object.entries(sp)) {
      const key = `${p.category_id}:${k}`;
      if (!specs.has(key)) specs.set(key, new Map());
      count(specs.get(key), v);
    }
  }
  const options = {}; // ตัวเลือกที่ตั้งไว้ในหมวด (เช่น สี) มาก่อนค่าที่เคยใช้
  for (const c of await Category.findAll({ attributes: ['id', 'spec_schema'], raw: true })) {
    const schema = typeof c.spec_schema === 'string' ? JSON.parse(c.spec_schema || '[]') : (c.spec_schema || []);
    for (const s of schema) { count(specUnits, s.unit); if (s.options?.length) options[`${c.id}:${s.key}`] = s.options; }
  }
  // หน่วยที่จัดการไว้ (เปิดใช้) + ที่เคยใช้ ไม่ซ้ำ
  const managed = (await require('../models').Unit.findAll({ where: { is_active: true }, order: [['name', 'ASC']], raw: true })).map((u) => u.name);
  const merge = (...lists) => [...new Set(lists.flat())];
  const specOut = {};
  for (const k of new Set([...Object.keys(options), ...specs.keys()])) specOut[k] = merge(options[k] || [], specs.has(k) ? sorted(specs.get(k)) : []);
  return { units: merge(sorted(units).filter((u) => managed.includes(u)), managed), spec_units: merge(managed, sorted(specUnits)), specs: specOut };
}

module.exports = { listSets, getSet, createSet, updateSet, importProducts, valueOptions };
