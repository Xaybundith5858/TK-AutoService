// 2026-12-25 งานซ่อม W-1/W-2 (docs/auto-repair/WORKFLOW_AUDIT_2026-12.md) · รันซ้ำได้ · เพิ่มคอลัมน์อย่างเดียว ไม่แตะข้อมูลเดิม
// W-1 job_orders.qc_requested_at/by = ช่างแจ้ง "ซ่อมแล้ว ส่ง QC"
// W-2 job_checks.root_cause/minutes_spent (ผลกวดวิเคราะ) · job_check_results.na_reason (เหตุผลที่ไม่ได้ตรวจ)
// ตารางใหม่ notifications, job_notes, job_part_requests สร้างโดย sync หลัง migration
const { DataTypes: T } = require('sequelize');

const COLUMNS = {
  job_orders: { qc_requested_at: { type: T.DATE, allowNull: true }, qc_requested_by: { type: T.INTEGER, allowNull: true } },
  job_checks: { root_cause: { type: T.TEXT, allowNull: true }, minutes_spent: { type: T.INTEGER, allowNull: true } },
  job_check_results: { na_reason: { type: T.STRING(30), allowNull: true } },
};

module.exports = {
  name: '030_repair_flow',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    for (const [table, cols] of Object.entries(COLUMNS)) {
      if (!tables.includes(table)) continue;
      const have = await qi.describeTable(table);
      for (const [name, def] of Object.entries(cols)) if (!have[name]) await qi.addColumn(table, name, def);
    }
  },
};
