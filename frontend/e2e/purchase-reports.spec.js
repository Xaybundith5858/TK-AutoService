// E2E ภาพรวมจัดซื้อ + รายงาน (P5): PO เลยกำหนด → การ์ด "เลยกำหนดรับ" → รายงาน PO ค้างรับ เห็นแถว · Excel ดาวน์โหลดได้
// สร้างข้อมูลของตัวเองผ่าน API (ชื่อมีเวลาต่อท้าย) · ไม่รันถ้า backend ไม่ใช่ฐานทดสอบ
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
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  // การ์ด "PO เกินกำหนด" แสดง 8 ใบเก่าสุด — ยกเลิก PO เกินกำหนดที่รอบก่อนของเทสต์นี้ทิ้งไว้ (เดิมสะสมจนใบของรอบนี้ไม่ติด 8 ใบ)
  await cancelLeftovers(request);
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Late Sup ${stamp}`, currency: 'THB' });
  D.prod = await api(request, 'POST', '/products', { name: `E2E Late Part ${stamp}`, unit: 'ຊິ້ນ', price_retail: 10000 });
  D.po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, expected_date: '2026-01-05', items: [{ product_id: D.prod.id, qty: 3, unit_price: 250 }] });
});

// ยกเลิก PO ของเทสต์นี้ที่ยังเปิดอยู่ (ซัพพลายเออร์ "E2E Late Sup …", ยังไม่รับ/ไม่จ่าย) — ฐานทดสอบเท่านั้น
async function cancelLeftovers(request) {
  const { rows } = await api(request, 'GET', '/purchase-orders?status=ordered&limit=500');
  for (const po of rows.filter((r) => (r.supplier?.name || '').startsWith('E2E Late Sup '))) {
    await api(request, 'POST', `/purchase-orders/${po.id}/cancel`, {});
  }
}
test.afterAll(async ({ request }) => { if (D.token) await cancelLeftovers(request); });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('overview: overdue PO shows on the card and list → outstanding report has the line with value → Excel', async ({ page }) => {
  await page.goto('/purchases?tab=overview');
  await expect(page.locator('.kpi', { hasText: 'Open purchase orders' })).toBeVisible();
  await expect(page.locator('.li', { hasText: D.po.number })).toContainText('days late');
  await page.locator('a.kpi', { hasText: 'Overdue' }).click();
  await expect(page).toHaveURL(/tab=poOutstanding/);
  await page.getByRole('textbox', { name: 'Search product or supplier' }).fill(stamp);
  const row = page.locator('tbody tr', { hasText: D.po.number });
  await expect(row).toContainText(`E2E Late Part ${stamp}`);
  await expect(row).toContainText('750.00');
  await expect(row).toContainText('days late');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel' }).click();
  expect((await dl).suggestedFilename()).toMatch(/^poOutstanding-.*\.xlsx$/);
});
