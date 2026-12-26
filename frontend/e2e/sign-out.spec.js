// E2E ออกจากระบบ: กดจากหน้าไหนก็ต้องถึงหน้าเข้าสู่ระบบ ไม่ค้าง ไม่มี error · หมดเวลาเข้าใช้ (401) ก็เช่นกัน · ฟอร์มค้างถามก่อน แล้วเลือกอยู่ต่อได้
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const tk = {};
const D = {};
async function api(request, method, url, body, role = 'owner') {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${tk[role]}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
/** เปิดหน้าโดยล็อกอินแล้ว (ใส่ token ครั้งเดียว ไม่ใส่กลับหลังออก) */
async function open(page, url, role) {
  await page.goto('/login');
  await page.evaluate((t) => { localStorage.setItem('tk_locale', 'en'); localStorage.setItem('tk_token', t); }, tk[role]);
  await page.goto(url);
  await expect(page.getByTestId('user-menu')).toBeVisible();
  await page.waitForLoadState('networkidle');
}
async function signOut(page) {
  await page.getByTestId('user-menu').click();
  await page.getByTestId('sign-out').click();
}
const atLogin = async (page, why) => {
  await expect(page, why).toHaveURL(/\/login/, { timeout: 5000 });
  await expect(page.locator('input[autocomplete="username"]'), why).toBeVisible();
  await expect(page.getByTestId('user-menu'), why).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('tk_token')), why).toBeNull();
};

test.beforeAll(async ({ request }) => {
  if (!(await (await request.get('/api/health')).json()).test) throw new Error('E2E runs only on the test DB');
  for (const r of ['owner', 'sales', 'warehouse', 'technician', 'accountant']) tk[r] = (await (await request.post('/api/auth/login', { data: { username: r, password: PASSWORD } })).json()).token;
  const me = await api(request, 'GET', '/auth/me', undefined, 'technician');
  D.cust = await api(request, 'POST', '/customers', { name: `E2E OUT ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  const car = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `SO${stamp}`.slice(0, 12), brand: 'Toyota', model: 'Hilux' });
  D.job = await api(request, 'POST', '/repairs', { customer_id: D.cust.id, vehicle_id: car.id, odometer_in: 1000, symptom: 'Noise', technician_ids: [me.id ?? me.user.id] });
  await api(request, 'POST', `/jobs/${D.job.id}/notes`, { kind: 'finding', text: 'Worn pad' }, 'technician'); // มีบันทึกในงาน = เงื่อนไขที่เคยค้าง
  await api(request, 'POST', `/jobs/${D.job.id}/checks`, { kind: 'inspection' }, 'technician');
  D.product = await api(request, 'POST', '/products', { name: `E2E OUT Pad ${stamp}`, price_retail: 100000 });
});

const PAGES = {
  owner: ['/', '/sell', '/sell/order', '/orders', '/quotations', '/quotations/new', '/jobs', '/jobs/new', '/repairs', '/repairs/new', 'JOB', '/customers', 'CUST', '/products', '/products/prices', '/products/warranty', '/stock', '/purchases', '/finance', '/accountant-pack', '/reports', '/master', '/help', '/settings'],
  technician: ['/', 'JOB', '/repairs', '/jobs', '/products', '/reports'],
  sales: ['/', 'JOB', '/repairs', '/sell'],
  warehouse: ['/', 'JOB', '/stock'],
  accountant: ['/', '/finance', '/reports'],
};
for (const [role, pages] of Object.entries(PAGES)) {
  test(`${role}: sign out reaches the login page from every page`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = [];
    let where = '';
    page.on('pageerror', (e) => errors.push(`${where}: ${e.message.slice(0, 120)}`));
    page.on('console', (m) => { if (m.type() === 'warning' && /Unhandled error/.test(m.text())) errors.push(`${where}: ${m.text().slice(0, 120)}`); });
    for (const p of pages) {
      where = p;
      await open(page, p.replace('JOB', `/repairs/${D.job.id}`).replace('CUST', `/customers/${D.cust.id}`), role);
      await signOut(page);
      await expect.soft(page, `${role} ${p}`).toHaveURL(/\/login/, { timeout: 4000 });
      if (/\/login/.test(page.url())) await atLogin(page, `${role} ${p}`);
    }
    expect(errors).toEqual([]);
  });
}

for (const role of ['technician', 'owner']) {
  test(`${role}: expired session on a repair job goes to the login page`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 120)));
    await open(page, `/repairs/${D.job.id}`, role);
    await page.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"code":"UNAUTHORIZED","message":"x"}}' }));
    await page.keyboard.press('Control+k'); // ค้นหารวม = เรียก server ครั้งถัดไป
    await page.keyboard.type('E2E');
    await atLogin(page, role);
    expect(errors).toEqual([]);
  });
}

async function dirtyPrices(page) {
  await open(page, '/products/prices?filter=all', 'owner');
  await page.locator('.v-main tbody input[type=text]:visible').first().fill('123');
}
test('unsaved prices: sign out asks first; staying keeps the user signed in, leaving signs out', async ({ page }) => {
  await dirtyPrices(page);
  await signOut(page);
  await page.getByTestId('confirm-no').click();
  await expect(page).toHaveURL(/\/products\/prices/);
  await expect(page.getByTestId('user-menu')).not.toContainText('undefined');
  expect(await page.evaluate(() => localStorage.getItem('tk_token'))).not.toBeNull();
  await signOut(page);
  await page.getByTestId('confirm-yes').click();
  await atLogin(page, 'leave');
});

test('expired session with unsaved prices goes to the login page without asking', async ({ page }) => {
  await dirtyPrices(page);
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"code":"UNAUTHENTICATED","message":"x"}}' }));
  await page.keyboard.press('Control+k');
  await page.keyboard.type('E2E');
  await atLogin(page, 'expired');
  await expect(page.getByTestId('confirm-yes')).toHaveCount(0);
});

test('next user signs in after sign out and sees their own menu', async ({ page }) => {
  await open(page, `/repairs/${D.job.id}`, 'technician');
  await signOut(page);
  await atLogin(page, 'technician');
  await page.locator('input[autocomplete="username"]').fill('owner');
  await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('user-menu')).toBeVisible();
  await expect(page.locator('.side')).toContainText('Settings');
});
