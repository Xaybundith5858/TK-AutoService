// E2E จากการลองใช้จริงทีละบทบาท 2026-12-25: ปุ่มขั้นถัดไปหลังลูกค้าตอบ · มอบหมายช่างจากหน้างาน · เตือนราคา ฿0 · เบิกบางส่วน · แถบบนไม่ล้นจอ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { tk: {} };
async function api(request, method, url, body, role = 'owner') {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.tk[role]}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function as(browser, role, url, { viewport = { width: 1366, height: 900 }, locale = 'en' } = {}) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(([t, l]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); }, [D.tk[role], locale]);
  const page = await ctx.newPage();
  await page.goto(url);
  return page;
}
const dialog = (page) => page.locator('.v-overlay--active .v-card').last();
const shot = async (page, name) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); };

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'sales', 'technician', 'warehouse']) D.tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  D.cust = await api(request, 'POST', '/customers', { name: `E2E RR Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E RR Sup ${stamp}`, currency: 'THB' });
  D.part = await api(request, 'POST', '/products', { name: `E2E RR Part ${stamp}`, price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, currency: 'THB', items: [{ product_id: D.part.id, qty: 5, unit_price: 500 }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
});

test('sales assigns a technician on the job page, is warned about a ฿0 line, then the next step is Repairing; partial take says so', async ({ browser, request }) => {
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `RR${stamp}`.slice(0, 12), brand: 'Toyota' });
  const job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: 'E2E roles', system_ids: [], technician_ids: [] });
  await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'labor', description: 'Forgot the price', qty: 1, unit_price_thb: 0 });
  await api(request, 'POST', `/jobs/${job.id}/estimate-lines`, { line_type: 'part', product_id: D.part.id, qty: 2 });
  const sales = await as(browser, 'sales', `/repairs/${job.id}`);
  await expect(sales.getByRole('button', { name: 'Next: Record customer answer' })).toBeVisible();
  await sales.getByTestId('assign-tech').click();
  await dialog(sales).locator('.v-select').filter({ hasText: 'Technicians' }).click();
  await sales.locator('.v-overlay--active .v-list-item').filter({ hasText: /^Test technician$/ }).click();
  await sales.keyboard.press('Tab');
  await sales.locator('.v-card').filter({ hasText: 'Edit check-in' }).getByRole('button', { name: 'Save' }).last().click();
  await expect(sales.locator('dd', { has: sales.getByTestId('assign-tech') })).toContainText('Test technician');

  await sales.getByTestId('next-step').click(); // ปุ่มหลักเปิดหน้าต่างเดียวกับในใบประเมิน
  await expect(dialog(sales).getByTestId('zero-price')).toContainText('1 line(s) priced ฿0');
  await shot(sales, 'zero-price');
  await dialog(sales).locator('.v-checkbox').last().locator('input').check(); // ลูกค้ายืนยัน
  await expect(dialog(sales).getByRole('button', { name: 'Save answer' })).toBeDisabled(); // C93: ฿0 ต้องยืนยันก่อน
  await dialog(sales).getByTestId('zero-ok').locator('input').check();
  await dialog(sales).getByRole('button', { name: 'Save answer' }).click();
  await expect(sales.getByRole('button', { name: 'Next: Repairing' })).toBeEnabled();
  await shot(sales, 'next-repairing');

  const tech = await as(browser, 'technician', `/repairs/${job.id}`, { viewport: { width: 390, height: 844 } });
  await tech.getByTestId('tw-full').click(); // รายละเอียดเต็ม (หน้าเดิม)
  await tech.getByRole('button', { name: 'Take', exact: true }).click();
  await expect(dialog(tech).getByLabel('Qty')).toHaveValue('2'); // เริ่มที่ยอดที่เหลือ
  await dialog(tech).getByLabel('Qty').fill('1');
  await dialog(tech).getByRole('button', { name: 'Take', exact: true }).click();
  await expect(tech.getByTestId('part-status')).toHaveText('Partly issued');
  await shot(tech, 'partly');
  await tech.getByRole('button', { name: 'Take', exact: true }).click();
  await dialog(tech).getByRole('button', { name: 'Take', exact: true }).click();
  await expect(tech.getByTestId('part-status')).toHaveText('Issued');
  await tech.getByTestId('tw-back').click();
  await tech.getByTestId('tw-main').click(); // เริ่มซ่อม
  await expect(tech.getByTestId('tw-tasks')).toContainText('Forgot the price');
});

for (const [width, locale] of [[1366, 'lo'], [1366, 'th'], [1366, 'en'], [1280, 'en'], [390, 'en'], [375, 'lo'], [360, 'en']]) {
  test(`top bar fits at ${width}px ${locale}: rates on one line, user menu inside the screen`, async ({ browser }) => {
    const page = await as(browser, 'warehouse', '/stock', { viewport: { width, height: 844 }, locale });
    const user = page.locator('.topbar .user');
    await expect(user).toBeVisible();
    const r = await page.evaluate(() => {
      const kids = [...document.querySelectorAll('.topbar .v-toolbar__content > *')].filter((e) => e.offsetParent && !e.classList.contains('v-spacer')).map((e) => e.getBoundingClientRect());
      const rates = [...document.querySelectorAll('.topbar .rates > span')].map((e) => e.getClientRects().length);
      const chip = document.querySelector('.test-chip')?.getBoundingClientRect(); const next = document.querySelector('.topbar .rates')?.getBoundingClientRect();
      return { right: Math.max(...kids.map((k) => k.right)), overlap: kids.some((k, i) => i && k.left < kids[i - 1].right - 1), rates, chipOver: !!(chip && next?.width && chip.right > next.left) };
    });
    expect(r.right).toBeLessThanOrEqual(width);
    expect(r.overlap).toBe(false);
    expect(r.chipOver).toBe(false);
    if (width >= 1280) expect(await page.locator('.topbar .rates').evaluate((e) => e.getBoundingClientRect().height)).toBeLessThan(26);
    await shot(page, `top-${width}-${locale}`);
    await user.click();
    await expect(page.locator('.v-overlay--active .mdi-logout')).toBeVisible();
  });
}
