// E2E หน้างานช่าง T-1…T-4 (C81–C84): เดินครบทาง ตรวจ → พบปัญหา → ซ่อมจับเวลา → เบิก → ทดสอบ → QC ไม่ผ่าน → แก้ → ผ่าน · กดซ้ำ/เน็ตหลุด · จอมือถือ/แท็บเล็ต · axe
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
async function open(browser, url, { width = 390, height = 844, locale = 'en', theme = 'dark', role = 'technician' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(([t, l, th]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); localStorage.setItem('tk_theme', th); }, [D.tk[role], locale, theme]);
  const page = await ctx.newPage();
  await page.goto(url);
  return page;
}
const shot = async (page, name) => { if (process.env.E2E_SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); } };
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const noMoney = async (page) => expect(await page.locator('main, body').first().innerText()).not.toMatch(/฿|\bTHB\b/);
async function newJob(request, { lines = [{ line_type: 'labor', description: 'Front shocks', qty: 1, unit_price_thb: 50000 }, { line_type: 'labor', description: 'Wheel alignment', qty: 1, unit_price_thb: 30000 }], start = true, answer = true } = {}) {
  D.n += 1;
  const plate = `TW${D.n}${stamp}`.slice(0, 12);
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate, brand: 'Toyota', model: 'Hilux' });
  const job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 85000, symptom: 'Front shocks leak', system_ids: [D.brake.id], technician_ids: [D.techId] });
  let r = job;
  for (const l of lines) r = await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, l);
  if (lines.length && answer) await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((l) => l.id), declined_ids: [] });
  if (lines.length && answer && start) await api(request, 'POST', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
  return { id: job.id, plate, lines: r.estimate_lines || [] };
}
const stock = async (request) => (await api(request, 'GET', `/products/${D.part.id}`)).stock_qty;
const task = (p, name) => p.getByTestId('tw-tasks').locator('.item', { hasText: name });

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'manager', 'sales', 'technician']) D.tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  D.techId = (await api(request, 'GET', '/auth/me', undefined, 'technician')).id ?? (await api(request, 'GET', '/auth/me', undefined, 'technician')).user.id;
  D.brake = (await api(request, 'GET', '/repair-systems?limit=100')).rows.find((x) => x.name_en === 'Brakes');
  D.cust = await api(request, 'POST', '/customers', { name: `E2E TW ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E TW Sup ${stamp}`, currency: 'THB' });
  D.part = await api(request, 'POST', '/products', { name: `E2E TW Pad ${stamp}`, price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, currency: 'THB', items: [{ product_id: D.part.id, qty: 20, unit_price: 500 }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
});

test('whole job by tapping: inspect, report, start, timer, parts, test fail, fix, QC fail, fix, QC pass', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const job = await newJob(request, { lines: [] });
  const p = await open(browser, '/');
  await p.getByTestId('tech-todo').locator('article', { hasText: job.plate }).getByRole('link').click();
  await expect(p.getByTestId('tech-work')).toBeVisible();
  await expect(p.getByTestId('tw-main')).toContainText('Start inspection');

  // พบปัญหา: ไม่พิมพ์เลย
  await p.getByTestId('tw-finding').click();
  const dlg = p.getByTestId('finding-dlg');
  await expect(dlg.getByTestId('finding-system')).toContainText('Brakes'); // ระบบของงานเลือกไว้ให้
  await expect(dlg.getByTestId('finding-send')).toBeDisabled();
  await dlg.getByRole('button', { name: 'Brake pads worn' }).click();
  await dlg.getByTestId('urg-critical').click();
  await expect(dlg.getByTestId('finding-send')).toBeDisabled(); // ห้ามขับต้องมีเหตุผล
  await dlg.getByRole('button', { name: 'Brakes do not hold' }).click();
  await dlg.locator('input[type=file]').setInputFiles(PNG);
  await dlg.locator('.pp-search input').fill(D.part.name);
  await p.locator('.pp-item', { hasText: D.part.name }).click();
  await noMoney(p);
  await dlg.getByTestId('finding-send').click();
  await expect(p.getByTestId('tw-findings')).toContainText('Reported');
  const note = (await api(request, 'GET', `/jobs/${job.id}`)).notes[0];
  expect([note.severity, note.product_id, !!note.photo_path]).toEqual(['critical', D.part.id, true]);

  // ฝ่ายขายเสนอราคา → ลูกค้าอนุมัติ → ช่างเริ่มซ่อม
  let r = await api(request, 'POST', `/job-notes/${note.id}/estimate`, {}, 'sales');
  await p.reload();
  await expect(p.getByTestId('tw-findings')).toContainText('With customer');
  await api(request, 'POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, confirm_zero: true, approved_ids: r.estimate_lines.map((l) => l.id), declined_ids: [] });
  await p.goto('/');
  await p.getByTestId('tech-todo').locator('article', { hasText: job.plate }).getByRole('link', { name: 'Start repair' }).click();
  await p.getByTestId('tw-main').click();
  await expect(p.getByTestId('tw-tasks')).toBeVisible();
  await expect(p.getByTestId('tw-main')).toContainText('Start: ເບຣກ'); // ปุ่มหลัก = เริ่มรายการถัดไป

  // จับเวลา
  await p.getByTestId('tw-main').click();
  await expect(p.getByTestId('tw-now').getByRole('timer')).toHaveText(/^00:00:0[1-9]$/);
  await expect(p.getByTestId('tw-main')).toContainText('Go to testing');
  await expect(p.getByTestId('tw-main')).toBeDisabled();
  await p.getByTestId('tw-now').getByRole('button', { name: 'Pause' }).click();
  await expect(p.getByTestId('tw-now')).toHaveCount(0);
  await p.getByTestId('tw-tasks').getByRole('button', { name: /Start|Continue/ }).click();

  // เบิก: ตัดครั้งเดียว
  const before = await stock(request);
  await p.getByTestId('tw-parts').getByRole('button', { name: 'Take 1' }).click();
  await p.getByTestId('tw-part-save').click();
  await expect(p.getByTestId('tw-parts')).toContainText('Taken 1');
  expect(before - await stock(request)).toBe(1);
  await p.getByTestId('tw-camera').setInputFiles(PNG);
  await expect(p.getByTestId('tw-photos')).toContainText('Photos during repair');
  // ถ่ายผิด: ลบได้จากหน้าช่าง ถามก่อนเสมอ
  const pics = p.getByTestId('tw-photos').locator('.pw');
  await expect(pics).toHaveCount(1);
  await pics.getByRole('button', { name: /^Delete/ }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(pics).toHaveCount(1);
  await pics.getByRole('button', { name: /^Delete/ }).click();
  await p.getByRole('dialog').getByRole('button', { name: /Confirm|Delete|OK/ }).click();
  await expect(pics).toHaveCount(0);
  await p.getByTestId('tw-camera').setInputFiles(PNG);
  await expect(pics).toHaveCount(1);
  await p.getByTestId('tw-now').getByRole('button', { name: 'Done' }).click();

  // ทดสอบไม่ผ่าน → กลับมาแก้ → ผ่าน → QC
  await p.getByTestId('tw-main').click();
  await expect(p.getByTestId('tw-main')).toBeDisabled();
  await p.getByTestId('tw-test').getByRole('button', { name: 'Fail' }).click();
  await expect(p.getByTestId('tw-main')).toBeDisabled(); // ต้องมีเหตุผล
  await p.getByTestId('tw-test').getByRole('button', { name: 'Still noisy' }).click();
  await expect(p.getByTestId('tw-main')).toContainText('Go fix 1 items');
  await p.getByTestId('tw-main').click();
  await expect(p.getByTestId('tw-main')).toContainText('Start: '); // กลับมาแก้ ยังไปทดสอบไม่ได้
  const redo = async () => {
    await p.getByTestId('tw-tasks').getByRole('button', { name: /Start|Continue|Redo/ }).first().click();
    await p.getByTestId('tw-now').getByRole('button', { name: 'Done' }).click();
    await p.getByTestId('tw-main').click();
    await p.getByTestId('tw-test').getByRole('button', { name: 'Pass' }).click();
    await expect(p.getByTestId('tw-main')).toContainText('Send to QC');
    await p.getByTestId('tw-main').click();
    await expect(p.getByTestId('tw-sent')).toContainText('Sent to QC');
  };
  await redo();

  // QC ไม่ผ่าน → หน้าแรกบอกให้ไปแก้
  const finish = async (bad) => {
    const q = (await api(request, 'POST', `/jobs/${job.id}/checks`, { kind: 'qc' }, 'manager')).checks.filter((c) => c.kind === 'qc').at(-1);
    return api(request, 'POST', `/job-checks/${q.id}/finish`, { results: q.results.map((x, i) => ({ id: x.id, status: bad && !i ? 'fail' : 'pass', ...(bad && !i ? { note: 'Pedal is soft', assignee_id: D.techId } : {}) })) }, 'manager');
  };
  await finish(true);
  await p.goto('/');
  await p.getByTestId('tech-todo').locator('article', { hasText: job.plate }).getByRole('link', { name: 'Go fix' }).click();
  await expect(p.getByTestId('tw-fix')).toContainText('Pedal is soft');
  await redo();
  await finish(false);
  await p.reload();
  await expect(p.getByTestId('tw-sent')).toContainText('QC passed');
  await noMoney(p);
  // ผู้จัดการเห็นความคืบหน้า
  const m = await open(browser, `/repairs/${job.id}`, { width: 1366, height: 900, role: 'manager' });
  await expect(m.getByTestId('repair-progress')).toContainText('1 of 1 done');
  await expect(m.getByTestId('repair-progress')).toContainText('Technician test 3');
});

test('lost connection and double taps: nothing is saved twice', async ({ browser, request }) => {
  const job = await newJob(request, { lines: [{ line_type: 'labor', description: 'Pads', qty: 1, unit_price_thb: 50000 }, { line_type: 'part', product_id: D.part.id, qty: 4 }] });
  const p = await open(browser, `/repairs/${job.id}`);
  // server รับแล้วแต่คำตอบไม่ถึงมือถือ → กดส่งซ้ำ
  let lost = true;
  await p.route('**/notes', async (route) => { if (lost) { lost = false; await route.fetch(); return route.abort('connectionreset'); } return route.continue(); });
  await p.getByTestId('tw-finding').click();
  const dlg = p.getByTestId('finding-dlg');
  await dlg.getByRole('button', { name: 'Brake noise' }).click();
  await dlg.getByTestId('urg-normal').click();
  await dlg.getByTestId('finding-send').click();
  await expect(dlg.getByTestId('finding-send')).toBeEnabled();
  await expect(dlg).toBeVisible(); // ข้อมูลที่เลือกยังอยู่
  await dlg.getByTestId('finding-send').click();
  await expect(dlg).toBeHidden();
  expect((await api(request, 'GET', `/jobs/${job.id}`)).notes.filter((n) => n.kind === 'finding')).toHaveLength(1);

  await p.context().setOffline(true);
  await p.getByTestId('tw-tasks').getByRole('button', { name: 'Start', exact: true }).click();
  await expect(p.locator('.v-snackbar, [role=alert], .toast').first()).toBeVisible();
  await expect(p.getByTestId('tw-now')).toHaveCount(0); // ไม่แกล้งว่าสำเร็จ
  await p.context().setOffline(false);
  await p.getByTestId('tw-tasks').getByRole('button', { name: 'Start', exact: true }).dblclick();
  await expect(p.getByTestId('tw-now')).toBeVisible();
  expect((await api(request, 'GET', `/jobs/${job.id}`)).work_logs).toHaveLength(1);

  const before = await stock(request);
  await p.getByTestId('tw-parts').getByRole('button', { name: 'Take 4' }).click();
  await p.getByTestId('tw-part-save').dblclick();
  await expect(p.getByTestId('tw-parts')).toContainText('Taken 4');
  expect(before - await stock(request)).toBe(4);
  await p.getByTestId('tw-parts').getByRole('button', { name: 'Return parts' }).click();
  await p.getByTestId('tw-part-save').click();
  await expect(p.getByTestId('tw-parts')).toContainText('Taken 3');
  expect(before - await stock(request)).toBe(3);
});

test('technician cannot change prices, answers or the problem list', async ({ browser, request }) => {
  const job = await newJob(request);
  const as = (method, url, data) => request.fetch(`/api${url}`, { method, data, headers: { Authorization: `Bearer ${D.tk.technician}` } });
  for (const [m, u, b] of [['PUT', `/jobs/${job.id}/estimate-lines/${job.lines[0].id}`, { unit_price_thb: 1 }], ['POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'labor', description: 'x', unit_price_thb: 1 }], ['POST', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', approved_ids: [], declined_ids: [] }], ['POST', '/repair-problems', { kind: 'test_fail', name: 'x' }], ['PUT', '/settings', { tech_test_required: false }]]) {
    expect((await as(m, u, b)).status(), `${m} ${u}`).toBe(403);
  }
  const p = await open(browser, `/repairs/${job.id}`);
  await p.getByTestId('tw-full').click();
  await expect(p.getByTestId('repair-timeline')).toBeVisible();
  await noMoney(p);
  await p.getByTestId('tw-back').click();
  await expect(p.getByTestId('tech-work')).toBeVisible();
});

test('owner adds a problem and turns the test off in settings; the technician sees both', async ({ browser, request }) => {
  const name = `Caliper stuck ${stamp}`;
  const o = await open(browser, '/master?tab=repairProblems', { width: 1366, height: 900, role: 'owner' });
  await o.getByRole('button', { name: 'Add' }).first().click();
  const d = o.locator('.v-overlay--active .v-card').last();
  await d.locator('.v-select').first().click();
  await o.getByRole('option', { name: 'Brakes' }).click();
  await d.getByLabel(/^Name/).first().fill(name);
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d).toBeHidden();
  await shot(o, 'master-problems');
  try {
    await o.goto('/settings?tab=repair');
    await o.getByTestId('set-tech-test').locator('input').uncheck();
    await o.locator('.card', { has: o.getByTestId('set-tech-test') }).last().getByRole('button', { name: 'Save' }).click();
    await expect.poll(async () => (await api(request, 'GET', '/settings')).tech_test_required).toBe(false);
    const job = await newJob(request, { lines: [{ line_type: 'labor', description: 'One task', qty: 1, unit_price_thb: 1000 }] });
    const p = await open(browser, `/repairs/${job.id}`);
    await p.getByTestId('tw-finding').click();
    await p.getByTestId('pick-all').click(); // รายการใหม่อยู่ในรายการทั้งหมด ค้นเจอ
    await p.getByTestId('pick-search').locator('input').fill(name);
    await expect(p.getByTestId('pick-list').locator('.pt-row')).toHaveCount(1);
    await p.getByTestId('pick-done').click();
    await p.getByTestId('finding-dlg').getByRole('button', { name: 'Cancel' }).click();
    await p.getByTestId('tw-tasks').getByRole('button', { name: 'Start', exact: true }).click();
    await p.getByTestId('tw-now').getByRole('button', { name: 'Done' }).click();
    await p.getByTestId('tw-main').click();
    await expect(p.getByTestId('tw-sent')).toBeVisible();
  } finally { await api(request, 'PUT', '/settings', { tech_test_required: true }); }
});

for (const [width, height, locale, theme] of [[360, 740, 'lo', 'dark'], [390, 844, 'lo', 'light'], [820, 1180, 'th', 'light'], [1366, 900, 'lo', 'dark']]) {
  test(`busy job fits and passes axe at ${width}px ${locale} ${theme}`, async ({ browser, request }) => {
    const long = 'ປ່ຽນໂຊ້ກໜ້າ ຊ້າຍ-ຂວາ ພ້ອມຊຸດສະປຣິງ ແລະ ບູດຢາງທຸກຕົວ';
    const job = await newJob(request, { lines: [...Array.from({ length: 9 }, (_, i) => ({ line_type: 'labor', description: `${long} ${i + 1}`, qty: 1, unit_price_thb: 1000 })), { line_type: 'part', product_id: D.part.id, qty: 1 }] });
    const w = (i, action) => api(request, 'POST', `/jobs/${job.id}/work`, { action, estimate_line_id: job.lines[i].id }, 'technician');
    await w(0, 'start'); await w(0, 'done'); await w(1, 'start');
    const list = (await api(request, 'GET', '/repair-problems?limit=500')).rows.filter((x) => x.repair_system_id === D.brake.id);
    for (let i = 0; i < 4; i += 1) await api(request, 'POST', `/jobs/${job.id}/notes`, { kind: 'finding', allow_same: true, repair_system_id: D.brake.id, problem_ids: list.slice(0, i + 1).map((x) => x.id), severity: i % 2 ? 'normal' : 'critical', severity_reason: 'Brakes do not hold' }, 'technician');
    const p = await open(browser, `/repairs/${job.id}`, { width, height, locale, theme });
    const tag = `${width}-${locale}-${theme}`;
    const axe = async (name) => {
      await p.waitForTimeout(400);
      const v = (await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations;
      expect(v.map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((k) => k.target.join(' ')).join(' | ')}`), name).toEqual([]);
      await fits(p);
    };
    await expect(p.getByTestId('tw-now')).toBeVisible();
    await shot(p, `repair-${tag}`); await axe('repair');
    // ปุ่มกดได้ ≥ 40px และปุ่มล่างติดจอ
    const small = await p.getByTestId('tech-work').locator('button:visible, a.v-btn:visible, label.v-btn:visible').evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().height < 40 && !e.classList.contains('hrs')).map((e) => e.textContent.trim()));
    expect(small).toEqual([]);
    await expect(p.getByTestId('tw-finding')).toBeInViewport();
    await p.getByTestId('tw-finding').click();
    await p.getByTestId('problem-picks').getByRole('button').first().click();
    await shot(p, `finding-${tag}`); await axe('finding');
    await p.getByTestId('finding-dlg').locator('.v-card-actions .v-btn').first().click();
    for (let i = 1; i < 9; i += 1) await w(i, 'done');
    await p.reload();
    await p.getByTestId('tw-main').click();
    await p.getByTestId('tw-test').first().locator('.pf').nth(1).click();
    await p.getByTestId('tw-test').nth(1).locator('.pf').first().click();
    await shot(p, `test-${tag}`); await axe('test');
    await p.goto('/');
    await expect(p.getByTestId('tech-todo')).toBeVisible();
    await shot(p, `home-${tag}`); await axe('home');
  });
}
