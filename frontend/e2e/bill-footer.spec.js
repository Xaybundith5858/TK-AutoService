// E2E ข้อความท้ายบิลขาย (ข้อสมมติ C61): ตั้งที่ ตั้งค่า › ร้าน (ลาวหลัก ไทย/อังกฤษไม่บังคับ ว่าง = ใช้ลาว)
// พิมพ์บนบิลขาย/ใบเสร็จ A4 และใบเสร็จ 80mm ตามภาษาเอกสาร · ไม่พิมพ์บนใบส่งของ · ลาวว่าง = ไม่พิมพ์
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ · คืนค่าตั้งเดิมหลังจบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};
const KEYS = ['receipt_footer', 'receipt_footer_th', 'receipt_footer_en', 'receipt_language'];
const LO = `ຂອບໃຈທີ່ໃຊ້ບໍລິການ ${stamp}`;
const LO2 = `ຮັບປະກັນ 7 ວັນ ${stamp}`;
const EN = `Thanks for shopping ${stamp}`;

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
  const s = await api(request, 'GET', '/settings');
  D.before = Object.fromEntries(KEYS.map((k) => [k, s[k]]));
  await api(request, 'PUT', '/settings', { receipt_language: 'lo', receipt_footer_th: '', receipt_footer_en: '' });
  const sup = await api(request, 'POST', '/suppliers', { name: `E2E BF Supplier ${stamp}`, currency: 'THB' });
  const p = await api(request, 'POST', '/products', { name: `E2E BF Lamp ${stamp}`, unit: 'ຊິ້ນ', price_retail: 100000 });
  const po = await api(request, 'POST', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: p.id, qty: 2, unit_price: '100' }] });
  await api(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 2 }] });
  D.sale = await api(request, 'POST', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: [{ method: 'cash', currency: 'THB', amount: '1000.00' }], deliver_now: true });
});
test.afterAll(async ({ request }) => {
  if (D.token && D.before) await api(request, 'PUT', '/settings', D.before).catch(() => {});
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});
const dlg = (page) => page.locator('.v-overlay--active .v-card').last();

test('owner sets a 2-line footer in Settings › Shop; it prints on the A4 sales bill and receipt (Lao, English falls back to Lao), not on the delivery note', async ({ page, request }) => {
  await page.goto('/settings?tab=shop');
  const lo = page.getByTestId('footer-lo').getByRole('textbox', { name: 'Message (Lao)' });
  await lo.fill(`${LO}\n${LO2}`);
  await page.getByRole('button', { name: 'Add Thai / English (optional)' }).click();
  await expect(page.getByTestId('footer-en')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await api(request, 'GET', '/settings')).receipt_footer).toBe(`${LO}\n${LO2}`);

  await page.goto(`/orders/${D.sale.id}`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Receipt with items' }).first().click();
  const foot = dlg(page).getByTestId('doc-footer');
  await expect(foot).toHaveText(`${LO}\n${LO2}`, { useInnerText: true }); // 2 บรรทัด
  // บรรทัดสุดท้ายของเอกสาร: ใต้ลายเซ็น (เจ้าของเลือก 2026-12-08)
  const [signs, f] = await Promise.all([dlg(page).locator('.print-area .signs').boundingBox(), foot.boundingBox()]);
  expect(f.y).toBeGreaterThan(signs.y + signs.height);
  expect(await foot.evaluate((el) => el.nextElementSibling)).toBeNull();
  await dlg(page).getByRole('button', { name: 'English', exact: true }).click();
  await expect(foot).toContainText(LO); // อังกฤษว่าง = ใช้ข้อความลาว
  await dlg(page).getByRole('button', { name: 'Close', exact: true }).click();

  await page.locator('.v-btn[aria-label="Print"]').last().click(); // ปุ่มพิมพ์ใบส่งของ (ส่วนสุดท้าย)
  await expect(dlg(page).locator('.print-area')).toContainText(/ໃບສົ່ງສິນຄ້າ|Delivery note/); // ภาษาที่เลือกในหน้าต่างก่อนยังคงอยู่
  await expect(dlg(page).getByTestId('doc-footer')).toHaveCount(0);
  expect(D.errors).toEqual([]);
});

test('English text is used when set; 80mm receipt prints the footer; empty Lao text = no footer line', async ({ page, request }) => {
  await api(request, 'PUT', '/settings', { receipt_footer: LO, receipt_footer_en: EN });
  await page.goto(`/orders/${D.sale.id}`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Sales order' }).first().click();
  const foot = dlg(page).getByTestId('doc-footer');
  await expect(foot).toHaveText(LO);
  await dlg(page).getByRole('button', { name: 'English', exact: true }).click();
  await expect(foot).toHaveText(EN);

  await page.goto(`/receipt/${D.sale.id}`);
  await expect(page.getByTestId('rc-footer')).toHaveText(LO);
  await api(request, 'PUT', '/settings', { receipt_footer: '' });
  await page.reload();
  await expect(page.locator('.rc')).toContainText(D.sale.number);
  await expect(page.getByTestId('rc-footer')).toHaveCount(0);
  expect(D.errors).toEqual([]);
});
