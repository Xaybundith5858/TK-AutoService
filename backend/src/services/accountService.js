// บัญชีเงินสด/ธนาคารแยกสกุล: ยอดคงเหลือ, รายการเดินบัญชี, โอน/ฝาก/ถอน/แลกเงินข้ามสกุล
// ยอดคงเหลือไม่เก็บตรง ๆ: ยอดยกมา (ณ ต้นวัน opening_date) + Σ เข้า − Σ ออก ของ cash_transactions ที่ไม่ถูกยกเลิก
// ห้ามรวมยอดต่างสกุลเป็นตัวเลขเดียว: รวมแยกสกุล ส่วนมูลค่าเทียบบาทแสดงพร้อมเรตที่ใช้
const { sequelize, Op, tx, FinancialAccount, AccountTransfer, CashTransaction, CashCount, User, Setting } = require('../models');
const { bad, conflict, notFound } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');

const SELECT = { type: sequelize.QueryTypes.SELECT };
const TYPES = ['cash', 'bank'];
const methodOf = (a) => (a.type === 'cash' ? 'cash' : 'transfer');
const amountFor = (v, currency, name) => (currency === 'LAK' ? String(money.int(v, name, 1)) : money.amount(v, name));
const openingFor = (v, currency) => {
  if (v == null || v === '') return '0.00';
  if (currency === 'LAK') return `${money.int(v, 'opening_balance', 0)}.00`;
  return money.amount(v, 'opening_balance', { allowZero: true });
};
const clientRef = (v) => {
  if (v == null || v === '') return null;
  const s = String(v);
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(s)) throw bad('INVALID_VALUE', 'client_ref must be 8-40 chars [A-Za-z0-9_-]', { field: 'client_ref' });
  return s;
};

/**
 * Σ เข้า/ออก ต่อบัญชี (สกุลของบัญชี) นับเฉพาะรายการตั้งแต่ opening_date และก่อน/ถึงวัน before/upto
 * คืน Map(account_id → { in, out }) เป็น Decimal
 */
async function movementSums({ upto, before } = {}, t) {
  const rows = await sequelize.query(`
    SELECT ct.account_id, SUM(CASE WHEN ct.direction='in' THEN ct.amount ELSE 0 END) AS in_amt,
           SUM(CASE WHEN ct.direction='out' THEN ct.amount ELSE 0 END) AS out_amt
    FROM cash_transactions ct JOIN financial_accounts a ON a.id = ct.account_id
    WHERE ct.voided = 0 AND (a.opening_date IS NULL OR ct.txn_date >= a.opening_date)
      ${upto ? 'AND ct.txn_date <= :upto' : ''} ${before ? 'AND ct.txn_date < :before' : ''}
    GROUP BY ct.account_id`, { replacements: { upto, before }, transaction: t, ...SELECT });
  return new Map(rows.map((r) => [r.account_id, { in: money.dec(r.in_amt || 0), out: money.dec(r.out_amt || 0) }]));
}

async function balanceOf(account, t) {
  const s = (await movementSums({}, t)).get(account.id);
  return money.dec(account.opening_balance).add(s ? s.in.minus(s.out) : 0);
}

// รูป QR คงที่ของบัญชีธนาคาร (ภาพที่ธนาคารออกให้ ไม่มียอดเงินในตัว) แสดงบนจอลูกค้าตอนจ่ายโอน
// เก็บในตาราง settings key `account_qr_<id>` = /uploads/… (ไม่เพิ่มคอลัมน์) · ระบบไม่สร้าง QR เอง
const qrKey = (id) => `account_qr_${id}`;
async function qrMap(t) {
  const rows = await Setting.findAll({ where: { key: { [Op.like]: 'account_qr_%' } }, transaction: t });
  return new Map(rows.filter((r) => r.value).map((r) => [Number(r.key.slice(11)), r.value]));
}
/** ตั้ง/ลบรูป QR ของบัญชีธนาคาร · คืน url รูปเดิม (ให้ controller ลบไฟล์) */
function setQr(id, url, user) {
  return tx(null, async (t) => {
    const a = await FinancialAccount.findByPk(id, { transaction: t });
    if (!a) throw notFound('Account');
    if (a.type !== 'bank') throw bad('QR_BANK_ONLY', 'QR image is only for bank accounts');
    const old = await Setting.findByPk(qrKey(a.id), { transaction: t });
    if (url) await Setting.upsert({ key: qrKey(a.id), value: url }, { transaction: t });
    else if (old) await old.destroy({ transaction: t });
    await common.audit(user, url ? 'update' : 'delete', 'financial_account_qr', a.id, { code: a.code }, t);
    return old?.value || null;
  });
}

/** รายการบัญชีสำหรับเลือกตอนรับ/จ่ายเงิน (ไม่มียอดเงิน — ทุกบทบาทที่รับ/จ่ายเงินเห็นได้) */
async function options() {
  const rows = await FinancialAccount.findAll({ where: { is_active: true }, order: [['type', 'ASC'], ['currency', 'ASC'], ['is_default', 'DESC'], ['code', 'ASC']] });
  const qr = await qrMap();
  return rows.map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type, currency: a.currency, is_default: a.is_default, bank_name: a.bank_name, account_no: a.account_no, qr_image: qr.get(a.id) || null }));
}

/** บัญชีทั้งหมด + ยอดคงเหลือในสกุลของบัญชี + มูลค่าเทียบบาทตามเรตร้าน ณ วันที่ (ค่าเริ่มต้นวันนี้) */
async function list(query = {}) {
  const asOf = query.date ? money.dateOnly(query.date) : money.today();
  const sums = await movementSums({ upto: asOf });
  const accounts = await FinancialAccount.findAll({ order: [['type', 'ASC'], ['currency', 'ASC'], ['code', 'ASC']] });
  const qr = await qrMap();
  const rates = {};
  for (const c of common.CURRENCIES) rates[c] = await common.shopRate(c, asOf).catch(() => null);
  const rows = accounts.map((a) => {
    const s = sums.get(a.id) || { in: money.dec(0), out: money.dec(0) };
    const balance = money.dec(a.opening_balance).add(s.in).minus(s.out);
    const rate = rates[a.currency];
    return {
      ...a.toJSON(), qr_image: qr.get(a.id) || null, in_amount: s.in.toFixed(2), out_amount: s.out.toFixed(2), balance: balance.toFixed(2),
      rate, value_thb: rate ? money.toBase(balance, a.currency, rate) : null,
    };
  });
  const by = new Map();
  for (const r of rows) {
    const k = `${r.type}:${r.currency}`;
    const x = by.get(k) || { type: r.type, currency: r.currency, balance: money.dec(0) };
    x.balance = x.balance.add(r.balance); by.set(k, x);
  }
  const by_currency = [];
  for (const c of common.CURRENCIES) {
    const cash = by.get(`cash:${c}`)?.balance || money.dec(0);
    const bank = by.get(`bank:${c}`)?.balance || money.dec(0);
    const total = cash.add(bank);
    const rate = rates[c];
    by_currency.push({ currency: c, cash: cash.toFixed(2), bank: bank.toFixed(2), total: total.toFixed(2), rate, value_thb: rate ? money.toBase(total, c, rate) : null });
  }
  return { date: asOf, rows, by_currency, value_thb: by_currency.reduce((a, x) => a + (x.value_thb || 0), 0), missing_rate: by_currency.some((x) => x.rate === null && x.total !== '0.00') };
}

async function unsetOtherDefaults(a, t) {
  await FinancialAccount.update({ is_default: false }, { where: { type: a.type, currency: a.currency, id: { [Op.ne]: a.id } }, transaction: t });
}

function create(data, user) {
  return tx(null, async (t) => {
    const code = String(data.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,20}$/.test(code)) throw bad('INVALID_VALUE', 'code must be 2-20 chars A-Z 0-9 _ -', { field: 'code' });
    if (await FinancialAccount.findOne({ where: { code }, transaction: t })) throw conflict('DUPLICATE_CODE', `Account ${code} exists`, { field: 'code' });
    const name = String(data.name || '').trim();
    if (!name) throw bad('REQUIRED', 'name is required', { field: 'name' });
    const type = common.oneOf(data.type, TYPES, 'type');
    const currency = common.oneOf(data.currency, common.CURRENCIES, 'currency');
    const a = await FinancialAccount.create({
      code, name, type, currency, is_default: !!data.is_default, is_active: true,
      opening_balance: openingFor(data.opening_balance, currency), opening_date: data.opening_date ? money.dateOnly(data.opening_date, 'opening_date') : null,
      bank_name: data.bank_name || null, account_no: data.account_no || null, note: data.note || null, user_id: user.id,
    }, { transaction: t });
    if (a.is_default) await unsetOtherDefaults(a, t);
    await common.audit(user, 'create', 'financial_account', a.id, { code, type, currency, opening_balance: a.opening_balance, opening_date: a.opening_date }, t);
    return a.id;
  });
}

/** แก้บัญชี: ประเภทและสกุลแก้ไม่ได้ (รายการเดิมผูกอยู่) · ยอดยกมาแก้ได้และบันทึกค่าเดิม→ใหม่ใน audit log */
function update(id, data, user) {
  return tx(null, async (t) => {
    const a = await FinancialAccount.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!a) throw notFound('Account');
    if ((data.type && data.type !== a.type) || (data.currency && data.currency !== a.currency)) {
      throw conflict('ACCOUNT_LOCKED_FIELDS', 'type and currency cannot be changed');
    }
    const patch = {};
    if (data.name !== undefined) { patch.name = String(data.name || '').trim(); if (!patch.name) throw bad('REQUIRED', 'name is required', { field: 'name' }); }
    for (const k of ['bank_name', 'account_no', 'note']) if (data[k] !== undefined) patch[k] = data[k] || null;
    if (data.opening_balance !== undefined) patch.opening_balance = openingFor(data.opening_balance, a.currency);
    if (data.opening_date !== undefined) patch.opening_date = data.opening_date ? money.dateOnly(data.opening_date, 'opening_date') : null;
    if (data.is_active !== undefined) patch.is_active = !!data.is_active;
    if (data.is_default !== undefined) patch.is_default = !!data.is_default;
    const next = { is_active: patch.is_active ?? a.is_active, is_default: patch.is_default ?? a.is_default };
    if (next.is_default && !next.is_active) throw conflict('ACCOUNT_IS_DEFAULT', 'Default account cannot be inactive; set another default first');
    if (a.is_default && patch.is_default === false) throw conflict('ACCOUNT_IS_DEFAULT', 'Set another account as default instead');
    const before = {};
    for (const k of Object.keys(patch)) before[k] = a[k];
    await a.update(patch, { transaction: t });
    // กฎ F9 (audit MED-1): แก้ยอดยกมา/วันเริ่มแล้วยอดต้องไม่ติดลบ เช่น ยกมา 100 ใช้ไป 80 → แก้เป็น 0 ไม่ได้ (ขาด 80)
    if (patch.opening_balance !== undefined || patch.opening_date !== undefined) await common.assertFunds(a.id, t);
    if (patch.is_default) await unsetOtherDefaults(a, t);
    await common.audit(user, 'update', 'financial_account', a.id, { code: a.code, before, after: patch }, t);
    return a.id;
  });
}

/** รายการเดินบัญชีพร้อมยอดคงเหลือสะสม (สกุลของบัญชี) ช่วงวันที่ from–to (ค่าเริ่มต้น ต้นเดือนนี้–วันนี้) */
async function statement(id, query = {}) {
  const a = await FinancialAccount.findByPk(id);
  if (!a) throw notFound('Account');
  const today = money.today();
  let from = query.from ? money.dateOnly(query.from) : `${today.slice(0, 8)}01`;
  const to = query.to ? money.dateOnly(query.to) : today;
  if (a.opening_date && from < a.opening_date) from = a.opening_date;
  const prior = (await movementSums({ before: from })).get(a.id);
  const opening = money.dec(a.opening_balance).add(prior ? prior.in.minus(prior.out) : 0);
  const txns = await CashTransaction.findAll({
    where: { account_id: a.id, voided: false, txn_date: { [Op.between]: [from, to] } },
    include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }],
    order: [['txn_date', 'ASC'], ['id', 'ASC']],
  });
  let run = opening;
  const rows = txns.map((x) => {
    run = x.direction === 'in' ? run.add(x.amount) : run.minus(x.amount);
    return { ...x.toJSON(), balance: run.toFixed(2) };
  });
  const sum = (d) => txns.filter((x) => x.direction === d).reduce((s, x) => s.add(x.amount), money.dec(0)).toFixed(2);
  return { account: a, from, to, opening: opening.toFixed(2), in_amount: sum('in'), out_amount: sum('out'), closing: run.toFixed(2), rows };
}

/**
 * ปิดยอดประจำวัน: ทุกบัญชีเงิน ยอดต้นวัน + เข้า − ออก = ยอดปลายวัน (สกุลของบัญชี ไม่รวมข้ามสกุล)
 * แยกเข้า/ออกตามประเภท (ขาย, ทอน, คืนเงิน, จ่าย supplier, ค่าใช้จ่าย, โอนระหว่างบัญชี ...) ให้เทียบกับเงินที่นับได้จริง
 * บัญชีที่ opening_date หลังวันนั้น = ยังไม่เริ่มใช้ (not_started) · รายการที่ยกเลิกไม่นับ แต่แสดงจำนวนไว้ตรวจ
 * เช่น ลิ้นชักกีบ ต้นวัน 2,000,000 + ขาย 6,150,000 − ทอน 150,000 = ปลายวัน 8,000,000
 */
async function dailyClose(query = {}) {
  const date = query.date ? money.dateOnly(query.date) : money.today();
  const prior = await movementSums({ before: date });
  const rows = await sequelize.query(`
    SELECT ct.account_id, ct.direction, ct.source, COUNT(*) AS cnt, SUM(ct.amount) AS amount
    FROM cash_transactions ct JOIN financial_accounts a ON a.id = ct.account_id
    WHERE ct.voided = 0 AND ct.txn_date = :date AND (a.opening_date IS NULL OR ct.txn_date >= a.opening_date)
    GROUP BY ct.account_id, ct.direction, ct.source`, { replacements: { date }, ...SELECT });
  const [voided] = await sequelize.query('SELECT COUNT(*) AS c FROM cash_transactions WHERE voided = 1 AND txn_date = :date', { replacements: { date }, ...SELECT });
  const [noAccount] = await sequelize.query('SELECT COUNT(*) AS c FROM cash_transactions WHERE voided = 0 AND account_id IS NULL AND txn_date = :date', { replacements: { date }, ...SELECT });
  const accounts = await FinancialAccount.findAll({ order: [['type', 'ASC'], ['currency', 'ASC'], ['code', 'ASC']] });
  const out = [];
  for (const a of accounts) {
    const mine = rows.filter((r) => r.account_id === a.id);
    const notStarted = !!a.opening_date && date < a.opening_date;
    if (!a.is_active && !mine.length) continue;
    const p = prior.get(a.id);
    const opening = notStarted ? money.dec(0) : money.dec(a.opening_balance).add(p ? p.in.minus(p.out) : 0);
    const sumDir = (d) => mine.filter((r) => r.direction === d).reduce((s, r) => s.add(r.amount), money.dec(0));
    const inAmt = sumDir('in');
    const outAmt = sumDir('out');
    out.push({
      id: a.id, code: a.code, name: a.name, type: a.type, currency: a.currency, not_started: notStarted,
      opening: opening.toFixed(2), in_amount: inAmt.toFixed(2), out_amount: outAmt.toFixed(2), closing: opening.add(inAmt).minus(outAmt).toFixed(2),
      count: mine.reduce((s, r) => s + Number(r.cnt), 0),
      lines: mine.map((r) => ({ direction: r.direction, source: r.source, count: Number(r.cnt), amount: money.dec(r.amount).toFixed(2) }))
        .sort((x, y) => (x.direction === y.direction ? x.source.localeCompare(y.source) : x.direction === 'in' ? -1 : 1)),
    });
  }
  const by_currency = [];
  for (const c of common.CURRENCIES) {
    const list = out.filter((r) => r.currency === c);
    if (!list.length) continue;
    const s = (k, type) => list.filter((r) => !type || r.type === type).reduce((x, r) => x.add(r[k]), money.dec(0)).toFixed(2);
    by_currency.push({ currency: c, opening: s('opening'), in_amount: s('in_amount'), out_amount: s('out_amount'), closing: s('closing'), cash_closing: s('closing', 'cash'), bank_closing: s('closing', 'bank') });
  }
  // ยอดที่นับได้จริง (แถวล่าสุดของวันนั้นต่อบัญชี) · changed_after = ยอดระบบตอนนี้ไม่เท่ากับตอนนับ (มีรายการเพิ่ม/ยกเลิกหลังนับ)
  const counts = await CashCount.findAll({
    where: { count_date: date }, order: [['id', 'DESC']], include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }],
  });
  for (const r of out) {
    const c = counts.find((x) => x.account_id === r.id);
    r.count = c ? {
      id: c.id, counted: c.counted_amount, system: c.system_amount, difference: c.difference, note: c.note,
      by: c.user?.full_name || null, at: c.createdAt || c.get('created_at'), changed_after: money.dec(c.system_amount).cmp(r.closing) !== 0, times: counts.filter((x) => x.account_id === r.id).length,
    } : null;
  }
  return { date, rows: out, by_currency, voided_count: Number(voided.c), unassigned_count: Number(noAccount.c) };
}

/**
 * บันทึกยอดที่นับได้จริงของบัญชีในวันนั้น (กฎ C21): เก็บยอดระบบ ณ ตอนนับ + ส่วนต่าง ไม่ลง ledger
 * เช่น ลิ้นชักกีบ ระบบ 16,593,000 นับได้ 16,590,000 → ส่วนต่าง −3,000 (ขาด)
 */
async function createCount(data, user) {
  const account = await FinancialAccount.findByPk(money.int(data.account_id, 'account_id', 1));
  if (!account) throw bad('INVALID_ACCOUNT', 'Account not found', { field: 'account_id' });
  const date = data.date ? money.dateOnly(data.date) : money.today();
  if (date > money.today()) throw bad('INVALID_DATE', 'Cannot count a future date', { field: 'date' });
  if (account.opening_date && date < account.opening_date) throw bad('INVALID_DATE', 'Account was not started on that date', { field: 'date' });
  const counted = account.currency === 'LAK' ? `${money.int(data.counted, 'counted', 0)}.00` : money.amount(data.counted, 'counted', { allowZero: true });
  const note = data.note == null ? null : String(data.note).trim().slice(0, 255) || null;
  return tx(null, async (t) => {
    const dc = await dailyClose({ date });
    const row = dc.rows.find((r) => r.id === account.id);
    const system = money.dec(row ? row.closing : account.opening_balance);
    const difference = money.dec(counted).minus(system);
    const c = await CashCount.create({
      count_date: date, account_id: account.id, currency: account.currency,
      system_amount: system.toFixed(2), counted_amount: counted, difference: difference.toFixed(2), note, user_id: user.id,
    }, { transaction: t });
    await common.audit(user, 'create', 'cash_count', c.id, { code: account.code, date, counted, system: system.toFixed(2), difference: difference.toFixed(2), currency: account.currency, note }, t);
    return c;
  });
}

/**
 * โอนเงินระหว่างบัญชี: ฝาก (เงินสด→ธนาคาร), ถอน (ธนาคาร→เงินสด), โอนสกุลเดียวกัน, แลกเงินข้ามสกุล
 * สกุลเดียวกัน → ยอดเข้า = ยอดออก · ต่างสกุล → กรอกยอดที่ได้รับจริงทั้งสองฝั่ง (เรตแลกจริง = ยอดสองฝั่ง)
 * ยอดบาทแต่ละขาใช้เรตร้าน ณ วันนั้น ส่วนต่าง (fx_diff_thb) = กำไร/ขาดทุนจากการแลกเทียบเรตร้าน
 * เช่น แลก 6,150,000 กีบ ได้ 10,000 บาท ที่เรตร้าน 615: ออก 1,000,000 สตางค์ เข้า 1,000,000 สตางค์ ส่วนต่าง 0
 *      ถ้าได้ 9,900 บาท: เข้า 990,000 ส่วนต่าง −10,000 สตางค์ (ขาดทุน 100 บาท)
 * ยอดออกต้องไม่เกินยอดคงเหลือของบัญชีต้นทาง (ล็อกแถวบัญชีกันโอนพร้อมกัน)
 */
async function createTransfer(data, user) {
  const ref = clientRef(data.client_ref);
  if (ref) { const prev = await AccountTransfer.findOne({ where: { client_ref: ref } }); if (prev) return prev.id; }
  try {
    return await tx(null, async (t) => {
      const fromId = Number(data.from_account_id); const toId = Number(data.to_account_id);
      if (!fromId || !toId) throw bad('REQUIRED', 'from_account_id and to_account_id are required');
      if (fromId === toId) throw bad('SAME_ACCOUNT', 'Choose two different accounts');
      const locked = await FinancialAccount.findAll({ where: { id: [fromId, toId] }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
      const from = locked.find((x) => x.id === fromId); const to = locked.find((x) => x.id === toId);
      if (!from || !to) throw bad('INVALID_ACCOUNT', 'Account not found');
      for (const a of [from, to]) if (!a.is_active) throw conflict('ACCOUNT_INACTIVE', `Account ${a.code} is inactive`, { account: a.code });
      const transfer_date = common.docDate(data.transfer_date, user, 'transfer_date');
      const from_amount = amountFor(data.from_amount, from.currency, 'from_amount');
      let to_amount;
      if (from.currency === to.currency) {
        to_amount = from_amount;
        if (data.to_amount != null && data.to_amount !== '' && !money.dec(data.to_amount).eq(from_amount)) {
          throw bad('AMOUNT_MISMATCH', 'Same-currency transfer: to_amount must equal from_amount', { field: 'to_amount' });
        }
      } else {
        to_amount = amountFor(data.to_amount, to.currency, 'to_amount');
      }
      const available = await balanceOf(from, t);
      if (available.lt(from_amount)) throw conflict('INSUFFICIENT_BALANCE', `${from.code} has ${available.toFixed(2)} ${from.currency}`, { account: from.code, balance: available.toFixed(2) });
      const fr = await common.shopRateRow(from.currency, transfer_date, t);
      const tr = await common.shopRateRow(to.currency, transfer_date, t);
      const from_amount_thb = money.toBase(from_amount, from.currency, fr.rate);
      const to_amount_thb = money.toBase(to_amount, to.currency, tr.rate);
      const fx_diff_thb = from.currency === to.currency ? 0 : to_amount_thb - from_amount_thb;
      const number = await common.nextNumber('TF', t);
      const x = await AccountTransfer.create({
        number, transfer_date, from_account_id: from.id, to_account_id: to.id,
        from_currency: from.currency, from_amount, from_rate: fr.rate, from_amount_thb,
        to_currency: to.currency, to_amount, to_rate: tr.rate, to_amount_thb: from.currency === to.currency ? from_amount_thb : to_amount_thb,
        fx_diff_thb, note: data.note || null, user_id: user.id, client_ref: ref,
      }, { transaction: t });
      const base = { txn_date: transfer_date, source: 'transfer', ref_type: 'account_transfer', ref_id: x.id, ref_no: number, user_id: user.id };
      await common.cash({ ...base, direction: 'out', account_id: from.id, method: methodOf(from), currency: from.currency, amount: from_amount, exchange_rate: fr.rate, amount_thb: from_amount_thb }, t);
      await common.cash({ ...base, direction: 'in', account_id: to.id, method: methodOf(to), currency: to.currency, amount: to_amount, exchange_rate: tr.rate, amount_thb: x.to_amount_thb }, t);
      await common.audit(user, 'create', 'account_transfer', x.id, { number, from: from.code, to: to.code, from_amount, to_amount, fx_diff_thb }, t);
      return x.id;
    });
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError' && ref) { const prev = await AccountTransfer.findOne({ where: { client_ref: ref } }); if (prev) return prev.id; }
    throw e;
  }
}

function voidTransfer(id, data, user) {
  return tx(null, async (t) => {
    const x = await AccountTransfer.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!x) throw notFound('Transfer');
    if (x.status === 'void') throw conflict('ALREADY_VOID', 'Transfer already void');
    await x.update({ status: 'void', voided_by: user.id, void_reason: data?.reason || null }, { transaction: t });
    await common.voidCash('account_transfer', x.id, t);
    await common.audit(user, 'void', 'account_transfer', x.id, { number: x.number, reason: data?.reason || null }, t);
    return x.id;
  });
}

async function listTransfers(query = {}) {
  const { limit, offset, page } = common.paging(query);
  const where = {};
  if (query.from || query.to) {
    where.transfer_date = {};
    if (query.from) where.transfer_date[Op.gte] = money.dateOnly(query.from);
    if (query.to) where.transfer_date[Op.lte] = money.dateOnly(query.to);
  }
  if (query.account_id) where[Op.or] = [{ from_account_id: query.account_id }, { to_account_id: query.account_id }];
  const { rows, count } = await AccountTransfer.findAndCountAll({
    where, limit, offset, order: [['transfer_date', 'DESC'], ['id', 'DESC']],
    include: [
      { model: FinancialAccount, as: 'from_account', attributes: ['id', 'code', 'name', 'type', 'currency'] },
      { model: FinancialAccount, as: 'to_account', attributes: ['id', 'code', 'name', 'type', 'currency'] },
      { model: User, as: 'user', attributes: ['id', 'full_name'] },
    ],
  });
  return { rows, count, page, limit };
}

module.exports = { movementSums, options, setQr, list, create, update, statement, dailyClose, createCount, createTransfer, voidTransfer, listTransfers, balanceOf };
