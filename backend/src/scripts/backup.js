// สำรองฐานข้อมูลเป็นไฟล์ .sql: npm run db:backup (ฐานจริง) / npm run db:backup:test
// ไฟล์อยู่ที่ <project>/backups/<db>-YYYYMMDD-HHmm.sql (ไม่ขึ้น git) รหัสผ่านส่งผ่าน MYSQL_PWD ไม่อยู่ใน command line
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const env = require('../config/env');

function findDump() {
  if (process.env.MYSQLDUMP) return process.env.MYSQLDUMP;
  const win = 'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqldump.exe';
  return fs.existsSync(win) ? win : 'mysqldump';
}

function stamp() {
  const d = new Date(Date.now() + 7 * 3600 * 1000).toISOString(); // เวลาลาว +07:00
  return `${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 16).replace(':', '')}`;
}

function backup() {
  const dir = path.resolve(__dirname, '../../../backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${env.DB_NAME}-${stamp()}.sql`);
  const args = ['-h', env.DB_HOST, '-P', String(env.DB_PORT), '-u', env.DB_USER,
    '--single-transaction', '--routines', '--triggers', '--default-character-set=utf8mb4', '--result-file', file, env.DB_NAME];
  return new Promise((resolve, reject) => {
    const p = spawn(findDump(), args, { env: { ...process.env, MYSQL_PWD: env.DB_PASSWORD }, stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`mysqldump exited with ${code}`));
      const size = fs.statSync(file).size;
      if (size < 1000) return reject(new Error(`backup file too small (${size} bytes): ${file}`));
      return resolve({ file, size });
    });
  });
}

module.exports = { backup };

if (require.main === module) {
  backup()
    .then(({ file, size }) => console.log(`backup ok: ${file} (${Math.round(size / 1024)} KB)`))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
