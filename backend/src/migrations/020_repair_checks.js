// 2026-11-26: งานซ่อม Phase R-5 — ใบตรวจรถ (ฟรี) + QC ก่อนปิดบิล (docs/REPAIR_R5_DESIGN.md, RQ-16…23)
// รันซ้ำได้ · เพิ่มตาราง 3 + คอลัมน์ 1 อย่างเดียว · รายการตั้งต้น (RQ-16) ใส่เฉพาะเมื่อยังไม่มีรายการชนิดนั้นเลย
// ไม่แตะข้อมูลเดิม · ค่าตั้ง qc_mode / qc_self_check ไม่ใส่ในฐาน (ไม่มีค่า = ทุกงาน / ช่างในงานตรวจเองไม่ได้)
const { DataTypes: T } = require('sequelize');

const TABLES = {
  check_items: `CREATE TABLE IF NOT EXISTS check_items (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kind ENUM('inspection','qc') NOT NULL,
    group_name VARCHAR(100) NULL,
    name VARCHAR(150) NOT NULL, name_th VARCHAR(150) NULL, name_en VARCHAR(150) NULL,
    unit VARCHAR(20) NULL,
    repair_system_id INT NULL,
    sort INT NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    KEY check_items_kind_is_active (kind, is_active)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  job_checks: `CREATE TABLE IF NOT EXISTS job_checks (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    job_id INT NOT NULL,
    kind ENUM('inspection','qc') NOT NULL,
    round INT NOT NULL DEFAULT 1,
    status ENUM('draft','done') NOT NULL DEFAULT 'draft',
    result ENUM('pass','fail') NULL,
    inspector_id INT NULL,
    done_at DATETIME NULL,
    odometer INT NULL,
    note VARCHAR(500) NULL,
    work_key VARCHAR(40) NULL,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    KEY job_checks_job_id_kind (job_id, kind)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  job_check_results: `CREATE TABLE IF NOT EXISTS job_check_results (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    check_id INT NOT NULL,
    item_id INT NULL,
    group_name VARCHAR(100) NULL,
    name VARCHAR(150) NOT NULL, name_th VARCHAR(150) NULL, name_en VARCHAR(150) NULL,
    unit VARCHAR(20) NULL,
    sort INT NOT NULL DEFAULT 0,
    status ENUM('good','watch','critical','not_checked','pass','fail','na') NULL,
    value DECIMAL(12,2) NULL,
    note VARCHAR(255) NULL,
    photo_path VARCHAR(255) NULL,
    copied TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    KEY job_check_results_check_id (check_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
};

// RQ-16: [หมวด, ชื่อลาว, ไทย, อังกฤษ, หน่วย]
const INSPECTION = [
  ['ໄຟ ແລະ ພາຍນອກ', 'ໄຟໜ້າ', 'ไฟหน้า', 'Headlights'],
  ['ໄຟ ແລະ ພາຍນອກ', 'ໄຟທ້າຍ ແລະ ໄຟເບຣກ', 'ไฟท้ายและไฟเบรก', 'Tail and brake lights'],
  ['ໄຟ ແລະ ພາຍນອກ', 'ໄຟລ້ຽວ', 'ไฟเลี้ยว', 'Turn signals'],
  ['ໄຟ ແລະ ພາຍນອກ', 'ໃບປັດນ້ຳຝົນ', 'ใบปัดน้ำฝน', 'Wiper blades'],
  ['ໄຟ ແລະ ພາຍນອກ', 'ແວ່ນ ແລະ ກະຈົກ', 'กระจกและกระจกมองข้าง', 'Glass and mirrors'],
  ['ຢາງ ແລະ ລໍ້', 'ດອກຢາງ', 'ดอกยาง', 'Tread depth', 'mm'],
  ['ຢາງ ແລະ ລໍ້', 'ລົມຢາງ', 'ลมยาง', 'Tyre pressure', 'psi'],
  ['ຢາງ ແລະ ລໍ້', 'ແກ້ມຢາງ', 'แก้มยาง', 'Sidewalls'],
  ['ຢາງ ແລະ ລໍ້', 'ຢາງສຳຮອງ', 'ยางอะไหล่', 'Spare tyre'],
  ['ຢາງ ແລະ ລໍ້', 'ລູກປືນລໍ້', 'ลูกปืนล้อ', 'Wheel bearings'],
  ['ເບຣກ', 'ຜ້າເບຣກໜ້າ', 'ผ้าเบรกหน้า', 'Front brake pads', 'mm'],
  ['ເບຣກ', 'ຜ້າເບຣກຫຼັງ', 'ผ้าเบรกหลัง', 'Rear brake pads', 'mm'],
  ['ເບຣກ', 'ຈານເບຣກ', 'จานเบรก', 'Brake discs'],
  ['ເບຣກ', 'ນ້ຳມັນເບຣກ', 'น้ำมันเบรก', 'Brake fluid'],
  ['ເບຣກ', 'ເບຣກມື', 'เบรกมือ', 'Parking brake'],
  ['ຊ່ວງລ່າງ ແລະ ພວງມາໄລ', 'ໂຊ້ກໜ້າ', 'โช้คหน้า', 'Front shocks'],
  ['ຊ່ວງລ່າງ ແລະ ພວງມາໄລ', 'ໂຊ້ກຫຼັງ', 'โช้คหลัง', 'Rear shocks'],
  ['ຊ່ວງລ່າງ ແລະ ພວງມາໄລ', 'ລູກໝາກ ແລະ ຄັນຊັກ', 'ลูกหมากและคันชัก', 'Ball joints and tie rods'],
  ['ຊ່ວງລ່າງ ແລະ ພວງມາໄລ', 'ບູດປີກນົກ', 'บูชปีกนก', 'Control arm bushes'],
  ['ຊ່ວງລ່າງ ແລະ ພວງມາໄລ', 'ຢາງກັນໂຄງ', 'ยางกันโคลง', 'Stabiliser bushes'],
  ['ຊ່ວງລ່າງ ແລະ ພວງມາໄລ', 'ພວງມາໄລ (ຟຣີ / ສຽງ)', 'พวงมาลัย (ฟรี / เสียง)', 'Steering (play / noise)'],
  ['ຫ້ອງເຄື່ອງ', 'ນ້ຳມັນເຄື່ອງ', 'น้ำมันเครื่อง', 'Engine oil'],
  ['ຫ້ອງເຄື່ອງ', 'ນ້ຳຢາຫຼໍ່ເຢັນ', 'น้ำยาหล่อเย็น', 'Coolant'],
  ['ຫ້ອງເຄື່ອງ', 'ສາຍພານ', 'สายพาน', 'Drive belts'],
  ['ຫ້ອງເຄື່ອງ', 'ທໍ່ຢາງ', 'ท่อยาง', 'Hoses'],
  ['ຫ້ອງເຄື່ອງ', 'ຮອຍຮົ່ວຊຶມ', 'รอยรั่วซึม', 'Leaks'],
  ['ຫ້ອງເຄື່ອງ', 'ແບັດເຕີຣີ', 'แบตเตอรี่', 'Battery', 'V'],
  ['ຫ້ອງເຄື່ອງ', 'ກອງອາກາດ', 'กรองอากาศ', 'Air filter'],
  ['ອື່ນໆ', 'ແອ (ອຸນຫະພູມລົມ)', 'แอร์ (อุณหภูมิลม)', 'A/C (vent temperature)', '°C'],
  ['ອື່ນໆ', 'ທໍ່ໄອເສຍ', 'ท่อไอเสีย', 'Exhaust'],
];
const QC_GENERAL = [
  ['ທົ່ວໄປ', 'ເຮັດຄົບທຸກລາຍການທີ່ອະນຸມັດ', 'ทำครบทุกรายการที่อนุมัติ', 'All approved work done'],
  ['ທົ່ວໄປ', 'ຂັນນັອດ ແລະ ແຮງບິດຄົບ', 'ขันน็อตและแรงบิดครบ', 'Bolts tightened to torque'],
  ['ທົ່ວໄປ', 'ບໍ່ມີຮອຍຮົ່ວຊຶມ', 'ไม่มีรอยรั่วซึม', 'No leaks'],
  ['ທົ່ວໄປ', 'ບໍ່ມີສຽງຜິດປົກກະຕິ', 'ไม่มีเสียงผิดปกติ', 'No abnormal noise'],
  ['ທົ່ວໄປ', 'ບໍ່ມີໄຟເຕືອນໜ້າປັດ', 'ไม่มีไฟเตือนหน้าปัด', 'No dashboard warning lights'],
  ['ທົ່ວໄປ', 'ລອງຂັບ', 'ทดลองขับ', 'Test drive', 'km'],
  ['ທົ່ວໄປ', 'ອາໄຫຼ່ເກົ່າ ສົ່ງຄືນ ຫຼື ແຈ້ງລູກຄ້າແລ້ວ', 'อะไหล่เก่า คืนหรือแจ้งลูกค้าแล้ว', 'Old parts returned or customer told'],
  ['ທົ່ວໄປ', 'ເຄື່ອງຂອງລູກຄ້າຄົບ ລົດສະອາດ', 'ของลูกค้าครบ รถสะอาด', 'Customer belongings present, car clean'],
];
const QC_SUSPENSION = [
  ['ຊ່ວງລ່າງ', 'ລອງຂັບຜ່ານຫຼຸມ ບໍ່ມີສຽງ', 'ขับผ่านหลุม ไม่มีเสียง', 'No noise over bumps'],
  ['ຊ່ວງລ່າງ', 'ຄວາມສູງລົດ ຊ້າຍ / ຂວາ ເທົ່າກັນ', 'ความสูงรถ ซ้าย / ขวา เท่ากัน', 'Ride height even left / right'],
];

module.exports = {
  name: '020_repair_checks',
  INSPECTION, QC_GENERAL, QC_SUSPENSION,
  // opts.inspection = false → ไม่ใส่ใบตรวจรถฟรี 30 ข้อ (ร้านจริงไม่ใช้ · db:init profile shop)
  async up(sequelize, t, opts = {}) {
    const qi = sequelize.getQueryInterface();
    for (const sql of Object.values(TABLES)) await sequelize.query(sql);
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('job_estimate_lines')) {
      const have = await qi.describeTable('job_estimate_lines');
      if (!have.check_result_id) await qi.addColumn('job_estimate_lines', 'check_result_id', { type: T.INTEGER, allowNull: true });
    }
    const seed = async (kind, rows, systemId = null) => {
      let sort = 0;
      for (const [group, name, th, en, unit] of rows) {
        sort += 10;
        await sequelize.query(`INSERT INTO check_items (kind, group_name, name, name_th, name_en, unit, repair_system_id, sort, is_active, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), NOW())`, { replacements: [kind, group, name, th, en, unit || null, systemId, sort], transaction: t });
      }
    };
    const count = async (kind) => (await sequelize.query('SELECT COUNT(*) AS n FROM check_items WHERE kind = ?', { replacements: [kind], transaction: t }))[0][0].n;
    if (opts.inspection !== false && !(await count('inspection'))) await seed('inspection', INSPECTION);
    if (!(await count('qc'))) {
      await seed('qc', QC_GENERAL);
      const [[sys]] = await sequelize.query("SELECT id FROM repair_systems WHERE name = 'ຊ່ວງລ່າງ' LIMIT 1", { transaction: t });
      if (sys) await seed('qc', QC_SUSPENSION, sys.id);
    }
  },
};
