// เงินฐาน THB เป็น "สตางค์" จำนวนเต็มเสมอ (กฎ E1) การคูณ/หารที่มีทศนิยมทำผ่าน decimal.js เท่านั้น
const Decimal = require('decimal.js');
const { bad } = require('./errors');

const HALF_UP = Decimal.ROUND_HALF_UP;

// ข้อความตัวเลขฐานสิบเท่านั้น — กัน "0x10", "1e3", "Infinity" ที่ Number()/Decimal แปลงได้ (audit LOW-1)
const INT_RE = /^\s*-?\d+\s*$/;
const DEC_RE = /^\s*-?\d+(\.\d+)?\s*$/;

/** จำนวนเต็ม >= min (ใช้กับยอดสตางค์และจำนวนสินค้า) */
function int(v, name, min = 0, max = 1e12) {
  const n = typeof v === 'string' && INT_RE.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > max) {
    throw bad('INVALID_NUMBER', `${name} must be an integer between ${min} and ${max}`, { field: name });
  }
  return n;
}

/** ยอดสกุลต่างประเทศ ทศนิยมไม่เกิน 2 ตำแหน่ง คืนเป็น string */
function amount(v, name, { allowZero = false } = {}) {
  if (typeof v === 'string' && !DEC_RE.test(v)) throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name });
  let d;
  try { d = new Decimal(v); } catch { throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name }); }
  if (!d.isFinite() || d.isNegative() || (!allowZero && d.isZero()) || d.decimalPlaces() > 2 || d.gt(1e12)) {
    throw bad('INVALID_NUMBER', `${name} must be a positive amount with max 2 decimals`, { field: name });
  }
  return d.toFixed(2);
}

function rate(v, name = 'exchange_rate') {
  if (typeof v === 'string' && !DEC_RE.test(v)) throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name });
  let d;
  try { d = new Decimal(v); } catch { throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name }); }
  if (!d.isFinite() || d.lte(0) || d.gt(1e9)) throw bad('INVALID_NUMBER', `${name} must be > 0`, { field: name });
  return d.toDecimalPlaces(6).toString();
}

// ทิศทางเรต (กฎ E4): LAK เรต = กีบต่อ 1 บาท (600) · USD เรต = บาทต่อ 1 ดอลลาร์ (33.50)
const RATE_MODE = { THB: 'base', LAK: 'per_base', USD: 'to_base' };
const DECIMALS = { THB: 2, LAK: 0, USD: 2 };

/** มูลค่าเป็นบาท (Decimal ไม่ปัด) ของยอดสกุล currency */
function baseExact(amt, currency, r) {
  const a = new Decimal(amt);
  const mode = RATE_MODE[currency];
  if (mode === 'base') return a;
  if (mode === 'per_base') return a.div(r);
  if (mode === 'to_base') return a.mul(r);
  throw bad('INVALID_CURRENCY', `Unknown currency ${currency}`);
}

/** ยอดสกุลอื่น → สตางค์ ปัดครึ่งขึ้น เช่น 6,000,000 LAK ÷ 600 = 1,000,000 สตางค์ */
const toBase = (amt, currency, r) => baseExact(amt, currency, r).mul(100).toDecimalPlaces(0, HALF_UP).toNumber();

/** สตางค์ → ยอดสกุล currency (Decimal ไม่ปัด) */
function fromBase(satang, currency, r) {
  const thbAmt = new Decimal(satang).div(100);
  const mode = RATE_MODE[currency];
  if (mode === 'base') return thbAmt;
  if (mode === 'per_base') return thbAmt.mul(r);
  if (mode === 'to_base') return thbAmt.div(r);
  throw bad('INVALID_CURRENCY', `Unknown currency ${currency}`);
}

/** ปัดขึ้น/ลงเป็นทวีคูณของ step แล้วคืน string ตามจำนวนทศนิยมของสกุล */
const toStep = (d, step, currency, up) => {
  const s = new Decimal(step);
  const q = d.div(s);
  return (up ? q.ceil() : q.floor()).mul(s).toFixed(DECIMALS[currency] ?? 2);
};

/** ยอดที่ลูกค้าต้องจ่ายในสกุลนั้น: ปัดขึ้นเป็นทวีคูณ due_step (ไม่ทำให้ร้านขาด) */
const dueIn = (satang, currency, r, step) => toStep(fromBase(satang, currency, r), step, currency, true);

/** ยอดเงินทอนสูงสุดในสกุลนั้นที่มูลค่าไม่เกิน satang: ปัดลงเป็นทวีคูณ change_step */
function changeIn(satang, currency, r, step) {
  let amt = new Decimal(toStep(fromBase(satang, currency, r), step, currency, false));
  while (amt.gt(0) && toBase(amt, currency, r) > satang) amt = amt.minus(step); // กันปัดครึ่งขึ้นแล้วเกิน
  // ยอดที่ปัดเป็นสตางค์แล้วเท่ากันพอดีก็ทอนได้ เช่น รับ 3,500,000 กีบ บิล 3,420,000 → ทอน 80,000 (ไม่ใช่ 79,000)
  while (toBase(amt.plus(step), currency, r) <= satang) amt = amt.plus(step);
  return amt.toFixed(DECIMALS[currency] ?? 2);
}

/** สตางค์ → "5700.00" */
const thbStr = (satang) => new Decimal(satang).div(100).toFixed(2);

/** round_half_up(a × b / c) เป็นจำนวนเต็ม */
const mulDiv = (a, b, c) => new Decimal(a).mul(b).div(c).toDecimalPlaces(0, HALF_UP).toNumber();

/** แบ่งยอดเต็ม total ตามน้ำหนัก ผลรวมเท่ากับ total พอดี (เศษให้ตัวที่เศษมากสุด) */
function allocate(total, weights) {
  const ws = weights.map((w) => new Decimal(w));
  const sum = ws.reduce((a, b) => a.add(b), new Decimal(0));
  if (sum.isZero()) return weights.map(() => 0);
  const exact = ws.map((w) => new Decimal(total).mul(w).div(sum));
  const out = exact.map((e) => e.floor().toNumber());
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({ i, frac: e.minus(e.floor()) }))
    .sort((a, b) => b.frac.cmp(a.frac) || a.i - b.i);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest -= 1) out[order[k].i] += 1;
  return out;
}

/** VAT ที่รวมอยู่ในยอด: round(total × rate / (100 + rate)) */
const vatIncluded = (total, ratePct) => mulDiv(total, ratePct, new Decimal(100).add(ratePct));

const dec = (v) => new Decimal(v);

/** วันที่ปัจจุบันตามเวลาลาว (+07:00) รูปแบบ YYYY-MM-DD */
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

function dateOnly(v, name = 'date') {
  if (v == null || v === '') return today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(v))) {
    throw bad('INVALID_DATE', `${name} must be YYYY-MM-DD`, { field: name });
  }
  return String(v);
}

module.exports = { int, amount, rate, RATE_MODE, DECIMALS, toBase, fromBase, dueIn, changeIn, thbStr, mulDiv, allocate, vatIncluded, dec, today, dateOnly };
