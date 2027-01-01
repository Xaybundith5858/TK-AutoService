// E2E C93–C97: บริการราคา 0, ประเภทบริการ, รับเฉพาะอะไหล่, ใบทดสอบหัวฉีดทีละหัว, รถห้ามขับต้องได้รับอนุญาตก่อนส่งมอบ
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { tk: {}, n: 0 };
const PNG = { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
async function api(request, method, url, body, role = 'owner') {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.tk[role]}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function open(browser, url, { width = 1366, height = 900, locale = 'en', theme = 'light', role = 'sales' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(([t, l, th]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); localStorage.setItem('tk_theme', th); }, [D.tk[role], locale, theme]);
  const page = await ctx.newPage();
  await page.goto(url);
  return page;
}
const shot = async (page, name) => { if (process.env.E2E_SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); } };
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const axe = async (page) => { await page.waitForTimeout(400); const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]); };
async function newJob(request, extra = {}, start = true) {
  D.n += 1;
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `IJ${D.n}${stamp}`.slice(0, 12), brand: 'Toyota', model: 'Hilux' });
  const j = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 85000, symptom: 'Smoke', system_ids: [D.sys.id], technician_ids: [D.techId], ...extra });
  if (!start) return j.id;
  const l = (await api(request, 'POST', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', description: 'Injector repair', qty: 1, unit_price_thb: 50000 })).estimate_lines[0];
  await api(request, 'POST', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [l.id], declined_ids: [] });
  await api(request, 'POST', `/jobs/${j.id}/repair-status`, { status: 'repairing' });
  return j.id;
}

test.beforeAll(async ({ request }) => {
  if (!(await (await request.get('/api/health')).json()).test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'manager', 'sales', 'technician']) D.tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  const me = await api(request, 'GET', '/auth/me', undefined, 'technician');
  D.techId = me.id ?? me.user.id;
  D.sys = await api(request, 'POST', '/repair-systems', { name: `E2E INJ ${stamp}`, injector_test: true });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E INJ ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.free = await api(request, 'POST', '/services', { name: `E2E Free ${stamp}`, price: 0 });
});
test.afterAll(async ({ request }) => {
  await api(request, 'PUT', `/repair-systems/${D.sys.id}`, { is_active: false });
  await api(request, 'PUT', `/services/${D.free.id}`, { is_active: false });
});

test('C94 services: the type is a column and the first choice; a service without a price says so', async ({ browser, request }) => {
  const p = await open(browser, '/master?tab=services', { role: 'owner', locale: 'lo' });
  await expect(p.getByText('ຍັງບໍ່ຕັ້ງລາຄາ').first()).toBeVisible();
  await expect(p.getByText('ປະເພດບໍລິການ').first()).toBeVisible();
  await fits(p); await shot(p, 'svc-list');
  await p.getByRole('button', { name: /ເພີ່ມ/ }).first().click();
  const dlg = p.getByRole('dialog');
  await dlg.getByLabel(/^ຊື່/).first().fill(`E2E Diag ${stamp}`);
  await dlg.getByText('ສ້ອມ / ຕິດຕັ້ງ').click();
  await p.getByRole('option', { name: 'ກວດວິເຄາະ' }).click();
  await expect(dlg.getByLabel(/ຮັບປະກັນ/)).toHaveCount(0);
  await shot(p, 'svc-form');
  await dlg.getByRole('button', { name: 'ບັນທຶກ' }).click();
  await expect(dlg).toHaveCount(0);
  const s = (await api(request, 'GET', '/services?limit=200')).rows.find((x) => x.name === `E2E Diag ${stamp}`);
  expect(s.is_diagnosis).toBe(true);
  await api(request, 'PUT', `/services/${s.id}`, { is_active: false });
  await p.context().close();
});

test('C93 a zero-price service: the answer cannot be saved until it is ticked; printing asks first', async ({ browser, request }) => {
  const id = await newJob(request, {}, false);
  await api(request, 'POST', `/jobs/${id}/estimate-lines`, { line_type: 'labor', service_id: D.free.id, description: 'Pump repair', qty: 1 });
  const p = await open(browser, `/repairs/${id}`);
  await expect(p.getByTestId('no-price')).toBeVisible();
  await p.getByTestId('est-send').click(); await p.getByTestId('est-quote').click();
  await expect(p.getByText('A service has no price')).toBeVisible();
  await shot(p, 'zero-ask');
  await p.getByRole('button', { name: 'Go back and set a price' }).click();
  await expect(p.locator('.print-area')).toHaveCount(0);
  await p.getByRole('button', { name: /Record customer answer/ }).first().click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('.v-checkbox').last().locator('input').check(); // ลูกค้ายืนยันหน้าร้าน
  const save = dlg.getByRole('button', { name: 'Save answer' });
  await expect(save).toBeDisabled();
  await dlg.getByTestId('zero-ok').locator('input').check();
  await shot(p, 'zero-tick');
  await save.click();
  await expect(dlg).toHaveCount(0);
  expect((await api(request, 'GET', `/jobs/${id}`)).estimate_lines[0].status).toBe('approved');
  await p.context().close();
});

test('C96 parts only: no car and no odometer, but what was received is required', async ({ browser, request }) => {
  const p = await open(browser, '/repairs/new', { width: 390, height: 844, locale: 'lo' });
  await p.getByTestId('intake-loose').click();
  await expect(p.getByLabel(/ເລກໄມ/)).toHaveCount(0);
  await p.getByLabel(/ລູກຄ້າ/).first().fill(`E2E INJ ${stamp}`);
  await p.getByRole('option').filter({ hasText: `E2E INJ ${stamp} ·` }).click();
  await p.getByLabel(/ອາການ/).fill('ຄວັນດຳ');
  const save = p.getByRole('button', { name: /ບັນທຶກ/ }).first();
  await expect(save).toBeDisabled();
  await p.getByTestId('loose-items').locator('input').fill(`4 Denso ${stamp}`);
  await fits(p); await shot(p, 'intake-loose');
  await save.click();
  await p.waitForURL(/\/repairs\/\d+$/);
  await expect(p.getByRole('heading', { name: new RegExp(`4 Denso ${stamp}`) })).toBeVisible();
  await fits(p);
  const j = await api(request, 'GET', `/jobs/${p.url().split('/').pop()}`);
  expect([j.vehicle_id, j.odometer_in]).toEqual([null, null]);
  const b = await open(browser, '/repairs');
  await b.getByPlaceholder(/.+/).last().fill(`4 denso ${stamp}`.toLowerCase());
  await expect(b.locator('.job')).toHaveCount(1);
  await b.context().close(); await p.context().close();
});

test('C95 the technician tests injector by injector on a phone, before and after; the sheet prints both', async ({ browser, request }) => {
  const id = await newJob(request);
  const p = await open(browser, `/repairs/${id}`, { width: 390, height: 844, locale: 'lo', role: 'technician' });
  const card = p.getByTestId('injector-tests');
  await card.getByTestId('inj-set-4').click();
  await expect(card.locator('[data-testid^="inj-row-"]')).toHaveCount(4);
  await card.getByTestId('inj-row-1').click();
  const d = p.getByTestId('inj-dlg');
  for (const [i, v] of [['1', '35.5'], ['2', '41']]) {
    await expect(d).toContainText(`ຫົວທີ ${i}`);
    await d.locator('[data-testid^="inj-v-"] input').first().fill('abc');
    await expect(d.getByTestId('inj-next')).toBeDisabled();
    await d.locator('[data-testid^="inj-v-"] input').first().fill(v);
    await d.getByTestId(i === '1' ? 'inj-r-replace' : 'inj-r-pass').click();
    if (i === '1') { await fits(p); await shot(p, 'inj-dlg'); await axe(p); }
    await d.getByTestId('inj-next').click();
  }
  await expect(d).toContainText('ຫົວທີ 3');
  await d.getByRole('button', { name: 'ຍົກເລີກ' }).click();
  await card.getByTestId('inj-row-1').click(); // เริ่มซ่อมแล้ว + มีผลก่อนซ่อม = เปิดที่หลังซ่อม
  await expect(d.getByTestId('inj-after')).toHaveAttribute('aria-pressed', 'true');
  await d.locator('[data-testid^="inj-v-"] input').first().fill('42.25');
  await d.getByTestId('inj-r-pass').click();
  await d.getByTestId('inj-save').click();
  await expect(d).toHaveCount(0);
  await expect(card.getByTestId('inj-row-1')).toContainText('35.5 → 42.25');
  await card.scrollIntoViewIfNeeded(); await fits(p); await shot(p, 'inj-card');
  const j = await api(request, 'GET', `/jobs/${id}`);
  expect(j.injectors[0].tests.map((x) => [x.phase, x.result, x.readings[0].value]).sort()).toEqual([['after', 'pass', 42.25], ['before', 'replace', 35.5]]);
  const s = await open(browser, `/repairs/${id}`);
  await expect(s.getByTestId('inj-add')).toHaveCount(0); // ฝ่ายขายดูและพิมพ์อย่างเดียว
  await s.getByTestId('inj-print').click();
  await expect(s.locator('.print-area')).toContainText('42.25');
  await expect(s.locator('.print-area')).toContainText('Injector test sheet');
  await shot(s, 'inj-print');
  await s.context().close(); await p.context().close();
});

test('C97 an unsafe car cannot leave until a manager approves and the customer acknowledges; it stays unsafe', async ({ browser, request }) => {
  const id = await newJob(request, {}, false);
  await api(request, 'POST', `/jobs/${id}/notes`, { kind: 'finding', text: 'Brake pipe leaks', severity: 'critical', severity_reason: 'Brakes do not hold' }, 'technician');
  const s = await open(browser, `/repairs/${id}`, { locale: 'lo' });
  const card = s.getByTestId('handover-approval');
  await expect(card.getByTestId('hv-state')).toHaveText('ຍັງບໍ່ໄດ້ຂໍ');
  await s.getByRole('button', { name: /ອື່ນໆ/ }).first().click();
  await s.getByText('ສົ່ງລົດຄືນ', { exact: false }).last().click();
  await expect(s.getByRole('dialog')).toHaveCount(0); // ส่งคืนไม่ได้ ถูกพาไปที่การ์ด
  await card.getByTestId('hv-ask').click();
  await expect(card.getByTestId('hv-state')).toHaveText('ລໍຜູ້ຈັດການ');
  await expect(card.getByTestId('hv-decide')).toHaveCount(0);

  const m = await open(browser, `/repairs/${id}`, { width: 390, height: 844, locale: 'lo', role: 'manager' });
  const decide = async (how, why) => {
    await m.getByTestId('hv-decide').click();
    const d = m.getByTestId('hv-dlg');
    await d.getByTestId(`hv-${how}`).click();
    await expect(d.getByTestId('hv-save')).toBeDisabled();
    await d.getByTestId('hv-reason').locator('textarea').first().fill(why);
    if (how === 'approved') { await fits(m); await shot(m, 'hv-decide'); await axe(m); }
    await d.getByTestId('hv-save').click();
    await expect(d).toHaveCount(0);
  };
  await decide('refused', 'Fix first');
  await expect(m.getByTestId('hv-state')).toHaveText('ບໍ່ອະນຸຍາດ');
  await decide('approved', 'Tow truck');
  await expect(m.getByTestId('handover-approval')).toContainText('ການອະນຸຍາດບໍ່ໄດ້ໝາຍຄວາມວ່າລົດປອດໄພ');
  await expect(m.getByTestId('unsafe-banner')).toBeVisible();

  await s.reload();
  await shot(s, 'hv-approved');
  await card.getByTestId('hv-print').click();
  await expect(s.locator('.print-area')).toContainText('Brake pipe leaks');
  await shot(s, 'hv-print');
  await s.getByRole('button', { name: 'ປິດ' }).last().click();
  await card.getByTestId('hv-ack').click();
  const d = s.getByTestId('hv-dlg');
  await expect(d.getByTestId('hv-ack-save')).toBeDisabled();
  await d.getByTestId('hv-file').setInputFiles(PNG);
  await shot(s, 'hv-ack');
  await d.getByTestId('hv-ack-save').click();
  await expect(card.getByTestId('hv-state')).toHaveText('ສົ່ງມອບໄດ້ ແຕ່ຍັງຫ້າມຂັບ');
  await fits(s); await axe(s);
  await expect(s.getByTestId('unsafe-banner')).toBeVisible();
  await api(request, 'POST', `/jobs/${id}/return`, { reason: 'not_wanted' }, 'sales');
  expect((await api(request, 'GET', `/jobs/${id}`)).unsafe).toHaveLength(1);
  await m.context().close(); await s.context().close();
});
