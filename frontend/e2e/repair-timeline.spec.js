// E2E ขั้นตอนงานซ่อมแบบ timeline (เจ้าของเลือกแบบ B 2026-12-08) ในหน้างานซ่อม
// วงกลม 6 ขั้น · ปัจจุบัน = cur · ผ่านแล้ว = done (✓, เส้นเขียว) · เวลาใต้ขั้นที่ระบบเก็บไว้ (รับรถ, เริ่มซ่อม) · เวลานัดใต้ขั้นรอรับ
// กดขั้นถัดไปแล้วย้ายได้เหมือนเดิม · มือถือ 3×2 · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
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
  const cust = await api(request, 'POST', '/customers', { name: `E2E TL Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  const veh = await api(request, 'POST', '/vehicles', { customer_id: cust.id, plate: `TL${stamp}`.slice(0, 12), brand: 'Honda' });
  // นัดรับ 25/12/2026 09:00 เวลาลาว (+07:00)
  D.job = await api(request, 'POST', '/repairs', { customer_id: cust.id, vehicle_id: veh.id, odometer_in: 1000, symptom: `E2E TL ${stamp}`, system_ids: [], promised_at: '2026-12-25T09:00:00+07:00' });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
});
const steps = (page) => page.getByTestId('repair-timeline').locator('.tl-step');

test('desktop: 6 stages in one row, current ring, received time, promised time; clicking the next stage moves the job and marks earlier stages done', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/repairs/${D.job.id}`);
  const s = steps(page);
  await expect(s).toHaveCount(6);
  await expect(s.nth(0)).toHaveClass(/cur/);
  await expect(s.nth(0)).toHaveAttribute('aria-current', 'step');
  await expect(s.nth(0).locator('.tl-tm')).toHaveText(/^\d{2}\/\d{2} \d{2}:\d{2}$/); // เวลารับรถ
  await expect(s.nth(4).locator('.tl-tm')).toHaveText('Due 25/12 09:00'); // นัดรับ
  await expect(s.nth(1).locator('.tl-tm')).toHaveText('');
  const ys = await s.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(ys).size).toBe(1); // แถวเดียว

  // C79: ยังไม่มีรายการประเมิน → ขั้น "รอ…" กดไม่ได้
  await expect(s.nth(1)).toBeDisabled(); await expect(s.nth(2)).toBeDisabled();
  await api(request, 'POST', `/jobs/${D.job.id}/estimate-lines`, { line_type: 'labor', description: 'E2E TL', qty: 1, unit_price_thb: 10000 });
  await page.reload();
  await s.nth(1).click(); // ไปขั้นรอลูกค้าอนุมัติ (ไปข้างหน้า ไม่ถามยืนยัน)
  await expect(s.nth(1)).toHaveClass(/cur/);
  await expect(s.nth(0)).toHaveClass(/done/);
  await expect(s.nth(0).locator('.tl-dot .mdi-check')).toHaveCount(1);
  const line = await s.nth(0).evaluate((el) => getComputedStyle(el, '::after').backgroundColor);
  const success = await page.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--c-success)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  expect(line).toBe(success); // เส้นของขั้นที่ผ่านแล้วเป็นสีเขียว
  expect((await api(request, 'GET', `/jobs/${D.job.id}`)).repair_status).toBe('awaiting_approval');
});

test('phone: 3 stages per row (2 rows), no line running across rows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/repairs/${D.job.id}`);
  const s = steps(page);
  await expect(s).toHaveCount(6);
  const ys = await s.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(ys).size).toBe(2);
  expect(await s.nth(2).evaluate((el) => getComputedStyle(el, '::after').display)).toBe('none');
  const w = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(w).toBe(true); // ไม่ล้นจอ
});

test('handed over (last stage): all 6 stages show ✓ done, none left as the current red ring', async ({ page }) => {
  // จำลองสถานะส่งรถแล้วจากคำตอบ GET งาน (หน้าจอเท่านั้น — ขั้นส่งรถจริงตรวจใน repair-workflows)
  await page.route(new RegExp(`/api/jobs/${D.job.id}$`), async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch(); const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, repair_status: 'delivered', delivered_at: new Date().toISOString() } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/repairs/${D.job.id}`);
  const s = steps(page);
  await expect(s).toHaveCount(6);
  for (let i = 0; i < 6; i++) await expect(s.nth(i)).toHaveClass(/done/);
  await expect(s.nth(5).locator('.tl-dot .mdi-check')).toHaveCount(1);
  await expect(page.getByTestId('repair-timeline').locator('.tl-step.cur')).toHaveCount(0);
  await expect(s.nth(5)).toHaveAttribute('aria-current', 'step');
});
