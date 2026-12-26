// 2026-12-26 หน้างานของช่าง T-1…T-3 (docs/auto-repair/TECHNICIAN_WORK_DESIGN.md) · รันซ้ำได้ · เพิ่มอย่างเดียว ไม่แตะข้อมูลเดิม
// T-1 job_work_logs (จับเวลา) + job_estimate_lines.work_done_at/by · T-2 repair_problems (รายการปัญหา) + job_notes ระบบ/ความด่วน/รูป/อะไหล่ + รูประหว่างซ่อม
// T-3 job_checks.kind เพิ่ม test (ช่างทดสอบก่อนส่ง QC)
const { DataTypes: T } = require('sequelize');

const COLUMNS = {
  job_estimate_lines: { work_done_at: { type: T.DATE, allowNull: true }, work_done_by: { type: T.INTEGER, allowNull: true } },
  job_notes: {
    repair_system_id: { type: T.INTEGER, allowNull: true }, severity: { type: T.ENUM('watch', 'critical'), allowNull: true },
    photo_path: { type: T.STRING(255), allowNull: true }, product_id: { type: T.INTEGER, allowNull: true },
    product_qty: { type: T.INTEGER, allowNull: true }, client_ref: { type: T.STRING(40), allowNull: true, unique: true },
  },
};
// เพิ่มค่าต่อท้าย ENUM (ค่าเดิมอยู่ครบ)
const ENUMS = [
  ['job_photos', 'kind', 'during', "ENUM('before','after','during') NOT NULL"],
  ['job_checks', 'kind', 'test', "ENUM('inspection','qc','diagnosis','test') NOT NULL"],
];
const TABLES = [
  `CREATE TABLE IF NOT EXISTS repair_problems (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, kind ENUM('problem','test_fail') NOT NULL, repair_system_id INT NULL,
    name VARCHAR(150) NOT NULL, name_th VARCHAR(150) NULL, name_en VARCHAR(150) NULL, sort INT NOT NULL DEFAULT 0, is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, KEY repair_problems_kind_is_active (kind, is_active)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS job_work_logs (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, job_id INT NOT NULL, estimate_line_id INT NOT NULL, user_id INT NOT NULL,
    started_at DATETIME NOT NULL, ended_at DATETIME NULL, note_id INT NULL, needs_hours TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, KEY job_work_logs_job_id (job_id), KEY job_work_logs_user_id_ended_at (user_id, ended_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

// รายการตั้งต้น (TD-3): ระบบ = ชื่อลาวใน 016 · เจ้าของแก้/เพิ่ม/ปิดได้ใน ຂໍ້ມູນຫຼັກ · [ลาว, ไทย, อังกฤษ]
const PROBLEMS = {
  'ເຄື່ອງຍົນ': [
    ['ນ້ຳມັນເຄື່ອງຮົ່ວ', 'น้ำมันเครื่องรั่ว', 'Engine oil leak'], ['ນ້ຳມັນເຄື່ອງດຳ / ໝົດອາຍຸ', 'น้ำมันเครื่องดำ / หมดอายุ', 'Engine oil dirty or overdue'],
    ['ເຄື່ອງຮ້ອນ', 'เครื่องร้อน', 'Overheating'], ['ນ້ຳຫຼໍ່ເຢັນຮົ່ວ', 'น้ำหล่อเย็นรั่ว', 'Coolant leak'], ['ເຄື່ອງສັ່ນ', 'เครื่องสั่น', 'Engine vibration'],
    ['ສາຍພານແຕກ', 'สายพานแตกลาย', 'Belt cracked'], ['ກອງອາກາດຕັນ', 'กรองอากาศตัน', 'Air filter clogged'], ['ຄວັນຜິດປົກກະຕິ', 'ควันผิดปกติ', 'Abnormal smoke'],
  ],
  'ແອຣ໌': [
    ['ແອຣ໌ບໍ່ເຢັນ', 'แอร์ไม่เย็น', 'Not cooling'], ['ນ້ຳຢາແອຣ໌ຮົ່ວ', 'น้ำยาแอร์รั่ว', 'Refrigerant leak'], ['ຄອມແອຣ໌ມີສຽງ', 'คอมแอร์มีเสียง', 'Compressor noise'],
    ['ພັດລົມບໍ່ເຮັດວຽກ', 'พัดลมไม่ทำงาน', 'Fan not working'], ['ກອງແອຣ໌ຕັນ', 'กรองแอร์ตัน', 'Cabin filter clogged'],
  ],
  'ລະບົບໄຟຟ້າ': [
    ['ແບັດເຕີຣີເສື່ອມ', 'แบตเตอรี่เสื่อม', 'Weak battery'], ['ໄຟບໍ່ສາກ', 'ไฟไม่ชาร์จ', 'Not charging'], ['ໄຟໜ້າ / ໄຟທ້າຍບໍ່ຕິດ', 'ไฟหน้า / ไฟท้ายไม่ติด', 'Lights not working'],
    ['ສາຍໄຟຂາດ', 'สายไฟขาด', 'Broken wire'], ['ຟິວຂາດ', 'ฟิวส์ขาด', 'Blown fuse'], ['ໄຟເຕືອນຂຶ້ນໜ້າປັດ', 'ไฟเตือนขึ้นหน้าปัด', 'Warning light on'],
  ],
  'ຊ່ວງລ່າງ': [
    ['ໂຊ້ກຮົ່ວ', 'โช้คอัพรั่ว', 'Shock absorber leak'], ['ລູກໝາກຫຼວມ', 'ลูกหมากหลวม', 'Loose ball joint'], ['ບູດແຕກ', 'บูชแตก', 'Worn bushing'],
    ['ມີສຽງດັງ', 'มีเสียงดัง', 'Noise'], ['ພວງມາໄລດຶງ', 'พวงมาลัยดึง', 'Steering pulls'], ['ຢາງສຶກບໍ່ສະເໝີ', 'ยางสึกไม่สม่ำเสมอ', 'Uneven tyre wear'],
  ],
  'ເບຣກ': [
    ['ຜ້າເບຣກໝົດ', 'ผ้าเบรกหมด', 'Brake pads worn'], ['ຈານເບຣກສຶກ', 'จานเบรกสึก', 'Brake disc worn'], ['ນ້ຳມັນເບຣກຮົ່ວ', 'น้ำมันเบรกรั่ว', 'Brake fluid leak'],
    ['ເບຣກມີສຽງ', 'เบรกมีเสียง', 'Brake noise'], ['ເບຣກບໍ່ຢູ່', 'เบรกไม่อยู่', 'Weak braking'], ['ເບຣກມືບໍ່ຢູ່', 'เบรกมือไม่อยู่', 'Handbrake weak'],
  ],
  'ເກຍ ແລະ ລະບົບສົ່ງກຳລັງ': [
    ['ນ້ຳມັນເກຍຮົ່ວ', 'น้ำมันเกียร์รั่ว', 'Gearbox oil leak'], ['ເຂົ້າເກຍຍາກ', 'เข้าเกียร์ยาก', 'Hard to shift'], ['ຄລັດໝົດ', 'คลัตช์หมด', 'Clutch worn'],
    ['ເພົາມີສຽງ', 'เพลามีเสียง', 'Driveshaft noise'], ['ຢາງຫຸ້ມເພົາຂາດ', 'ยางหุ้มเพลาขาด', 'CV boot torn'],
  ],
};
const TEST_FAILS = [
  ['ຍັງມີສຽງ', 'ยังมีเสียง', 'Still noisy'], ['ສັ່ນ', 'สั่น', 'Vibration'], ['ຮົ່ວ', 'รั่ว', 'Leaking'], ['ພວງມາໄລດຶງ', 'พวงมาลัยดึง', 'Steering pulls'],
  ['ບໍ່ເຮັດວຽກ', 'ไม่ทำงาน', 'Does not work'], ['ອາການເດີມຍັງຢູ່', 'อาการเดิมยังอยู่', 'Same symptom remains'], ['ໄຟເຕືອນຂຶ້ນ', 'ไฟเตือนขึ้น', 'Warning light on'],
];

/** ใส่เฉพาะเมื่อยังไม่มีรายการเลย (เจ้าของปิด/แก้แล้วจะไม่กลับมา) */
async function seedProblems(sequelize) {
  const [[{ n }]] = await sequelize.query('SELECT COUNT(*) n FROM repair_problems');
  if (Number(n)) return;
  const [systems] = await sequelize.query('SELECT id, name FROM repair_systems');
  const rows = [];
  for (const s of systems) (PROBLEMS[s.name] || []).forEach((p, i) => rows.push(['problem', s.id, ...p, (i + 1) * 10]));
  TEST_FAILS.forEach((p, i) => rows.push(['test_fail', null, ...p, (i + 1) * 10]));
  for (const r of rows) await sequelize.query('INSERT INTO repair_problems (kind, repair_system_id, name, name_th, name_en, sort, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,1,NOW(),NOW())', { replacements: r });
}

module.exports = {
  name: '031_technician_work',
  seedProblems,
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    for (const [table, cols] of Object.entries(COLUMNS)) {
      if (!tables.includes(table)) continue;
      const have = await qi.describeTable(table);
      for (const [name, def] of Object.entries(cols)) if (!have[name]) await qi.addColumn(table, name, def);
    }
    for (const [table, col, value, def] of ENUMS) {
      if (!tables.includes(table)) continue;
      const have = await qi.describeTable(table);
      if (!String(have[col].type).toLowerCase().includes(`'${value}'`)) await sequelize.query(`ALTER TABLE ${table} MODIFY ${col} ${def}`);
    }
    for (const sql of TABLES) await sequelize.query(sql);
    if (tables.includes('repair_systems')) await seedProblems(sequelize);
  },
};
