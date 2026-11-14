// เงิน LAK เป็นจำนวนเต็มเสมอ การคูณ/หารที่มีทศนิยมทำผ่าน decimal.js เท่านั้น
const Decimal = require('decimal.js');
const { bad } = require('./errors');

const HALF_UP = Decimal.ROUND_HALF_UP;

/** จำนวนเต็ม >= min (ใช้กับ LAK และจำนวนสินค้า) */
function int(v, name, min = 0, max = 1e12) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > max) {
    throw bad('INVALID_NUMBER', `${name} must be an integer between ${min} and ${max}`, { field: name });
  }
  return n;
}

/** ยอดสกุลต่างประเทศ ทศนิยมไม่เกิน 2 ตำแหน่ง คืนเป็น string */
function amount(v, name, { allowZero = false } = {}) {
  let d;
  try { d = new Decimal(v); } catch { throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name }); }
  if (!d.isFinite() || d.isNegative() || (!allowZero && d.isZero()) || d.decimalPlaces() > 2 || d.gt(1e12)) {
    throw bad('INVALID_NUMBER', `${name} must be a positive amount with max 2 decimals`, { field: name });
  }
  return d.toFixed(2);
}

function rate(v, name = 'exchange_rate') {
  let d;
  try { d = new Decimal(v); } catch { throw bad('INVALID_NUMBER', `${name} is not a number`, { field: name }); }
  if (!d.isFinite() || d.lte(0) || d.gt(1e9)) throw bad('INVALID_NUMBER', `${name} must be > 0`, { field: name });
  return d.toDecimalPlaces(6).toString();
}

/** แปลงยอดสกุลอื่นเป็น LAK: round_half_up(amount × rate) */
const toLak = (amt, r) => new Decimal(amt).mul(r).toDecimalPlaces(0, HALF_UP).toNumber();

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

module.exports = { int, amount, rate, toLak, mulDiv, allocate, vatIncluded, dec, today, dateOnly };
