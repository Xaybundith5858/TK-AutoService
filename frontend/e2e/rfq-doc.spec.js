// E2E ใบขอราคาที่ส่งให้ผู้ขาย (RfqDoc): หัวร้าน + ที่ติดต่อผู้ขาย, ช่องราคาว่างให้ผู้ขายกรอก, ไม่มีต้นทุน, สลับภาษา, ซ่อนเงื่อนไข, บันทึก PDF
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
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Doc Supplier ${stamp}`, currency: 'THB', contact_name: `Khun Doc ${stamp}`, phone: '+66 2 000 0000', email: 'sales@example.com' });
  D.prod = await api(request, 'POST', '/products', { name: `E2E Doc Shock ${stamp}`, unit: 'ຊິ້ນ', price_retail: 90000, mpn: `MPN-${stamp}` });
  D.rfq = await api(request, 'POST', '/rfqs', { supplier_ids: [D.sup.id], items: [{ product_id: D.prod.id, qty: 4 }], note: `Deliver to shop ${stamp}` });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); localStorage.removeItem('tk_rfq_doc_lang'); localStorage.removeItem('tk_rfq_doc_terms'); }, D.token);
});

test('RFQ document is addressed to the supplier, leaves prices blank, switches language, hides terms, saves PDF', async ({ page }) => {
  await page.goto(`/rfqs/${D.rfq.id}`);
  await page.locator('button').filter({ has: page.locator('.mdi-printer-outline') }).first().click();
  const dlg = page.locator('.v-overlay--active');
  const doc = dlg.locator('.rfq-doc');
  await expect(doc).toContainText('REQUEST FOR QUOTATION');
  await expect(doc).toContainText(D.rfq.number);
  await expect(doc).toContainText(`E2E Doc Supplier ${stamp}`);
  await expect(doc).toContainText(`Khun Doc ${stamp}`);
  await expect(doc).toContainText(`MPN-${stamp}`);
  await expect(doc).toContainText(`Deliver to shop ${stamp}`);
  await expect(doc).toContainText('not a purchase order');
  await expect(doc).not.toContainText('90,000'); // ราคาขาย/ต้นทุนของร้านไม่ขึ้นในเอกสาร
  const row = doc.locator('tbody tr', { hasText: `E2E Doc Shock ${stamp}` });
  await expect(row.locator('td.fill')).toHaveCount(3);
  for (const td of await row.locator('td.fill').all()) await expect(td).toHaveText('');

  await dlg.getByRole('button', { name: 'ไทย' }).click();
  await expect(doc).toContainText('ใบขอราคา');
  await expect(doc).toContainText('ถึง (ผู้ขาย)');

  await dlg.getByRole('button', { name: /Terms to ask for/ }).click();
  await page.getByRole('option', { name: 'Payment terms' }).click();
  await page.keyboard.press('Escape');
  await expect(doc).not.toContainText('เงื่อนไขการชำระเงิน');
  await expect(doc).toContainText('ราคานี้ใช้ได้ถึง');

  await dlg.getByTestId('doc-share').click(); // PDF อยู่ในเมนู ສົ່ງ / ບັນທຶກ
  await expect(page.getByTestId('doc-share-wa')).toContainText(`open the chat with E2E Doc Supplier ${stamp}`); // แชทผู้ขาย ไม่ใช่ลูกค้า
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('doc-share-pdf').click()]);
  expect(dl.suggestedFilename()).toMatch(new RegExp(`^${D.rfq.number}-.*\\.pdf$`));
});
