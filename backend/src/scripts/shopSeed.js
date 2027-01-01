// ข้อมูลตั้งต้นของร้านจริง (profile "shop") — ค่าเริ่มต้นของ db:init
// ร้านซ่อมเฉพาะปั๊ม/หัวฉีด + ขาย/ติดตั้งอุปกรณ์ออฟโรด (เจ้าของสั่ง 2026-12-29): ไม่มีระบบเครื่องยนต์/แอร์/ไฟฟ้า/เบรก/เกียร์,
// ไม่มีใบตรวจรถฟรี 30 ข้อ, ไม่มีหมวดเครื่องเสียง/กล้องหน้ารถ/ผ้าเบรก, ไม่มีบริการซ่อมบำรุง/ติดตั้งเครื่องเสียง
// ชุดเดิมทั้งหมด (profile "full") ยังใช้กับเทสต์ / E2E / ภาพคู่มือ ที่ต้องการข้อมูลเหล่านั้น
const seed = require('./seedData');

const REMOVED_CATEGORIES = ['AUD', 'CAM', 'BRK'];
const REMOVED_SERVICES = ['SV-AUDIO', 'SV-MAINT'];

const categories = [
  ...seed.categories.filter((c) => !REMOVED_CATEGORIES.includes(c.sku_prefix)),
  { name: 'ກັນຊົນ', name_th: 'กันชน', name_en: 'Bumpers', sku_prefix: 'BMP', spec_schema: [] },
  { name: 'ເຕັ້ນຫຼັງຄາລົດ', name_th: 'เต็นท์หลังคารถ', name_en: 'Roof top tents', sku_prefix: 'TEN', spec_schema: [] },
  { name: 'ອອນນິງ (ກັນສາດລົດ)', name_th: 'ออนนิ่ง (กันสาดรถ)', name_en: 'Awnings', sku_prefix: 'AWN', spec_schema: [] },
];

// ราคา 0 / ประกัน 0 = เจ้าของตั้งเอง (ต้องยืนยันก่อนออกใบเสนอราคา/บิล กฎ C93)
const PUMP_SERVICES = [
  ['SV-INJ-TEST', 'ກວດ ແລະ ທົດສອບຫົວສີດ', 'ตรวจและทดสอบหัวฉีด', 'Injector test', 1],
  ['SV-INJ-FIT', 'ມ້າງ ແລະ ປະກອບຫົວສີດ', 'ถอดและประกอบหัวฉีด', 'Injector removal & fitting', 0],
  ['SV-INJ-SET', 'ຕັ້ງຄ່າຫົວສີດ', 'ตั้งค่าหัวฉีด', 'Injector calibration', 0],
  ['SV-PUMP-TEST', 'ກວດປໍ້າ ແລະ ວັດຄ່າສີດ', 'ตรวจปั๊มและวัดค่าการฉีด', 'Fuel pump test', 1],
  ['SV-PUMP-FIT', 'ມ້າງ ແລະ ປະກອບປໍ້າ', 'ถอดและประกอบปั๊ม', 'Fuel pump removal & fitting', 0],
  ['SV-PUMP-SET', 'ຕັ້ງຄ່າປໍ້າ', 'ตั้งค่าปั๊ม', 'Fuel pump calibration', 0],
  ['SV-PUMP-CLEAN', 'ລ້າງປໍ້າ', 'ล้างปั๊ม', 'Fuel pump cleaning', 0],
  ['SV-TANK-CLEAN', 'ລ້າງຖັງນ້ຳມັນ', 'ล้างถังน้ำมัน', 'Fuel tank cleaning', 0],
].map(([code, name, name_th, name_en, is_diagnosis]) => ({ code, name, name_th, name_en, is_diagnosis, price: 0, warranty_days: 0 }));

const services = [...seed.services.filter((s) => !REMOVED_SERVICES.includes(s.code)), ...PUMP_SERVICES];

const PUMP = 'ປໍ້າ ແລະ ຫົວສີດ';
// ประเภทงานซ่อม · ประเภทงานติดตั้ง 3 ตัวมาจาก migration 036
const REPAIR_SYSTEMS = [
  { name: 'ຊ່ວງລ່າງ', name_th: 'ช่วงล่าง', name_en: 'Suspension', sort: 10 },
  { name: PUMP, name_th: 'ปั๊มและหัวฉีด', name_en: 'Fuel pump & injectors', injector_test: true, sort: 20 },
  { name: 'ອື່ນໆ', name_th: 'อื่น ๆ', name_en: 'Other', sort: 90 },
];

// ข้อ QC ปั๊ม/หัวฉีด ก่อน 036 (036 เพิ่มอีก 3 ข้อ) [ชื่อ, ไทย, อังกฤษ, บังคับ]
const PUMP_QC = [
  ['ຄ່າສີດທຸກຫົວຢູ່ໃນເກນ', 'ค่าการฉีดทุกหัวอยู่ในเกณฑ์', 'All injectors within spec', 0],
  ['ໃສ່ແຫວນຮອງ ແລະ ໂອລີງໃໝ່', 'ใส่แหวนรองและโอริงใหม่', 'New washers & O-rings fitted', 0],
  ['ບໍ່ມີນ້ຳມັນເຊື້ອໄຟຮົ່ວ', 'ไม่มีน้ำมันเชื้อเพลิงรั่ว', 'No fuel leaks', 1],
  ['ສະຕາດຕິດງ່າຍ ເດີນເບົານິ້ງ', 'สตาร์ทติดง่าย เดินเบานิ่ง', 'Starts easily, smooth idle', 1],
];

const PUMP_PROBLEMS = [
  ['ສະຕາດຕິດຍາກ', 'สตาร์ทติดยาก', 'Hard to start'], ['ເຄື່ອງສັ່ນຕອນເດີນເບົາ', 'เครื่องสั่นตอนเดินเบา', 'Rough idle'],
  ['ເລັ່ງບໍ່ຂຶ້ນ', 'เร่งไม่ขึ้น', 'Lack of power'], ['ຄວັນດຳ', 'ควันดำ', 'Black smoke'], ['ຄວັນຂາວ', 'ควันขาว', 'White smoke'],
  ['ກິນນ້ຳມັນຫຼາຍ', 'กินน้ำมันมาก', 'High fuel use'], ['ຫົວສີດມີສຽງດັງ', 'หัวฉีดมีเสียงดัง', 'Injector knock'],
  ['ຫົວສີດຮົ່ວ', 'หัวฉีดรั่ว', 'Injector leaking'], ['ປໍ້າຮົ່ວ', 'ปั๊มรั่ว', 'Fuel pump leaking'],
  ['ໄຟເຕືອນເຄື່ອງຂຶ້ນ', 'ไฟเตือนเครื่องขึ้น', 'Engine warning light'],
];

/** ใส่ข้อ QC + ปัญหาของปั๊ม/หัวฉีด เมื่อระบบนี้ยังไม่มีรายการ (ฐานใหม่เท่านั้น ของที่เจ้าของแก้แล้วไม่ทับ) */
async function seedPump(sequelize) {
  const q = (sql, replacements) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
  const [sys] = await q('SELECT id FROM repair_systems WHERE name = ? LIMIT 1', [PUMP]);
  if (!sys) return;
  if (!(await q("SELECT id FROM check_items WHERE kind = 'qc' AND repair_system_id = ? LIMIT 1", [sys.id])).length) {
    for (const [i, [name, th, en, req]] of PUMP_QC.entries()) {
      await sequelize.query("INSERT INTO check_items (kind, group_name, name, name_th, name_en, repair_system_id, sort, is_active, is_required, created_at, updated_at) VALUES ('qc', ?, ?, ?, ?, ?, ?, 1, ?, NOW(), NOW())",
        { replacements: [PUMP, name, th, en, sys.id, (i + 1) * 10, req] });
    }
  }
  if (!(await q("SELECT id FROM repair_problems WHERE kind = 'problem' AND repair_system_id = ? LIMIT 1", [sys.id])).length) {
    for (const [i, [name, th, en]] of PUMP_PROBLEMS.entries()) {
      await sequelize.query("INSERT INTO repair_problems (kind, repair_system_id, name, name_th, name_en, sort, is_active, created_at, updated_at) VALUES ('problem', ?, ?, ?, ?, ?, 1, NOW(), NOW())",
        { replacements: [sys.id, name, th, en, (i + 1) * 10] });
    }
  }
}

module.exports = { categories, services, REPAIR_SYSTEMS, seedPump, REMOVED_CATEGORIES, REMOVED_SERVICES };
