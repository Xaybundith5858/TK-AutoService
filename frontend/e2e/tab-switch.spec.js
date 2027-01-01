// E2E สลับแท็บไม่ค้าง (2026-12-08): เดิมกดกลุ่มรายงานแล้วแท็บสลับไปมา (voids ↔ jobParts) ดึงรายงาน 17 ครั้ง ค้าง 2–3 วินาที
// และทุกหน้าที่มี ?tab= (รายงาน/การเงิน/สาง/ลูกค้า/ตั้งค่า …) สร้างหน้าใหม่ทั้งหน้าทุกครั้งที่กดแท็บ
// ตรวจ: กดกลุ่ม = ดึงรายงาน 1 ครั้ง, หน้าไม่สร้างใหม่, ลิงก์ ?tab= ไปหน้าเดิมยังเปลี่ยนแท็บ · อ่านอย่างเดียว ไม่สร้างข้อมูล
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const D = {};

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('report groups: one request per click, page is not rebuilt, ?tab= link on the same page still switches', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/reports?tab=profit');
  const groups = page.locator('.rep-groups .v-btn');
  await expect(page.locator('.v-tab--selected')).toHaveText('Profit & loss');
  await page.locator('.rep-groups').evaluate((el) => { el.dataset.mark = '1'; });
  const calls = [];
  page.on('request', (r) => { if (r.url().includes('/api/reports/')) calls.push(new URL(r.url()).pathname); });

  for (const i of [1, 2, 3, 0]) {
    calls.length = 0;
    await groups.nth(i).click();
    await expect(groups.nth(i)).toHaveClass(/v-btn--active/);
    await page.waitForTimeout(700); // เวลาให้แท็บสลับไปมา (ถ้ายังมีปัญหาเดิม)
    expect(calls, `group ${i}`).toHaveLength(1);
  }
  await expect(page.locator('.rep-groups[data-mark]')).toHaveCount(1); // หน้าเดิม ไม่สร้างใหม่

  await page.locator('.v-tab').nth(2).click();
  await expect(page).toHaveURL(/tab=top/);
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/reports?tab=stock'));
  await expect(page.locator('.v-tab--selected')).toHaveText('Stock on hand');
  await expect(page.locator('.rep-groups .v-btn--active')).toContainText('Products & stock');
});

test('finance tabs switch without rebuilding the page', async ({ page }) => {
  await page.goto('/finance?tab=entries');
  await page.locator('main').evaluate((el) => { el.firstElementChild.dataset.mark = 'f'; });
  await page.getByRole('tab', { name: 'Accounts' }).click();
  await expect(page).toHaveURL(/tab=accounts/);
  await expect(page.locator('main [data-mark="f"]')).toHaveCount(1);
});
