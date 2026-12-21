// E2E งานซ่อม workflow A/B/C/F (RQ-24…30): ส่งรถคืนไม่ซ่อม · ค่ากวดวิเคราะ → ผลกวดวิเคราะ → ใบเสนอราคา · QC ไม่ผ่าน → งานต้องแก้ → แจ้งแก้แล้ว
// สร้างข้อมูลของตัวเองผ่าน API (ชื่อ "E2E … เวลา") · ไม่รันถ้า backend ไม่ใช่ฐานทดสอบ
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
// รถคันใหม่ต่องาน — กฎ C41 รถหนึ่งคันมีงานเปิดได้งานเดียวจนปิดบิล (เทสต์ C ทิ้งงานเปิดไว้)
const newJob = async (request, symptom) => {
  const veh = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `E${stamp}${symptom}`.slice(0, 12), brand: 'Toyota' });
  return api(request, 'POST', '/repairs', {
    customer_id: D.cust.id, vehicle_id: veh.id, odometer_in: 40000, symptom: `E2E ${symptom} ${stamp}`, system_ids: [], technician_ids: [D.tech.id],
  });
};

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (health.missing_tables?.length) throw new Error(`test DB is missing tables: ${health.missing_tables.join(', ')}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  const users = await api(request, 'GET', '/users?limit=100');
  D.tech = (users.rows || users).find((u) => u.username === 'technician');
  D.cust = await api(request, 'POST', '/customers', { name: `E2E Repair ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.svc = await api(request, 'POST', '/services', { name: `E2E Diagnosis ${stamp}`, price: 50000, is_diagnosis: true });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});
const dialog = (page) => page.locator('.v-overlay--active .v-card').last();

test('A: return the car without repair — separate from cancel, reason + odometer, no bill', async ({ page, request }) => {
  const job = await newJob(request, 'return');
  await page.goto(`/repairs/${job.id}`);
  // แก้ใบรับ / ส่งรถคืน / ยกเลิก อยู่ในเมนู ⋮ "More" ของหัวหน้า (UX audit F8)
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Return car (no repair)' }).click();
  const dlg = dialog(page);
  await dlg.getByLabel('Odometer out').fill('39999');
  await expect(dlg.getByRole('button', { name: 'Return car', exact: true })).toBeDisabled();
  await dlg.getByLabel('Odometer out').fill('40002');
  await dlg.getByRole('button', { name: 'Return car', exact: true }).click();
  await expect(page.getByText('Returned, not repaired').first()).toBeVisible();
  await expect(page.getByText('Customer does not want repair')).toBeVisible();
  await expect(page.getByText('40,002 km')).toBeVisible();
  await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
  const saved = await api(request, 'GET', `/jobs/${job.id}`);
  expect([saved.repair_status, saved.return_reason, saved.order_id]).toEqual(['cancelled', 'not_wanted', null]);
});

test('C: diagnosis fee → approve → diagnosis result → add recommendation to the quote → close bill without repair', async ({ page, request }) => {
  const job = await newJob(request, 'diagnosis');
  await page.goto(`/repairs/${job.id}`);
  await page.getByTestId('est-add-more').click(); // ค่ากวดวิเคราะอยู่ใน ▾ ของปุ่มเพิ่มรายการ
  await page.getByTestId('est-add-diag').click();
  let dlg = dialog(page);
  await expect(dlg.getByText('Diagnosis fee (charged separately, not deducted from repair)')).toBeVisible();
  // คลิกก่อนพิมพ์: ถ้าพิมพ์ระหว่างหน้าต่างกำลังเปิด รายการตัวเลือกบางครั้งไม่ขึ้น (เคยพลาด 2 ใน 9 รอบ)
  const svcBox = dlg.getByRole('combobox', { name: 'Service' });
  await svcBox.click();
  await svcBox.fill(`E2E Diagnosis ${stamp}`);
  await page.getByRole('option', { name: new RegExp(`E2E Diagnosis ${stamp}`) }).click();
  await dlg.getByLabel('What will be checked').fill('Wiring and fuses');
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('What will be checked: Wiring and fuses')).toBeVisible();
  await expect(page.getByText('Record the customer approval of the diagnosis fee first')).toBeVisible();

  const lines = (await api(request, 'GET', `/jobs/${job.id}`)).estimate_lines;
  expect(lines[0].is_diagnosis).toBe(true);
  await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [lines[0].id] });
  await page.reload();
  await page.getByRole('button', { name: 'Start diagnosis' }).click();
  dlg = dialog(page);
  await expect(dlg.getByRole('button', { name: 'Finish diagnosis' })).toBeDisabled();
  await dlg.getByLabel('Findings *').fill('Cylinder 3 spark plug worn');
  await dlg.getByRole('button', { name: 'Add item' }).click();
  await dlg.locator('.dg-row input').first().fill('Replace spark plugs');
  await dlg.locator('.dg-row').getByRole('button', { name: 'Critical' }).click();
  await dlg.getByRole('button', { name: 'Finish diagnosis' }).click();
  const card = page.locator('section', { hasText: 'Diagnosis result' }).first();
  await expect(card).toContainText('Cylinder 3 spark plug worn');
  await card.getByRole('button', { name: 'Add to quote' }).click();
  await expect(card).toContainText('In the estimate');
  await expect(page.getByText('Replace spark plugs (ຈາກຜົນກວດວິເຄາະ)')).toBeVisible();
  // ลูกค้าไม่ซ่อมต่อ → ปิดบิลได้โดยไม่เริ่มซ่อม (ไม่ต้อง QC)
  const pending = (await api(request, 'GET', `/jobs/${job.id}`)).estimate_lines.filter((l) => l.status === 'pending');
  await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [], declined_ids: pending.map((l) => l.id) });
  await page.reload();
  await expect(page.getByRole('button', { name: /close bill/i }).first()).toBeEnabled();
});

test('F: failed QC lists the work to fix and "Fixed, send to QC" marks it on the board', async ({ page, request }) => {
  const job = await newJob(request, 'qc');
  let r = await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'labor', description: `E2E Shock ${stamp}`, unit_price_thb: 100000 });
  await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id) });
  const line = r.estimate_lines[0];
  await api(request, 'POST', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
  r = await api(request, 'POST', `/jobs/${job.id}/checks`, { kind: 'qc' });
  const qc = r.checks.find((c) => c.kind === 'qc' && c.status === 'draft');
  await api(request, 'POST', `/job-checks/${qc.id}/finish`, { results: qc.results.map((x, i) => (i === 0
    ? { id: x.id, status: 'fail', estimate_line_id: line.id, assignee_id: D.tech.id, action: 'Retorque bolts' } : { id: x.id, status: 'pass' })) });
  await page.goto(`/repairs/${job.id}`);
  const card = page.locator('section', { hasText: 'Work to fix' }).first();
  await expect(card).toContainText('How to fix: Retorque bolts');
  await expect(card).toContainText(`E2E Shock ${stamp}`);
  await card.getByRole('button', { name: 'Fixed, send to QC' }).click();
  await expect(card).toContainText('marked fixed');
  await page.goto('/repairs');
  await expect(page.locator('.chip', { hasText: 'Fixed, waiting QC' }).first()).toBeVisible();
});
