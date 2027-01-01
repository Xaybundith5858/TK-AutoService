// E2E การ์ด "มัดจำบิลสั่งจอง" บน Dashboard: ตัวเลข = มัดจำที่รับไว้จริง · ข้อความนับบิลสั่งจองที่ยังไม่ส่งทั้งหมด รวมบิลที่ยังไม่มีมัดจำ (D55)
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบเท่านั้น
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
  if (!health.test) throw new Error('E2E runs only on the test DB');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.credit = (await api(request, 'GET', '/settings')).credit_enabled;
  await api(request, 'PUT', '/settings', { credit_enabled: false });
  const prod = await api(request, 'POST', '/products', { name: `E2E Dash Pre ${stamp}`, unit: 'ຊິ້ນ', price_retail: 200000 });
  const cust = await api(request, 'POST', '/customers', { name: `E2E Dash Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.order = await api(request, 'POST', '/sales-orders', { customer_id: cust.id, deliver_now: false, items: [{ item_type: 'product', product_id: prod.id, qty: 1, unit_price: '2000' }], payments: [] });
});
test.afterAll(async ({ request }) => {
  if (D.token && D.credit !== undefined) await api(request, 'PUT', '/settings', { credit_enabled: D.credit }).catch(() => {});
});

test('pre-order with no deposit is counted on the card (was "No open pre-orders")', async ({ page, request }) => {
  const open = (await api(request, 'GET', '/sales-orders?kind=preorder&status=open&limit=500')).rows;
  expect(open.some((r) => r.id === D.order.id)).toBe(true);
  const noDep = open.filter((r) => !r.paid_thb).length;
  const held = (await api(request, 'GET', '/finance/deposits')).total_thb;
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  await page.goto('/?view=overview');
  const card = page.getByTestId('kpi-preorder');
  await expect(card).toContainText(`${open.length} bills`);
  await expect(card).toContainText(`${noDep} without deposit`);
  await expect(card).not.toContainText('No open pre-orders');
  await expect(card).toContainText((held / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }));
  if (!held) { await card.click(); await expect(page).toHaveURL(/\/orders\?.*kind=preorder/); }
});

test('mobile 375px: KPI titles and sub lines wrap, nothing cut off with …', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  await page.goto('/?view=overview');
  await expect(page.getByTestId('kpi-preorder')).toContainText('without deposit');
  const cut = await page.evaluate(() => [...document.querySelectorAll('.kpi-name, .kpi-sub .clamp1')]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent.trim()));
  expect(cut).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
