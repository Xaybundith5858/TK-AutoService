// การเงิน: รายรับ-รายจ่ายร้าน, ledger เงินสด, ลูกหนี้, เจ้าหนี้, เงินมัดจำ
const { sequelize, Op, tx, FinanceEntry, FinanceCategory, CashTransaction, FinancialAccount, User } = require('../models');
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');

const SELECT = { type: sequelize.QueryTypes.SELECT };
const num = (rows, keys) => rows.map((r) => { const o = { ...r }; for (const k of keys) o[k] = Number(o[k] || 0); return o; });

/** กันกดบันทึกซ้ำ (SEC-04): client_ref เดิม → คืนรายการเดิม */
async function createEntry(data, user) {
  const ref = require('./salesService').clientRef(data.client_ref);
  const prev = async () => (ref ? (await FinanceEntry.findOne({ where: { client_ref: ref }, attributes: ['id'] }))?.id : null);
  const found = await prev();
  if (found) return found;
  try { return await createEntryInner(data, user, ref); } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError' && ref) { const id = await prev(); if (id) return id; }
    throw e;
  }
}
function createEntryInner(data, user, client_ref) {
  return tx(null, async (t) => {
    const category = await FinanceCategory.findByPk(data.category_id, { transaction: t });
    if (!category) throw bad('INVALID_CATEGORY', 'Category not found');
    const kind = category.kind;
    const entry_date = common.docDate(data.entry_date, user, 'entry_date');
    const currency = common.oneOf(data.currency || 'LAK', common.CURRENCIES, 'currency');
    const amount = currency === 'LAK' ? String(money.int(data.amount, 'amount', 1)) : money.amount(data.amount, 'amount');
    const exchange_rate = await common.givenOrShopRate(currency, data.exchange_rate, entry_date, t);
    const method = common.method(data.method || 'cash');
    const amount_thb = money.toBase(amount, currency, exchange_rate);
    const snap = await common.rateSnapshot(entry_date, t); // รายงานเป็นกีบ/ดอลลาร์ (กฎ E7)
    const number = await common.nextNumber(kind === 'expense' ? 'EX' : 'IN', t);
    const e = await FinanceEntry.create({
      number, kind, category_id: category.id, entry_date, method, currency, amount, exchange_rate, amount_thb, note: data.note || null, user_id: user.id, client_ref,
      ...snap, ...(currency === 'LAK' ? { rate_lak: exchange_rate } : {}), ...(currency === 'USD' ? { rate_usd: exchange_rate } : {}),
    }, { transaction: t });
    await common.cash({
      txn_date: entry_date, direction: kind === 'expense' ? 'out' : 'in', source: kind, method, currency, amount, exchange_rate, amount_thb,
      ref_type: 'finance_entry', ref_id: e.id, ref_no: number, user_id: user.id, account_id: data.account_id,
    }, t);
    await common.audit(user, 'create', 'finance_entry', e.id, { number, amount_thb }, t);
    return e.id;
  });
}

function voidEntry(id, user) {
  return tx(null, async (t) => {
    const e = await FinanceEntry.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!e) throw notFound('Entry');
    if (e.status === 'void') throw conflict('ALREADY_VOID', 'Entry already void');
    await e.update({ status: 'void', voided_by: user.id }, { transaction: t });
    await common.voidCash('finance_entry', e.id, t);
    await common.audit(user, 'void', 'finance_entry', e.id, { number: e.number }, t);
    return e.id;
  });
}

function dateWhere(query, field) {
  const w = {};
  if (query.from) w[Op.gte] = money.dateOnly(query.from);
  if (query.to) w[Op.lte] = money.dateOnly(query.to);
  return query.from || query.to ? { [field]: w } : {};
}

async function listEntries(query) {
  const { limit, offset, page } = common.paging(query);
  const where = { ...dateWhere(query, 'entry_date') };
  if (query.kind) where.kind = query.kind;
  if (query.category_id) where.category_id = query.category_id;
  const { rows, count } = await FinanceEntry.findAndCountAll({
    where, limit, offset, order: [['entry_date', 'DESC'], ['id', 'DESC']],
    include: [{ model: FinanceCategory, as: 'category' }, { model: User, as: 'user', attributes: ['id', 'full_name'] }],
  });
  return { rows, count, page, limit };
}

async function cashLedger(query) {
  const { limit, offset, page } = common.paging(query);
  const where = { voided: false, ...dateWhere(query, 'txn_date') };
  if (query.direction) where.direction = query.direction;
  if (query.source) where.source = query.source;
  if (query.method) where.method = query.method;
  if (query.account_id) where.account_id = query.account_id;
  const { rows, count } = await CashTransaction.findAndCountAll({
    where, limit, offset, order: [['txn_date', 'DESC'], ['id', 'DESC']],
    include: [{ model: FinancialAccount, as: 'account', attributes: ['id', 'code', 'name', 'type'] }],
  });
  return { rows, count, page, limit };
}

/** สรุปเงินเข้า-ออก แยกตามประเภทและช่องทาง */
async function cashSummary(query) {
  const rep = { from: query.from ? money.dateOnly(query.from) : '1900-01-01', to: query.to ? money.dateOnly(query.to) : '2999-12-31' };
  const base = 'FROM cash_transactions WHERE voided = 0 AND txn_date BETWEEN :from AND :to';
  // โอนระหว่างบัญชี (source = transfer) ไม่ใช่รายรับ/รายจ่าย: ไม่นับใน in/out แต่ยังอยู่ในยอดแยกสกุล/ช่องทาง (เงินย้ายที่อยู่จริง)
  const ext = `${base} AND source <> 'transfer'`;
  const bySource = num(await sequelize.query(`SELECT direction, source, ROUND(SUM(amount_thb)*100) AS amount_thb ${ext} GROUP BY direction, source ORDER BY direction, source`, { replacements: rep, ...SELECT }), ['amount_thb']);
  const [fx] = await sequelize.query(`SELECT ROUND(SUM(CASE WHEN direction='in' THEN amount_thb ELSE -amount_thb END)*100) AS fx ${base} AND source = 'transfer'`, { replacements: rep, ...SELECT });
  const byMethod = await sequelize.query(
    `SELECT IF(method = 'qr', 'transfer', method) AS method, currency, SUM(CASE WHEN direction='in' THEN amount ELSE -amount END) AS net_amount,
            ROUND(SUM(CASE WHEN direction='in' THEN amount_thb ELSE -amount_thb END)*100) AS net_thb ${base} GROUP BY 1, currency ORDER BY 1, currency`,
    { replacements: rep, ...SELECT });
  const byDay = num(await sequelize.query(
    `SELECT txn_date AS date, ROUND(SUM(CASE WHEN direction='in' THEN amount_thb ELSE 0 END)*100) AS in_thb,
            ROUND(SUM(CASE WHEN direction='out' THEN amount_thb ELSE 0 END)*100) AS out_thb ${ext} GROUP BY txn_date ORDER BY txn_date`,
    { replacements: rep, ...SELECT }), ['in_thb', 'out_thb']);
  const in_thb = bySource.filter((r) => r.direction === 'in').reduce((a, r) => a + r.amount_thb, 0);
  const out_thb = bySource.filter((r) => r.direction === 'out').reduce((a, r) => a + r.amount_thb, 0);
  // ยอดจริงแยกสกุล (นับได้ตรงลิ้นชัก) + ส่วนต่างมูลค่าจากเรต (กฎ E8): มูลค่าตามเรตวันนี้ − ยอดบาทที่บันทึกตอนรับ/จ่าย
  const byCurrency = new Map();
  for (const r of byMethod) {
    const x = byCurrency.get(r.currency) || { currency: r.currency, net_amount: money.dec(0), booked_thb: 0 };
    x.net_amount = x.net_amount.add(r.net_amount || 0); x.booked_thb += Number(r.net_thb);
    byCurrency.set(r.currency, x);
  }
  const by_currency = [];
  for (const x of byCurrency.values()) {
    const rate = await common.shopRate(x.currency, rep.to < money.today() ? rep.to : money.today()).catch(() => null);
    const value_thb = rate ? money.toBase(x.net_amount, x.currency, rate) : null;
    by_currency.push({ currency: x.currency, net_amount: x.net_amount.toFixed(2), booked_thb: x.booked_thb, rate, value_thb, fx_diff_thb: value_thb === null ? null : value_thb - x.booked_thb });
  }
  return {
    in_thb, out_thb, net_thb: in_thb - out_thb, by_source: bySource, by_method: byMethod.map((r) => ({ ...r, net_thb: Number(r.net_thb) })), by_day: byDay,
    by_currency, fx_diff_thb: by_currency.reduce((a, x) => a + (x.fx_diff_thb || 0), 0),
    exchange_fx_thb: Number(fx?.fx || 0), // กำไร/ขาดทุนจากการแลกเงินระหว่างบัญชี (เทียบเรตร้าน)
  };
}

/** ลูกหนี้: บิลที่ส่งสินค้าแล้วและยังมียอดค้าง */
async function receivables() {
  const rows = num(await sequelize.query(`
    SELECT o.id, o.number, o.order_date, o.due_date, o.payment_term, o.status, o.customer_id,
           c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone,
           o.total_thb * 100 AS total_thb, o.returned_thb * 100 AS returned_thb, o.paid_thb * 100 AS paid_thb,
           (o.total_thb - o.returned_thb - o.paid_thb) * 100 AS balance_thb,
           (o.due_date IS NOT NULL AND o.due_date < :today) AS overdue
    FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.status IN ('partial','delivered') AND o.total_thb - o.returned_thb - o.paid_thb > 0
    ORDER BY o.due_date IS NULL, o.due_date, o.id`, { replacements: { today: money.today() }, ...SELECT }),
  ['total_thb', 'returned_thb', 'paid_thb', 'balance_thb', 'overdue']);
  return { total_thb: rows.reduce((a, r) => a + r.balance_thb, 0), overdue_thb: rows.filter((r) => r.overdue).reduce((a, r) => a + r.balance_thb, 0), rows };
}

/** เจ้าหนี้: PO ที่รับสินค้าแล้วมากกว่าที่จ่าย (ติดลบ = จ่ายล่วงหน้า) แยกตามสกุลเงิน */
async function payables() {
  const rows = await sequelize.query(`
    SELECT p.id, p.number, p.order_date, p.status, p.currency, p.supplier_id, s.code AS supplier_code, s.name AS supplier_name,
           p.total_amount, p.received_amount, p.paid_amount, (p.received_amount - p.paid_amount) AS balance
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.status <> 'cancelled' AND p.received_amount <> p.paid_amount
    ORDER BY p.order_date, p.id`, SELECT);
  const totals = {};
  for (const r of rows) totals[r.currency] = money.dec(totals[r.currency] || 0).add(r.balance).toFixed(2);
  return { totals, rows };
}

/** เงินมัดจำที่ถืออยู่: บิลที่ยังไม่ส่งสินค้าแต่รับเงินแล้ว */
async function deposits() {
  const rows = num(await sequelize.query(`
    SELECT o.id, o.number, o.order_date, o.customer_id, c.name AS customer_name, c.phone AS customer_phone, o.total_thb * 100 AS total_thb, o.paid_thb * 100 AS paid_thb
    FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.status = 'open' AND o.paid_thb > 0 ORDER BY o.order_date, o.id`, SELECT), ['total_thb', 'paid_thb']);
  return { total_thb: rows.reduce((a, r) => a + r.paid_thb, 0), rows };
}

module.exports = { createEntry, voidEntry, listEntries, cashLedger, cashSummary, receivables, payables, deposits };
