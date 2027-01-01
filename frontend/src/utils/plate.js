// ป้ายทะเบียนลาว (กฎ C68): อักษรลาว + เว้นวรรค 1 ช่อง + ตัวเลข เช่น ດຈ 0425 · พิมพ์ติดกัน ດຈ0425 ก็จัดให้
// รูปแบบอื่น (ป้ายต่างประเทศ, อักษรอังกฤษ) เก็บตามที่พิมพ์ แค่ตัดช่องว่างซ้ำ — ตรงกับ backend/src/utils/plate.js
export function formatPlate(raw) {
  const s = String(raw ?? '').trim().replace(/\s+/g, ' ');
  const m = s.match(/^([\u0E80-\u0EFF]+)\s*(\d+)$/);
  return m ? `${m[1]} ${m[2]}` : s;
}
