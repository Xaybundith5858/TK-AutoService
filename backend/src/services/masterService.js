// ข้อมูลหลัก: ผู้ใช้, ตั้งค่า, เรต, หมวด, ยี่ห้อ, สินค้า, บริการ, supplier, ลูกค้า, รถ, คลัง
const { normalizeLaoPhone } = require('../utils/laoPhone');
const { formatPlate } = require('../utils/plate');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { passwordVersion } = require('../utils/passwordVersion');
const { ROLES, ROLE_NAMES } = require('../config/permissions');
const m = require('../models');
const { Op, tx } = m;
const { bad, conflict, notFound, forbidden, AppError } = require('../utils/errors');
const { can } = require('../config/permissions');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');
const pms = () => require('./productMasterService'); // โหลดตอนใช้ (กันวน require)

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
const text = (v, name, max = 191) => {
  if (typeof v !== 'string' || v.trim() === '') throw bad('REQUIRED', `${name} is required`, { field: name });
  if (v.length > max) throw bad('TOO_LONG', `${name} is too long`, { field: name });
  return v.trim();
};

// ---------- auth & users ----------
const DUMMY_HASH = bcrypt.hashSync('tk-dummy-password-not-used', 10);
async function login(username, password) {
  const fail = new AppError(401, 'INVALID_LOGIN', 'Wrong username or password');
  if (typeof username !== 'string' || typeof password !== 'string') throw fail;
  const user = await m.User.scope('withPassword').findOne({ where: { username } });
  // ไม่มีผู้ใช้ก็ยังเทียบ bcrypt กับ hash หลอก — เวลาตอบเท่ากัน เดาชื่อผู้ใช้จากเวลาไม่ได้ (security SEC-14)
  const match = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !user.is_active || !match) throw fail;
  return { token: signToken(user), user: publicUser(user) };
}
/** token ผูกกับรหัสผ่านปัจจุบัน (pv) — เปลี่ยนรหัสแล้ว token เก่าใช้ไม่ได้ทันที (audit LOW-5) */
const signToken = (user) => jwt.sign({ sub: user.id, pv: passwordVersion(user.password_hash) }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN });
const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, phone: u.phone, is_active: u.is_active, permissions: ROLES[u.role] || [] });

/** ค่าตอบแทนช่าง (R6): % คอมจากค่าแรง เป็น basis point 0–10,000 · เงินเดือนเป็นสตางค์ (ข้อมูลอ้างอิง) ว่างได้ */
function payFields(data) {
  const out = {};
  if (data.commission_bp !== undefined) out.commission_bp = data.commission_bp === '' || data.commission_bp == null ? 0 : money.int(data.commission_bp, 'commission_bp', 0, 10000);
  if (data.salary_thb !== undefined) out.salary_thb = data.salary_thb === '' || data.salary_thb == null ? null : money.int(data.salary_thb, 'salary_thb', 0);
  return out;
}
const adminUser = (u) => ({ ...publicUser(u), commission_bp: u.commission_bp || 0, salary_thb: u.salary_thb ?? null });

/** รหัสผ่านใหม่ (security SEC-15, เจ้าของอนุมัติ 2026-11-27): ≥ 8 ตัว มีตัวอักษรและตัวเลข ไม่ใช่ตัวเดียวซ้ำ · รหัสเดิมยังเข้าได้ */
function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 128 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw) || /^(.)+$/.test(pw)) {
    throw bad('WEAK_PASSWORD', 'Password must be at least 8 characters with letters and numbers');
  }
  return pw;
}

async function createUser(data, actor) {
  const username = text(data.username, 'username', 50).toLowerCase();
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) throw bad('INVALID_USERNAME', 'Username: 3-50 chars a-z 0-9 . _ -');
  const role = common.oneOf(data.role, ROLE_NAMES, 'role');
  const password_hash = await bcrypt.hash(checkPassword(data.password), 10);
  const u = await m.User.create({ username, full_name: text(data.full_name, 'full_name', 100), role, phone: data.phone || null, password_hash, ...payFields(data) });
  await common.audit(actor, 'create', 'user', u.id, { username, role });
  return adminUser(u);
}

async function updateUser(id, data, actor) {
  const u = await m.User.findByPk(id);
  if (!u) throw notFound('User');
  const patch = { ...pick(data, ['full_name', 'phone']), ...payFields(data) };
  if (data.role !== undefined) patch.role = common.oneOf(data.role, ROLE_NAMES, 'role');
  if (data.is_active !== undefined) patch.is_active = !!data.is_active;
  if (u.id === actor.id && (patch.is_active === false || (patch.role && patch.role !== u.role))) {
    throw conflict('CANNOT_CHANGE_SELF', 'You cannot deactivate yourself or change your own role');
  }
  if (data.password) patch.password_hash = await bcrypt.hash(checkPassword(data.password), 10);
  await u.update(patch);
  await common.audit(actor, 'update', 'user', u.id, { fields: Object.keys(patch).filter((k) => k !== 'password_hash'), password_changed: !!data.password });
  return adminUser(u);
}

async function changeOwnPassword(actor, current, next) {
  const u = await m.User.scope('withPassword').findByPk(actor.id);
  if (!(await bcrypt.compare(String(current || ''), u.password_hash))) throw bad('WRONG_PASSWORD', 'Current password is wrong');
  await u.update({ password_hash: await bcrypt.hash(checkPassword(next), 10) });
  return signToken(u); // token ใหม่ให้เครื่องที่เปลี่ยนรหัส · เครื่องอื่นต้องเข้าระบบใหม่
}

const listUsers = async (query) => (await m.User.findAll({
  where: query.role ? { role: query.role } : {}, order: [['id', 'ASC']],
})).map(adminUser);

/** รายชื่อพนักงานแบบย่อ สำหรับเลือกช่าง/พนักงานขาย */
const staffOptions = (query) => m.User.findAll({
  where: { is_active: true, ...(query.role ? { role: query.role } : {}) }, attributes: ['id', 'full_name', 'role'], order: [['full_name', 'ASC']],
});

// ---------- settings & rates ----------
const { HW_SETTINGS, HW_KEYS } = require('../config/hardware');
const { REPAIR_MONEY_KEYS, FOOTER_KEYS } = require('./commonService');
const SETTING_KEYS = ['shop_name', 'shop_address', 'shop_phone', 'shop_email', 'shop_tax_id', 'vat_enabled', 'vat_rate', 'credit_enabled', 'qc_mode', 'qc_self_check', 'parts_flow', 'tech_test_required', 'reserve_blocks_sale', 'extra_work_manager_approval', ...REPAIR_MONEY_KEYS, ...FOOTER_KEYS, ...common.PRICE_TIER_KEYS];
async function updateSettings(data, actor) {
  for (const k of SETTING_KEYS) {
    if (data[k] === undefined) continue;
    let value = String(data[k]);
    // งานซ่อม (RQ-5, RQ-6): ยอดเงินเป็นสตางค์จำนวนเต็ม ว่าง = 0
    if (REPAIR_MONEY_KEYS.includes(k)) value = String(data[k] === '' || data[k] === null ? 0 : money.int(data[k], k, 0, 1e10));
    if (FOOTER_KEYS.includes(k)) {
      value = (data[k] === null ? '' : String(data[k])).replace(/\r\n/g, '\n').trim();
      if (value.length > 300) throw bad('TOO_LONG', `${k} must be at most 300 characters`, { field: k });
    }
    if (common.PRICE_TIER_KEYS.includes(k)) { // % ต่ำกว่าราคาปลีก 0–90 ทศนิยม 1 ตำแหน่ง · ว่าง = 0
      const sv = data[k] === null || data[k] === '' ? '0' : String(data[k]).trim();
      if (!/^\d{1,2}(\.\d)?$/.test(sv) || Number(sv) > 90) throw bad('INVALID_NUMBER', `${k} must be 0-90`, { field: k });
      value = String(Number(sv));
    }
    if (k === 'parts_flow') value = common.oneOf(data[k], ['direct', 'request'], k);
    if (k === 'qc_mode') value = common.oneOf(data[k], ['all', 'systems', 'off'], k);
    if (k === 'vat_enabled' || k === 'credit_enabled' || k === 'qc_self_check' || k === 'tech_test_required' || k === 'reserve_blocks_sale' || k === 'extra_work_manager_approval') value = data[k] === true || data[k] === 'true' ? 'true' : 'false';
    if (k === 'vat_rate') {
      const n = Number(data[k]);
      if (!(n >= 0 && n <= 100)) throw bad('INVALID_NUMBER', 'vat_rate must be 0-100');
      value = String(n);
    }
    await m.Setting.upsert({ key: k, value });
  }
  // สวิตช์ฟังก์ชัน (C64): { features: { rfq: true, ... } } รับเฉพาะชื่อที่รู้จัก ค่า true/false
  if (data.features !== undefined) {
    if (!data.features || typeof data.features !== 'object' || Array.isArray(data.features)) throw bad('INVALID_VALUE', 'features must be an object', { field: 'features' });
    for (const [k, v] of Object.entries(data.features)) {
      if (!common.FEATURES.includes(k)) throw bad('INVALID_OPTION', `unknown feature ${k}`, { field: 'features' });
      if (typeof v !== 'boolean') throw bad('INVALID_VALUE', `features.${k} must be true/false`, { field: 'features' });
    }
    for (const [k, v] of Object.entries(data.features)) await m.Setting.upsert({ key: `feature_${k}`, value: v ? 'true' : 'false' });
  }
  // ค่าตั้งอุปกรณ์หน้าร้าน: รับเฉพาะตัวเลือกที่กำหนดใน config/hardware.js
  for (const k of HW_KEYS) {
    if (data[k] === undefined) continue;
    const value = String(data[k]);
    if (!HW_SETTINGS[k].options.includes(value)) throw bad('INVALID_OPTION', `${k} must be one of ${HW_SETTINGS[k].options.join(', ')}`, { field: k });
    await m.Setting.upsert({ key: k, value });
  }
  await common.audit(actor, 'update', 'settings', null, pick(data, [...SETTING_KEYS, ...HW_KEYS, 'features']));
  return common.getSettings();
}

// ---------- เรต (กฎ E3): เพิ่มแถวใหม่ทุกครั้ง ไม่แก้/ลบแถวเก่า ใช้ทันทีกับรายการใหม่ ----------
const RATE_CURRENCIES = ['LAK', 'USD'];
const latestRate = (currency, t) => m.ExchangeRate.findOne({ where: { currency }, order: [['effective_at', 'DESC'], ['id', 'DESC']], transaction: t });

function setRate(data, actor) {
  const currency = common.oneOf(data.currency, RATE_CURRENCIES, 'currency');
  const rate = money.rate(data.rate, 'rate');
  const note = data.note ? String(data.note).slice(0, 255) : null;
  return m.tx(null, async (t) => {
    await m.Currency.findByPk(currency, { transaction: t, lock: t.LOCK.UPDATE }); // ตั้งเรตพร้อมกัน 2 คน → เรียงคิว prev_rate ถูก
    const prev = await latestRate(currency, t);
    if (prev && money.dec(prev.rate).eq(rate)) throw conflict('RATE_UNCHANGED', 'Rate is the same as the current rate');
    const row = await m.ExchangeRate.create({
      currency, rate, prev_rate: prev ? prev.rate : null, effective_at: new Date(), note, user_id: actor.id,
    }, { transaction: t });
    await common.audit(actor, 'set_rate', 'exchange_rate', row.id, { currency, old: prev ? money.dec(prev.rate).toString() : null, new: rate, note }, t);
    return row;
  });
}

async function listRates(query = {}) {
  const where = {};
  if (query.currency) where.currency = common.oneOf(query.currency, RATE_CURRENCIES, 'currency');
  return m.ExchangeRate.findAll({
    where, order: [['effective_at', 'DESC'], ['id', 'DESC']], limit: Math.min(parseInt(query.limit, 10) || 200, 500),
    include: [{ model: m.User, as: 'user', attributes: ['id', 'full_name', 'username'] }],
  });
}

/** เรตที่ใช้อยู่ตอนนี้ { THB: '1', LAK: '600' | null, USD: '33.5' | null, at: { LAK, USD }, by: { LAK, USD } } */
async function currentRates() {
  const out = { THB: '1', at: {}, by: {} };
  for (const c of RATE_CURRENCIES) {
    const r = await m.ExchangeRate.findOne({
      where: { currency: c }, order: [['effective_at', 'DESC'], ['id', 'DESC']],
      include: [{ model: m.User, as: 'user', attributes: ['id', 'full_name'] }],
    });
    out[c] = r ? money.dec(r.rate).toString() : null;
    out.at[c] = r ? r.effective_at : null;
    out.by[c] = r?.user?.full_name || null;
  }
  return out;
}

const listCurrencies = () => m.Currency.findAll({ order: [['is_base', 'DESC'], ['code', 'ASC']] });

/** ขั้นปัดยอดที่ต้องรับ/เงินทอน และเปิด-ปิดสกุล (กฎ E5) THB ปิดไม่ได้ */
function updateCurrency(code, data, actor) {
  return m.tx(null, async (t) => {
    const c = await m.Currency.findByPk(code, { transaction: t, lock: t.LOCK.UPDATE });
    if (!c) throw notFound('Currency');
    const before = c.toJSON();
    const patch = {};
    const step = (v, k) => {
      const d = money.dec(money.amount(v, k));
      if (c.decimals === 0 && !d.isInteger()) throw bad('INVALID_NUMBER', `${k} must be a whole number for ${code}`, { field: k });
      return d.toFixed(2);
    };
    if (data.due_step !== undefined) patch.due_step = step(data.due_step, 'due_step');
    if (data.change_step !== undefined) patch.change_step = step(data.change_step, 'change_step');
    if (data.is_active !== undefined) {
      if (c.is_base && !data.is_active) throw bad('INVALID_VALUE', 'Base currency cannot be disabled', { field: 'is_active' });
      patch.is_active = !!data.is_active;
    }
    await c.update(patch, { transaction: t });
    await common.audit(actor, 'update', 'currency', null, { code, before: pick(before, Object.keys(patch)), after: patch }, t);
    return c;
  });
}

// ---------- generic CRUD ----------
/** สร้าง CRUD แบบง่ายสำหรับตารางข้อมูลหลัก */
function crud(Model, { fields, search = ['name'], required = ['name'], codePrefix, include, order = [['id', 'DESC']], clean } = {}) {
  const prep = (data, isCreate) => {
    const row = pick(data, fields);
    for (const k of required) {
      if (isCreate || row[k] !== undefined) row[k] = text(row[k], k);
    }
    for (const k of Object.keys(row)) if (row[k] === '') row[k] = null;
    return clean ? clean(row, isCreate) : row;
  };
  return {
    async list(query) {
      const { limit, offset, page } = common.paging(query);
      const where = {};
      if (query.q) where[Op.or] = search.map((f) => ({ [f]: { [Op.like]: `%${query.q}%` } }));
      if (query.active === '1') where.is_active = true;
      for (const f of ['customer_id', 'kind', 'type']) if (query[f] && Model.rawAttributes[f]) where[f] = query[f];
      const { rows, count } = await Model.findAndCountAll({ where, limit, offset, order, include, distinct: true });
      return { rows, count, page, limit };
    },
    async get(id) {
      const row = await Model.findByPk(id, { include });
      if (!row) throw notFound(Model.name);
      return row;
    },
    create(data, actor) {
      return tx(null, async (t) => {
        const row = prep(data, true);
        if (codePrefix && !row.code) row.code = await common.nextNumber(codePrefix, t);
        const created = await Model.create(row, { transaction: t });
        await common.audit(actor, 'create', Model.tableName, created.id, null, t);
        return created;
      });
    },
    async update(id, data, actor) {
      const row = await Model.findByPk(id);
      if (!row) throw notFound(Model.name);
      const patch = prep(data, false);
      await row.update(patch);
      await common.audit(actor, 'update', Model.tableName, row.id, { fields: Object.keys(patch) });
      return row;
    },
  };
}

const satangFields = (row, keys) => {
  for (const k of keys) if (row[k] !== undefined && row[k] !== null) row[k] = money.int(row[k], k, 0);
  return row;
};

const categories = crud(m.Category, {
  fields: ['name', 'name_th', 'name_en', 'spec_schema', 'sku_prefix', 'track_serial', 'is_active'], order: [['id', 'ASC']],
  clean: (row) => {
    // prefix ของ SKU: ตัวใหญ่/ตัวเลข 2–6 ตัว ไม่ซ้ำหมวดอื่น (unique ในฐาน) · เปลี่ยนแล้วมีผลกับสินค้าใหม่เท่านั้น SKU เดิมคงเดิม
    if (row.sku_prefix !== undefined && row.sku_prefix !== null) {
      row.sku_prefix = String(row.sku_prefix).trim().toUpperCase();
      if (!/^[A-Z0-9]{2,6}$/.test(row.sku_prefix)) throw bad('INVALID_VALUE', 'sku_prefix: 2-6 letters/digits', { field: 'sku_prefix' });
    }
    if (row.spec_schema !== undefined) {
      if (!Array.isArray(row.spec_schema)) throw bad('INVALID_VALUE', 'spec_schema must be an array');
      row.spec_schema = row.spec_schema
        .filter((s) => s && typeof s.key === 'string' && s.key.trim())
        .map((s) => ({
          key: s.key.trim(), label: String(s.label || s.key), label_th: String(s.label_th || ''), label_en: String(s.label_en || ''), unit: String(s.unit || '').trim(),
          // ตัวเลือกของช่องนี้ (เช่น สี) ให้เลือกตอนเพิ่มสินค้า
          options: [...new Set((Array.isArray(s.options) ? s.options : []).map((o) => String(o).trim()).filter(Boolean))].slice(0, 200),
        }));
    }
    return row;
  },
});
const repairSystems = crud(m.RepairSystem, {
  fields: ['name', 'name_th', 'name_en', 'injector_test', 'sort', 'is_active'], order: [['sort', 'ASC'], ['id', 'ASC']],
  clean: (row) => { if (row.sort != null) row.sort = money.int(row.sort, 'sort', 0, 9999); return row; }, // C108 ลำดับประเภทงาน
});
const units = crud(m.Unit, { fields: ['name', 'is_active'], order: [['name', 'ASC']] });
const brands = crud(m.Brand, { fields: ['name', 'is_active'], order: [['name', 'ASC']] });
const serviceCrud = crud(m.Service, {
  fields: ['code', 'name', 'name_th', 'name_en', 'price', 'pricing', 'hourly_rate_thb', 'warranty_days', 'warranty_km', 'is_diagnosis', 'qc_required', 'after_photo_required', 'repair_system_id', 'is_active'], search: ['name', 'code'], codePrefix: 'SV', order: [['id', 'ASC']],
  include: [{ model: m.RepairSystem, as: 'system', attributes: ['id', 'name', 'name_th', 'name_en'] }],
  clean: (row) => {
    // C110 ประเภทงาน (ใบ QC งานติดตั้ง) · 0/ว่าง = ไม่ผูก
    if (row.repair_system_id === '' || row.repair_system_id === 0) row.repair_system_id = null;
    if (row.repair_system_id != null) row.repair_system_id = money.int(row.repair_system_id, 'repair_system_id', 1);
    // R-2: แบบคิดเงิน เหมา/ชั่วโมง (RQ-5) · อัตราต่อชั่วโมงว่าง = ใช้อัตราร้าน · ประกันวัน/กม. ตั้งต้น 0 (RQ-2)
    if (row.pricing !== undefined) common.oneOf(row.pricing, ['flat', 'hourly'], 'pricing');
    if (row.hourly_rate_thb === '' || row.hourly_rate_thb === 0) row.hourly_rate_thb = null;
    for (const k of ['warranty_days', 'warranty_km']) if (row[k] !== undefined && row[k] !== null) row[k] = money.int(row[k], k, 0, k === 'warranty_days' ? 3650 : 1000000);
    return satangFields(row, ['price', 'hourly_rate_thb']);
  },
});
// ราคาค่าแรงที่มีอยู่แล้ว แก้ได้เฉพาะผู้มีสิทธิ์ราคา (SEC-10)
const services = {
  ...serviceCrud,
  async update(id, data, actor) {
    const s = await m.Service.findByPk(id);
    if (!s) throw notFound('Service');
    const patch = satangFields(pick(data, ['price', 'hourly_rate_thb']), ['price', 'hourly_rate_thb']);
    common.assertPriceEdit(actor, s, patch, ['price', 'hourly_rate_thb']);
    return serviceCrud.update(id, data, actor);
  },
};
// กฎมัดจำงานซ่อม (R4) — ไม่มีกฎ = ไม่เก็บมัดจำ · % 1–100 · ระบบว่าง = ทุกระบบ
const depositRules = crud(m.DepositRule, {
  fields: ['repair_system_id', 'min_total_thb', 'percent', 'is_active'], required: [], search: [], order: [['id', 'ASC']],
  clean: (row, isCreate) => {
    if (row.repair_system_id === '' || row.repair_system_id === 0) row.repair_system_id = null;
    if (row.repair_system_id != null) row.repair_system_id = money.int(row.repair_system_id, 'repair_system_id', 1);
    if (isCreate || row.percent !== undefined) row.percent = money.int(row.percent, 'percent', 1, 100);
    if (row.min_total_thb === '' || row.min_total_thb === null) row.min_total_thb = 0;
    return satangFields(row, ['min_total_thb']);
  },
});
// R-5: รายการใบตรวจรถ / QC (RQ-16) · แก้ชื่อภายหลังไม่กระทบใบเก่า (เก็บสแนปช็อต) · ปิดใช้แทนการลบ
const checkItems = crud(m.CheckItem, {
  fields: ['kind', 'group_name', 'name', 'name_th', 'name_en', 'unit', 'repair_system_id', 'sort', 'is_required', 'is_active'],
  required: ['name'], search: ['name', 'name_th', 'name_en', 'group_name'], order: [['kind', 'ASC'], ['repair_system_id', 'ASC'], ['sort', 'ASC'], ['id', 'ASC']],
  include: [{ model: m.RepairSystem, as: 'system', attributes: ['id', 'name', 'name_th', 'name_en'] }],
  clean: (row, isCreate) => {
    if (isCreate || row.kind !== undefined) common.oneOf(row.kind, ['inspection', 'qc', 'injector'], 'kind');
    if (row.kind !== 'injector' && (isCreate || row.group_name !== undefined)) row.group_name = text(row.group_name, 'group_name');
    for (const k of ['name', 'name_th', 'name_en', 'group_name', 'unit']) if (typeof row[k] === 'string') row[k] = row[k].trim().slice(0, { unit: 20, group_name: 100 }[k] || 150) || null;
    if (row.repair_system_id === 0) row.repair_system_id = null;
    if (row.repair_system_id != null) row.repair_system_id = money.int(row.repair_system_id, 'repair_system_id', 1);
    if (row.sort != null) row.sort = money.int(row.sort, 'sort', 0, 9999);
    else if (isCreate) row.sort = 0;
    return row;
  },
});
// T-2/T-3: รายการปัญหาที่ช่างแตะเลือก (ปัญหาต้องมีระบบงานซ่อม) · เหตุผลที่ทดสอบไม่ผ่าน / ห้ามขับ (ไม่ผูกระบบ)
const repairProblems = crud(m.RepairProblem, {
  fields: ['kind', 'repair_system_id', 'name', 'name_th', 'name_en', 'sort', 'is_active'],
  required: ['name'], search: ['name', 'name_th', 'name_en'], order: [['kind', 'ASC'], ['repair_system_id', 'ASC'], ['sort', 'ASC'], ['id', 'ASC']],
  include: [{ model: m.RepairSystem, as: 'system', attributes: ['id', 'name', 'name_th', 'name_en'] }],
  clean: (row, isCreate) => {
    if (isCreate || row.kind !== undefined) common.oneOf(row.kind, ['problem', 'test_fail', 'unsafe'], 'kind');
    for (const k of ['name', 'name_th', 'name_en']) if (typeof row[k] === 'string') row[k] = row[k].trim().slice(0, 150) || null;
    if (row.repair_system_id) row.repair_system_id = money.int(row.repair_system_id, 'repair_system_id', 1);
    else if (row.repair_system_id !== undefined || isCreate) row.repair_system_id = null;
    if (row.kind === 'problem' && !row.repair_system_id) throw bad('REQUIRED', 'Choose the repair system', { field: 'repair_system_id' });
    if (row.kind && row.kind !== 'problem') row.repair_system_id = null;
    if (row.sort != null) row.sort = money.int(row.sort, 'sort', 0, 9999);
    else if (isCreate) row.sort = 0;
    return row;
  },
});
const suppliers = crud(m.Supplier, {
  fields: ['code', 'name', 'contact_name', 'phone', 'email', 'address', 'country', 'currency', 'note', 'is_active'],
  search: ['name', 'code', 'phone'], codePrefix: 'SUP',
  clean: (row) => { if (row.currency) common.oneOf(row.currency, common.CURRENCIES, 'currency'); return row; },
});
const customerCrud = crud(m.Customer, {
  fields: ['code', 'name', 'type', 'price_level', 'phone', 'address', 'tax_id', 'credit_limit', 'credit_days', 'note', 'is_active'],
  search: ['name', 'code', 'phone'], codePrefix: 'CUS',
  clean: (row) => {
    if (row.type) common.oneOf(row.type, ['general', 'regular', 'dealer', 'garage', 'wholesale'], 'type');
    if (row.price_level) common.oneOf(row.price_level, ['retail', 'wholesale', 'dealer'], 'price_level');
    if (row.phone !== undefined) {
      const phone = normalizeLaoPhone(row.phone);
      if (phone === undefined) throw bad('INVALID_PHONE', 'Phone must be 20 + 8 digits or 30 + 7 digits (Laos)', { field: 'phone' });
      row.phone = phone;
    }
    return satangFields(row, ['credit_limit', 'credit_days']);
  },
});
/**
 * ระดับราคา (ส่ง/ตัวแทน) = ราคาต่ำกว่าปลีก → ต้องมี sales.price_override (SEC-01)
 * วงเงิน/วันเครดิต → ต้องมี sales.approve_credit (SEC-05) · ส่งค่าเดิมกลับมา = ไม่ถือว่าเปลี่ยน
 */
function assertCustomerTerms(actor, before, data) {
  const level = data.price_level === '' || data.price_level == null ? null : data.price_level;
  if (level !== null && level !== (before?.price_level || 'retail') && !can(actor.role, 'sales.price_override')) {
    throw forbidden('PRICE_LEVEL_DENIED', 'Changing the customer price level needs price permission', { field: 'price_level' });
  }
  for (const k of ['credit_limit', 'credit_days']) {
    if (data[k] === undefined || data[k] === null || data[k] === '') continue;
    if (Number(data[k]) !== Number(before?.[k] || 0) && !can(actor.role, 'sales.approve_credit')) {
      throw forbidden('CREDIT_TERMS_DENIED', 'Changing customer credit needs credit approval permission', { field: k });
    }
  }
}
const customers = {
  ...customerCrud,
  create(data, actor) { assertCustomerTerms(actor, null, data); return customerCrud.create(data, actor); },
  async update(id, data, actor) {
    const c = await m.Customer.findByPk(id);
    if (!c) throw notFound('Customer');
    assertCustomerTerms(actor, c, data);
    return customerCrud.update(id, data, actor);
  },
};
const vehicles = crud(m.Vehicle, {
  fields: ['customer_id', 'brand', 'model', 'year', 'plate', 'vin', 'color', 'note'], required: [],
  search: ['plate', 'vin', 'brand', 'model'], include: [{ model: m.Customer, as: 'customer', attributes: ['id', 'code', 'name', 'phone'] }],
  clean: (row, isCreate) => {
    if (isCreate && !row.customer_id) throw bad('REQUIRED', 'customer_id is required', { field: 'customer_id' });
    if (isCreate && !row.plate && !row.vin) throw bad('REQUIRED', 'plate or vin is required', { field: 'plate' });
    if (row.year != null) row.year = money.int(row.year, 'year', 1900);
    // ยี่ห้อ/รุ่น/VIN เก็บตัวพิมพ์ใหญ่เสมอ (กฎ C66) · ค้นหาไม่สนตัวเล็ก/ใหญ่ (collation utf8mb4_unicode_ci)
    for (const k of ['brand', 'model', 'vin']) if (typeof row[k] === 'string') row[k] = row[k].trim().toUpperCase() || null;
    if (typeof row.plate === 'string') row.plate = formatPlate(row.plate) || null; // C68 ດຈ0425 → ດຈ 0425
    return row;
  },
});
const warehouses = crud(m.Warehouse, { fields: ['code', 'name', 'is_active'], search: ['name', 'code'], required: ['code', 'name'], order: [['id', 'ASC']] });
const financeCategories = crud(m.FinanceCategory, {
  fields: ['name', 'name_th', 'name_en', 'kind', 'is_active'], order: [['kind', 'ASC'], ['id', 'ASC']],
  clean: (row, isCreate) => { if (isCreate || row.kind) common.oneOf(row.kind, ['income', 'expense'], 'kind'); return row; },
});

// ---------- products ----------
const PRODUCT_FIELDS = ['barcode', 'name', 'category_id', 'brand_id', 'default_supplier_id', 'model', 'mpn', 'supplier_sku', 'unit', 'specs', 'description',
  'cost_price', 'price_retail', 'price_wholesale', 'price_dealer', 'min_stock', 'target_stock', 'warranty_months', 'warranty_km', 'warranty_terms', 'is_stocked', 'is_active'];
const productInclude = [
  { model: m.Category, as: 'category', attributes: ['id', 'name', 'name_th', 'name_en', 'spec_schema'] },
  { model: m.Brand, as: 'brand', attributes: ['id', 'name'] },
  { model: m.Supplier, as: 'supplier', attributes: ['id', 'code', 'name'] },
  { model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] },
  { model: m.ProductFitment, as: 'fitments', attributes: ['id', 'make', 'model', 'chassis', 'year_from', 'year_to', 'engine', 'drive', 'position', 'note'] },
  { model: m.ProductMaster, as: 'master', attributes: ['id', 'name'], include: [{ model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] }] },
];
// รุ่นย่อยที่ไม่มีรูปของตัวเอง ใช้รูปของสินค้าแม่
const withMasterImages = (j) => ({ ...j, images: j.images?.length ? j.images : (j.master?.images || []) });

// ---------- รถที่สินค้าใส่ได้ (fitment) ----------
const FIT_TEXT = { make: 60, model: 60, chassis: 60, engine: 60, drive: 20, position: 40, note: 255 };
const MAX_FITMENTS = 100;
/** ตรวจรายการรถที่ใส่ได้ · ยี่ห้อบังคับ · ปีเริ่ม ≤ ปีสิ้นสุด */
function prepFitments(list) {
  if (!Array.isArray(list)) throw bad('INVALID_VALUE', 'fitments must be an array', { field: 'fitments' });
  if (list.length > MAX_FITMENTS) throw bad('TOO_MANY', `At most ${MAX_FITMENTS} vehicles per product`, { field: 'fitments' });
  const year = (v, k, i) => {
    if (v === undefined || v === null || v === '') return null;
    return money.int(v, `fitments[${i}].${k}`, 1950, 2100);
  };
  return list.map((f, i) => {
    if (!f || typeof f !== 'object') throw bad('INVALID_VALUE', `fitments[${i}] must be an object`, { field: 'fitments' });
    const row = {};
    for (const [k, max] of Object.entries(FIT_TEXT)) {
      const v = f[k] == null ? '' : String(f[k]).trim();
      if (v.length > max) throw bad('TOO_LONG', `fitments[${i}].${k} is too long`, { field: `fitments[${i}].${k}` });
      row[k] = v || null;
    }
    if (!row.make) throw bad('REQUIRED', `fitments[${i}].make is required`, { field: `fitments[${i}].make` });
    row.year_from = year(f.year_from, 'year_from', i);
    row.year_to = year(f.year_to, 'year_to', i);
    if (row.year_from && row.year_to && row.year_from > row.year_to) throw bad('INVALID_RANGE', `fitments[${i}]: year_from is after year_to`, { field: `fitments[${i}].year_to` });
    return row;
  });
}
async function saveFitments(productId, list, t) {
  await m.ProductFitment.destroy({ where: { product_id: productId }, transaction: t }); // แทนทั้งชุด (ไม่ใช่ข้อมูลเงิน/stock)
  if (list.length) await m.ProductFitment.bulkCreate(list.map((f) => ({ ...f, product_id: productId })), { transaction: t });
}
const fitLabel = (f) => [f.make, f.model, f.chassis, f.year_from || f.year_to ? `${f.year_from || ''}-${f.year_to || ''}` : '', f.position].filter(Boolean).join(' ');

/** เงื่อนไข: สินค้าที่ใส่ได้กับรถ (ยี่ห้อ [+ รุ่น] [+ ปี]) · fitment ไม่ระบุรุ่น = ทุกรุ่นของยี่ห้อ · ไม่ระบุปี = ทุกปี */
function fitsVehicleWhere({ make, model, year, position }) {
  const e = (v) => m.sequelize.escape(String(v).trim());
  const conds = [];
  if (make) conds.push(`f.make = ${e(make)}`);
  // ตำแหน่ง (หน้า/หลัง/ซ้าย/ขวา): คำบางส่วนก็เจอ ("ໜ້າ" เจอ "ໜ້າຊ້າຍ") · ค้นพร้อมรถ: สินค้าที่ไม่ระบุตำแหน่ง = ทุกตำแหน่ง (ข้อสมมติ C22)
  if (position) {
    const pv = m.sequelize.escape(`%${String(position).trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    conds.push(make ? `(f.position IS NULL OR f.position LIKE ${pv})` : `f.position LIKE ${pv}`);
  }
  // รุ่น: จับคู่คำนำหน้าทั้งสองทาง — ค้น "Hilux" เจอ "Hilux Revo" และรถลูกค้า "Hilux Revo" เจอสินค้าที่ระบุ "Hilux" (ข้อสมมติ C16)
  if (model && make) {
    const mv = e(model);
    conds.push(`(f.model IS NULL OR LEFT(f.model, CHAR_LENGTH(${mv})) = ${mv} OR LEFT(${mv}, CHAR_LENGTH(f.model)) = f.model)`);
  }
  if (year && make) {
    const y = money.int(year, 'fit_year', 1950, 2100);
    conds.push(`(f.year_from IS NULL OR f.year_from <= ${y})`, `(f.year_to IS NULL OR f.year_to >= ${y})`);
  }
  return { id: { [Op.in]: m.sequelize.literal(`(SELECT f.product_id FROM product_fitments f WHERE ${conds.join(' AND ')})`) } };
}

function prepProduct(data, isCreate) {
  // SKU สร้างอัตโนมัติ (เจ้าของ 2026-11-20) — ส่งมาตอนสร้าง = ปฏิเสธ (ไม่เงียบทิ้ง)
  if (isCreate && !(data.sku === undefined || data.sku === null || data.sku === '')) throw bad('SKU_AUTO', 'SKU is generated automatically', { field: 'sku' });
  const row = pick(data, PRODUCT_FIELDS);
  if (isCreate || row.name !== undefined) row.name = text(row.name, 'name');
  for (const k of ['barcode', 'category_id', 'brand_id', 'default_supplier_id', 'model', 'mpn', 'supplier_sku', 'unit', 'description', 'warranty_terms']) {
    if (typeof row[k] === 'string') row[k] = row[k].trim();
    if (row[k] === '') row[k] = null;
  }
  for (const [k, max] of [['mpn', 80], ['supplier_sku', 80], ['warranty_terms', 255]]) {
    if (row[k] != null && String(row[k]).length > max) throw bad('TOO_LONG', `${k} is too long`, { field: k });
  }
  satangFields(row, ['cost_price', 'price_retail', 'price_wholesale', 'price_dealer', 'min_stock']);
  if (row.target_stock !== undefined) row.target_stock = row.target_stock === null || row.target_stock === '' ? null : money.int(row.target_stock, 'target_stock', 0, 1000000);
  if (row.warranty_months != null) row.warranty_months = money.int(row.warranty_months, 'warranty_months', 0, 600);
  if (row.warranty_km != null) row.warranty_km = money.int(row.warranty_km, 'warranty_km', 0, 10000000);
  if (row.specs !== undefined && (row.specs === null || typeof row.specs !== 'object' || Array.isArray(row.specs))) throw bad('INVALID_VALUE', 'specs must be an object');
  return row;
}

async function listProducts(query) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.q) {
    // ทุกคำที่พิมพ์ต้องเจอในช่องใดช่องหนึ่ง: ชื่อ, SKU, barcode, รุ่น, ยี่ห้อ, สเปก (เช่น "avirax 20 6x139.7")
    const words = String(query.q).trim().split(/\s+/).filter(Boolean).slice(0, 6);
    const and = [];
    for (const w of words) {
      const like = { [Op.like]: `%${w}%` };
      const brandIds = (await m.Brand.findAll({ where: { name: like }, attributes: ['id'], raw: true })).map((b) => b.id);
      const esc = m.sequelize.escape(`%${w}%`);
      and.push({ [Op.or]: [
        { name: like }, { sku: like }, { barcode: like }, { model: like }, { mpn: like }, { supplier_sku: like }, { variant_name: like },
        // เลขอะไหล่ทุกตัว (MPN/OEM/aftermarket), บาร์โค้ดทุกตัว, รหัสของทุก supplier
        { id: { [Op.in]: m.sequelize.literal(`(SELECT variant_id FROM part_numbers WHERE part_no_norm LIKE ${m.sequelize.escape(`%${pms().normPart(w)}%`)})`) } },
        { id: { [Op.in]: m.sequelize.literal(`(SELECT variant_id FROM barcodes WHERE code LIKE ${esc})`) } },
        { id: { [Op.in]: m.sequelize.literal(`(SELECT variant_id FROM supplier_product_codes WHERE supplier_sku LIKE ${esc} OR supplier_part_no LIKE ${esc})`) } },
        // พิมพ์ชื่อรถ (เช่น "hilux revo") ก็เจอสินค้าที่ใส่ได้
        { id: { [Op.in]: m.sequelize.literal(`(SELECT f.product_id FROM product_fitments f WHERE f.make LIKE ${esc} OR f.model LIKE ${esc} OR f.chassis LIKE ${esc} OR f.position LIKE ${esc})`) } },
        m.sequelize.where(m.sequelize.cast(m.sequelize.col('Product.specs'), 'CHAR'), { [Op.like]: `%${w}%` }),
        ...(brandIds.length ? [{ brand_id: { [Op.in]: brandIds } }] : []),
      ] });
    }
    where[Op.and] = and;
  }
  if (query.barcode) where.barcode = query.barcode;
  if (query.category_id) where.category_id = query.category_id;
  if (query.brand_id) where.brand_id = query.brand_id;
  if (query.active === '1') where.is_active = true;
  if (query.no_price === '1') where.price_retail = 0; // ตั้งราคาขาย: ยังไม่มีราคาปลีก
  if (query.no_warranty === '1') Object.assign(where, { warranty_months: 0, warranty_km: 0 }); // ตั้งประกัน (C69): ยังไม่มีประกัน
  if (query.receipt_id) { // ตั้งราคาขาย: สินค้าในใบรับนี้
    const rid = money.int(query.receipt_id, 'receipt_id', 1);
    (where[Op.and] ||= []).push({ id: { [Op.in]: m.sequelize.literal(`(SELECT product_id FROM goods_receipt_items WHERE receipt_id = ${rid})`) } });
  }
  if (query.fit_make || query.fit_position) {
    (where[Op.and] ||= []).push(fitsVehicleWhere({ make: query.fit_make, model: query.fit_model, year: query.fit_year, position: query.fit_position }));
  }
  const { rows, count } = await m.Product.findAndCountAll({ where, limit, offset, order: [['name', 'ASC']], include: productInclude, distinct: true });
  const ids = rows.map((r) => r.id);
  const sums = ids.length ? await m.StockLot.findAll({
    where: { product_id: { [Op.in]: ids }, qty_remaining: { [Op.gt]: 0 }, ...(query.warehouse_id ? { warehouse_id: query.warehouse_id } : {}) },
    attributes: ['product_id', [m.sequelize.fn('SUM', m.sequelize.col('qty_remaining')), 'qty']], group: ['product_id'], raw: true,
  }) : [];
  const qtyById = new Map(sums.map((s) => [s.product_id, Number(s.qty)]));
  return { rows: rows.map((r) => ({ ...withMasterImages(r.toJSON()), stock_qty: qtyById.get(r.id) || 0 })), count, page, limit };
}

async function getProduct(id) {
  const p = await m.Product.findByPk(id, { include: [...productInclude,
    { model: m.PartNumber, as: 'part_numbers', include: [{ model: m.Manufacturer, as: 'manufacturer', attributes: ['id', 'name'] }] },
    { model: m.Barcode, as: 'barcodes' },
    { model: m.SupplierProductCode, as: 'supplier_codes', include: [{ model: m.Supplier, as: 'supplier', attributes: ['id', 'code', 'name', 'currency'] }] },
  ] });
  if (!p) throw notFound('Product');
  const byWarehouse = await m.StockLot.findAll({
    where: { product_id: p.id, qty_remaining: { [Op.gt]: 0 } },
    attributes: ['warehouse_id', [m.sequelize.fn('SUM', m.sequelize.col('qty_remaining')), 'qty']], group: ['warehouse_id'], raw: true,
  });
  const json = withMasterImages(p.toJSON());
  return { ...json, stock_qty: await stock.onHand(p.id), stock_by_warehouse: byWarehouse.map((x) => ({ warehouse_id: x.warehouse_id, qty: Number(x.qty) })) };
}

async function createProduct(data, actor) {
  const row = prepProduct(data, true);
  const fits = data.fitments === undefined ? [] : prepFitments(data.fitments);
  const id = await tx(null, async (t) => {
    const p = await m.Product.create(row, { transaction: t }); // hook: สร้างสินค้าแม่ + SKU อัตโนมัติ
    await pms().syncLegacy(p, data, t);
    await saveFitments(p.id, fits, t);
    await common.audit(actor, 'create', 'products', p.id, { sku: p.sku, ...(fits.length ? { fitments: fits.map(fitLabel) } : {}) }, t);
    return p.id;
  });
  return getProduct(id);
}
async function updateProduct(id, data, actor) {
  const patch = prepProduct(data, false);
  const fits = data.fitments === undefined ? null : prepFitments(data.fitments);
  await tx(null, async (t) => {
    const p = await m.Product.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE, include: [{ model: m.ProductFitment, as: 'fitments' }] });
    if (!p) throw notFound('Product');
    if (data.sku !== undefined && data.sku !== p.sku) throw bad('SKU_LOCKED', 'SKU cannot be changed', { field: 'sku' });
    common.assertPriceEdit(actor, p, patch);
    const before = pick(p.toJSON(), ['price_retail', 'price_wholesale', 'price_dealer', 'cost_price', 'warranty_months', 'warranty_km', 'mpn', 'supplier_sku']);
    await p.update(patch, { transaction: t });
    await pms().syncLegacy(p, data, t);
    // สินค้าแม่ที่มีรุ่นเดียว: ชื่อ/หมวด/ยี่ห้อ/คำอธิบาย แก้ตามรุ่นนั้น (ฟอร์มเก่า)
    if (p.master_id && ['name', 'category_id', 'brand_id', 'description'].some((k) => patch[k] !== undefined)
      && (await m.Product.count({ where: { master_id: p.master_id }, transaction: t })) === 1) {
      await m.ProductMaster.update(pick(patch, ['name', 'category_id', 'brand_id', 'description']), { where: { id: p.master_id }, transaction: t });
    }
    const detail = { before, after: pick(patch, Object.keys(before)) };
    if (fits) {
      const oldFits = p.fitments.map(fitLabel).sort();
      const newFits = fits.map(fitLabel).sort();
      if (JSON.stringify(oldFits) !== JSON.stringify(newFits)) Object.assign(detail, { fitments_before: oldFits, fitments_after: newFits });
      await saveFitments(p.id, fits, t);
    }
    await common.audit(actor, 'update', 'products', p.id, detail, t);
  });
  return getProduct(id);
}

/**
 * ตั้งราคาขายหลายรายการในครั้งเดียว (กฎ C63): ปลีก/ส่ง/ตัวแทน เป็นสตางค์ · ช่องที่ไม่ส่ง = ไม่เปลี่ยน
 * ทั้งชุดใน transaction เดียว · บันทึกการใช้งานต่อสินค้า (ก่อน/หลัง) · ต้องมี products.manage + sales.price_override (เช็กที่ route)
 */
const PRICE_KEYS = ['price_retail', 'price_wholesale', 'price_dealer'];
async function updatePrices(data, actor) {
  const items = Array.isArray(data?.items) ? data.items : [];
  if (!items.length) throw bad('NO_ITEMS', 'items is required');
  if (items.length > 500) throw bad('TOO_MANY_ITEMS', 'at most 500 products per save');
  const rows = items.map((it, i) => {
    const id = money.int(it?.id, `items[${i}].id`, 1);
    const patch = {};
    for (const k of PRICE_KEYS) if (it[k] !== undefined && it[k] !== null && it[k] !== '') patch[k] = money.int(it[k], `items[${i}].${k}`, 0);
    return { id, patch };
  });
  if (new Set(rows.map((r) => r.id)).size !== rows.length) throw bad('DUPLICATE_ITEM', 'a product appears twice');
  return tx(null, async (t) => {
    const found = await m.Product.findAll({ where: { id: { [Op.in]: rows.map((r) => r.id) } }, transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(found.map((p) => [p.id, p]));
    let updated = 0;
    for (const r of rows) {
      const p = byId.get(r.id);
      if (!p) throw notFound('Product');
      const changed = PRICE_KEYS.filter((k) => r.patch[k] !== undefined && r.patch[k] !== p[k]);
      if (!changed.length) continue;
      common.assertPriceEdit(actor, p, r.patch);
      const before = pick(p.toJSON(), changed);
      await p.update(pick(r.patch, changed), { transaction: t });
      await common.audit(actor, 'update', 'products', p.id, { before, after: pick(r.patch, changed), source: 'price_grid' }, t);
      updated += 1;
    }
    return { updated, unchanged: rows.length - updated };
  });
}

/**
 * ตั้งประกันสินค้าหลายรายการ (กฎ C69): เดือน / กม. / เงื่อนไข · ช่องที่ไม่ส่ง = ไม่เปลี่ยน · เงื่อนไข '' = ล้าง
 * transaction เดียว ผิดตัวเดียวไม่บันทึกเลย · บันทึกการใช้งานต่อสินค้า source warranty_grid · สิทธิ์ products.manage (เท่าแก้สินค้าทีละตัว)
 * ประกันใหม่ใช้กับบิลใหม่ บิลเก่าเก็บค่าที่คัดลอกไว้แล้ว (C17)
 */
const WARRANTY_KEYS = ['warranty_months', 'warranty_km', 'warranty_terms'];
async function updateWarranty(data, actor) {
  const items = Array.isArray(data?.items) ? data.items : [];
  if (!items.length) throw bad('NO_ITEMS', 'items is required');
  if (items.length > 500) throw bad('TOO_MANY_ITEMS', 'at most 500 products per save');
  const rows = items.map((it, i) => {
    const id = money.int(it?.id, `items[${i}].id`, 1);
    const patch = {};
    if (it.warranty_months !== undefined && it.warranty_months !== null && it.warranty_months !== '') patch.warranty_months = money.int(it.warranty_months, `items[${i}].warranty_months`, 0, 600);
    if (it.warranty_km !== undefined && it.warranty_km !== null && it.warranty_km !== '') patch.warranty_km = money.int(it.warranty_km, `items[${i}].warranty_km`, 0, 10000000);
    if (it.warranty_terms !== undefined && it.warranty_terms !== null) {
      const s = String(it.warranty_terms).trim();
      if (s.length > 255) throw bad('TOO_LONG', 'warranty_terms is at most 255 characters', { field: `items[${i}].warranty_terms` });
      patch.warranty_terms = s || null;
    }
    return { id, patch };
  });
  if (new Set(rows.map((r) => r.id)).size !== rows.length) throw bad('DUPLICATE_ITEM', 'a product appears twice');
  return tx(null, async (t) => {
    const found = await m.Product.findAll({ where: { id: { [Op.in]: rows.map((r) => r.id) } }, transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(found.map((p) => [p.id, p]));
    let updated = 0;
    for (const r of rows) {
      const p = byId.get(r.id);
      if (!p) throw notFound('Product');
      const changed = WARRANTY_KEYS.filter((k) => r.patch[k] !== undefined && r.patch[k] !== (p[k] ?? (k === 'warranty_terms' ? null : 0)));
      if (!changed.length) continue;
      const before = pick(p.toJSON(), changed);
      await p.update(pick(r.patch, changed), { transaction: t });
      await common.audit(actor, 'update', 'products', p.id, { before, after: pick(r.patch, changed), source: 'warranty_grid' }, t);
      updated += 1;
    }
    return { updated, unchanged: rows.length - updated };
  });
}

/** ค่าที่ใช้แล้วสำหรับเลือกรถ: ยี่ห้อ → รุ่น จาก fitment ของสินค้า + รถลูกค้า */
async function fitmentOptions() {
  const [fits, cars] = await Promise.all([
    m.ProductFitment.findAll({ attributes: ['make', 'model', 'chassis', 'engine', 'position'], raw: true }),
    m.Vehicle.findAll({ attributes: ['brand', 'model'], raw: true }),
  ]);
  const makes = new Map();
  const add = (mk, md) => {
    const a = String(mk || '').trim(); if (!a) return;
    const set = makes.get(a) || makes.set(a, new Set()).get(a);
    const b = String(md || '').trim(); if (b) set.add(b);
  };
  for (const f of fits) add(f.make, f.model);
  for (const c of cars) add(c.brand, c.model);
  const uniq = (k) => [...new Set(fits.map((f) => String(f[k] || '').trim()).filter(Boolean))].sort();
  return {
    makes: [...makes.keys()].sort(), models: Object.fromEntries([...makes].map(([k, s]) => [k, [...s].sort()])),
    chassis: uniq('chassis'), engines: uniq('engine'), positions: uniq('position'),
    fitted_makes: [...new Set(fits.map((f) => f.make))].sort(),
  };
}
async function addProductImage(id, path) {
  if (!(await m.Product.findByPk(id))) throw notFound('Product');
  const sort = await m.ProductImage.count({ where: { product_id: id } });
  return m.ProductImage.create({ product_id: id, path, sort });
}
async function removeProductImage(id, imageId) {
  const img = await m.ProductImage.findOne({ where: { id: imageId, product_id: id } });
  if (!img) throw notFound('Image');
  await img.destroy();
  return img.path;
}

/** ข้อมูลลูกค้า + รถ + ยอดค้าง */
/**
 * ประวัติลูกค้า: บิลขาย (สินค้า/บริการแต่ละรายการ, รถคันไหน) + ใบงานติดตั้ง (ช่าง, สถานะ) + ประกัน
 * vehicle_id → เฉพาะรถคันนั้น
 */
async function customerHistory(id, query = {}) {
  const c = await m.Customer.findByPk(id, { attributes: ['id'] });
  if (!c) throw notFound('Customer');
  const where = { customer_id: c.id };
  if (query.vehicle_id) where.vehicle_id = query.vehicle_id;
  const orders = await m.SalesOrder.findAll({
    where, order: [['order_date', 'DESC'], ['id', 'DESC']], limit: 200,
    attributes: ['id', 'number', 'order_date', 'status', 'vehicle_id', 'total_thb', 'paid_thb', 'returned_thb'],
    include: [
      { model: m.SalesOrderItem, as: 'items', attributes: ['id', 'item_type', 'description', 'qty', 'line_total_thb', 'returned_qty'] },
      { model: m.Vehicle, as: 'vehicle', attributes: ['id', 'plate', 'brand', 'model'] },
    ],
  });
  const jobs = await m.JobOrder.findAll({
    where, order: [['id', 'DESC']], limit: 200,
    attributes: ['id', 'number', 'order_id', 'status', 'scheduled_at', 'completed_at', 'vehicle_id', 'note'],
    include: [
      { model: m.Vehicle, as: 'vehicle', attributes: ['id', 'plate', 'brand', 'model'] },
      { model: m.JobTechnician, as: 'technicians', include: [{ model: m.User, as: 'user', attributes: ['id', 'full_name'] }] },
      { model: m.Warranty, as: 'warranties', attributes: ['id', 'description', 'start_date', 'end_date'] },
    ],
  });
  const done = orders.filter((o) => o.status !== 'cancelled');
  return {
    orders, jobs,
    summary: {
      orders: done.length, jobs: jobs.filter((j) => j.status === 'completed').length,
      spent_thb: done.reduce((a, o) => a + o.total_thb - o.returned_thb, 0),
      last_visit: done[0]?.order_date || null,
    },
  };
}

/** ค่าที่เคยใช้ของรถ (ยี่ห้อ, รุ่น, สี) ให้เลือกแทนพิมพ์ใหม่ */
async function vehicleValueOptions() {
  const rows = await m.Vehicle.findAll({ attributes: ['brand', 'model', 'color'], raw: true });
  // ยี่ห้อ/รุ่น: ตัวพิมพ์ใหญ่ (C66) — ข้อมูลเก่าที่พิมพ์เล็กรวมกับตัวใหญ่ ไม่ขึ้นซ้ำ · สีคงตามที่พิมพ์
  const norm = (k, v) => { const x = String(v || '').trim(); return k === 'color' ? x : x.toUpperCase(); };
  const top = (k) => {
    const n = new Map();
    for (const r of rows) { const v = norm(k, r[k]); if (v) n.set(v, (n.get(v) || 0) + 1); }
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  };
  const models = {};
  for (const r of rows) if (r.brand && r.model) (models[norm('brand', r.brand)] ||= new Set()).add(norm('model', r.model));
  return { brands: top('brand'), models: Object.fromEntries(Object.entries(models).map(([b, s]) => [b, [...s].sort()])), colors: top('color') };
}

async function getCustomer(id) {
  const c = await m.Customer.findByPk(id, { include: [{ model: m.Vehicle, as: 'vehicles' }] });
  if (!c) throw notFound('Customer');
  const outstanding_thb = await require('./salesService').customerExposure(c.id);
  return { ...c.toJSON(), outstanding_thb };
}

module.exports = {
  login, publicUser, createUser, updateUser, changeOwnPassword, listUsers, staffOptions,
  updateSettings, setRate, listRates, currentRates, listCurrencies, updateCurrency,
  categories, units, repairSystems, depositRules, checkItems, repairProblems, brands, services, suppliers, customers, vehicles, warehouses, financeCategories,
  listProducts, getProduct, createProduct, updateProduct, updatePrices, updateWarranty, fitmentOptions, prepFitments, saveFitments, addProductImage, removeProductImage, getCustomer, customerHistory, vehicleValueOptions,
};
