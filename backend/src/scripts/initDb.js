// สร้างฐานข้อมูล + ตาราง + ข้อมูลตั้งต้น
//   npm run db:init        → ฐานจริง: สร้างเฉพาะที่ยังไม่มี ไม่ลบอะไร
//   npm run db:init:test   → ฐานทดสอบ: ล้างแล้วสร้างใหม่ (--reset ใช้ได้กับฐาน *_test เท่านั้น)
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const env = require('../config/env');

async function initDb({ reset = false, profile = process.env.SEED_PROFILE || 'shop' } = {}) {
  // ตรวจก่อน reset: ชื่อผิดต้องไม่ล้างฐาน
  if (!['shop', 'full'].includes(profile)) throw new Error(`unknown seed profile: ${profile} (shop | full)`);
  if (reset && !env.isTestDb) throw new Error(`--reset refused: ${env.DB_NAME} is not a *_test database`);
  const conn = await mysql.createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD });
  try {
    if (reset) {
      // ล้างฐานทดสอบ: ห้ามมีโปรแกรมอื่นต่อฐานนี้อยู่ (เช่น backend-test ที่เจ้าของเปิดลองระบบ หรือเทสต์อีกชุด)
      // เคยเกิด: ล้างพร้อมกับมีคนใช้ฐาน → ลบตารางไป 5 ตัวแล้วค้าง (2026-11-20) · ALLOW_RESET_WITH_CONNECTIONS=1 = ข้ามการตรวจ
      const [others] = await conn.query(
        'SELECT ID, USER, HOST, COMMAND, TIME FROM information_schema.PROCESSLIST WHERE DB = ? AND ID <> CONNECTION_ID()', [env.DB_NAME]);
      if (others.length && process.env.ALLOW_RESET_WITH_CONNECTIONS !== '1') {
        throw new Error(`--reset refused: ${others.length} other connection(s) are using ${env.DB_NAME} `
          + `(${others.map((o) => `${o.HOST} ${o.COMMAND}`).join(', ')}). Stop backend-test / other test runs first.`);
      }
      // ลบทั้งฐานด้วยคำสั่งเดียว แทนการลบทีละตาราง (sync force) ที่ค้างครึ่งทางได้
      await conn.query(`DROP DATABASE IF EXISTS \`${env.DB_NAME}\``);
    }
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await conn.end();
  }

  const m = require('../models');
  // profile "shop" (ค่าเริ่มต้น) = ข้อมูลตั้งต้นของร้านจริงตอนนี้ · "full" = ชุดเดิมทั้งหมด สำหรับเทสต์ / E2E / ภาพคู่มือ
  const shop = profile !== 'full';
  const seed = require('./seedData');
  const shopSeed = require('./shopSeed');
  // sync สร้างตารางใหม่ได้แต่ไม่เพิ่ม column ในตารางเดิม → migration ทำส่วนนั้น (รันซ้ำได้)
  await require('./migrate').prepareSchema(m, { force: reset });

  for (const [key, value] of Object.entries(seed.settings)) await m.Setting.findOrCreate({ where: { key }, defaults: { value } });
  for (const c of shop ? shopSeed.categories : seed.categories) await m.Category.findOrCreate({ where: { name: c.name }, defaults: c });
  for (const s of shop ? shopSeed.services : seed.services) await m.Service.findOrCreate({ where: { code: s.code }, defaults: s });
  for (const c of require('../migrations/003_thb_base').CURRENCIES) await m.Currency.findOrCreate({ where: { code: c.code }, defaults: c });
  for (const f of seed.financeCategories) await m.FinanceCategory.findOrCreate({ where: { name: f.name, kind: f.kind }, defaults: f });
  for (const name of require('../migrations/013_count_units').COUNT_UNITS) await m.Unit.findOrCreate({ where: { name }, defaults: { name } });
  for (const r of shop ? shopSeed.REPAIR_SYSTEMS : require('../migrations/016_repair_jobs').REPAIR_SYSTEMS) await m.RepairSystem.findOrCreate({ where: { name: r.name }, defaults: r });
  // R-5 (RQ-16): รายการใบตรวจรถ + QC ตั้งต้น (ใส่เฉพาะเมื่อยังไม่มี · ต้องมีระบบงานซ่อมก่อน)
  await require('../migrations/020_repair_checks').up(m.sequelize, undefined, { inspection: !shop });
  await require('../migrations/031_technician_work').seedProblems(m.sequelize); // รายการปัญหาตั้งต้น (TD-3)
  // ข้อ QC + ปัญหาปั๊ม/หัวฉีด: หลัง seedProblems (ใส่เฉพาะตารางว่าง) และก่อน 036 (เพิ่มข้อ QC ต่อท้าย)
  if (shop) await shopSeed.seedPump(m.sequelize);
  await require('../migrations/032_finding_urgency').seedUnsafe(m.sequelize); // เหตุผลห้ามขับตั้งต้น (C86)
  await require('../migrations/034_injector_tests_unsafe_handover').up(m.sequelize); // จุดทดสอบหัวฉีดตั้งต้น (C95)
  await require('../migrations/036_qc_checklists').up(m.sequelize); // ประเภทงานติดตั้ง + ข้อ QC/ปัญหาตั้งต้น (C108–C111)
  await m.Warehouse.findOrCreate({ where: { code: 'MAIN' }, defaults: { name: 'ສາງຫຼັກ (ໜ້າຮ້ານ)' } });
  // บัญชีเงินตั้งต้น 6 บัญชี (ฐานทดสอบที่ล้างใหม่ ไม่รัน migration ซ้ำจึงต้องสร้างที่นี่) แล้วผูกแถว ledger ที่ยังไม่มีบัญชี
  const accounts = require('../migrations/004_financial_accounts');
  for (const a of accounts.DEFAULT_ACCOUNTS) await m.FinancialAccount.findOrCreate({ where: { code: a.code }, defaults: a });
  await accounts.backfill(m.sequelize);

  if (!env.ADMIN_PASSWORD) throw new Error('ADMIN_PASSWORD is empty in env file');
  const mk = async (username, full_name, role, password) => {
    const password_hash = await bcrypt.hash(password, 10);
    await m.User.findOrCreate({ where: { username }, defaults: { full_name, role, password_hash } });
  };
  await mk(env.ADMIN_USERNAME, 'Owner', 'owner', env.ADMIN_PASSWORD);

  if (env.isTestDb) {
    // บัญชีทดสอบทุกบทบาท (รหัสผ่านอยู่ใน .env.test → TEST_PASSWORD)
    for (const role of ['manager', 'sales', 'warehouse', 'technician', 'accountant', 'auditor']) {
      await mk(role, `Test ${role}`, role, env.TEST_PASSWORD);
    }
    await mk('technician2', 'Test technician 2', 'technician', env.TEST_PASSWORD);
  }
  return m;
}

module.exports = { initDb };

if (require.main === module) {
  const arg = process.argv.find((a) => a.startsWith('--profile='));
  initDb({ reset: process.argv.includes('--reset'), ...(arg ? { profile: arg.slice(10) } : {}) })
    .then(async (m) => {
      const [rows] = await m.sequelize.query(
        'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?', { replacements: [env.DB_NAME] });
      console.log(`DB ${env.DB_NAME} ready: ${rows[0].n} tables`);
      await m.sequelize.close();
    })
    .catch((e) => { console.error(e); process.exit(1); });
}
