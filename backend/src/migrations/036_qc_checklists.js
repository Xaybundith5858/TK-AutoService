// 2027-01-01 QC ตามประเภทงาน (กฎ C108–C113, docs/auto-repair/QC_FINDING_TEST_PLAN.md) · รันซ้ำได้ · เพิ่มอย่างเดียว
// - check_items.is_required / job_check_results.is_required: ข้อบังคับ (ผลเก็บค่า ณ วันตรวจ)
// - services.repair_system_id: ผูกบริการกับประเภทงาน → ใบ QC งานติดตั้ง
// - job_notes.stage: ปัญหาพบขั้นไหน (intake / repair / qc) · แถวเก่า = ว่าง
// - job_estimate_lines.manager_approved_*: OD-2 งานเพิ่มต้องผ่านผู้จัดการ (ค่าตั้งปิด = แบบเดิม)
// - repair_systems.sort: ลำดับประเภทงาน
// - ข้อมูลตั้งต้น: ประเภทงานติดตั้ง 3 + ข้อ QC + ปัญหาที่พบ (ใส่เฉพาะชื่อที่ยังไม่มี) · ไม่ลบ/ไม่แก้ของเดิม ยกเว้นคำ 2 ข้อทั่วไปที่ยังเป็นคำเดิม
const COLUMNS = [
  ['check_items', 'is_required', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['job_check_results', 'is_required', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['services', 'repair_system_id', 'INT NULL'],
  ['job_notes', 'stage', "ENUM('intake','repair','qc') NULL"],
  ['job_estimate_lines', 'manager_approved_by', 'INT NULL'],
  ['job_estimate_lines', 'manager_approved_at', 'DATETIME NULL'],
  ['repair_systems', 'sort', 'INT NOT NULL DEFAULT 0'],
];

// [ลาว, ไทย, อังกฤษ, บังคับ]
const SYSTEMS = [
  { name: 'ລໍ້ແມັກ ແລະ ຢາງລົດ', th: 'ล้อแม็กและยาง', en: 'Alloy wheels & tyres', sort: 30,
    qc: [
      ['ຂະໜາດ ແລະ ການໃສ່ລໍ້ຖືກຕ້ອງ', 'ขนาดและการใส่ล้อถูกต้อง', 'Correct wheel size & fitment', 1],
      ['ຂັນນັອດລໍ້ແໜ້ນຕາມແຮງບິດ', 'ขันน็อตล้อแน่นตามแรงบิด', 'Wheel nuts torqued', 1],
      ['ກວດລົມຢາງແລ້ວ', 'ตรวจลมยางแล้ว', 'Tyre pressure checked', 1],
      ['ທິດທາງ ແລະ ການໃສ່ຢາງຖືກຕ້ອງ', 'ทิศทางและการใส่ยางถูกต้อง', 'Tyre direction & fitting correct', 1],
      ['ບໍ່ມີລົມຮົ່ວ', 'ไม่มีลมรั่ว', 'No air leak', 1],
      ['ບໍ່ມີຮອຍເສຍຫາຍຈາກການຕິດຕັ້ງ', 'ไม่มีรอยเสียหายจากการติดตั้ง', 'No damage from installation', 1],
      ['ຖ່ວງລໍ້ແລ້ວ (ຖ້າມີ)', 'ถ่วงล้อแล้ว (ถ้ามี)', 'Wheel balance checked (if applicable)', 0],
      ['ກວດ TPMS ແລ້ວ (ຖ້າມີ)', 'ตรวจ TPMS แล้ว (ถ้ามี)', 'TPMS checked (if applicable)', 0],
    ],
    problems: [
      ['ລໍ້ຄົດ', 'ล้อคด', 'Bent wheel'], ['ລໍ້ແຕກ', 'ล้อแตก', 'Cracked wheel'], ['ຢາງຮົ່ວ / ຖືກຕະປູ', 'ยางรั่ว / โดนตะปู', 'Tyre puncture'],
      ['ຢາງບວມ', 'ยางบวม', 'Tyre bulge'], ['ຢາງສຶກບໍ່ສະເໝີ', 'ยางสึกไม่สม่ำเสมอ', 'Uneven tyre wear'], ['ລົມຮົ່ວ', 'ลมรั่ว', 'Air leak'],
      ['ລໍ້ສັ່ນ', 'ล้อสั่น', 'Wheel vibration'],
    ] },
  { name: 'ໄຟລົດ ແລະ LED', th: 'ไฟรถและ LED', en: 'Lights & LED', sort: 40,
    qc: [
      ['ໄຟທີ່ຕິດຕັ້ງເຮັດວຽກທຸກດວງ', 'ไฟที่ติดตั้งทำงานทุกดวง', 'All installed lights work', 1],
      ['ກວດໄຟສູງ ແລະ ໄຟຕ່ຳແລ້ວ', 'ตรวจไฟสูงและไฟต่ำแล้ว', 'High & low beam checked', 1],
      ['ກວດໄຟຕັດໝອກແລ້ວ (ຖ້າມີ)', 'ตรวจไฟตัดหมอกแล้ว (ถ้ามี)', 'Fog lights checked (if applicable)', 0],
      ['ກວດໄຟລ້ຽວແລ້ວ', 'ตรวจไฟเลี้ยวแล้ว', 'Turn signals checked', 1],
      ['ກວດໄຟເບຣກແລ້ວ (ຖ້າມີ)', 'ตรวจไฟเบรกแล้ว (ถ้ามี)', 'Brake lights checked (if applicable)', 0],
      ['ຕັ້ງມຸມໄຟແລ້ວ (ຖ້າມີ)', 'ตั้งมุมไฟแล้ว (ถ้ามี)', 'Light alignment checked (if applicable)', 0],
      ['ສາຍໄຟ ແລະ ປລັກແໜ້ນ', 'สายไฟและปลั๊กแน่น', 'Wiring & connectors secured', 1],
      ['ບໍ່ມີສາຍໄຟເປືອຍ ຫຼື ຫຼວມ', 'ไม่มีสายไฟเปลือยหรือหลวม', 'No exposed or loose wiring', 1],
    ],
    problems: [
      ['ໄຟບໍ່ຕິດ', 'ไฟไม่ติด', 'Light does not work'], ['LED ກະພິບ', 'LED กะพริบ', 'LED flickering'], ['ໄຟຕັດໝອກເສຍ', 'ไฟตัดหมอกเสีย', 'Fog light fault'],
      ['ສາຍໄຟເສຍຫາຍ', 'สายไฟเสียหาย', 'Damaged wiring'], ['ມຸມໄຟບໍ່ຖືກ', 'มุมไฟไม่ถูก', 'Incorrect light alignment'],
    ] },
  { name: 'ອຸປະກອນ 4x4 ແລະ Off-road', th: 'อุปกรณ์ 4x4 และออฟโรด', en: '4x4 & off-road accessories', sort: 50,
    qc: [
      ['ຕິດຕັ້ງຕາມຕຳແໜ່ງທີ່ອະນຸມັດ', 'ติดตั้งตามตำแหน่งที่อนุมัติ', 'Installed in the approved position', 1],
      ['ຂາຍຶດແໜ້ນ', 'ขายึดแน่น', 'Mounting brackets secure', 1],
      ['ກວດການຕໍ່ໄຟແລ້ວ (ຖ້າມີ)', 'ตรวจการต่อไฟแล้ว (ถ้ามี)', 'Electrical connections checked (if applicable)', 0],
      ['ບໍ່ກີດຂວາງການໃຊ້ລົດ', 'ไม่กีดขวางการใช้รถ', 'No interference with vehicle operation', 1],
      ['ບໍ່ສັ່ນຜິດປົກກະຕິ', 'ไม่สั่นผิดปกติ', 'No abnormal vibration', 1],
      ['ກວດຄວາມງາມ ແລະ ແນວການຕິດຕັ້ງແລ້ວ', 'ตรวจความเรียบร้อยและแนวการติดตั้งแล้ว', 'Appearance & alignment checked', 1],
    ],
    problems: [
      ['ຂາຍຶດຫຼວມ', 'ขายึดหลวม', 'Loose mounting bracket'], ['ອຸປະກອນເສຍຫາຍ', 'อุปกรณ์เสียหาย', 'Damaged accessory'],
      ['ສັ່ນຜິດປົກກະຕິ', 'สั่นผิดปกติ', 'Abnormal vibration'], ['ການຕໍ່ໄຟມີບັນຫາ', 'การต่อไฟมีปัญหา', 'Electrical connection problem'],
    ] },
];
// ประเภทที่มีอยู่แล้ว (หาด้วยชื่อลาว) → ข้อ QC ที่เพิ่ม
const EXISTING = [
  { name: 'ຊ່ວງລ່າງ', sort: 10, qc: [
    ['ຕິດຕັ້ງຊິ້ນສ່ວນຊ່ວງລ່າງຖືກຕ້ອງ', 'ติดตั้งชิ้นส่วนช่วงล่างถูกต้อง', 'Suspension parts installed correctly', 1],
    ['ຕິດຕັ້ງໂຊ້ກອັບຖືກຕ້ອງ', 'ติดตั้งโช้คอัพถูกต้อง', 'Shock absorbers installed correctly', 1],
    ['ກວດລູກໝາກ ແລະ ບູດແລ້ວ', 'ตรวจลูกหมากและบูชแล้ว', 'Ball joints & bushings checked', 1],
    ['ພວງມາໄລເຮັດວຽກປົກກະຕິ', 'พวงมาลัยทำงานปกติ', 'Steering works normally', 1],
    ['ລອງຂັບ ບໍ່ສັ່ນຜິດປົກກະຕິ', 'ทดลองขับ ไม่สั่นผิดปกติ', 'No abnormal vibration on road test', 1],
  ], optional: ['ຄວາມສູງລົດ ຊ້າຍ / ຂວາ ເທົ່າກັນ'] },
  { name: 'ປໍ້າ ແລະ ຫົວສີດ', sort: 20, qc: [
    ['ກວດການຕິດຕັ້ງປໍ້າ ແລະ ຫົວສີດແລ້ວ', 'ตรวจการติดตั้งปั๊มและหัวฉีดแล้ว', 'Pump & injector installation checked', 1],
    ['ກວດການເລັ່ງເຄື່ອງແລ້ວ (ຖ້າມີ)', 'ตรวจการเร่งเครื่องแล้ว (ถ้ามี)', 'Acceleration response checked (if applicable)', 0],
    ['ບໍ່ມີໄຟເຕືອນທີ່ກ່ຽວກັບງານທີ່ສ້ອມ', 'ไม่มีไฟเตือนที่เกี่ยวกับงานที่ซ่อม', 'No warning lights related to the repair', 1],
  ], optional: ['ຄ່າສີດທຸກຫົວຢູ່ໃນເກນ', 'ໃສ່ແຫວນຮອງ ແລະ ໂອລີງໃໝ່'] },
  { name: 'ອື່ນໆ', sort: 90, qc: [
    ['ງານກົງກັບໃບສະເໜີລາຄາທີ່ອະນຸມັດ', 'งานตรงกับใบเสนอราคาที่อนุมัติ', 'Work matches the approved quotation', 1],
    ['ຕິດຕັ້ງສຳເລັດຖືກຕ້ອງ', 'ติดตั้งเสร็จถูกต้อง', 'Installation completed correctly', 1],
    ['ກວດການຕໍ່ໄຟແລ້ວ (ຖ້າມີ)', 'ตรวจการต่อไฟแล้ว (ถ้ามี)', 'Electrical connections checked (if applicable)', 0],
    ['ທົດລອງການໃຊ້ງານແລ້ວ', 'ทดลองการใช้งานแล้ว', 'Function tested', 1],
    ['ກວດຄວາມງາມແລ້ວ', 'ตรวจความเรียบร้อยแล้ว', 'Final appearance checked', 1],
  ] },
];
const GENERAL_ADD = [['ກວດພື້ນທີ່ເຮັດວຽກອ້ອມລົດແລ້ວ', 'ตรวจพื้นที่ทำงานรอบรถแล้ว', 'Final work area inspected', 1, 90]];
const GENERAL_RENAME = [
  ['ບໍ່ມີຮອຍຮົ່ວຊຶມ', 'ບໍ່ມີການຮົ່ວຊຶມຈາກງານທີ່ເຮັດ', 'ไม่มีรั่วซึมจากงานที่ทำ', 'No leaks caused by the work'],
  ['ບໍ່ມີໄຟເຕືອນໜ້າປັດ', 'ບໍ່ມີໄຟເຕືອນຈາກງານທີ່ເຮັດ', 'ไม่มีไฟเตือนจากงานที่ทำ', 'No warning lights caused by the work'],
];
const GENERAL_OPTIONAL = ['ລອງຂັບ'];
// บริการเดิม (รหัส) → ประเภทงาน (ชื่อลาว) · ตั้งเฉพาะที่ยังว่าง
const SERVICE_MAP = [
  ['SV-WHEEL', 'ລໍ້ແມັກ ແລະ ຢາງລົດ'], ['SV-LIGHT', 'ໄຟລົດ ແລະ LED'], ['SV-SUSP', 'ຊ່ວງລ່າງ'], ['SV-BODY', 'ອຸປະກອນ 4x4 ແລະ Off-road'],
  ['SV-INTERIOR', 'ອື່ນໆ'], ['SV-OTHER', 'ອື່ນໆ'],
  ['SV-INJ-TEST', 'ປໍ້າ ແລະ ຫົວສີດ'], ['SV-INJ-FIT', 'ປໍ້າ ແລະ ຫົວສີດ'], ['SV-INJ-SET', 'ປໍ້າ ແລະ ຫົວສີດ'], ['SV-PUMP-TEST', 'ປໍ້າ ແລະ ຫົວສີດ'],
  ['SV-PUMP-FIT', 'ປໍ້າ ແລະ ຫົວສີດ'], ['SV-PUMP-SET', 'ປໍ້າ ແລະ ຫົວສີດ'], ['SV-PUMP-CLEAN', 'ປໍ້າ ແລະ ຫົວສີດ'], ['SV-TANK-CLEAN', 'ປໍ້າ ແລະ ຫົວສີດ'],
];

module.exports = {
  name: '036_qc_checklists',
  SYSTEMS, EXISTING,
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!['check_items', 'job_check_results', 'services', 'job_notes', 'job_estimate_lines', 'repair_systems'].every((x) => tables.includes(x))) return;
    for (const [table, column, type] of COLUMNS) {
      if (!(await qi.describeTable(table))[column]) await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
    const q = (sql, replacements) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
    const run = (sql, replacements) => sequelize.query(sql, { replacements });
    const now = new Date();
    const systemId = async (name) => (await q('SELECT id FROM repair_systems WHERE name = ? ORDER BY id LIMIT 1', [name]))[0]?.id || null;
    const addQc = async (sysId, group, [name, th, en, req], sort) => {
      const has = await q("SELECT id FROM check_items WHERE kind = 'qc' AND name = ? AND repair_system_id <=> ?", [name, sysId]);
      if (has.length) return;
      await run("INSERT INTO check_items (kind, group_name, name, name_th, name_en, repair_system_id, sort, is_active, is_required, created_at, updated_at) VALUES ('qc', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
        [group, name, th, en, sysId, sort, req, now, now]);
    };
    const nextSort = async (sysId) => ((await q("SELECT MAX(sort) m FROM check_items WHERE kind = 'qc' AND repair_system_id <=> ?", [sysId]))[0]?.m || 0) + 10;
    for (const s of SYSTEMS) {
      let id = await systemId(s.name);
      if (!id) {
        await run('INSERT INTO repair_systems (name, name_th, name_en, is_active, sort, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)', [s.name, s.th, s.en, s.sort, now, now]);
        id = await systemId(s.name);
      }
      for (const [i, item] of s.qc.entries()) await addQc(id, s.name, item, (i + 1) * 10);
      for (const [i, [name, th, en]] of s.problems.entries()) {
        if ((await q("SELECT id FROM repair_problems WHERE kind = 'problem' AND repair_system_id = ? AND name = ?", [id, name])).length) continue;
        await run("INSERT INTO repair_problems (kind, repair_system_id, name, name_th, name_en, sort, is_active, created_at, updated_at) VALUES ('problem', ?, ?, ?, ?, ?, 1, ?, ?)", [id, name, th, en, (i + 1) * 10, now, now]);
      }
    }
    for (const s of EXISTING) {
      const id = await systemId(s.name);
      if (!id) continue;
      await run('UPDATE repair_systems SET sort = ? WHERE id = ? AND sort = 0', [s.sort, id]);
      for (const item of s.qc) await addQc(id, s.name, item, await nextSort(id));
      for (const name of s.optional || []) await run("UPDATE check_items SET is_required = 0 WHERE kind = 'qc' AND repair_system_id = ? AND name = ?", [id, name]);
    }
    // ข้อทั่วไป (repair_system_id ว่าง) มีอยู่แล้วเท่านั้นจึงเพิ่ม/แก้ — ฐานที่ไม่มีข้อทั่วไปเลยไม่ใส่
    if ((await q("SELECT COUNT(*) n FROM check_items WHERE kind = 'qc' AND repair_system_id IS NULL"))[0].n > 0) {
      for (const [name, th, en, req, sort] of GENERAL_ADD) await addQc(null, 'ທົ່ວໄປ', [name, th, en, req], sort);
      for (const [from, name, th, en] of GENERAL_RENAME) await run("UPDATE check_items SET name = ?, name_th = ?, name_en = ? WHERE kind = 'qc' AND repair_system_id IS NULL AND name = ?", [name, th, en, from]);
      for (const name of GENERAL_OPTIONAL) await run("UPDATE check_items SET is_required = 0 WHERE kind = 'qc' AND repair_system_id IS NULL AND name = ?", [name]);
    }
    for (const [code, sysName] of SERVICE_MAP) {
      const id = await systemId(sysName);
      if (id) await run('UPDATE services SET repair_system_id = ? WHERE code = ? AND repair_system_id IS NULL', [id, code]);
    }
  },
};
