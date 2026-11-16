// 2026-11-16: ชุด B — รหัสล็อต/DOT ของแต่ละล็อตที่รับเข้า (เช่น ยาง DOT 2425 = สัปดาห์ 24 ปี 2025, แบตเตอรี่ lot)
// กรอกตอนรับสินค้า เก็บที่ goods_receipt_items และ stock_lots · โอนคลังคงรหัสเดิม · รันซ้ำได้ เพิ่ม column เท่านั้น
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '007_lot_code',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    for (const table of ['goods_receipt_items', 'stock_lots']) {
      if (!tables.includes(table)) continue;
      const have = await qi.describeTable(table);
      if (!have.lot_code) await qi.addColumn(table, 'lot_code', { type: T.STRING(40), allowNull: true });
    }
  },
};
