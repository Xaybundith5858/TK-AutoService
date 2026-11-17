// 2026-11-17: บทบาท "ผู้ตรวจบัญชี" (auditor) อ่านอย่างเดียว สำหรับผู้ทำบัญชีภายนอก (docs/ACCOUNTANT_PACK.md ข้อ 6.4)
// รันซ้ำได้: เพิ่มค่าใน ENUM users.role เมื่อยังไม่มีเท่านั้น ไม่แตะข้อมูลเดิม
module.exports = {
  name: '010_auditor_role',
  async up(sequelize, t) {
    const [[col]] = await sequelize.query("SHOW COLUMNS FROM users LIKE 'role'", { transaction: t });
    if (col && !String(col.Type).includes("'auditor'")) {
      await sequelize.query(
        "ALTER TABLE users MODIFY role ENUM('owner','manager','sales','warehouse','technician','accountant','auditor') NOT NULL",
        { transaction: t },
      );
    }
  },
};
