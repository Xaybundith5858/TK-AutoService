// E2E C79/C80 (2026-12-25): ขั้น "รอ…" ต้องมีสิ่งที่รอจริง · ปุ่มหลัก = งานที่ต้องทำจริง · การ์ดเรียงตามลำดับงาน — ฐานทดสอบเท่านั้น
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { tk: {} };
async function api(request, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.tk.owner}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function open(browser, role, url, { width = 1366, locale = 'en' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.addInitScript(([t, l]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); }, [D.tk[role], locale]);
  const page = await ctx.newPage(); await page.goto(url); return page;
}
const shot = async (page, name) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true }); };
const steps = (p) => p.getByTestId('repair-timeline').locator('.tl-step');
let seq = 0;
async function newJob(request) {
  const plate = `RS${stamp}${seq += 1}`.slice(0, 12);
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate, brand: 'Toyota' });
  return { plate, ...(await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: 'E2E steps', system_ids: [], technician_ids: [D.techId] })) };
}

test.beforeAll(async ({ request }) => {
  if (!(await (await request.get('/api/health')).json()).test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'sales', 'technician']) D.tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  D.techId = (await api(request, 'GET', '/staff?role=technician')).find((x) => x.full_name === 'Test technician').id;
  D.cust = await api(request, 'POST', '/customers', { name: `E2E RS Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
});

test('empty job: waiting stages locked, main button adds a line; then records the answer; then starts the repair; cards follow the work order', async ({ browser, request }) => {
  const job = await newJob(request);
  await api(request, 'POST', `/jobs/${job.id}/notes`, { kind: 'work', text: 'E2E found a leak' }); // การ์ดบันทึกช่างแสดงให้ฝ่ายขายเมื่อมีบันทึก
  const p = await open(browser, 'sales', `/repairs/${job.id}`);
  await expect(p.getByTestId('next-step')).toHaveText('Next: Add estimate lines');
  await expect(p.getByText('No estimate yet:')).toBeVisible();
  for (const i of [1, 2, 3]) await expect(steps(p).nth(i)).toBeDisabled();
  await expect(p.getByTestId('photos-after')).toHaveCount(0);
  await shot(p, 'steps-empty');
  await p.getByTestId('next-step').click();
  await expect(p.locator('.v-overlay--active .v-card')).toBeVisible();
  await p.keyboard.press('Escape');

  await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'labor', description: 'E2E labour', qty: 1, unit_price_thb: 50000 });
  await p.reload();
  await expect(steps(p).nth(1)).toBeEnabled();
  await expect(steps(p).nth(2)).toBeDisabled(); // ไม่มีอะไหล่ที่อนุมัติ
  await p.getByTestId('next-step').click();
  await p.locator('.v-overlay--active').getByRole('checkbox').check();
  await p.locator('.v-overlay--active').getByRole('button', { name: 'Save answer' }).click();
  await expect(p.getByTestId('next-step')).toHaveText('Next: Repairing');
  await expect(steps(p).nth(1)).toBeDisabled(); // ตอบครบแล้ว ไม่มีอะไรให้รอ
  await p.getByTestId('next-step').click();
  await expect(p.getByTestId('photos-after')).toBeVisible();
  const y = async (loc) => (await loc.boundingBox()).y;
  const title = (t) => p.locator('.section-title', { hasText: t }).first();
  const order = [await y(p.getByTestId('photos-before')), await y(p.getByTestId('job-notes')), await y(title(/^Estimate$/)), await y(title(/QC/)), await y(p.getByTestId('photos-after'))];
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await shot(p, 'steps-started');
});

test('technician sees no button they cannot use; board move to a waiting stage is refused with the reason and the card goes back', async ({ browser, request }) => {
  const job = await newJob(request);
  const t = await open(browser, 'technician', `/repairs/${job.id}`, { width: 390 });
  await t.getByTestId('tw-full').click();
  await expect(t.getByTestId('repair-timeline')).toBeVisible();
  await expect(t.getByTestId('next-step')).toHaveCount(0);
  await expect(t.getByTestId('job-notes')).toBeVisible();
  expect(await t.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(t, 'steps-tech-390');

  const b = await open(browser, 'sales', '/repairs');
  await b.getByRole('textbox').last().fill(job.plate);
  const card = b.locator('.job', { hasText: job.plate });
  await card.locator('.menu-btn').click();
  await b.locator('.v-overlay--active .v-list-item', { hasText: 'Awaiting customer approval' }).click();
  await expect(b.getByText('add estimate lines for the customer to answer first')).toBeVisible();
  await expect(b.locator('.lane').first().locator('.job', { hasText: job.plate })).toBeVisible();
});

for (const [width, locale] of [[1366, 'lo'], [375, 'lo'], [375, 'th']]) {
  test(`empty job page fits at ${width}px ${locale}`, async ({ browser, request }) => {
    const job = await newJob(request);
    const p = await open(browser, 'sales', `/repairs/${job.id}`, { width, locale });
    await expect(p.getByTestId('next-step')).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(p, `steps-${width}-${locale}`);
  });
}
