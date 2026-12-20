const path = require('path');

const arg = process.argv.find((a) => a.startsWith('--env='));
const file = process.env.ENV_FILE || (arg ? arg.slice(6) : '.env');
require('dotenv').config({ path: path.resolve(__dirname, '../../', file) });

const required = ['DB_HOST', 'DB_USER', 'DB_NAME', 'JWT_SECRET'];
for (const k of required) {
  if (!process.env[k]) throw new Error(`Missing env ${k} (file: ${file})`);
}

// production ที่เปิดออกอินเทอร์เน็ต: JWT_SECRET สั้น = เดา token ได้ → ไม่ยอมเปิด
if (process.env.NODE_ENV === 'production' && String(process.env.JWT_SECRET).length < 32) throw new Error('JWT_SECRET must be at least 32 characters in production');

module.exports = {
  envFile: file,
  PORT: Number(process.env.PORT || 4100),
  DB_HOST: process.env.DB_HOST,
  DB_PORT: Number(process.env.DB_PORT || 3306),
  DB_USER: process.env.DB_USER,
  DB_PASSWORD: process.env.DB_PASSWORD || '',
  DB_NAME: process.env.DB_NAME,
  JWT_SECRET: process.env.JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '12h',
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'owner',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
  TEST_PASSWORD: process.env.TEST_PASSWORD || '',
  isTestDb: /_test$/.test(process.env.DB_NAME),
  // UPLOAD_DIR ตั้งเองได้ (ชุด probe บนฐานทิ้งใช้โฟลเดอร์ชั่วคราว ไม่ปนรูปของฐานทดสอบเจ้าของ)
  // cloud (หลัง Caddy/HTTPS): HOST=127.0.0.1 ให้ต่อได้จากในเครื่องเท่านั้น · TRUST_PROXY=1 ให้เห็น IP จริงของผู้ใช้ (ตัวจำกัดล็อกอิน)
  // HTTPS_ONLY=1 เปิด HSTS + upgrade-insecure-requests · ไม่ตั้ง = แบบเดิมในร้าน (LAN http, ทุก interface)
  HOST: process.env.HOST || undefined,
  TRUST_PROXY: process.env.TRUST_PROXY || '',
  HTTPS_ONLY: process.env.HTTPS_ONLY === '1',
  UPLOAD_DIR: process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.resolve(__dirname, '../../uploads', /_test$/.test(process.env.DB_NAME) ? 'test' : 'main'),
};
