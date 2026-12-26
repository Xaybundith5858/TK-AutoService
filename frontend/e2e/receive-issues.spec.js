// E2E ของเสีย/ขาดตอนรับ (P4, กฎ D46/C55): รับ ดี 6 เสีย 2 ปฏิเสธ 1 → สต็อกเข้า 6 ยังค้าง 4 → ปิดส่วนที่ค้าง → จ่ายได้เท่าที่รับ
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
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Issue Sup ${stamp}`, currency: 'THB' });
  D.prod = await api(request, 'POST', '/products', { name: `E2E Lamp ${stamp}`, unit: 'ຊິ້ນ', price_retail: 50000 });
  D.po = await api(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: D.prod.id, qty: 10, unit_price: 100 }] });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
});

test('receive with damaged + rejected → stock only the good ones, rest stays outstanding → close outstanding → payable = received', async ({ page, request }) => {
  await page.goto(`/purchases/${D.po.id}`);
  await page.getByRole('button', { name: 'Receive goods' }).click();
  const dlg = page.locator('.v-overlay--active .v-card');
  await dlg.getByLabel('Good, to stock').fill('6');
  await dlg.getByRole('button', { name: 'Damaged / rejected' }).click();
  await dlg.getByLabel('Damaged', { exact: true }).fill('2');
  await dlg.getByLabel('Rejected', { exact: true }).fill('1');
  // ต้องบอกเหตุผล · รวมเกินค้างรับไม่ได้
  await expect(dlg.getByRole('button', { name: 'Receive goods' })).toBeDisabled();
  await expect(dlg).toContainText('Say what was wrong');
  await dlg.getByLabel('What was wrong (required)').fill('2 boxes crushed, 1 wrong model');
  await dlg.getByLabel('Good, to stock').fill('8');
  await expect(dlg).toContainText('More than the outstanding quantity');
  await expect(dlg.getByRole('button', { name: 'Receive goods' })).toBeDisabled();
  await dlg.getByLabel('Good, to stock').fill('6');
  await dlg.getByRole('button', { name: 'Receive goods' }).click();
  await expect(page.locator('.v-overlay--active .v-card')).toHaveCount(0);

  // ใบรับแสดงของมีปัญหา · ยังค้าง 4 · มูลค่าที่รับ 600
  await expect(page.getByText('Problem goods (not stocked)')).toBeVisible();
  await expect(page.locator('.issues')).toContainText('2 damaged · 1 rejected');
  await expect(page.locator('.issues')).toContainText('2 boxes crushed, 1 wrong model');
  let po = await api(request, 'GET', `/purchase-orders/${D.po.id}`);
  expect([po.status, po.items[0].received_qty, po.received_amount]).toEqual(['partial', 6, '600.00']);
  const prod = await api(request, 'GET', `/products/${D.prod.id}`);
  expect(Number(prod.stock_qty)).toBe(6);

  // ปิดส่วนที่ค้าง: ต้องใส่เหตุผล
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Close outstanding' }).click();
  const cdlg = page.locator('.v-overlay--active .v-card', { hasText: 'Stop waiting' });
  await expect(cdlg).toContainText('1 item(s) (4 units)');
  await expect(cdlg.getByRole('button', { name: 'Close outstanding' })).toBeDisabled();
  await cdlg.getByLabel('Reason').fill('Supplier has no replacement');
  await cdlg.getByRole('button', { name: 'Close outstanding' }).click();
  await expect(page.getByText('Outstanding quantity closed')).toBeVisible();
  await expect(page.locator('tbody tr', { hasText: `E2E Lamp ${stamp}` }).first()).toContainText('4 closed');
  po = await api(request, 'GET', `/purchase-orders/${D.po.id}`);
  expect([po.status, po.items[0].closed_qty, po.close_note]).toEqual(['received', 4, 'Supplier has no replacement']);
  await expect(page.getByRole('button', { name: 'Receive goods' })).toHaveCount(0);
});

// แนบไฟล์ใบรับผ่านปุ่มจริง → หน้าต่างเลือกไฟล์ของเบราว์เซอร์ (filechooser) — ใกล้ที่สุดกับการกดเลือกไฟล์จริง
test('attach delivery note through the file chooser: PDF → link, replace with image, fake file refused', async ({ page, request }) => {
  await page.goto(`/purchases/${D.po.id}`);
  const pick = async (name) => {
    await page.getByTestId('gr-more').first().click(); // แนบไฟล์อยู่ในเมนู ⋮ ของใบรับ
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.v-overlay--active .v-list-item').filter({ hasText: name }).first().click()]);
    return chooser;
  };
  // 1) PDF (ชื่อลาว) → ลิงก์ชื่อไฟล์ขึ้น
  let ch = await pick('Attach delivery note');
  expect(ch.isMultiple()).toBe(false);
  await ch.setFiles({ name: 'ໃບສົ່ງຂອງ-001.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') });
  const link = page.locator('a.attach').first();
  await expect(link).toHaveText(/ໃບສົ່ງຂອງ-001\.pdf/);
  let po = await api(request, 'GET', `/purchase-orders/${D.po.id}`);
  const url1 = po.receipts[0].attachment_url;
  expect(url1).toMatch(/\.pdf$/);
  const f1 = await request.get(url1);
  expect([f1.status(), f1.headers()['content-type']]).toEqual([200, 'application/pdf']);

  // 2) เปลี่ยนเป็นรูป PNG → ชื่อใหม่ ไฟล์เก่าถูกลบ
  ch = await pick('Replace attachment');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a1c2b5f20000000049454e44ae426082', 'hex');
  await ch.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await expect(link).toHaveText(/photo\.png/);
  po = await api(request, 'GET', `/purchase-orders/${D.po.id}`);
  expect(po.receipts[0].attachment_url).toMatch(/\.png$/);
  expect((await request.get(url1)).status()).toBe(404);

  // 3) ไฟล์ปลอม (ข้อความตั้งชื่อ .pdf) → ข้อความผิดพลาดบอกชนิดที่รับได้ ไฟล์เดิมยังอยู่
  ch = await pick('Replace attachment');
  await ch.setFiles({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
  await expect(page.getByText('Only PDF or JPG, PNG, WEBP images up to 10MB')).toBeVisible();
  await expect(link).toHaveText(/photo\.png/);
});
