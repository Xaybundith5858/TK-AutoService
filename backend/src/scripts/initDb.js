// สร้างฐานข้อมูล + ตาราง + ข้อมูลตั้งต้น
//   npm run db:init        → ฐานจริง: สร้างเฉพาะที่ยังไม่มี ไม่ลบอะไร
//   npm run db:init:test   → ฐานทดสอบ: ล้างแล้วสร้างใหม่ (--reset ใช้ได้กับฐาน *_test เท่านั้น)
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const env = require('../config/env');

async function initDb({ reset = false } = {}) {
  if (reset && !env.isTestDb) throw new Error(`--reset refused: ${env.DB_NAME} is not a *_test database`);
  const conn = await mysql.createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD });
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.end();

  const m = require('../models');
  const seed = require('./seedData');
  // sync สร้างตารางใหม่ได้แต่ไม่เพิ่ม column ในตารางเดิม → migration ทำส่วนนั้น (รันซ้ำได้)
  await require('./migrate').prepareSchema(m, { force: reset });

  for (const [key, value] of Object.entries(seed.settings)) await m.Setting.findOrCreate({ where: { key }, defaults: { value } });
  for (const c of seed.categories) await m.Category.findOrCreate({ where: { name: c.name }, defaults: c });
  for (const s of seed.services) await m.Service.findOrCreate({ where: { code: s.code }, defaults: s });
  for (const c of require('../migrations/003_thb_base').CURRENCIES) await m.Currency.findOrCreate({ where: { code: c.code }, defaults: c });
  for (const f of seed.financeCategories) await m.FinanceCategory.findOrCreate({ where: { name: f.name, kind: f.kind }, defaults: f });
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
  initDb({ reset: process.argv.includes('--reset') })
    .then(async (m) => {
      const [rows] = await m.sequelize.query(
        'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?', { replacements: [env.DB_NAME] });
      console.log(`DB ${env.DB_NAME} ready: ${rows[0].n} tables`);
      await m.sequelize.close();
    })
    .catch((e) => { console.error(e); process.exit(1); });
}
