// E2E หน้าตั้งค่าบนมือถือ 375px: ทุกแท็บไม่ล้นข้าง (เดิมบันทึกการใช้งานดันหน้ากว้าง 470px),
// ช่องปัดยอดในตารางสกุลเงินกว้างพอเห็นตัวเลข (เดิม ~55px เห็นแค่ "THB") · อ่านอย่างเดียว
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

test('mobile settings: every tab fits 375px, currency step boxes wide enough', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  for (const tab of ['rates', 'shop', 'repair', 'features', 'users', 'audit']) {
    await page.goto(`/settings?tab=${tab}`);
    await page.waitForLoadState('networkidle');
    if (tab === 'audit') await expect(page.locator('main .m-card, main tbody tr').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(375);
    if (tab === 'rates') {
      await expect(page.locator('td.cur-in').first()).toBeVisible();
      const widths = await page.locator('td.cur-in').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      expect(widths.length).toBeGreaterThan(0);
      for (const w of widths) expect(w).toBeGreaterThanOrEqual(120);
    }
  }
});
