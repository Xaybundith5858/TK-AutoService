// E2E ใบขอราคา (P2, กฎ D47): บันทึกใบเสนอราคาผ่านหน้าจอ → เทียบราคา (ไม่เลือกให้) → เลือกต่อรายการ → PO ละ supplier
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
  D.supA = await api(request, 'POST', '/suppliers', { name: `E2E RFQ A ${stamp}`, currency: 'THB' });
  D.supB = await api(request, 'POST', '/suppliers', { name: `E2E RFQ B ${stamp}`, currency: 'THB' });
  D.p1 = await api(request, 'POST', '/products', { name: `E2E Lamp ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  D.p2 = await api(request, 'POST', '/products', { name: `E2E Winch ${stamp}`, unit: 'ຊິ້ນ', price_retail: 90000 });
  D.rfq = await api(request, 'POST', '/rfqs', { supplier_ids: [D.supA.id, D.supB.id], items: [{ product_id: D.p1.id, qty: 4 }, { product_id: D.p2.id, qty: 1 }] });
  const [i1, i2] = D.rfq.items;
  // supplier B: lamp 950, winch 3000 (ผ่าน API)
  await api(request, 'POST', `/rfqs/${D.rfq.id}/quotes`, { supplier_id: D.supB.id, currency: 'THB', items: [{ rfq_item_id: i1.id, qty: 4, unit_price: '950' }, { rfq_item_id: i2.id, qty: 1, unit_price: '3000' }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('record a quote on screen, lowest is marked but nothing is picked, pick per item → one PO per supplier', async ({ page, request }) => {
  await page.goto(`/rfqs/${D.rfq.id}`);
  const cardA = page.locator('.sup', { hasText: `E2E RFQ A ${stamp}` });
  await expect(cardA).toContainText('No quote yet');
  await cardA.getByRole('button', { name: 'Record quote' }).click();

  // supplier A: lamp 4×1000 − 100 + VAT 7% = 4173 → 1043.25 ต่อชิ้น (แพงกว่า B) · winch เว้นว่าง = ไม่เสนอ
  const dlg = page.locator('.v-overlay--active .v-card');
  await dlg.getByLabel('Supplier quote no.').fill('A-77');
  const lamp = dlg.locator('.q-row', { hasText: `E2E Lamp ${stamp}` });
  await lamp.getByLabel('Purchase price').fill('1000');
  await lamp.getByLabel('Discount').fill('100');
  await lamp.getByLabel('VAT %').fill('7');
  await expect(dlg.locator('.q-sum')).toContainText('4,173.00'); // (4×1000 − 100 ส่วนลดทั้งบรรทัด) × 1.07
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/rfqs/${D.rfq.id}/quotes`) && r.request().method() === 'POST');
  await dlg.getByRole('button', { name: 'Save' }).click();
  expect((await saved).ok()).toBe(true);
  await expect(cardA).toContainText('Quoted');
  await expect(cardA).toContainText('4,173.00');

  // เทียบ: lamp B ถูกสุด · winch มีผู้เสนอรายเดียว = ไม่มีป้ายถูกสุด · ยังไม่มีอะไรถูกเลือก
  const table = page.locator('table.cmp');
  const rowLamp = table.locator('tbody tr', { hasText: `E2E Lamp ${stamp}` });
  const rowWinch = table.locator('tbody tr', { hasText: `E2E Winch ${stamp}` });
  await expect(rowLamp).toContainText('1,043.25');
  await expect(rowLamp).toContainText('950.00');
  await expect(rowLamp.locator('.tag', { hasText: 'Lowest' })).toHaveCount(1);
  await expect(rowLamp.locator('td.cell').nth(1).locator('.tag', { hasText: 'Lowest' })).toHaveCount(1);
  await expect(rowWinch.locator('.tag', { hasText: 'Lowest' })).toHaveCount(0);
  await expect(rowWinch.locator('td.cell').first()).toContainText('Not offered');
  await expect(page.getByRole('button', { name: /Create purchase orders/ })).toHaveCount(0);

  // เลือกแพงกว่า (A) ให้ lamp — ระบบต้องยอม · winch จาก B
  await rowLamp.locator('td.cell').first().getByRole('button', { name: 'Select' }).click();
  await expect(rowLamp.locator('td.cell').first().getByRole('button', { name: 'Selected' })).toBeVisible();
  await rowWinch.locator('td.cell').nth(1).getByRole('button', { name: 'Select' }).click();
  await expect(rowWinch.locator('td.cell').nth(1).getByRole('button', { name: 'Selected' })).toBeVisible();

  await page.getByRole('button', { name: 'Create purchase orders (2)' }).click();
  const created = page.waitForResponse((r) => r.url().endsWith(`/api/rfqs/${D.rfq.id}/create-po`));
  await page.getByRole('button', { name: /^(OK|Confirm|Yes)/ }).last().click();
  const body = await (await created).json();
  expect(body.purchase_order_ids).toHaveLength(2);
  expect(body.rfq.status).toBe('closed');

  const pos = await Promise.all(body.purchase_order_ids.map((id) => api(request, 'GET', `/purchase-orders/${id}`)));
  const bySup = Object.fromEntries(pos.map((p) => [p.supplier_id, p]));
  expect(bySup[D.supA.id].total_amount).toBe('4173.00');
  expect(bySup[D.supA.id].items.map((i) => [i.product_id, i.qty, i.unit_price])).toEqual([[D.p1.id, 4, '1000.00']]);
  expect(bySup[D.supB.id].total_amount).toBe('3000.00');
  expect(bySup[D.supB.id].rfq?.id).toBe(D.rfq.id);

  // หน้าเดิมแสดงรายการ PO ที่สร้าง และปุ่มเลือก/บันทึกหายเพราะปิดแล้ว
  await expect(page.locator('.po-row')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Record quote' })).toHaveCount(0);
});
