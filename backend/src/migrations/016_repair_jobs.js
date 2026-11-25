// 2026-11-25: งานซ่อม (BUSINESS_RULES หมวด J, Phase R-1) — ใบงานมี 2 ประเภท: ติดตั้ง (เดิม) / ซ่อม
// ใบงานซ่อมเปิดได้โดยไม่ต้องมีบิลก่อน (order_id ว่างได้) + ข้อมูลใบรับรถ + สถานะงานซ่อม + ตารางระบบงานซ่อม
// รันซ้ำได้ · เพิ่มคอลัมน์/ตาราง/ค่าตั้งต้นอย่างเดียว · ใบงานเดิมทั้งหมดเป็น job_type = 'install'
const { DataTypes: T } = require('sequelize');

const REPAIR_STATUSES = ['inspecting', 'awaiting_approval', 'awaiting_parts', 'repairing', 'ready', 'delivered', 'cancelled'];
// ระบบงานซ่อมตั้งต้นตามที่เจ้าของตอบ R1 (แก้/เพิ่ม/ปิดได้ที่ ຂໍ້ມູນຫຼັກ)
const REPAIR_SYSTEMS = [
  { name: 'ເຄື່ອງຍົນ', name_th: 'เครื่องยนต์', name_en: 'Engine' },
  { name: 'ແອຣ໌', name_th: 'แอร์', name_en: 'Air conditioning' },
  { name: 'ລະບົບໄຟຟ້າ', name_th: 'ระบบไฟฟ้า', name_en: 'Electrical' },
  { name: 'ຊ່ວງລ່າງ', name_th: 'ช่วงล่าง', name_en: 'Suspension' },
  { name: 'ເບຣກ', name_th: 'เบรก', name_en: 'Brakes' },
  { name: 'ເກຍ ແລະ ລະບົບສົ່ງກຳລັງ', name_th: 'เกียร์และระบบส่งกำลัง', name_en: 'Transmission' },
  { name: 'ອື່ນໆ', name_th: 'อื่น ๆ', name_en: 'Other' },
];

module.exports = {
  name: '016_repair_jobs',
  REPAIR_STATUSES,
  REPAIR_SYSTEMS,
  async up(sequelize, t) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('job_orders')) {
      const have = await qi.describeTable('job_orders');
      if (!have.job_type) await qi.addColumn('job_orders', 'job_type', { type: T.ENUM('install', 'repair'), allowNull: false, defaultValue: 'install' });
      if (have.order_id && have.order_id.allowNull === false) await sequelize.query('ALTER TABLE job_orders MODIFY order_id INT NULL');
      const cols = {
        repair_status: { type: T.ENUM(...REPAIR_STATUSES), allowNull: true },
        odometer_in: { type: T.INTEGER, allowNull: true },
        odometer_out: { type: T.INTEGER, allowNull: true },
        fuel_level: { type: T.TINYINT, allowNull: true },
        symptom: { type: T.TEXT, allowNull: true },
        belongings: { type: T.STRING(255), allowNull: true },
        promised_at: { type: T.DATE, allowNull: true },
        system_ids: { type: T.JSON, allowNull: true },
      };
      for (const [k, v] of Object.entries(cols)) if (!have[k]) await qi.addColumn('job_orders', k, v);
      const [idx] = await sequelize.query("SHOW INDEX FROM job_orders WHERE Key_name = 'job_orders_job_type_repair_status'");
      if (!idx.length) await qi.addIndex('job_orders', ['job_type', 'repair_status'], { name: 'job_orders_job_type_repair_status' });
    }
    await sequelize.query(`CREATE TABLE IF NOT EXISTS repair_systems (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL, name_th VARCHAR(100) NULL, name_en VARCHAR(100) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, UNIQUE KEY repair_systems_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    for (const s of REPAIR_SYSTEMS) {
      await sequelize.query('INSERT IGNORE INTO repair_systems (name, name_th, name_en, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, NOW(), NOW())',
        { replacements: [s.name, s.name_th, s.name_en], transaction: t });
    }
  },
};
