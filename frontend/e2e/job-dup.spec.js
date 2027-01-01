// E2E ใบงานติดตั้งซ้ำรถคันเดิม (ข้อสมมติ C60): เตือน ไม่ห้าม
// รถมีใบงานติดตั้งที่ยังไม่เสร็จ → แถบเตือนพร้อมเลขใบ (ลิงก์) · กดสร้าง → ถามยืนยัน · ยกเลิก = ไม่สร้าง · ยืนยัน = สร้างใบใหม่
// รถที่ไม่มีใบค้าง → ไม่เตือน ไม่ถาม · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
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

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.svc = await api(request, 'POST', '/services', { name: `E2E JD Fit ${stamp}`, price: 20000 });
  D.prod = await api(request, 'POST', '/products', { name: `E2E JD Bar ${stamp}`, unit: 'ຊິ້ນ', price_retail: 90000 });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E JD Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.veh = await api(request, 'POST', '/vehicles', { customer_id: D.cust.id, plate: `JD${stamp}`.slice(0, 12), brand: 'Toyota' });
  D.cust2 = await api(request, 'POST', '/customers', { name: `E2E JD Free ${stamp}`, phone: '020' + String(Date.now() + 7).slice(-8) });
  await api(request, 'POST', '/vehicles', { customer_id: D.cust2.id, plate: `JF${stamp}`.slice(0, 12), brand: 'Isuzu' });
  D.job = await api(request, 'POST', '/jobs', { order: { customer_id: D.cust.id, vehicle_id: D.veh.id, items: [{ item_type: 'service', service_id: D.svc.id, qty: 1 }] } });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

const next = (page) => page.locator('.step-nav').getByRole('button', { name: 'Next' });
async function fill(page, name) {
  await page.goto('/jobs/new');
  const box = page.getByRole('combobox', { name: 'Customer' });
  await box.click();
  await box.fill(name);
  await page.locator('.v-overlay--active .v-list-item', { hasText: name }).first().click();
}
async function toReview(page) {
  await next(page).click();
  const search = page.getByRole('textbox', { name: /Scan barcode/ });
  await search.fill(D.prod.name);
  await page.locator('.result', { hasText: D.prod.name }).click();
  await expect(page.locator('.lines-tbl .line-row', { hasText: D.prod.name })).toBeVisible();
  await next(page).click();
}
const jobsOf = async (request, vehId) => (await api(request, 'GET', `/jobs?job_type=install&vehicle_id=${vehId}&limit=50`)).rows;

test('vehicle with an unfinished install job: warning with the job number, confirm before creating; cancel = nothing created, confirm = new job', async ({ page, request }) => {
  await fill(page, D.cust.name);
  const warn = page.getByTestId('open-jobs');
  await expect(warn).toContainText('already has an unfinished installation job');
  await expect(warn.getByRole('link', { name: D.job.number })).toHaveAttribute('href', `/jobs/${D.job.id}`);
  await toReview(page);
  const before = (await jobsOf(request, D.veh.id)).length;

  await page.getByRole('button', { name: 'Create job' }).click();
  const dlg = page.locator('.v-overlay--active .v-card').last();
  await expect(dlg).toContainText('Create another job?');
  await expect(dlg).toContainText(D.job.number);
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/jobs\/new/);
  expect((await jobsOf(request, D.veh.id)).length).toBe(before);

  await page.getByRole('button', { name: 'Create job' }).click();
  await page.locator('.v-overlay--active .v-card').last().getByRole('button', { name: 'Confirm' }).click();
  await page.waitForURL(/\/jobs\/\d+$/);
  expect((await jobsOf(request, D.veh.id)).length).toBe(before + 1);
});

test('vehicle without an unfinished install job: no warning, no question', async ({ page, request }) => {
  await fill(page, D.cust2.name);
  await expect(page.locator('.s1')).toContainText(`JF${stamp}`.slice(0, 12)); // รถคันเดียวถูกเลือกให้เอง
  await expect(page.getByTestId('open-jobs')).toHaveCount(0);
  await toReview(page);
  await page.getByRole('button', { name: 'Create job' }).click();
  await page.waitForURL(/\/jobs\/\d+$/); // ไม่มีหน้าต่างถาม
});
