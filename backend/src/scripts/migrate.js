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

module.exports = { runMigrations };

if (require.main === module) {
  const m = require('../models');
  m.sequelize.sync() // สร้างตารางใหม่ที่ยังไม่มี (ไม่แก้ตารางเดิม)
    .then(() => runMigrations(m))
    .then(async (ran) => { console.log(`DB ${env.DB_NAME}: ${ran.length ? ran.join(', ') : 'up to date'}`); await m.sequelize.close(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
