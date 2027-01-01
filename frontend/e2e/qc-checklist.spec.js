// E2E QC ตามประเภทงาน (กฎ C108–C113): ใบ QC งานติดตั้ง/งานซ่อม · ข้อบังคับ/ไม่บังคับ · ไม่ผ่าน/N/A ต้องมีเหตุผล · รอบใหม่คัดลอกข้อผ่าน
// ขั้นที่พบปัญหา · มือถือไม่ล้นจอ · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { tk: {}, ids: {} };

async function api(request, role, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.tk[role]}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${role} ${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function open(browser, role, url, { width = 1366, locale = 'lo', theme = 'dark' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } }); // AxeBuilder ต้องใช้ context ของตัวเอง
  const p = await ctx.newPage();
  p.close = () => ctx.close(); // ปิดหน้า = ปิด context ของหน้านั้น
  await p.addInitScript(([tk, lc, th]) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', lc); localStorage.setItem('tk_theme', th); }, [D.tk[role], locale, theme]);
  await p.goto(url);
  return p;
}
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  const login = async (username) => {
    const b = await (await request.post('/api/auth/login', { data: { username, password: PASSWORD } })).json();
    if (!b?.user) throw new Error(`login ${username}: ${JSON.stringify(b)}`);
    return b;
  };
  const o = await login('owner');
  D.tk.owner = o.token;
  const ul = await api(request, 'owner', 'GET', '/users?limit=500');
  const users = Array.isArray(ul) ? ul : (ul.rows || []);
  for (const [key, username, role] of [['sales', 'e2e_sales', 'sales'], ['technician', 'e2e_tech', 'technician'], ['technician2', 'e2e_tech2', 'technician']]) {
    const u = users.find((x) => x.username === username);
    if (u) await api(request, 'owner', 'PUT', `/users/${u.id}`, { password: PASSWORD, role, is_active: true });
    else await api(request, 'owner', 'POST', '/users', { username, full_name: `E2E ${username}`, role, password: PASSWORD });
    const b = await login(username);
    D.tk[key] = b.token; D.ids[key] = b.user.id;
  }
  const systems = (await api(request, 'owner', 'GET', '/repair-systems?active=1&limit=100')).rows;
  D.wheel = systems.find((x) => x.name === 'ລໍ້ແມັກ ແລະ ຢາງລົດ');
  if (!D.wheel) throw new Error('migration 036 not run on this DB');
  D.svc = await api(request, 'owner', 'POST', '/services', { name: `E2E QC Wheel ${stamp}`, price: 50000, qc_required: true, repair_system_id: D.wheel.id });
  D.cust = await api(request, 'owner', 'POST', '/customers', { name: `E2E QC Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.veh = await api(request, 'owner', 'POST', '/vehicles', { customer_id: D.cust.id, plate: `QC${stamp}`.slice(0, 12), brand: 'Toyota' });
});

test('install QC: wheel checklist, required vs optional, fail needs a reason, round 2 copies passed items', async ({ browser, request }) => {
  const job = await api(request, 'sales', 'POST', '/jobs', {
    scheduled_at: new Date().toISOString(), technician_ids: [D.ids.technician],
    order: { customer_id: D.cust.id, vehicle_id: D.veh.id, items: [{ item_type: 'service', service_id: D.svc.id, qty: 1 }] },
  });
  await api(request, 'technician', 'POST', `/jobs/${job.id}/start`);
  await api(request, 'technician', 'POST', `/jobs/${job.id}/complete`, {});

  const q = await open(browser, 'technician2', `/jobs/${job.id}`, { locale: 'th' });
  await q.getByTestId('ij-qc').click();
  const dlg = q.getByRole('dialog');
  const passBtns = dlg.locator('[data-testid^="ij-qc-pass-"]');
  await expect(passBtns).toHaveCount(9 + 8); // ทั่วไป 9 + ล้อ/ยาง 8
  const n = 17;
  await expect(dlg.getByText('ไม่บังคับ')).toHaveCount(3); // ลองขับ + 2 ข้อของล้อ
  await expect(q.getByTestId('ij-qc-save')).toBeDisabled();
  // ตอบเฉพาะข้อบังคับ → บันทึกได้ · ข้อแรกไม่ผ่าน ไม่มีเหตุผล = บันทึกไม่ได้
  const rows = dlg.locator('.qc-it');
  for (let i = 0; i < n; i += 1) {
    const row = rows.nth(i);
    if (await row.getByText('ไม่บังคับ').count()) continue;
    await row.locator(i === 0 ? '[data-testid^="ij-qc-fail-"]' : '[data-testid^="ij-qc-pass-"]').click();
  }
  await expect(dlg).toContainText('เขียนเหตุผลข้อที่ไม่ผ่าน');
  await expect(q.getByTestId('ij-qc-save')).toBeDisabled();
  await rows.nth(0).locator('input').fill('E2E nut loose');
  await expect(dlg).toContainText('ไม่ผ่าน QC · ส่งกลับให้ช่างแก้');
  await q.getByTestId('ij-qc-save').click();
  await q.waitForURL(/\/jobs$/); // ไม่ผ่าน → กลับไปหาช่างในงาน
  await q.close();
  let j = await api(request, 'owner', 'GET', `/jobs/${job.id}`);
  expect(j.install_status).toBe('in_progress');
  expect(j.qc_checks.at(-1).result).toBe('fail');

  await api(request, 'technician', 'POST', `/jobs/${job.id}/complete`, {});
  const r = await open(browser, 'owner', `/jobs/${job.id}`, { width: 375, locale: 'lo' });
  await r.getByTestId('ij-qc').click();
  const d2 = r.getByRole('dialog');
  await expect(d2.getByText('ຮອບກ່ອນຜ່ານແລ້ວ (ຄັດລອກມາ ແກ້ໄດ້)').first()).toBeVisible();
  expect(await overflow(r)).toBeLessThanOrEqual(1);
  await d2.locator('.qc-it').nth(0).locator('[data-testid^="ij-qc-pass-"]').click();
  await r.getByTestId('ij-qc-save').click();
  await expect(r.locator('.status').first()).toHaveText('ພ້ອມສົ່ງມອບ');
  j = await api(request, 'owner', 'GET', `/jobs/${job.id}`);
  expect(j.qc_checks.map((c) => c.result)).toEqual(['fail', 'pass']);
  await r.close();
});

test('repair QC: optional chip, required N/A needs a reason, finding shows the step it was found at', async ({ browser, request }) => {
  const car = await api(request, 'owner', 'POST', '/vehicles', { customer_id: D.cust.id, plate: `QR${stamp}`.slice(0, 12), brand: 'Isuzu' });
  const job = await api(request, 'sales', 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: 'E2E QC', system_ids: [D.wheel.id], technician_ids: [D.ids.technician] });
  const prob = (await api(request, 'owner', 'GET', '/repair-problems?kind=problem&active=1&limit=500')).rows.find((x) => x.repair_system_id === D.wheel.id);
  await api(request, 'technician', 'POST', `/jobs/${job.id}/notes`, { kind: 'finding', repair_system_id: D.wheel.id, problem_ids: [prob.id] });
  const e = await api(request, 'sales', 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'labor', description: 'E2E balance', qty: 1, unit_price_thb: 20000 });
  await api(request, 'sales', 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: e.estimate_lines.map((l) => l.id), declined_ids: [] });
  await api(request, 'technician', 'POST', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
  await api(request, 'owner', 'PUT', '/settings', { tech_test_required: false });

  const p = await open(browser, 'owner', `/repairs/${job.id}`, { locale: 'th' });
  await expect(p.getByTestId('finding-stage').first()).toHaveText(/พบตอนรับรถ/);
  await p.getByRole('button', { name: 'ตรวจ QC รอบ 1' }).click();
  const dlg = p.getByRole('dialog');
  await expect(dlg.getByText('ไม่บังคับ').first()).toBeVisible();
  const it = dlg.locator('.it').first();
  await it.getByRole('button', { name: 'ไม่เกี่ยว' }).click();
  await expect(it.getByRole('button', { name: 'ไม่เกี่ยว' })).toHaveAttribute('aria-pressed', 'true');
  for (const row of (await dlg.locator('.it').all()).slice(1)) if (!(await row.getByText('ไม่บังคับ').count())) await row.getByRole('button', { name: 'ผ่าน', exact: true }).click();
  await expect(p.getByTestId('qc-na-reason')).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'บันทึกผล QC' })).toBeDisabled();
  await it.getByRole('textbox').fill('E2E not fitted');
  await dlg.getByRole('button', { name: 'บันทึกผล QC' }).click();
  await expect.poll(async () => (await api(request, 'owner', 'GET', `/jobs/${job.id}`)).qc.state).toBe('pass');
  await p.close();
});

test('QC sheets fit 1366 / 768 / 375 in both themes, no axe issues', async ({ browser, request }) => {
  test.setTimeout(300_000);
  const shot = async (p, name) => { if (process.env.E2E_SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); } };
  const axe = async (p) => (await new AxeBuilder({ page: p }).include('.v-overlay--active .v-card').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations.map((x) => `${x.id} ${x.nodes[0].target}`);
  const inst = await api(request, 'sales', 'POST', '/jobs', {
    scheduled_at: new Date().toISOString(), technician_ids: [D.ids.technician],
    order: { customer_id: D.cust.id, vehicle_id: D.veh.id, items: [{ item_type: 'service', service_id: D.svc.id, qty: 1 }] },
  });
  await api(request, 'technician', 'POST', `/jobs/${inst.id}/start`);
  await api(request, 'technician', 'POST', `/jobs/${inst.id}/complete`, {});
  const car = await api(request, 'owner', 'POST', '/vehicles', { customer_id: D.cust.id, plate: `QL${stamp}`.slice(0, 12), brand: 'Isuzu' });
  const rep = await api(request, 'sales', 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: 'E2E QC look', system_ids: [D.wheel.id], technician_ids: [D.ids.technician] });
  const e = await api(request, 'sales', 'POST', `/jobs/${rep.id}/estimate-lines`, { line_type: 'labor', description: 'E2E look', qty: 1, unit_price_thb: 20000 });
  await api(request, 'sales', 'POST', `/jobs/${rep.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: e.estimate_lines.map((l) => l.id), declined_ids: [] });
  await api(request, 'technician', 'POST', `/jobs/${rep.id}/repair-status`, { status: 'repairing' });
  await api(request, 'owner', 'POST', `/jobs/${rep.id}/checks`, { kind: 'qc' });
  for (const theme of ['dark', 'light']) {
    for (const width of [1366, 768, 375]) {
      const a = await open(browser, 'owner', `/jobs/${inst.id}`, { width, theme });
      await a.getByTestId('ij-qc').click();
      const dlg = a.getByRole('dialog');
      await dlg.locator('[data-testid^="ij-qc-fail-"]').first().click();
      await expect(dlg.getByText('ບໍ່ບັງຄັບ').first()).toBeVisible();
      expect(await overflow(a), `install ${theme} ${width}`).toBeLessThanOrEqual(1);
      expect(await axe(a), `install axe ${theme} ${width}`).toEqual([]);
      await shot(a, `qc-install-${theme}-${width}`);
      await a.close();
      const b = await open(browser, 'owner', `/repairs/${rep.id}`, { width, theme });
      await b.getByRole('button', { name: 'ກວດຕໍ່' }).click();
      const d2 = b.getByRole('dialog');
      await d2.locator('.it').first().getByRole('button', { name: 'ບໍ່ກ່ຽວ' }).click();
      await expect(d2.getByPlaceholder('ເປັນຫຍັງບໍ່ກ່ຽວ (ຕ້ອງຂຽນ)')).toBeVisible();
      expect(await overflow(b), `repair ${theme} ${width}`).toBeLessThanOrEqual(1);
      expect(await axe(b), `repair axe ${theme} ${width}`).toEqual([]);
      await shot(b, `qc-repair-${theme}-${width}`);
      await b.close();
    }
  }
});
