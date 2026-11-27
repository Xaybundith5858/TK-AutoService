// E2E หน้าขาย POS (/sell): เงินสดพอดี · เงินสดมีเงินทอน · โอน/QR ต้องกด "เงินเข้าแล้ว" (D39) · จำนวนไม่เกินคงเหลือ
// · ฝ่ายขาย: ลูกค้าตัวแทนที่ผู้จัดการตั้งไว้ใช้ราคาตัวแทน (SEC-01) แต่แก้ราคาสินค้าในตะกร้าเองไม่ได้ · server เป็นผู้คิดยอดและตัด stock
// สร้างข้อมูลของตัวเองผ่าน API (ชื่อ "E2E … เวลา") · ไม่รันถ้า backend ไม่ใช่ฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};

async function call(request, token, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
const api = (request, method, url, body) => call(request, D.token, method, url, body);
const login = async (request, username) => (await (await request.post('/api/auth/login', { data: { username, password: PASSWORD } })).json()).token;

/** สินค้าใหม่ + รับเข้าคลังผ่านใบสั่งซื้อ (stock เปลี่ยนผ่าน stock_movements เท่านั้น) · ราคาเป็นสตางค์ */
async function stocked(request, name, qty, prices) {
  const p = await api(request, 'POST', '/products', { name: `E2E ${name} ${stamp}`, unit: 'ຊິ້ນ', ...prices });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: p.id, qty, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty }] });
  return p;
}
const stockOf = async (request, id) => (await api(request, 'GET', `/products/${id}`)).stock_qty;

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  if (health.missing_tables?.length) throw new Error(`test DB is missing tables: ${health.missing_tables.join(', ')}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = await login(request, 'owner');
  D.sales = await login(request, 'sales');
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E POS Supplier ${stamp}`, currency: 'THB' });
  D.cash = await stocked(request, 'Cash Lamp', 5, { price_retail: 65000 });
  D.qr = await stocked(request, 'QR Mirror', 3, { price_retail: 120000 });
  D.last = await stocked(request, 'Last Hook', 1, { price_retail: 30000 });
  D.dealerP = await stocked(request, 'Dealer Bar', 4, { price_retail: 100000, price_dealer: 60000 });
  D.dealer = await api(request, 'POST', '/customers', { name: `E2E Dealer ${stamp}`, phone: '020' + String(Date.now()).slice(-8), price_level: 'dealer' });
});

const useToken = (page, token) => page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, token);
const searchBox = (page) => page.getByRole('textbox', { name: /Scan barcode/ });
const tile = (page, p) => page.locator('.grid .tile', { hasText: p.name });
const payBtn = (page) => page.locator('.pay-btn');
const orderResponse = (page) => page.waitForResponse((r) => r.url().endsWith('/api/sales-orders') && r.request().method() === 'POST');

async function addToCart(page, p) {
  await searchBox(page).fill(p.name);
  await tile(page, p).click();
  await expect(page.locator('.cart .line', { hasText: p.name })).toBeVisible();
}

test('cash · exact amount: first press fills the amount, second press completes; server total and stock', async ({ page, request }) => {
  await useToken(page, D.token);
  await page.goto('/sell');
  await addToCart(page, D.cash);
  await expect(payBtn(page)).toContainText('Exact amount');
  await expect(payBtn(page)).toContainText('฿650.00');
  await payBtn(page).click(); // ช่องว่าง = ยังไม่รับเงิน (D39) → ใส่ยอดพอดี
  await expect(payBtn(page)).toContainText('Confirm payment · complete');
  await expect(page.locator('.state-chip')).toHaveText('Fully paid');
  const saved = orderResponse(page);
  await payBtn(page).click();
  const o = await (await saved).json();
  await expect(page.getByText('Sale completed')).toBeVisible();
  await expect(page.locator('.done')).toContainText(o.number);
  expect([o.total_thb, o.balance_thb, o.items[0].unit_price_thb]).toEqual([65000, 0, 65000]);
  expect(await stockOf(request, D.cash.id)).toBe(4);
});

test('cash · customer pays ฿1,000 for ฿650: change ฿350 shown and recorded', async ({ page, request }) => {
  await useToken(page, D.token);
  await page.goto('/sell');
  await addToCart(page, D.cash);
  await page.getByLabel('Received').fill('1000');
  await expect(page.locator('.result.change .change-amt')).toContainText('350');
  const saved = orderResponse(page);
  await page.keyboard.press('F9');
  const o = await (await saved).json();
  await expect(page.locator('.done-change')).toContainText('350');
  const lines = o.payments.at(-1).lines;
  expect(lines.filter((l) => Number(l.amount) > 0).map((l) => [l.method, l.currency, Number(l.amount)])).toEqual([['cash', 'THB', 1000]]);
  expect(lines.filter((l) => Number(l.amount) < 0).map((l) => [l.currency, Number(l.amount)])).toEqual([['THB', -350]]);
  expect([o.total_thb, o.balance_thb]).toEqual([65000, 0]);
  expect(await stockOf(request, D.cash.id)).toBe(3);
});

test('transfer / QR: full amount is filled but the bill closes only after "Money received"', async ({ page, request }) => {
  await useToken(page, D.token);
  await page.goto('/sell');
  await addToCart(page, D.qr);
  await page.getByRole('radio', { name: 'Transfer / QR' }).click();
  await expect(payBtn(page)).toContainText('Money received');
  await expect(page.locator('.state-chip')).toHaveText('Check slip');
  let posted = false;
  page.on('request', (r) => { if (r.url().endsWith('/api/sales-orders') && r.method() === 'POST') posted = true; });
  await payBtn(page).click(); // ยืนยันเงินเข้า — ยังไม่ส่งบิล
  await expect(payBtn(page)).toContainText('Confirm payment · complete');
  expect(posted).toBe(false);
  const saved = orderResponse(page);
  await payBtn(page).click();
  const o = await (await saved).json();
  await expect(page.getByText('Sale completed')).toBeVisible();
  expect(o.payments.at(-1).lines.map((l) => [l.method, Number(l.amount)])).toEqual([['transfer', 1200]]);
  expect(await stockOf(request, D.qr.id)).toBe(2);
});

test('cannot put more in the cart than is in stock', async ({ page, request }) => {
  await useToken(page, D.token);
  await page.goto('/sell');
  await addToCart(page, D.last);
  await tile(page, D.last).click();
  await expect(page.getByText(`${D.last.name} — only 1 left in stock`)).toBeVisible();
  const line = page.locator('.cart .line', { hasText: D.last.name });
  await expect(line.getByRole('textbox', { name: 'Qty' })).toHaveValue('1');
  await expect(line.getByRole('button', { name: 'Increase' })).toBeDisabled();
  await page.locator('.cart').getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('button', { name: /^(OK|Confirm|Yes)/ }).last().click();
  expect(await stockOf(request, D.last.id)).toBe(1);
});

test('sales role: approved dealer customer gets dealer price, but sales cannot edit the item price', async ({ page, request }) => {
  await useToken(page, D.sales);
  await page.goto('/sell');
  await page.getByRole('combobox', { name: 'Customer' }).fill(D.dealer.name);
  await page.getByRole('option', { name: `${D.dealer.name} · ${D.dealer.phone}` }).click(); // ไม่ใช่แถว "เพิ่มลูกค้า …"
  await expect(page.locator('.cust-meta .level')).toHaveText('Dealer / garage price');
  await addToCart(page, D.dealerP);
  const line = page.locator('.cart .line', { hasText: D.dealerP.name });
  await expect(line).toContainText('฿600.00');
  await line.locator('.line-name').click();
  await expect(line.locator('.line-edit')).toHaveCount(0); // ไม่มีสิทธิ์ sales.price_override = ไม่มีช่องราคา/ส่วนลด
  await payBtn(page).click();
  const saved = orderResponse(page);
  await payBtn(page).click();
  const o = await (await saved).json();
  expect([o.customer_id, o.total_thb, o.items[0].unit_price_thb]).toEqual([D.dealer.id, 60000, 60000]);
  // ยิง API ตรงด้วย token ฝ่ายขาย: ตั้งราคาต่ำกว่าราคาตั้งเอง → ถูกปฏิเสธ (ซ่อนช่องอย่างเดียวไม่พอ)
  const res = await request.post('/api/sales-orders', {
    headers: { Authorization: `Bearer ${D.sales}` },
    data: { customer_id: null, channel: 'store', payment_term: 'cash', deliver_now: true, items: [{ item_type: 'product', product_id: D.dealerP.id, qty: 1, unit_price_thb: 1000 }], payments: [] },
  });
  expect(res.status()).toBe(403);
  expect(await stockOf(request, D.dealerP.id)).toBe(3);
});
