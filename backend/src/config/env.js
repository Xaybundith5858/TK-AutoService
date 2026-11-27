const path = require('path');

const arg = process.argv.find((a) => a.startsWith('--env='));
const file = process.env.ENV_FILE || (arg ? arg.slice(6) : '.env');
require('dotenv').config({ path: path.resolve(__dirname, '../../', file) });

const required = ['DB_HOST', 'DB_USER', 'DB_NAME', 'JWT_SECRET'];
for (const k of required) {
  if (!process.env[k]) throw new Error(`Missing env ${k} (file: ${file})`);
}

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
  UPLOAD_DIR: process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.resolve(__dirname, '../../uploads', /_test$/.test(process.env.DB_NAME) ? 'test' : 'main'),
};
