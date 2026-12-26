// E2E เลข S/N ต่อชิ้น (ข้อสมมติ C62): สวิตช์ในหมวดสินค้า → ขายแล้วบิลบอกว่ายังไม่ใส่ → ใส่ทีละชิ้น (Enter ไปช่องถัดไป เหมือนยิงบาร์โค้ด)
// → พิมพ์บนบิล A4 + ใบเสร็จ 80mm → ค้นใน Ctrl+K → คืนของต้องเลือกเลข · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};
const SN1 = `E2E-SN-${stamp}-1`;
const SN2 = `E2E-SN-${stamp}-2`;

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
  D.cat = await api(request, 'POST', '/categories', { name: `E2E SN Cam ${stamp}`, sku_prefix: `S${stamp.slice(-5)}`, track_serial: true });
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E SN Supplier ${stamp}`, currency: 'THB' });
  const p = await api(request, 'POST', '/products', { name: `E2E SN Dashcam ${stamp}`, category_id: D.cat.id, unit: 'ຊິ້ນ', price_retail: 100000, warranty_months: 12 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: p.id, qty: 3, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  D.sale = await api(request, 'POST', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 2 }], payments: [{ method: 'cash', currency: 'THB', amount: '2000.00' }], deliver_now: true });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});
const dlg = (page) => page.locator('.v-overlay--active .v-card').last();

test('category form has the S/N switch; list shows the S/N chip', async ({ page }) => {
  await page.goto('/master?tab=categories');
  // ค้นชื่อก่อน: ฐานทดสอบมีหมวดสะสมจากการรันหลายรอบ หมวดใหม่อาจอยู่หน้าที่ 2
  await page.locator('main').getByRole('textbox', { name: 'Search' }).fill(D.cat.name);
  const row = page.locator('tr').filter({ hasText: D.cat.name });
  await expect(row.locator('.v-chip').filter({ hasText: 'S/N' })).toBeVisible();
  await row.click();
  await expect(dlg(page).getByLabel('Record S/N per item')).toBeChecked();
  expect(D.errors).toEqual([]);
});

test('bill: missing S/N warning → enter 2 serials with Enter (scanner) → shown, printed on A4 and 80mm, found by Ctrl+K', async ({ page }) => {
  await page.goto(`/orders/${D.sale.id}`);
  await expect(page.getByTestId('sn-missing')).toContainText('2 item(s)');
  await page.getByTestId('sn-row').getByRole('button', { name: 'Add S/N' }).click();
  await expect(page.getByTestId('sn-input-0').locator('input')).toBeFocused();
  await page.keyboard.type(SN1); await page.keyboard.press('Enter');
  await expect(page.getByTestId('sn-input-1').locator('input')).toBeFocused();
  await page.keyboard.type(SN2); await page.keyboard.press('Enter'); // ช่องสุดท้าย = บันทึก
  await expect(page.getByTestId('sn-row')).toContainText(`S/N: ${SN1}, ${SN2}`);
  await expect(page.getByTestId('sn-missing')).toHaveCount(0);

  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Sales order' }).first().click();
  await expect(dlg(page).locator('.print-area')).toContainText(`S/N: ${SN1}, ${SN2}`);
  await dlg(page).getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto(`/receipt/${D.sale.id}`);
  await expect(page.getByTestId('rc-sn')).toHaveText(`S/N: ${SN1}, ${SN2}`);

  await page.goto('/');
  await page.getByRole('button', { name: /Search products, bills/ }).click(); // ปุ่มเดียวกับ Ctrl+K
  await page.keyboard.type(SN2);
  const hit = page.locator('.gs-group').filter({ hasText: 'Serial numbers' });
  await expect(hit).toContainText(SN2);
  await expect(hit).toContainText(D.sale.number);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/orders/${D.sale.id}$`));
  expect(D.errors).toEqual([]);
});

test('return 1 item: must pick which S/N comes back; picked one shows as returned', async ({ page, request }) => {
  // ไม่พึ่งเทสต์ก่อนหน้า (รันซ้ำแยกได้): ใส่เลขผ่าน API ถ้ายังไม่มี
  const cur = await api(request, 'GET', `/sales-orders/${D.sale.id}`);
  if (!cur.items[0].serial_count) await api(request, 'PUT', `/sales-order-items/${cur.items[0].id}/serials`, { serials: [SN1, SN2] });
  await page.goto(`/orders/${D.sale.id}`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Return items' }).first().click();
  await dlg(page).getByRole('textbox', { name: 'Qty' }).fill('1');
  const pick = dlg(page).getByTestId('sn-pick');
  await expect(pick).toContainText('Pick the S/N coming back (1)');
  const go = dlg(page).getByRole('button', { name: 'Return items', exact: true });
  await expect(go).toBeDisabled();
  await pick.locator('.v-chip').filter({ hasText: SN2 }).click();
  await expect(go).toBeEnabled();
  await go.click();
  await expect(page.getByTestId('sn-row')).toContainText(`S/N: ${SN1}`);
  await expect(page.getByTestId('sn-row').locator('.sn-ret')).toHaveText(`${SN2} (Returned)`);
  const o = await api(request, 'GET', `/sales-orders/${D.sale.id}`);
  expect(o.items[0].serials.map((s) => [s.serial, s.status])).toEqual([[SN1, 'sold'], [SN2, 'returned']]);
  expect(D.errors).toEqual([]);
});
