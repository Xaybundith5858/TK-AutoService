// db:init ฐานใหม่ (profile shop = ค่าเริ่มต้น) ต้องไม่ใส่ระบบ/หมวด/บริการที่ร้านลบไปแล้ว (เจ้าของสั่ง 2026-12-29)
// profile full = ชุดเดิม สำหรับเทสต์ / E2E / ภาพคู่มือ
// ฐานทิ้งเท่านั้น (ล้างฐานทุกครั้ง): DB_NAME=tk_autoservice_seed_test node --test tests/seed-profile.test.js
process.env.ENV_FILE = '.env.test';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');

if (!env.isTestDb || env.DB_NAME === 'tk_autoservice_test') throw new Error(`Needs a throwaway *_test DB, not ${env.DB_NAME}`);

let m;
const rows = async (sql) => (await m.sequelize.query(sql))[0];
const names = async (sql) => (await rows(sql)).map((r) => Object.values(r)[0]);
after(async () => m && m.sequelize.close());

test('profile shop: ข้อมูลตั้งต้นตามร้านจริง ไม่มีของที่ลบไปแล้ว · รันซ้ำไม่เพิ่ม', async () => {
  m = await initDb({ reset: true, profile: 'shop' });
  const systems = await names('SELECT name_en FROM repair_systems ORDER BY sort');
  assert.deepEqual(systems, ['Suspension', 'Fuel pump & injectors', 'Alloy wheels & tyres', 'Lights & LED', '4x4 & off-road accessories', 'Other']);
  const [pump] = await rows("SELECT id, injector_test FROM repair_systems WHERE name_en = 'Fuel pump & injectors'");
  assert.equal(Number(pump.injector_test), 1);
  assert.equal((await names("SELECT id FROM check_items WHERE kind = 'inspection'")).length, 0, 'ไม่มีใบตรวจรถฟรี');
  assert.equal((await names(`SELECT id FROM check_items WHERE kind = 'qc' AND repair_system_id = ${pump.id}`)).length, 7);
  assert.equal((await names(`SELECT id FROM repair_problems WHERE kind = 'problem' AND repair_system_id = ${pump.id}`)).length, 10);
  assert.equal((await names("SELECT id FROM repair_problems WHERE kind = 'test_fail'")).length, 7);

  const cats = await names('SELECT sku_prefix FROM categories ORDER BY sku_prefix');
  for (const gone of ['AUD', 'CAM', 'BRK']) assert.ok(!cats.includes(gone), `ไม่มีหมวด ${gone}`);
  for (const has of ['BMP', 'TEN', 'AWN', 'WHL', 'OFR']) assert.ok(cats.includes(has), `มีหมวด ${has}`);
  assert.equal(cats.length, 11);

  const svc = await rows('SELECT s.code, s.price, s.is_diagnosis, r.name_en sys FROM services s LEFT JOIN repair_systems r ON r.id = s.repair_system_id ORDER BY s.code');
  const codes = svc.map((s) => s.code);
  for (const gone of ['SV-AUDIO', 'SV-MAINT']) assert.ok(!codes.includes(gone), `ไม่มีบริการ ${gone}`);
  const pumpSvc = svc.filter((s) => s.sys === 'Fuel pump & injectors');
  assert.equal(pumpSvc.length, 8);
  assert.ok(pumpSvc.every((s) => Number(s.price) === 0), 'ราคาบริการปั๊ม/หัวฉีด = 0 เจ้าของตั้งเอง');
  assert.deepEqual(pumpSvc.filter((s) => Number(s.is_diagnosis)).map((s) => s.code), ['SV-INJ-TEST', 'SV-PUMP-TEST']);
  assert.equal(codes.length, 14);

  const count = async () => Number((await rows(`SELECT (SELECT COUNT(*) FROM repair_systems) + (SELECT COUNT(*) FROM check_items)
    + (SELECT COUNT(*) FROM repair_problems) + (SELECT COUNT(*) FROM services) + (SELECT COUNT(*) FROM categories) n`))[0].n);
  const before = await count();
  m = await initDb({ profile: 'shop' }); // db:init ซ้ำบนฐานเดิม
  assert.equal(await count(), before);
});

test('profile full (ชุดที่เทสต์อื่นใช้) ยังมีของเดิม · profile ผิดถูกปฏิเสธ', async () => {
  // ฐาน full ถูกสร้างจริงในเทสต์ชุดอื่นทุกไฟล์ (initDb profile full) — ที่นี่ตรวจว่ารายการต้นทางยังครบ
  const { REPAIR_SYSTEMS } = require('../src/migrations/016_repair_jobs');
  const seed = require('../src/scripts/seedData');
  assert.ok(REPAIR_SYSTEMS.some((r) => r.name_en === 'Brakes'));
  assert.ok(seed.categories.some((c) => c.sku_prefix === 'BRK'));
  assert.ok(seed.services.some((x) => x.code === 'SV-MAINT'));
  await assert.rejects(initDb({ profile: 'demo' }), /unknown seed profile/);
});
