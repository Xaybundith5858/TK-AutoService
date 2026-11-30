// 2026-11-30 (กฎ D44): รายการ PO เว้นราคาได้ (ยังไม่ได้ราคาจาก supplier) → unit_price = NULL
// รันซ้ำได้ · เปลี่ยนเฉพาะ allowNull ของคอลัมน์ ข้อมูลเดิมไม่เปลี่ยน (แถวเดิมมีราคาทั้งหมด)
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '025_po_unpriced',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('purchase_order_items')) return;
    const have = await qi.describeTable('purchase_order_items');
    if (have.unit_price && have.unit_price.allowNull === false) {
      await qi.changeColumn('purchase_order_items', 'unit_price', { type: T.DECIMAL(18, 2), allowNull: true, defaultValue: 0 });
    }
  },
};
