// E2E เลขงานที่ต้องทำที่เมนู ງານສ້ອມ (C90): ตรงกับกระดานและหน้าช่าง · อ่านแจ้งเตือนแล้วไม่หาย · ทำเสร็จลดทันทีโดยไม่รีโหลด · มือถือเห็นที่ปุ่มเมนู
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { tk: {}, n: 0 };
async function api(request, method, url, body, role = 'owner') {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.tk[role]}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function open(browser, url, role, { width = 1366, height = 800, locale = 'en', theme = 'light', rail = '0' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(([t, l, th, r]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); localStorage.setItem('tk_theme', th); localStorage.setItem('tk_rail', r); }, [D.tk[role], locale, theme, rail]);
  const page = await ctx.newPage();
  await page.goto(url);
  return page;
}
const shot = async (page, name) => { if (process.env.E2E_SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); } };
const todo = async (request, role) => (await api(request, 'GET', '/notifications', undefined, role)).todo;
const axe = async (page, sel) => expect((await new AxeBuilder({ page }).include(sel).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`)).toEqual([]);
async function newJob(request) {
  D.n += 1;
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `MT${D.n}${stamp}`.slice(0, 12), brand: 'Toyota', model: 'Hilux' });
  return api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 85000, symptom: 'Front shocks leak', system_ids: [D.brake.id], technician_ids: [D.techId] });
}

test.beforeAll(async ({ request }) => {
  if (!(await (await request.get('/api/health')).json()).test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'manager', 'sales', 'warehouse', 'technician', 'accountant']) D.tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  const me = await api(request, 'GET', '/auth/me', undefined, 'technician');
  D.techId = me.id ?? me.user.id;
  D.brake = (await api(request, 'GET', '/repair-systems?limit=100')).rows.find((x) => x.name_en === 'Brakes');
  D.cust = await api(request, 'POST', '/customers', { name: `E2E MT ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
});

test('technician: number equals the to-do list, stays after reading, drops as soon as the work is handed on', async ({ browser, request }) => {
  const job = await newJob(request);
  const n = await todo(request, 'technician');
  const p = await open(browser, '/', 'technician');
  await expect(p.getByTestId('nav-todo')).toHaveText(String(n));
  await expect(p.getByTestId('tech-todo').locator('article')).toHaveCount(n);
  await p.getByTestId('bell').click();
  await p.getByRole('button', { name: 'Mark all read' }).click();
  await expect(p.getByTestId('bell-count')).toHaveCount(0);
  await expect(p.getByTestId('nav-todo')).toHaveText(String(n));
  await p.keyboard.press('Escape');
  await shot(p, 'turn-tech');
  await axe(p, '.side');
  // แจ้งปัญหาแล้ว = ถึงคิวฝ่ายขาย: เลขลดเองไม่ต้องรีโหลด
  await p.goto(`/repairs/${job.id}`);
  await p.getByTestId('tw-finding').click();
  const dlg = p.getByTestId('finding-dlg');
  await dlg.getByRole('button', { name: 'Brake pads worn' }).click();
  await dlg.getByTestId('urg-normal').click();
  await dlg.getByTestId('finding-send').click();
  await expect(p.getByTestId('tw-findings')).toContainText('Reported');
  if (n > 1) await expect(p.getByTestId('nav-todo')).toHaveText(String(n - 1), { timeout: 5000 });
  else await expect(p.getByTestId('nav-todo')).toHaveCount(0, { timeout: 5000 });
});

for (const role of ['sales', 'manager']) {
  test(`${role}: number equals the "Your turn" filter on the board`, async ({ browser, request }) => {
    const job = await newJob(request);
    await api(request, 'POST', `/jobs/${job.id}/notes`, { kind: 'finding', text: 'Worn pad' }, 'technician');
    const n = await todo(request, role);
    expect(n).toBeGreaterThan(0);
    const p = await open(browser, '/repairs', role, { rail: role === 'manager' ? '1' : '0', theme: role === 'manager' ? 'dark' : 'light' });
    await expect(p.getByTestId('nav-todo')).toHaveText(String(n));
    const chip = p.getByTestId('need-filter').getByRole('button', { name: /Your turn/ });
    await expect(chip).toContainText(String(n));
    await chip.click();
    await expect(p.getByTestId('repair-board').locator('article')).toHaveCount(n);
    await expect(p).toHaveURL(/need=mine/);
    await shot(p, `turn-${role}`);
    await axe(p, '.side'); await axe(p, '[data-testid=need-filter]');
  });
}

test('accountant sees no number; phone shows it on the menu button and in the menu', async ({ browser, request }) => {
  await newJob(request);
  const a = await open(browser, '/', 'accountant');
  await expect(a.getByRole('link', { name: 'Repair jobs' }).first()).toBeVisible();
  await expect(a.getByTestId('nav-todo')).toHaveCount(0);
  const n = await todo(request, 'technician');
  const p = await open(browser, '/', 'technician', { width: 360, height: 740, locale: 'lo' });
  await expect(p.getByTestId('menu-todo')).toHaveText(String(n));
  await shot(p, 'turn-phone');
  await axe(p, '.topbar');
  expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await p.locator('.topbar .menu-btn').click();
  await expect(p.getByTestId('nav-todo')).toBeVisible();
  await shot(p, 'turn-phone-menu');
});
