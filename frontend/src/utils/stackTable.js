// v-stack: ตารางรายการในหน้ารายละเอียด → บนโทรศัพท์ (≤600px) แต่ละแถวเป็นบล็อก "ป้าย : ค่า" (UX T)
// คัดลอกหัวคอลัมน์ไปไว้ที่ td[data-label] ทุกครั้งที่ render (เปลี่ยนภาษาแล้วป้ายตาม) — CSS อยู่ใน styles/tokens.css (.tbl-stack)
// คอลัมน์แรกที่มีหัว = ชื่อรายการ (st-title ตัวเข้มชิดซ้าย) · คอลัมน์ไม่มีหัว (checkbox, ปุ่ม) = st-bare วางในบรรทัดเดียวกัน
function apply(el) {
  el.classList.add('tbl-stack');
  const heads = [...el.querySelectorAll('thead th')].map((th) => th.innerText.trim());
  for (const tr of el.querySelectorAll('tbody tr')) {
    let i = 0;
    let titled = false;
    for (const td of tr.children) {
      const span = Number(td.getAttribute('colspan')) || 1;
      const h = span === 1 ? heads[i] : '';
      td.classList.remove('st-title', 'st-bare', 'st-span');
      delete td.dataset.label;
      if (span > 1) td.classList.add('st-span');
      else if (!h) td.classList.add('st-bare');
      else if (!titled) { td.classList.add('st-title'); titled = true; }
      else td.dataset.label = h;
      i += span;
    }
  }
}

export const vStack = { mounted: apply, updated: apply };
