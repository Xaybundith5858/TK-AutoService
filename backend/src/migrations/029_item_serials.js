// 2026-12-09 เลข serial ต่อชิ้น (ข้อสมมติ C62): สวิตช์ต่อหมวด categories.track_serial (ค่าตั้งต้นปิด = พฤติกรรมเดิม)
// ตารางใหม่ item_serials สร้างโดย sync หลัง migration · ที่นี่เพิ่มคอลัมน์ในตารางเดิม · รันซ้ำได้ · ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

const COLS = {
  categories: { track_serial: { type: T.BOOLEAN, allowNull: false, defaultValue: false } },
};

module.exports = {
  name: '029_item_serials',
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
