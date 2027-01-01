// ของใช้ร่วม: เลขเอกสาร, อัตราแลกเปลี่ยน, ตั้งค่า, audit log, ledger เงินสด
const { Op, DocSequence, Currency, ExchangeRate, Setting, AuditLog, CashTransaction, FinancialAccount } = require('../models');
const { bad, conflict, forbidden } = require('../utils/errors');
const { can } = require('../config/permissions');
const Decimal = require('decimal.js');
const money = require('../utils/money');

/** เลขเอกสารรันต่อเนื่องต่อ prefix/ปี เช่น SO-2026-00001 (ล็อกแถวกันเลขซ้ำ) */
async function nextNumber(prefix, t) {
  const year = Number(money.today().slice(0, 4));
  // แถวตัวนับสร้างนอก transaction ด้วย INSERT IGNORE (แบบเดียวกับ SKU) — findOrCreate ใน transaction
  // ชนกันเป็น deadlock เมื่อเอกสารแรกของปีถูกสร้างพร้อมกัน 2 คำขอ (re-audit RA-INV-02)
  const [have] = await DocSequence.sequelize.query('SELECT 1 FROM doc_sequences WHERE prefix = ? AND year = ?', { replacements: [prefix, year], transaction: t });
  if (!have.length) await DocSequence.sequelize.query('INSERT IGNORE INTO doc_sequences (prefix, year, last_no, created_at, updated_at) VALUES (?, ?, 0, NOW(), NOW())', { replacements: [prefix, year] });
  const row = await DocSequence.findOne({ where: { prefix, year }, transaction: t, lock: t.LOCK.UPDATE });
  row.last_no += 1;
  await row.save({ transaction: t });
  return `${prefix}-${year}-${String(row.last_no).padStart(5, '0')}`;
}

/** เวลาสิ้นวันของ date ตามเวลาลาว (เอกสารวันนี้ = ตอนนี้) */
function rateCutoff(date) {
  if (!date || date >= money.today()) return new Date();
  return new Date(new Date(`${date}T00:00:00+07:00`).getTime() + 86400000 - 1);
}

/**
 * แถวเรตที่ใช้กับเอกสารวันที่ date (กฎ E3): แถวล่าสุดที่ effective_at <= สิ้นวันนั้น
 * THB = { rate: '1', id: null } · ไม่มีเรต → RATE_NOT_SET (ห้ามรับเงินสกุลนั้น)
 */
async function shopRateRow(currency, date, t) {
  if (currency === 'THB') return { rate: '1', id: null };
  if (!money.RATE_MODE[currency]) throw bad('INVALID_CURRENCY', `Unknown currency ${currency}`);
  const row = await ExchangeRate.findOne({
    where: { currency, effective_at: { [Op.lte]: rateCutoff(date) } }, order: [['effective_at', 'DESC'], ['id', 'DESC']], transaction: t,
  });
  if (!row) throw conflict('RATE_NOT_SET', `No exchange rate for ${currency}`, { currency, date });
  return { rate: new Decimal(row.rate).toString(), id: row.id };
}
const shopRate = async (currency, date, t) => (await shopRateRow(currency, date, t)).rate;

/** เรตของเอกสารสำหรับรายงานเป็นกีบ/ดอลลาร์ (กฎ E7) ไม่มีเรต → null */
async function rateSnapshot(date, t) {
  const get = (c) => shopRate(c, date, t).catch((e) => { if (e.code === 'RATE_NOT_SET') return null; throw e; });
  return { rate_lak: await get('LAK'), rate_usd: await get('USD') };
}

/** ขั้นปัดของแต่ละสกุล (กฎ E5) จากตาราง currencies */
async function currencySteps(t) {
  const rows = await Currency.findAll({ transaction: t });
  return Object.fromEntries(rows.map((c) => [c.code, { due: String(c.due_step), change: String(c.change_step), active: c.is_active }]));
}

/** เรตที่ผู้ใช้กรอกเอง (PO/ใบรับ/จ่าย supplier) ถ้าไม่กรอกใช้เรตร้าน */
async function givenOrShopRate(currency, given, date, t) {
  if (currency === 'THB') return '1';
  if (given != null && given !== '') return money.rate(given);
  return shopRate(currency, date, t);
}

const { hwValues } = require('../config/hardware');
// ค่าตั้งงานซ่อม (สตางค์): อัตราค่าแรงต่อชั่วโมงของร้าน (RQ-5) · วงเงินซ่อมเพิ่มที่ไม่ต้องถามลูกค้า (RQ-6) — ไม่มีค่า = 0
const REPAIR_MONEY_KEYS = ['repair_hourly_rate_thb', 'repair_extra_auto_approve_thb'];
// ข้อความท้ายบิลขาย (C61): ลาวหลัก ไทย/อังกฤษไม่บังคับ · ยังไม่เคยบันทึก = ข้อความตั้งต้น · บันทึกว่าง = ไม่พิมพ์
const FOOTER_DEFAULTS = { receipt_footer: 'ຂອບໃຈທີ່ໃຊ້ບໍລິການ', receipt_footer_th: 'ขอบคุณที่ใช้บริการ', receipt_footer_en: 'Thank you for your business' };
const FOOTER_KEYS = Object.keys(FOOTER_DEFAULTS);
// ตัวช่วยตั้งราคา (C63): ราคาส่ง/ตัวแทน = ปลีก − % (ค่าตั้งต้นในหน้าตั้งราคา ไม่คิดอัตโนมัติ) · ไม่มีค่า = 0
const PRICE_TIER_KEYS = ['price_wholesale_off_pct', 'price_dealer_off_pct'];
// สวิตช์ฟังก์ชัน (กฎ C64): ซ่อนเมนู/แท็บ/ปุ่มที่ร้านยังไม่ใช้ เปิดคืนได้ทุกเมื่อ ข้อมูลเดิมไม่หาย
// ไม่มีค่า = ปิด (เริ่มใช้งานแบบเบา) · เป็นการซ่อนหน้าจอเท่านั้น สิทธิ์และ API ไม่เปลี่ยน
const FEATURES = ['rfq', 'purchase_insights', 'all_reports', 'accountant_pack', 'commission', 'inspection', 'customer_display'];

async function getSettings(t) {
  const rows = await Setting.findAll({ transaction: t });
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  // credit_enabled: ร้านเปิดขายติดหนี้/ผ่อนหรือไม่ (กฎ D16) ไม่มีค่า = ปิด
  return {
    ...s, vat_enabled: s.vat_enabled === 'true', vat_rate: Number(s.vat_rate || 0), credit_enabled: s.credit_enabled === 'true',
    ...hwValues(s), // ค่าตั้งอุปกรณ์หน้าร้าน (config/hardware.js)
    ...Object.fromEntries(FOOTER_KEYS.map((k) => [k, s[k] ?? FOOTER_DEFAULTS[k]])),
    ...Object.fromEntries(PRICE_TIER_KEYS.map((k) => [k, Number(s[k] || 0) || 0])),
    features: Object.fromEntries(FEATURES.map((k) => [k, s[`feature_${k}`] === 'true'])),
    ...Object.fromEntries(REPAIR_MONEY_KEYS.map((k) => [k, Number.parseInt(s[k] || '0', 10) || 0])),
    // R-5 RQ-18/19: QC ก่อนปิดบิล all | systems | off (ไม่มีค่า = all) · ช่างในงาน QC งานตัวเองได้ไหม (ไม่มีค่า = ไม่ได้)
    qc_mode: ['all', 'systems', 'off'].includes(s.qc_mode) ? s.qc_mode : 'all', qc_self_check: s.qc_self_check === 'true',
    // W-3 (WD-1): direct = ช่างเบิกเองทันที (RQ-10 ค่าตั้งต้น) · request = ช่างขอเบิก คลังจ่ายและรับคืน
    parts_flow: s.parts_flow === 'request' ? 'request' : 'direct',
    tech_test_required: s.tech_test_required !== 'false', // TD-2: ช่างต้องทดสอบก่อนส่ง QC
    extra_work_manager_approval: s.extra_work_manager_approval === 'true', // C113 (OD-2) ไม่มีค่า = ปิด = แบบเดิม
    // C99 / PD-I1: ของที่จองให้ใบงานติดตั้ง ขายหน้าร้าน/ส่งของบิลอื่นไม่ได้ (ไม่มีค่า = กันไว้) · false = ขายได้ แค่เตือน
    reserve_blocks_sale: s.reserve_blocks_sale !== 'false',
  };
}

const audit = (user, action, entity, entity_id, detail, t) =>
  AuditLog.create({ user_id: user?.id || null, action, entity, entity_id, detail: detail || null }, { transaction: t });

/** ประเภทบัญชีที่ตรงกับช่องทาง: เงินสด → ลิ้นชัก, โอน/QR → ธนาคาร */
const accountType = (method) => (method === 'cash' ? 'cash' : 'bank');

/**
 * บัญชีเงินของรายการ: ระบุ account_id มา → ต้องเปิดใช้, สกุลตรง และประเภทตรงกับช่องทาง
 * ไม่ระบุ → บัญชีตั้งต้นของ (ประเภท, สกุล) · ไม่มี → ACCOUNT_NOT_SET (ห้ามลงเงินลอย ๆ)
 */
async function resolveAccount({ account_id, method, currency }, t) {
  const type = accountType(method);
  if (account_id != null && account_id !== '') {
    const a = await FinancialAccount.findByPk(account_id, { transaction: t });
    if (!a) throw bad('INVALID_ACCOUNT', 'Account not found', { field: 'account_id' });
    if (!a.is_active) throw conflict('ACCOUNT_INACTIVE', `Account ${a.code} is inactive`, { account: a.code });
    if (a.currency !== currency || a.type !== type) {
      throw bad('ACCOUNT_MISMATCH', `Account ${a.code} is ${a.type} ${a.currency}, not ${type} ${currency}`, { account: a.code, type, currency });
    }
    return a;
  }
  const a = await FinancialAccount.findOne({ where: { type, currency, is_default: true, is_active: true }, transaction: t });
  if (!a) throw conflict('ACCOUNT_NOT_SET', `No default ${type} account for ${currency}`, { type, currency });
  return a;
}

/**
 * กฎ F9 (เจ้าของ 2026-11-16): ยอดบัญชีเงินห้ามติดลบ — จ่าย/ทอน/คืน/โอนออก เกินเงินที่มีไม่ได้
 * ยอด = ยอดยกมา + Σ เข้า − Σ ออก (ไม่นับที่ยกเลิก และรายการก่อน opening_date) — สูตรเดียวกับ accountService.balanceOf
 * ล็อกแถวบัญชี (FOR UPDATE) ก่อนคิด เพื่อไม่ให้ 2 คนจ่ายพร้อมกันแล้วผ่านทั้งคู่ · เรียกหลังลงรายการใน transaction เดียวกัน
 */
async function assertFunds(accountId, t) {
  const a = await FinancialAccount.findByPk(accountId, { transaction: t, lock: t ? t.LOCK.UPDATE : undefined });
  const [row] = await CashTransaction.sequelize.query(`
    SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount ELSE -amount END), 0) AS net
    FROM cash_transactions WHERE account_id = :id AND voided = 0 AND (:od IS NULL OR txn_date >= :od)`,
  { replacements: { id: a.id, od: a.opening_date || null }, transaction: t, type: CashTransaction.sequelize.QueryTypes.SELECT });
  const balance = money.dec(a.opening_balance).add(money.dec(row.net || 0));
  if (balance.isNegative()) { // เอกสารทั้งใบถูก rollback · short = ขาดอีกเท่าไร
    throw conflict('INSUFFICIENT_FUNDS', `Account ${a.code} would go negative by ${balance.neg().toFixed(2)} ${a.currency}`, {
      account: a.name || a.code, code: a.code, currency: a.currency, short: balance.neg().toFixed(a.currency === 'LAK' ? 0 : 2),
    });
  }
}

/** ลง ledger เงินเข้า/ออก (amount เป็นค่าบวกเสมอ) ทุกแถวต้องมีบัญชีเงิน · เงินออกตรวจยอดไม่ให้ติดลบ (F9) */
async function cash(row, t) {
  const a = await resolveAccount(row, t);
  const created = await CashTransaction.create({ ...row, account_id: a.id }, { transaction: t });
  if (row.direction === 'out') await assertFunds(a.id, t);
  return created;
}

/** ยกเลิกรายการเงินของเอกสาร — ถ้ายกเลิกเงินเข้าที่ถูกใช้ไปแล้ว ยอดจะติดลบ จึงตรวจทุกบัญชีที่กระทบ (F9) */
async function voidCash(ref_type, ref_id, t) {
  const rows = await CashTransaction.findAll({ where: { ref_type, ref_id, voided: false }, attributes: ['account_id', 'direction'], transaction: t });
  await CashTransaction.update({ voided: true }, { where: { ref_type, ref_id }, transaction: t });
  for (const id of new Set(rows.filter((r) => r.direction === 'in').map((r) => r.account_id))) await assertFunds(id, t);
}

/**
 * วันที่เอกสารที่กระทบเงิน: ห้ามเป็นวันอนาคต และย้อนหลังได้เฉพาะผู้มีสิทธิ์ finance.manage
 * (กันการย้อนวันเพื่อใช้อัตราแลกเปลี่ยนเก่าหรือย้ายยอดขายข้ามวัน)
 */
function docDate(value, user, name = 'date', { allowBackdate = false } = {}) {
  const d = money.dateOnly(value, name);
  const today = money.today();
  if (d > today) throw bad('FUTURE_DATE', `${name} cannot be in the future`, { field: name });
  if (d < today && !allowBackdate && !can(user?.role, 'finance.manage')) {
    throw forbidden('BACKDATE_DENIED', `${name}: backdating needs finance permission`);
  }
  return d;
}

/**
 * ราคาขาย (security SEC-10, เจ้าของอนุมัติ 2026-11-27): เปลี่ยนราคาขาย/ราคาค่าแรงของรายการที่มีอยู่แล้ว ต้องมี sales.price_override (เจ้าของ/ผู้จัดการ)
 * ค่าที่ส่งมาเท่าเดิม หรือไม่ส่ง/ว่าง = ไม่ถือว่าเปลี่ยน (ฟอร์มส่งทุกช่องกลับมาได้)
 */
const SALE_PRICE_KEYS = ['price_retail', 'price_wholesale', 'price_dealer'];
function assertPriceEdit(user, before, patch, keys = SALE_PRICE_KEYS) {
  if (can(user?.role, 'sales.price_override')) return;
  const changed = keys.filter((k) => patch[k] !== undefined && patch[k] !== null && patch[k] !== '' && Number(patch[k]) !== Number(before?.[k] ?? 0));
  if (changed.length) throw forbidden('PRICE_EDIT_DENIED', `Changing ${changed.join(', ')} needs price permission`, { fields: changed });
}

function paging(q) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500);
  const page = Math.max(parseInt(q.page, 10) || 1, 1);
  return { limit, offset: (page - 1) * limit, page };
}

// กฎ E15 (เจ้าของ 2026-11-16 แทน E14): ธนาคารลาวมี 2 ทาง เงินสด / โอนเงิน (QR คือการโอน)
// รับค่า qr ที่ส่งมาแล้วบันทึกเป็น transfer · ข้อมูลเก่าที่เป็น qr รายงานรวมกับ transfer
const METHODS = ['cash', 'transfer'];
const CURRENCIES = ['THB', 'LAK', 'USD'];
function oneOf(v, list, name) {
  if (!list.includes(v)) throw bad('INVALID_VALUE', `${name} must be one of ${list.join(', ')}`, { field: name });
  return v;
}
const method = (v, name = 'method') => oneOf(v === 'qr' ? 'transfer' : v, METHODS, name);

/**
 * C93: ค่าบริการราคา 0 (ยังไม่ตั้งราคา) ออกใบเสนอราคา/บิลเงียบ ๆ ไม่ได้ — ต้องยืนยันว่าตั้งใจไม่เก็บเงิน (confirm_zero)
 * คืนชื่อรายการที่ยืนยัน (ลงบันทึก)
 */
function confirmZero(names, confirmed) {
  if (names.length && confirmed !== true) throw conflict('ZERO_PRICE_SERVICE', 'A service has no price; set it or confirm it is free', { names });
  return names.length ? { zero_price: names } : {};
}

module.exports = {
  confirmZero, FEATURES, PRICE_TIER_KEYS, SALE_PRICE_KEYS, assertPriceEdit, REPAIR_MONEY_KEYS, FOOTER_KEYS, resolveAccount, accountType, docDate, nextNumber, shopRate, givenOrShopRate, getSettings, audit, cash, voidCash, assertFunds, paging, oneOf, method, METHODS, CURRENCIES, shopRateRow, rateSnapshot, currencySteps, rateCutoff };
