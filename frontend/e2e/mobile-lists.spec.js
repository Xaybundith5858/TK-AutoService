// E2E มือถือ 375px: รายชื่อลูกค้า เบอร์โทรเห็นเต็ม (เดิมอยู่บรรทัดรองต่อรหัส ถูกตัดเป็น "+856 020 4492 …") · ไม่ล้นข้าง
// สร้างลูกค้า "E2E …" บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.name = `E2E ML Cust ${stamp}`;
  const res = await request.post('/api/customers', { data: { name: D.name, phone: '020' + String(Date.now()).slice(-8) }, headers: { Authorization: `Bearer ${D.token}` } });
  expect(res.ok()).toBe(true);
});

test('mobile customer list: phone number shown whole on its own row', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  await page.goto(`/customers?q=${encodeURIComponent(D.name)}`);
  await page.waitForLoadState('networkidle');
  const card = page.locator('.m-card').filter({ hasText: D.name }).first();
  await expect(card).toBeVisible();
  const phone = card.locator('.m-meta dd').filter({ hasText: /\+856/ }).first();
  await expect(phone).toBeVisible();
  expect(await phone.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
