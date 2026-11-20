// เครื่องยิงบาร์โค้ดแบบ USB/Bluetooth (HID) ทำตัวเป็นคีย์บอร์ด: พิมพ์ตัวอักษรเร็วมากแล้วจบด้วย Enter (บางรุ่น Tab)
// แยกจากคนพิมพ์ด้วยความเร็ว — ทุกช่วงระหว่างตัวอักษรต้องไม่เกิน GAP ms และยาวอย่างน้อย MIN ตัว
// ยิงตกช่องอื่น (เช่นช่องรับเงิน) → คืนค่าเดิมของช่องนั้น แล้วส่งรหัสให้ onScan แทน
const GAP = 50;
const MIN = 4;

const isField = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

/** setValue ผ่าน setter ของ browser + ส่ง event 'input' ให้ v-model รู้ */
function restore(el, value) {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (set) set.call(el, value); else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * @param {(code: string) => void} onScan
 * @param {{ enabled?: () => boolean }} [opt] enabled() = false ตอนมีหน้าต่างอื่นเปิดอยู่
 * @returns {() => void} ยกเลิกการฟัง
 */
export function listenScanner(onScan, opt = {}) {
  let buf = '';
  let last = 0;
  let target = null;
  let before = null; // ค่าของช่องก่อนเริ่มยิง
  const reset = () => { buf = ''; target = null; before = null; };

  function onKeyDown(e) {
    if (opt.enabled && !opt.enabled()) { reset(); return; }
    if (e.ctrlKey || e.altKey || e.metaKey) { reset(); return; }
    const now = performance.now();
    const gap = now - last;
    if ((e.key === 'Enter' || e.key === 'Tab') && buf.length >= MIN && gap <= GAP * 2) {
      const code = buf;
      const el = target;
      const prev = before;
      reset();
      e.preventDefault();
      e.stopImmediatePropagation();
      if (isField(el) && prev !== null && el.value !== prev) restore(el, prev);
      onScan(code);
      return;
    }
    if (e.key.length !== 1) { reset(); return; }
    if (gap > GAP) { // ตัวแรกของชุดใหม่
      buf = '';
      target = e.target;
      before = isField(e.target) && !e.target.isContentEditable ? e.target.value : null;
    }
    buf += e.key;
    last = now;
  }
  window.addEventListener('keydown', onKeyDown, true);
  return () => window.removeEventListener('keydown', onKeyDown, true);
}

/** เสียงเตือนสั้น ๆ (ไม่พบรหัส) — WebAudio ไม่ต้องมีไฟล์เสียง */
let ctx;
export function beep(freq = 440, ms = 220) {
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + ms / 1000);
  } catch { /* browser ไม่รองรับเสียง: แจ้งเตือนบนจอยังแสดง */ }
}
