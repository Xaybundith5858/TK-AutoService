// คืนข้อมูลจากไฟล์สำรอง (.sql) — ใช้เมื่อเครื่องเสีย/ข้อมูลผิดพลาดเท่านั้น
//   ฐานทดสอบ: npm run db:restore:test -- --file=backups/tk_autoservice-20261126-1107.sql
//   ฐานจริง:  npm run db:restore -- --file=... --yes-real   (ต้องปิดโปรแกรมร้านก่อน)
// ความปลอดภัย:
//   - ฐานจริงต้องใส่ --yes-real · ก่อนคืนจะสำรองฐานปัจจุบันไว้ก่อนเสมอ (ย้อนกลับได้)
//   - มีโปรแกรมอื่นต่อฐานอยู่ (เช่น backend เปิดอยู่) = ไม่ทำ
//   - ไฟล์ต้องเป็นไฟล์สำรองที่จบครบ ("Dump completed")
//   - --uploads=<โฟลเดอร์ uploads-...> คืนรูปด้วย (รูปเดิมย้ายไปเก็บไว้ ไม่ลบ)
//   - --only-if-new ใช้ตอนติดตั้งครั้งแรก (first-install.cmd): มีฐานอยู่แล้ว = ไม่ทำ กันข้อมูลร้านถูกทับด้วยไฟล์เก่า
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../config/env');
const { backup, findTool, stamp } = require('./backup');

const argOf = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null; };
const root = path.resolve(__dirname, '../../..');
const resolveIn = (p) => (path.isAbsolute(p) ? p : path.resolve(root, p));

async function main() {
  const fileArg = argOf('file');
  if (!fileArg) throw new Error('usage: --file=<backup.sql> [--uploads=<folder>] [--yes-real]');
  const file = resolveIn(fileArg);
  if (!fs.existsSync(file)) throw new Error(`file not found: ${file}`);
  const tail = fs.readFileSync(file, 'utf8').slice(-300);
  if (!tail.includes('Dump completed')) throw new Error('backup file is incomplete (no "Dump completed") — not restoring');
  const real = !env.isTestDb;
  if (real && !process.argv.includes('--yes-real')) throw new Error(`${env.DB_NAME} is the REAL database. Add --yes-real to confirm.`);
  const uploads = argOf('uploads') ? resolveIn(argOf('uploads')) : null;
  if (uploads && !fs.existsSync(uploads)) throw new Error(`uploads folder not found: ${uploads}`);

  const conn = await mysql.createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD });
  try {
    const [others] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = ? AND ID <> CONNECTION_ID()', [env.DB_NAME]);
    if (others[0].n > 0) throw new Error(`${others[0].n} other connection(s) to ${env.DB_NAME} — close the shop program (backend) first`);
    const [exists] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [env.DB_NAME]);
    if (exists[0].n > 0 && process.argv.includes('--only-if-new')) {
      throw new Error(`${env.DB_NAME} already exists — first install was done already. To replace the data on purpose use: npm run db:restore -- --file=... --yes-real`);
    }
    if (exists[0].n > 0) {
      const safety = await backup();
      console.log(`safety backup of current data: ${safety.file}`);
    }
    await conn.query(`DROP DATABASE IF EXISTS \`${env.DB_NAME}\``);
    await conn.query(`CREATE DATABASE \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally { await conn.end(); }

  await new Promise((resolve, reject) => {
    const p = spawn(findTool('mysql', process.env.MYSQL), ['-h', env.DB_HOST, '-P', String(env.DB_PORT), '-u', env.DB_USER, '--default-character-set=utf8mb4', env.DB_NAME],
      { env: { ...process.env, MYSQL_PWD: env.DB_PASSWORD }, stdio: ['pipe', 'inherit', 'inherit'] });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`mysql exited with ${code}`))));
    fs.createReadStream(file).pipe(p.stdin);
  });
  console.log(`restored ${env.DB_NAME} from ${file}`);

  if (uploads) {
    if (fs.existsSync(env.UPLOAD_DIR)) {
      const keep = `${env.UPLOAD_DIR}-before-restore-${stamp()}`;
      fs.renameSync(env.UPLOAD_DIR, keep);
      console.log(`previous uploads moved to: ${keep}`);
    }
    fs.cpSync(uploads, env.UPLOAD_DIR, { recursive: true });
    console.log(`uploads restored from ${uploads}`);
  }
  console.log('next: npm run db:migrate (brings an older backup up to the current version), then start the program');
}

main().catch((e) => { console.error(`RESTORE FAILED: ${e.message}`); process.exit(1); });
