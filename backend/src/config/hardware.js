// ค่าตั้งอุปกรณ์หน้าร้าน (แยกจาก business logic) — เปลี่ยนได้ที่หน้าตั้งค่า ไม่ต้องแก้โค้ด
// ค่าตั้งต้น = พฤติกรรมปัจจุบัน · `pending` = ข้อใน docs/HARDWARE_AUDIT.md "Pending Owner Decisions" ที่ยังรอเจ้าของ · `confirmed` = กฎที่เจ้าของยืนยันแล้ว (BUSINESS_RULES)
// เพิ่มตัวเลือกใหม่: เพิ่มใน options ที่นี่ + คำแปลใน frontend (hw.opt.*) — ไม่ต้องแก้ตาราง (เก็บในตาราง settings แบบ key/value)
const HW_SETTINGS = {
  receipt_print_mode: { options: ['button', 'auto'], default: 'button', pending: 'PD-4' }, // พิมพ์เมื่อกดปุ่ม / เปิดพิมพ์ทันทีหลังรับเงิน
  receipt_paper_mm: { options: ['80', '58'], default: '80', pending: 'PD-1' }, // ขนาดกระดาษตามรุ่นเครื่องพิมพ์
  receipt_language: { options: ['ui', 'lo', 'th', 'en'], default: 'ui', pending: 'PD-5' }, // ui = ภาษาที่พนักงานใช้อยู่
  receipt_show_fx: { options: ['true', 'false'], default: 'true', pending: 'PD-5' }, // แสดงยอดเทียบกีบ/ดอลลาร์ตามเรตของบิล
  display_show_account: { options: ['true', 'false'], default: 'true', confirmed: 'D48' }, // จอลูกค้าแสดงชื่อธนาคาร/เลขบัญชี + รูป QR ของบัญชี (ถ้าตั้งไว้) ตอนจ่ายโอน
  display_done_seconds: { options: ['20', '60', '0'], default: '20', confirmed: 'D49' }, // หน้าจอ "ຊຳລະສຳເລັດ" ค้างกี่วินาทีแล้วกลับหน้าต้อนรับ (0 = จนกดบิลใหม่)
};
const HW_KEYS = Object.keys(HW_SETTINGS);

/** ค่าจากตาราง settings → ค่าที่ใช้ได้ (ไม่มี/ผิด = ค่าตั้งต้น) */
function hwValues(raw) {
  const out = {};
  for (const [k, spec] of Object.entries(HW_SETTINGS)) {
    const v = raw[k] === undefined || raw[k] === null ? spec.default : String(raw[k]);
    out[k] = spec.options.includes(v) ? v : spec.default;
  }
  return out;
}

module.exports = { HW_SETTINGS, HW_KEYS, hwValues };
