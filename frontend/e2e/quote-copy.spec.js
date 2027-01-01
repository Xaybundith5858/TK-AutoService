// E2E คัดลอกใบเสนอราคาเป็นใบใหม่ (ข้อสมมติ C59): ปุ่มในหน้าต่างใบเสนอราคา (ใบที่แปลงเป็นบิลแล้วก็คัดลอกได้)
// → ฟอร์มใบใหม่มีลูกค้า/รายการ/จำนวน/หมายเหตุตามใบเดิม · ราคาเป็นราคาปัจจุบัน (บอกจำนวนบรรทัดที่ราคาเปลี่ยน)
// · สินค้า/บริการปิดใช้งานไม่คัดลอกและแจ้งชื่อ · บรรทัดบริการคัดลอกด้วยราคาบริการปัจจุบัน · ผู้ไม่มีสิทธิ์ลดราคา ส่วนลดไม่ตามมา · บันทึกได้ใบใหม่เลขใหม่ ใบเดิมไม่เปลี่ยน
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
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
  D.keep = await api(request, 'POST', '/products', { name: `E2E QC Keep ${stamp}`, unit: 'ຊິ້ນ', price_retail: 120000 });
  D.gone = await api(request, 'POST', '/products', { name: `E2E QC Gone ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  D.svc = await api(request, 'POST', '/services', { name: `E2E QC Fit ${stamp}`, price: 30000 });
  D.svcGone = await api(request, 'POST', '/services', { name: `E2E QC Old Svc ${stamp}`, price: 10000 });
  D.cust = await api(request, 'POST', '/customers', { name: `E2E QC Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.src = await api(request, 'POST', '/quotations', {
    customer_id: D.cust.id, note: `E2E QC note ${stamp}`,
    items: [{ item_type: 'product', product_id: D.keep.id, qty: 3 }, { item_type: 'product', product_id: D.gone.id, qty: 1 },
      { item_type: 'service', service_id: D.svc.id, qty: 2 }, { item_type: 'service', service_id: D.svcGone.id, qty: 1 }],
  });
  await api(request, 'POST', `/quotations/${D.src.id}/convert`, {}); // ใบเดิมแปลงเป็นบิลแล้ว — ยังคัดลอกได้
  await api(request, 'PUT', `/products/${D.keep.id}`, { price_retail: 130000 }); // ราคาเปลี่ยนหลังเสนอ
  await api(request, 'PUT', `/products/${D.gone.id}`, { is_active: false }); // เลิกขาย
  await api(request, 'PUT', `/services/${D.svc.id}`, { price: 35000 }); // ค่าบริการขึ้น
  await api(request, 'PUT', `/services/${D.svcGone.id}`, { is_active: false }); // เลิกให้บริการ
  // ใบที่มีส่วนลดต่อบรรทัด + ส่วนลดท้ายบิล (owner มีสิทธิ์ลดราคา) — ไว้ทดสอบคัดลอกโดยฝ่ายขายที่ไม่มีสิทธิ์
  D.disc = await api(request, 'POST', '/quotations', {
    customer_id: D.cust.id, discount_thb: 5000, items: [{ item_type: 'service', service_id: D.svc.id, qty: 1, discount_thb: 2000 }],
  });
  D.salesToken = (await (await request.post('/api/auth/login', { data: { username: 'sales', password: PASSWORD } })).json()).token;
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('copy a converted quotation as a new one: same customer/items/qty/note, current price, inactive item skipped, saved as a new number', async ({ page, request }) => {
  await page.goto(`/quotations?open=${D.src.id}`);
  await page.getByTestId('quote-more').click();
  await page.getByTestId('copy-quote').click();
  await expect(page).toHaveURL(new RegExp(`/quotations/new\\?copy=${D.src.id}`));
  const info = page.getByTestId('copy-info');
  await expect(info).toContainText(`Copied from ${D.src.number}`);
  await expect(info).toContainText('2 line(s) priced differently');
  await expect(info).toContainText(`Not copied (inactive or not found): E2E QC Gone ${stamp}, E2E QC Old Svc ${stamp}`);

  const row = page.locator('.lines-tbl .line-row', { hasText: D.keep.name });
  await expect(row).toBeVisible();
  await expect(page.locator('.lines-tbl .line-row', { hasText: D.gone.name })).toHaveCount(0);
  await expect(page.locator('.lines-tbl .line-row', { hasText: D.svc.name })).toBeVisible();
  await expect(page.locator('.lines-tbl .line-row', { hasText: D.svcGone.name })).toHaveCount(0);
  await expect(page.locator('.step-nav')).toContainText('2 items · ฿4,600.00'); // 3 × 1,300 + 2 × 350 (ราคาปัจจุบัน)

  await page.locator('.step-nav').getByRole('button', { name: 'Next' }).click();
  await expect(page.locator('.layout')).toContainText(D.cust.name);
  await expect(page.locator('.layout')).toContainText(`E2E QC note ${stamp}`);
  await page.getByRole('button', { name: 'Save quotation' }).click();
  await page.waitForURL(/\/quotations(\?|$)/);

  const list = await api(request, 'GET', '/quotations?limit=50');
  const fresh = list.rows.find((q) => q.id > D.disc.id && q.customer?.id === D.cust.id && q.total_thb === 460000);
  expect(fresh).toBeTruthy();
  expect(fresh.number).not.toBe(D.src.number);
  expect(fresh.status).toBe('open');
  const full = await api(request, 'GET', `/quotations/${fresh.id}`);
  expect(full.items.map((i) => [i.item_type, i.product_id || i.service_id, Number(i.qty), i.unit_price_thb])).toEqual([['product', D.keep.id, 3, 130000], ['service', D.svc.id, 2, 35000]]);
  expect(full.total_thb).toBe(460000);
  expect(full.note).toBe(`E2E QC note ${stamp}`);
  const orig = await api(request, 'GET', `/quotations/${D.src.id}`);
  expect(orig.status).toBe('converted');
  expect(orig.items).toHaveLength(4);
});

test('sales staff without price-override: copied lines and bill come without the old discounts', async ({ page, request }) => {
  await page.addInitScript((tk) => localStorage.setItem('tk_token', tk), D.salesToken);
  await page.goto(`/quotations/new?copy=${D.disc.id}`);
  await expect(page.getByTestId('copy-info')).toContainText(`Copied from ${D.disc.number}`);
  await expect(page.locator('.lines-tbl .line-row', { hasText: D.svc.name })).toBeVisible();
  await expect(page.locator('.step-nav')).toContainText('1 items · ฿350.00'); // ไม่มีส่วนลดบรรทัด 20 ฿
  await page.locator('.step-nav').getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Save quotation' }).click(); // server ไม่ปฏิเสธ (ไม่มีส่วนลดที่ต้องมีสิทธิ์)
  await page.waitForURL(/\/quotations(\?|$)/);
  const list = await api(request, 'GET', '/quotations?limit=50');
  const fresh = list.rows.find((q) => q.id > D.disc.id && q.customer?.id === D.cust.id && q.total_thb === 35000);
  expect(fresh).toBeTruthy();
  const full = await api(request, 'GET', `/quotations/${fresh.id}`);
  expect(full.discount_thb).toBe(0);
  expect(full.items[0].discount_thb).toBe(0);
});
