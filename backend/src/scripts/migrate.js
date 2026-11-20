// รัน migration ที่ยังไม่เคยรัน: npm run db:migrate (ฐานจริง) / npm run db:migrate:test
// ก่อนรันกับฐานจริงให้สำรองก่อนเสมอ: npm run db:backup
const env = require('../config/env');

async function runMigrations(m, log = console.log) {
  const { sequelize } = m;
  await sequelize.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(100) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  const [done] = await sequelize.query('SELECT name FROM schema_migrations');
  const applied = new Set(done.map((r) => r.name));
  const ran = [];
  for (const mig of require('../migrations')) {
    if (applied.has(mig.name)) continue;
    // DDL ของ MySQL commit ทันที transaction คุมเฉพาะส่วนข้อมูล ทุก migration จึงต้องรันซ้ำได้
    await sequelize.transaction(async (t) => {
      await mig.up(sequelize, t);
      await sequelize.query('INSERT INTO schema_migrations (name) VALUES (?)', { replacements: [mig.name], transaction: t });
    });
    ran.push(mig.name);
    log(`migrated: ${mig.name}`);
  }
  return ran;
}

/**
 * เตรียม schema: ฐานใหม่ → sync สร้างตารางตาม model แล้ว migration (ซึ่งตรวจก่อนทำทุกขั้น)
 * ฐานที่มีอยู่แล้ว → migration ก่อน (แปลงตารางเดิมให้ตรง model) แล้ว sync สร้างเฉพาะตารางใหม่
 * (sync ก่อนบนตารางเดิมจะพยายามสร้าง index ของ model ใหม่บน column ที่ยังไม่มี แล้วล้ม)
 */
async function prepareSchema(m, { force = false, log } = {}) {
  const tables = (await m.sequelize.getQueryInterface().showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName));
  if (force || !tables.includes('users')) {
    // ฐานเปล่า/ล้างใหม่: sync สร้างตารางจาก model ปัจจุบัน = โครงสร้างล่าสุดแล้ว → บันทึกว่า migration ทุกตัวทำแล้ว ไม่รันซ้ำ
    // (รัน migration เก่าบนโครงสร้างใหม่ทำให้เพี้ยน เช่น 003 เปลี่ยนชื่อ rate_lak → rate_thb) · ข้อมูลตั้งต้นสร้างใน initDb
    await m.sequelize.sync({ force });
    await m.sequelize.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(100) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    for (const mig of require('../migrations')) await m.sequelize.query('INSERT IGNORE INTO schema_migrations (name) VALUES (?)', { replacements: [mig.name] });
    return [];
  }
  const ran = await runMigrations(m, log);
  await m.sequelize.sync();
  return ran;
}

module.exports = { runMigrations, prepareSchema };

if (require.main === module) {
  const m = require('../models');
  prepareSchema(m)
    .then(async (ran) => { console.log(`DB ${env.DB_NAME}: ${ran.length ? ran.join(', ') : 'up to date'}`); await m.sequelize.close(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
