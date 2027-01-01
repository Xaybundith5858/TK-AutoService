// E2E ใบประเมินงานซ่อม: เลือกอะไหล่ร้านแล้วช่องราคาขึ้นราคาตั้งของลูกค้าคนนี้ทันที (เหมือนที่ server ใส่ให้ตอนบันทึก)
// ลูกค้าระดับส่ง → ราคาส่ง · ไม่มีราคาส่ง → ปลีก · ไม่มีราคาเลย → ว่าง + เตือน · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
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
  const cat = await api(request, 'POST', '/categories', { name: `E2E EP Cat ${stamp}`, sku_prefix: `E${stamp.slice(-5)}` });
  await api(request, 'POST', '/products', { name: `E2E EP Both ${stamp}`, category_id: cat.id, unit: 'ຊິ້ນ', price_retail: 100000, price_wholesale: 80000 });
  await api(request, 'POST', '/products', { name: `E2E EP Retail ${stamp}`, category_id: cat.id, unit: 'ຊິ້ນ', price_retail: 50000 });
  await api(request, 'POST', '/products', { name: `E2E EP NoPrice ${stamp}`, category_id: cat.id, unit: 'ຊິ້ນ' });
  const cust = await api(request, 'POST', '/customers', { name: `E2E EP Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8), price_level: 'wholesale' });
  const veh = await api(request, 'POST', '/vehicles', { customer_id: cust.id, plate: `EP${stamp}`.slice(0, 12), brand: 'Toyota' });
  D.job = await api(request, 'POST', '/repairs', { customer_id: cust.id, vehicle_id: veh.id, odometer_in: 1000, symptom: `E2E EP ${stamp}`, system_ids: [] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});
const dlg = (page) => page.locator('.v-overlay--active .v-card').last();

async function pick(page, name) {
  await page.getByRole('button', { name: 'Add line', exact: true }).click();
  await dlg(page).getByRole('button', { name: 'Shop part' }).click();
  await dlg(page).getByRole('combobox', { name: 'Search and add product' }).fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).first().click();
  return dlg(page).getByRole('textbox', { name: 'Unit price' });
}

test('shop part: price box fills with the customer price level; falls back to retail; no price = blank + warning', async ({ page }) => {
  await page.goto(`/repairs/${D.job.id}`);

  let price = await pick(page, `E2E EP Both ${stamp}`);
  await expect(price).toHaveValue(/^800(\.00)?$|^800$/);
  await expect(dlg(page)).toContainText("This customer's list price");
  await dlg(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/1 × ฿800\.00/)).toBeVisible();

  price = await pick(page, `E2E EP Retail ${stamp}`);
  await expect(price).toHaveValue(/^500/);
  await dlg(page).getByRole('button', { name: 'Cancel', exact: true }).click();

  price = await pick(page, `E2E EP NoPrice ${stamp}`);
  await expect(price).toHaveValue('');
  await expect(dlg(page)).toContainText('This item has no selling price yet');
  expect(D.errors).toEqual([]);
});
