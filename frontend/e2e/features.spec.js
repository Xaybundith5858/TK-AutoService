// สวิตช์ฟังก์ชัน (C64): ปิด = เมนู/แท็บ/ปุ่มหาย ข้อมูลไม่หาย · เปิดคืนจาก ตั้งค่า › ฟังก์ชันที่ใช้
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { FEATS } from './global-setup.js';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
let token;
const setFeats = (request, on) => request.put('/api/settings', { headers: { Authorization: `Bearer ${token}` }, data: { features: Object.fromEntries(FEATS.map((k) => [k, on])) } });
const asOwner = (page) => page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, token);

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  expect((await setFeats(request, false)).ok()).toBeTruthy();
});
test.afterAll(async ({ request }) => { await setFeats(request, true); });

test('ปิดทุกสวิตช์: แท็บจัดซื้อ/รายงาน/เมนูชุดบัญชี/ปุ่มจอลูกค้า หาย', async ({ page }) => {
  await asOwner(page);
  await page.goto('/purchases?tab=rfq'); // ลิงก์เก่าไปแท็บที่ปิด → กลับแท็บแรก
  const tabs = page.locator('.v-tabs .v-tab');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('a[href="/accountant-pack"]')).toHaveCount(0);

  await page.goto('/reports');
  await expect(page.locator('.rep-groups .v-btn')).toHaveCount(4); // ขาย, งาน, สต็อก, เงิน — ไม่มีกลุ่มจัดซื้อ
  await expect(page.locator('.rep-groups')).not.toContainText('Purchas');

  await page.goto('/sell');
  await expect(page.locator('.pos, main').first()).toBeVisible();
  await expect(page.locator('.cd-btn')).toHaveCount(0);
});

test('เปิดคืนจากหน้าตั้งค่า: ใบขอราคา กลับมา', async ({ page }) => {
  await asOwner(page);
  await page.goto('/settings?tab=features');
  const box = page.getByTestId('set-features');
  await expect(box).toBeVisible();
  await expect(page.getByTestId('ft-save')).toBeDisabled();
  await page.getByTestId('ft-rfq').locator('input').check();
  await page.getByTestId('ft-save').click();
  await expect(page.getByTestId('ft-save')).toBeDisabled();
  await page.goto('/purchases');
  await expect(page.locator('.v-tabs .v-tab')).toHaveCount(3);
  await expect(page.locator('.v-tabs')).toContainText('Price requests');
});
