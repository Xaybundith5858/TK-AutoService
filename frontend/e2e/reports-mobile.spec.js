// E2E หน้ารายงานบนมือถือ 375px: ไม่ล้นข้าง, บรรทัดรองของการ์ด KPI (เงินสด · ธนาคาร) เห็นยอดครบ, ชื่อในกราฟแท่งไม่ตัด …,
// ตารางปิดยอดประจำวันแถวไม่สูงผิดปกติ (เดิมช่องรายละเอียดแคบ 103px → แถวสูง 411px) · อ่านอย่างเดียว ไม่สร้างข้อมูล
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

const clipped = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40));

for (const tab of ['dailyClose', 'stock', 'top', 'payables']) {
  test(`mobile report ${tab}: no sideways scroll, KPI sub lines and bar labels whole`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
    await page.goto(`/reports?tab=${tab}&from=2026-01-01&to=2026-12-31`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('main .v-skeleton-loader')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(await page.evaluate(clipped, '.kpi-sub2')).toEqual([]);
    expect(await page.evaluate(clipped, '.hb-label')).toEqual([]);
    if (tab === 'dailyClose') {
      const tall = await page.evaluate(() => [...document.querySelectorAll('main table tbody tr')].map((r) => r.getBoundingClientRect().height).filter((h) => h > 200).length);
      expect(tall).toBe(0);
    }
  });
}
