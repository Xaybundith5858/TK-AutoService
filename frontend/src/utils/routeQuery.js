import { watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * เปิดหน้าตามลิงก์ (?tab=&from=&to=&low=1 …) — ใช้เมื่อกดการ์ดจากหน้าหลักแล้วต้องไปถึงข้อมูลนั้นตรง ๆ
 * เช่น การ์ดยอดขายเดือนนี้ → /reports?tab=sales&from=2026-11-01&to=2026-11-17 → เปิดแท็บยอดขาย ช่วงวันที่เดียวกัน
 * fields: { key: ref } (วันที่) | { key: [ref, ['a','b']] } (ค่าที่ยอมรับ) | { key: [ref, 'bool'] }
 * ค่าที่ไม่ถูกต้อง/ไม่มีสิทธิ์ ไม่ถูกใช้ (คงค่าเริ่มต้น) · แท็บที่เปลี่ยนภายหลังเขียนกลับลงลิงก์ → รีเฟรช/ย้อนกลับแล้วอยู่แท็บเดิม
 * ต้องเรียกก่อน watch(..., { immediate: true }) ที่โหลดข้อมูล เพื่อไม่ให้โหลดค่าเริ่มต้นก่อน
 */
export function syncQuery(fields) {
  const route = useRoute();
  const router = useRouter();
  const defaults = {};
  for (const [k, spec] of Object.entries(fields)) {
    const [r, kind] = Array.isArray(spec) ? spec : [spec, 'date'];
    defaults[k] = r.value;
    const v = route.query[k];
    if (v == null || v === '') continue;
    if (Array.isArray(kind)) { if (kind.includes(v)) r.value = v; } else if (kind === 'bool') r.value = v === '1' || v === 'true';
    else if (DATE.test(v)) r.value = v;
  }
  // UX B: ตัวกรองอื่น (สถานะ, ช่วงวันที่, ติ๊ก) เขียนลงแถบที่อยู่ด้วย history.replaceState — ไม่ผ่าน router
  // เพราะ router-view ผูก key กับ fullPath (เปลี่ยน query ผ่าน router = หน้าโหลดใหม่) → เปิดบิลแล้วกดย้อน/รีเฟรช ตัวกรองยังอยู่
  for (const [k, spec] of Object.entries(fields)) {
    if (k === 'tab') continue;
    const [r, kind] = Array.isArray(spec) ? spec : [spec, 'date'];
    watch(r, (v) => {
      const url = new URL(window.location.href);
      const out = kind === 'bool' ? (v ? '1' : '') : (v ?? '');
      if (out === '' || v === defaults[k]) url.searchParams.delete(k); else url.searchParams.set(k, String(out));
      const next = url.pathname + url.search + url.hash;
      if (next === window.location.pathname + window.location.search + window.location.hash) return;
      window.history.replaceState({ ...window.history.state, current: next }, '', next); // current = ที่ vue-router ใช้ตอน push ถัดไป
    });
  }
  if (fields.tab) {
    const tabRef = Array.isArray(fields.tab) ? fields.tab[0] : fields.tab;
    watch(tabRef, (v) => { if (v && route.query.tab !== v) router.replace({ query: { ...route.query, tab: v } }); });
    // หน้าไม่สร้างใหม่เมื่อ ?tab= เปลี่ยน (AppLayout viewKey) → ลิงก์ไปแท็บอื่นของหน้าเดิม (ค้นหา Ctrl+K, การ์ด) ต้องตามเอง
    const allowed = Array.isArray(fields.tab) ? fields.tab[1] : null;
    watch(() => route.query.tab, (v) => { if (v && v !== tabRef.value && (!Array.isArray(allowed) || allowed.includes(v))) tabRef.value = v; });
  }
}
