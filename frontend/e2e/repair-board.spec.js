// E2E กระดานงานซ่อม (เจ้าของเลือกแบบ A 2026-12-07): แต่ละคอลัมน์เลื่อนในตัวเอง กระดานสูงพอดีจอ หัวคอลัมน์อยู่กับที่
// + โหลดงานที่เปิดอยู่ครบทุกหน้า (เดิม limit 200 เกินแล้วการ์ดหายเงียบ) — ทดสอบโดยบังคับ limit เล็กผ่าน route
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ: งานซ่อม 14 งานในขั้น "รับรถ / ตรวจ"
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { plates: [] };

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
  const cust = await api(request, 'POST', '/customers', { name: `E2E RB Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  for (let i = 0; i < 14; i += 1) {
    const plate = `RB${stamp}${i}`.slice(-12);
    const veh = await api(request, 'POST', '/vehicles', { customer_id: cust.id, plate, brand: 'Toyota' });
    await api(request, 'POST', '/repairs', { customer_id: cust.id, vehicle_id: veh.id, odometer_in: 1000 + i, symptom: `E2E RB ${stamp} ${i}`, system_ids: [] });
    D.plates.push(plate);
  }
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('desktop: each lane scrolls by itself, board fits the screen, lane header stays visible', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto('/repairs');
  const board = page.getByTestId('repair-board');
  const lane = board.locator('.lane').first();
  await expect(lane.locator('.job', { hasText: D.plates[0] })).toBeVisible();
  const box = await board.boundingBox();
  const laneBox = await lane.boundingBox();
  expect(laneBox.y + laneBox.height).toBeLessThanOrEqual(800); // คอลัมน์จบในจอ
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  const body = lane.locator('.lane-body');
  const m = await body.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight, ov: getComputedStyle(el).overflowY }));
  expect(m.ov).toBe('auto');
  expect(m.sh).toBeGreaterThan(m.ch); // มีการ์ดเกินจอ → เลื่อนในคอลัมน์
  // เลื่อนในคอลัมน์ไปการ์ดล่างสุด: หัวคอลัมน์ยังเห็น หน้าไม่เลื่อน
  await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(lane.locator('.lane-h')).toBeInViewport();
  expect(await page.evaluate(() => document.scrollingElement.scrollTop)).toBe(0);
  await expect(lane.locator('.job').last()).toBeInViewport();
});

test('all open jobs are loaded even when there are more than one page', async ({ page }) => {
  // หน้าละ ~1/3 ของงานเปิดทั้งหมด → ต้องโหลด 3–4 หน้า (ฐานทดสอบมีงานสะสมเพิ่มทุกรอบ ห้ามใช้ขนาดคงที่ เพราะโค้ดหยุดที่ 20 หน้า)
  const total = (await api(page.request, 'GET', '/jobs?job_type=repair&open=1&limit=1')).count;
  const size = String(Math.max(2, Math.ceil(total / 3)));
  let calls = 0;
  await page.route(/\/api\/jobs\?/, (route) => {
    const u = new URL(route.request().url());
    if (u.searchParams.get('open') !== '1') return route.continue();
    calls += 1;
    u.searchParams.set('limit', size); // บังคับหน้าเล็ก — จำลองงานเปิดเกินหนึ่งหน้า
    return route.continue({ url: u.toString() });
  });
  await page.goto('/repairs');
  const board = page.getByTestId('repair-board');
  for (const p of D.plates) await expect(board.locator('.job .plate').getByText(p, { exact: true })).toHaveCount(1);
  const real = (await api(page.request, 'GET', '/jobs?job_type=repair&open=1&limit=1')).count;
  expect(calls).toBeGreaterThanOrEqual(3);
  await expect(page.locator('.kpi').first()).toContainText(String(real)); // "รถในร้าน" นับครบ
  expect(await board.locator('.job').count()).toBe(real);
});

test('phone: one lane at a time, page scrolls normally (no inner scroll box)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/repairs');
  const lane = page.getByTestId('repair-board').locator('.lane.sel');
  await expect(lane.locator('.job', { hasText: D.plates[0] })).toBeVisible();
  expect(await lane.locator('.lane-body').evaluate((el) => getComputedStyle(el).overflowY)).toBe('visible');
});
