// คำนวณเงินฝั่งหน้าจอด้วย BigInt (ไม่ใช้ float) — สูตรเดียวกับ server (backend/src/utils/money.js) ใช้แสดงผล ค่าจริงคิดที่ server
// เงินฐาน = สตางค์จำนวนเต็ม · เรต (กฎ E4): LAK = กีบต่อ 1 บาท (600), USD = บาทต่อ 1 ดอลลาร์ (33.50)
const SCALE = 8n;
const POW = 10n ** SCALE;
const DECIMALS = { THB: 2, LAK: 0, USD: 2 };

function parse(v) {
  const s = String(v ?? '0').trim();
  const neg = s.startsWith('-');
  const [i, d = ''] = s.replace('-', '').split('.');
  const n = BigInt(i || '0') * POW + BigInt((d + '0'.repeat(Number(SCALE))).slice(0, Number(SCALE)) || '0');
  return neg ? -n : n;
}
/** round_half_up(n / d) สำหรับ BigInt */
function roundDiv(n, d) {
  const neg = (n < 0n) !== (d < 0n);
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const q = (a * 2n + b) / (2n * b);
  return neg ? -q : q;
}
/** ค่า scaled (×1e8) → string ตามทศนิยมของสกุล */
function show(x, currency) {
  const dec = DECIMALS[currency] ?? 2;
  const neg = x < 0n;
  const a = neg ? -x : x;
  const unit = 10n ** (SCALE - BigInt(dec));
  const v = a / unit;
  if (dec === 0) return `${neg ? '-' : ''}${v}`;
  const p = 10n ** BigInt(dec);
  return `${neg ? '-' : ''}${v / p}.${String(v % p).padStart(dec, '0')}`;
}

/** ยอดสกุลอื่น → สตางค์ (ปัดครึ่งขึ้น) */
function toBase(amount, currency, rate) {
  const a = parse(amount);
  if (currency === 'THB') return Number(roundDiv(a * 100n, POW));
  const r = parse(rate);
  if (r <= 0n) return null;
  if (currency === 'LAK') return Number(roundDiv(a * 100n, r));
  return Number(roundDiv(a * r * 100n, POW * POW)); // USD
}
/** สตางค์ → ยอดสกุลนั้น (scaled ×1e8, ปัดลง) */
function fromBaseScaled(satang, currency, rate) {
  const s = BigInt(satang) * (POW / 100n);
  if (currency === 'THB') return s;
  const r = parse(rate);
  if (currency === 'LAK') return (s * r) / POW;
  return (s * POW) / r; // USD
}
const stepOf = (step) => parse(step || '0.01');

/** ยอดที่ลูกค้าต้องจ่ายในสกุลนั้น ปัดขึ้นเป็นทวีคูณ due_step และรับประกันว่าแปลงกลับแล้วไม่ขาด */
function dueIn(satang, currency, rate, step) {
  if (currency !== 'THB' && !(parse(rate) > 0n)) return null;
  const st = stepOf(step);
  const x = fromBaseScaled(satang, currency, rate);
  let q = x / st; if (q * st < x) q += 1n;
  let amt = q * st;
  while (toBase(show(amt, currency), currency, rate) < satang) amt += st;
  return show(amt, currency);
}
/** เงินทอนสูงสุดในสกุลนั้นที่มูลค่าไม่เกิน satang (ปัดลงตาม change_step) — ตรงกับ server */
function changeIn(satang, currency, rate, step) {
  if (satang <= 0 || (currency !== 'THB' && !(parse(rate) > 0n))) return show(0n, currency);
  const st = stepOf(step);
  let amt = (fromBaseScaled(satang, currency, rate) / st) * st;
  while (amt > 0n && toBase(show(amt, currency), currency, rate) > satang) amt -= st;
  while (toBase(show(amt + st, currency), currency, rate) <= satang) amt += st;
  return show(amt, currency);
}

/** ยอดคืนเงิน: สตางค์ → ยอดสกุลนั้น ปัดครึ่งขึ้นตามทศนิยมของสกุล (ตรงกับ server refundInner) */
function refundIn(satang, currency, rate) {
  const s = BigInt(satang);
  if (currency === 'THB') return fromCents(s);
  const r = parse(rate);
  if (r <= 0n) return null;
  if (currency === 'LAK') return String(roundDiv(s * r, 100n * POW));
  return fromCents(roundDiv(s * POW, r)); // USD เซนต์
}
/** amount (ทศนิยม ≤ 2) × qty → string ทศนิยม 2 ตำแหน่ง */
function mulQty(amount, qty) {
  const c = (parse(amount) / (POW / 100n)) * BigInt(qty || 0);
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
/** a − b (ทศนิยม ≤ 2) → string */
function sub(a, b) {
  const c = (parse(a) - parse(b)) / (POW / 100n);
  const neg = c < 0n;
  const x = neg ? -c : c;
  return `${neg ? '-' : ''}${x / 100n}.${String(x % 100n).padStart(2, '0')}`;
}
/** "5700.5" → 570050 (สตางค์) */
const cents = (v) => Number(parse(v) / (POW / 100n));
/** 570050 → "5700.50" */
const fromCents = (c) => { const n = BigInt(c); const neg = n < 0n; const a = neg ? -n : n; return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };

export default { DECIMALS, toBase, dueIn, changeIn, refundIn, mulQty, sub, cents, fromCents };
