// งานซ่อม Phase R-3 (docs/REPAIR_R3_DESIGN.md): เบิก/คืนอะไหล่ · ปิดงาน/ออกบิล · ส่งรถ/รับเงิน · ประกันวัน+กม. · เคลมประกัน
// เพิ่มอย่างเดียว รันซ้ำได้ ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

const MOVE_TYPES = ['receipt', 'sale', 'sale_return', 'supplier_return', 'adjust_in', 'adjust_out', 'damage', 'transfer_in', 'transfer_out', 'repair_issue', 'repair_return'];

const TABLES = {
  // ประวัติเบิก (+) / คืน (−) อะไหล่ของงานซ่อม ต่อล็อต — เพิ่มอย่างเดียว
  job_part_issues: `CREATE TABLE IF NOT EXISTS job_part_issues (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    job_id INT NOT NULL,
    estimate_line_id INT NOT NULL,
    product_id INT NOT NULL,
    warehouse_id INT NOT NULL,
    lot_id INT NOT NULL,
    qty INT NOT NULL,
    unit_cost_thb DECIMAL(18,2) NOT NULL DEFAULT 0,
    user_id INT NULL,
    created_at DATETIME NOT NULL,
    KEY job_part_issues_job_id (job_id),
    KEY job_part_issues_line_id (estimate_line_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
};

module.exports = {
  name: '018_repair_close',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    const add = async (table, cols) => {
      if (!tables.includes(table)) return;
      const have = await qi.describeTable(table);
      for (const [k, v] of Object.entries(cols)) if (!have[k]) await qi.addColumn(table, k, v);
    };
    await add('job_estimate_lines', {
      issued_qty: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
      issued_cost_thb: { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
      used_qty: { type: T.INTEGER, allowNull: true },
      actual_hours: { type: T.DECIMAL(10, 2), allowNull: true },
      warranty_id: { type: T.INTEGER, allowNull: true },
    });
    await add('warranties', {
      estimate_line_id: { type: T.INTEGER, allowNull: true },
      start_km: { type: T.INTEGER, allowNull: true },
      end_km: { type: T.INTEGER, allowNull: true },
      covers: { type: T.ENUM('labor', 'part'), allowNull: true },
    });
    await add('job_orders', {
      closed_at: { type: T.DATE, allowNull: true },
      closed_by: { type: T.INTEGER, allowNull: true },
      delivered_by: { type: T.INTEGER, allowNull: true },
    });
    // ประกันแบบ กม. อย่างเดียว (ไม่มีวันหมด) → end_date ว่างได้ · ประกันเดิมมีวันหมดทุกแถว ไม่เปลี่ยน
    if (tables.includes('warranties')) {
      const w = await qi.describeTable('warranties');
      if (w.end_date && w.end_date.allowNull === false) await sequelize.query('ALTER TABLE warranties MODIFY end_date DATE NULL');
    }
    if (tables.includes('stock_movements')) {
      const m = await qi.describeTable('stock_movements');
      if (m.type && !/repair_issue/.test(m.type.type)) {
        await sequelize.query(`ALTER TABLE stock_movements MODIFY type ENUM(${MOVE_TYPES.map((x) => `'${x}'`).join(',')}) NOT NULL`);
      }
    }
    for (const sql of Object.values(TABLES)) await sequelize.query(sql);
  },
};
