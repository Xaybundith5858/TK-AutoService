// 2026-11-30 จัดซื้อ P4 (กฎ D46): ของเสีย/ปฏิเสธตอนรับ + ปิดส่วนที่ค้าง + ไฟล์แนบใบรับ
// ตารางใหม่ goods_receipt_issues สร้างโดย sync หลัง migration · ที่นี่เพิ่มคอลัมน์ในตารางเดิม · รันซ้ำได้ · ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

const COLS = {
  purchase_order_items: { closed_qty: { type: T.INTEGER, allowNull: false, defaultValue: 0 } },
  purchase_orders: { closed_at: { type: T.DATE, allowNull: true }, closed_by: { type: T.INTEGER, allowNull: true }, close_note: { type: T.STRING(255), allowNull: true } },
  goods_receipts: { attachment_url: { type: T.STRING(255), allowNull: true }, attachment_name: { type: T.STRING(191), allowNull: true } },
};

module.exports = {
  name: '028_receipt_issues',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    for (const [table, cols] of Object.entries(COLS)) {
      if (!tables.includes(table)) continue;
      const have = await qi.describeTable(table);
      for (const [name, def] of Object.entries(cols)) if (!have[name]) await qi.addColumn(table, name, def);
    }
  },
};
