// E2E ฟอร์ม 3 ขั้น (UX close-out T3) ใช้ร่วม 3 หน้า: ใบเสนอราคา /quotations/new · สั่งจอง /sell/order · ใบงาน /jobs/new
// ขั้น 1 ลูกค้า/รถ → ขั้น 2 รายการ → ขั้น 3 ตรวจ+บันทึก · ย้อนกลับแล้วข้อมูลยังอยู่ · ไม่มีรายการไปขั้น 3 ไม่ได้
// · สั่งจองไม่มีลูกค้า = บันทึกไม่ได้ (D19) · กดบันทึกซ้ำได้เอกสารเดียว · API/ยอดเงินเป็นของ server เหมือนเดิม
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};

async function api(request, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.token}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  // ร้านไม่ขายติดหนี้ (D16) — เทสต์ backend ตั้งเปิดทิ้งไว้ได้ → บิลกลายเป็น "ขายติดหนี้" แทน "สั่งจอง" · ตั้งเองแล้วคืนค่าเดิม
  D.credit = (await api(request, 'GET', '/settings')).credit_enabled;
  await api(request, 'PUT', '/settings', { credit_enabled: false });
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E Steps Supplier ${stamp}`, currency: 'THB' });
  D.prod = await api(request, 'POST', '/products', { name: `E2E Steps Light ${stamp}`, unit: 'ຊິ້ນ', price_retail: 150000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: D.prod.id, qty: 5, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 5 }] });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E Steps Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
});
test.afterAll(async ({ request }) => {
  if (D.token && D.credit !== undefined) await api(request, 'PUT', '/settings', { credit_enabled: D.credit }).catch(() => {});
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

const stepBtn = (page, name) => page.getByRole('list', { name: 'Steps' }).getByRole('button', { name });
const next = (page) => page.locator('.step-nav').getByRole('button', { name: 'Next' });
const back = (page) => page.locator('.step-nav').getByRole('button', { name: 'Back' });

async function pickCustomer(page) {
  const box = page.getByRole('combobox', { name: 'Customer' });
  await box.click();
  await box.fill(D.cust.name);
  await page.locator('.v-overlay--active .v-list-item', { hasText: D.cust.name }).first().click();
}
async function addItem(page) {
  const search = page.getByRole('textbox', { name: /Scan barcode/ });
  await expect(search).toBeFocused(); // ขั้น 2 เปิด → พร้อมยิงบาร์โค้ด
  await search.fill(D.prod.name);
  await page.locator('.result', { hasText: D.prod.name }).click();
  await expect(page.locator('.lines-tbl .line-row', { hasText: D.prod.name })).toBeVisible();
}

test('quotation: 3 steps, no-items guard, back keeps data, review shows everything, saved once', async ({ page, request }) => {
  await page.goto('/quotations/new');
  await expect(stepBtn(page, /Customer & vehicle/)).toHaveAttribute('aria-current', 'step');
  await pickCustomer(page);
  await next(page).click();
  await expect(stepBtn(page, /Items/)).toHaveAttribute('aria-current', 'step');
  // ไม่มีรายการ → ไปขั้น 3 ไม่ได้ ข้อความบอกเหตุ
  await next(page).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Add at least one item' })).toBeVisible();
  await expect(stepBtn(page, /Items/)).toHaveAttribute('aria-current', 'step');
  await addItem(page);
  // ย้อนไปขั้น 1 แล้วกลับ: ลูกค้าและรายการยังอยู่
  await back(page).click();
  await expect(page.locator('.s1 .v-autocomplete__selection')).toContainText(D.cust.name);
  await next(page).click();
  await expect(page.locator('.lines-tbl .line-row', { hasText: D.prod.name })).toBeVisible();
  await next(page).click();
  await expect(stepBtn(page, /Review & save/)).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.rv')).toContainText(D.cust.name);
  await expect(page.locator('.rv-items')).toContainText(D.prod.name);
  await expect(page.locator('.sum-row.total')).toContainText('1,500.00');
  const posts = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/quotations')) posts.push(r); });
  const save = page.getByRole('button', { name: 'Save quotation' });
  await save.dblclick();
  await page.waitForURL(/\/quotations(\?|$)/);
  expect(posts.length).toBe(1);
  const list = await api(request, 'GET', `/quotations?limit=50`);
  const rows = (list.rows || list).filter((x) => x.customer_id === D.cust.id);
  expect(rows.length).toBe(1);
});

test('pre-order: needs a customer (D19); with customer it saves as a pre-order, not delivered', async ({ page, request }) => {
  await page.goto('/sell/order');
  await next(page).click(); // ไม่เลือกลูกค้า
  await addItem(page);
  await next(page).click();
  await expect(page.locator('.rv')).toContainText('Walk-in customer');
  await expect(page.locator('section .v-alert').filter({ hasText: 'Pick a customer for a pre-order' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save pre-order' })).toBeDisabled();
  // ไปแก้ที่ขั้น 1 จากการ์ดตรวจ แล้วกลับมาบันทึก
  await stepBtn(page, /Customer & vehicle/).click();
  await pickCustomer(page);
  await stepBtn(page, /Review & save/).click();
  await expect(page.locator('.rv')).toContainText(D.cust.name);
  // ไม่มีมัดจำ = ถามก่อน (D55): กลับไปก่อน → ยังอยู่หน้าเดิม · ยืนยัน → บันทึก
  await page.getByRole('button', { name: 'Save pre-order' }).click();
  await expect(page.getByText('No deposit taken')).toBeVisible();
  await page.getByRole('button', { name: 'Back to add deposit' }).click();
  await expect(page).toHaveURL(/\/sell\/order/);
  const res = page.waitForResponse((r) => r.url().endsWith('/api/sales-orders') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save pre-order' }).click();
  await page.getByRole('button', { name: 'Save without deposit' }).click();
  const order = await (await res).json();
  await page.waitForURL(new RegExp(`/orders/${order.id}$`));
  const saved = await api(request, 'GET', `/sales-orders/${order.id}`);
  expect(saved.customer_id).toBe(D.cust.id);
  expect(saved.items.length).toBe(1);
  expect(saved.status).not.toBe('delivered');
  expect(saved.paid_thb).toBe(0);
});

test('pre-order deposit (D55): 30% fills a cash line and saves 450; bill page takes 50% more, not the full amount', async ({ page, request }) => {
  await page.goto('/sell/order');
  await pickCustomer(page);
  await next(page).click();
  await addItem(page);
  await next(page).click();
  await expect(page.getByText('Pick a % to fill the deposit')).toBeVisible();
  await page.getByTestId('dep-30').click();
  await expect(page.getByText('= ฿450.00')).toBeVisible();
  await expect(page.locator('.amt input').first()).toHaveValue('450.00');
  const res = page.waitForResponse((r) => r.url().endsWith('/api/sales-orders') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save pre-order' }).click(); // มีมัดจำ = ไม่ถาม
  const order = await (await res).json();
  await page.waitForURL(new RegExp(`/orders/${order.id}$`));
  expect((await api(request, 'GET', `/sales-orders/${order.id}`)).paid_thb).toBe(45000);

  await page.getByRole('button', { name: 'Take payment' }).click();
  await expect(page.getByTestId('pay-dep-100')).toHaveClass(/v-chip--variant-flat/); // เริ่มที่ยอดค้างทั้งหมด
  await expect(page.getByText('Part payment is fine')).toBeVisible();
  await page.getByTestId('pay-dep-50').click();
  await expect(page.locator('.v-overlay--active .amt input').first()).toHaveValue('750.00');
  await page.locator('.v-overlay--active').getByRole('button', { name: 'Confirm payment' }).click();
  await expect.poll(async () => (await api(request, 'GET', `/sales-orders/${order.id}`)).paid_thb).toBe(120000);
  const after = await api(request, 'GET', `/sales-orders/${order.id}`);
  expect(after.status).toBe('open'); // ยังค้าง 300 → ยังส่งของไม่ได้
});

test('install job: steps then "Create job" opens the job', async ({ page }) => {
  await page.goto('/jobs/new');
  await pickCustomer(page);
  await next(page).click();
  await addItem(page);
  await next(page).click();
  await expect(page.locator('.rv')).toContainText(D.cust.name);
  await page.getByRole('button', { name: 'Create job' }).click();
  await page.waitForURL(/\/jobs\/\d+$/);
});
