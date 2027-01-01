// E2E หน้าต่างพิมพ์จากหน้าขาย (?print=receipt): แสดงเฉพาะใบรับเงิน — ไม่มีเมนูซ้าย/แถบบน/หน้าบิลด้านหลัง
// ยังมีปุ่มภาษา + พิมพ์ · เปิดหน้าบิลแบบปกติแล้วเมนูกลับมา · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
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
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E PW Supplier ${stamp}`, currency: 'THB' });
  const p = await api(request, 'POST', '/products', { name: `E2E PW Lamp ${stamp}`, unit: 'ຊິ້ນ', price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: p.id, qty: 2, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 2 }] });
  D.sale = await api(request, 'POST', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: [{ method: 'cash', currency: 'THB', amount: '1000.00' }], deliver_now: true });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});

test('print window from the sell screen shows only the receipt, not the bill page behind it', async ({ page }) => {
  await page.goto(`/orders/${D.sale.id}?print=receipt`);
  const card = page.locator('.v-overlay--active .v-card').last();
  await expect(card.locator('.print-area')).toContainText(D.sale.number);
  await expect(card.getByRole('button', { name: 'Print', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'English', exact: true })).toBeVisible();
  await expect(page.locator('.v-navigation-drawer.side')).toBeHidden();
  await expect(page.locator('.v-app-bar')).toBeHidden();
  await expect(page.locator('.page .layout')).toHaveCount(0); // หน้าบิลด้านหลังไม่ถูกวาด
  expect(D.errors).toEqual([]);

  // เปิดหน้าบิลปกติ (ไม่ได้มาจากหน้าขาย): เมนู/แถบบน/รายละเอียดบิลกลับมา
  await page.goto(`/orders/${D.sale.id}`);
  await expect(page.locator('.v-app-bar')).toBeVisible();
  await expect(page.locator('.page .layout')).toBeVisible();
});
