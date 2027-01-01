// E2E ประเภทบิลในหน้า "บิลทั้งหมด" (C58): ป้าย ขาย / สั่งจอง / งานซ่อม / งานติดตั้ง + ตัวกรองประเภท (อยู่ในลิงก์) + axe
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ: บิลขายส่งของทันที 1 + บิลสั่งจอง 1 + งานซ่อมที่มีบิล 1
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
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
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E BK Supplier ${stamp}`, currency: 'THB' });
  const p = await api(request, 'POST', '/products', { name: `E2E BK Lamp ${stamp}`, unit: 'ຊິ້ນ', price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: p.id, qty: 5, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 5 }] });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E BK Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  const items = [{ item_type: 'product', product_id: p.id, qty: 1 }];
  D.sale = await api(request, 'POST', '/sales-orders', { customer_id: D.cust.id, items, payments: cash('1000.00'), deliver_now: true });
  D.pre = await api(request, 'POST', '/sales-orders', { customer_id: D.cust.id, items, payments: cash('500.00') });
  const veh = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `BK${stamp}`.slice(0, 12), brand: 'Toyota' });
  const job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: veh.id, odometer_in: 1000, symptom: `E2E BK ${stamp}`, system_ids: [] });
  const r = await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'labor', description: `E2E BK Labor ${stamp}`, unit_price_thb: 30000 });
  const j = await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id) });
  D.repairOrder = j.order_id || (await api(request, 'GET', `/jobs/${job.id}`)).order_id;
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});
const row = (page, number) => page.locator('tr', { hasText: number });

test('bill list shows the type of every bill and filters by type (kept in the link)', async ({ page }) => {
  await page.goto('/orders');
  await expect(page.getByRole('columnheader', { name: 'Type' })).toBeVisible();
  await expect(row(page, D.sale.number).locator('.bill-kind')).toHaveText('Sale');
  await expect(row(page, D.pre.number).locator('.bill-kind')).toHaveText('Pre-order');
  const repairNo = (await (await page.request.fetch(`/api/sales-orders/${D.repairOrder}`, { headers: { Authorization: `Bearer ${D.token}` } })).json()).number;
  await expect(row(page, repairNo).locator('.bill-kind')).toHaveText('Repair');

  await page.getByTestId('kind-filter').click();
  await page.getByRole('option', { name: 'Repair', exact: true }).click();
  await expect(page).toHaveURL(/kind=repair/);
  await expect(row(page, repairNo)).toBeVisible();
  await expect(row(page, D.sale.number)).toHaveCount(0);
  const kinds = await page.locator('tbody .bill-kind').allTextContents();
  expect(kinds.length).toBeGreaterThan(0);
  expect(new Set(kinds.map((k) => k.trim()))).toEqual(new Set(['Repair']));
  await expect(page.getByText('Type: Repair')).toBeVisible(); // ป้ายตัวกรองที่ใช้อยู่

  await page.reload();
  await expect(page.locator('tbody .bill-kind').first()).toHaveText('Repair');
  // มาตรฐานเดียวกับ QA ข้อ 64: WCAG A+AA
  const axe = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => `${v.id}: ${v.nodes.length}`);
  expect(axe).toEqual([]);
});

test('Lao: type labels in Lao', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tk_locale', 'lo'));
  await page.goto(`/orders?kind=preorder`);
  await expect(page.getByRole('heading', { name: 'ບິນທັງໝົດ' })).toBeVisible(); // ชื่อเมนู/หน้าใหม่ (ไม่ใช่ "บิลขาย" เพราะมีทุกประเภท)
  await expect(row(page, D.pre.number).locator('.bill-kind')).toHaveText('ສັ່ງຈອງ');
});
