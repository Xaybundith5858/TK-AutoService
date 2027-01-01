// E2E เพิ่มลูกค้า: เบอร์ลาว (กฎ C65) +856 หน้าช่อง พิมพ์ 20/30 · สั้นไป = บันทึกไม่ได้ · บันทึกแล้วถามเพิ่มรถ (C67)
// ยี่ห้อ/รุ่นพิมพ์เล็กแล้วเก็บตัวใหญ่ (C66) · สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const digits = String(Date.now()).slice(-8);
const D = {};

async function api(request, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, params: method === 'GET' ? body : undefined, headers: { Authorization: `Bearer ${D.token}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript((tk) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', 'en'); }, D.token);
  D.errors = []; page.on('pageerror', (e) => D.errors.push(e.message));
});

test('add customer: +856 phone, short number blocked; then "add a vehicle?" → full vehicle window, make/model/VIN saved in capitals', async ({ page, request }) => {
  const name = `E2E Phone ${stamp}`;
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Add customer' }).click();
  const dlg = page.locator('.v-overlay--active .v-card').last();
  await dlg.getByLabel('Name *').fill(name);
  const phone = dlg.getByTestId('phone-input').locator('input');
  await expect(dlg.getByTestId('phone-input')).toContainText('+856');
  await phone.fill('2055');
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dlg).toContainText('Invalid phone: 20 + 8 digits or 30 + 7 digits');
  await expect(dlg).toBeVisible(); // บันทึกไม่ได้

  await phone.fill(`020${digits}`); // วางแบบมี 0 นำหน้า → ตัด 0 ให้ จัดกลุ่ม 20 xxxx xxxx
  await expect(phone).toHaveValue(`20 ${digits.slice(0, 4)} ${digits.slice(4)}`);
  await phone.pressSequentially('99'); // เกินความยาว → ไม่รับ
  await expect(phone).toHaveValue(`20 ${digits.slice(0, 4)} ${digits.slice(4)}`);
  await expect(dlg).not.toContainText('Invalid phone');

  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  // ถามเพิ่มรถ → เพิ่มรถ = หน้าต่างเพิ่มรถเต็ม (ไม่ต้องเลือกลูกค้า)
  await expect(page.getByText('Add the vehicle now?')).toBeVisible();
  await page.getByTestId('confirm-yes').click();
  const car = page.locator('.v-overlay--active .v-card').last();
  await expect(car).toContainText('Add vehicle');
  await expect(car.getByLabel('Customer *')).toHaveCount(0);
  await car.getByLabel('Plate *').fill(`ດຈ${digits.slice(-4)}`); // พิมพ์ติดกัน → ດຈ 0425 (C68)
  await car.getByLabel('Plate *').blur();
  await expect(car.getByLabel('Plate *')).toHaveValue(`ດຈ ${digits.slice(-4)}`);
  await car.getByRole('combobox', { name: 'Make' }).fill('toyota');
  await car.getByRole('combobox', { name: 'Model' }).fill('hilux revo');
  await car.getByLabel('VIN').fill('mr0e2e123');
  await car.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(car).toBeHidden();

  const c = (await api(request, 'GET', '/customers', { q: name })).rows.find((x) => x.name === name);
  expect(c.phone).toBe(`020${digits}`);
  const cars = (await api(request, 'GET', '/vehicles', { customer_id: c.id })).rows;
  expect(cars.map((v) => [v.plate, v.brand, v.model, v.vin])).toEqual([[`ດຈ ${digits.slice(-4)}`, 'TOYOTA', 'HILUX REVO', 'MR0E2E123']]);
  await expect(page.locator('tr', { hasText: name })).toContainText(`+856 020 ${digits.slice(0, 4)} ${digits.slice(4)}`);

  // ค้นด้วยตัวพิมพ์เล็กในแท็บรถ → เจอ
  await page.goto('/customers?tab=vehicles');
  await page.getByPlaceholder(/Search/).first().fill('hilux revo');
  await expect(page.locator('tr', { hasText: name })).toBeVisible();
  expect(D.errors).toEqual([]);
});

test('add customer, Cancel on the vehicle question: customer only; 030 + 7 digits accepted', async ({ page, request }) => {
  const name = `E2E NoCar ${stamp}`;
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Add customer' }).click();
  const dlg = page.locator('.v-overlay--active .v-card').last();
  await dlg.getByLabel('Name *').fill(name);
  await dlg.getByTestId('phone-input').locator('input').fill(`30${digits.slice(1)}`);
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByTestId('confirm-no').click();
  await expect(page.locator('.v-overlay--active')).toHaveCount(0);
  const c = (await api(request, 'GET', '/customers', { q: name })).rows.find((x) => x.name === name);
  expect(c.phone).toBe(`030${digits.slice(1)}`);
  expect((await api(request, 'GET', '/vehicles', { customer_id: c.id })).rows).toEqual([]);
});
