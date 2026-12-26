// E2E แจ้งปัญหา: ความด่วน 4 ระดับ, เหตุผลห้ามขับ, ประวัติ, หลายรูป, รายการเยอะไม่รก, เต็มจอทุกขนาด (C85–C88)
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { FEATS } from './global-setup.js';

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
async function open(browser, url, { width = 390, height = 844, locale = 'en', theme = 'dark', role = 'technician' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(([t, l, th]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); localStorage.setItem('tk_theme', th); }, [D.tk[role], locale, theme]);
  const page = await ctx.newPage();
  await page.goto(url);
  return page;
}
const shot = async (page, name) => { if (process.env.E2E_SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); } };
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
async function newJob(request, { lines = [{ line_type: 'labor', description: 'Front shocks', qty: 1, unit_price_thb: 50000 }, { line_type: 'labor', description: 'Wheel alignment', qty: 1, unit_price_thb: 30000 }], start = true, answer = true } = {}) {
  D.n += 1;
  const plate = `UR${D.n}${stamp}`.slice(0, 12);
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate, brand: 'Toyota', model: 'Hilux' });
  const job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 85000, symptom: 'Front shocks leak', system_ids: [D.brake.id], technician_ids: [D.techId] });
  let r = job;
  for (const l of lines) r = await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, l);
  if (lines.length && answer) await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id), declined_ids: [] });
  if (lines.length && answer && start) await api(request, 'POST', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
  return { id: job.id, plate, lines: r.estimate_lines || [] };
}

test.beforeAll(async ({ request }) => {
  if (!(await (await request.get('/api/health')).json()).test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'manager', 'sales', 'technician']) D.tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  const me = await api(request, 'GET', '/auth/me', undefined, 'technician');
  D.techId = me.id ?? me.user.id;
  D.brake = (await api(request, 'GET', '/repair-systems?limit=100')).rows.find((x) => x.name_en === 'Brakes');
  D.cust = await api(request, 'POST', '/customers', { name: `E2E UR ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
});
const notesOf = async (request, id) => (await api(request, 'GET', `/jobs/${id}`)).notes.filter((n) => n.kind === 'finding');
const openForm = async (p) => { await p.getByTestId('tw-finding').click(); const d = p.getByTestId('finding-dlg'); await expect(d.getByTestId('problem-picks').locator('.pt').first()).toBeVisible(); return d; };

test('all four levels are saved from the form; monitor is advice; nothing is approved or priced', async ({ browser, request }) => {
  const job = await newJob(request);
  const before = await api(request, 'GET', `/jobs/${job.id}`);
  const p = await open(browser, `/repairs/${job.id}`);
  for (const [i, level] of ['normal', 'recommended', 'urgent', 'critical'].entries()) {
    const d = await openForm(p);
    await expect(d).toContainText('Front shocks leak'); // อาการที่ลูกค้าแจ้ง
    await expect(d.getByTestId('finding-missing')).toHaveText('Choose a problem');
    await d.getByTestId('problem-picks').locator('.pt').nth(i).click();
    await expect(d.getByTestId('finding-missing')).toHaveText('Choose the urgency');
    await d.getByTestId(`urg-${level}`).click();
    await expect(d.locator('.u[aria-pressed="true"]')).toHaveCount(1);
    if (level === 'critical') {
      await expect(d.getByTestId('urg-warning')).toContainText('Do not drive this car');
      await expect(d.getByTestId('finding-send')).toBeDisabled();
      await expect(d.getByTestId('finding-missing')).toHaveText('Say why it must not be driven');
      await d.getByTestId('urg-reason').locator('input').fill('Pedal goes to the floor');
    } else await expect(d.getByTestId('urg-warning')).toHaveCount(0);
    if (level === 'normal') {
      await d.getByTestId('finding-advice').click(); await p.getByRole('option', { name: 'Monitor' }).click();
      await d.getByTestId('finding-location').click(); await p.getByRole('option', { name: 'Front left' }).click(); await p.getByRole('option', { name: 'Under the car' }).click(); await p.keyboard.press('Escape');
      await expect(d.getByTestId('finding-location')).toContainText('+1');
      await d.getByTestId('finding-more').click();
      await d.getByTestId('finding-observed').locator('textarea').first().fill('Fluid on the wheel'); await d.getByTestId('finding-text').locator('textarea').first().fill('Since last week');
    }
    await d.getByTestId('finding-send').click();
    await expect(d).toBeHidden();
  }
  const notes = await notesOf(request, job.id);
  expect(notes.map((n) => n.severity)).toEqual(['normal', 'recommended', 'urgent', 'critical']);
  expect([notes[0].advice, notes[0].locations, notes[0].observed]).toEqual(['monitor', ['front_left', 'underbody'], 'Fluid on the wheel']);
  expect(notes[0].text).toContain('Since last week');
  expect(notes[3].severity_reason).toBe('Pedal goes to the floor');
  await expect(p.getByTestId('unsafe-banner')).toContainText('Pedal goes to the floor');
  const after = await api(request, 'GET', `/jobs/${job.id}`);
  expect([after.order.total_thb, after.estimate_lines.length, after.repair_status]).toEqual([before.order.total_thb, before.estimate_lines.length, before.repair_status]);
  const s = await open(browser, `/repairs/${job.id}`, { role: 'sales', width: 1366, height: 900 });
  await expect(s.getByTestId('unsafe-banner')).toBeVisible(); // ฝ่ายขายเห็นคำเตือน
});

test('changing the level writes history with the person; leaving critical needs a reason; sales can only read', async ({ browser, request }) => {
  const job = await newJob(request);
  await api(request, 'POST', `/jobs/${job.id}/notes`, { kind: 'finding', text: 'Hose cracked', severity: 'critical', severity_reason: 'Fuel leak' }, 'technician');
  const p = await open(browser, `/repairs/${job.id}`);
  await p.getByTestId('finding-urgency').click();
  const d = p.getByTestId('urgency-dlg');
  await d.getByTestId('urg-recommended').click();
  await expect(d.getByTestId('urg-save')).toBeDisabled();
  await d.getByTestId('urg-why').locator('input').fill('Hose clamped, no leak now');
  await d.getByTestId('urg-save').click();
  await expect(d).toBeHidden();
  await expect(p.getByTestId('unsafe-banner')).toHaveCount(0);
  const s = await open(browser, `/repairs/${job.id}`, { role: 'sales', width: 1366, height: 900 });
  await s.getByTestId('finding-urgency').click();
  const sd = s.getByTestId('urgency-dlg');
  await expect(sd.getByTestId('urg-log')).toHaveCount(2);
  await expect(sd.getByTestId('urg-log').first()).toContainText('Critical / do not drive → Recommended');
  await expect(sd.getByTestId('urg-log').first()).toContainText('Hose clamped, no leak now');
  await expect(sd.getByTestId('urg-log').first()).toContainText(/technician/i);
  await expect(sd.getByTestId('urg-save')).toHaveCount(0);
});

test('photos: add several, remove one, limit of six, wrong file is refused and the form is kept', async ({ browser, request }) => {
  const job = await newJob(request);
  const p = await open(browser, `/repairs/${job.id}`);
  let d = await openForm(p);
  const file = (i) => ({ ...PNG, name: `${i}.png` });
  await d.getByTestId('problem-picks').locator('.pt').first().click(); await d.getByTestId('urg-urgent').click();
  await d.getByTestId('finding-photos').setInputFiles([file(1), file(2), file(3)]);
  await expect(d.locator('.th')).toHaveCount(3);
  await d.getByRole('button', { name: 'Delete 2' }).click();
  await expect(d.locator('.th')).toHaveCount(2);
  await d.getByTestId('finding-photos').setInputFiles([4, 5, 6, 7, 8].map(file));
  await expect(d.locator('.th')).toHaveCount(6); await expect(d).toContainText('Up to 6 photos');
  await expect(d.getByTestId('finding-photos')).toHaveCount(0);
  await d.getByTestId('finding-send').click(); await expect(d).toBeHidden();
  expect((await notesOf(request, job.id))[0].photos).toHaveLength(6);
  await expect(p.getByTestId('tw-findings').locator('.ph img')).toHaveCount(6);
  d = await openForm(p);
  await d.getByTestId('problem-picks').locator('.pt').nth(1).click(); await d.getByTestId('urg-urgent').click();
  await d.getByTestId('finding-photos').setInputFiles([file(1), { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not an image at all') }]);
  await d.getByTestId('finding-send').click();
  await expect(d.getByTestId('finding-send')).toBeEnabled(); await expect(d).toBeVisible(); await expect(d.locator('.th')).toHaveCount(2);
  expect(await notesOf(request, job.id)).toHaveLength(1);
});

for (const [width, height, locale, theme] of [[360, 740, 'lo', 'dark'], [1366, 768, 'lo', 'light']]) {
  test(`several parts: search again, same part adds up, remove one; ten parts scroll in their own box; all reach the estimate at ${width}px`, async ({ browser, request }) => {
    test.setTimeout(90_000);
    const made = [];
    for (let i = 1; i <= 10; i += 1) made.push(await api(request, 'POST', '/products', { name: `E2E NP${width}${stamp} ອາໄຫຼ່ຊື່ຍາວ Toyota Fortuner front ${String(i).padStart(2, '0')}`, price_retail: 10000 }));
    const job = await newJob(request);
    const p = await open(browser, `/repairs/${job.id}`, { width, height, locale, theme });
    const d = await openForm(p); const box = d.getByTestId('finding-parts');
    const pick = async (x) => { await box.locator('.pp-search input').fill(x.sku); await p.locator('.pp-item', { hasText: x.name }).click(); };
    await d.getByTestId('problem-picks').locator('.pt').first().click(); await d.getByTestId('urg-urgent').click();
    for (const x of made.slice(0, 3)) await pick(x);
    await expect(box.locator('.part')).toHaveCount(3);
    await pick(made[0]); await expect(box.locator('.part')).toHaveCount(3); await expect(box.locator('.part').first().locator('b')).toHaveText('2');
    await box.locator('.part').nth(1).locator('.stp .v-btn').last().click(); await expect(box.locator('.part').nth(1).locator('b')).toHaveText('2');
    await shot(p, `parts3-${width}`);
    const h3 = await box.evaluate((e) => e.offsetHeight);
    for (const x of made.slice(3)) await pick(x);
    await expect(box.locator('.part')).toHaveCount(10); await expect(box.locator('.part').last()).toBeInViewport();
    expect((await box.evaluate((e) => e.offsetHeight)) - h3).toBeLessThanOrEqual(40);
    await box.locator('.part').last().locator('.v-btn').last().click(); await expect(box.locator('.part')).toHaveCount(9);
    await fits(p); await shot(p, `parts9-${width}`);
    expect((await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations.map((x) => `${x.id} ${x.nodes[0].target}`)).toEqual([]);
    await d.getByTestId('finding-send').click(); await expect(d).toBeHidden();
    const [n] = await notesOf(request, job.id);
    expect(n.parts.map((x) => [x.product_id, x.qty])).toEqual(made.slice(0, 9).map((x, i) => [x.id, i < 2 ? 2 : 1]));
    const list = p.getByTestId('finding-part-list'); await expect(list).toContainText('(9)'); await expect(list.getByText('•')).toHaveCount(3);
    await list.getByRole('button').click(); await expect(list.getByText('•')).toHaveCount(9); await fits(p);
    const s = await open(browser, `/repairs/${job.id}`, { role: 'sales', width: 1366, height: 900 });
    await expect(s.getByTestId('finding-part-list')).toContainText(made[0].name);
    const r = await api(request, 'POST', `/job-notes/${n.id}/estimate`, {}, 'sales');
    expect(r.estimate_lines.filter((l) => l.line_type === 'part' && l.status === 'pending')).toHaveLength(9);
  });
}

for (const [width, height, locale, theme] of [[360, 740, 'lo', 'dark'], [390, 844, 'lo', 'light'], [820, 1180, 'th', 'light'], [1366, 768, 'lo', 'dark'], [1904, 900, 'lo', 'light']]) {
  test(`50 problems and 21 systems do not grow the form; page is full width and passes axe at ${width}px`, async ({ browser, request }) => {
    test.setTimeout(120_000); // axe 3 รอบ + ภาพ
    const job = await newJob(request, { lines: [] });
    const p = await open(browser, `/repairs/${job.id}`, { width, height, locale, theme });
    await expect(p.getByTestId('tech-work')).toBeVisible(); await fits(p);
    const w = await p.evaluate(() => { const m = document.querySelector('.v-main'); const s = getComputedStyle(m); const t = document.querySelector('.tw').getBoundingClientRect(); return { free: m.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - t.width, gap: innerHeight - document.querySelector('.ft').getBoundingClientRect().bottom, wide: innerWidth >= 1100 }; });
    expect(w.free).toBeLessThanOrEqual(80); // เหลือแค่ขอบหน้า
    if (!w.wide) expect(Math.abs(w.gap)).toBeLessThanOrEqual(1); // แถบปุ่มชิดขอบล่าง
    const axe = async (n) => { await p.waitForTimeout(400); const v = (await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations; expect(v.map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((k) => k.target.join(' ')).join(' | ')}`), n).toEqual([]); await fits(p); };
    const size = async () => { const d = await openForm(p); await p.waitForTimeout(350); const h = await d.locator('.fd-b').evaluate((e) => e.scrollHeight); return { d, h }; };
    const a = await size(); await axe('form'); await shot(p, `form-${width}`);
    await a.d.locator('.v-card-actions .v-btn').first().click(); await expect(a.d).toBeHidden();
    await p.route('**/api/repair-problems?*', async (r) => { const j = await (await r.fetch()).json(); const mine = j.rows.filter((x) => x.kind === 'problem' && x.repair_system_id === D.brake.id); j.rows.push(...Array.from({ length: 50 - mine.length }, (_, i) => ({ ...mine[0], id: 90000 + i, name: `ບັນຫາທົດລອງ ${i + 1}`, name_th: null, name_en: null }))); return r.fulfill({ json: j }); });
    await p.route('**/api/repair-systems?*', async (r) => { const j = await (await r.fetch()).json(); const n = j.rows.length; j.rows.push(...Array.from({ length: 21 - n }, (_, i) => ({ ...j.rows[0], id: 9000 + i, name: `ລະບົບ ${i + 1}`, name_th: null, name_en: null }))); return r.fulfill({ json: j }); });
    const b = await size();
    expect(b.h - a.h).toBeLessThanOrEqual(56); // เพิ่มได้แค่ปุ่ม "ค้นหา / ดูทั้งหมด" แถวเดียว
    await expect(b.d.getByTestId('problem-picks').locator('.pt')).toHaveCount(6);
    await b.d.getByTestId('pick-all').click();
    const list = p.getByTestId('pick-list');
    await expect(list.locator('.pt-row')).toHaveCount(50);
    await axe('list');
    await list.getByTestId('pick-search').locator('input').fill('ທົດລອງ 37'); await expect(list.locator('.pt-row')).toHaveCount(1);
    await list.locator('.pt-row').click(); await shot(p, `list-${width}`); await list.getByTestId('pick-done').click(); await expect(list).toBeHidden();
    await expect(b.d.getByTestId('problem-picks').locator('.pt.on')).toHaveText(/ທົດລອງ 37/); // เลือกจากรายการแล้วเห็นบนฟอร์ม
    await b.d.getByTestId('urg-critical').click(); await axe('critical'); await b.d.getByTestId('urg-warning').scrollIntoViewIfNeeded(); await shot(p, `critical-${width}`);
    const small = await b.d.locator('button:visible, label.v-btn:visible').evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().height < 40).map((e) => e.className));
    expect(small).toEqual([]);
  });
}

test('shop without inspection sheets: home and job page say the same, reporting is the main button, then it waits for the quote', async ({ browser, request }) => {
  const feats = (on) => api(request, 'PUT', '/settings', { features: { ...Object.fromEntries(FEATS.map((k) => [k, true])), inspection: on } });
  await feats(false);
  try {
    test.setTimeout(120_000); // axe 3 รอบ + ภาพ
    const job = await newJob(request, { lines: [] });
    const p = await open(browser, '/');
    const card = p.getByTestId('tech-todo').locator('article', { hasText: job.plate });
    await expect(card.getByRole('link')).toHaveText('Inspect'); await card.getByRole('link').click();
    await p.getByTestId('tw-main').click();
    const d = p.getByTestId('finding-dlg');
    await d.getByTestId('problem-picks').locator('.pt').first().click(); await d.getByTestId('urg-recommended').click(); await d.getByTestId('finding-send').click();
    await expect(p.getByTestId('tw-wait')).toContainText('Waiting for s');
    await p.goto('/'); await expect(p.getByText(job.plate)).toBeVisible();
    await expect(p.getByTestId('tech-todo').locator('article', { hasText: job.plate })).toHaveCount(0);
    expect((await api(request, 'GET', `/jobs/${job.id}`)).attention).toContain('pending_quote');
  } finally { await feats(true); }
});

test('same problem twice: asks first; not sending keeps the form; a wrong report can be deleted until it is in the estimate', async ({ browser, request }) => {
  const job = await newJob(request);
  const p = await open(browser, `/repairs/${job.id}`, { width: 360, height: 740 });
  const fill = async () => { const d = await openForm(p); await d.getByTestId('problem-picks').locator('.pt').first().click(); await d.getByTestId('urg-normal').click(); await d.getByTestId('finding-send').click(); return d; };
  const list = p.getByTestId('tw-findings').locator('.item');
  await fill();
  await expect(list).toHaveCount(1);
  const d = await fill();
  await expect(p.getByText('Already reported')).toBeVisible();
  await shot(p, 'same-ask');
  await p.getByTestId('confirm-no').click();
  await expect(d.getByTestId('finding-send')).toBeEnabled(); // ฟอร์มยังอยู่
  expect(await notesOf(request, job.id)).toHaveLength(1);
  await d.getByTestId('finding-send').click();
  await p.getByTestId('confirm-yes').click();
  await expect(list).toHaveCount(2);
  await shot(p, 'same-list');
  await fits(p);
  expect((await new AxeBuilder({ page: p }).include('[data-testid=tw-findings]').analyze()).violations.map((v) => v.id)).toEqual([]);
  // ลบเรื่องที่ซ้ำ: ถามก่อน
  await list.first().getByRole('button', { name: /^Delete this report/ }).click();
  await p.getByTestId('confirm-no').click();
  await expect(list).toHaveCount(2);
  await list.first().getByRole('button', { name: /^Delete this report/ }).click();
  await p.getByTestId('confirm-yes').click();
  await expect(list).toHaveCount(1);
  const left = (await notesOf(request, job.id)).filter((n) => !n.voided_at);
  await api(request, 'POST', `/job-notes/${left[0].id}/estimate`, {}, 'sales');
  await p.reload();
  await expect(list).toHaveCount(1);
  await expect(p.getByRole('button', { name: /^Delete this report/ })).toHaveCount(0);
});

test('sales removes the line from the estimate: the technician log offers "add" again', async ({ browser, request }) => {
  const job = await newJob(request, { lines: [] });
  await api(request, 'POST', `/jobs/${job.id}/notes`, { kind: 'finding', text: 'Gas leak', severity: 'normal' }, 'technician');
  const p = await open(browser, `/repairs/${job.id}`, { role: 'sales', width: 1366, height: 900 });
  const log = p.getByTestId('job-notes');
  const add = log.getByRole('button', { name: 'Add to estimate' });
  for (let i = 0; i < 2; i += 1) {
    await add.click();
    await expect(log.getByText('In the estimate')).toBeVisible();
    await expect(add).toHaveCount(0);
    await p.locator('.v-main').getByRole('button', { name: 'Delete', exact: true }).last().click();
    await p.getByTestId('confirm-yes').click();
    await expect(add).toBeVisible();
    await expect(log.getByText('In the estimate')).toHaveCount(0);
  }
  await shot(p, 'line-removed');
});
