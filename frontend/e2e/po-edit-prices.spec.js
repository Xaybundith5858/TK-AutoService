// E2E ปุ่ม "แก้ไขราคา" ในหน้าใบสั่งซื้อ: เห็นบนหัวหน้าเลย (ไม่ซ่อนใน ⋮) → แก้ราคาตามผู้ขาย → รับของแล้วปุ่มหาย (ล็อกต้นทุน)
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบเท่านั้น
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
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E EP Co ${stamp}`, currency: 'THB' });
  D.a = await api(request, 'POST', '/products', { name: `E2E EP Shock ${stamp}`, unit: 'ຊິ້ນ', price_retail: 500000 });
  D.po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: D.a.id, qty: 2, unit_price: '1000' }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('priced PO shows "Edit prices" on the header; new supplier price saved; after receiving the button is gone', async ({ page, request }) => {
  await page.goto(`/purchases/${D.po.id}`);
  const btn = page.getByTestId('po-edit-prices');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText(/Edit prices/);
  await btn.click();
  const dlg = page.locator('.v-overlay--active .spo');
  const line = dlg.locator('.line:not(.head)', { hasText: `E2E EP Shock ${stamp}` });
  await line.getByLabel('Purchase price').fill('1150'); // ผู้ขายขึ้นราคา
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/purchase-orders/${D.po.id}`) && r.request().method() === 'PUT');
  await dlg.getByRole('button', { name: /^Save/ }).click();
  const po = await (await saved).json();
  expect(Number(po.items[0].unit_price)).toBe(1150);
  await expect(page.locator('.v-overlay--active .spo')).toHaveCount(0);

  const item = (await api(request, 'GET', `/purchase-orders/${D.po.id}`)).items[0];
  await api(request, 'POST', `/purchase-orders/${D.po.id}/receive`, { items: [{ po_item_id: item.id, qty: 2 }] });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Receive' })).toHaveCount(0);
  await expect(page.getByTestId('po-edit-prices')).toHaveCount(0);
});
