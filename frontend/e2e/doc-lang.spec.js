// E2E ภาษาเอกสาร A4 (กฎ D53): เอกสารอื่นนอกจากบิลขาย — ใบสั่งซื้อ, ใบเสนอราคาขาย, ใบเสนอราคางานซ่อม, ใบตรวจรถ
// ค่าตั้ง receipt_language = lo → เปิดแล้วเป็นภาษาลาว (หน้าจอเป็นอังกฤษ) → กด English / Thai แล้วเอกสารเปลี่ยนทันที · ไม่มี error ในหน้า
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ · คืนค่าตั้งภาษาเดิมหลังจบ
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
  D.before = (await api(request, 'GET', '/settings')).receipt_language;
  await api(request, 'PUT', '/settings', { receipt_language: 'lo' });
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E DL Supplier ${stamp}`, currency: 'THB' });
  D.prod = await api(request, 'POST', '/products', { name: `E2E DL Bumper ${stamp}`, unit: 'ຊິ້ນ', price_retail: 250000 });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E DL Customer ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
});
test.afterAll(async ({ request }) => {
  if (D.token) await api(request, 'PUT', '/settings', { receipt_language: D.before ?? 'ui' }).catch(() => {});
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});
const dlg = (page) => page.locator('.v-overlay--active .v-card').last();
async function switchLang(page, doc, { lo, en, th }) {
  await expect(doc).toContainText(lo);
  await dlg(page).getByRole('button', { name: 'English', exact: true }).click();
  await expect(doc).toContainText(en);
  await expect(doc).not.toContainText(lo);
  await dlg(page).getByRole('button', { name: 'Thai', exact: true }).click();
  await expect(doc).toContainText(th);
  expect(D.errors).toEqual([]);
}

test('purchase order print: Lao by default, English / Thai on click', async ({ page, request }) => {
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: D.prod.id, qty: 2, unit_price: '1000' }] });
  await page.goto(`/purchases/${po.id}`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Print' }).first().click();
  await switchLang(page, dlg(page).locator('.print-area'), { lo: 'ໃບສັ່ງຊື້', en: 'Purchase order', th: 'ใบสั่งซื้อ' });
});

test('sales quotation: Lao by default, English / Thai on click', async ({ page, request }) => {
  const q = await api(request, 'POST', '/quotations', { customer_id: D.cust.id, items: [{ item_type: 'product', product_id: D.prod.id, qty: 1 }] });
  await page.goto(`/quotations?open=${q.id}`);
  await switchLang(page, dlg(page).locator('.print-area'), { lo: 'ໃບສະເໜີລາຄາ', en: 'Quotation', th: 'ใบเสนอราคา' });
});

test('repair quotation and inspection sheet: Lao by default, English / Thai on click', async ({ page, request }) => {
  const veh = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `DL${stamp}`.slice(0, 12), brand: 'Toyota' });
  const job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: veh.id, odometer_in: 30000, symptom: `E2E DL ${stamp}`, system_ids: [] });
  await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'labor', description: `E2E DL Labor ${stamp}`, unit_price_thb: 50000 });
  let r = await api(request, 'POST', `/jobs/${job.id}/checks`, { kind: 'inspection' });
  const ins = r.checks.find((c) => c.kind === 'inspection');
  await api(request, 'POST', `/job-checks/${ins.id}/finish`, { na_reason: 'not_requested', results: ins.results.map((x, i) => ({ id: x.id, status: i === 0 ? 'good' : 'not_checked' })) });

  await page.goto(`/repairs/${job.id}`);
  await page.getByTestId('est-send').click(); // เมนู ສົ່ງ / ພິມ
  await page.getByTestId('est-quote').click();
  await switchLang(page, dlg(page).locator('.print-area'), { lo: 'ໃບສະເໜີລາຄາ', en: 'Quotation', th: 'ใบเสนอราคา' });
  await dlg(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.v-overlay--active .print-area')).toHaveCount(0);

  await page.getByTestId('ins-send').click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'View / print' }).click();
  const doc = dlg(page).locator('.print-area');
  await expect(doc).toContainText('ຜູ້ກວດ');
  await switchLang(page, doc, { lo: 'ໃບກວດລົດ', en: 'Vehicle inspection', th: 'ใบตรวจรถ' });
});
