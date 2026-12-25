// E2E หน้างานซ่อมบนมือถือ 375px: บรรทัดใบประเมินชื่ออะไหล่ยาวไม่ถูกตัด (เดิมเหลือ ~150px ตัดด้วย …) ทั้งหน้าไม่เลื่อนข้าง,
// หน้าต่างเบิกอะไหล่เห็นชื่อเต็ม, ช่างเปิดงานที่ไม่ได้รับมอบหมาย → มีปุ่มกลับไปกระดาน · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const NAME = `E2E RM Shock absorber OME Nitrocharger Sport ${stamp} (RH FRONT)`;
const D = {};

async function api(request, method, url, body, token = D.token) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  const tech = await (await request.post('/api/auth/login', { data: { username: 'technician', password: PASSWORD } })).json();
  D.tech = tech.token;
  const cats = await api(request, 'GET', '/categories');
  const cat = (cats.rows || cats).find((c) => !c.track_serial);
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E RM Supplier ${stamp}`, currency: 'THB' });
  D.p = await api(request, 'POST', '/products', { name: NAME, category_id: cat.id, unit: 'ຊິ້ນ', price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: D.p.id, qty: 3, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  const cust = await api(request, 'POST', '/customers', { name: `E2E RM Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  const veh = await api(request, 'POST', '/vehicles', { customer_id: cust.id, plate: `RM${stamp}`.slice(0, 12), brand: 'Toyota' });
  D.job = await api(request, 'POST', '/repairs', { customer_id: cust.id, vehicle_id: veh.id, odometer_in: 1000, symptom: `E2E RM ${stamp}`, system_ids: [], technician_ids: [tech.user.id] });
  const r = await api(request, 'POST', `/jobs/${D.job.id}/estimate-lines`, { line_type: 'part', product_id: D.p.id, qty: 2 });
  await api(request, 'POST', `/jobs/${D.job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id) });
  await api(request, 'POST', `/jobs/${D.job.id}/repair-status`, { status: 'repairing' });
  // งานที่ยังไม่เริ่มซ่อม ไม่มีช่าง = ช่างคนอื่นเปิดไม่ได้ (งานที่เริ่มแล้วช่างทุกคนเปิดได้เพื่อตรวจ QC)
  const veh2 = await api(request, 'POST', '/vehicles', { customer_id: cust.id, plate: `RN${stamp}`.slice(0, 12), brand: 'Toyota' });
  D.job2 = await api(request, 'POST', '/repairs', { customer_id: cust.id, vehicle_id: veh2.id, odometer_in: 1000, symptom: `E2E RM2 ${stamp}`, system_ids: [] });
});

async function open(page, token, path) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, token);
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

test('mobile job page: long part name shown whole, no sideways scroll, issue window shows the name', async ({ page }) => {
  await open(page, D.token, `/repairs/${D.job.id}`);
  const name = page.locator('.line .font-weight-medium', { hasText: NAME });
  await expect(name).toBeVisible();
  expect(await name.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.locator('.line').filter({ hasText: NAME }).getByRole('button', { name: /^Take$/ }).click();
  const dlgName = page.locator('.v-overlay--active .font-weight-medium', { hasText: NAME });
  await expect(dlgName).toBeVisible();
  expect(await dlgName.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
});

test('mobile: technician opening a job not assigned to them gets a back button to the board', async ({ page }) => {
  await open(page, D.tech, `/repairs/${D.job2.id}`);
  await page.getByTestId('job-err-back').click();
  await expect(page).toHaveURL(/\/repairs$/);
});
