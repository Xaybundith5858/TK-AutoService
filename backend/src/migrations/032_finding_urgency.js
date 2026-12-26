// 2026-12-26 แจ้งปัญหา: ความด่วน 4 ระดับ + ประวัติ (กฎ C85–C88) · รันซ้ำได้
// job_notes.severity watch/critical → normal/recommended/urgent/critical ("ເຝົ້າເບິ່ງ" ไม่ใช่ความด่วน → normal + คำแนะนำ monitor)
// job_notes เพิ่ม เหตุผลห้ามขับ / คำแนะนำช่าง / ตำแหน่ง / อาการที่ช่างเห็น / หลายรูป · job_note_urgency = ประวัติ (เพิ่มอย่างเดียว) · repair_problems.kind เพิ่ม unsafe
const { DataTypes: T } = require('sequelize');

const COLUMNS = {
  severity_reason: { type: T.STRING(255), allowNull: true },
  advice: { type: T.ENUM('monitor', 'inspect', 'repair', 'replace'), allowNull: true },
  locations: { type: T.JSON, allowNull: true },
  observed: { type: T.STRING(500), allowNull: true },
  photos: { type: T.JSON, allowNull: true },
};
const LEVELS = "'normal','recommended','urgent','critical'";
const HISTORY = `CREATE TABLE IF NOT EXISTS job_note_urgency (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, note_id INT NOT NULL, from_level ENUM(${LEVELS}) NULL, to_level ENUM(${LEVELS}) NOT NULL,
  reason VARCHAR(255) NULL, user_id INT NULL, created_at DATETIME NOT NULL, KEY job_note_urgency_note_id (note_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// เหตุผลที่ห้ามขับ (ตั้งต้น · เจ้าของแก้ได้ที่ ຂໍ້ມູນຫຼັກ)
const UNSAFE = [
  ['ເບຣກບໍ່ຢູ່', 'เบรกไม่อยู่', 'Brakes do not hold'],
  ['ພວງມາໄລຄວບຄຸມບໍ່ໄດ້', 'พวงมาลัยควบคุมไม่ได้', 'Steering is not under control'],
  ['ລໍ້ ຫຼື ຊ່ວງລ່າງອາດຫຼຸດ', 'ล้อหรือช่วงล่างอาจหลุด', 'Wheel or suspension may come off'],
  ['ນ້ຳມັນເຊື້ອໄຟຮົ່ວ', 'น้ำมันเชื้อเพลิงรั่ว', 'Fuel leak'],
  ['ສ່ຽງໄຟໄໝ້', 'เสี่ยงไฟไหม้', 'Fire risk'],
  ['ຢາງອາດແຕກ', 'ยางอาจระเบิด', 'Tyre may burst'],
];
async function seedUnsafe(sequelize) {
  const [[{ n }]] = await sequelize.query("SELECT COUNT(*) n FROM repair_problems WHERE kind = 'unsafe'");
  if (Number(n)) return;
  for (const [i, p] of UNSAFE.entries()) {
    await sequelize.query("INSERT INTO repair_problems (kind, repair_system_id, name, name_th, name_en, sort, is_active, created_at, updated_at) VALUES ('unsafe', NULL, ?, ?, ?, ?, 1, NOW(), NOW())", { replacements: [...p, (i + 1) * 10] });
  }
}

module.exports = {
  name: '032_finding_urgency',
  seedUnsafe,
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('job_notes')) {
      const have = await qi.describeTable('job_notes');
      for (const [name, def] of Object.entries(COLUMNS)) if (!have[name]) await qi.addColumn('job_notes', name, def);
      const type = String(have.severity.type).toLowerCase();
      if (!type.includes("'normal'")) await sequelize.query(`ALTER TABLE job_notes MODIFY severity ENUM('watch',${LEVELS}) NULL`);
      if (!type.includes("'normal'") || type.includes("'watch'")) {
        await sequelize.query("UPDATE job_notes SET advice = COALESCE(advice, 'monitor'), severity = 'normal' WHERE severity = 'watch'");
        await sequelize.query(`ALTER TABLE job_notes MODIFY severity ENUM(${LEVELS}) NULL`);
      }
      await sequelize.query(HISTORY);
      // บันทึกเดิม: แถวแรกของประวัติ = คนและเวลาที่แจ้ง
      await sequelize.query(`INSERT INTO job_note_urgency (note_id, from_level, to_level, reason, user_id, created_at)
        SELECT n.id, NULL, n.severity, n.severity_reason, n.user_id, n.created_at FROM job_notes n
        WHERE n.severity IS NOT NULL AND NOT EXISTS (SELECT 1 FROM job_note_urgency h WHERE h.note_id = n.id)`);
    }
    if (tables.includes('repair_problems')) {
      const kind = String((await qi.describeTable('repair_problems')).kind.type).toLowerCase();
      if (!kind.includes("'unsafe'")) await sequelize.query("ALTER TABLE repair_problems MODIFY kind ENUM('problem','test_fail','unsafe') NOT NULL");
      await seedUnsafe(sequelize);
    }
  },
};
