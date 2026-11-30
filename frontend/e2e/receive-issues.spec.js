// E2E ของเสีย/ขาดตอนรับ (P4, กฎ D46/C55): รับ ดี 6 เสีย 2 ปฏิเสธ 1 → สต็อกเข้า 6 ยังค้าง 4 → ปิดส่วนที่ค้าง → จ่ายได้เท่าที่รับ
// สร้างข้อมูลของตัวเองผ่าน API (ชื่อมีเวลาต่อท้าย) · ไม่รันถ้า backend ไม่ใช่ฐานทดสอบ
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
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Issue Sup ${stamp}`, currency: 'THB' });
  D.prod = await api(request, 'POST', '/products', { name: `E2E Lamp ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  D.po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: D.prod.id, qty: 10, unit_price: 100 }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('receive with damaged + rejected → stock only the good ones, rest stays outstanding → close outstanding → payable = received', async ({ page, request }) => {
  await page.goto(`/purchases/${D.po.id}`);
  await page.getByRole('button', { name: 'Receive goods' }).click();
  const dlg = page.locator('.v-overlay--active .v-card');
  await dlg.getByLabel('Good, to stock').fill('6');
  await dlg.getByRole('button', { name: 'Damaged / rejected' }).click();
  await dlg.getByLabel('Damaged', { exact: true }).fill('2');
  await dlg.getByLabel('Rejected', { exact: true }).fill('1');
  // ต้องบอกเหตุผล · รวมเกินค้างรับไม่ได้
  await expect(dlg.getByRole('button', { name: 'Receive goods' })).toBeDisabled();
  await expect(dlg).toContainText('Say what was wrong');
  await dlg.getByLabel('What was wrong (required)').fill('2 boxes crushed, 1 wrong model');
  await dlg.getByLabel('Good, to stock').fill('8');
  await expect(dlg).toContainText('More than the outstanding quantity');
  await expect(dlg.getByRole('button', { name: 'Receive goods' })).toBeDisabled();
  await dlg.getByLabel('Good, to stock').fill('6');
  await dlg.getByRole('button', { name: 'Receive goods' }).click();
  await expect(page.locator('.v-overlay--active .v-card')).toHaveCount(0);

  // ใบรับแสดงของมีปัญหา · ยังค้าง 4 · มูลค่าที่รับ 600
  await expect(page.getByText('Problem goods (not stocked)')).toBeVisible();
  await expect(page.locator('.issues')).toContainText('2 damaged · 1 rejected');
  await expect(page.locator('.issues')).toContainText('2 boxes crushed, 1 wrong model');
  let po = await api(request, 'GET', `/purchase-orders/${D.po.id}`);
  expect([po.status, po.items[0].received_qty, po.received_amount]).toEqual(['partial', 6, '600.00']);
  const prod = await api(request, 'GET', `/products/${D.prod.id}`);
  expect(Number(prod.stock_qty)).toBe(6);

  // ปิดส่วนที่ค้าง: ต้องใส่เหตุผล
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Close outstanding' }).click();
  const cdlg = page.locator('.v-overlay--active .v-card', { hasText: 'Stop waiting' });
  await expect(cdlg).toContainText('1 item(s) (4 units)');
  await expect(cdlg.getByRole('button', { name: 'Close outstanding' })).toBeDisabled();
  await cdlg.getByLabel('Reason').fill('Supplier has no replacement');
  await cdlg.getByRole('button', { name: 'Close outstanding' }).click();
  await expect(page.getByText('Outstanding quantity closed')).toBeVisible();
  await expect(page.locator('tbody tr', { hasText: `E2E Lamp ${stamp}` }).first()).toContainText('4 closed');
  po = await api(request, 'GET', `/purchase-orders/${D.po.id}`);
  expect([po.status, po.items[0].closed_qty, po.close_note]).toEqual(['received', 4, 'Supplier has no replacement']);
  await expect(page.getByRole('button', { name: 'Receive goods' })).toHaveCount(0);
});
