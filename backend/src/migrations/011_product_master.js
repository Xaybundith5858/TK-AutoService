// 2026-11-20: Product Master → Variant, ผู้ผลิต + เลขอะไหล่, บาร์โค้ดหลายค่า, รหัส/เงื่อนไขซื้อต่อ supplier, สแนปช็อตรายการ PO
// products เดิม = variant (ไม่ย้าย FK) · สร้าง product_masters ให้สินค้าเดิมทีละตัว · ย้าย mpn / barcode / supplier_sku ไปตารางใหม่
// รันซ้ำได้: ตรวจก่อนทุกขั้น (ตาราง/คอลัมน์/แถวที่ทำแล้วข้าม) · ไม่ลบข้อมูล · คอลัมน์เดิม mpn/barcode/supplier_sku คงไว้เป็นค่าหลัก
const { DataTypes: T } = require('sequelize');
const { SKU_PREFIX, categories: SEED_CATEGORIES } = require('../scripts/seedData');

const normPart = (v) => String(v || '').toUpperCase().replace(/[\s\-./]/g, '');
const barcodeType = (c) => (/^\d{13}$/.test(c) ? 'EAN13' : /^\d{12}$/.test(c) ? 'UPC' : 'CODE128');

module.exports = {
  name: '011_product_master',
  normPart,
  async up(sequelize, t) {
    const qi = sequelize.getQueryInterface();
    const q = (sql, replacements) => sequelize.query(sql, { replacements, transaction: t });
    const rows = async (sql, r) => (await q(sql, r))[0];
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    const addCols = async (table, cols) => {
      if (!tables.includes(table)) return;
      const have = await qi.describeTable(table);
      for (const [name, spec] of Object.entries(cols)) if (!have[name]) await qi.addColumn(table, name, spec);
    };
    const int0 = { type: T.INTEGER, allowNull: false, defaultValue: 0 };
    const int1 = { type: T.INTEGER, allowNull: false, defaultValue: 1 };
    const dec0 = { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 };
    const s = (n) => ({ type: T.STRING(n), allowNull: true });

    // 1) คอลัมน์ใหม่ในตารางเดิม
    await addCols('categories', { sku_prefix: s(6) });
    if (tables.includes('categories') && !(await qi.showIndex('categories')).some((i) => i.name === 'categories_sku_prefix')) {
      await qi.addIndex('categories', ['sku_prefix'], { name: 'categories_sku_prefix', unique: true });
    }
    await addCols('products', { master_id: { type: T.INTEGER, allowNull: true }, variant_name: s(100) });
    if (tables.includes('products') && !(await qi.showIndex('products')).some((i) => i.name === 'products_master_id')) {
      await qi.addIndex('products', ['master_id'], { name: 'products_master_id' });
    }
    if (tables.includes('product_images')) {
      await addCols('product_images', { master_id: { type: T.INTEGER, allowNull: true } });
      const pi = await qi.describeTable('product_images');
      if (pi.product_id && pi.product_id.allowNull === false) await qi.changeColumn('product_images', 'product_id', { type: T.INTEGER, allowNull: true });
    }
    await addCols('purchase_order_items', {
      sku: s(50), name: s(191), mpn: s(80), supplier_code: s(80), purchase_unit: s(30), conversion_factor: int1,
      discount_amount: dec0, tax_rate: { type: T.DECIMAL(5, 2), allowNull: false, defaultValue: 0 }, tax_amount: dec0, line_total: dec0,
    });
    await addCols('goods_receipt_items', { conversion_factor: int1, stock_qty: int0 });
    await addCols('supplier_return_items', { goods_receipt_item_id: { type: T.INTEGER, allowNull: true }, stock_qty: int0, amount: dec0 });

    // 2) ตารางใหม่ (สร้างจาก model เมื่อยังไม่มี — ไม่แตะตารางที่มีแล้ว)
    for (const name of ['ProductMaster', 'Manufacturer', 'PartNumber', 'Barcode', 'SupplierProductCode', 'SupplierVariantSetting', 'SupplierImport']) {
      const model = sequelize.models[name];
      if (!tables.includes(model.tableName)) await model.sync({ transaction: t });
    }
    if (!tables.includes('products')) return; // ฐานใหม่: sync สร้างครบ ไม่มีข้อมูลเดิม

    // 3) prefix ของหมวดเดิม (จับคู่จากชื่ออังกฤษ) + หมวดใหม่ AUD / CAM / BRK เมื่อฐานมีหมวดอยู่แล้ว
    const cats = await rows('SELECT id, name, name_en, sku_prefix FROM categories');
    const used = new Set(cats.map((c) => c.sku_prefix).filter(Boolean));
    for (const c of cats) {
      const p = SKU_PREFIX[c.name_en];
      if (!c.sku_prefix && p && !used.has(p)) { await q('UPDATE categories SET sku_prefix = ? WHERE id = ?', [p, c.id]); used.add(p); }
    }
    if (cats.length) {
      for (const c of SEED_CATEGORIES) {
        if (used.has(c.sku_prefix) || cats.some((x) => x.name === c.name)) continue;
        await q('INSERT INTO categories (name, name_th, name_en, spec_schema, sku_prefix, is_active, created_at, updated_at) VALUES (?,?,?,?,?,1,NOW(),NOW())',
          [c.name, c.name_th, c.name_en, JSON.stringify(c.spec_schema), c.sku_prefix]);
        used.add(c.sku_prefix);
      }
    }

    // 4) สินค้าเดิมแต่ละตัว → สินค้าแม่ 1 ตัว
    for (const p of await rows('SELECT id, name, category_id, brand_id, description, is_active FROM products WHERE master_id IS NULL')) {
      const [id] = await q('INSERT INTO product_masters (name, category_id, brand_id, description, is_active, created_at, updated_at) VALUES (?,?,?,?,?,NOW(),NOW())',
        [p.name, p.category_id, p.brand_id, p.description, p.is_active]);
      await q('UPDATE products SET master_id = ? WHERE id = ?', [id, p.id]);
    }

    // 5) mpn → part_numbers (MPN หลัก, ผู้ผลิต = ยี่ห้อของสินค้า)
    for (const p of await rows(`SELECT p.id, p.mpn, b.name AS brand FROM products p LEFT JOIN brands b ON b.id = p.brand_id
      WHERE p.mpn IS NOT NULL AND p.mpn <> '' AND NOT EXISTS (SELECT 1 FROM part_numbers x WHERE x.variant_id = p.id)`)) {
      let manId = null;
      if (p.brand) {
        await q('INSERT IGNORE INTO manufacturers (name, is_active, created_at, updated_at) VALUES (?,1,NOW(),NOW())', [p.brand]);
        manId = (await rows('SELECT id FROM manufacturers WHERE name = ?', [p.brand]))[0].id;
      }
      await q(`INSERT INTO part_numbers (variant_id, manufacturer_id, type, part_no, part_no_norm, is_primary, created_at, updated_at)
        VALUES (?,?,'MPN',?,?,1,NOW(),NOW())`, [p.id, manId, p.mpn, normPart(p.mpn)]);
    }

    // 6) barcode → barcodes (ของผู้ผลิต, หลัก)
    for (const p of await rows(`SELECT id, barcode FROM products p WHERE barcode IS NOT NULL AND barcode <> ''
      AND NOT EXISTS (SELECT 1 FROM barcodes x WHERE x.code = p.barcode)`)) {
      await q(`INSERT INTO barcodes (variant_id, code, type, source, is_primary, created_at, updated_at) VALUES (?,?,?,'manufacturer',1,NOW(),NOW())`,
        [p.id, p.barcode, barcodeType(p.barcode)]);
    }

    // 7) supplier หลัก + รหัส supplier เดิม → supplier_product_codes (preferred)
    for (const p of await rows(`SELECT p.id, p.default_supplier_id, p.supplier_sku, s.currency FROM products p JOIN suppliers s ON s.id = p.default_supplier_id
      WHERE NOT EXISTS (SELECT 1 FROM supplier_product_codes x WHERE x.supplier_id = p.default_supplier_id AND x.variant_id = p.id)`)) {
      const code = p.supplier_sku || null;
      const clash = code && (await rows('SELECT 1 FROM supplier_product_codes WHERE supplier_id = ? AND supplier_sku = ?', [p.default_supplier_id, code])).length;
      await q(`INSERT INTO supplier_product_codes (supplier_id, variant_id, supplier_sku, currency_code, is_preferred, created_at, updated_at) VALUES (?,?,?,?,1,NOW(),NOW())`,
        [p.default_supplier_id, p.id, clash ? null : code, p.currency]);
    }

    // 8) ประวัติ PO เดิม → แถว mapping ของคู่ supplier + สินค้าที่เคยซื้อ (ราคา/วันที่ล่าสุดจาก PO ที่ไม่ยกเลิก)
    const hist = await rows(`SELECT po.supplier_id, i.product_id, po.currency, i.unit_price, po.order_date, po.id AS po_id
      FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.po_id WHERE po.status <> 'cancelled'
      ORDER BY po.order_date DESC, po.id DESC, i.id DESC`);
    const seen = new Set();
    for (const h of hist) {
      const key = `${h.supplier_id}:${h.product_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ex = await rows('SELECT id, last_po_id FROM supplier_product_codes WHERE supplier_id = ? AND variant_id = ?', [h.supplier_id, h.product_id]);
      if (!ex.length) {
        await q(`INSERT INTO supplier_product_codes (supplier_id, variant_id, currency_code, last_purchase_price, last_purchase_date, last_po_id, is_preferred, created_at, updated_at)
          VALUES (?,?,?,?,?,?,0,NOW(),NOW())`, [h.supplier_id, h.product_id, h.currency, h.unit_price, h.order_date, h.po_id]);
      } else if (!ex[0].last_po_id) {
        await q('UPDATE supplier_product_codes SET currency_code = ?, last_purchase_price = ?, last_purchase_date = ?, last_po_id = ? WHERE id = ?',
          [h.currency, h.unit_price, h.order_date, h.po_id, ex[0].id]);
      }
    }

    // 9) สแนปช็อตรายการ PO เดิม (ยอด PO ไม่เปลี่ยน: line_total = qty × unit_price, ตัวคูณ 1)
    await q(`UPDATE purchase_order_items i JOIN products p ON p.id = i.product_id JOIN purchase_orders po ON po.id = i.po_id
      LEFT JOIN supplier_product_codes c ON c.supplier_id = po.supplier_id AND c.variant_id = i.product_id
      SET i.sku = p.sku, i.name = p.name, i.mpn = p.mpn, i.supplier_code = c.supplier_sku, i.purchase_unit = p.unit,
          i.conversion_factor = 1, i.line_total = i.qty * i.unit_price
      WHERE i.sku IS NULL`);
    await q('UPDATE goods_receipt_items SET conversion_factor = 1, stock_qty = qty WHERE stock_qty = 0 AND qty > 0');
    await q('UPDATE supplier_return_items SET stock_qty = qty, amount = qty * unit_price WHERE stock_qty = 0 AND qty > 0');
  },
};
