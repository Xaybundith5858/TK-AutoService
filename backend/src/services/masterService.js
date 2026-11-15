// ข้อมูลหลัก: ผู้ใช้, ตั้งค่า, เรต, หมวด, ยี่ห้อ, สินค้า, บริการ, supplier, ลูกค้า, รถ, คลัง
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { ROLES, ROLE_NAMES } = require('../config/permissions');
const m = require('../models');
const { Op, tx } = m;
const { bad, conflict, notFound, AppError } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');
const stock = require('./stockService');

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
const text = (v, name, max = 191) => {
  if (typeof v !== 'string' || v.trim() === '') throw bad('REQUIRED', `${name} is required`, { field: name });
  if (v.length > max) throw bad('TOO_LONG', `${name} is too long`, { field: name });
  return v.trim();
};

// ---------- auth & users ----------
async function login(username, password) {
  const fail = new AppError(401, 'INVALID_LOGIN', 'Wrong username or password');
  if (typeof username !== 'string' || typeof password !== 'string') throw fail;
  const user = await m.User.scope('withPassword').findOne({ where: { username } });
  if (!user || !user.is_active || !(await bcrypt.compare(password, user.password_hash))) throw fail;
  const token = jwt.sign({ sub: user.id }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN });
  return { token, user: publicUser(user) };
}
const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, phone: u.phone, is_active: u.is_active, permissions: ROLES[u.role] || [] });

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw bad('WEAK_PASSWORD', 'Password must be at least 8 characters');
  return pw;
}

async function createUser(data, actor) {
  const username = text(data.username, 'username', 50).toLowerCase();
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) throw bad('INVALID_USERNAME', 'Username: 3-50 chars a-z 0-9 . _ -');
  const role = common.oneOf(data.role, ROLE_NAMES, 'role');
  const password_hash = await bcrypt.hash(checkPassword(data.password), 10);
  const u = await m.User.create({ username, full_name: text(data.full_name, 'full_name', 100), role, phone: data.phone || null, password_hash });
  await common.audit(actor, 'create', 'user', u.id, { username, role });
  return publicUser(u);
}

async function updateUser(id, data, actor) {
  const u = await m.User.findByPk(id);
  if (!u) throw notFound('User');
  const patch = pick(data, ['full_name', 'phone']);
  if (data.role !== undefined) patch.role = common.oneOf(data.role, ROLE_NAMES, 'role');
  if (data.is_active !== undefined) patch.is_active = !!data.is_active;
  if (u.id === actor.id && (patch.is_active === false || (patch.role && patch.role !== u.role))) {
    throw conflict('CANNOT_CHANGE_SELF', 'You cannot deactivate yourself or change your own role');
  }
  if (data.password) patch.password_hash = await bcrypt.hash(checkPassword(data.password), 10);
  await u.update(patch);
  await common.audit(actor, 'update', 'user', u.id, { fields: Object.keys(patch).filter((k) => k !== 'password_hash'), password_changed: !!data.password });
  return publicUser(u);
}

async function changeOwnPassword(actor, current, next) {
  const u = await m.User.scope('withPassword').findByPk(actor.id);
  if (!(await bcrypt.compare(String(current || ''), u.password_hash))) throw bad('WRONG_PASSWORD', 'Current password is wrong');
  await u.update({ password_hash: await bcrypt.hash(checkPassword(next), 10) });
  return true;
}

const listUsers = async (query) => (await m.User.findAll({
  where: query.role ? { role: query.role } : {}, order: [['id', 'ASC']],
})).map(publicUser);

/** รายชื่อพนักงานแบบย่อ สำหรับเลือกช่าง/พนักงานขาย */
const staffOptions = (query) => m.User.findAll({
  where: { is_active: true, ...(query.role ? { role: query.role } : {}) }, attributes: ['id', 'full_name', 'role'], order: [['full_name', 'ASC']],
});

// ---------- settings & rates ----------
const SETTING_KEYS = ['shop_name', 'shop_address', 'shop_phone', 'shop_tax_id', 'vat_enabled', 'vat_rate'];
async function updateSettings(data, actor) {
  for (const k of SETTING_KEYS) {
    if (data[k] === undefined) continue;
    let value = String(data[k]);
    if (k === 'vat_enabled') value = data[k] === true || data[k] === 'true' ? 'true' : 'false';
    if (k === 'vat_rate') {
      const n = Number(data[k]);
      if (!(n >= 0 && n <= 100)) throw bad('INVALID_NUMBER', 'vat_rate must be 0-100');
      value = String(n);
    }
    await m.Setting.upsert({ key: k, value });
  }
  await common.audit(actor, 'update', 'settings', null, pick(data, SETTING_KEYS));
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
  fields: ['name', 'name_th', 'name_en', 'spec_schema', 'is_active'], order: [['id', 'ASC']],
  clean: (row) => {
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
const units = crud(m.Unit, { fields: ['name', 'is_active'], order: [['name', 'ASC']] });
const brands = crud(m.Brand, { fields: ['name', 'is_active'], order: [['name', 'ASC']] });
const services = crud(m.Service, {
  fields: ['code', 'name', 'name_th', 'name_en', 'price', 'warranty_days', 'is_active'], search: ['name', 'code'], codePrefix: 'SV', order: [['id', 'ASC']],
  clean: (row) => satangFields(row, ['price', 'warranty_days']),
});
const suppliers = crud(m.Supplier, {
  fields: ['code', 'name', 'contact_name', 'phone', 'email', 'address', 'country', 'currency', 'note', 'is_active'],
  search: ['name', 'code', 'phone'], codePrefix: 'SUP',
  clean: (row) => { if (row.currency) common.oneOf(row.currency, common.CURRENCIES, 'currency'); return row; },
});
const customers = crud(m.Customer, {
  fields: ['code', 'name', 'type', 'price_level', 'phone', 'address', 'tax_id', 'credit_limit', 'credit_days', 'note', 'is_active'],
  search: ['name', 'code', 'phone'], codePrefix: 'CUS',
  clean: (row) => {
    if (row.type) common.oneOf(row.type, ['general', 'regular', 'dealer', 'garage', 'wholesale'], 'type');
    if (row.price_level) common.oneOf(row.price_level, ['retail', 'wholesale', 'dealer'], 'price_level');
    return satangFields(row, ['credit_limit', 'credit_days']);
  },
});
const vehicles = crud(m.Vehicle, {
  fields: ['customer_id', 'brand', 'model', 'year', 'plate', 'vin', 'color', 'note'], required: [],
  search: ['plate', 'vin', 'brand', 'model'], include: [{ model: m.Customer, as: 'customer', attributes: ['id', 'code', 'name', 'phone'] }],
  clean: (row, isCreate) => {
    if (isCreate && !row.customer_id) throw bad('REQUIRED', 'customer_id is required', { field: 'customer_id' });
    if (isCreate && !row.plate && !row.vin) throw bad('REQUIRED', 'plate or vin is required', { field: 'plate' });
    if (row.year != null) row.year = money.int(row.year, 'year', 1900);
    return row;
  },
});
const warehouses = crud(m.Warehouse, { fields: ['code', 'name', 'is_active'], search: ['name', 'code'], required: ['code', 'name'], order: [['id', 'ASC']] });
const financeCategories = crud(m.FinanceCategory, {
  fields: ['name', 'name_th', 'name_en', 'kind', 'is_active'], order: [['kind', 'ASC'], ['id', 'ASC']],
  clean: (row, isCreate) => { if (isCreate || row.kind) common.oneOf(row.kind, ['income', 'expense'], 'kind'); return row; },
});

// ---------- products ----------
const PRODUCT_FIELDS = ['sku', 'barcode', 'name', 'category_id', 'brand_id', 'default_supplier_id', 'model', 'unit', 'specs', 'description',
  'cost_price', 'price_retail', 'price_wholesale', 'price_dealer', 'min_stock', 'is_stocked', 'is_active'];
const productInclude = [
  { model: m.Category, as: 'category', attributes: ['id', 'name', 'name_th', 'name_en', 'spec_schema'] },
  { model: m.Brand, as: 'brand', attributes: ['id', 'name'] },
  { model: m.Supplier, as: 'supplier', attributes: ['id', 'code', 'name'] },
  { model: m.ProductImage, as: 'images', attributes: ['id', 'path', 'sort'] },
];

function prepProduct(data, isCreate) {
  const row = pick(data, PRODUCT_FIELDS);
  if (isCreate || row.sku !== undefined) row.sku = text(row.sku, 'sku', 50);
  if (isCreate || row.name !== undefined) row.name = text(row.name, 'name');
  for (const k of ['barcode', 'category_id', 'brand_id', 'default_supplier_id', 'model', 'unit', 'description']) if (row[k] === '') row[k] = null;
  satangFields(row, ['cost_price', 'price_retail', 'price_wholesale', 'price_dealer', 'min_stock']);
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
      and.push({ [Op.or]: [
        { name: like }, { sku: like }, { barcode: like }, { model: like },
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
  const { rows, count } = await m.Product.findAndCountAll({ where, limit, offset, order: [['name', 'ASC']], include: productInclude, distinct: true });
  const ids = rows.map((r) => r.id);
  const sums = ids.length ? await m.StockLot.findAll({
    where: { product_id: { [Op.in]: ids }, qty_remaining: { [Op.gt]: 0 }, ...(query.warehouse_id ? { warehouse_id: query.warehouse_id } : {}) },
    attributes: ['product_id', [m.sequelize.fn('SUM', m.sequelize.col('qty_remaining')), 'qty']], group: ['product_id'], raw: true,
  }) : [];
  const qtyById = new Map(sums.map((s) => [s.product_id, Number(s.qty)]));
  return { rows: rows.map((r) => ({ ...r.toJSON(), stock_qty: qtyById.get(r.id) || 0 })), count, page, limit };
}

async function getProduct(id) {
  const p = await m.Product.findByPk(id, { include: productInclude });
  if (!p) throw notFound('Product');
  const byWarehouse = await m.StockLot.findAll({
    where: { product_id: p.id, qty_remaining: { [Op.gt]: 0 } },
    attributes: ['warehouse_id', [m.sequelize.fn('SUM', m.sequelize.col('qty_remaining')), 'qty']], group: ['warehouse_id'], raw: true,
  });
  const json = p.toJSON();
  return { ...json, stock_qty: await stock.onHand(p.id), stock_by_warehouse: byWarehouse.map((x) => ({ warehouse_id: x.warehouse_id, qty: Number(x.qty) })) };
}

async function createProduct(data, actor) {
  const p = await m.Product.create(prepProduct(data, true));
  await common.audit(actor, 'create', 'products', p.id, { sku: p.sku });
  return getProduct(p.id);
}
async function updateProduct(id, data, actor) {
  const p = await m.Product.findByPk(id);
  if (!p) throw notFound('Product');
  const patch = prepProduct(data, false);
  const before = pick(p.toJSON(), ['price_retail', 'price_wholesale', 'price_dealer', 'cost_price']);
  await p.update(patch);
  await common.audit(actor, 'update', 'products', p.id, { before, after: pick(patch, Object.keys(before)) });
  return getProduct(p.id);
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
  const top = (k) => {
    const n = new Map();
    for (const r of rows) { const v = String(r[k] || '').trim(); if (v) n.set(v, (n.get(v) || 0) + 1); }
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  };
  const models = {};
  for (const r of rows) if (r.brand && r.model) (models[r.brand.trim()] ||= new Set()).add(r.model.trim());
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
  categories, units, brands, services, suppliers, customers, vehicles, warehouses, financeCategories,
  listProducts, getProduct, createProduct, updateProduct, addProductImage, removeProductImage, getCustomer, customerHistory, vehicleValueOptions,
};
