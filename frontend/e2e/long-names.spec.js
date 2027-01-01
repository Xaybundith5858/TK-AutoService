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
  p.po = po.id;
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

test('mobile: set contents show whole names (POS set card + sets list)', async ({ page, request }) => {
  const set = await api(request, 'POST', '/product-sets', { name: `E2E Set ${stamp}`, items: [{ product_id: D.left.id, qty: 1 }, { product_id: D.right.id, qty: 1 }] });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  await page.goto('/sell');
  await page.getByRole('textbox', { name: /Scan barcode/ }).fill(`E2E Set ${stamp}`);
  const meta = page.locator('.grid .tile', { hasText: set.name }).locator('.set-items');
  await expect(meta).toContainText(D.right.name);
  expect(await cut(meta)).toBe(false);
  await page.goto('/products');
  await page.locator('main .v-tab').nth(1).click();
  const wide = page.locator('.m-card', { hasText: set.name }).locator('.m-wide');
  await expect(wide).toContainText(D.left.name);
  expect(await cut(wide)).toBe(false);
});

for (const [label, size] of [['desktop', { width: 1366, height: 800 }], ['mobile', { width: 375, height: 812 }]]) {
  test(`${label}: barcode label window, set prices and set warranty show whole names`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
    await page.goto(`/purchases/${D.right.po}`);
    await page.locator('main .v-btn', { hasText: /label/i }).first().click();
    const lbl = page.locator('.rl-name .text-truncate-2', { hasText: D.right.name });
    await expect(lbl).toHaveText(D.right.name);
    expect(await cut(lbl)).toBe(false);
    for (const url of [`/products/prices?filter=all&q=${stamp}`, `/products/warranty?q=${stamp}`]) {
      await page.goto(url);
      const nm = page.locator('td.c-name .nm', { hasText: D.left.name });
      await expect(nm).toHaveText(D.left.name);
      expect(await cut(nm)).toBe(false);
    }
  });
}

test('mobile: purchasing tabs never scroll sideways with long names (history card title = item)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  for (const tab of ['orders', 'overview', 'suggest', 'history']) {
    await page.goto(`/purchases?tab=${tab}`);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(375);
  }
  await expect(page.locator('.m-card .m-title', { hasText: D.right.name }).first()).toBeVisible();
});

test('mobile POS in all 3 languages fits 375px (English pre-order button used to push the page to 382px)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const loc of ['lo', 'th', 'en']) {
    await page.addInitScript(([tk, l]) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', l); }, [D.token, loc]);
    await page.goto('/sell');
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth), loc).toBeLessThanOrEqual(375);
  }
});
