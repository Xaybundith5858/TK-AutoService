// ราคาขาย: สินค้าตั้งราคาเป็น LAK หรือ THB (กฎ D12)
// THB → ราคา LAK = round_half_up(ราคา THB × เรตร้านของวันนั้น) คิดใหม่ทุกครั้งที่ขายและที่แสดงผล
// บัญชี, stock, กำไร ยังเก็บเป็น LAK จำนวนเต็มเหมือนเดิม; price_* ในฐานของสินค้า THB เป็นแค่ค่าตอนบันทึกล่าสุด
const money = require('../utils/money');
const common = require('./commonService');
const { bad } = require('../utils/errors');

const LEVELS = ['retail', 'wholesale', 'dealer'];
const PRICE_CURRENCIES = ['LAK', 'THB'];

async function rateOrNull(currency, date, t) {
  try { return await common.shopRate(currency, date, t); } catch (e) { if (e.code === 'RATE_NOT_SET') return null; throw e; }
}

const fxOf = (p, level) => (p[`fx_${level}`] != null && Number(p[`fx_${level}`]) > 0 ? String(p[`fx_${level}`]) : null);

/**
 * ราคาตามระดับลูกค้า (ระดับที่ไม่ได้ตั้ง → ใช้ราคาปลีก)
 * คืน { lak, fx } โดย fx = { currency, unit_price, rate } เมื่อสินค้าตั้งราคาเป็น THB
 */
async function listPrice(p, level, date, t) {
  if (p.price_currency !== 'THB') {
    const v = p[`price_${level}`];
    return { lak: v > 0 ? v : p.price_retail, fx: null };
  }
  const unit = fxOf(p, level) || fxOf(p, 'retail');
  if (!unit) return { lak: 0, fx: null };
  const rate = await common.shopRate('THB', date, t); // ไม่มีเรต → ขายไม่ได้ (RATE_NOT_SET)
  return { lak: money.toLak(unit, rate), fx: { currency: 'THB', unit_price: unit, rate } };
}

/** แสดงผล: คิด price_* ของสินค้า THB ใหม่ด้วยเรตวันนี้ (แก้ object ที่ส่งมา) */
async function refresh(list, t) {
  const items = list.filter((p) => p && p.price_currency === 'THB');
  if (!items.length) return list;
  const rate = await rateOrNull('THB', money.today(), t);
  for (const p of items) {
    p.fx_rate = rate;
    p.rate_missing = !rate;
    if (rate) for (const lv of LEVELS) { const fx = fxOf(p, lv); p[`price_${lv}`] = fx ? money.toLak(fx, rate) : 0; }
  }
  return list;
}

/**
 * ตรวจและเติมช่องราคาก่อนบันทึกสินค้า (row = ค่าที่จะบันทึก, prev = สินค้าเดิมถ้าแก้ไข)
 * THB: ต้องมีราคาปลีก THB, price_* LAK = ค่าแปลงด้วยเรตวันนี้ · LAK: ล้างราคา THB
 */
async function prepare(row, prev, t) {
  const currency = row.price_currency ?? prev?.price_currency ?? 'LAK';
  common.oneOf(currency, PRICE_CURRENCIES, 'price_currency');
  row.price_currency = currency;
  if (currency === 'LAK') {
    if (prev?.price_currency === 'THB' || row.fx_retail !== undefined) Object.assign(row, { fx_retail: null, fx_wholesale: null, fx_dealer: null });
    return row;
  }
  for (const lv of LEVELS) {
    const k = `fx_${lv}`;
    if (row[k] === undefined) continue;
    row[k] = row[k] === null || row[k] === '' ? null : money.amount(row[k], k, { allowZero: true });
  }
  const merged = { ...(prev ? prev.toJSON?.() ?? prev : {}), ...row };
  if (!fxOf(merged, 'retail')) throw bad('INVALID_NUMBER', 'fx_retail (THB retail price) is required', { field: 'fx_retail' });
  const rate = await common.shopRate('THB', money.today(), t);
  for (const lv of LEVELS) { const fx = fxOf(merged, lv); row[`price_${lv}`] = fx ? money.toLak(fx, rate) : 0; }
  return row;
}

module.exports = { LEVELS, PRICE_CURRENCIES, listPrice, refresh, prepare, rateOrNull };
