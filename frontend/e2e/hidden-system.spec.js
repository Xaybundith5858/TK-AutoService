// ซ่อนระบบงานซ่อม (ปิดใช้) แล้วใบงานเดิมที่ใช้ระบบนั้นต้องทำต่อได้: บันทึกข้อมูลได้ + ช่างแจ้งปัญหาได้ · ใบใหม่เลือกระบบที่ซ่อนไม่ได้
import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const PASSWORD = fs.readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8').match(/^TEST_PASSWORD=(.*)$/m)[1].trim();
const D = { tk: {} };
const call = (request, method, url, data, role = 'owner') => request.fetch(`/api${url}`, { method, data, headers: { Authorization: `Bearer ${D.tk[role]}` } });
async function api(...a) {
  const res = await call(...a);
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${a[1]} ${a[2]} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}

test.beforeAll(async ({ request }) => {
  if (!(await (await request.get('/api/health')).json()).test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'technician']) D.tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  const me = await api(request, 'GET', '/auth/me', undefined, 'technician');
  const stamp = String(Date.now()).slice(-7);
  D.sys = await api(request, 'POST', '/repair-systems', { name: `E2E HS ${stamp}`, name_en: `E2E HS ${stamp}`, is_active: true });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E HS ${stamp}`, phone: `0205${stamp}` });
  D.car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `HS${stamp}`, brand: 'Toyota', model: 'Vigo' });
  D.job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: D.car.id, odometer_in: 100, symptom: 'Rough idle', system_ids: [D.sys.id], technician_ids: [me.id ?? me.user.id] });
  await api(request, 'PUT', `/repair-systems/${D.sys.id}`, { is_active: false });
});

test('a job on a hidden system can still be saved, a new system must be active', async ({ request }) => {
  const saved = await call(request, 'PUT', `/jobs/${D.job.id}`, { system_ids: [D.sys.id], symptom: 'Rough idle when cold' });
  expect(saved.status()).toBe(200);
  expect((await api(request, 'GET', `/jobs/${D.job.id}`)).system_ids).toEqual([D.sys.id]);
  // เอาออกแล้วใส่กลับไม่ได้ + ใบใหม่ใช้ไม่ได้
  await api(request, 'PUT', `/jobs/${D.job.id}`, { system_ids: [] });
  expect((await call(request, 'PUT', `/jobs/${D.job.id}`, { system_ids: [D.sys.id] })).status()).toBe(400);
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `HT${Date.now() % 1e7}`, brand: 'Toyota', model: 'Vigo' });
  expect((await call(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1, symptom: 'x', system_ids: [D.sys.id] })).status()).toBe(400);
});

test('the technician can report a problem on a job whose system is hidden', async ({ browser, request }) => {
  const systems = [D.sys.id];
  await api(request, 'PUT', `/repair-systems/${D.sys.id}`, { is_active: true });
  await api(request, 'PUT', `/jobs/${D.job.id}`, { system_ids: systems });
  await api(request, 'PUT', `/repair-systems/${D.sys.id}`, { is_active: false });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript((t) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', 'en'); }, D.tk.technician);
  const p = await ctx.newPage();
  await p.goto(`/repairs/${D.job.id}`);
  await p.getByTestId('tw-finding').or(p.locator('button.v-btn:has(.mdi-alert-circle-outline)')).first().click();
  const sys = p.getByTestId('finding-system');
  await expect(sys).toBeVisible();
  await expect(p.getByTestId('finding-dialog').or(p.locator('.v-dialog.v-overlay--active')).last()).toContainText('Weak battery');
  await expect(sys).not.toContainText(String(D.sys.id)); // เลข id ต้องไม่โผล่แทนชื่อ
  await ctx.close();
});
