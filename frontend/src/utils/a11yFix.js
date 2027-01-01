// แก้การเข้าถึงที่ axe-core พบ (UX รอบ axe) ซึ่งทำจาก template ตรง ๆ ไม่ได้ เพราะขึ้นกับเนื้อหา/ขนาดจอตอน render
// 1) ตารางที่เลื่อนข้างได้ แต่ข้างในไม่มีอะไรกดได้ → ให้ Tab เข้าไปได้ (เลื่อนด้วยลูกศร) — WCAG 2.1.1 (scrollable-region-focusable)
// 2) การ์ดรายการมือถือที่กดได้ (role=button) แต่ข้างในมีลิงก์/ปุ่ม → เอา role ออก (ปุ่มซ้อนปุ่ม) การ์ดยังโฟกัส/กด Enter ได้เหมือนเดิม — nested-interactive
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';
let queued = false;
function run() {
  queued = false;
  for (const w of document.querySelectorAll('.v-table__wrapper')) {
    const scrolls = w.scrollWidth > w.clientWidth + 1;
    if (scrolls && !w.hasAttribute('tabindex') && !w.querySelector(FOCUSABLE)) { w.setAttribute('tabindex', '0'); w.dataset.a11yScroll = '1'; }
    else if (!scrolls && w.dataset.a11yScroll) { w.removeAttribute('tabindex'); delete w.dataset.a11yScroll; }
  }
  for (const c of document.querySelectorAll('.m-card.clickable[role="button"]')) {
    if (c.querySelector(FOCUSABLE)) c.removeAttribute('role');
  }
}
const queue = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };
export function installA11yFix() {
  new MutationObserver(queue).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', queue);
  queue();
}
