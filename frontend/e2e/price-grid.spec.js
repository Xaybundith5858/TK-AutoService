// E2E ຕັ້ງລາຄາຂາຍ (กฎ C63): จากใบรับสินค้า → ต้นทุน + % ปัดขึ้น → Enter ลงแถว → บันทึกทีเดียว · ยังไม่มีราคา · ถามก่อนทิ้ง · คลังไม่เห็นปุ่ม
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบเท่านั้น
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};

async function api(request, method, url, body, token = D.token) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
const login = async (request, username) => (await (await request.post('/api/auth/login', { data: { username, password: PASSWORD } })).json()).token;

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = await login(request, 'owner');
  D.whToken = await login(request, 'warehouse');
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E PG Co ${stamp}`, currency: 'THB' });
  const mk = (n, price = 0) => api(request, 'POST', '/products', { name: `E2E PG ${n} ${stamp}`, unit: 'ຊິ້ນ', price_retail: price });
  D.a = await mk('Shock'); D.b = await mk('Arm'); D.c = await mk('Priced', 99900); D.d = await mk('NoCost');
  D.po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: D.a.id, qty: 2, unit_price: '530.37' }, { product_id: D.b.id, qty: 1, unit_price: '1000' }] });
  await api(request, 'POST', `/purchase-orders/${D.po.id}/receive`, { items: D.po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
});

const asUser = (page, token) => page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, token);
test.beforeEach(async ({ page }) => { D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message)); });
const row = (page, n) => page.getByTestId('pg-row').filter({ hasText: `E2E PG ${n} ${stamp}` });
const cell = (page, n, col) => row(page, n).locator('td.c-in').nth(col).locator('input');

test('from the goods receipt: cost + 40% rounded up to ฿100, Enter goes down a row, one save', async ({ page, request }) => {
  await asUser(page, D.token);
  await page.goto(`/purchases/${D.po.id}`);
  await page.getByTestId('gr-prices').click();
  await expect(page).toHaveURL(/\/products\/prices\?.*receipt_id=/);
  await expect(page.getByTestId('pg-row')).toHaveCount(2); // เฉพาะสินค้าในใบรับนี้
  await expect(row(page, 'Shock')).toContainText('530.37');

  await page.getByTestId('pg-markup-pct').locator('input').fill('40');
  await page.getByTestId('pg-markup-btn').click(); // ปัด ฿100 = ค่าตั้งต้น
  await expect(cell(page, 'Shock', 0)).toHaveValue('800'); // 530.37 × 1.4 = 742.52 → 800
  await expect(cell(page, 'Arm', 0)).toHaveValue('1,400');
  await expect(row(page, 'Shock').getByTestId('pg-margin')).toHaveText('33.7%');
  await expect(row(page, 'Shock')).toHaveClass(/chg/);

  await cell(page, 'Arm', 1).click(); // เรียงตามชื่อ: Arm แล้ว Shock
  await page.keyboard.type('1300'); await page.keyboard.press('Enter');
  await expect(cell(page, 'Shock', 1)).toBeFocused();
  await page.keyboard.type('700');
  await cell(page, 'Arm', 0).fill('1350'); // แก้ราคาที่ตัวช่วยใส่ให้เอง
  await expect(page.getByTestId('pg-save')).toHaveText(/Save 2 products/);
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/products/prices') && r.request().method() === 'POST');
  await page.getByTestId('pg-save').click();
  expect(await (await saved).json()).toEqual({ updated: 2, unchanged: 0 });
  await expect(row(page, 'Shock')).not.toHaveClass(/chg/);

  const a = await api(request, 'GET', `/products/${D.a.id}`);
  const b = await api(request, 'GET', `/products/${D.b.id}`);
  expect([a.price_retail, a.price_wholesale, a.price_dealer]).toEqual([80000, 70000, 0]);
  expect([b.price_retail, b.price_wholesale]).toEqual([135000, 130000]);
  expect(D.errors).toEqual([]);
});

test('"No selling price" list: no-cost row is skipped by markup, typed price saves and leaves the list; leaving unsaved asks first', async ({ page, request }) => {
  await asUser(page, D.token);
  await page.goto('/products');
  await page.getByTestId('pg-open').click();
  await page.locator('.pg-filters').getByRole('textbox', { name: 'Search' }).fill(`E2E PG NoCost ${stamp}`);
  await expect(page.getByTestId('pg-row')).toHaveCount(1);
  await page.getByTestId('pg-markup-pct').locator('input').fill('30');
  await page.getByTestId('pg-markup-btn').click();
  await expect(page.locator('.v-snackbar')).toContainText('have no cost yet');
  await expect(cell(page, 'NoCost', 0)).toHaveValue('');

  await cell(page, 'NoCost', 0).fill('450');
  await page.getByRole('link', { name: 'Back' }).or(page.getByRole('button', { name: 'Back' })).first().click();
  await expect(page.locator('.v-overlay--active.v-dialog')).toContainText('Discard unsaved prices?');
  await page.locator('.v-overlay--active.v-dialog').getByRole('button', { name: /Cancel|No/ }).first().click();
  await expect(page).toHaveURL(/\/products\/prices/);

  await page.getByTestId('pg-save').click();
  await expect(page.getByTestId('pg-empty')).toBeVisible(); // มีราคาแล้ว = ออกจากรายการ "ยังไม่มีราคา"
  expect((await api(request, 'GET', `/products/${D.d.id}`)).price_retail).toBe(45000);
  expect((await api(request, 'GET', `/products/${D.c.id}`)).price_retail).toBe(99900);
  expect(D.errors).toEqual([]);
});

test('warehouse (no price permission): no button on products, page redirects, API refuses', async ({ page, request }) => {
  await asUser(page, D.whToken);
  await page.goto('/products');
  await expect(page.getByTestId('pg-open')).toHaveCount(0);
  await page.goto('/products/prices');
  await expect(page).not.toHaveURL(/\/products\/prices/);
  const res = await request.fetch('/api/products/prices', { method: 'POST', data: { items: [{ id: D.a.id, price_retail: 1 }] }, headers: { Authorization: `Bearer ${D.whToken}` } });
  expect(res.status()).toBe(403);
});
