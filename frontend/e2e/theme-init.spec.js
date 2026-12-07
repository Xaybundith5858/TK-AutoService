// E2E ตั้งธีมก่อน Vue โหลด: index.html ไม่มีสคริปต์ฝัง (CSP `script-src 'self'` ของ backend พอร์ตเดียวบล็อก → ธีมสว่างเคยแวบเป็นมืด)
// ใช้ไฟล์ /theme-init.js แทน · ไม่สร้างข้อมูล
import { test, expect } from '@playwright/test';

test('index.html has no inline script; /theme-init.js sets the saved theme before the app code runs', async ({ page, request }) => {
  const html = await (await request.get('/')).text();
  expect(html).toContain('<script src="/theme-init.js"></script>');
  expect(html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || []).toEqual([]); // ทุก <script> มี src
  for (const theme of ['light', 'dark']) {
    await page.addInitScript((t) => localStorage.setItem('tk_theme', t), theme);
    await page.route(/\/src\/main\.js|\/assets\/.*\.js$/, (r) => r.abort()); // ไม่ให้ Vue โหลด — ธีมต้องมาจาก theme-init.js
    await page.goto('/login');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(theme === 'light' ? 'light' : null);
    await page.unrouteAll();
  }
});
