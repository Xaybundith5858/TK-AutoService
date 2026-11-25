// 2026-11-26: งานซ่อม Phase R-2 — ใบประเมินราคา + การอนุมัติ + กฎมัดจำ (docs/REPAIR_R2_DESIGN.md, RQ-1…7)
// รันซ้ำได้ · เพิ่มคอลัมน์/ตารางอย่างเดียว · บริการเดิมเป็นแบบเหมา (flat) ประกัน กม. = 0 · ไม่มีกฎมัดจำ = ไม่เก็บมัดจำ
const { DataTypes: T } = require('sequelize');

const TABLES = {
  job_estimate_lines: `CREATE TABLE IF NOT EXISTS job_estimate_lines (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    job_id INT NOT NULL,
    line_type ENUM('labor','part','customer_part') NOT NULL,
    service_id INT NULL, product_id INT NULL,
    description VARCHAR(255) NOT NULL,
    pricing ENUM('flat','hourly') NOT NULL DEFAULT 'flat',
    qty DECIMAL(10,2) NOT NULL DEFAULT 1,
    unit_price_thb DECIMAL(18,2) NOT NULL DEFAULT 0,
    discount_thb DECIMAL(18,2) NOT NULL DEFAULT 0,
    line_total_thb DECIMAL(18,2) NOT NULL DEFAULT 0,
    warranty_days INT NOT NULL DEFAULT 0, warranty_km INT NOT NULL DEFAULT 0,
    status ENUM('pending','approved','declined') NOT NULL DEFAULT 'pending',
    round INT NOT NULL DEFAULT 1,
    approval_id INT NULL, order_item_id INT NULL,
    user_id INT NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    KEY job_estimate_lines_job_id (job_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  job_approvals: `CREATE TABLE IF NOT EXISTS job_approvals (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    job_id INT NOT NULL,
    channel ENUM('in_store','whatsapp','within_limit') NOT NULL,
    approved_ids JSON NULL, declined_ids JSON NULL,
    approved_thb DECIMAL(18,2) NOT NULL DEFAULT 0,
    declined_thb DECIMAL(18,2) NOT NULL DEFAULT 0,
    evidence_path VARCHAR(255) NULL,
    note VARCHAR(255) NULL,
    user_id INT NULL,
    created_at DATETIME NOT NULL,
    KEY job_approvals_job_id (job_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  deposit_rules: `CREATE TABLE IF NOT EXISTS deposit_rules (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    repair_system_id INT NULL,
    min_total_thb DECIMAL(18,2) NOT NULL DEFAULT 0,
    percent INT NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
};

module.exports = {
  name: '017_repair_estimates',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('services')) {
      const have = await qi.describeTable('services');
      if (!have.pricing) await qi.addColumn('services', 'pricing', { type: T.ENUM('flat', 'hourly'), allowNull: false, defaultValue: 'flat' });
      if (!have.hourly_rate_thb) await qi.addColumn('services', 'hourly_rate_thb', { type: T.DECIMAL(18, 2), allowNull: true });
      if (!have.warranty_km) await qi.addColumn('services', 'warranty_km', { type: T.INTEGER, allowNull: false, defaultValue: 0 });
    }
    if (tables.includes('job_orders')) {
      const have = await qi.describeTable('job_orders');
      const cols = {
        deposit_waived_by: { type: T.INTEGER, allowNull: true },
        deposit_waived_at: { type: T.DATE, allowNull: true },
        deposit_waive_reason: { type: T.STRING(255), allowNull: true },
        ready_at: { type: T.DATE, allowNull: true },
      };
      for (const [k, v] of Object.entries(cols)) if (!have[k]) await qi.addColumn('job_orders', k, v);
    }
    for (const sql of Object.values(TABLES)) await sequelize.query(sql);
  },
};
