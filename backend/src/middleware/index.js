const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { Sequelize } = require('sequelize');
const env = require('../config/env');
const { can } = require('../config/permissions');
const { User } = require('../models');
const { passwordVersion } = require('../utils/passwordVersion');
const { AppError, forbidden, bad } = require('../utils/errors');

/** ตรวจ JWT และโหลดผู้ใช้จากฐานทุกครั้ง (ปิดบัญชีแล้วใช้ต่อไม่ได้ทันที) */
async function auth(req, res, next) {
  try {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!m) throw new AppError(401, 'UNAUTHENTICATED', 'Login required');
    let payload;
    try { payload = jwt.verify(m[1], env.JWT_SECRET); } catch { throw new AppError(401, 'UNAUTHENTICATED', 'Session expired'); }
    const user = await User.scope('withPassword').findByPk(payload.sub);
    if (!user || !user.is_active) throw new AppError(401, 'UNAUTHENTICATED', 'Account disabled');
    // เปลี่ยนรหัสผ่านแล้ว token เก่าใช้ไม่ได้ (audit LOW-5)
    if (payload.pv !== passwordVersion(user.password_hash)) throw new AppError(401, 'UNAUTHENTICATED', 'Session expired');
    delete user.dataValues.password_hash;
    req.user = user;
    req.can = (perm) => can(user.role, perm);
    next();
  } catch (e) { next(e); }
}

/** ต้องมีสิทธิ์อย่างน้อยหนึ่งข้อ */
const need = (...perms) => (req, res, next) => (perms.some((p) => req.can(p)) ? next() : next(forbidden('FORBIDDEN', `Requires ${perms.join(' or ')}`)));
/** ต้องมีสิทธิ์ครบทุกข้อ */
const needAll = (...perms) => (req, res, next) => (perms.every((p) => req.can(p)) ? next() : next(forbidden('FORBIDDEN', `Requires ${perms.join(' and ')}`)));

/** handler ที่ return ค่า = ส่ง JSON, throw = เข้า error handler */
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res))
  .then((data) => { if (!res.headersSent) res.json(data === undefined ? { ok: true } : data); })
  .catch(next);

// ---------- upload รูป ----------
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
fs.mkdirSync(env.UPLOAD_DIR, { recursive: true });
const imageUpload = (files) => multer({
  storage: multer.diskStorage({
    destination: env.UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${EXT[file.mimetype]}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files },
  fileFilter: (req, file, cb) => (EXT[file.mimetype] ? cb(null, true) : cb(bad('INVALID_FILE', 'Only JPG, PNG or WEBP images are allowed'))),
});
const multerUpload = imageUpload(1).single('file');
const MAX_PHOTOS = 6; // รูปต่อหนึ่งปัญหา (C88)
const multerMany = imageUpload(MAX_PHOTOS).array('file', MAX_PHOTOS);

// ตรวจเนื้อไฟล์จริง (magic bytes) ไม่เชื่อ mimetype ที่ client บอก (security SEC-12) — ไม่ตรง = ลบไฟล์ + 400
const MAGIC = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP',
};
function upload(req, res, next) {
  multerUpload(req, res, async (err) => {
    if (err || !req.file) return next(err);
    try {
      const fh = await fs.promises.open(req.file.path, 'r');
      const buf = Buffer.alloc(12);
      try { await fh.read(buf, 0, 12, 0); } finally { await fh.close(); }
      if (!MAGIC[req.file.mimetype]?.(buf)) {
        await fs.promises.unlink(req.file.path).catch(() => {});
        return next(bad('INVALID_FILE', 'File content is not a JPG, PNG or WEBP image'));
      }
      return next();
    } catch (e) { return next(e); }
  });
}

/** หลายรูปในช่อง file · ตรวจทุกไฟล์ ผิดไฟล์เดียว = ลบทั้งชุด */
function uploadMany(req, res, next) {
  multerMany(req, res, async (err) => {
    if (err || !req.files?.length) return next(err);
    try {
      for (const f of req.files) {
        const fh = await fs.promises.open(f.path, 'r');
        const buf = Buffer.alloc(12);
        try { await fh.read(buf, 0, 12, 0); } finally { await fh.close(); }
        if (!MAGIC[f.mimetype]?.(buf)) throw bad('INVALID_FILE', 'File content is not a JPG, PNG or WEBP image');
      }
      return next();
    } catch (e) { req.files.forEach((f) => removeUpload(f.path)); return next(e); }
  });
}

// ไฟล์แนบเอกสาร (ใบเสนอราคา supplier): รูป หรือ PDF ไม่เกิน 10MB · ตรวจ magic bytes เหมือนรูป
const DOC_EXT = { ...EXT, 'application/pdf': '.pdf' };
const DOC_MAGIC = { ...MAGIC, 'application/pdf': (b) => b.slice(0, 5).toString('latin1') === '%PDF-' };
const multerDoc = multer({
  storage: multer.diskStorage({
    destination: env.UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${DOC_EXT[file.mimetype]}`),
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (DOC_EXT[file.mimetype] ? cb(null, true) : cb(bad('INVALID_DOC', 'Only PDF, JPG, PNG or WEBP files are allowed'))),
}).single('file');
function uploadDoc(req, res, next) {
  multerDoc(req, res, async (err) => {
    // ไฟล์เกิน 10MB ฯลฯ → INVALID_DOC (ข้อความบอก PDF/รูป 10MB ไม่ใช่ข้อความของรูปสินค้า 5MB)
    if (err instanceof multer.MulterError) return next(bad('INVALID_DOC', err.message));
    if (err || !req.file) return next(err);
    try {
      const fh = await fs.promises.open(req.file.path, 'r');
      const buf = Buffer.alloc(12);
      try { await fh.read(buf, 0, 12, 0); } finally { await fh.close(); }
      if (!DOC_MAGIC[req.file.mimetype]?.(buf)) {
        await fs.promises.unlink(req.file.path).catch(() => {});
        return next(bad('INVALID_DOC', 'File content does not match its type'));
      }
      // ชื่อไฟล์จาก browser มาเป็น latin1 → แปลงกลับเป็น UTF-8 (ชื่อลาว/ไทย)
      req.file.displayName = Buffer.from(req.file.originalname || '', 'latin1').toString('utf8').slice(0, 191);
      return next();
    } catch (e) { return next(e); }
  });
}

const uploadUrl = (file) => `/uploads/${path.basename(file.path)}`;
function removeUpload(url) {
  const p = path.join(env.UPLOAD_DIR, path.basename(String(url)));
  fs.promises.unlink(p).catch((e) => { if (e.code !== 'ENOENT') console.error('remove upload failed:', e.message); });
}

// ---------- errors ----------
function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err instanceof Sequelize.UniqueConstraintError) {
    const fields = Object.keys(err.fields || {});
    return res.status(409).json({ error: { code: 'DUPLICATE', message: `Duplicate value: ${fields.join(', ')}`, details: { fields } } });
  }
  if (err instanceof Sequelize.ValidationError) {
    return res.status(400).json({ error: { code: 'VALIDATION', message: err.errors.map((e) => e.message).join('; ') } });
  }
  if (err instanceof Sequelize.ForeignKeyConstraintError) {
    return res.status(409).json({ error: { code: 'IN_USE', message: 'Record is referenced by other data' } });
  }
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: { code: 'INVALID_FILE', message: err.message } });
  }
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: err.message } });
  }
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, err);
  return res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unexpected server error' } });
}

// ---------- ซ่อนต้นทุน/ราคาซื้อ ----------
const COST_KEYS = ['issued_cost_thb', 'cost_price', 'last_purchase_price', 'last_discount_amount', 'last_exchange_rate', 'unit_cost_thb', 'cost_thb', 'value_thb', 'total_value_thb', 'cost', 'gross_profit', 'product_profit', 'profit', 'profit_today', 'profit_month', 'margin_bp'];
const PURCHASE_KEYS = [...COST_KEYS, 'unit_price', 'line_total', 'discount_amount', 'tax_amount', 'total_amount', 'received_amount', 'paid_amount', 'amount', 'amount_thb', 'goods_thb', 'landed_thb', 'shipping_amount', 'shipping_thb', 'supplier_charge_amount', 'supplier_charge_note', 'charge_amount', 'charge_thb', 'goods_amount', 'exchange_rate', 'payments', 'landed_costs',
  // ใบเสนอราคา supplier (P2)
  'unit_net', 'unit_net_thb', 'items_total', 'quote_total', 'last_price', 'last_currency', 'last_date', 'lowest', 'compare_rates'];

function omitDeep(value, keys) {
  if (Array.isArray(value)) return value.map((v) => omitDeep(v, keys));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (!keys.includes(k)) out[k] = omitDeep(v, keys);
    return out;
  }
  return value;
}
const plain = (data) => JSON.parse(JSON.stringify(data));
const PRICE_KEYS = ['unit_price_thb', 'line_total_thb', 'total_thb', 'paid_thb', 'returned_thb', 'payment_term', 'rounding_thb',
  'discount_thb', 'approved_thb', 'declined_thb', 'deposit', 'estimate_meta', 'issued_cost_thb', 'unit_cost_thb', // ใบประเมินงานซ่อม (R-2)
  'spent_thb', 'outstanding_thb']; // ประวัติ/ยอดค้างลูกค้า (SEC-03)
/** ผู้ไม่มีสิทธิ์ sales.view (เช่น ช่าง) จะไม่ได้รับราคาและยอดเงินของบิล */
const hidePrices = (req, data) => (req.can('sales.view') ? data : omitDeep(plain(data), PRICE_KEYS));
/** ผู้ไม่มีสิทธิ์ cost.view จะไม่ได้รับ field ต้นทุน/กำไร */
const hideCost = (req, data, purchase = false) => (req.can('cost.view') ? data : omitDeep(plain(data), purchase ? PURCHASE_KEYS : COST_KEYS));
// ข้อมูลติดต่อลูกค้า: บทบาทที่ไม่มีสิทธิ์ดูลูกค้า (ช่าง) ไม่ได้รับเบอร์/ที่อยู่/เลขภาษี (SEC-17)
const CUSTOMER_READ = ['customers.manage', 'sales.view', 'jobs.view', 'finance.view'];
const CONTACT_KEYS = ['phone', 'address', 'tax_id', 'email'];
const hideContacts = (req, data) => (CUSTOMER_READ.some((p) => req.can(p)) ? data : omitDeep(plain(data), CONTACT_KEYS));
/**
 * ใบงาน: ซ่อนราคา (ไม่มี sales.view), ต้นทุน (ไม่มี cost.view) และข้อมูลติดต่อลูกค้า (ช่าง)
 * ฝ่ายขายเห็นราคาแต่ไม่เห็นต้นทุนอะไหล่ที่เบิก (SEC-02) · ช่างเห็นทะเบียน/รุ่นรถ ไม่เห็นเบอร์ลูกค้า (SEC-17, re-audit RA-EXPO-technician)
 */
const hideJob = (req, data) => hideContacts(req, hideCost(req, hidePrices(req, data)));

module.exports = { auth, need, needAll, h, upload, uploadMany, uploadDoc, uploadUrl, removeUpload, notFoundHandler, errorHandler, hideCost, hidePrices, hideJob, hideContacts, CUSTOMER_READ };
