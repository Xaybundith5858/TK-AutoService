// E2E ใบงานติดตั้งแบบใหม่ (กฎ C98–C107): จองอะไหล่ → ช่างเริ่ม/พัก/ทำต่อ/ติดตั้งเสร็จ → QC โดยช่างคนอื่น → ฝ่ายขายรับเงิน+ส่งมอบ → ประกัน
// ค้างจ่ายต้องผู้จัดการอนุญาต · รอของเริ่มไม่ได้ · ยกเลิกหลังใช้ของ = เลือกคืน/ตัดเสีย · มือถือ/แท็บเล็ตไม่ล้นจอ
// สร้างข้อมูลเอง (ชื่อ "E2E …") บนฐานทดสอบ
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const envTest = (() => { try { return readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { return ''; } })();
const PASSWORD = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
const stamp = Date.now().toString(36).toUpperCase();
const D = { tk: {}, ids: {} };

async function api(request, role, method, url, body) {
  const res = await request.fetch(`/api${url}`, { method, data: body, headers: { Authorization: `Bearer ${D.tk[role]}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok()) throw new Error(`${role} ${method} ${url} → ${res.status()} ${JSON.stringify(json)}`);
  return json;
}
const as = (page, role, locale) => page.addInitScript(([tk, lc]) => { localStorage.setItem('tk_token', tk); localStorage.setItem('tk_locale', lc); }, [D.tk[role], locale]);
const jobOf = (request, id) => api(request, 'owner', 'GET', `/jobs/${id}`);
async function newJob(request, items) {
  return api(request, 'sales', 'POST', '/jobs', {
    scheduled_at: new Date().toISOString(), technician_ids: [D.ids.technician],
    order: { customer_id: D.cust.id, vehicle_id: D.veh.id, items },
  });
}
async function receive(request, product, qty) {
  const po = await api(request, 'owner', 'POST', '/purchase-orders', { supplier_id: D.sup.id, currency: 'THB', items: [{ product_id: product.id, qty, unit_price: 300 }] });
  await api(request, 'owner', 'POST', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
}

test.beforeAll(async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  if (!health.test) throw new Error(`E2E runs only on the test DB — backend is using ${health.db}`);
  if (!PASSWORD) throw new Error('TEST_PASSWORD not found');
  const login = async (username) => {
    const b = await (await request.post('/api/auth/login', { data: { username, password: PASSWORD } })).json();
    if (!b?.user) throw new Error(`login ${username}: ${JSON.stringify(b)}`);
    return b;
  };
  const o = await login('owner');
  D.tk.owner = o.token; D.ids.owner = o.user.id;
  // บัญชี E2E ของสเปกนี้เอง (ไม่แตะรหัสบัญชีทดสอบที่เจ้าของใช้อยู่) · ผู้อนุญาต = owner (jobs.approve เหมือนผู้จัดการ)
  const ul = await api(request, 'owner', 'GET', '/users?limit=500');
  const users = Array.isArray(ul) ? ul : (ul.rows || []);
  for (const [key, username, role] of [['sales', 'e2e_sales', 'sales'], ['technician', 'e2e_tech', 'technician'], ['technician2', 'e2e_tech2', 'technician']]) {
    const u = users.find((x) => x.username === username);
    if (u) await api(request, 'owner', 'PUT', `/users/${u.id}`, { password: PASSWORD, role, is_active: true });
    else await api(request, 'owner', 'POST', '/users', { username, full_name: `E2E ${username}`, role, password: PASSWORD });
    const b = await login(username);
    D.tk[key] = b.token; D.ids[key] = b.user.id;
  }
  D.qcSvc = await api(request, 'owner', 'POST', '/services', { name: `E2E IJ Audio ${stamp}`, price: 50000, warranty_days: 30, qc_required: true });
  D.fitSvc = await api(request, 'owner', 'POST', '/services', { name: `E2E IJ Fit ${stamp}`, price: 20000, warranty_days: 7 });
  D.prod = await api(request, 'owner', 'POST', '/products', { name: `E2E IJ Speaker ${stamp}`, unit: 'ຊິ້ນ', price_retail: 100000 });
  D.rare = await api(request, 'owner', 'POST', '/products', { name: `E2E IJ Rare ${stamp}`, unit: 'ຊິ້ນ', price_retail: 100000 });
  D.sup = await api(request, 'owner', 'POST', '/suppliers', { name: `E2E IJ Sup ${stamp}`, currency: 'THB' });
  D.cust = await api(request, 'owner', 'POST', '/customers', { name: `E2E IJ Cust ${stamp}`, phone: '020' + String(Date.now()).slice(-8) });
  D.veh = await api(request, 'owner', 'POST', '/vehicles', { customer_id: D.cust.id, plate: `IJ${stamp}`.slice(0, 12), brand: 'Ford' });
  await receive(request, D.prod, 6);
});

test('ทางหลัก (ลาว → ไทย): ช่างเริ่ม พัก ทำต่อ ติดตั้งเสร็จ → ຊ່າງອື່ນ QC ผ่าน → ฝ่ายขายรับเงินครบแล้วส่งมอบ → ประกันเริ่มวันนี้', async ({ browser, request }) => {
  const job = await newJob(request, [{ item_type: 'service', service_id: D.qcSvc.id, qty: 1 }, { item_type: 'product', product_id: D.prod.id, qty: 1 }]);
  // ฝ่ายขายไม่มีปุ่มเริ่มงาน (ช่างเท่านั้น · server กันซ้ำ)
  const s = await browser.newPage(); await as(s, 'sales', 'lo');
  await s.goto(`/jobs/${job.id}`);
  await expect(s.getByText('ຈອງແລ້ວ 1')).toBeVisible();
  await expect(s.getByTestId('ij-start')).toHaveCount(0);
  await s.close();

  const p = await browser.newPage(); await as(p, 'technician', 'lo');
  await p.goto(`/jobs/${job.id}`);
  await p.getByTestId('ij-start').click();
  await expect(p.locator('.status').first()).toHaveText('ກຳລັງເຮັດ');
  await p.getByTestId('ij-pause').click();
  await p.getByRole('dialog').getByLabel('ອາໄຫຼ່ບໍ່ຖືກ / ໃສ່ບໍ່ໄດ້').check();
  await p.getByTestId('ij-pause-save').click();
  await expect(p.getByText('ພັກງານ: ອາໄຫຼ່ບໍ່ຖືກ / ໃສ່ບໍ່ໄດ້')).toBeVisible();
  await expect(p.getByTestId('ij-finish')).toHaveCount(0);
  await p.getByTestId('ij-resume').click();
  await p.getByTestId('ij-finish').click();
  await expect(p.getByRole('dialog')).toContainText('ຕໍ່ໄປ: ລໍ QC');
  await p.getByTestId('ij-finish-save').click();
  await expect(p.locator('.status').first()).toHaveText('ລໍ QC');
  await expect(p.getByTestId('ij-qc')).toHaveCount(0); // ช่างในงานตรวจงานตัวเองไม่ได้
  await p.close();
  let j = await jobOf(request, job.id);
  expect(j.parts[0].used).toBe(1);

  const q = await browser.newPage(); await as(q, 'technician2', 'th');
  await q.goto(`/jobs/${job.id}`);
  await q.getByTestId('ij-qc').click();
  await expect(q.getByTestId('ij-qc-save')).toBeDisabled(); // C109 ตั้งต้น = ยังไม่ตอบ (ไม่ถือว่าผ่านเอง)
  for (const b of await q.locator('[data-testid^="ij-qc-pass-"]').all()) await b.click();
  await q.getByTestId('ij-qc-save').click();
  await q.waitForURL(/\/jobs$/); // QC ผ่านแล้วงานไม่ใช่ของช่างผู้ตรวจ → กลับไปรายการงาน
  expect((await jobOf(request, job.id)).install_status).toBe('ready');
  await q.close();

  const h = await browser.newPage(); await as(h, 'sales', 'th');
  await h.goto(`/jobs/${job.id}`);
  await h.getByTestId('ij-handover').click();
  const dlg = h.getByRole('dialog');
  await expect(dlg).toContainText('ส่งมอบรถ · ตรวจงาน รายการ และเงิน');
  await dlg.getByTestId('ij-handover-save').click();
  await expect(h.locator('.status').first()).toHaveText('ส่งแล้ว');
  await expect(h.getByText(D.qcSvc.name).last()).toBeVisible();
  await h.close();
  j = await jobOf(request, job.id);
  expect(j.install_status).toBe('delivered');
  expect(j.order.status).toBe('delivered');
  expect(j.order.paid_thb).toBe(j.order.total_thb);
  expect(j.warranties).toHaveLength(1);
  expect(j.warranties[0].start_date).toBe(new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10));
});

test('ค้างจ่าย: ฝ่ายขายส่งมอบไม่ได้จนผู้จัดการอนุญาต (เหตุผล) · หลังอนุญาตส่งมอบได้ เงินที่รับยังเป็น 0', async ({ browser, request }) => {
  const job = await newJob(request, [{ item_type: 'service', service_id: D.fitSvc.id, qty: 1 }]);
  await api(request, 'technician', 'POST', `/jobs/${job.id}/start`);
  await api(request, 'technician', 'POST', `/jobs/${job.id}/complete`, {});
  const s = await browser.newPage(); await as(s, 'sales', 'th');
  await s.goto(`/jobs/${job.id}`);
  await s.getByTestId('ij-handover').click();
  const dlg = s.getByRole('dialog');
  await dlg.locator('input[inputmode="decimal"]').first().fill('50'); // รับไม่ครบ (ยอด 200)
  await expect(dlg.getByTestId('ij-ho-left')).toContainText('ยังค้าง');
  await expect(dlg.getByTestId('ij-handover-save')).toBeDisabled();
  await dlg.getByRole('button', { name: 'ยกเลิก' }).click();
  await s.getByRole('button', { name: /อื่น/ }).click();
  await expect(s.getByTestId('ij-unpaid')).toHaveCount(0); // ฝ่ายขายอนุญาตเองไม่ได้

  const m = await browser.newPage(); await as(m, 'owner', 'th');
  await m.goto(`/jobs/${job.id}`);
  await m.getByRole('button', { name: /อื่น/ }).click();
  await m.getByTestId('ij-unpaid').click();
  await m.getByTestId('ij-unpaid-reason').locator('textarea').first().fill('ลูกค้าประจำ จ่ายวันศุกร์');
  await m.getByTestId('ij-unpaid-save').click();
  await expect(m.getByText(/ผู้จัดการอนุญาตให้ค้าง/)).toBeVisible();
  await m.close();

  await s.reload();
  await s.getByTestId('ij-handover').click();
  const d2 = s.getByRole('dialog');
  await expect(d2.getByTestId('ij-ho-left')).toContainText('ผู้จัดการอนุญาตให้ค้าง');
  await d2.getByTestId('ij-handover-save').click();
  await expect(s.locator('.status').first()).toHaveText('ส่งแล้ว');
  await s.close();
  const j = await jobOf(request, job.id);
  expect(j.order.status).toBe('delivered');
  expect(j.order.paid_thb).toBe(0);
  expect(j.unpaid_approver.id).toBe(D.ids.owner);
});

test('รอของ: ของไม่พอ = ป้ายรอของ ปุ่มเริ่มกดไม่ได้ · ของเข้าแล้วเริ่มได้', async ({ browser, request }) => {
  const job = await newJob(request, [{ item_type: 'service', service_id: D.fitSvc.id, qty: 1 }, { item_type: 'product', product_id: D.rare.id, qty: 2 }]);
  const p = await browser.newPage(); await as(p, 'technician', 'lo');
  await p.goto(`/jobs/${job.id}`);
  await expect(p.getByTestId('ij-waiting')).toBeVisible();
  await expect(p.getByText('ຂາດ 2')).toBeVisible();
  await expect(p.getByTestId('ij-start')).toBeDisabled();
  await p.goto('/jobs?status=scheduled');
  await expect(p.locator('tr, .m-card', { hasText: job.number }).first()).toContainText('ລໍຖ້າເຄື່ອງ');
  await receive(request, D.rare, 2);
  await p.goto(`/jobs/${job.id}`);
  await expect(p.getByTestId('ij-waiting')).toHaveCount(0);
  await expect(p.getByTestId('ij-start')).toBeEnabled();
  await p.close();
});

test('ยกเลิกหลังใช้ของ: ผู้จัดการเลือกตัดเป็นของเสีย + เหตุผล → ใบงานและบิลยกเลิก ไม่ค้าง open', async ({ browser, request }) => {
  const job = await newJob(request, [{ item_type: 'service', service_id: D.fitSvc.id, qty: 1 }, { item_type: 'product', product_id: D.prod.id, qty: 1 }]);
  await api(request, 'technician', 'POST', `/jobs/${job.id}/start`);
  await api(request, 'technician', 'PUT', `/jobs/${job.id}/install-use`, { order_item_id: job.order.items.find((i) => i.product_id === D.prod.id).id, used_qty: 1 });
  const m = await browser.newPage(); await as(m, 'owner', 'lo');
  await m.goto(`/jobs/${job.id}`);
  await m.getByRole('button', { name: /ອື່ນ/ }).click();
  await m.getByTestId('ij-cancel').click();
  const dlg = m.getByRole('dialog');
  await expect(dlg).toContainText('ອາໄຫຼ່ທີ່ໃຊ້ໄປແລ້ວ');
  await dlg.getByLabel('ຕັດເປັນເຄື່ອງເສຍ').check();
  await expect(dlg.getByTestId('ij-cancel-save')).toBeDisabled();
  await dlg.getByTestId('ij-cancel-reason').locator('textarea').first().fill('ລູກຄ້າຂາຍລົດ');
  await dlg.getByTestId('ij-cancel-save').click();
  await expect(m.locator('.status').first()).toHaveText('ຍົກເລີກ');
  await m.close();
  const j = await jobOf(request, job.id);
  expect(j.order.status).toBe('cancelled');
  expect(j.cancel_reason).toBe('ລູກຄ້າຂາຍລົດ');
});

for (const [w, h] of [[375, 812], [768, 1024], [1366, 900]]) {
  test(`หน้าใบงานติดตั้ง ${w}px: ไม่ล้นจอ ปุ่มหลักมองเห็น`, async ({ browser, request }) => {
    const job = await newJob(request, [{ item_type: 'service', service_id: D.fitSvc.id, qty: 1 }, { item_type: 'product', product_id: D.prod.id, qty: 1 }]);
    const p = await browser.newPage({ viewport: { width: w, height: h } }); await as(p, 'technician', 'lo');
    await p.goto(`/jobs/${job.id}`);
    await expect(p.getByTestId('ij-start')).toBeVisible();
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
    await p.close();
  });
}
