// 2026-11-20: นับจำนวนครั้งที่พิมพ์ใบเสร็จ 80mm ของบิลขาย (H3) — ครั้งที่ 2 ขึ้นไปพิมพ์คำว่า "ສຳເນົາ"
// รันซ้ำได้ · เพิ่มคอลัมน์อย่างเดียว ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '015_receipt_prints',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('sales_orders')) return;
    const have = await qi.describeTable('sales_orders');
    if (!have.receipt_prints) await qi.addColumn('sales_orders', 'receipt_prints', { type: T.INTEGER, allowNull: false, defaultValue: 0 });
  },
};
