// E2E คอลัมน์ "ส่วนลด" ในเอกสาร A4 (เจ้าของเลือก 2026-12-08): แสดงเฉพาะเมื่อมีส่วนลดต่อรายการ
// ส่วนลดท้ายบิลอย่างเดียว → ไม่มีคอลัมน์ (อยู่ในยอดรวมด้านล่าง) · บิลขาย + ใบเสนอราคา · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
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
const cash = (thb) => [{ method: 'cash', currency: 'THB', amount: thb }];

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  // หัวตารางเป็นภาษาหน้าจอ (อังกฤษ) — ค่าตั้งภาษาเอกสารอาจถูก spec อื่นตั้งเป็นลาวไว้ · คืนค่าเดิมตอนจบ
  D.lang = (await api(request, 'GET', '/settings')).receipt_language;
  await api(request, 'PUT', '/settings', { receipt_language: 'ui' });
  const svc = await api(request, 'POST', '/services', { name: `E2E DD Fit ${stamp}`, price: 450000 });
  const line = (disc = 0) => [{ item_type: 'service', service_id: svc.id, qty: 1, discount_thb: disc }];
  D.billOnly = await api(request, 'POST', '/sales-orders', { items: line(), discount_thb: 50000, payments: cash('4000.00') });
  D.lineDisc = await api(request, 'POST', '/sales-orders', { items: line(20000), payments: cash('4300.00') });
  D.qBillOnly = await api(request, 'POST', '/quotations', { items: line(), discount_thb: 50000 });
  D.qLineDisc = await api(request, 'POST', '/quotations', { items: line(20000) });
});

test.afterAll(async ({ request }) => {
  if (D.token) await api(request, 'PUT', '/settings', { receipt_language: D.lang ?? 'ui' }).catch(() => {});
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
});
const head = (page) => page.locator('.v-overlay--active .print-area .items thead');
async function openBill(page, id) {
  await page.goto(`/orders/${id}`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Sales order' }).first().click();
}

test('sales bill: whole-bill discount only → no Discount column (discount shown in totals); line discount → column shown', async ({ page }) => {
  await openBill(page, D.billOnly.id);
  await expect(head(page)).toContainText('Unit price');
  await expect(head(page)).not.toContainText('Discount');
  await expect(page.locator('.v-overlay--active .print-area .totals')).toContainText('-500.00');

  await openBill(page, D.lineDisc.id);
  await expect(head(page)).toContainText('Discount');
  await expect(page.locator('.v-overlay--active .print-area .items tbody')).toContainText('200.00');
});

test('quotation: same rule', async ({ page }) => {
  await page.goto(`/quotations?open=${D.qBillOnly.id}`);
  await expect(head(page)).toContainText('Unit price');
  await expect(head(page)).not.toContainText('Discount');
  await page.goto(`/quotations?open=${D.qLineDisc.id}`);
  await expect(head(page)).toContainText('Discount');
});
