// E2E VAT % ทุกรายการ: หน้าต่างใบสั่งซื้อ (ใส่ราคา) และหน้าต่างบันทึกใบเสนอราคา — พิมพ์ครั้งเดียว ทุกบรรทัดได้อัตราเดียวกัน แก้รายบรรทัดได้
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
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E VAT Co ${stamp}`, currency: 'THB' });
  D.a = await api(request, 'POST', '/products', { name: `E2E VAT Shock ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  D.b = await api(request, 'POST', '/products', { name: `E2E VAT Arm ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  D.c = await api(request, 'POST', '/products', { name: `E2E VAT Leaf ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  // PO 3 บรรทัด: A, B มีราคา · C ยังไม่มีราคา (ปุ่ม "ใส่ราคา" เปิดหน้าต่างแก้ PO)
  D.po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [
    { product_id: D.a.id, qty: 2, unit_price: '1000' }, { product_id: D.b.id, qty: 1, unit_price: '500', tax_rate: '10' }, { product_id: D.c.id, qty: 1 },
  ] });
  D.rfq = await api(request, 'POST', '/rfqs', { supplier_ids: [D.sup.id], items: [{ product_id: D.a.id, qty: 2 }, { product_id: D.b.id, qty: 1 }, { product_id: D.c.id, qty: 1 }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});

test('PO: VAT 7% on all lines in one go, one line changed by hand, saved rates and total', async ({ page }) => {
  await page.goto(`/purchases/${D.po.id}`);
  await page.getByRole('button', { name: 'Enter prices' }).click();
  const dlg = page.locator('.v-overlay--active .spo');
  const line = (n) => dlg.locator('.line:not(.head)', { hasText: n });
  await expect(line(`E2E VAT Arm ${stamp}`).getByLabel('VAT')).toHaveValue(/^10(\.00)?$/);
  await line(`E2E VAT Leaf ${stamp}`).getByLabel('Purchase price').fill('300');

  const btn = dlg.getByTestId('vat-all-btn');
  await expect(btn).toBeDisabled();
  await dlg.getByTestId('vat-all').locator('input').fill('7');
  await btn.click();
  for (const n of ['Shock', 'Arm', 'Leaf']) await expect(line(`E2E VAT ${n} ${stamp}`).getByLabel('VAT')).toHaveValue(/^7(\.00)?$/);
  // 2000 + 500 + 300 = 2800 → VAT 196 → 2996
  await expect(dlg.locator('.sums')).toContainText('196.00');
  await expect(dlg.locator('.grand')).toContainText('2,996.00');

  await line(`E2E VAT Arm ${stamp}`).getByLabel('VAT').fill('0'); // แก้รายบรรทัดหลังกดได้
  await expect(dlg.locator('.grand')).toContainText('2,961.00');
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/purchase-orders/${D.po.id}`) && r.request().method() === 'PUT');
  await dlg.getByRole('button', { name: /^Save/ }).click();
  const po = await (await saved).json();
  expect(po.items.map((i) => [i.product_id, i.tax_rate])).toEqual([[D.a.id, '7.00'], [D.b.id, '0.00'], [D.c.id, '7.00']]);
  expect(po.total_amount).toBe('2961.00');
  expect(D.errors).toEqual([]);
});

test('quote: VAT % on all priced lines only, empty-price line stays not offered', async ({ page }) => {
  await page.goto(`/rfqs/${D.rfq.id}`);
  await page.locator('.sup', { hasText: `E2E VAT Co ${stamp}` }).getByRole('button', { name: 'Record quote' }).click();
  const dlg = page.locator('.v-overlay--active .v-card');
  const row = (n) => dlg.locator('.q-row', { hasText: n });
  await row(`E2E VAT Shock ${stamp}`).getByLabel('Purchase price').fill('1000');
  await row(`E2E VAT Arm ${stamp}`).getByLabel('Purchase price').fill('500');
  await dlg.getByTestId('vat-all').locator('input').fill('7');
  await dlg.getByTestId('vat-all-btn').click();
  await expect(row(`E2E VAT Shock ${stamp}`).getByLabel('VAT %')).toHaveValue(/^7(\.00)?$/);
  await expect(row(`E2E VAT Arm ${stamp}`).getByLabel('VAT %')).toHaveValue(/^7(\.00)?$/);
  await expect(row(`E2E VAT Leaf ${stamp}`).getByLabel('VAT %')).toHaveValue('');
  await expect(dlg.locator('.q-sum')).toContainText('2,675.00'); // (2000 + 500) × 1.07
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/rfqs/${D.rfq.id}/quotes`) && r.request().method() === 'POST');
  await dlg.getByRole('button', { name: 'Save' }).click();
  expect((await saved).ok()).toBe(true);
  expect(D.errors).toEqual([]);
});
