// 2026-11-30 จัดซื้อ P3: แนะนำสั่งซื้อ (target_stock ต่อสินค้า) + ผูกบรรทัด PO กับบิลสั่งจอง
// ตารางใหม่ po_item_links สร้างโดย sync หลัง migration · ที่นี่เพิ่มคอลัมน์ในตารางเดิม · รันซ้ำได้ · ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '027_purchase_suggest',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('products')) {
      const have = await qi.describeTable('products');
      if (!have.target_stock) await qi.addColumn('products', 'target_stock', { type: T.INTEGER, allowNull: true });
    }
  },
};
