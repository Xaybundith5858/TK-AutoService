// E2E ຕັ້ງປະກັນສິນຄ້າ (กฎ C69): จากใบรับสินค้า → ใส่ประกันให้ที่เลือก/ทุกแถว → แก้รายแถว + Enter → บันทึกทีเดียว · ค่าผิด = ช่องแดงไม่บันทึก · ยังไม่มีประกัน · ฝ่ายขายเปิดไม่ได้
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
  D.salesToken = await login(request, 'sales');
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E WG Co ${stamp}`, currency: 'THB' });
  const mk = (n, extra = {}) => api(request, 'POST', '/products', { name: `E2E WG ${n} ${stamp}`, unit: 'ຊິ້ນ', ...extra });
  D.a = await mk('Tyre'); D.b = await mk('Rim'); D.c = await mk('Lamp'); D.d = await mk('Has', { warranty_months: 3 });
  D.po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [D.a, D.b, D.c].map((p) => ({ product_id: p.id, qty: 1, unit_price: '100' })) });
  await api(request, 'POST', `/purchase-orders/${D.po.id}/receive`, { items: D.po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
});

const asUser = (page, token) => page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, token);
test.beforeEach(async ({ page }) => { D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message)); });
const row = (page, n) => page.getByTestId('wg-row').filter({ hasText: `E2E WG ${n} ${stamp}` });
const cell = (page, n, col) => row(page, n).locator('td.c-in').nth(col).locator('input');

test('from the goods receipt (warehouse): same warranty to 2 picked rows, edit one, Enter goes down, bad value blocks save, one save', async ({ page, request }) => {
  await asUser(page, D.whToken);
  await page.goto(`/purchases/${D.po.id}`);
  await page.getByTestId('gr-warranty').click();
  await expect(page).toHaveURL(/\/products\/warranty\?.*receipt_id=/);
  await expect(page.getByTestId('wg-row')).toHaveCount(3); // เฉพาะสินค้าในใบรับนี้

  // เลือก 2 แถว → ใส่ 12 เดือน 20000 km + เงื่อนไข
  await row(page, 'Tyre').locator('td.c-sel input').check();
  await row(page, 'Rim').locator('td.c-sel input').check();
  await page.getByTestId('wg-h-months').locator('input').fill('12');
  await page.getByTestId('wg-h-km').locator('input').fill('20000');
  await page.getByTestId('wg-h-terms').locator('input').fill('No cover for cuts');
  await expect(page.getByTestId('wg-apply')).toContainText('(2)');
  await page.getByTestId('wg-apply').click();
  await expect(cell(page, 'Tyre', 0)).toHaveValue('12');
  await expect(cell(page, 'Rim', 1)).toHaveValue('20000');
  await expect(cell(page, 'Lamp', 0)).toHaveValue(''); // ไม่ได้เลือก = ไม่แตะ

  // แก้รายแถว: Lamp 6 เดือน → Enter ลงแถวถัดไป (ช่องเดียวกัน)
  const order = await page.getByTestId('wg-row').locator('.nm').allTextContents();
  const lampIdx = order.findIndex((n) => n.includes('Lamp'));
  await cell(page, 'Lamp', 0).fill('6');
  await cell(page, 'Lamp', 0).press('Enter');
  if (lampIdx < order.length - 1) await expect(page.getByTestId('wg-row').nth(lampIdx + 1).locator('td.c-in').first().locator('input')).toBeFocused();

  // ค่าผิด (ทศนิยม) = ช่องแดง + บันทึกไม่ส่ง
  await cell(page, 'Rim', 0).fill('1.5');
  await expect(page.getByTestId('wg-bad')).toBeVisible();
  await page.getByTestId('wg-save').click();
  await expect((await api(request, 'GET', `/products/${D.b.id}`)).warranty_months).toBe(0);
  await cell(page, 'Rim', 0).fill('24');
  await expect(page.getByTestId('wg-bad')).toHaveCount(0);

  await expect(page.getByTestId('wg-save')).toContainText('3');
  const res = page.waitForResponse((r) => r.url().endsWith('/api/products/warranty') && r.request().method() === 'POST');
  await page.getByTestId('wg-save').click();
  expect((await res).status()).toBe(200);
  const got = await Promise.all([D.a, D.b, D.c].map((p) => api(request, 'GET', `/products/${p.id}`)));
  expect(got.map((p) => [p.warranty_months, p.warranty_km, p.warranty_terms])).toEqual([
    [12, 20000, 'No cover for cuts'], [24, 20000, 'No cover for cuts'], [6, 0, null],
  ]);
  await expect(page.getByTestId('wg-save')).toBeDisabled();
  expect(D.errors).toEqual([]);
});

test('"No warranty yet" hides products that have one; leaving with unsaved edits asks first; sales cannot open the page', async ({ page }) => {
  await asUser(page, D.token);
  await page.goto(`/products/warranty?q=${encodeURIComponent(`E2E WG Has ${stamp}`)}`);
  await expect(page.getByTestId('wg-empty')).toBeVisible();
  await page.getByTestId('wg-f-all').click();
  await expect(page.getByTestId('wg-row')).toHaveCount(1);
  await expect(cell(page, 'Has', 0)).toHaveValue('3');
  await cell(page, 'Has', 0).fill('9');
  await page.getByRole('link', { name: 'Products' }).first().click();
  await expect(page.getByText('Discard unsaved warranties?')).toBeVisible();
  await page.getByTestId('confirm-no').click();
  await expect(page).toHaveURL(/\/products\/warranty/);
  expect(D.errors).toEqual([]);

  await asUser(page, D.salesToken);
  await page.goto('/products/warranty');
  await expect(page).not.toHaveURL(/\/products\/warranty/);
});
