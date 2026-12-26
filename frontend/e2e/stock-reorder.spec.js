// E2E หน้าสาง: ติ๊ก "เฉพาะหมด / ใกล้หมด" → ปุ่ม "สั่งซื้อ (แนะนำจำนวน)" พาไปแท็บแนะนำสั่งซื้อ · ไม่ติ๊ก = ไม่มีปุ่ม · ฝ่ายขาย (ไม่มีสิทธิ์ใบสั่งซื้อ) ไม่เห็น
// อ่านอย่างเดียว ไม่สร้างข้อมูล · สวิตช์ purchase_insights เปิดโดย global-setup
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const login = async (request, username) => (await (await request.post('/api/auth/login', { data: { username, password: PASSWORD } })).json()).token;
const useToken = (page, tk) => page.addInitScript((t) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', 'en'); }, tk);

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
});

test('low-stock filter shows Reorder → suggestions tab', async ({ page, request }) => {
  await useToken(page, await login(request, 'owner'));
  await page.goto('/stock');
  await expect(page.getByTestId('stock-reorder')).toHaveCount(0);
  await page.getByLabel('Out of stock / low only').check();
  await page.getByTestId('stock-reorder').click();
  await expect(page).toHaveURL(/\/purchases\?.*tab=suggest/);
  await expect(page.locator('main .v-tab--selected')).toContainText('Reorder suggestions');
});

test('sales cannot see Reorder (no purchase permission)', async ({ page, request }) => {
  await useToken(page, await login(request, 'sales'));
  await page.goto('/stock?low=1');
  await expect(page.locator('main')).toContainText('Out of stock / low only');
  await expect(page.getByTestId('stock-reorder')).toHaveCount(0);
});
