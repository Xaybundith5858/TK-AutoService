const nf = new Intl.NumberFormat('en-US');
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** LAK จำนวนเต็ม → 1,500,000 */
export const lak = (v) => (v === null || v === undefined || v === '' ? '–' : nf.format(Number(v)));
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
