// ของใช้ร่วม: เลขเอกสาร, อัตราแลกเปลี่ยน, ตั้งค่า, audit log, ledger เงินสด
const { Op, DocSequence, ExchangeRate, Setting, AuditLog, CashTransaction } = require('../models');
const { bad, conflict } = require('../utils/errors');
const money = require('../utils/money');

/** เลขเอกสารรันต่อเนื่องต่อ prefix/ปี เช่น SO-2026-00001 (ล็อกแถวกันเลขซ้ำ) */
async function nextNumber(prefix, t) {
  const year = Number(money.today().slice(0, 4));
  await DocSequence.findOrCreate({ where: { prefix, year }, defaults: { last_no: 0 }, transaction: t });
  const row = await DocSequence.findOne({ where: { prefix, year }, transaction: t, lock: t.LOCK.UPDATE });
  row.last_no += 1;
  await row.save({ transaction: t });
  return `${prefix}-${year}-${String(row.last_no).padStart(5, '0')}`;
}

/** เรตร้าน: ล่าสุดที่วันที่ <= date (LAK = 1) */
async function shopRate(currency, date, t) {
  if (currency === 'LAK') return '1';
  if (!['THB', 'USD'].includes(currency)) throw bad('INVALID_CURRENCY', `Unknown currency ${currency}`);
  const row = await ExchangeRate.findOne({
    where: { currency, rate_date: { [Op.lte]: date } }, order: [['rate_date', 'DESC']], transaction: t,
  });
  if (!row) throw conflict('RATE_NOT_SET', `No exchange rate for ${currency} on or before ${date}`, { currency, date });
  return String(row.rate);
}

/** เรตที่ผู้ใช้กรอกเอง (PO/ใบรับ/จ่าย supplier) ถ้าไม่กรอกใช้เรตร้าน */
async function givenOrShopRate(currency, given, date, t) {
  if (currency === 'LAK') return '1';
  if (given != null && given !== '') return money.rate(given);
  return shopRate(currency, date, t);
}

async function getSettings(t) {
  const rows = await Setting.findAll({ transaction: t });
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { ...s, vat_enabled: s.vat_enabled === 'true', vat_rate: Number(s.vat_rate || 0) };
}

const audit = (user, action, entity, entity_id, detail, t) =>
  AuditLog.create({ user_id: user?.id || null, action, entity, entity_id, detail: detail || null }, { transaction: t });

/** ลง ledger เงินเข้า/ออก (amount เป็นค่าบวกเสมอ) */
const cash = (row, t) => CashTransaction.create(row, { transaction: t });

const voidCash = (ref_type, ref_id, t) =>
  CashTransaction.update({ voided: true }, { where: { ref_type, ref_id }, transaction: t });

function paging(q) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500);
  const page = Math.max(parseInt(q.page, 10) || 1, 1);
  return { limit, offset: (page - 1) * limit, page };
}

const METHODS = ['cash', 'transfer', 'qr', 'card'];
const CURRENCIES = ['LAK', 'THB', 'USD'];
function oneOf(v, list, name) {
  if (!list.includes(v)) throw bad('INVALID_VALUE', `${name} must be one of ${list.join(', ')}`, { field: name });
  return v;
}

module.exports = { nextNumber, shopRate, givenOrShopRate, getSettings, audit, cash, voidCash, paging, oneOf, METHODS, CURRENCIES };
