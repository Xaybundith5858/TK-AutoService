// ค่าตั้งอุปกรณ์หน้าร้าน (backend/src/config/hardware.js) → ค่าที่หน้าจอใช้
// หน้าจอไม่ตัดสินใจเอง: อ่านจากค่าตั้งเท่านั้น ค่าตั้งต้นเท่ากับพฤติกรรมเดิม
/** พื้นที่พิมพ์จริงของกระดาษแต่ละขนาด (มม.) */
const PRINT_WIDTH = { 80: 72, 58: 48 };

export function hwConfig(settings = {}) {
  const a4 = settings.receipt_paper_mm === 'a4'; // กฎ D51: ใบเสร็จขายพิมพ์เป็น A4
  const paper = Number(settings.receipt_paper_mm) === 58 ? 58 : 80;
  return {
    a4,
    autoPrint: settings.receipt_print_mode === 'auto',
    paperMm: paper,
    printWidthMm: PRINT_WIDTH[paper],
    receiptLocale: ['lo', 'th', 'en'].includes(settings.receipt_language) ? settings.receipt_language : null, // null = ภาษาที่ใช้อยู่
    showFx: settings.receipt_show_fx !== 'false',
    showAccount: settings.display_show_account !== 'false',
    doneSeconds: ['20', '60', '0'].includes(String(settings.display_done_seconds)) ? Number(settings.display_done_seconds) : 20,
  };
}
