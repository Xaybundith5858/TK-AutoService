const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const env = require('./config/env');
const routes = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware');

const app = express();
app.disable('x-powered-by');
// query string แบบแบน (ไม่แปลง a[b]=1 เป็น object) — กัน object/operator เข้า where ของ Sequelize (security SEC-11)
app.set('query parser', 'simple');
// อยู่หลัง reverse proxy (Caddy บน cloud): ใช้ IP จาก X-Forwarded-For ของ proxy ที่ไว้ใจ · ตัวเลข = จำนวนชั้น proxy, อื่น ๆ เช่น loopback ส่งต่อตามนั้น
if (env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY);
// CSP สำหรับหน้าจอที่ backend เสิร์ฟเอง: ในร้าน (LAN http) ไม่บังคับ https · cloud ตั้ง HTTPS_ONLY=1 → HSTS + upgrade-insecure · รูปตัวอย่างก่อนอัปโหลดเป็น blob:
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  hsts: env.HTTPS_ONLY ? { maxAge: 180 * 24 * 3600 } : false,
  contentSecurityPolicy: {
    useDefaults: true,
    directives: { 'img-src': ["'self'", 'data:', 'blob:'], 'upgrade-insecure-requests': env.HTTPS_ONLY ? [] : null },
  },
}));
app.use(cors({ origin: [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/, ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : [])] }));
app.use(express.json({ limit: '1mb' }));

// health: ตารางที่ระบบต้องใช้ครบไหม (ฐานถูกล้างค้างครึ่งทาง → หน้าจอเจอ "ລະບົບຂັດຂ້ອງ" หาสาเหตุได้จากตรงนี้)
app.get('/api/health', async (req, res) => {
  let missing = null;
  try { missing = await require('./models').missingTables(); } catch { /* ต่อฐานไม่ได้ */ }
  // ไม่ต้องล็อกอิน: ไม่บอกชื่อฐาน/ชื่อตาราง (SEC-13) · ฐานทดสอบบอกรายชื่อตารางที่ขาดไว้หาสาเหตุ
  res.status(missing && missing.length ? 503 : 200).json({ ok: !!missing && !missing.length, test: env.isTestDb, missing_tables: env.isTestDb ? missing : missing && missing.length });
});
app.use('/uploads', express.static(env.UPLOAD_DIR, { maxAge: '7d', index: false }));
app.use('/api', routes);

// หน้าจอ (frontend/dist หลัง npm run build) เสิร์ฟจาก backend พอร์ตเดียว — เครื่องในร้านเปิด http://<IP เครื่องหลัก>:4100
// ไม่มี dist (ตอนพัฒนาใช้ vite) หรือ SERVE_FRONTEND=0 = ไม่เสิร์ฟ
const DIST = path.resolve(__dirname, '../../frontend/dist');
if (process.env.SERVE_FRONTEND !== '0' && fs.existsSync(path.join(DIST, 'index.html'))) {
  app.use(express.static(DIST, { index: false, maxAge: '30d', setHeaders: (res, file) => { if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
  app.get(/^\/(?!api\/|uploads\/).*/, (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(DIST, 'index.html')); });
}
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
