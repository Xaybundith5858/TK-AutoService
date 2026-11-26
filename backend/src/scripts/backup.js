// สำรองฐานข้อมูลเป็นไฟล์ .sql: npm run db:backup (ฐานจริง) / npm run db:backup:test
// ไฟล์อยู่ที่ <project>/backups/<db>-YYYYMMDD-HHmm.sql (ไม่ขึ้น git) รหัสผ่านส่งผ่าน MYSQL_PWD ไม่อยู่ใน command line
// สำรองประจำวัน: npm run backup:daily → ฐาน + รูป (uploads) + ลบไฟล์เก่าเกิน BACKUP_KEEP ชุด (ค่าตั้งต้น 30)
//   BACKUP_DIR = โฟลเดอร์ปลายทาง ไม่ตั้ง = <project>/backups
//   BACKUP_COPY_DIR = สำเนาชุดเดียวกันไปอีกที่ (USB เช่น E:\TK-Backup) ไม่ได้เสียบ = ข้าม (WARN) ไม่ถือว่าสำรองพัง
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const env = require('../config/env');

const BIN = 'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin';
function findTool(name, override) {
  if (override) return override;
  const win = path.join(BIN, `${name}.exe`);
  return fs.existsSync(win) ? win : name;
}
const findDump = () => findTool('mysqldump', process.env.MYSQLDUMP);

function stamp() {
  const d = new Date(Date.now() + 7 * 3600 * 1000).toISOString(); // เวลาลาว +07:00
  return `${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 16).replace(':', '')}`;
}

const backupDir = () => path.resolve(process.env.BACKUP_DIR || path.resolve(__dirname, '../../../backups'));

function backup() {
  const dir = backupDir();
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
      // ไฟล์ต้องจบครบ (mysqldump เขียน "Dump completed" บรรทัดท้าย) — ไฟล์ขาดกลางทางใช้คืนไม่ได้
      const tail = fs.readFileSync(file, 'utf8').slice(-300);
      if (!tail.includes('Dump completed')) return reject(new Error(`backup file is incomplete: ${file}`));
      return resolve({ file, size });
    });
  });
}

/** คัดลอกรูป (uploads) ของฐานนี้ไปเป็นโฟลเดอร์ uploads-<db>-<stamp> */
function backupUploads() {
  const dir = backupDir();
  const target = path.join(dir, `uploads-${env.DB_NAME}-${stamp()}`);
  if (!fs.existsSync(env.UPLOAD_DIR)) return { target: null, files: 0 };
  fs.cpSync(env.UPLOAD_DIR, target, { recursive: true });
  let files = 0;
  const count = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) count(path.join(d, e.name)); else files += 1; } };
  count(target);
  return { target, files };
}

/** เก็บไว้ล่าสุด keep ชุดต่อฐาน (ไฟล์ .sql และโฟลเดอร์ uploads) ที่เหลือลบ · ไม่แตะไฟล์ของฐานอื่น */
function prune(keep, dir = backupDir()) {
  const removed = [];
  const groups = [
    { re: new RegExp(`^${env.DB_NAME}-\\d{8}-\\d{4}\\.sql$`), dir: false },
    { re: new RegExp(`^uploads-${env.DB_NAME}-\\d{8}-\\d{4}$`), dir: true },
  ];
  for (const g of groups) {
    const list = fs.readdirSync(dir).filter((n) => g.re.test(n)).sort(); // ชื่อมีวันเวลา เรียงตามชื่อ = เรียงตามเวลา
    for (const n of list.slice(0, Math.max(0, list.length - keep))) {
      fs.rmSync(path.join(dir, n), { recursive: g.dir, force: true });
      removed.push(n);
    }
  }
  return removed;
}

/** คัดลอกชุดที่เพิ่งสำรองไป BACKUP_COPY_DIR (USB) · ไดรฟ์ไม่อยู่ = ข้าม คืน null */
function copyOut(items, keep, copyDir = process.env.BACKUP_COPY_DIR) {
  if (!copyDir) return null;
  const dir = path.resolve(copyDir);
  if (!fs.existsSync(path.parse(dir).root)) return { dir, skipped: true };
  fs.mkdirSync(dir, { recursive: true });
  for (const src of items.filter(Boolean)) fs.cpSync(src, path.join(dir, path.basename(src)), { recursive: true });
  return { dir, skipped: false, removed: prune(keep, dir) };
}

module.exports = { backup, backupUploads, prune, copyOut, findTool, backupDir, stamp };

if (require.main === module) {
  const daily = process.argv.includes('--daily');
  (async () => {
    const { file, size } = await backup();
    console.log(`backup ok: ${file} (${Math.round(size / 1024)} KB)`);
    if (daily) {
      const up = backupUploads();
      console.log(up.target ? `uploads ok: ${up.target} (${up.files} files)` : 'uploads: none');
      const keep = Math.max(1, Number(process.env.BACKUP_KEEP || 30));
      const removed = prune(keep);
      console.log(`kept last ${keep} - removed ${removed.length}${removed.length ? `: ${removed.join(', ')}` : ''}`);
      const c = copyOut([file, up.target], keep);
      if (c && c.skipped) console.warn(`WARN copy skipped: drive for ${c.dir} not found (USB not plugged in?) — local backup is OK`);
      else if (c) console.log(`copy ok: ${c.dir} - removed ${c.removed.length} old`);
    }
  })().catch((e) => { console.error(`BACKUP FAILED: ${e.message}`); process.exit(1); });
}
