// เบอร์โทรลาว (กฎ C65): 020 + 8 ตัวเลข หรือ 030 + 7 ตัวเลข · เก็บแบบตัวเลขล้วนมี 0 นำหน้า เช่น 02055887789
// รับได้ทั้ง "20 5588 7789", "020-5588-7789", "+856 20 5588 7789", "856 030 5587789"
// คืนค่า: null = ว่าง · string = เบอร์ที่จัดรูปแล้ว · undefined = รูปแบบไม่ถูก
function normalizeLaoPhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('856')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^20\d{8}$/.test(d) || /^30\d{7}$/.test(d) ? `0${d}` : undefined;
}
module.exports = { normalizeLaoPhone };
