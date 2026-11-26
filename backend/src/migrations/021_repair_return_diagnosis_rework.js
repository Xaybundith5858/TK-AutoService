// 2026-11-26: งานซ่อม workflow A, B, C, F — docs/auto-repair/missing-workflows-audit.md · RQ-24…RQ-30
// รันซ้ำได้ · เพิ่มคอลัมน์ + ค่าใน ENUM อย่างเดียว ไม่แตะข้อมูลเดิม
// A  ส่งรถคืนไม่ซ่อม: job_orders.returned_at / returned_by / return_reason / return_note (+ odometer_out เดิม)
//    สถานะยังเป็น cancelled (ปิดงาน) — returned_at ไม่ว่าง = ส่งคืนไม่ซ่อม แยกจากยกเลิก (RQ-27)
// B/C ค่าวินิจฉัย: services.is_diagnosis, job_estimate_lines.is_diagnosis / scope / expected_minutes (RQ-24)
// C  ผลวินิจฉัย: job_checks.kind เพิ่ม 'diagnosis' + findings / procedure / recommendation
// F  QC ไม่ผ่าน: job_check_results.estimate_line_id / assignee_id / action · job_checks.rework_done_at / rework_by (RQ-29, RQ-30)
const { DataTypes: T } = require('sequelize');

const COLUMNS = {
  job_orders: {
    returned_at: { type: T.DATE, allowNull: true },
    returned_by: { type: T.INTEGER, allowNull: true },
    return_reason: { type: T.STRING(30), allowNull: true },
    return_note: { type: T.STRING(255), allowNull: true },
  },
  services: {
    is_diagnosis: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
  },
  job_estimate_lines: {
    is_diagnosis: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
    scope: { type: T.STRING(500), allowNull: true },
    expected_minutes: { type: T.INTEGER, allowNull: true },
  },
  job_checks: {
    findings: { type: T.TEXT, allowNull: true },
    procedure: { type: T.TEXT, allowNull: true },
    recommendation: { type: T.TEXT, allowNull: true },
    rework_done_at: { type: T.DATE, allowNull: true },
    rework_by: { type: T.INTEGER, allowNull: true },
  },
  job_check_results: {
    estimate_line_id: { type: T.INTEGER, allowNull: true },
    assignee_id: { type: T.INTEGER, allowNull: true },
    action: { type: T.STRING(255), allowNull: true },
  },
};

module.exports = {
  name: '021_repair_return_diagnosis_rework',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    for (const [table, cols] of Object.entries(COLUMNS)) {
      if (!tables.includes(table)) continue;
      const have = await qi.describeTable(table);
      for (const [name, def] of Object.entries(cols)) if (!have[name]) await qi.addColumn(table, name, def);
    }
    if (tables.includes('job_checks')) {
      const [[col]] = await sequelize.query("SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'job_checks' AND COLUMN_NAME = 'kind'");
      if (col && !String(col.t).includes("'diagnosis'")) {
        await sequelize.query("ALTER TABLE job_checks MODIFY COLUMN kind ENUM('inspection','qc','diagnosis') NOT NULL");
      }
    }
  },
};
