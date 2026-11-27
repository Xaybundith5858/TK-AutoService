// 2026-11-27 (security SEC-04): กันจ่าย supplier / บันทึกรายรับ-รายจ่าย ซ้ำเมื่อกดซ้ำหรือเน็ตหลุดแล้วส่งใหม่
// รันซ้ำได้ · เพิ่มคอลัมน์ว่าง + unique index อย่างเดียว ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '024_payment_client_ref',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    for (const table of ['supplier_payments', 'finance_entries']) {
      if (!tables.includes(table)) continue;
      const have = await qi.describeTable(table);
      if (!have.client_ref) await qi.addColumn(table, 'client_ref', { type: T.STRING(40), allowNull: true });
      const idx = await qi.showIndex(table);
      if (!idx.some((i) => i.name === `${table}_client_ref`)) await qi.addIndex(table, ['client_ref'], { unique: true, name: `${table}_client_ref` });
    }
  },
};
