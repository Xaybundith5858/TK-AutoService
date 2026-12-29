// E2E นำเข้าไฟล์ supplier มีช่องรายละเอียดแยกจากชื่อ: เดาคอลัมน์ → เห็นรายละเอียดตอนตรวจ → สินค้าใหม่ได้ชื่อสั้น + รายละเอียดครบ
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
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found (backend/.env.test or E2E_PASSWORD)');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.sup = await api(request, 'POST', '/suppliers', { name: `E2E Detail Co ${stamp}`, currency: 'THB' });
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((token) => { localStorage.setItem('tk_token', token); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
  await page.goto('/purchases');
  await page.getByRole('button', { name: /New purchase order/i }).first().click();
  D.dlg = page.locator('.v-overlay--active .spo');
  await D.dlg.getByLabel(/^Supplier/).first().click();
  await page.keyboard.type(`E2E Detail Co ${stamp}`);
  await page.getByRole('option', { name: `E2E Detail Co ${stamp}` }).first().click();
  await D.dlg.getByRole('tab', { name: /file/i }).click();
});
const mapped = () => D.dlg.locator('.map-sel .v-select__selection').allInnerTexts();
const paste = async (rows) => {
  await D.dlg.getByLabel('Or paste a table copied from Excel').fill(rows.map((r) => r.join('\t')).join('\n'));
  await D.dlg.getByRole('button', { name: 'Use pasted data' }).click();
};

test('name + detail columns: detail shown while checking and saved on the new product', async ({ page, request }) => {
  const name = `E2E Switch Panel ${stamp}`;
  const detail = 'Voltage: 12V/24V DC\nPower: 720W at 12V, 1440W at 24V\nMax Current: 60A';
  await paste([['supplier_sku', 'name', 'detail', 'purchase_unit', 'qty', 'unit_price'], [`ED-${stamp}`, name, `"${detail}"`, 'ຊຸດ', '3', '80']]);
  expect(await mapped()).toEqual(['Supplier code', 'Name', 'Details', 'Purchase unit', 'Quantity', 'Unit price']);
  await D.dlg.getByRole('button', { name: 'Check matches' }).click();
  await expect(D.dlg.locator('.res-row .detail')).toContainText('Power: 720W at 12V, 1440W at 24V');
  await D.dlg.locator('.bulk').getByLabel(/^Unit/).fill('ຊຸດ');
  await D.dlg.getByRole('button', { name: 'Create all (1)' }).click();
  await D.dlg.getByRole('button', { name: 'Add to order' }).click();
  await page.locator('.v-overlay--active').last().getByRole('button', { name: /confirm|ok|yes/i }).click();
  await expect(D.dlg.locator('.line:not(.head)', { hasText: name })).toBeVisible();
  const p = (await api(request, 'GET', `/products?q=${encodeURIComponent(name)}`)).rows[0];
  expect([p.name, p.description]).toEqual([name, detail]);
  expect(D.errors).toEqual([]);
});

test('supplier files with Description: next to a name it is the detail, alone it stays the name', async () => {
  await paste([['Item No', 'Product Name', 'Description', 'Qty'], ['X1', 'Panel', '12V', '1']]);
  expect(await mapped()).toEqual(['Supplier code', 'Name', 'Details', 'Quantity']);
  await D.dlg.getByRole('button', { name: 'Back' }).last().click();
  await paste([['Item No', 'Description', 'Qty'], ['X1', 'Panel 12V', '1']]);
  expect(await mapped()).toEqual(['Supplier code', 'Name', 'Quantity']);
  expect(D.errors).toEqual([]);
});
