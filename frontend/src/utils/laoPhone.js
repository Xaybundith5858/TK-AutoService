// เบอร์โทรลาว (กฎ C65) — ตรงกับ backend/src/utils/laoPhone.js
// 020 + 8 ตัวเลข หรือ 030 + 7 ตัวเลข · เก็บแบบตัวเลขล้วนมี 0 นำหน้า (02055887789) · แสดง +856 020 5588 7789
/** ตัวเลขหลัง +856 0 (เช่น 2055887789) จากอะไรก็ได้ที่พิมพ์/วางมา */
export function laoPhoneDigits(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('856')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return d;
}
/** ความยาวที่ถูกต้องตามตัวนำ: 20 → 10 หลัก, 30 → 9 หลัก */
export const laoPhoneLen = (d) => (d.startsWith('30') ? 9 : 10);
/** null = ว่าง · '0…' = ถูกต้อง (ค่าที่เก็บ) · undefined = ไม่ถูก */
export function normalizeLaoPhone(raw) {
  const d = laoPhoneDigits(raw);
  if (!d) return null;
  return /^20\d{8}$/.test(d) || /^30\d{7}$/.test(d) ? `0${d}` : undefined;
}
export const isLaoPhone = (raw) => normalizeLaoPhone(raw) !== undefined;
/** จัดกลุ่มขณะพิมพ์: 20 5588 7789 / 30 558 7789 */
export function groupLaoPhone(d) {
  if (d.startsWith('30')) return [d.slice(0, 2), d.slice(2, 5), d.slice(5, 9)].filter(Boolean).join(' ');
  return [d.slice(0, 2), d.slice(2, 6), d.slice(6, 10)].filter(Boolean).join(' ');
}
/** แสดงผล: +856 020 5588 7789 · เบอร์เก่าที่ไม่ตรงรูปแบบ = แสดงตามเดิม */
export function formatLaoPhone(raw) {
  const ok = normalizeLaoPhone(raw);
  if (!ok) return raw || '';
  const [a, ...rest] = groupLaoPhone(ok.slice(1)).split(' ');
  return `+856 0${a} ${rest.join(' ')}`;
}
