// E2E งานซ่อม W-1…W-4 กดผ่านหน้าจอตามบทบาท: ตรวจรถ+เหตุผลที่ไม่ตรวจ → กระดิ่ง → ตัวกรองกระดาน → บันทึกช่าง → ส่ง QC → ขอเบิก/คลังจ่าย → ประวัติ → Dashboard ผู้จัดการ
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ · E2E_SHOTS=<โฟลเดอร์> = เก็บภาพหน้าจอ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { tk: {}, id: {} };
const PHONE = { width: 375, height: 812 };

async function api(request, method, url, body, role = 'owner') {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.tk[role]}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function newJob(request, tag, extra = {}) {
  const plate = `${tag}${stamp}`.slice(0, 12);
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate, brand: 'Toyota' });
  const job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: `E2E ${tag}`, system_ids: [], technician_ids: [D.id.technician], ...extra });
  return { ...job, plate };
}
async function approve(request, id, lines, start = true) {
  let r;
  for (const l of lines) r = await api(request, 'POST', `/jobs/${id}/estimate-lines`, l);
  await api(request, 'POST', `/jobs/${id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id) });
  if (start) await api(request, 'POST', `/jobs/${id}/repair-status`, { status: 'repairing' });
}
const HOURLY = { line_type: 'labor', pricing: 'hourly', description: 'Engine work', qty: 3, unit_price_thb: 10000 };
async function as(browser, role, url, { viewport, locale = 'en', theme } = {}) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 1366, height: 900 } });
  await ctx.addInitScript(([t, l, th]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); if (th) localStorage.setItem('tk_theme', th); }, [D.tk[role], locale, theme]);
  const page = await ctx.newPage();
  await page.goto(url);
  return page;
}
const shot = async (page, name) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); };
const noSideScroll = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
const dialog = (page) => page.locator('.v-overlay--active .v-card').last();

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  for (const r of ['owner', 'manager', 'sales', 'warehouse', 'technician']) {
    const x = await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json();
    D.tk[r] = x.token; D.id[r] = x.user.id;
  }
  D.cust = await api(request, 'POST', '/customers', { name: `E2E RF Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E RF Sup ${stamp}`, currency: 'THB' });
  D.part = await api(request, 'POST', '/products', { name: `E2E RF Part ${stamp}`, price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, currency: 'THB', items: [{ product_id: D.part.id, qty: 5, unit_price: 500 }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
});

test('inspection needs one reason for unchecked items, sales gets the bell and finds the car on the board', async ({ browser, request }) => {
  const job = await newJob(request, 'FA');
  const tech = await as(browser, 'technician', `/repairs/${job.id}`, { viewport: PHONE });
  await tech.getByRole('button', { name: /Start.*(inspection|check)/i }).first().click();
  const dlg = dialog(tech);
  await dlg.getByRole('button', { name: 'Good', exact: true }).first().click();
  await dlg.locator('.v-card-actions .v-btn').last().click();
  const ask = dialog(tech);
  await expect(ask).toContainText('items not checked. Why?');
  await expect(ask.locator('.v-card-actions .v-btn').last()).toBeDisabled();
  await ask.getByLabel('Customer did not ask for it').check();
  await shot(tech, 'na-reason-375');
  await ask.locator('.v-card-actions .v-btn').last().click();
  await expect(tech.locator('.sum4')).toBeVisible();
  await noSideScroll(tech);

  const sales = await as(browser, 'sales', '/repairs');
  await expect(sales.getByTestId('bell-count')).toBeVisible();
  await sales.getByTestId('bell').click();
  const row = sales.getByTestId('bell-list').getByRole('button', { name: new RegExp(job.plate) }).first();
  await expect(row).toContainText('inspected · prepare the quotation');
  await shot(sales, 'bell-1366');
  await sales.keyboard.press('Escape');
  await sales.getByTestId('need-filter').getByRole('button', { name: /Needs quote/ }).click();
  await expect(sales).toHaveURL(/need=pending_quote/);
  const card = sales.locator('article.job', { hasText: job.plate });
  await expect(card.getByTestId('card-need')).toContainText('Needs quote');
  await shot(sales, 'board-need-1366');
  await card.click();
  await expect(sales).toHaveURL(new RegExp(`/repairs/${job.id}$`));
  // เปิดหน้างาน = แจ้งเตือนของงานนั้นอ่านแล้ว
  await expect.poll(async () => (await api(request, 'GET', '/notifications', undefined, 'sales')).rows.filter((x) => x.job_id === job.id && !x.read_at).length).toBe(0);
});

test('technician logs hours and a finding, sends to QC; close suggests the logged hours', async ({ browser, request }) => {
  const job = await newJob(request, 'FB');
  await approve(request, job.id, [HOURLY]);
  const tech = await as(browser, 'technician', `/repairs/${job.id}`, { viewport: PHONE });
  await tech.getByTestId('tw-full').click();
  const log = tech.getByTestId('job-notes');
  await log.getByRole('button', { name: 'Log hours' }).click();
  await dialog(tech).getByLabel('Actual hours').fill('1.75');
  await dialog(tech).getByRole('button', { name: 'Save' }).click();
  await expect(log).toContainText('1.75 h logged');
  await log.getByRole('button', { name: 'Report a problem' }).click();
  const find = tech.getByTestId('finding-dlg');
  await find.getByRole('button', { name: 'Watch' }).click();
  await find.getByTestId('finding-more').click();
  await find.locator('textarea').first().fill(`Seal leaks ${stamp}`);
  await find.getByTestId('finding-send').click();
  await expect(log).toContainText(`Seal leaks ${stamp}`);
  await expect(log.getByRole('button', { name: /estimate/i })).toHaveCount(0); // ช่างใส่ราคา/ใบเสนอราคาไม่ได้
  await expect(tech.getByTestId('send-qc')).toHaveCount(0); // ต้องทดสอบก่อน (C84) → หน้างานช่าง
  await tech.getByTestId('tw-back').click();
  await tech.getByTestId('tw-tasks').getByRole('button', { name: /Start|Continue/ }).click();
  await tech.getByTestId('tw-now').getByRole('button', { name: 'Done' }).click();
  await tech.getByTestId('tw-main').click();
  await tech.getByTestId('tw-test').getByRole('button', { name: 'Pass' }).click();
  await tech.getByTestId('tw-main').click();
  await expect(tech.getByTestId('tw-sent')).toBeVisible();
  await tech.getByTestId('tw-full').click();
  await log.scrollIntoViewIfNeeded();
  await shot(tech, 'tech-log-375');
  await noSideScroll(tech);

  const mgr = await as(browser, 'manager', `/repairs/${job.id}`);
  await mgr.getByTestId('job-notes').getByRole('button', { name: /estimate/i }).click();
  await expect(mgr.getByTestId('job-notes').getByRole('button', { name: /estimate/i })).toHaveCount(0);
  const r = await api(request, 'GET', `/jobs/${job.id}`);
  const extra = r.estimate_lines.find((l) => l.description === `Seal leaks ${stamp}`);
  expect(extra.status).toBe('pending');
  await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [], declined_ids: [extra.id] });
  const q = (await api(request, 'POST', `/jobs/${job.id}/checks`, { kind: 'qc' }, 'manager')).checks.find((c) => c.kind === 'qc');
  await api(request, 'POST', `/job-checks/${q.id}/finish`, { results: q.results.map((x) => ({ id: x.id, status: 'pass' })) }, 'manager');
  await mgr.goto(`/repairs/${job.id}?act=close`);
  await expect(dialog(mgr).getByLabel('Actual hours')).toHaveValue('1.75');
  await expect(dialog(mgr)).toContainText('฿175.00');
  await dialog(mgr).getByRole('button', { name: 'Cancel' }).click();
  await mgr.getByTestId('job-history').getByRole('button').first().click();
  await expect(mgr.getByTestId('job-history')).toContainText('Logged hours');
  await expect(mgr.getByTestId('job-history')).not.toContainText('awaiting_approval');
  await mgr.getByTestId('job-history').scrollIntoViewIfNeeded();
  await shot(mgr, 'history-1366');
});

test('request mode: technician asks, store issues from the Stock page, unused part goes back before closing', async ({ browser, request }) => {
  await api(request, 'PUT', '/settings', { parts_flow: 'request' });
  try {
    const job = await newJob(request, 'FC');
    await approve(request, job.id, [{ line_type: 'part', product_id: D.part.id, qty: 2 }]);
    const tech = await as(browser, 'technician', `/repairs/${job.id}`, { viewport: PHONE });
    await tech.getByTestId('tw-full').click();
    await expect(tech.getByRole('button', { name: 'Issue', exact: true })).toHaveCount(0);
    await tech.getByRole('button', { name: 'Request', exact: true }).click();
    await dialog(tech).locator('input').first().fill('2');
    await dialog(tech).getByRole('button', { name: 'Request', exact: true }).click();
    await expect(tech.getByTestId('part-status')).toHaveText('Requested');
    await tech.getByTestId('part-request').scrollIntoViewIfNeeded();
    await shot(tech, 'request-375');
    await noSideScroll(tech);

    const store = await as(browser, 'warehouse', '/stock');
    await store.getByTestId('tab-requests').click();
    const row = store.getByTestId('part-request').filter({ hasText: job.plate });
    await expect(row).toContainText('× 2');
    await shot(store, 'queue-1366');
    await row.getByRole('button', { name: 'Issue' }).click();
    await dialog(store).getByRole('button', { name: 'Issue' }).click();
    await expect(row).toHaveCount(0);
    await tech.reload();
    await tech.getByTestId('tw-full').click();
    await expect(tech.getByTestId('part-status')).toHaveText('Issued');

    const q = (await api(request, 'POST', `/jobs/${job.id}/checks`, { kind: 'qc' })).checks.find((c) => c.kind === 'qc');
    await api(request, 'POST', `/job-checks/${q.id}/finish`, { results: q.results.map((x) => ({ id: x.id, status: 'pass' })) });
    const mgr = await as(browser, 'manager', `/repairs/${job.id}?act=close`);
    await dialog(mgr).getByLabel('Used').fill('1');
    await expect(dialog(mgr)).toContainText('The store must take back unused parts first');
    await expect(dialog(mgr).locator('.v-card-actions .v-btn').last()).toBeDisabled();
  } finally { await api(request, 'PUT', '/settings', { parts_flow: 'direct' }); }
});

test('owner switches who takes parts out of stock in Settings; the choice is kept after reload', async ({ browser, request }) => {
  const page = await as(browser, 'owner', '/settings?tab=repair', { viewport: PHONE });
  try {
    const box = page.getByTestId('set-parts-flow');
    await expect(box).toContainText('Technician takes them');
    await box.locator('.v-field').click();
    await page.getByRole('option', { name: 'Technician asks, store issues' }).click();
    await expect(box).toContainText('Only the store or a manager issues');
    await shot(page, 'settings-375');
    await noSideScroll(page);
    await page.locator('section, .card', { has: box }).last().getByRole('button', { name: 'Save' }).click();
    await expect.poll(async () => (await api(request, 'GET', '/settings')).parts_flow).toBe('request');
    await page.reload();
    await expect(page.getByTestId('set-parts-flow')).toContainText('Technician asks, store issues');
  } finally { await api(request, 'PUT', '/settings', { parts_flow: 'direct' }); }
});

test('manager dashboard lists exceptions and links to the job; job without a technician cannot start', async ({ browser, request }) => {
  const late = await newJob(request, 'FD', { promised_at: '2026-01-02T09:00:00+07:00' });
  const none = await newJob(request, 'FE', { technician_ids: [] });
  await approve(request, none.id, [HOURLY], false);
  const mgr = await as(browser, 'manager', '/');
  const ex = mgr.getByTestId('dash-exceptions');
  await expect(ex).toBeVisible();
  const more = ex.getByRole('button', { name: /more/ });
  if (await more.count()) await more.click();
  await ex.scrollIntoViewIfNeeded();
  await shot(mgr, 'dash-1366');
  await ex.getByRole('link', { name: new RegExp(late.plate) }).click();
  await expect(mgr).toHaveURL(new RegExp(`/repairs/${late.id}$`));
  await mgr.goto(`/repairs/${none.id}`);
  await expect(mgr.getByText('Assign a technician before starting the repair').first()).toBeVisible();
  const sales = await as(browser, 'sales', '/?view=overview');
  await expect(sales.getByText('Waiting').first()).toBeVisible();
  await expect(sales.getByTestId('dash-exceptions')).toHaveCount(0);
});

for (const [locale, theme] of [['lo', 'dark'], ['th', 'light'], ['en', 'dark']]) {
  test(`375px ${locale} ${theme}: board, job, bell and dashboard fit the screen`, async ({ browser, request }) => {
    const job = await newJob(request, `G${locale}`);
    await approve(request, job.id, [HOURLY, { line_type: 'part', product_id: D.part.id, qty: 1 }]);
    await api(request, 'POST', `/jobs/${job.id}/notes`, { kind: 'finding', text: `Long finding text about a leaking rear differential seal ${stamp}` }, 'technician');
    const page = await as(browser, 'manager', '/repairs', { viewport: PHONE, locale, theme });
    await expect(page.locator('article.job').first()).toBeAttached();
    await noSideScroll(page); await shot(page, `board-375-${locale}`);
    await page.getByTestId('bell').click();
    await expect(page.getByTestId('bell-list')).toBeVisible();
    const box = await page.getByTestId('bell-list').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(375);
    await shot(page, `bell-375-${locale}`);
    await page.goto(`/repairs/${job.id}`);
    await page.getByTestId('job-notes').scrollIntoViewIfNeeded();
    await noSideScroll(page); await shot(page, `job-375-${locale}`);
    await page.goto('/');
    await page.getByTestId('dash-exceptions').scrollIntoViewIfNeeded();
    await noSideScroll(page); await shot(page, `dash-375-${locale}`);
  });
}
