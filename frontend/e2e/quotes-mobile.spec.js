// E2E ใบเสนอราคาบนมือถือ 375px: บัตรรายการที่ป้าย "แปลงเป็นบิลแล้ว" กว้าง — วันที่ไม่ถูกตัด และเลขเอกสารไม่ขาดกลาง,
// ขั้นตรวจของฟอร์ม รายการ 2 บรรทัดไม่ถูกตัด, ปุ่มปฏิทินในช่องวันที่ ≥40px · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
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
  const prod = await api(request, 'POST', '/products', { name: `E2E QM Part ${stamp}`, unit: 'ຊິ້ນ', price_retail: 120000 });
  const cust = await api(request, 'POST', '/customers', { name: `E2E QM Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.q = await api(request, 'POST', '/quotations', { customer_id: cust.id, items: [{ item_type: 'product', product_id: prod.id, qty: 2 }] });
  await api(request, 'POST', `/quotations/${D.q.id}/convert`, {});
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(([t]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', 'en'); }, [D.token]);
});

test('mobile quotations list: converted card keeps the whole date and number', async ({ page }) => {
  await page.goto('/quotations');
  const card = page.locator('main .m-card, main [class*="m-row"]').filter({ hasText: D.q.number }).first();
  await expect(card).toBeVisible();
  const m = await card.evaluate((el) => {
    const t = el.querySelector('.m-subtxt');
    return { clipped: t.scrollWidth > t.clientWidth + 1, broken: [...t.querySelectorAll('.m-subv')].map((v) => v.getClientRects().length), sw: document.documentElement.scrollWidth };
  });
  expect(m.clipped).toBe(false);
  expect(m.broken.every((n) => n === 1)).toBe(true); // แต่ละค่าอยู่บรรทัดเดียว ไม่ขาดกลาง
  expect(m.sw).toBeLessThanOrEqual(375);
});

test('mobile quotation form: calendar button 40px, review rows show both lines', async ({ page }) => {
  await page.goto(`/quotations/new?copy=${D.q.id}`);
  await expect(page.getByTestId('copy-info')).toBeVisible();
  await page.locator('.steps .step').first().click();
  const cal = page.getByRole('button', { name: /Pick date/ }).first();
  const bb = await cal.boundingBox();
  expect(bb.width).toBeGreaterThanOrEqual(40);
  expect(bb.height).toBeGreaterThanOrEqual(40);
  await page.locator('.steps .step').last().click();
  const td = page.locator('.rv-items td').first();
  await expect(td).toContainText('2 ×');
  expect(await td.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
