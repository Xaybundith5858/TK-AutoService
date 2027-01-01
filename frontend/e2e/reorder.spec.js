// E2E แนะนำสั่งซื้อ (P3, กฎ C52–C54): สินค้าหมด + ลูกค้าสั่งจอง → เลือก → สร้าง PO ของ supplier หลัก → ผูกบิลสั่งจอง → หายจากรายการแนะนำ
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
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Reorder Sup ${stamp}`, currency: 'THB' });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E Reorder Cust ${stamp}`, phone: '020 7777 7777' });
  D.oil = await api(request, 'POST', '/products', { name: `E2E Oil ${stamp}`, unit: 'ຊິ້ນ', price_retail: 10000, min_stock: 2, target_stock: 6, default_supplier_id: D.sup.id });
  D.bar = await api(request, 'POST', '/products', { name: `E2E Bar ${stamp}`, unit: 'ຊິ້ນ', price_retail: 90000, default_supplier_id: D.sup.id });
  D.order = await api(request, 'POST', '/sales-orders', { customer_id: D.cust.id, items: [{ item_type: 'product', product_id: D.bar.id, qty: 3 }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('suggestions: out of stock + customer order → pick both → PO for the main supplier, linked to the order', async ({ page, request }) => {
  await page.goto('/purchases?tab=suggest');
  await page.locator('.filters').getByRole('textbox', { name: 'Search' }).fill(stamp);
  const rowOil = page.locator('table.sug tbody tr', { hasText: `E2E Oil ${stamp}` });
  const rowBar = page.locator('table.sug tbody tr', { hasText: `E2E Bar ${stamp}` });
  await expect(rowOil).toContainText('Out of stock');
  await expect(rowOil).toContainText('2 / 6');
  await expect(rowBar).toContainText('Customer order');
  await expect(rowBar.getByLabel('Qty to order')).toHaveValue('3');
  await expect(rowOil.getByLabel('Qty to order')).toHaveValue('6');
  // เปิดดูบิลลูกค้า
  await rowBar.getByRole('button', { name: /3/ }).click();
  await expect(page.locator('tr.sub', { hasText: D.order.number })).toContainText('3 to deliver');

  await rowOil.getByRole('checkbox').check();
  await rowBar.getByRole('checkbox').check();
  await page.getByRole('button', { name: `Create PO: E2E Reorder Sup ${stamp}` }).click();
  const dlg = page.locator('.v-overlay--active .spo');
  await expect(dlg.locator('.line:not(.head)')).toHaveCount(2);
  await expect(dlg.locator('.line:not(.head)', { hasText: `E2E Bar ${stamp}` })).toContainText('For customer orders: 3');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/purchase-orders') && r.request().method() === 'POST');
  await dlg.getByRole('button', { name: 'Save purchase order' }).click();
  const po = await (await saved).json();
  expect(po.items.map((i) => [i.product_id, i.qty]).sort((a, b) => a[0] - b[0])).toEqual([[D.oil.id, 6], [D.bar.id, 3]].sort((a, b) => a[0] - b[0]));
  await expect(page).toHaveURL(new RegExp(`/purchases/${po.id}$`));
  await expect(page.locator('tbody tr', { hasText: `E2E Bar ${stamp}` })).toContainText(D.order.number);

  // บิลลูกค้าเห็นว่าสั่งซื้อแล้ว · รายการแนะนำว่าง (กำลังมาครบ)
  const ord = await api(request, 'GET', `/sales-orders/${D.order.id}`);
  expect(ord.po_links.map((l) => [l.number, l.qty])).toEqual([[po.number, 3]]);
  const s = await api(request, 'GET', `/purchase-suggestions?q=${stamp}`);
  expect(s.rows).toHaveLength(0);
});
