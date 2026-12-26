// E2E เลข S/N ในหน้างานซ่อม (C62): อะไหล่หมวดที่เปิด S/N → เบิกแล้วแถวบอกว่ายังไม่ใส่ → ใส่ทีละชิ้น (Enter ไปช่องถัดไป)
// → คืนอะไหล่จนเหลือน้อยกว่าเลข = ปุ่มคืนปิด + บอกให้ลบเลขก่อน → หน้าบิลเห็นเลขเดียวกัน · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};
const SN1 = `E2E-RSN-${stamp}-1`;
const SN2 = `E2E-RSN-${stamp}-2`;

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
  const techId = (await (await request.post('/api/auth/login', { data: { username: 'technician', password: PASSWORD } })).json()).user.id;
  const cat = await api(request, 'POST', '/categories', { name: `E2E RSN Cam ${stamp}`, sku_prefix: `R${stamp.slice(-5)}`, track_serial: true });
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E RSN Supplier ${stamp}`, currency: 'THB' });
  D.p = await api(request, 'POST', '/products', { name: `E2E RSN Dashcam ${stamp}`, category_id: cat.id, unit: 'ຊິ້ນ', price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: D.p.id, qty: 3, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  const cust = await api(request, 'POST', '/customers', { name: `E2E RSN Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  const veh = await api(request, 'POST', '/vehicles', { customer_id: cust.id, plate: `RS${stamp}`.slice(0, 12), brand: 'Toyota' });
  D.job = await api(request, 'POST', '/repairs', { customer_id: cust.id, vehicle_id: veh.id, odometer_in: 1000, symptom: `E2E RSN ${stamp}`, system_ids: [], technician_ids: [techId] });
  const r = await api(request, 'POST', `/jobs/${D.job.id}/estimate-lines`, { line_type: 'part', product_id: D.p.id, qty: 2 });
  const a = await api(request, 'POST', `/jobs/${D.job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id) });
  D.line = a.estimate_lines[0];
  D.order_id = a.order_id;
  await api(request, 'POST', `/jobs/${D.job.id}/repair-status`, { status: 'repairing' });
  await api(request, 'POST', `/jobs/${D.job.id}/part-issues`, { estimate_line_id: D.line.id, qty: 2 });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});
const dlg = (page) => page.locator('.v-overlay--active .v-card').last();

test('repair page: issued part shows missing S/N → enter 2 with Enter → shown on the repair page and on the bill', async ({ page }) => {
  await page.goto(`/repairs/${D.job.id}`);
  const row = page.getByTestId('sn-row');
  await expect(row).toContainText('S/N missing for 2 item(s)');
  await row.getByRole('button', { name: 'Add S/N' }).click();
  await expect(page.getByTestId('sn-input-0').locator('input')).toBeFocused();
  await page.keyboard.type(SN1); await page.keyboard.press('Enter');
  await expect(page.getByTestId('sn-input-1').locator('input')).toBeFocused();
  await page.keyboard.type(SN2); await page.keyboard.press('Enter'); // ช่องสุดท้าย = บันทึก
  await expect(row).toContainText(`S/N: ${SN1}, ${SN2}`);
  await expect(row).not.toContainText('missing');

  await page.goto(`/orders/${D.order_id}`);
  await expect(page.getByTestId('sn-row')).toContainText(`S/N: ${SN1}, ${SN2}`);
  await expect(page.getByTestId('sn-missing')).toHaveCount(0);
  expect(D.errors).toEqual([]);
});

test('return 1 part while 2 S/N are recorded: Return is disabled and says remove the S/N first; after editing it returns', async ({ page, request }) => {
  const j = await api(request, 'GET', `/jobs/${D.job.id}`);
  if (!j.order.items[0].serials?.length) await api(request, 'PUT', `/jobs/${D.job.id}/serials`, { estimate_line_id: D.line.id, serials: [SN1, SN2] });
  await page.goto(`/repairs/${D.job.id}`);
  await page.getByRole('button', { name: 'Return', exact: true }).click();
  const go = dlg(page).getByRole('button', { name: 'Return', exact: true });
  await expect(dlg(page).getByTestId('sn-return-first')).toContainText('This part has 2 S/N');
  await expect(go).toBeDisabled();
  await dlg(page).getByTestId('sn-return-first').getByRole('button', { name: 'Edit S/N' }).click();
  await dlg(page).getByTestId('sn-input-1').locator('input').fill('');
  await dlg(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('sn-row')).toContainText(`S/N: ${SN1}`);
  await page.getByRole('button', { name: 'Return', exact: true }).click();
  await expect(dlg(page).getByTestId('sn-return-first')).toHaveCount(0);
  await dlg(page).getByRole('button', { name: 'Return', exact: true }).click();
  await expect(page.getByTestId('sn-row')).toContainText(`S/N: ${SN1}`);
  await expect(page.getByTestId('sn-row')).not.toContainText('missing');
  const after = await api(request, 'GET', `/jobs/${D.job.id}`);
  expect(after.estimate_lines[0].issued_qty).toBe(1);
  expect(D.errors).toEqual([]);
});
