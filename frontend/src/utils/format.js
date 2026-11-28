const nf = new Intl.NumberFormat('en-US');
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** หน่วยย่อย (สตางค์/เซนต์) จำนวนเต็ม → "5,700.00" ไม่ผ่าน float */
function fmtCents(v) {
  const n = BigInt(Math.trunc(Number(v)));
  const neg = n < 0n;
  const a = neg ? -n : n;
  return `${neg ? '-' : ''}${nf.format(a / 100n)}.${String(a % 100n).padStart(2, '0')}`;
}
/** เงินฐาน THB (API ส่งเป็นสตางค์: ฟิลด์ _thb, ราคา, ต้นทุน, วงเงิน) → 5,700.00 */
// ยอดที่ถูกซ่อนตามสิทธิ์ (undefined) แล้วนำมาลบกัน = NaN → แสดง "–" แทนหน้าพัง (BigInt(NaN) throw)
const blank = (v) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v));
export const thb = (v) => (blank(v) ? '–' : fmtCents(v));
/** กีบจำนวนเต็ม → 1,500,000 */
export const lak = (v) => (v === null || v === undefined || v === '' ? '–' : nf.format(Number(v)));
/** ยอดในหน่วยย่อยของสกุล (รายงาน 3 สกุล): THB/USD เป็นสตางค์/เซนต์, LAK เป็นกีบ */
export const minor = (v, currency) => (blank(v) ? '–' : currency === 'LAK' ? nf.format(Number(v)) : fmtCents(v));
/** สัญลักษณ์สกุล */
export const SYMBOL = { THB: '฿', LAK: '₭', USD: '$' };
/** เรตแสดงแบบที่ร้านคุ้น (กฎ E4): 1 THB = 600 LAK · 1 USD = 33.50 THB */
export const rateLabel = (currency, rate) => {
  if (!rate) return '';
  if (currency === 'LAK') return `1 THB = ${nf.format(Number(rate))} LAK`;
  if (currency === 'USD') return `1 USD = ${nf2.format(Number(rate))} THB`;
  return '';
};
/** หน่วยของช่องกรอกเรต: เรต LAK = กีบต่อ 1 บาท, เรต USD = บาทต่อ 1 ดอลลาร์ */
export const rateUnit = (currency) => (currency === 'LAK' ? 'LAK / 1 THB' : currency === 'USD' ? 'THB / 1 USD' : '');
/** ยอดตามสกุล: LAK ไม่มีทศนิยม, สกุลอื่น 2 ตำแหน่ง */
export const cur = (v, currency) => (v === null || v === undefined ? '–' : `${currency === 'LAK' ? nf.format(Number(v)) : nf2.format(Number(v))} ${currency}`);
export const num = (v) => (v === null || v === undefined ? '–' : nf.format(Number(v)));
const shift = (v) => new Date(new Date(v).getTime() + 7 * 3600 * 1000).toISOString();
export const date = (v) => {
  if (!v) return '–';
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : shift(s).slice(0, 10);
  return d.split('-').reverse().join('/');
};
export const dateTime = (v) => {
  if (!v) return '–';
  const iso = shift(v);
  return `${iso.slice(0, 10).split('-').reverse().join('/')} ${iso.slice(11, 16)}`;
};
/** ค่าใส่ <input type="datetime-local"> ตามเวลาลาว */
export const toLocalInput = (v) => (v ? shift(v).slice(0, 16) : '');
/** จาก datetime-local (เวลาลาว) → ISO พร้อม +07:00 */
export const fromLocalInput = (v) => (v ? `${v}:00+07:00` : null);
/** วันนี้ตามเวลาลาว YYYY-MM-DD */
export const today = () => shift(Date.now()).slice(0, 10);
export const monthStart = () => `${today().slice(0, 8)}01`;
/** ชื่อตามภาษา: name / name_th / name_en */
export const locName = (row, locale) => (row ? (locale === 'th' && row.name_th) || (locale === 'en' && row.name_en) || row.name : '');

/** รหัสอ้างอิงไม่ซ้ำต่อการกดรับเงิน 1 ครั้ง (server ใช้กันบันทึกซ้ำ กฎ E9) */
export const newRef = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
