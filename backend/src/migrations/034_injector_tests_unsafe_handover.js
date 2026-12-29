// 2026-12-29 ใบทดสอบหัวฉีดทีละหัว (C95), รับชิ้นส่วนที่ถอดมาแล้วโดยไม่มีรถ (C96), อนุญาตส่งมอบรถที่ห้ามขับ (C97) · รันซ้ำได้ · เพิ่มอย่างเดียว
const OPT = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
const COLUMNS = [
  ['repair_systems', 'injector_test', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['job_orders', 'loose_items', 'VARCHAR(255) NULL'],
];
const TABLES = [
  // 1 แถว = 1 หัว · ชื่อ/เลขของหัวไม่ขึ้นกับรอบทดสอบ
  `CREATE TABLE IF NOT EXISTS job_injectors (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, job_id INT NOT NULL, position INT NOT NULL,
    brand VARCHAR(60) NULL, part_no VARCHAR(60) NULL, serial VARCHAR(80) NULL,
    user_id INT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    UNIQUE KEY job_injectors_job_id_position (job_id, position)
  ) ${OPT}`,
  // ผลก่อนซ่อม / หลังซ่อม อย่างละ 1 แถวต่อหัว · readings = [{ item_id, name, unit, value }] เก็บชื่อ ณ วันทดสอบ
  `CREATE TABLE IF NOT EXISTS job_injector_tests (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, injector_id INT NOT NULL, phase ENUM('before','after') NOT NULL,
    result ENUM('pass','repair','replace') NULL, readings JSON NULL, note VARCHAR(255) NULL,
    user_id INT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    UNIQUE KEY job_injector_tests_injector_id_phase (injector_id, phase)
  ) ${OPT}`,
  // เพิ่มอย่างเดียว: ขออนุญาต / อนุญาต / ไม่อนุญาต / ลูกค้ารับทราบ · risks = ปัญหาห้ามขับ ณ ตอนนั้น
  `CREATE TABLE IF NOT EXISTS job_handover_decisions (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, job_id INT NOT NULL,
    kind ENUM('requested','approved','refused','acknowledged') NOT NULL,
    reason VARCHAR(500) NULL, risks JSON NOT NULL, warning TEXT NULL, person VARCHAR(150) NULL, evidence_path VARCHAR(255) NULL,
    user_id INT NOT NULL, created_at DATETIME NOT NULL, KEY job_handover_decisions_job_id (job_id)
  ) ${OPT}`,
];
// จุดทดสอบตั้งต้น · ร้านแก้ชื่อ/หน่วย/เพิ่ม/ปิดได้ใน ຂໍ້ມູນຫຼັກ › ຈຸດທົດສອບຫົວສີດ
const POINTS = [
  ['ຮົ່ວກັບ (Leak back)', 'น้ำมันไหลกลับ (Leak back)', 'Leak back'],
  ['ເດີນເບົາ (Idle)', 'เดินเบา (Idle)', 'Idle'],
  ['ສີດນຳ (Pilot)', 'ฉีดนำ (Pilot)', 'Pilot'],
  ['ໄອເສຍ (Emission)', 'ไอเสีย (Emission)', 'Emission'],
  ['ໂຫຼດເຕັມ (Full load)', 'โหลดเต็ม (Full load)', 'Full load'],
];

module.exports = {
  name: '034_injector_tests_unsafe_handover',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('check_items') || !tables.includes('job_orders')) return;
    for (const sql of TABLES) await sequelize.query(sql);
    for (const [table, column, type] of COLUMNS) {
      if (!(await qi.describeTable(table))[column]) await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
    const [[kind]] = await sequelize.query("SHOW COLUMNS FROM check_items LIKE 'kind'");
    if (!kind.Type.includes("'injector'")) await sequelize.query("ALTER TABLE check_items MODIFY kind ENUM('inspection','qc','injector') NOT NULL");
    const [[{ n }]] = await sequelize.query("SELECT COUNT(*) n FROM check_items WHERE kind='injector'");
    if (Number(n) === 0) {
      for (const [i, [name, th, en]] of POINTS.entries()) {
        await sequelize.query(
          "INSERT INTO check_items (kind, name, name_th, name_en, unit, sort, is_active, created_at, updated_at) VALUES ('injector', ?, ?, ?, 'mm³/st', ?, 1, NOW(), NOW())",
          { replacements: [name, th, en, (i + 1) * 10] },
        );
      }
    }
  },
};
