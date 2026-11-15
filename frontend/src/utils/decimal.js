// คำนวณเงินฝั่งหน้าจอด้วย BigInt (ไม่ใช้ float) — ใช้แสดงค่าประมาณเท่านั้น ค่าจริงคำนวณที่ server
const SCALE = 8n;
const POW = 10n ** SCALE;

function parse(v) {
  const s = String(v ?? '0').trim();
  const neg = s.startsWith('-');
  const [i, d = ''] = s.replace('-', '').split('.');
  const n = BigInt(i || '0') * POW + BigInt((d + '0'.repeat(Number(SCALE))).slice(0, Number(SCALE)) || '0');
  return neg ? -n : n;
}

/** round_half_up(amount × rate) เป็นจำนวนเต็ม LAK */
function toLak(amount, rate) {
  const p = parse(amount) * parse(rate); // scale 2×SCALE
  const unit = POW * POW;
  const q = (p + unit / 2n) / unit;
  return Number(q);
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

/** LAK → สกุลอื่น ปัดขึ้น 2 ตำแหน่ง (ยอดที่ลูกค้าต้องจ่าย เช่น 3,420,000 ÷ 21,500 = 159.07) */
function fromLakUp(lakInt, rate) {
  const r = parse(rate);
  if (r <= 0n) return null;
  const n = BigInt(lakInt) * POW * 100n;
  let c = n / r;
  if (c * r < n) c += 1n;
  return `${c / 100n}.${String(c % 100n).padStart(2, '0')}`;
}

/** จำนวนเต็มหน่วยสูงสุดของสกุลอื่นที่มูลค่า ≤ lakInt (ใช้ทอนเป็นบาท/ดอลลาร์) */
function wholeUnits(lakInt, rate) {
  const r = parse(rate);
  if (r <= 0n) return 0;
  let u = (BigInt(lakInt) * POW) / r;
  while (u > 0n && toLak(String(u), rate) > lakInt) u -= 1n;
  return Number(u);
}

/** "5700.5" → 570050 (เซนต์) */
const cents = (v) => Number(parse(v) / (POW / 100n));
const fromCents = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;

export default { toLak, mulQty, sub, fromLakUp, wholeUnits, cents, fromCents };
