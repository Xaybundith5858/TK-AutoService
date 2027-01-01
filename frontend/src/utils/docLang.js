// ภาษาเอกสาร A4 (กฎ D53): ตั้งต้นจากค่าตั้ง "ภาษาใบเสร็จ" (ลาว) ไม่ขึ้นกับภาษาหน้าจอ · เลือกใหม่ได้ในหน้าต่างพิมพ์ (DocLangToggle)
// คิดตอนพิมพ์ ไม่ใช่ตอนเปิดหน้า: หน้าที่เปิดจากหน้าต่างอื่นอาจโหลดค่าตั้งเสร็จทีหลัง
// ใช้: const { docLang, docPick, dt } = useDocLang() → สร้างเอกสารด้วย dt() แทน t() และส่ง locale: docLang.value ให้ PrintDoc
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { hwConfig } from './hwConfig';

export const DOC_LANGS = ['lo', 'th', 'en'];

export function useDocLang() {
  const app = useApp();
  const { t, locale } = useI18n();
  const docPick = ref(null); // ภาษาที่เลือกในหน้าต่างพิมพ์ (null = ตามค่าตั้ง)
  const docLang = computed(() => docPick.value || hwConfig(app.settings).receiptLocale || locale.value);
  const dt = (k, p = {}) => t(k, p, { locale: docLang.value });
  return { docLang, docPick, dt };
}

/** ข้อความท้ายบิลขาย (C61) ตามภาษาเอกสาร: ไทย/อังกฤษว่าง = ใช้ข้อความลาว · ลาวว่าง = ไม่พิมพ์ */
export function footerText(settings, lang) {
  const lo = settings?.receipt_footer || '';
  if (!lo) return '';
  return (lang === 'th' && settings.receipt_footer_th) || (lang === 'en' && settings.receipt_footer_en) || lo;
}
