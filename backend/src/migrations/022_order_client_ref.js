// 2026-11-27 (audit MED-2): กันบิลซ้ำเมื่อกดบันทึกซ้ำ/เน็ตหลุด แม้บิลยังไม่รับเงิน (เดิม client_ref เก็บเฉพาะใน payments)
// รันซ้ำได้ · เพิ่มคอลัมน์ว่าง + unique index อย่างเดียว ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '022_order_client_ref',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('sales_orders')) return;
    const have = await qi.describeTable('sales_orders');
    if (!have.client_ref) await qi.addColumn('sales_orders', 'client_ref', { type: T.STRING(40), allowNull: true });
    const idx = await qi.showIndex('sales_orders');
    if (!idx.some((i) => i.name === 'sales_orders_client_ref')) await qi.addIndex('sales_orders', ['client_ref'], { unique: true, name: 'sales_orders_client_ref' });
  },
};
