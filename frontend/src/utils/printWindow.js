// หน้าต่างที่เปิดมาเพื่อพิมพ์อย่างเดียว (ปุ่มพิมพ์ใบเสร็จจาก POS / งานซ่อม): ปิดตัวเองเมื่อพิมพ์เสร็จหรือกดปิด
// เบราว์เซอร์ปิดได้เฉพาะหน้าต่างที่สคริปต์/ลิงก์เปิดขึ้นมา — เปิดเองในแท็บปกติ window.close() ไม่มีผล หน้าเดิมยังอยู่ (ไม่ error)
import { onBeforeUnmount } from 'vue';

export function usePrintWindow() {
  let active = false;
  const close = () => { if (active) window.close(); };
  const onAfterPrint = () => close();
  window.addEventListener('afterprint', onAfterPrint);
  onBeforeUnmount(() => window.removeEventListener('afterprint', onAfterPrint));
  return {
    /** เรียกเมื่อหน้านี้ถูกเปิดมาเพื่อพิมพ์ (เช่น ?print=receipt, ?auto=1) */
    enable() { active = true; },
    close,
  };
}
