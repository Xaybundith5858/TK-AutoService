// 2026-11-20: ราคาซื้อล่าสุดต่อ supplier + รุ่นย่อย + หน่วยซื้อ (กฎ D31)
// เก็บที่มาของราคา (received = รับของจริงแล้ว / ordered = สั่งแล้วยังไม่รับ) + สกุล/เรต/หน่วย/ส่วนลด/VAT ของรายการนั้น
// รันซ้ำได้ · ไม่ลบข้อมูล · คำนวณราคาล่าสุดของ mapping เดิมใหม่ทั้งหมดตามกฎใหม่
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '012_last_price_source',
  async up(sequelize, t) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('supplier_product_codes')) return;
    const have = await qi.describeTable('supplier_product_codes');
    const cols = {
      last_price_source: { type: T.ENUM('received', 'ordered'), allowNull: true },
      last_purchase_unit: { type: T.STRING(30), allowNull: true },
      last_exchange_rate: { type: T.DECIMAL(18, 6), allowNull: true },
      last_tax_rate: { type: T.DECIMAL(5, 2), allowNull: true },
      last_discount_amount: { type: T.DECIMAL(18, 2), allowNull: true },
      last_qty: { type: T.INTEGER, allowNull: true },
    };
    for (const [name, spec] of Object.entries(cols)) if (!have[name]) await qi.addColumn('supplier_product_codes', name, spec, { transaction: t });

    // index สำหรับประวัติ/ราคาล่าสุดของ supplier
    const idx = (await qi.showIndex('purchase_orders')).map((i) => i.name);
    if (!idx.includes('po_supplier_date')) await qi.addIndex('purchase_orders', ['supplier_id', 'order_date'], { name: 'po_supplier_date', transaction: t });

    // FK ที่ยังขาด (เพิ่มเมื่อไม่มีแถวกำพร้า — มีแถวกำพร้าให้หยุดและแจ้ง ไม่แก้ข้อมูลเอง)
    const fks = [
      ['goods_receipt_items', 'po_item_id', 'purchase_order_items', 'gri_po_item_fk'],
      ['supplier_return_items', 'goods_receipt_item_id', 'goods_receipt_items', 'sri_receipt_item_fk'],
    ];
    for (const [table, col, ref, name] of fks) {
      if (!tables.includes(table) || !(await qi.describeTable(table))[col]) continue;
      const [[{ n }]] = await sequelize.query(`SELECT COUNT(*) AS n FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL`, { replacements: [table, col], transaction: t });
      if (Number(n)) continue;
      const [[{ bad }]] = await sequelize.query(`SELECT COUNT(*) AS bad FROM ${table} c LEFT JOIN ${ref} r ON r.id = c.${col} WHERE c.${col} IS NOT NULL AND r.id IS NULL`, { transaction: t });
      if (Number(bad)) throw new Error(`${table}.${col}: ${bad} rows point to missing ${ref} — fix data before migrating`);
      await qi.addConstraint(table, { fields: [col], type: 'foreign key', name, references: { table: ref, field: 'id' }, onUpdate: 'CASCADE', transaction: t });
    }

    // คำนวณราคาล่าสุดของทุก mapping ใหม่ตามกฎ D31
    const { refreshLastPrice } = require('../services/purchaseService');
    const [rows] = await sequelize.query('SELECT supplier_id, variant_id FROM supplier_product_codes', { transaction: t });
    for (const r of rows) await refreshLastPrice(r.supplier_id, r.variant_id, t);
  },
};
