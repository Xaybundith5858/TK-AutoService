// แผนทอนเงิน (สูตรเดียวกับ server payInner ใน backend/src/services/salesService.js)
// ใช้ทั้งหน้าขายและหน้าต่างแบ่งจ่าย ให้ข้อความ "เงินทอน / เศษไม่ทอน" ตรงกันทุกที่ — แสดงผลเท่านั้น ค่าจริงคิดที่ server
import D from './decimal';
import { cur } from './format';

/**
 * @param {object} app  store (rates, stepOf)
 * @param {number} overSatang  ยอดรับเกิน (สตางค์)
 * @param {string} c  สกุลที่อยากทอน (THB/LAK/USD) — ไม่พอให้ทอนต่อเป็น LAK
 * @returns {{ outs: Array<{c:string,v:string,base:number}>, rounding: number, change: number, text: string }}
 */
/** สกุลเงินทอนตั้งต้น = สกุลที่ลูกค้าจ่ายเงินสด (บรรทัดเงินสดแรกที่มียอด) — ไม่มีเงินสดก็ไม่มีทอน ใช้ THB (กฎ D40) */
export const payCurrency = (lines) => (lines || []).find((l) => l.method === 'cash' && l.amount)?.currency || 'THB';

export function changePlan(app, overSatang, c) {
  const rateOf = (x) => (x === 'THB' ? '1' : app.rates[x]);
  const outs = [];
  let rest = overSatang;
  for (const cc of c === 'LAK' ? ['LAK'] : [c, 'LAK']) {
    if (rest <= 0 || !(cc === 'THB' || app.rates[cc])) break;
    const amt = D.changeIn(rest, cc, rateOf(cc), app.stepOf(cc, 'change'));
    if (Number(amt) <= 0) continue;
    const v = D.toBase(amt, cc, rateOf(cc));
    outs.push({ c: cc, v: amt, base: v });
    rest -= v;
  }
  return { outs, rounding: rest, change: overSatang - rest, text: outs.map((o) => cur(o.v, o.c)).join(' + ') };
}
