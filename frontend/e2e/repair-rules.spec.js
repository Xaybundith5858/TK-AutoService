// E2E กฎงานซ่อมบนหน้าจอ: ฝ่ายขายไม่มีปุ่ม QC (RQ-19) และปิดบิลด้วยจำนวนเกินที่เบิกไม่ได้ (RQ-10) · QC ไม่ผ่านต้องเขียนเหตุผลก่อนบันทึก
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};

async function api(request, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.owner}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
const login = async (request, username) => (await (await request.post('/api/auth/login', { data: { username, password: PASSWORD } })).json());
async function startedJob(request, tag) {
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `${tag}${stamp}`.slice(0, 12), brand: 'Toyota' });
  const job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: `E2E ${tag}`, system_ids: [], technician_ids: [D.techId] });
  const r = await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'part', product_id: D.part.id, qty: 2 });
  await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id) });
  await api(request, 'POST', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
  return job;
}
const open = async (page, token, url) => {
  await page.addInitScript(([t]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', 'en'); }, [token]);
  await page.goto(url);
};

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.owner = (await login(request, 'owner')).token;
  D.sales = (await login(request, 'sales')).token;
  D.techId = (await login(request, 'technician')).user.id;
  D.cust = await api(request, 'POST', '/customers', { name: `E2E RR Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.part = await api(request, 'POST', '/products', { name: `E2E RR Part ${stamp}`, price_retail: 100000 });
});

test('sales: no QC button, cannot bill more parts than were taken', async ({ page, request }) => {
  const job = await startedJob(request, 'RS');
  await open(page, D.sales, `/repairs/${job.id}`);
  await expect(page.getByText(`E2E RR Part ${stamp}`).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Run QC round/ })).toHaveCount(0);
  const r = await api(request, 'POST', `/jobs/${job.id}/checks`, { kind: 'qc' });
  const qc = r.checks.find((c) => c.kind === 'qc');
  await api(request, 'POST', `/job-checks/${qc.id}/finish`, { results: qc.results.map((x) => ({ id: x.id, status: 'pass' })) });
  await page.goto(`/repairs/${job.id}?act=close`);
  const dlg = page.locator('.v-overlay--active .v-card').last();
  await dlg.getByLabel('Used').fill('1');
  await expect(dlg).toContainText('More used than taken');
  await expect(dlg.getByRole('button').last()).toBeDisabled();
});

test('manager: a failed QC item needs a reason before saving; job shows it', async ({ page, request }) => {
  const job = await startedJob(request, 'RM');
  await open(page, D.owner, `/repairs/${job.id}`);
  await page.getByRole('button', { name: /Run QC round/ }).click();
  const dlg = page.locator('.v-overlay--active .v-card').last();
  const rows = dlg.getByRole('button', { name: 'Pass', exact: true });
  await expect(rows.first()).toBeVisible();
  for (let i = 1; i < await rows.count(); i += 1) await rows.nth(i).click();
  await dlg.getByRole('button', { name: 'Fail', exact: true }).first().click();
  await expect(dlg.getByTestId('qc-reason')).toBeVisible();
  const save = dlg.locator('.v-card-actions .v-btn').last();
  await expect(save).toBeDisabled();
  await dlg.locator('.rework input[maxlength="255"]').fill('Retighten');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('How to fix: Retighten').first()).toBeVisible();
});
