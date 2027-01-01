// E2E จอลูกค้า (/customer-display) คู่กับหน้าขาย (/sell) ในเบราว์เซอร์เดียวกัน (BroadcastChannel)
// ว่าง/1 รายการ/หลายรายการ/ยอดใหญ่ · เงินสดรับมา+เงินทอน · โอน: บัญชี+รูป QR ที่อัปโหลดไว้ · รอ/ตรวจ/สำเร็จ · ยกเลิก · สลับเงินสด↔โอน
// · บิลใหม่ไม่มีข้อมูลคนก่อน · หน้าขายปิด/เปิดใหม่ + จอ reload · 1280×800 / 1366×768 / 1920×1080 ทั้ง 2 ธีม · axe 0
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ: บัญชีธนาคาร E2E (ไม่ใช่บัญชีหลัก) — จบแล้วลบรูป QR และปิดบัญชี
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = {};
// รูป PNG 1×1 จริง (ผ่านการตรวจ magic bytes) แทนรูป QR ของธนาคารในฐานทดสอบ
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d3a0b70000000049454e44ae426082', 'hex');

async function call(request, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.token}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
async function stocked(request, name, qty, price) {
  const p = await call(request, 'POST', '/products', { name: `E2E ${name} ${stamp}`, unit: 'ຊິ້ນ', price_retail: price });
  const po = await call(request, 'POST', '/purchase-orders', { supplier_id: D.sup.id, items: [{ product_id: p.id, qty, unit_price: '100' }] });
  await call(request, 'POST', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty }] });
  return p;
}

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error('E2E runs only on the test DB');
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  D.token = (await (await request.post('/api/auth/login', { data: { username: 'owner', password: PASSWORD } })).json()).token;
  D.sup = await call(request, 'POST', '/suppliers', { name: `E2E CD Supplier ${stamp}`, currency: 'THB' });
  D.a = await stocked(request, 'CD Lamp', 20, 65000);
  D.b = await stocked(request, 'CD Mirror', 20, 120000);
  D.c = await stocked(request, 'CD Hook', 20, 30000);
  D.big = await stocked(request, 'CD Winch Pro', 5, 999999900); // ฿9,999,999.00 ต่อชิ้น
  const code = `E2EQR${stamp}`.slice(0, 20);
  const acc = await call(request, 'POST', '/finance/accounts', { code, name: `E2E BCEL ${stamp}`, type: 'bank', currency: 'THB', bank_name: 'BCEL', account_no: '010-12-00-99887766' });
  D.acc = { id: acc.id, name: `E2E BCEL ${stamp}` };
  const up = await request.post(`/api/finance/accounts/${acc.id}/qr`, { headers: { Authorization: `Bearer ${D.token}` }, multipart: { file: { name: 'qr.png', mimeType: 'image/png', buffer: PNG } } });
  expect(up.ok()).toBe(true);
  D.qrUrl = (await up.json()).qr_image;
  D.meta = await call(request, 'GET', '/meta');
});
test.afterAll(async ({ request }) => {
  if (!D.acc) return;
  await call(request, 'DELETE', `/finance/accounts/${D.acc.id}/qr`).catch(() => {});
  await call(request, 'PUT', `/finance/accounts/${D.acc.id}`, { is_active: false }).catch(() => {});
});

const init = (ctx, theme = 'dark', locale = 'en') => ctx.addInitScript(([tk, th, lc]) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', lc); localStorage.setItem('tk_theme', th); }, [D.token, theme, locale]);
async function open(browser, { theme = 'dark', size = { width: 1366, height: 768 }, locale = 'en' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await init(ctx, theme, locale);
  const pos = await ctx.newPage();
  await pos.goto('/sell');
  await expect(pos.locator('.pay-btn')).toBeVisible();
  const cd = await ctx.newPage();
  await cd.setViewportSize(size);
  await cd.goto('/customer-display');
  return { ctx, pos, cd };
}
const add = async (pos, p) => {
  await pos.locator('.search input').first().fill(p.name);
  await pos.locator('.grid .tile', { hasText: p.name }).click();
  await expect(pos.locator('.cart .line', { hasText: p.name })).toBeVisible();
};
const status = (cd) => cd.getByTestId('cd-status');
const noOverflow = async (cd) => cd.evaluate(() => [...document.querySelectorAll('.cd-sum, .cd-list, .cd-done, .cd')].every((el) => el.scrollWidth <= el.clientWidth + 1));
const axe = async (cd) => (await new AxeBuilder({ page: cd }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.length}`);
async function useE2eAccount(pos) {
  await pos.locator('.cart .v-select').click();
  await pos.getByRole('option', { name: new RegExp(D.acc.name) }).click();
}

test('display alone: welcome screen, not connected, no customer data', async ({ browser }) => {
  const ctx = await browser.newContext();
  await init(ctx);
  const cd = await ctx.newPage();
  await cd.goto('/customer-display');
  await expect(cd.getByTestId('cd-idle')).toBeVisible();
  await expect(cd.getByTestId('cd-offline')).toBeVisible();
  await expect(cd.getByTestId('cd-list')).toHaveCount(0);
  expect(await axe(cd)).toEqual([]);
  await ctx.close();
});

test('cash: empty → 1 item → many items (last one highlighted) → received ฿5,000 with change → success → new sale clears everything', async ({ browser }) => {
  const { ctx, pos, cd } = await open(browser);
  await expect(cd.getByTestId('cd-idle')).toBeVisible();
  await expect(cd.getByTestId('cd-offline')).toHaveCount(0); // หน้าขายเปิดอยู่
  await add(pos, D.a);
  await expect(status(cd)).toHaveText('Waiting for payment');
  await expect(cd.getByTestId('cd-count')).toHaveText('1 items');
  await expect(cd.getByTestId('cd-total')).toHaveText('฿650.00');
  await expect(cd.getByTestId('cd-method')).toHaveText('Cash');
  await expect(cd.getByTestId('cd-transfer')).toHaveCount(0);
  if (D.meta.rates?.LAK) await expect(cd.getByTestId('cd-fx')).toContainText('LAK');
  await add(pos, D.b);
  await add(pos, D.c);
  await expect(cd.getByTestId('cd-count')).toHaveText('3 items');
  await expect(cd.locator('.cd-line.last')).toContainText(D.c.name);
  await expect(cd.getByTestId('cd-total')).toHaveText('฿2,150.00');
  expect(await axe(cd)).toEqual([]);

  await pos.getByLabel('Received').fill('5000');
  await expect(cd.getByTestId('cd-received')).toContainText('5,000.00');
  await expect(cd.getByTestId('cd-change')).toContainText('2,850');
  const saved = pos.waitForResponse((r) => r.url().endsWith('/api/sales-orders') && r.request().method() === 'POST');
  await pos.locator('.pay-btn').click();
  const o = await (await saved).json();
  await expect(cd.getByTestId('cd-success')).toBeVisible();
  await expect(status(cd)).toHaveText('Payment complete');
  await expect(cd.getByTestId('cd-success')).toContainText('฿2,150.00');
  await expect(cd.getByTestId('cd-done-change')).toContainText('2,850');
  await expect(cd.getByTestId('cd-success')).toContainText(o.number);
  expect(await axe(cd)).toEqual([]);

  await pos.keyboard.press('F9'); // บิลใหม่
  await expect(cd.getByTestId('cd-idle')).toBeVisible();
  await expect(cd.locator('body')).not.toContainText(o.number);
  await expect(cd.locator('body')).not.toContainText(D.a.name);
  await ctx.close();
});

test('transfer: account + uploaded QR + amount to type; switch cash ↔ transfer; "Money received" → verifying (QR hidden) → success; never success before the server saves', async ({ browser, request }) => {
  const { ctx, pos, cd } = await open(browser);
  await add(pos, D.b);
  await pos.getByRole('radio', { name: 'Transfer / QR' }).click();
  await useE2eAccount(pos);
  await expect(cd.getByTestId('cd-method')).toHaveText('Bank transfer');
  const qr = cd.getByTestId('cd-qr');
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute('src', D.qrUrl);
  expect(await qr.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true); // รูปที่อัปโหลดจริง โหลดได้
  await expect(cd.getByTestId('cd-transfer')).toContainText('BCEL');
  await expect(cd.getByTestId('cd-transfer')).toContainText('010-12-00-99887766');
  await expect(cd.getByTestId('cd-transfer')).toContainText(D.acc.name);
  await expect(cd.getByTestId('cd-transfer')).toContainText('฿1,200.00');
  await expect(cd.getByTestId('cd-transfer')).toContainText('does not contain the amount');
  await expect(cd.getByTestId('cd-state')).toHaveText('Waiting for the cashier to verify the transfer');
  await expect(cd.getByTestId('cd-change')).toHaveCount(0);
  expect(await axe(cd)).toEqual([]);

  // สลับไปเงินสดแล้วกลับ: ไม่มี QR ตอนเงินสด
  await pos.getByRole('radio', { name: 'Cash' }).click();
  await expect(cd.getByTestId('cd-method')).toHaveText('Cash');
  await expect(cd.getByTestId('cd-qr')).toHaveCount(0);
  await pos.getByRole('radio', { name: 'Transfer / QR' }).click();
  await useE2eAccount(pos);
  await expect(cd.getByTestId('cd-qr')).toBeVisible();

  // พนักงานกด "เงินเข้าแล้ว" → กำลังตรวจสอบ (ยังไม่สำเร็จ ยังไม่ส่งบิล)
  await pos.locator('.pay-btn').click();
  await expect(status(cd)).toHaveText('Verifying payment');
  await expect(cd.getByTestId('cd-qr')).toHaveCount(0);
  await expect(cd.getByTestId('cd-success')).toHaveCount(0);
  expect(await axe(cd)).toEqual([]);
  const saved = pos.waitForResponse((r) => r.url().endsWith('/api/sales-orders') && r.request().method() === 'POST');
  await pos.locator('.pay-btn').click();
  const o = await (await saved).json();
  expect(o.payments.at(-1).lines.map((l) => l.method)).toEqual(['transfer']);
  // เงินเข้าบัญชีเดียวกับที่จอแสดง QR: ยอดเข้าในรายการเดินบัญชี E2E = 1,200.00
  const st = await call(request, 'GET', `/finance/accounts/${D.acc.id}/statement`);
  expect(st.in_amount).toBe('1200.00');
  await expect(cd.getByTestId('cd-success')).toContainText('Bank transfer');
  await expect(cd.getByTestId('cd-success')).toContainText('฿1,200.00');
  await ctx.close();
});

test('cancel: clearing the cart returns the display to welcome with nothing left over', async ({ browser }) => {
  const { ctx, pos, cd } = await open(browser);
  await add(pos, D.a);
  await expect(status(cd)).toHaveText('Waiting for payment');
  await pos.locator('.cart').getByRole('button', { name: 'Clear', exact: true }).first().click();
  await pos.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(cd.getByTestId('cd-idle')).toBeVisible();
  await expect(cd.locator('body')).not.toContainText(D.a.name);
  await ctx.close();
});

test('reconnect: POS closed → welcome at once; POS reopened → cart back; display reload asks for the current state', async ({ browser }) => {
  const { ctx, pos, cd } = await open(browser);
  await add(pos, D.c);
  await expect(cd.getByTestId('cd-count')).toHaveText('1 items');
  await pos.close(); // pagehide → bye
  await expect(cd.getByTestId('cd-idle')).toBeVisible();
  await expect(cd.getByTestId('cd-offline')).toBeVisible();
  await expect(cd.locator('body')).not.toContainText(D.c.name);
  const pos2 = await ctx.newPage();
  await pos2.goto('/sell');
  await add(pos2, D.a); // หน้าขายคืนร่างตะกร้าเดิม (D.c) + D.a
  await expect(cd.getByTestId('cd-count')).toHaveText('2 items');
  await expect(cd.getByTestId('cd-offline')).toHaveCount(0);
  await cd.reload();
  await expect(cd.getByTestId('cd-count')).toHaveText('2 items'); // hello → หน้าขายส่งสถานะล่าสุด
  await expect(cd.locator('.cd-line.last')).toContainText(D.a.name);
  await ctx.close();
});

for (const theme of ['dark', 'light']) {
  for (const size of [{ width: 1280, height: 800 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    test(`layout ${size.width}×${size.height} ${theme}: large amount + transfer QR fit, no horizontal overflow, axe 0`, async ({ browser }) => {
      const { ctx, pos, cd } = await open(browser, { theme, size });
      await add(pos, D.big);
      await pos.locator('.cart .line', { hasText: D.big.name }).getByRole('button', { name: 'Increase', exact: true }).click();
      await expect(cd.getByTestId('cd-total')).toHaveText('฿19,999,998.00');
      expect(await noOverflow(cd)).toBe(true);
      await pos.getByRole('radio', { name: 'Transfer / QR' }).click();
      await useE2eAccount(pos);
      const qr = cd.getByTestId('cd-qr');
      await expect(qr).toBeVisible();
      const box = await qr.boundingBox();
      expect(box.y + box.height).toBeLessThanOrEqual(size.height); // QR อยู่ในจอทั้งรูป ไม่ต้องเลื่อน
      expect(box.width).toBeGreaterThanOrEqual(150);
      expect(await noOverflow(cd)).toBe(true);
      expect(await axe(cd)).toEqual([]);
      await cd.screenshot({ path: `../.playwright-mcp/cd-${theme}-${size.width}x${size.height}.png` });
      await ctx.close();
    });
  }
}

test('Lao (main language): status, method and transfer steps in Lao; success screen in Lao', async ({ browser }) => {
  const { ctx, pos, cd } = await open(browser, { locale: 'lo' });
  await add(pos, D.a);
  await expect(status(cd)).toHaveText('ລໍຖ້າຊຳລະເງິນ');
  await expect(cd.getByTestId('cd-method')).toHaveText('ເງິນສົດ');
  await pos.locator('.seg-btn').nth(1).click(); // ໂອນ
  await pos.locator('.cart .v-select').click();
  await pos.getByRole('option', { name: new RegExp(D.acc.name) }).click();
  await expect(cd.getByTestId('cd-transfer')).toContainText('ສະແກນ QR ດ້ວຍແອັບທະນາຄານ');
  await cd.screenshot({ path: '../.playwright-mcp/cd-lo-transfer.png' });
  await pos.locator('.pay-btn').click();
  await expect(status(cd)).toHaveText('ກຳລັງກວດສອບການຊຳລະ');
  await pos.locator('.pay-btn').click();
  await expect(status(cd)).toHaveText('ຊຳລະເງິນສຳເລັດ');
  await expect(cd.getByTestId('cd-success')).toContainText('ຂອບໃຈ');
  expect(await axe(cd)).toEqual([]);
  await cd.screenshot({ path: '../.playwright-mcp/cd-lo-success.png' });
  await ctx.close();
});

test('finance › accounts: bank row has a QR button; dialog shows the uploaded image, upload/replace accepts a file; cash rows have no QR button', async ({ browser }) => {
  const ctx = await browser.newContext();
  await init(ctx);
  const page = await ctx.newPage();
  await page.goto('/finance?tab=accounts');
  const row = page.locator('.acc-table tr', { hasText: D.acc.name });
  await expect(row).toContainText('QR');
  await row.getByRole('button', { name: 'Transfer QR image' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.locator('img.qr-img')).toHaveAttribute('src', D.qrUrl);
  const chooser = page.waitForEvent('filechooser');
  await dlg.getByRole('button', { name: 'Replace image' }).click();
  await (await chooser).setFiles({ name: 'qr2.png', mimeType: 'image/png', buffer: PNG });
  await expect(dlg.locator('img.qr-img')).not.toHaveAttribute('src', D.qrUrl);
  D.qrUrl = await dlg.locator('img.qr-img').getAttribute('src');
  expect((await new AxeBuilder({ page }).include('.v-overlay--active:has(img.qr-img)').analyze()).violations.map((v) => `${v.id} ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`)).toEqual([]);
  await page.keyboard.press('Escape');
  const cashRow = page.locator('.acc-table tbody tr').filter({ has: page.locator('.mdi-cash') }).first();
  await expect(cashRow.getByRole('button', { name: 'Transfer QR image' })).toHaveCount(0);
  await ctx.close();
});

test('settings › shop: every shop-device setting shows "confirmed by the owner" (D48–D53), no pending left', async ({ browser }) => {
  const ctx = await browser.newContext();
  await init(ctx);
  const page = await ctx.newPage();
  await page.goto('/settings?tab=shop');
  for (const d of ['D48', 'D49', 'D51', 'D52', 'D53']) await expect(page.getByText(`Confirmed by the owner (${d}) — can be changed any time`).first()).toBeVisible();
  await expect(page.getByText(/Awaiting owner decision/)).toHaveCount(0);
  // ลิงก์ไปตั้งรูป QR อยู่ใต้ค่าตั้ง "บัญชีและ QR บนจอลูกค้า" → เปิดแท็บบัญชีเงิน
  await page.getByTestId('qr-link').click();
  await expect(page).toHaveURL(/\/finance\?tab=accounts/);
  await expect(page.getByRole('button', { name: 'Transfer QR image' }).first()).toBeVisible();
  await ctx.close();
});

test('D51/D53: A4 receipt mode — POS "Print receipt" opens the A4 receipt in Lao; switching the document language to English/Thai; no 80mm button', async ({ browser, request }) => {
  const before = await call(request, 'GET', '/settings');
  await call(request, 'PUT', '/settings', { receipt_paper_mm: 'a4', receipt_language: 'lo' });
  try {
    const { ctx, pos } = await open(browser);
    await add(pos, D.c);
    await pos.locator('.pay-btn').click();
    const saved = pos.waitForResponse((r) => r.url().endsWith('/api/sales-orders') && r.request().method() === 'POST');
    await pos.locator('.pay-btn').click();
    const o = await (await saved).json();
    const popup = pos.waitForEvent('popup');
    await pos.getByRole('button', { name: 'Print receipt' }).click();
    const doc = await popup;
    const errors = []; doc.on('pageerror', (e) => errors.push(e.message));
    await expect(doc).toHaveURL(new RegExp(`/orders/${o.id}`));
    const dlg = doc.locator('.v-dialog .print-area, .v-dialog').filter({ hasText: o.payments.at(-1).number }).first();
    await expect(dlg).toContainText('ໃບຮັບເງິນ'); // ภาษาลาวตามค่าตั้ง (หน้าจอเป็นอังกฤษ)
    await expect(dlg).toContainText('ຍອດລວມທັງໝົດ');
    await doc.getByRole('button', { name: 'English', exact: true }).click();
    await expect(dlg).toContainText('Receipt');
    await expect(dlg).toContainText('Grand total');
    await doc.getByRole('button', { name: 'Thai', exact: true }).click();
    await expect(dlg).toContainText('ใบเสร็จรับเงิน');
    expect(errors).toEqual([]);
    // หน้าต่างนี้เปิดมาเพื่อพิมพ์: กดปิดแล้วหน้าต่างปิดเอง (เดิมค้างเป็นหน้าบิลเต็ม)
    const closed = doc.waitForEvent('close');
    await doc.locator('.v-overlay--active .v-card').last().getByRole('button', { name: 'Close', exact: true }).click();
    await closed;
    // พิมพ์เสร็จ (afterprint) แล้วปิดเองเหมือนกัน · หน้า POS ยังอยู่พร้อมขายต่อ
    const popup2 = pos.waitForEvent('popup');
    await pos.getByRole('button', { name: 'Print receipt' }).click();
    const doc2 = await popup2;
    await expect(doc2.locator('.v-dialog .print-area')).toContainText('ໃບຮັບເງິນ');
    const closed2 = doc2.waitForEvent('close');
    await doc2.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await closed2;
    await expect(pos.getByRole('button', { name: 'Print receipt' })).toBeVisible();
    // หน้าบิลที่เปิดเองตามปกติ: ไม่มีปุ่มใบเสร็จ 80mm ในโหมด A4 และปิดหน้าต่างพิมพ์แล้วหน้าบิลยังอยู่
    await pos.goto(`/orders/${o.id}`);
    await pos.getByRole('button', { name: 'More', exact: true }).click();
    await expect(pos.getByText(/Print 80mm receipt|Print 58mm receipt/)).toHaveCount(0);
    await ctx.close();
  } finally {
    await call(request, 'PUT', '/settings', { receipt_paper_mm: before.receipt_paper_mm, receipt_language: before.receipt_language });
  }
});

test('success screen goes back to welcome after the configured seconds (default 20)', async ({ browser }) => {
  test.slow();
  const { ctx, pos, cd } = await open(browser);
  await add(pos, D.c);
  await pos.locator('.pay-btn').click();
  await pos.locator('.pay-btn').click();
  await expect(cd.getByTestId('cd-success')).toBeVisible();
  await cd.waitForTimeout(15_000);
  await expect(cd.getByTestId('cd-success')).toBeVisible(); // ยังไม่ถึงเวลา
  await expect(cd.getByTestId('cd-idle')).toBeVisible({ timeout: 10_000 });
  await ctx.close();
});

test('print windows close themselves: 80mm receipt after printing, barcode labels after printing', async ({ browser, request }) => {
  const before = await call(request, 'GET', '/settings');
  await call(request, 'PUT', '/settings', { receipt_paper_mm: '80' });
  try {
    const { ctx, pos } = await open(browser);
    await add(pos, D.c);
    await pos.locator('.pay-btn').click();
    const saved = pos.waitForResponse((r) => r.url().endsWith('/api/sales-orders') && r.request().method() === 'POST');
    await pos.locator('.pay-btn').click();
    await saved;
    const popup = pos.waitForEvent('popup');
    await pos.getByRole('button', { name: 'Print receipt' }).click();
    const rc = await popup;
    await expect(rc).toHaveURL(/\/receipt\//);
    await expect(rc.locator('.rc')).toBeVisible();
    const closed = rc.waitForEvent('close');
    await rc.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await closed;
    // ฉลากบาร์โค้ด: หน้าต่างพิมพ์ไม่มี <script> ในตัว (CSP) และปิดเองหลังพิมพ์
    const lp = pos.waitForEvent('popup');
    await pos.evaluate(async () => { const m = await import('/src/utils/barcode.js'); m.printLabels([{ name: 'E2E label', sku: 'TK-X', price: '1 ฿', code: '8850000000001', copies: 1 }]); });
    const lw = await lp;
    await expect(lw.locator('.lb')).toHaveCount(1);
    expect(await lw.locator('script').count()).toBe(0);
    const lclosed = lw.waitForEvent('close');
    await lw.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await lclosed;
    await ctx.close();
  } finally {
    await call(request, 'PUT', '/settings', { receipt_paper_mm: before.receipt_paper_mm });
  }
});
