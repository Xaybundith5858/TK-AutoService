// E2E ใบสั่งซื้อ (กฎ D28, D31): ประวัติเฉพาะ supplier ที่เลือก · ราคาล่าสุด = รับจริงก่อน + ป้ายที่มา · สั่งซ้ำบางรายการ = PO ใหม่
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
  if (health.missing_tables?.length) throw new Error(`test DB is missing tables: ${health.missing_tables.join(', ')}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Supplier ${stamp}`, currency: 'THB' });
  D.other = await api(request, 'POST', '/suppliers', { name: `E2E Other ${stamp}`, currency: 'THB' });
  D.a = await api(request, 'POST', '/products', { name: `E2E Wheel ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  D.b = await api(request, 'POST', '/products', { name: `E2E Nut ${stamp}`, unit: 'ຊິ້ນ', price_retail: 5000 });
  // A: สั่ง 100 แล้วรับจริง → สั่งใหม่ 120 ยังไม่รับ · B: สั่ง 50 ยังไม่รับ · supplier อื่นสั่ง A ที่ 999
  const po1 = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: D.a.id, qty: 2, unit_price: '100', tax_rate: '7' }] });
  await api(request, 'POST', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: po1.items[0].id, qty: 2 }] });
  D.po2 = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: D.a.id, qty: 1, unit_price: '120' }, { product_id: D.b.id, qty: 3, unit_price: '50' }] });
  await api(request, 'POST', '/purchase-orders', { supplier_id: D.other.id, items: [{ product_id: D.a.id, qty: 1, unit_price: '999' }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

const dialog = (page) => page.locator('.v-overlay--active .spo');

test('history tab shows only the chosen supplier, latest price = received price with its badge', async ({ page }) => {
  await page.goto('/purchases');
  await page.getByRole('button', { name: 'New purchase order' }).click();
  const dlg = dialog(page);
  await dlg.getByRole('combobox', { name: 'Supplier *' }).fill(`E2E Supplier ${stamp}`);
  await page.getByRole('option', { name: `E2E Supplier ${stamp}` }).click();
  await dlg.getByRole('tab', { name: 'Purchase history' }).click();

  const rowA = dlg.locator('.pick', { hasText: `E2E Wheel ${stamp}` });
  const rowB = dlg.locator('.pick', { hasText: `E2E Nut ${stamp}` });
  await expect(rowA).toBeVisible();
  await expect(rowA).toContainText('100.00');
  await expect(rowA).toContainText('Received');
  await expect(rowA).not.toContainText('999');
  await expect(rowA).not.toContainText('120.00');
  await expect(rowB).toContainText('50.00');
  await expect(rowB).toContainText('Ordered, not received');
  await expect(dlg.locator('.pick', { hasText: `E2E Other ${stamp}` })).toHaveCount(0);

  // เพิ่ม A ลงใบ → ราคา 100 + VAT 7% ตามรายการล่าสุด → บันทึกได้ PO ใหม่
  await rowA.click();
  await dlg.getByRole('button', { name: 'Add 1 item(s)' }).click();
  const line = dlg.locator('.line:not(.head)', { hasText: `E2E Wheel ${stamp}` });
  await expect(line.getByLabel('Purchase price')).toHaveValue(/^100(\.00)?$/);
  await expect(line.getByLabel('VAT')).toHaveValue(/^7(\.00)?$/);
  await expect(line).toContainText('Received');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/purchase-orders') && r.request().method() === 'POST');
  await dlg.getByRole('button', { name: 'Save purchase order' }).click();
  const po = await (await saved).json();
  expect(po.items.map((i) => [i.product_id, i.unit_price, i.tax_rate])).toEqual([[D.a.id, '100.00', '7.00']]);
});

test('reorder selected lines from an old PO creates a new PO and leaves the old one unchanged', async ({ page, request }) => {
  const before = JSON.stringify((await api(request, 'GET', `/purchase-orders/${D.po2.id}`)).items);
  await page.goto(`/purchases/${D.po2.id}`);
  const rowB = page.locator('tbody tr', { hasText: `E2E Nut ${stamp}` });
  await rowB.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Reorder selected (1)' }).click();

  const dlg = dialog(page);
  await expect(dlg).toContainText(`Reorder from ${D.po2.number}`);
  const lines = dlg.locator('.line:not(.head)');
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText(`E2E Nut ${stamp}`);
  await expect(lines.first().getByLabel('Purchase price')).toHaveValue(/^50(\.00)?$/);
  const saved = page.waitForResponse((r) => /\/api\/purchase-orders\/\d+\/reorder$/.test(r.url()) && r.request().method() === 'POST');
  await dlg.getByRole('button', { name: 'Create new order' }).click();
  const po = await (await saved).json();
  expect(po.id).not.toBe(D.po2.id);
  expect(po.items.map((i) => [i.product_id, i.qty])).toEqual([[D.b.id, 3]]);
  expect(JSON.stringify((await api(request, 'GET', `/purchase-orders/${D.po2.id}`)).items)).toBe(before);
});

test('USD supplier · Thai · phone width: latest received USD price and badge are visible and used', async ({ page, request }) => {
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E USD ${stamp}`, currency: 'USD' });
  const p = await api(request, 'POST', '/products', { name: `E2E Rim ${stamp}`, unit: 'ຊິ້ນ', price_retail: 900000 });
  const po1 = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, currency: 'USD', exchange_rate: '33.5', items: [{ product_id: p.id, qty: 4, unit_price: '12.50' }] });
  await api(request, 'POST', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: po1.items[0].id, qty: 4 }] });
  await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, currency: 'USD', exchange_rate: '33.5', items: [{ product_id: p.id, qty: 1, unit_price: '15' }] });

  await page.addInitScript(() => localStorage.setItem('tk_locale', 'th'));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/purchases');
  await page.getByRole('button', { name: 'สร้างใบสั่งซื้อ' }).click();
  const dlg = dialog(page);
  await dlg.getByRole('combobox', { name: 'Supplier *' }).fill(`E2E USD ${stamp}`);
  await page.getByRole('option', { name: `E2E USD ${stamp}` }).click();
  await dlg.getByRole('tab', { name: 'ประวัติซื้อ' }).click();
  const row = dlg.locator('.pick', { hasText: `E2E Rim ${stamp}` });
  await expect(row.locator('.pick-meta')).toBeVisible();
  await expect(row).toContainText('12.50');
  await expect(row).toContainText('USD');
  await expect(row).toContainText('รับของแล้ว');
  await expect(row).not.toContainText('15.00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

  await row.click();
  await dlg.getByRole('button', { name: 'เพิ่ม 1 รายการ' }).click();
  const line = dlg.locator('.line:not(.head)', { hasText: `E2E Rim ${stamp}` });
  await expect(line.getByLabel('ราคาซื้อ')).toHaveValue(/^12\.50$/);
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/purchase-orders') && r.request().method() === 'POST');
  await dlg.getByRole('button', { name: 'บันทึกใบสั่งซื้อ' }).click();
  const po = await (await saved).json();
  expect([po.currency, po.items[0].unit_price]).toEqual(['USD', '12.50']);
});
