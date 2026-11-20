const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const env = require('./config/env');
const routes = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware');

const app = express();
app.disable('x-powered-by');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/, ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : [])] }));
app.use(express.json({ limit: '1mb' }));

// health: ตารางที่ระบบต้องใช้ครบไหม (ฐานถูกล้างค้างครึ่งทาง → หน้าจอเจอ "ລະບົບຂັດຂ້ອງ" หาสาเหตุได้จากตรงนี้)
app.get('/api/health', async (req, res) => {
  let missing = null;
  try { missing = await require('./models').missingTables(); } catch { /* ต่อฐานไม่ได้ */ }
  res.status(missing && missing.length ? 503 : 200).json({ ok: !!missing && !missing.length, db: env.DB_NAME, test: env.isTestDb, missing_tables: env.isTestDb ? missing : missing && missing.length });
});
app.use('/uploads', express.static(env.UPLOAD_DIR, { maxAge: '7d', index: false }));
app.use('/api', routes);
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
