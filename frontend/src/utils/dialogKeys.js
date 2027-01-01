// พฤติกรรมกลางของฟอร์มใน dialog ทุกอัน (docs/FORM_FLOW_AUDIT.md H1, M1, M2)
//  - คลิกนอกกรอบไม่ปิด (VDialog persistent เป็นค่าเริ่มต้นใน plugins/vuetify.js)
//  - Esc: ยังไม่ได้พิมพ์อะไร → ปิด (กดปุ่มยกเลิกให้) · พิมพ์ไปแล้ว → ถาม "ຖິ້ມການແກ້ໄຂ?" ก่อน
//  - Enter = กดปุ่มหลักของ dialog (ปุ่มทึบตัวท้ายใน v-card-actions) — ใช้เงื่อนไขเดิมของปุ่ม เช่น ปุ่มปิดอยู่ = ไม่บันทึก
//    ยกเว้น: ช่องข้อความหลายบรรทัด (Ctrl+Enter ได้), รายการเลือกที่เปิดอยู่, ช่องเลือก/ค้นหา (Enter ใช้เลือกรายการ), ปุ่ม/ลิงก์
//  - เปิดแล้วเคอร์เซอร์อยู่ช่องกรอกแรก
//  - ปิดแล้วโฟกัสกลับไปที่ปุ่มที่เปิด dialog (ทุก dialog รวม dlg-view) — คนใช้คีย์บอร์ดไม่หลุดไปต้นหน้า (UX close-out T6)
// dialog ดูอย่างเดียว / ยืนยัน ใส่ class "dlg-view" → ไม่ใช้กฎนี้ (คลิกนอกกรอบ/Esc ปิดได้ตามปกติ)
import i18n from '../i18n';
import { useApp } from '../stores/app';

const FIELD = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled])';

function topContent() {
  const list = document.querySelectorAll('.v-overlay--active.v-dialog');
  const d = list[list.length - 1];
  if (!d || d.classList.contains('dlg-view')) return null;
  return d.querySelector('.v-overlay__content');
}
const usable = (b) => b && !b.disabled && !b.classList.contains('v-btn--disabled') && !b.classList.contains('v-btn--loading');
function primaryBtn(c) {
  const list = [...c.querySelectorAll('.v-card-actions .v-btn--variant-flat')].filter(usable);
  return list[list.length - 1] || null;
}
const cancelBtn = (c) => [...c.querySelectorAll('.v-card-actions .v-btn--variant-text')].find(usable) || null;

function onKeydown(e) {
  if (e.isComposing) return;
  const c = topContent();
  // โฟกัสอาจหลุดไปที่ body หลังคลิกนอกกรอบ → ยังถือว่าเป็นของ dialog บนสุด
  if (!c || !(c.contains(e.target) || e.target === document.body || e.target === document.documentElement)) return;
  const t = e.target;
  const menuOpen = !!t.closest?.('[aria-expanded="true"]');
  if (e.key === 'Escape') {
    if (menuOpen) return; // ให้ปิดรายการเลือกก่อน
    e.preventDefault(); e.stopPropagation();
    const btn = cancelBtn(c);
    if (!btn) return;
    if (c.dataset.dirty !== '1') { btn.click(); return; }
    const { t: tr } = i18n.global;
    useApp().confirm(tr('c.discardTitle'), tr('c.discardText'), true).then((ok) => { if (ok) btn.click(); });
    return;
  }
  if (e.key !== 'Enter' || e.shiftKey || e.altKey) return;
  const tag = t.tagName;
  if (tag === 'BUTTON' || tag === 'A' || menuOpen) return;
  if (tag === 'TEXTAREA' && !e.ctrlKey) return;
  if (t.closest('.v-autocomplete, .v-combobox, .v-select, [data-enter-own]')) return;
  if (!primaryBtn(c)) return;
  e.preventDefault();
  // รอให้ช่องที่ใช้ Enter ยืนยันค่า (เช่น ช่องวันที่ dd/mm/yyyy) อัปเดตก่อน แล้วค่อยกดบันทึก
  setTimeout(() => { const b = primaryBtn(c); if (b) b.click(); }, 0);
}

function markDirty(e) {
  const c = topContent();
  if (c && c.contains(e.target)) c.dataset.dirty = '1';
}

// ช่องที่โฟกัสล่าสุดนอก overlay = ตัวเปิด dialog
let lastOutside = null;
function trackFocus(e) {
  const t = e.target;
  if (t instanceof HTMLElement && t !== document.body && !t.closest('.v-overlay')) lastOutside = t;
}
function onClose(dialog) {
  const back = dialog._tkOpener; dialog._tkOpener = null;
  setTimeout(() => {
    const a = document.activeElement;
    if (document.querySelector('.v-overlay--active.v-dialog')) return; // ยังมี dialog อื่นเปิดอยู่
    if (a && a !== document.body && a !== document.documentElement && document.contains(a)) return; // มีที่โฟกัสแล้ว (เช่นไปหน้าใหม่)
    if (back && document.contains(back) && back.offsetParent !== null) back.focus({ preventScroll: true });
  }, 320);
}

function onOpen(dialog) {
  if (!dialog._tkOpener) dialog._tkOpener = lastOutside;
  if (dialog.classList.contains('dlg-view')) return;
  const c = dialog.querySelector('.v-overlay__content');
  if (!c) return;
  delete c.dataset.dirty;
  // หลัง animation เปิด (Vuetify โฟกัสกล่องเอง) → ถ้ายังไม่มีช่องไหนถูกโฟกัส ให้โฟกัสช่องกรอกแรกที่มองเห็น
  setTimeout(() => {
    if (!dialog.classList.contains('v-overlay--active')) return;
    const a = document.activeElement;
    if (a && c.contains(a) && a.matches(FIELD)) return;
    const f = [...c.querySelectorAll(FIELD)].find((x) => x.offsetParent !== null && !x.closest('.v-autocomplete:not(.pp-search), .v-select, .v-combobox')); // ช่องค้นสินค้าโฟกัสได้ (เป็นงานแรกของ dialog สต็อก)
    if (f) f.focus({ preventScroll: true });
  }, 320);
}

export function installDialogKeys() {
  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('focusin', trackFocus, true);
  document.addEventListener('input', markDirty, true);
  document.addEventListener('change', markDirty, true);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') { // dialog ที่เปิดครั้งแรกถูกสร้างพร้อม class active
        for (const n of m.addedNodes) {
          if (!(n instanceof HTMLElement)) continue;
          const found = n.matches('.v-dialog.v-overlay--active') ? [n] : n.querySelectorAll('.v-dialog.v-overlay--active');
          found.forEach(onOpen);
        }
        continue;
      }
      const el = m.target;
      if (!(el instanceof HTMLElement) || !el.classList.contains('v-dialog')) continue;
      const was = (m.oldValue || '').includes('v-overlay--active');
      const now = el.classList.contains('v-overlay--active');
      if (!was && now) onOpen(el);
      else if (was && !now) onClose(el);
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
}
