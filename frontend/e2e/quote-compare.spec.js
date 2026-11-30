// E2E C57: PO จากใบขอราคาผูกบิลสั่งจองให้เอง (หน้า PO เห็นเลขบิล) · รายงานเทียบราคาผู้ขายแสดงใบเสนอที่ยังไม่ซื้อ (แถวแยก ไม่ได้ป้ายถูกสุด)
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
  const supA = await api(request, 'POST', '/suppliers', { name: `E2E Buy Co ${stamp}`, currency: 'THB' });
  D.supB = await api(request, 'POST', '/suppliers', { name: `E2E Quote Co ${stamp}`, currency: 'THB' });
  D.prod = await api(request, 'POST', '/products', { name: `E2E Snorkel ${stamp}`, unit: 'ຊິ້ນ', price_retail: 90000 });
  const cust = await api(request, 'POST', '/customers', { name: `E2E Cust ${stamp}`, phone: `020${String(Date.now()).slice(-7)}` });
  D.order = await api(request, 'POST', '/sales-orders', { customer_id: cust.id, items: [{ item_type: 'product', product_id: D.prod.id, qty: 2 }] });
  // ใบขอราคา → ใบเสนอ A 100 → เลือก → PO (ผูกบิลให้เอง) → รับของ
  const rfq = await api(request, 'POST', '/rfqs', { supplier_ids: [supA.id], items: [{ product_id: D.prod.id, qty: 3 }] });
  const r = await api(request, 'POST', `/rfqs/${rfq.id}/quotes`, { supplier_id: supA.id, items: [{ rfq_item_id: rfq.items[0].id, unit_price: 100 }] });
  await api(request, 'PUT', `/rfqs/${rfq.id}/selection`, { items: [{ rfq_item_id: rfq.items[0].id, quote_item_id: r.items[0].offers[0].quote_item_id }] });
  D.poId = (await api(request, 'POST', `/rfqs/${rfq.id}/create-po`, {})).purchase_order_ids[0];
  const po = await api(request, 'GET', `/purchase-orders/${D.poId}`);
  await api(request, 'POST', `/purchase-orders/${D.poId}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  // ใบขอราคาใหม่: ผู้ขาย B เสนอ 90 ยังไม่ซื้อ
  D.rfq2 = await api(request, 'POST', '/rfqs', { supplier_ids: [D.supB.id], items: [{ product_id: D.prod.id, qty: 5 }] });
  await api(request, 'POST', `/rfqs/${D.rfq2.id}/quotes`, { supplier_id: D.supB.id, items: [{ rfq_item_id: D.rfq2.items[0].id, unit_price: 90 }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('PO made from an RFQ shows the pre-order it buys for', async ({ page }) => {
  await page.goto(`/purchases/${D.poId}`);
  await expect(page.locator('tbody tr', { hasText: `E2E Snorkel ${stamp}` }).first()).toContainText(D.order.number);
});

test('supplier compare lists the unbought quote as its own row, cheaper %, not marked lowest; switch hides it', async ({ page }) => {
  await page.goto(`/reports?tab=supplierCompare&from=2025-12-01`);
  await page.getByRole('textbox', { name: 'Search product or supplier' }).fill(`Snorkel ${stamp}`);
  const quoteRow = page.locator('tr.quote-row', { hasText: `E2E Quote Co ${stamp}` });
  await expect(quoteRow).toContainText('Quote');
  await expect(quoteRow).toContainText('90.00');
  await expect(quoteRow).toContainText('-10.0%');
  await expect(quoteRow).not.toContainText('Lowest');
  await expect(page.locator('tr', { hasText: `E2E Buy Co ${stamp}` })).toContainText('100.00'); // ซื้อจริงรายเดียว → ไม่มีป้ายถูกสุด (ป้ายต้องมีที่ซื้อจริง ≥ 2 ราย)
  await quoteRow.getByRole('link', { name: 'Quote' }).click();
  await expect(page).toHaveURL(new RegExp(`/rfqs/${D.rfq2.id}$`));
  await page.goBack();
  await page.getByLabel('Include quotes not bought yet').uncheck();
  await expect(page.locator('tr.quote-row')).toHaveCount(0);
});
