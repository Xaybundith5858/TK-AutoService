// 2026-12-29 ใบงานติดตั้งแบบใหม่ (กฎ C98–C107, docs/INSTALL_JOB_FLOW.md) · รันซ้ำได้ · เพิ่มอย่างเดียว ไม่ลบ/ไม่แก้ข้อมูลเดิม
// - job_orders.install_status: ขั้นงานติดตั้ง (status เดิมคงไว้ให้รายงาน/รายการเดิม)
// - job_reservations: ยอดจองอะไหล่ต่อบรรทัดบิลของใบงานติดตั้ง (ยังไม่ออกจากคลัง)
// - install_part_uses: ช่างใช้อะไหล่จริง (+) / แก้คืน (−) ต่อล็อต · stock ออกผ่าน stock_movements install_issue / install_return
// - services.qc_required / after_photo_required: ตั้งต่อบริการในข้อมูลหลัก (ค่าตั้งต้น 0 = แบบเดิม)
const OPT = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
const INSTALL_STATUSES = ['scheduled', 'in_progress', 'paused', 'qc', 'ready', 'delivered', 'cancelled'];
const MOVE_TYPES = ['receipt', 'sale', 'sale_return', 'supplier_return', 'adjust_in', 'adjust_out', 'damage', 'transfer_in', 'transfer_out', 'repair_issue', 'repair_return', 'install_issue', 'install_return'];
const COLUMNS = [
  ['job_orders', 'install_status', `ENUM(${INSTALL_STATUSES.map((x) => `'${x}'`).join(',')}) NULL`],
  ['job_orders', 'paused_at', 'DATETIME NULL'],
  ['job_orders', 'pause_reason', 'VARCHAR(30) NULL'],
  ['job_orders', 'pause_note', 'VARCHAR(255) NULL'],
  ['job_orders', 'handover_at', 'DATETIME NULL'],
  ['job_orders', 'cancelled_at', 'DATETIME NULL'],
  ['job_orders', 'cancelled_by', 'INT NULL'],
  ['job_orders', 'cancel_reason', 'VARCHAR(255) NULL'],
  ['job_orders', 'unpaid_approved_by', 'INT NULL'],
  ['job_orders', 'unpaid_approved_at', 'DATETIME NULL'],
  ['job_orders', 'unpaid_reason', 'VARCHAR(255) NULL'],
  ['job_orders', 'unpaid_amount_thb', 'DECIMAL(18,2) NULL'],
  ['services', 'qc_required', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['services', 'after_photo_required', 'TINYINT(1) NOT NULL DEFAULT 0'],
];
const TABLES = [
  `CREATE TABLE IF NOT EXISTS job_reservations (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, job_id INT NOT NULL, order_item_id INT NOT NULL, product_id INT NOT NULL, warehouse_id INT NOT NULL,
    qty INT NOT NULL DEFAULT 0, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    UNIQUE KEY job_reservations_order_item_id (order_item_id), KEY job_reservations_product_id (product_id, warehouse_id), KEY job_reservations_job_id (job_id)
  ) ${OPT}`,
  `CREATE TABLE IF NOT EXISTS install_part_uses (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, job_id INT NOT NULL, order_item_id INT NOT NULL, product_id INT NOT NULL, warehouse_id INT NOT NULL,
    lot_id INT NOT NULL, qty INT NOT NULL, unit_cost_thb DECIMAL(18,2) NOT NULL DEFAULT 0, note VARCHAR(30) NULL, user_id INT NULL, created_at DATETIME NOT NULL,
    KEY install_part_uses_job_id (job_id), KEY install_part_uses_order_item_id (order_item_id)
  ) ${OPT}`,
];

module.exports = {
  name: '035_install_flow',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('job_orders') || !tables.includes('services')) return;
    for (const sql of TABLES) await sequelize.query(sql);
    for (const [table, column, type] of COLUMNS) {
      if (!(await qi.describeTable(table))[column]) await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
    if (tables.includes('stock_movements')) {
      const m = await qi.describeTable('stock_movements');
      if (m.type && !/install_issue/.test(m.type.type)) {
        await sequelize.query(`ALTER TABLE stock_movements MODIFY type ENUM(${MOVE_TYPES.map((x) => `'${x}'`).join(',')}) NOT NULL`);
      }
    }
    // ใบงานติดตั้งเดิม: ขั้นงานตาม status เดิม · จบงานแล้ว (ส่งของ+ประกันแล้วตามแบบเดิม) = ส่งมอบแล้ว เวลาเดียวกับตอนจบงาน
    await sequelize.query(`UPDATE job_orders SET install_status = CASE status
        WHEN 'scheduled' THEN 'scheduled' WHEN 'in_progress' THEN 'in_progress' WHEN 'completed' THEN 'delivered' ELSE 'cancelled' END,
      handover_at = CASE WHEN status = 'completed' THEN completed_at ELSE handover_at END
      WHERE job_type = 'install' AND install_status IS NULL`);
  },
};
module.exports.INSTALL_STATUSES = INSTALL_STATUSES;
module.exports.MOVE_TYPES = MOVE_TYPES;
