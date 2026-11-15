// 2026-11-15: ค่าขนส่งที่ผู้ขายเก็บรวมใน PO + ช่องสเปกใหม่ (เช่น รูกลางล้อ CB) และรูปแบบชื่อสินค้าอัตโนมัติ
// ตาราง product_sets / product_set_items สร้างโดย sequelize.sync (ตารางใหม่ ไม่แตะตารางเดิม)
const { DataTypes: T } = require('sequelize');

async function addColumn(qi, table, column, spec) {
  const cols = await qi.describeTable(table);
  if (!cols[column]) await qi.addColumn(table, column, spec);
}

/** เติมช่องสเปกที่ยังไม่มี และเติม property ที่ยังไม่มี (ไม่ทับชื่อหรือค่าที่ร้านแก้ไว้) */
function mergeSpecs(current, seed) {
  const out = Array.isArray(current) ? current.map((s) => ({ ...s })) : [];
  seed.forEach((def, idx) => {
    const found = out.find((s) => s.key === def.key);
    if (found) {
      for (const [k, v] of Object.entries(def)) if (found[k] === undefined) found[k] = v;
      return;
    }
    const prev = idx > 0 ? out.findIndex((s) => s.key === seed[idx - 1].key) : -1;
    out.splice(prev >= 0 ? prev + 1 : out.length, 0, { ...def });
  });
  return out;
}

module.exports = {
  name: '001_po_shipping_and_specs',
  mergeSpecs,
  async up(sequelize, t) {
    const qi = sequelize.getQueryInterface();
    await addColumn(qi, 'purchase_orders', 'shipping_amount', { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 });
    await addColumn(qi, 'goods_receipts', 'shipping_amount', { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 });
    await addColumn(qi, 'goods_receipts', 'shipping_thb', { type: T.BIGINT, allowNull: false, defaultValue: 0 });

    const { categories } = require('../scripts/seedData');
    const [rows] = await sequelize.query('SELECT id, name, spec_schema FROM categories', { transaction: t });
    for (const row of rows) {
      const seed = categories.find((c) => c.name === row.name);
      if (!seed) continue;
      const current = typeof row.spec_schema === 'string' ? JSON.parse(row.spec_schema) : row.spec_schema;
      const merged = mergeSpecs(current, seed.spec_schema);
      if (JSON.stringify(merged) !== JSON.stringify(current)) {
        await sequelize.query('UPDATE categories SET spec_schema = ? WHERE id = ?', { replacements: [JSON.stringify(merged), row.id], transaction: t });
      }
    }
  },
};
