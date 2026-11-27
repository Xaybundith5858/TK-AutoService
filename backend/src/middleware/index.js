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
const upload = multer({
  storage: multer.diskStorage({
    destination: env.UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${EXT[file.mimetype]}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (EXT[file.mimetype] ? cb(null, true) : cb(bad('INVALID_FILE', 'Only JPG, PNG or WEBP images are allowed'))),
}).single('file');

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
const COST_KEYS = ['cost_price', 'last_purchase_price', 'last_discount_amount', 'last_exchange_rate', 'unit_cost_thb', 'cost_thb', 'value_thb', 'total_value_thb', 'cost', 'gross_profit', 'product_profit', 'profit', 'profit_today', 'profit_month', 'margin_bp'];
const PURCHASE_KEYS = [...COST_KEYS, 'unit_price', 'line_total', 'discount_amount', 'tax_amount', 'total_amount', 'received_amount', 'paid_amount', 'amount', 'amount_thb', 'goods_thb', 'landed_thb', 'shipping_amount', 'shipping_thb', 'supplier_charge_amount', 'supplier_charge_note', 'charge_amount', 'charge_thb', 'goods_amount', 'exchange_rate', 'payments', 'landed_costs'];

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
  'discount_thb', 'approved_thb', 'declined_thb', 'deposit', 'estimate_meta', 'issued_cost_thb', 'unit_cost_thb']; // ใบประเมินงานซ่อม (R-2)
/** ผู้ไม่มีสิทธิ์ sales.view (เช่น ช่าง) จะไม่ได้รับราคาและยอดเงินของบิล */
const hidePrices = (req, data) => (req.can('sales.view') ? data : omitDeep(plain(data), PRICE_KEYS));
/** ผู้ไม่มีสิทธิ์ cost.view จะไม่ได้รับ field ต้นทุน/กำไร */
const hideCost = (req, data, purchase = false) => (req.can('cost.view') ? data : omitDeep(plain(data), purchase ? PURCHASE_KEYS : COST_KEYS));

module.exports = { auth, need, needAll, h, upload, uploadUrl, removeUpload, notFoundHandler, errorHandler, hideCost, hidePrices };
