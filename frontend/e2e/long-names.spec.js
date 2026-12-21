// E2E ชื่อสินค้ายาวต้องเห็นเต็ม (ไม่ตัด …) — รุ่นย่อยต่างกันแค่ท้ายชื่อ เช่น ซ้าย/ขวา ถ้าตัดจะหยิบผิด
// POS: การ์ดสินค้า + ตะกร้า (จอคอมและมือถือ) · ช่องค้นสินค้า ProductPicker (หน้าสต็อก) · สร้างข้อมูล "E2E …" บนฐานทดสอบเท่านั้น
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const BASE = `E2E F/D EVEREST (12-21),EVEREST NEXT-GEN (22-ON) 4WD STD-UP2 ${stamp}`;
const D = {};
async function api(request, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.token}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function stocked(request, name) {
  const p = await api(request, 'POST', '/products', { name, unit: 'ຊິ້ນ', price_retail: 2300000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: p.id, qty: 2, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 2 }] });
  return p;
}
test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Names Supplier ${stamp}`, currency: 'THB' });
  D.left = await stocked(request, `${BASE} LEFT`);
  D.right = await stocked(request, `${BASE} RIGHT`);
});

// ข้อความถูกตัดถ้าเนื้อหายาวกว่ากล่อง (ทั้งแนวนอน … และแนวตั้ง line-clamp)
const cut = (loc) => loc.evaluate((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);

for (const [label, size] of [['desktop', { width: 1366, height: 800 }], ['mobile', { width: 375, height: 812 }]]) {
  test(`POS ${label}: tile and cart show the whole name, LEFT and RIGHT readable`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
    await page.goto('/sell');
    await page.getByRole('textbox', { name: /Scan barcode/ }).fill(BASE);
    for (const p of [D.left, D.right]) {
      const name = page.locator('.grid .tile', { hasText: p.name }).locator('.name');
      await expect(name).toHaveText(p.name);
      expect(await cut(name)).toBe(false);
    }
    await page.locator('.grid .tile', { hasText: D.right.name }).click();
    if (label === 'mobile') await page.locator('.mobile-bar .v-btn').first().click();
    const ln = page.locator('.cart .line', { hasText: D.right.name }).locator('.ln');
    await expect(ln).toHaveText(D.right.name);
    expect(await cut(ln)).toBe(false);
  });
}

test('product search dropdown shows the whole name', async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  await page.goto('/stock?tab=movements');
  const picker = page.locator('.pp-search').first();
  await picker.locator('input').fill(stamp);
  const item = page.locator('.pp-item', { hasText: D.left.name }).locator('.v-list-item-title');
  await expect(item).toHaveText(D.left.name);
  expect(await cut(item)).toBe(false);
});
