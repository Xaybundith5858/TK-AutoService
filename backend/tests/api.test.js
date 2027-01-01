// Integration test บนฐานทดสอบเท่านั้น (tk_autoservice_test) — ล้างฐานก่อนรันทุกครั้ง
process.env.ENV_FILE = '.env.test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const env = require('../src/config/env');
const { initDb } = require('../src/scripts/initDb');

if (!env.isTestDb) throw new Error(`Refusing to run tests on ${env.DB_NAME}`);

let app; let m;
const tokens = {};
const S = {}; // ข้อมูลที่ใช้ร่วมระหว่าง test
const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const call = (role, method, url, body) => {
  const r = request(app)[method](`/api${url}`);
  if (role) r.set('Authorization', `Bearer ${tokens[role]}`);
  return body ? r.send(body) : r;
};
// บิลที่ยังไม่ส่งของ (สั่งจอง) ต้องมีลูกค้าที่มีเบอร์ (D19) — เทสต์เดิมที่ไม่ได้ทดสอบเรื่องลูกค้า ใช้ลูกค้าขายปลีกที่มีเบอร์ (ราคาเท่าลูกค้าทั่วไป)
const withPreorderCustomer = (method, url, body) => (method === 'post' && url === '/sales-orders' && body && !body.deliver_now && !body.customer_id && S.retail ? { ...body, customer_id: S.retail.id } : body);
const ok = async (role, method, url, body) => {
  const res = await call(role, method, url, withPreorderCustomer(method, url, body));
  assert.equal(res.status, 200, `${method} ${url} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const fail = async (role, method, url, body, status, code) => {
  const res = await call(role, method, url, body);
  assert.equal(res.status, status, `${method} ${url} expected ${status} got ${res.status} ${JSON.stringify(res.body)}`);
  if (code) assert.equal(res.body.error.code, code);
  return res.body;
};
const qtyOf = async (productId) => (await ok('owner', 'get', `/products/${productId}`)).stock_qty;
// เงินฐานใน API เป็นสตางค์ (570000 = 5,700.00 บาท) จ่ายเป็นบาทเงินสด
// C41: รถ 1 คันมีใบงานซ่อมที่ยังไม่ปิดบิลได้ใบเดียว — เทสต์ที่ไม่ได้ทดสอบเรื่องรถ ใช้รถคันใหม่ต่อใบงาน
let carN = 0;
const freshCar = async () => (await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', model: 'Hilux', plate: `ທດ ${1000 + (carN += 1)}` })).id;
const cashThb = (satang) => [{ method: 'cash', currency: 'THB', amount: (satang / 100).toFixed(2) }];

before(async () => {
  m = await initDb({ reset: true, profile: 'full' });
  // กฎ F9: บัญชีเงินห้ามติดลบ → ร้านจริงต้องใส่ยอดยกมาก่อนใช้ เทสต์จึงตั้งยอดยกมาให้บัญชีตั้งต้นทุกบัญชี
  for (const [currency, amount] of [['THB', '1000000.00'], ['LAK', '1000000000.00'], ['USD', '100000.00']]) {
    await m.FinancialAccount.update({ opening_balance: amount }, { where: { currency } });
  }
  // กฎ D16: ขายติดหนี้/ผ่อนปิดเป็นค่าเริ่มต้น — เทสต์เดิมเรื่องขายเชื่อ/ผ่อนเปิดไว้ก่อน (เทสต์ท้ายไฟล์ตรวจตอนปิด)
  await m.Setting.upsert({ key: 'credit_enabled', value: 'true' });
  // TD-2: บังคับช่างทดสอบก่อนส่ง QC เป็นค่าเริ่มต้น — เทสต์เดิมเรื่องส่ง QC ปิดไว้ก่อน (ตรวจตอนเปิดใน technician-work.test.js)
  await m.Setting.upsert({ key: 'tech_test_required', value: 'false' });
  app = require('../src/app');
  const logins = { owner: [env.ADMIN_USERNAME, env.ADMIN_PASSWORD] };
  for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant', 'auditor']) logins[r] = [r, env.TEST_PASSWORD];
  for (const [role, [username, password]] of Object.entries(logins)) {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    assert.equal(res.status, 200, `login ${role}`);
    tokens[role] = res.body.token;
    S[`${role}Id`] = res.body.user.id;
  }
});
after(async () => { await m.sequelize.close(); });

test('auth: ไม่มี token / รหัสผิด / ไม่มีสิทธิ์', async () => {
  await fail(null, 'get', '/products', null, 401, 'UNAUTHENTICATED');
  const bad = await request(app).post('/api/auth/login').send({ username: env.ADMIN_USERNAME, password: 'wrong-password' });
  assert.equal(bad.status, 401);
  await fail('sales', 'post', '/users', { username: 'hacker', full_name: 'x', role: 'owner', password: 'Password1' }, 403);
  await fail('sales', 'get', '/reports/profit', null, 403);
  await fail('technician', 'get', '/sales-orders', null, 403);
  await fail('warehouse', 'post', '/sales-orders', { items: [] }, 403);
  await fail('accountant', 'put', '/settings', { vat_enabled: true }, 403);
});

test('ข้อมูลหลัก: supplier, สินค้า, ลูกค้า, เรต', async () => {
  const cats = await ok('owner', 'get', '/categories');
  assert.equal(cats.count, 11); // 8 หมวดเดิม + AUD, CAM, BRK (2026-11-20)
  assert.equal((await ok('owner', 'get', '/services')).count, 8);

  S.supUsd = await ok('owner', 'post', '/suppliers', { name: 'Import Co', currency: 'USD', country: 'Thailand' });
  S.supThb = await ok('owner', 'post', '/suppliers', { name: 'Local Co', currency: 'THB' });
  S.wheel = await ok('owner', 'post', '/products', {
    barcode: '8850000000011', name: 'Wheel 18"', category_id: cats.rows[0].id,
    specs: { diameter: '18', pcd: '6x139.7' }, price_retail: 7000000, price_wholesale: 6500000, price_dealer: 6200000, min_stock: 4,
  });
  S.led = await ok('owner', 'post', '/products', { name: 'LED set', price_retail: 2000000, min_stock: 2 });
  S.partA = await ok('owner', 'post', '/products', { name: 'Part A', price_retail: 1500000 });
  await fail('owner', 'post', '/products', { sku: 'WH-001', name: 'manual sku' }, 400, 'SKU_AUTO'); // SKU สร้างอัตโนมัติ (2026-11-20)
  assert.match(S.wheel.sku, /^TK-WHL-[0-9]{6}$/);
  assert.match(S.led.sku, /^TK-ACC-[0-9]{6}$/, 'ไม่มีหมวด = ACC');
  await fail('owner', 'post', '/products', { name: 'float price', price_retail: 10.5 }, 400, 'INVALID_NUMBER');
  await fail('sales', 'post', '/products', { name: 'no perm' }, 403);

  // ระดับราคา/วงเงิน: ฝ่ายขายตั้งไม่ได้ (security SEC-01/05) · ผู้จัดการตั้งได้
  await fail('sales', 'post', '/customers', { name: 'Garage One', type: 'garage', price_level: 'dealer', phone: '020 5555 0555' }, 403, 'PRICE_LEVEL_DENIED');
  await fail('sales', 'post', '/customers', { name: 'Garage One', type: 'garage', phone: '020 5555 0555', credit_limit: 5000000 }, 403, 'CREDIT_TERMS_DENIED');
  S.cust = await ok('manager', 'post', '/customers', { name: 'Garage One', type: 'garage', price_level: 'dealer', phone: '020 5555 0555', credit_limit: 5000000, credit_days: 30 });
  assert.match(S.cust.code, /^CUS-/);
  S.retail = await ok('sales', 'post', '/customers', { name: 'Retail walk-in', type: 'general', price_level: 'retail', phone: '020 7777 0777' });
  S.vehicle = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', model: 'Hilux', year: 2022, plate: 'ກກ 1234', vin: 'VIN123' });

  // ยังไม่ตั้งเรต → รับเงินสกุลนั้นไม่ได้ (กฎ E3) แต่บาทรับได้เสมอ
  const pending = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.led.id, qty: 1 }] });
  await fail('sales', 'post', `/sales-orders/${pending.id}/pay`, { lines: [{ method: 'cash', currency: 'USD', amount: 10 }] }, 409, 'RATE_NOT_SET');
  await fail('sales', 'post', `/sales-orders/${pending.id}/pay`, { lines: [{ method: 'cash', currency: 'LAK', amount: 10000 }] }, 409, 'RATE_NOT_SET');
  await ok('sales', 'post', `/sales-orders/${pending.id}/cancel`, {});
  // ตั้งเรต: 1 USD = 215 THB (ตัวเลขทดสอบ), 1 THB = 600 LAK · พนักงานขายตั้งไม่ได้ · ค่าเดิมซ้ำไม่สร้างแถว
  await fail('sales', 'post', '/rates', { currency: 'USD', rate: 215 }, 403);
  await ok('accountant', 'post', '/rates', { currency: 'USD', rate: 215 });
  await ok('accountant', 'post', '/rates', { currency: 'LAK', rate: 600 });
  await fail('accountant', 'post', '/rates', { currency: 'USD', rate: 215 }, 409, 'RATE_UNCHANGED');
  await fail('accountant', 'post', '/rates', { currency: 'THB', rate: 2 }, 400, 'INVALID_VALUE');
});

test('จัดซื้อนำเข้า USD + ค่าใช้จ่ายนำเข้า → ต้นทุนล็อตตามตัวอย่างใน SYSTEM_DESIGN', async () => {
  const po = await ok('manager', 'post', '/purchase-orders', {
    supplier_id: S.supUsd.id, currency: 'USD', exchange_rate: 215, is_import: true,
    items: [{ product_id: S.wheel.id, qty: 4, unit_price: 250 }, { product_id: S.led.id, qty: 10, unit_price: 50 }],
  });
  assert.equal(po.total_amount, '1500.00');
  S.poUsd = po;
  await fail('sales', 'get', `/purchase-orders/${po.id}`, null, 403);

  const after1 = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, {
    items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })),
    landed_costs: [
      { type: 'freight', amount: 20000 }, { type: 'import_tax', amount: 10000 }, { type: 'bank_fee', amount: 2250 },
    ],
  });
  assert.equal(after1.status, 'received');
  assert.equal(after1.received_amount, '1500.00');
  const gr = after1.receipts[0];
  S.grUsd = gr;
  assert.equal(gr.goods_thb, 32250000);
  assert.equal(gr.landed_thb, 3225000);
  const wheelLine = gr.items.find((i) => i.product_id === S.wheel.id);
  const ledLine = gr.items.find((i) => i.product_id === S.led.id);
  assert.equal(wheelLine.landed_thb, 2150000);
  assert.equal(ledLine.landed_thb, 1075000);
  assert.equal(wheelLine.unit_cost_thb, 5912500);
  assert.equal(ledLine.unit_cost_thb, 1182500);
  assert.equal(await qtyOf(S.wheel.id), 4);
  assert.equal((await ok('owner', 'get', `/products/${S.wheel.id}`)).cost_price, 5912500);

  // รับเกิน / PO ปิดแล้ว
  await fail('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 1 }] }, 409, 'PO_CLOSED');
});

test('รับสินค้าไม่ครบ + ล็อต FIFO 2 ล็อต + ซ่อนราคาซื้อจากพนักงานคลัง', async () => {
  const po1 = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: S.partA.id, qty: 10, unit_price: 10000 }] });
  const item = po1.items[0];
  const view = await ok('warehouse', 'get', `/purchase-orders/${po1.id}`);
  assert.equal(view.total_amount, undefined, 'warehouse must not see PO amounts');
  assert.equal(view.items[0].unit_price, undefined);

  let r = await ok('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: item.id, qty: 6 }] });
  assert.equal(r.status, 'partial');
  await fail('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: item.id, qty: 5 }] }, 409, 'OVER_RECEIPT');
  r = await ok('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: item.id, qty: 4 }] });
  assert.equal(r.status, 'received');
  S.poThb1 = po1;

  const po2 = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: S.partA.id, qty: 10, unit_price: 12000 }] });
  await ok('manager', 'post', `/purchase-orders/${po2.id}/receive`, { items: [{ po_item_id: po2.items[0].id, qty: 10 }] });
  S.poThb2 = po2;
  assert.equal(await qtyOf(S.partA.id), 20);

  const stockForSales = await ok('sales', 'get', '/stock/balances');
  assert.equal(stockForSales[0].value_thb, undefined, 'sales must not see stock value');
  const prodForSales = await ok('sales', 'get', `/products/${S.partA.id}`);
  assert.equal(prodForSales.cost_price, undefined, 'sales must not see cost');
});

test('ขาย FIFO: 12 ชิ้น → ต้นทุน 12,400,000 กำไร 5,600,000', async () => {
  const o = await ok('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.partA.id, qty: 12 }], payments: cashThb(18000000), deliver_now: true,
  });
  assert.equal(o.total_thb, 18000000);
  assert.equal(o.status, 'delivered');
  assert.equal(o.paid_thb, 18000000);
  assert.equal(o.balance_thb, 0);
  assert.equal(o.items[0].cost_thb, undefined, 'sales must not see cost');
  assert.equal(o.payments[0].type, 'payment');
  S.orderFifo = o;
  const full = await ok('owner', 'get', `/sales-orders/${o.id}`);
  assert.equal(full.items[0].cost_thb, 12400000);
  assert.equal(full.items[0].revenue_thb, 18000000);
  assert.equal(await qtyOf(S.partA.id), 8);
  const rep = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}`);
  assert.equal(rep.total.revenue, 18000000);
  assert.equal(rep.total.gross_profit, 5600000);
});

test('stock ไม่พอ / บิลเงินสดไม่จ่าย → ไม่สร้างบิล ไม่ตัด stock', async () => {
  const before = (await ok('owner', 'get', '/sales-orders')).count;
  await fail('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.partA.id, qty: 9 }], payments: cashThb(13500000), deliver_now: true,
  }, 409, 'INSUFFICIENT_STOCK');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.partA.id, qty: 1 }], deliver_now: true }, 409, 'PAYMENT_REQUIRED');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.partA.id, qty: 1.5 }] }, 400, 'INVALID_NUMBER');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.partA.id, qty: -1 }] }, 400, 'INVALID_NUMBER');
  assert.equal((await ok('owner', 'get', '/sales-orders')).count, before, 'rolled back');
  assert.equal(await qtyOf(S.partA.id), 8);
  const cash = await ok('owner', 'get', '/finance/cash-summary');
  assert.equal(cash.by_source.find((x) => x.source === 'sale').amount_thb, 18000000, 'failed sales left no cash rows');
});

test('ชำระหลายสกุลในบิลเดียว + เงินทอน', async () => {
  // บิล 70,000.00 บาท: 100 USD × 215 = 21,500 ; โอน 1,000 บาท ; 28,800,000 กีบ ÷ 600 = 48,000 → รวม 70,500 ทอน 500 บาท = 300,000 กีบ
  const o = await ok('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], deliver_now: true,
    payments: [
      { method: 'cash', currency: 'USD', amount: 100 }, { method: 'transfer', currency: 'THB', amount: 1000, received: true },
      { method: 'cash', currency: 'LAK', amount: 28800000 },
    ],
  });
  assert.equal(o.total_thb, 7000000);
  assert.equal(o.paid_thb, 7000000);
  const lines = o.payments[0].lines;
  assert.equal(lines.length, 4);
  assert.equal(lines.reduce((a, l) => a + l.amount_thb, 0), 7000000);
  assert.equal(lines.find((l) => Number(l.amount) < 0).amount_thb, -50000);
  assert.equal(Number(lines.find((l) => Number(l.amount) < 0).amount), -300000, 'ทอนเป็นกีบ');
  assert.equal(lines.find((l) => l.currency === 'LAK' && Number(l.amount) > 0).exchange_rate, '600.000000');
  // จ่ายเกินด้วยเงินโอน (ไม่มีเงินสดให้ทอน) ไม่ได้
  await fail('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], deliver_now: true, payments: [{ method: 'transfer', currency: 'THB', amount: 75000, received: true }],
  }, 409, 'OVER_PAYMENT');
  // เรตที่ client ส่งมาต้องไม่ถูกใช้
  const o2 = await ok('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.led.id, qty: 1 }], deliver_now: true,
    payments: [{ method: 'cash', currency: 'USD', amount: 100, exchange_rate: 99999999 }],
  });
  assert.equal(o2.paid_thb, 2000000);
  assert.equal(o2.payments[0].lines[0].amount_thb, 2150000);
});

test('ราคาตามระดับลูกค้า + สิทธิ์ลดราคา', async () => {
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1, unit_price_thb: 1 }] }, 403, 'PRICE_OVERRIDE_DENIED');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], discount_thb: 100000 }, 403, 'PRICE_OVERRIDE_DENIED');
  const q = await ok('sales', 'post', '/quotations', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.wheel.id, qty: 2 }] });
  assert.equal(q.items[0].unit_price_thb, 6200000, 'dealer price level');
  assert.equal(q.total_thb, 12400000);
  S.quote = q;
});

test('สั่งจอง + มัดจำ + ยกเลิกคืนเงิน', async () => {
  // ล้อเหลือ 3 จอง 5 → เปิดบิลได้ แต่ส่งไม่ได้
  const o = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.wheel.id, qty: 5 }] });
  assert.equal(o.status, 'open');
  assert.equal(o.total_thb, 31000000);
  const paid = await ok('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: cashThb(2000000) });
  assert.equal(paid.order.payments[0].type, 'deposit');
  assert.match(paid.order.payments[0].number, /^DP-/);
  assert.equal((await ok('owner', 'get', '/finance/deposits')).total_thb, 2000000);
  await fail('sales', 'post', `/sales-orders/${o.id}/deliver`, { payments: cashThb(29000000) }, 409, 'INSUFFICIENT_STOCK');
  assert.equal((await ok('owner', 'get', `/sales-orders/${o.id}`)).paid_thb, 2000000, 'payment in failed delivery rolled back');
  await fail('sales', 'post', `/sales-orders/${o.id}/cancel`, {}, 400, 'REFUND_METHOD_REQUIRED');
  const c = await ok('sales', 'post', `/sales-orders/${o.id}/cancel`, { refund_method: 'cash' });
  assert.equal(c.status, 'cancelled');
  assert.equal(c.paid_thb, 0);
  assert.equal((await ok('owner', 'get', '/finance/deposits')).total_thb, 0);
  await fail('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: cashThb(1000) }, 409, 'ORDER_CLOSED');
});

test('ขายเชื่อ: เกินวงเงินต้องให้ผู้จัดการอนุมัติ', async () => {
  // ใบเสนอราคา 12,400,000 > วงเงิน 5,000,000
  const o = await ok('sales', 'post', `/quotations/${S.quote.id}/convert`, { payment_term: 'credit' });
  assert.equal(o.total_thb, 12400000);
  assert.ok(o.due_date);
  await fail('sales', 'post', `/quotations/${S.quote.id}/convert`, {}, 409, 'QUOTATION_CLOSED');
  await fail('sales', 'post', `/sales-orders/${o.id}/deliver`, { approve_credit: true }, 409, 'CREDIT_LIMIT_EXCEEDED');
  assert.equal(await qtyOf(S.wheel.id), 3, 'stock untouched after failed delivery');
  const d = await ok('manager', 'post', `/sales-orders/${o.id}/deliver`, { approve_credit: true });
  assert.equal(d.status, 'delivered');
  assert.equal(d.credit_approved_by, S.managerId);
  assert.equal(await qtyOf(S.wheel.id), 1);
  let ar = await ok('accountant', 'get', '/finance/receivables');
  assert.equal(ar.total_thb, 12400000);
  await ok('accountant', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'transfer', currency: 'THB', amount: 44000, received: true }] });
  ar = await ok('accountant', 'get', '/finance/receivables');
  assert.equal(ar.total_thb, 8000000);
  assert.equal((await ok('sales', 'get', `/customers/${S.cust.id}`)).outstanding_thb, 8000000);
  // ลูกค้าไม่ระบุชื่อขายเชื่อไม่ได้
  await fail('sales', 'post', '/sales-orders', { payment_term: 'credit', items: [{ item_type: 'product', product_id: S.led.id, qty: 1 }] }, 400, 'CUSTOMER_REQUIRED');
  S.orderCredit = o;
});

test('ผ่อนชำระ: ผลรวมงวดต้องเท่ายอดบิล และตัดงวดตามลำดับ', async () => {
  const items = [{ item_type: 'product', product_id: S.led.id, qty: 2 }]; // 4,000,000
  await fail('manager', 'post', '/sales-orders', {
    customer_id: S.cust.id, payment_term: 'installment', items, installments: [{ due_date: today, amount_thb: 1000000 }],
  }, 400, 'INSTALLMENT_MISMATCH');
  const o = await ok('manager', 'post', '/sales-orders', {
    customer_id: S.cust.id, payment_term: 'installment', items, deliver_now: true, approve_credit: true, payments: cashThb(1000000),
    installments: [{ due_date: today, amount_thb: 1000000 }, { due_date: '2027-01-15', amount_thb: 1500000 }, { due_date: '2027-02-15', amount_thb: 1500000 }],
  });
  assert.deepEqual(o.installments.map((i) => i.paid_thb), [1000000, 0, 0]);
  const p = await ok('accountant', 'post', `/sales-orders/${o.id}/pay`, { lines: cashThb(2000000) });
  assert.deepEqual(p.order.installments.map((i) => i.paid_thb), [1000000, 1500000, 500000]);
  // void แล้วงวดต้องย้อนกลับ
  await fail('sales', 'post', `/payments/${p.payment_id}/void`, null, 403);
  await fail('accountant', 'post', `/payments/${p.payment_id}/void`, {}, 400, 'REASON_REQUIRED'); // C46 บิลส่งของแล้ว
  await ok('accountant', 'post', `/payments/${p.payment_id}/void`, { reason: 'wrong amount' });
  const after1 = await ok('owner', 'get', `/sales-orders/${o.id}`);
  assert.equal(after1.paid_thb, 1000000);
  assert.deepEqual(after1.installments.map((i) => i.paid_thb), [1000000, 0, 0]);
  await fail('accountant', 'post', `/payments/${p.payment_id}/void`, null, 409, 'ALREADY_VOID');
});

test('คืนสินค้า: รับเข้า stock ด้วยต้นทุนเดิม + คืนเงิน', async () => {
  const item = S.orderFifo.items[0];
  await fail('sales', 'post', `/sales-orders/${S.orderFifo.id}/return`, { items: [{ order_item_id: item.id, qty: 13 }] }, 409, 'OVER_RETURN');
  await fail('sales', 'post', `/sales-orders/${S.orderFifo.id}/return`, { items: [{ order_item_id: item.id, qty: 2 }] }, 400, 'REFUND_METHOD_REQUIRED');
  const o = await ok('sales', 'post', `/sales-orders/${S.orderFifo.id}/return`, { items: [{ order_item_id: item.id, qty: 2 }], refund_method: 'cash' });
  assert.equal(o.returned_thb, 3000000);
  assert.equal(o.paid_thb, 15000000);
  assert.equal(o.balance_thb, 0);
  assert.equal(o.returns[0].refund_thb, 3000000);
  assert.equal(await qtyOf(S.partA.id), 10);
  const lots = await ok('owner', 'get', `/stock/lots?product_id=${S.partA.id}`);
  const back = lots.find((l) => l.source_type === 'sale_return');
  assert.equal(back.unit_cost_thb, 1033333); // round(12,400,000 / 12)
  const rep = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}`);
  S.revenueAfterReturn = rep.total.revenue;
});

test('ใบงานบริการ: มอบหมายช่าง → จบงานตัด stock → รับประกัน', async () => {
  const services = (await ok('owner', 'get', '/services')).rows;
  const sv = await ok('manager', 'put', `/services/${services[2].id}`, { price: 300000, warranty_days: 90 });
  assert.equal(sv.price, 300000);
  const ledBefore = await qtyOf(S.led.id);
  const job = await ok('sales', 'post', '/jobs', {
    scheduled_at: `${today}T14:00:00+07:00`, technician_ids: [S.technicianId],
    order: {
      customer_id: S.cust.id, vehicle_id: S.vehicle.id,
      items: [{ item_type: 'service', service_id: sv.id, qty: 1 }, { item_type: 'product', product_id: S.led.id, qty: 1 }],
    },
  });
  assert.equal(job.status, 'scheduled');
  assert.equal(job.order.total_thb, 2300000);
  assert.equal(await qtyOf(S.led.id), ledBefore, 'no stock cut before completion');

  await fail('technician2', 'get', `/jobs/${job.id}`, null, 403, 'NOT_ASSIGNED');
  await fail('technician2', 'post', `/jobs/${job.id}/start`, null, 403, 'NOT_ASSIGNED');
  assert.equal((await ok('technician2', 'get', '/jobs')).count, 0);
  assert.equal((await ok('technician', 'get', '/jobs')).count, 1);
  await ok('technician', 'post', `/jobs/${job.id}/start`);
  // C100: ช่างติดตั้งเสร็จ = ของออกจากคลัง (install_issue) แต่ยังไม่ขาย · บิลยังเปิด · ยังไม่ประกัน
  const done = await ok('technician', 'post', `/jobs/${job.id}/complete`, {});
  assert.equal(done.install_status, 'ready');
  assert.equal(done.status, 'in_progress');
  assert.equal(done.order.status, 'open');
  assert.equal(done.warranties.length, 0);
  assert.equal(await qtyOf(S.led.id), ledBefore - 1);
  await fail('technician', 'post', `/jobs/${job.id}/complete`, {}, 409, 'JOB_STATE');
  // C106: ส่งมอบต้องรับเงินครบ · ช่างส่งมอบไม่ได้
  await fail('technician', 'post', `/jobs/${job.id}/install-handover`, {}, 403);
  await fail('sales', 'post', `/jobs/${job.id}/install-handover`, {}, 409, 'UNPAID_NEEDS_APPROVAL');
  const given = await ok('sales', 'post', `/jobs/${job.id}/install-handover`, { payments: [{ method: 'qr', currency: 'THB', amount: 23000, received: true }] });
  assert.equal(given.install_status, 'delivered');
  assert.equal(given.status, 'completed');
  assert.equal(given.order.status, 'delivered');
  assert.equal(given.warranties.length, 1);
  assert.equal(await qtyOf(S.led.id), ledBefore - 1, 'ส่งมอบไม่ตัด stock ซ้ำ');
  const ar = await ok('accountant', 'get', '/finance/receivables');
  assert.ok(!ar.rows.some((r) => r.id === job.order.id));

  const staff = await ok('owner', 'get', `/reports/staff?from=${today}&to=${today}`);
  const tech = staff.technicians.find((t) => t.user_id === S.technicianId);
  assert.equal(tech.jobs, 1);
  assert.equal(tech.service_revenue, 300000);
});

test('คลัง: ชำรุด, ตรวจนับ, โอนระหว่างคลัง', async () => {
  const w1 = (await ok('owner', 'get', '/warehouses')).rows[0];
  const w2 = await ok('manager', 'post', '/warehouses', { code: 'WH2', name: 'Warehouse 2' });
  await fail('sales', 'post', '/stock/adjustments', { type: 'damage', warehouse_id: w1.id, items: [{ product_id: S.partA.id, qty: 1 }] }, 403);
  await ok('warehouse', 'post', '/stock/adjustments', { type: 'damage', warehouse_id: w1.id, items: [{ product_id: S.partA.id, qty: 1, reason: 'broken' }] });
  assert.equal(await qtyOf(S.partA.id), 9);
  const cnt = await ok('warehouse', 'post', '/stock/adjustments', { type: 'count', warehouse_id: w1.id, items: [{ product_id: S.partA.id, counted_qty: 11 }] });
  assert.equal(cnt.items[0].system_qty, 9);
  assert.equal(cnt.items[0].qty_change, 2);
  assert.equal(await qtyOf(S.partA.id), 11);
  await fail('warehouse', 'post', '/stock/transfers', { from_warehouse_id: w1.id, to_warehouse_id: w2.id, items: [{ product_id: S.partA.id, qty: 99 }] }, 409, 'INSUFFICIENT_STOCK');
  await ok('warehouse', 'post', '/stock/transfers', { from_warehouse_id: w1.id, to_warehouse_id: w2.id, items: [{ product_id: S.partA.id, qty: 3 }] });
  const p = await ok('owner', 'get', `/products/${S.partA.id}`);
  assert.equal(p.stock_qty, 11);
  assert.equal(p.stock_by_warehouse.find((x) => x.warehouse_id === w2.id).qty, 3);
});

test('จ่าย supplier, เจ้าหนี้, คืน supplier, ค่าใช้จ่ายนำเข้าย้อนหลัง', async () => {
  await fail('warehouse', 'post', `/purchase-orders/${S.poUsd.id}/pay`, { amount: 100 }, 403);
  await ok('accountant', 'post', `/purchase-orders/${S.poUsd.id}/pay`, { amount: 1000, exchange_rate: 216, method: 'transfer' });
  await fail('accountant', 'post', `/purchase-orders/${S.poUsd.id}/pay`, { amount: 500.01 }, 409, 'OVER_PAYMENT');
  let ap = await ok('accountant', 'get', '/finance/payables');
  assert.equal(ap.totals.USD, '500.00');
  assert.equal(ap.totals.THB, '220000.00');
  const cash = await ok('owner', 'get', '/finance/cash-summary');
  assert.equal(cash.by_source.find((x) => x.source === 'supplier_payment').amount_thb, 21600000);
  assert.equal(cash.by_source.find((x) => x.source === 'landed_cost').amount_thb, 3225000);

  // ล็อตของใบรับ USD ถูกขายไปแล้ว → เพิ่มค่าใช้จ่ายนำเข้าไม่ได้
  await fail('manager', 'post', `/goods-receipts/${S.grUsd.id}/landed-costs`, { landed_costs: [{ type: 'other', amount: 1000 }] }, 409, 'LOT_ALREADY_USED');

  // คืน supplier 2 ชิ้นจาก PO ล็อต 2 → เจ้าหนี้ THB ลด 24,000
  const item = S.poThb2.items[0];
  await fail('manager', 'post', `/purchase-orders/${S.poThb2.id}/return`, { items: [{ po_item_id: item.id, qty: 11 }] }, 409, 'OVER_RETURN');
  await ok('manager', 'post', `/purchase-orders/${S.poThb2.id}/return`, { items: [{ po_item_id: item.id, qty: 2 }] });
  ap = await ok('accountant', 'get', '/finance/payables');
  assert.equal(ap.totals.THB, '196000.00');
  assert.equal(await qtyOf(S.partA.id), 9);

  // void การจ่าย
  const po = await ok('owner', 'get', `/purchase-orders/${S.poUsd.id}`);
  await ok('accountant', 'post', `/supplier-payments/${po.payments[0].id}/void`);
  ap = await ok('accountant', 'get', '/finance/payables');
  assert.equal(ap.totals.USD, '1500.00');
});

test('ค่าใช้จ่ายนำเข้าย้อนหลังบนล็อตที่ยังไม่ถูกใช้', async () => {
  const p = await ok('owner', 'post', '/products', { name: 'Part B', price_retail: 500000 });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 3, unit_price: 1000 }] });
  const r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  await ok('manager', 'post', `/goods-receipts/${r.receipts[0].id}/landed-costs`, { landed_costs: [{ type: 'freight', amount: 1000 }] });
  const lots = await ok('owner', 'get', `/stock/lots?product_id=${p.id}`);
  assert.equal(lots[0].unit_cost_thb, 133333); // round((300,000 + 100,000) / 3)
});

test('รายรับ-รายจ่าย + รายงานกำไร', async () => {
  const cats = (await ok('accountant', 'get', '/finance-categories')).rows;
  const rent = cats.find((c) => c.kind === 'expense');
  await fail('sales', 'post', '/finance/entries', { category_id: rent.id, amount: 1 }, 403);
  await fail('accountant', 'post', '/finance/entries', { category_id: rent.id, amount: 0 }, 400, 'INVALID_NUMBER');
  const e = await ok('accountant', 'post', '/finance/entries', { category_id: rent.id, currency: 'THB', amount: 5000, note: 'rent' });
  const e2 = await ok('accountant', 'post', '/finance/entries', { category_id: rent.id, currency: 'THB', amount: 999 });
  await ok('accountant', 'post', `/finance/entries/${e2.id}/void`);
  assert.ok(e.id);
  const pr = await ok('owner', 'get', `/reports/profit?from=${today}&to=${today}`);
  assert.equal(pr.expenses, 500000);
  assert.equal(pr.net_profit, pr.gross_profit - 500000);
  assert.equal(pr.revenue, pr.product_profit + pr.cost + pr.service_profit);
  await ok('owner', 'get', '/reports/top-products');
  await ok('owner', 'get', '/reports/slow-moving');
  await ok('owner', 'get', '/reports/stock');
  await ok('owner', 'get', '/reports/low-stock');
  await ok('owner', 'get', '/reports/purchases');
  for (const role of Object.keys(tokens)) await ok(role, 'get', '/dashboard');
  const dashSales = await ok('sales', 'get', '/dashboard');
  assert.equal(dashSales.profit_today, undefined);
  assert.equal(dashSales.sales_today, undefined);
});

test('VAT รวมในราคา: 1,100,000 → VAT 100,000', async () => {
  await ok('owner', 'put', '/settings', { vat_enabled: true, vat_rate: 10 });
  const p = await ok('owner', 'post', '/products', { name: 'VAT item', price_retail: 1100000, is_stocked: false });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 1, unit_price: 7000 }] });
  await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 1 }] });
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: cashThb(1100000), deliver_now: true });
  assert.equal(o.vat_thb, 100000);
  assert.match(o.tax_invoice_no, /^TX-/);
  await ok('owner', 'put', '/settings', { vat_enabled: false });
});

test('ผู้ใช้: สร้าง, ปิดบัญชีแล้ว token ใช้ไม่ได้, แก้ตัวเองไม่ได้', async () => {
  await fail('owner', 'post', '/users', { username: 'temp1', full_name: 'Temp', role: 'sales', password: 'short' }, 400, 'WEAK_PASSWORD');
  const u = await ok('owner', 'post', '/users', { username: 'temp1', full_name: 'Temp', role: 'sales', password: 'Password1' });
  assert.equal(u.password_hash, undefined);
  const login = await request(app).post('/api/auth/login').send({ username: 'temp1', password: 'Password1' });
  tokens.temp = login.body.token;
  await ok('temp', 'get', '/auth/me');
  await ok('owner', 'put', `/users/${u.id}`, { is_active: false });
  await fail('temp', 'get', '/auth/me', null, 401);
  await fail('owner', 'put', `/users/${S.ownerId}`, { is_active: false }, 409, 'CANNOT_CHANGE_SELF');
  const users = await ok('owner', 'get', '/users');
  assert.ok(users.every((x) => x.password_hash === undefined));
});

test('audit: ค่าผิด, ย้อนวันที่, ตัวเลขล้น, ข้ามสถานะ, token ปลอม', async () => {
  const item = [{ item_type: 'product', product_id: S.partA.id, qty: 1 }];
  const yesterday = new Date(Date.now() + 7 * 3600 * 1000 - 86400000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 7 * 3600 * 1000 + 86400000).toISOString().slice(0, 10);
  // พนักงานขายย้อนวันที่เอกสารไม่ได้ (กันเลือกเรตเก่า)
  await fail('sales', 'post', '/sales-orders', { items: item, order_date: yesterday, deliver_now: true, payments: [{ method: 'cash', currency: 'USD', amount: 50 }] }, 403, 'BACKDATE_DENIED');
  await fail('manager', 'post', '/sales-orders', { items: item, order_date: tomorrow }, 400, 'FUTURE_DATE');
  const open = await ok('sales', 'post', '/sales-orders', { items: item });
  await fail('sales', 'post', `/sales-orders/${open.id}/pay`, { pay_date: yesterday, lines: [{ method: 'cash', currency: 'USD', amount: 50 }] }, 403, 'BACKDATE_DENIED');
  // ยอดชำระผิดรูปแบบ
  for (const amount of [0, -1000, 'abc', 100.5, null, 1e15]) {
    await fail('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: [{ method: 'cash', currency: 'LAK', amount }] }, 400, 'INVALID_NUMBER');
  }
  await fail('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: [{ method: 'bitcoin', currency: 'LAK', amount: 1000 }] }, 400, 'INVALID_VALUE');
  await fail('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: [{ method: 'cash', currency: 'EUR', amount: 10 }] }, 400, 'INVALID_VALUE');
  await fail('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: [{ method: 'cash', currency: 'USD', amount: 10.999 }] }, 400, 'INVALID_NUMBER');
  await fail('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: [] }, 400, 'NO_PAYMENT_LINES');
  await fail('sales', 'post', `/sales-orders/${open.id}/deliver`, { items: [{ order_item_id: open.items[0].id, qty: 0 }] }, 400, 'INVALID_NUMBER');
  await fail('sales', 'post', `/sales-orders/${open.id}/deliver`, { items: [{ order_item_id: 999999, qty: 1 }] }, 400, 'INVALID_ORDER_ITEM');
  await fail('sales', 'post', `/sales-orders/${open.id}/return`, { items: [{ order_item_id: open.items[0].id, qty: 1 }] }, 409, 'OVER_RETURN');
  // ตัวเลขใหญ่เกินจนผลคูณล้น
  await fail('manager', 'post', '/sales-orders', { items: [{ ...item[0], qty: 9007199254740991 }] }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', '/sales-orders', { items: [{ ...item[0], unit_price_thb: 9e15 }] }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', '/sales-orders', { items: item, discount_thb: -5 }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', '/sales-orders', { items: item, discount_thb: 99999999 }, 400, 'INVALID_DISCOUNT');
  // ยกเลิกซ้ำ / ทำรายการบนบิลที่ยกเลิก
  await ok('sales', 'post', `/sales-orders/${open.id}/cancel`, {});
  await fail('sales', 'post', `/sales-orders/${open.id}/cancel`, {}, 409, 'ORDER_CLOSED');
  await fail('sales', 'post', `/sales-orders/${open.id}/deliver`, {}, 409, 'ORDER_CLOSED');
  // จัดซื้อ / เรต / การเงิน: ค่าผิด
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: S.partA.id, qty: 0, unit_price: 1 }] }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: S.partA.id, qty: 1, unit_price: -1 }] }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', `/purchase-orders/${S.poThb1.id}/pay`, { amount: -100 }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', '/rates', { currency: 'USD', rate: 0 }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', '/rates', { currency: 'USD', rate: -5 }, 400, 'INVALID_NUMBER');
  const cats = (await ok('accountant', 'get', '/finance-categories')).rows;
  await fail('accountant', 'post', '/finance/entries', { category_id: cats[0].id, amount: 1000, entry_date: tomorrow }, 400, 'FUTURE_DATE');
  // token ลายเซ็นผิด
  const forged = await request(app).get('/api/products').set('Authorization', `Bearer ${tokens.owner.slice(0, -4)}AAAA`);
  assert.equal(forged.status, 401);
  // ช่างต้องไม่ได้รับราคาในใบงานผ่าน API
  const jobsForTech = await ok('technician', 'get', '/jobs');
  const j = await ok('technician', 'get', `/jobs/${jobsForTech.rows[0].id}`);
  assert.equal(j.order.total_thb, undefined);
  assert.equal(j.order.items[0].unit_price_thb, undefined);
  assert.equal(j.order.items[0].line_total_thb, undefined);
  assert.ok(j.order.items[0].description);
  // อักขระ HTML ถูกเก็บเป็นข้อความธรรมดา (หน้าจอไม่ใช้ v-html)
  const x = await ok('sales', 'post', '/customers', { name: '<script>alert(1)</script>' });
  assert.equal(x.name, '<script>alert(1)</script>');
  // mass assignment: field ที่ไม่อนุญาตต้องถูกทิ้ง
  const c2 = await ok('sales', 'put', `/customers/${x.id}`, { id: 9999, name: 'Plain', createdAt: '2000-01-01' });
  assert.equal(c2.id, x.id);
});

test('audit: รายงานตรงกับฐานข้อมูล (SQL แยก)', async () => {
  const q = async (sql) => (await m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT }))[0];
  const n = (v) => Number(v || 0);
  const st = (v) => Math.round(Number(v || 0) * 100); // ฐานเก็บบาท DECIMAL(18,2) → สตางค์
  const rep = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}`);
  const d = await q('SELECT SUM(revenue_thb) r, SUM(cost_thb) c FROM delivery_items');
  const r = await q('SELECT SUM(amount_thb) r, SUM(cost_thb) c FROM sales_return_items');
  assert.equal(rep.total.revenue, st(d.r) - st(r.r));
  assert.equal(rep.total.cost, st(d.c) - st(r.c));
  assert.equal(rep.total.gross_profit, rep.total.revenue - rep.total.cost);
  // รายวัน / รายเดือน / รายปี ต้องได้ยอดเดียวกัน
  for (const g of ['month', 'year']) {
    const x = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}&group=${g}`);
    assert.equal(x.total.revenue, rep.total.revenue);
  }
  const pl = await ok('owner', 'get', `/reports/profit?from=${today}&to=${today}`);
  assert.equal(pl.revenue, rep.total.revenue);
  const ex = await q("SELECT SUM(amount_thb) s FROM finance_entries WHERE status='posted' AND kind='expense'");
  assert.equal(pl.expenses, st(ex.s));
  // ลูกหนี้ = ยอดค้างของบิลที่ส่งสินค้าแล้ว
  const ar = await ok('owner', 'get', '/finance/receivables');
  const arDb = await q("SELECT SUM(total_thb - returned_thb - paid_thb) s FROM sales_orders WHERE status IN ('partial','delivered') AND total_thb - returned_thb - paid_thb > 0");
  assert.equal(ar.total_thb, st(arDb.s));
  assert.equal(ar.total_thb, ar.rows.reduce((a, x) => a + x.balance_thb, 0));
  // เงินเข้า-ออก
  const cash = await ok('owner', 'get', '/finance/cash-summary');
  const cashDb = await q("SELECT SUM(CASE WHEN direction='in' THEN amount_thb ELSE 0 END) i, SUM(CASE WHEN direction='out' THEN amount_thb ELSE 0 END) o FROM cash_transactions WHERE voided=0");
  assert.equal(cash.in_thb, st(cashDb.i));
  assert.equal(cash.out_thb, st(cashDb.o));
  assert.equal(cash.by_day.reduce((a, x) => a + x.in_thb - x.out_thb, 0), cash.net_thb);
  // สต็อก
  const stock = await ok('owner', 'get', '/reports/stock');
  const stDb = await q('SELECT SUM(l.qty_remaining) qty, SUM(l.qty_remaining * l.unit_cost_thb) v FROM stock_lots l JOIN products p ON p.id = l.product_id AND p.is_active = 1');
  assert.equal(stock.total_qty, n(stDb.qty));
  assert.equal(stock.total_value_thb, st(stDb.v));
  // สินค้าขายดี: ผลรวมรายได้ = รายได้สินค้าในรายงานยอดขาย
  const top = await ok('owner', 'get', `/reports/top-products?from=${today}&to=${today}&limit=200`);
  assert.equal(top.rows.reduce((a, x) => a + x.revenue, 0), rep.total.product_revenue);
  // ผลงานพนักงานขายรวม = รายได้ที่ส่งแล้วทั้งหมด (ก่อนหักคืน)
  const staff = await ok('owner', 'get', `/reports/staff?from=${today}&to=${today}`);
  assert.equal(staff.salespersons.reduce((a, x) => a + x.revenue, 0), st(d.r));
  // การแก้เงินมี audit log และไม่มีรหัสผ่านใน log
  const logs = await q("SELECT COUNT(*) c, SUM(detail LIKE '%password_hash%' OR detail LIKE '%Test@%') leaks FROM audit_logs");
  assert.ok(n(logs.c) > 50);
  assert.equal(n(logs.leaks), 0);
  const voids = await q("SELECT COUNT(*) c FROM audit_logs WHERE action='void'");
  assert.ok(n(voids.c) >= 3);
});

test('ความถูกต้องรวม: stock = movement, เงินในบิล = ledger', async () => {
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const bad = await q(`
    SELECT l.product_id, l.lots, mv.moves FROM
      (SELECT product_id, SUM(qty_remaining) AS lots FROM stock_lots GROUP BY product_id) l
      JOIN (SELECT product_id, SUM(qty) AS moves FROM stock_movements GROUP BY product_id) mv ON mv.product_id = l.product_id
    WHERE l.lots <> mv.moves`);
  assert.deepEqual(bad, [], 'stock lots must equal sum of movements');
  const neg = await q('SELECT id FROM stock_lots WHERE qty_remaining < 0 OR qty_remaining > qty_in');
  assert.deepEqual(neg, []);

  // เงินรับสุทธิจากลูกค้าใน ledger = ยอด paid_thb รวมทุกบิล
  const [{ paid }] = await q('SELECT SUM(paid_thb) AS paid FROM sales_orders');
  const [{ net }] = await q(`
    SELECT SUM(CASE WHEN direction='in' THEN amount_thb ELSE -amount_thb END) AS net
    FROM cash_transactions WHERE voided = 0 AND source IN ('sale','deposit','refund','change')`);
  assert.equal(Number(net), Number(paid));

  // paid_thb ของแต่ละบิล = ผลรวม payment ที่ไม่ void (refund เป็นลบ)
  const diff = await q(`
    SELECT o.id FROM sales_orders o LEFT JOIN (
      SELECT order_id, SUM(CASE WHEN type='refund' THEN -total_thb ELSE total_thb END) AS s FROM payments WHERE status='posted' GROUP BY order_id
    ) p ON p.order_id = o.id WHERE o.paid_thb <> COALESCE(p.s, 0)`);
  assert.deepEqual(diff, []);

  // รายได้ที่รับรู้ของบิลที่ส่งครบ = ยอดบิล
  const rev = await q(`
    SELECT o.id FROM sales_orders o JOIN (SELECT order_id, SUM(revenue_thb) AS r FROM sales_order_items GROUP BY order_id) i ON i.order_id = o.id
    WHERE o.status = 'delivered' AND i.r <> o.total_thb`);
  assert.deepEqual(rev, []);

  // เลขเอกสารไม่ซ้ำและต่อเนื่อง
  const [{ c, mx }] = await q("SELECT COUNT(*) AS c, MAX(CAST(SUBSTRING_INDEX(number,'-',-1) AS UNSIGNED)) AS mx FROM sales_orders");
  assert.equal(Number(c), Number(mx));
});

test('ขายพร้อมกัน 2 รายการ แย่ง stock ชิ้นสุดท้าย → สำเร็จรายการเดียว', async () => {
  assert.equal(await qtyOf(S.wheel.id), 1);
  const body = { items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], payments: cashThb(7000000), deliver_now: true };
  const [a, b] = await Promise.all([call('sales', 'post', '/sales-orders', body), call('manager', 'post', '/sales-orders', body)]);
  const codes = [a.status, b.status].sort();
  assert.deepEqual(codes, [200, 409], JSON.stringify([a.body, b.body]));
  assert.equal(await qtyOf(S.wheel.id), 0);
});

// ---------- 2026-11-15: ข้อมูลจริงของร้าน (PI Turnkeen, Profender, ล้อ AVIRAX) ----------

test('PO มีค่าขนส่งจากผู้ขาย (PI Turnkeen $2,865 + $75): รับ 3 ครั้ง ค่าขนส่งกระจายครบพอดี ไม่ลงเงินสดซ้ำ', async () => {
  const mk = (sku, name) => ok('owner', 'post', '/products', { name, price_retail: 20000000 });
  const rf = await mk('T-2277', 'Bahren Point Ford Ranger T9 Front Bumper');
  const rr = await mk('T-2278', 'Bahren Point Ford Ranger T9 Rear Bumper');
  const hf = await mk('T-2280', 'Bahren Point Hilux Rogue Front Bumper');
  const hr = await mk('T-2281', 'Bahren Point Hilux Rogue Rear Bumper');
  const po = await ok('manager', 'post', '/purchase-orders', {
    supplier_id: S.supUsd.id, currency: 'USD', exchange_rate: 215, is_import: true, shipping_amount: 75,
    items: [{ product_id: rf.id, qty: 1, unit_price: 543 }, { product_id: rr.id, qty: 1, unit_price: 412 },
      { product_id: hf.id, qty: 2, unit_price: 543 }, { product_id: hr.id, qty: 2, unit_price: 412 }],
  });
  assert.equal(po.total_amount, '2940.00', 'ยอด PO = สินค้า 2,865 + ค่าขนส่ง 75');
  assert.equal(po.shipping_amount, '75.00');
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supUsd.id, shipping_amount: -1, items: [{ product_id: rf.id, qty: 1, unit_price: 1 }] }, 400, 'INVALID_NUMBER');
  // พนักงานคลังไม่เห็นค่าขนส่ง (เป็นราคาซื้อ)
  const whView = await ok('warehouse', 'get', `/purchase-orders/${po.id}`);
  assert.equal(whView.shipping_amount, undefined);

  const cashBefore = (await ok('owner', 'get', '/finance/cash-summary')).by_source.find((x) => x.source === 'landed_cost')?.amount_thb || 0;
  // จ่ายเต็มก่อนรับของ (EXW): จ่ายได้ถึง 2,940 แต่ไม่เกิน
  await fail('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 2940.01, exchange_rate: 215 }, 409, 'OVER_PAYMENT');
  await ok('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 2940, exchange_rate: 215, method: 'transfer' });

  const item = (p) => po.items.find((i) => i.product_id === p.id);
  // รับครั้งที่ 1: Ranger หน้า+หลัง = 955 → ค่าขนส่ง 75 × 955 / 2865 = 25.00
  let r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item(rf).id, qty: 1 }, { po_item_id: item(rr).id, qty: 1 }] });
  let gr = r.receipts.at(-1);
  assert.equal(gr.shipping_amount, '25.00');
  assert.equal(gr.shipping_thb, 537500);
  assert.equal(gr.landed_thb, 537500);
  assert.equal(gr.items.reduce((a, i) => a + i.landed_thb, 0), 537500, 'ค่าขนส่งกระจายเข้าล็อตครบทุกสตางค์');
  for (const i of gr.items) assert.equal(i.unit_cost_thb, i.goods_thb + i.landed_thb);
  assert.equal(r.received_amount, '980.00');
  // รับครั้งที่ 2: Hilux หน้า 1 ชิ้น → สะสม 1,498 → round(75 × 1498 / 2865, 2) = 39.21 → ใบนี้ 14.21
  r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item(hf).id, qty: 1 }] });
  assert.equal(r.receipts.at(-1).shipping_amount, '14.21');
  // รับครั้งที่ 3 (ครบ PO): ได้ส่วนที่เหลือ 75 − 39.21 = 35.79
  r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item(hf).id, qty: 1 }, { po_item_id: item(hr).id, qty: 2 }] });
  assert.equal(r.status, 'received');
  assert.equal(r.receipts.at(-1).shipping_amount, '35.79');
  const shipSum = r.receipts.reduce((a, g) => a + Math.round(Number(g.shipping_amount) * 100), 0);
  assert.equal(shipSum, 7500, 'ผลรวมค่าขนส่งทุกใบรับ = 75.00 พอดี');
  assert.equal(r.received_amount, '2940.00');
  assert.equal(r.paid_amount, '2940.00');
  const ap = await ok('accountant', 'get', '/finance/payables');
  assert.ok(!ap.rows.some((x) => x.id === po.id), 'จ่ายครบ เจ้าหนี้ของ PO นี้ = 0');
  const cashAfter = (await ok('owner', 'get', '/finance/cash-summary')).by_source.find((x) => x.source === 'landed_cost')?.amount_thb || 0;
  assert.equal(cashAfter, cashBefore, 'ค่าขนส่งจ่ายผ่าน supplier แล้ว ต้องไม่ลงเงินสดซ้ำ');
});

test('นำเข้าสินค้าจาก Excel: ตรวจทุกแถวก่อน ผิดแถวเดียวไม่บันทึกเลย + ยอดยกมามีต้นทุน', async () => {
  const cats = (await ok('owner', 'get', '/categories')).rows;
  const wheelCat = cats.find((c) => c.name_en === 'Alloy wheels');
  assert.ok(wheelCat.spec_schema.some((s) => s.key === 'cb'), 'หมวดล้อมีช่อง CB');
  const rows = [
    { name: 'AVIRAX AX066(YA061) 20x9.5 6x139.7 ET0 CB106 CANDY BLACK', category: 'Alloy wheels', brand: 'AVIRAX', model: 'AX066(YA061)',
      unit: 'ວົງ', specs: { diameter: '20', width: '9.5', pcd: '6x139.7', offset: '0', cb: '106', color: 'CANDY BLACK' },
      price_retail: '45,000', opening_qty: '8', opening_cost: '30,000' },
    { name: 'PROFENDER MONOTUBE 2.0 Toyota Revo — คู่หน้า', category: 'ລະບົບຊ່ວງລຸ່ມ', brand: 'PROFENDER', model: 'MONOTUBE 2.0',
      unit: 'ຄູ່', specs: { fitment: 'Toyota Revo', position: 'คู่หน้า' }, price_retail: 60000, opening_qty: 2, opening_cost: 40000 },
    { name: 'PROFENDER MONOTUBE 2.0 Toyota Revo — คู่หลัง', category: 'ระบบช่วงล่าง', brand: 'Profender', model: 'MONOTUBE 2.0',
      unit: 'ຄູ່', specs: { fitment: 'Toyota Revo', position: 'คู่หลัง' }, price_retail: 60000, opening_qty: 3, opening_cost: 40000 },
  ];
  const countBefore = (await ok('owner', 'get', `/products?${new URLSearchParams({ limit: 1 })}`)).count;

  // แถวผิด: ไม่มีต้นทุนยอดยกมา, หมวดไม่รู้จัก, SKU ซ้ำในไฟล์, SKU มีในระบบแล้ว, ราคามีทศนิยม
  const badRes = await ok('owner', 'post', '/products/import', { rows: [
    ...rows,
    { name: 'no cost', opening_qty: 1 },
    { name: 'bad cat', category: 'ບໍ່ມີ' },
    { sku: 'TK-ZZZ-000001', name: 'unknown sku' },
    { sku: S.wheel.sku, name: 'exists' },
    { name: 'float', price_retail: '10.555' },
  ] });
  assert.equal(badRes.ok, false);
  const codes = badRes.errors.map((e) => `${e.row}:${e.field}:${e.code}`);
  for (const c of ['4:opening_cost:REQUIRED', '5:category:UNKNOWN_CATEGORY', '6:sku:SKU_NOT_FOUND', '7:sku:SKU_EXISTS', '8:price_retail:INVALID_NUMBER']) {
    assert.ok(codes.includes(c), `missing error ${c} in ${codes}`);
  }
  assert.equal((await ok('owner', 'get', `/products?${new URLSearchParams({ limit: 1 })}`)).count, countBefore, 'มี error ต้องไม่บันทึกอะไรเลย');

  // พนักงานคลังนำเข้าสินค้าได้ แต่ใส่ยอดยกมา (มีต้นทุน) ไม่ได้
  const wh = await ok('warehouse', 'post', '/products/import', { rows: [rows[0]] });
  assert.equal(wh.ok, false);
  assert.ok(wh.errors.some((e) => e.code === 'FORBIDDEN'));
  await fail('sales', 'post', '/products/import', { rows }, 403);

  // ตรวจอย่างเดียว
  const dry = await ok('owner', 'post', '/products/import', { rows, dry_run: true });
  assert.equal(dry.ok, true);
  assert.deepEqual([dry.summary.create, dry.summary.opening_qty, dry.summary.opening_value_thb], [3, 13, 8 * 3000000 + 5 * 4000000]);
  assert.deepEqual(dry.summary.new_brands.map((b) => b.toLowerCase()).sort(), ['avirax', 'profender']);
  assert.equal((await ok('owner', 'get', `/products?${new URLSearchParams({ limit: 1 })}`)).count, countBefore);

  const res = await ok('owner', 'post', '/products/import', { rows });
  assert.equal(res.ok, true);
  assert.match(res.adjustment.number, /^OPN-/);
  const find = async (name) => (await ok('owner', 'get', `/products?${new URLSearchParams({ q: name })}`)).rows.find((p) => p.name === name);
  S.avx = await find(rows[0].name);
  S.pfF = await find(rows[1].name);
  S.pfR = await find(rows[2].name);
  assert.match(S.avx.sku, /^TK-WHL-/);
  assert.match(S.pfF.sku, /^TK-SUS-/);
  assert.equal(S.avx.stock_qty, 8);
  assert.equal(S.avx.price_retail, 4500000);
  assert.equal(S.avx.cost_price, 3000000);
  assert.equal(S.avx.specs.cb, '106');
  assert.equal(S.pfF.brand.id, S.pfR.brand.id, 'ยี่ห้อพิมพ์ต่างตัวพิมพ์ ใช้ยี่ห้อเดียวกัน');
  const lots = await m.StockLot.findAll({ where: { product_id: S.avx.id } });
  assert.deepEqual(lots.map((l) => [l.qty_in, l.unit_cost_thb]), [[8, 3000000]]);

  // นำเข้าซ้ำพร้อมยอดยกมา สินค้าที่มี stock แล้วไม่ได้ (กันยอดซ้ำ)
  const again = await ok('owner', 'post', '/products/import', { rows: [{ ...rows[0], sku: S.avx.sku }], update_existing: true });
  assert.equal(again.ok, false);
  assert.ok(again.errors.some((e) => e.code === 'HAS_STOCK_HISTORY'));
  // แก้ราคาโดยไม่ใส่ยอดยกมาได้
  const upd = await ok('owner', 'post', '/products/import', { rows: [{ sku: S.avx.sku, name: rows[0].name, price_retail: 46000 }], update_existing: true });
  assert.equal(upd.summary.update, 1);
  assert.equal((await find(rows[0].name)).price_retail, 4600000);
  assert.equal((await find(rows[0].name)).specs.cb, '106', 'แก้ราคาแล้วสเปกเดิมไม่หาย');
});

test('ค้นสินค้าด้วยหลายคำ + สเปก + ยี่ห้อ', async () => {
  const names = async (q) => (await ok('sales', 'get', `/products?${new URLSearchParams({ q })}`)).rows.map((p) => p.sku);
  assert.deepEqual(await names('avirax 6x139.7'), [S.avx.sku]);
  assert.deepEqual(await names('CB106'), [S.avx.sku]);
  assert.ok((await names('106 candy')).includes(S.avx.sku));
  assert.deepEqual((await names('profender revo')).sort(), [S.pfF.sku, S.pfR.sku].sort());
  assert.deepEqual(await names('revo คู่หลัง'), [S.pfR.sku]);
});

test('ชุดสินค้า: ขายโช้คทั้งชุด / ล้อ 4 วง ราคาชุด = ผลรวมราคาสินค้า stock ตัดรายตัว', async () => {
  await fail('sales', 'post', '/product-sets', { name: 'x', items: [{ product_id: S.pfF.id, qty: 1 }] }, 403);
  await fail('owner', 'post', '/product-sets', { name: 'dup', items: [{ product_id: S.pfF.id, qty: 1 }, { product_id: S.pfF.id, qty: 1 }] }, 400, 'DUPLICATE_ITEM');
  await fail('owner', 'post', '/product-sets', { name: 'empty', items: [] }, 400, 'NO_ITEMS');
  const shock = await ok('owner', 'post', '/product-sets', {
    name: 'PROFENDER MONOTUBE 2.0 Toyota Revo — ทั้งชุด', items: [{ product_id: S.pfF.id, qty: 1 }, { product_id: S.pfR.id, qty: 1 }],
  });
  assert.match(shock.code, /^SET-/);
  assert.equal(shock.available, 2, 'คู่หน้า 2 คู่หลัง 3 → ได้ 2 ชุด');
  const wheels = await ok('owner', 'post', '/product-sets', { name: 'AVIRAX AX066 20" ชุด 4 วง', items: [{ product_id: S.avx.id, qty: 4 }] });
  assert.equal(wheels.available, 2);
  const list = await ok('sales', 'get', `/product-sets?${new URLSearchParams({ active: 1, q: 'revo' })}`);
  assert.equal(list.rows[0].items[0].product.cost_price, undefined, 'ไม่ส่งต้นทุน');

  // หน้าขายส่งรายการของชุดเป็นรายการปกติ → server คิดราคาเองตามระดับลูกค้า
  const o = await ok('sales', 'post', '/sales-orders', {
    items: shock.items.map((i) => ({ item_type: 'product', product_id: i.product_id, qty: i.qty })), payments: cashThb(12000000), deliver_now: true,
  });
  assert.equal(o.total_thb, 12000000);
  assert.equal(o.status, 'delivered');
  assert.equal((await ok('sales', 'get', `/product-sets/${shock.id}`)).available, 1);
  const full = await ok('owner', 'get', `/sales-orders/${o.id}`);
  assert.equal(full.items.reduce((a, i) => a + i.cost_thb, 0), 8000000, 'ต้นทุนจากล็อตยอดยกมา 4,000,000 × 2');

  await ok('owner', 'put', `/product-sets/${wheels.id}`, { is_active: false });
  assert.equal((await ok('sales', 'get', `/product-sets?${new URLSearchParams({ active: 1, q: 'AVIRAX' })}`)).count, 0);
});

test('ความถูกต้องรวมหลังนำเข้าและขายชุด: stock = movement', async () => {
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const bad = await q(`
    SELECT l.product_id FROM
      (SELECT product_id, SUM(qty_remaining) AS lots FROM stock_lots GROUP BY product_id) l
      JOIN (SELECT product_id, SUM(qty) AS moves FROM stock_movements GROUP BY product_id) mv ON mv.product_id = l.product_id
    WHERE l.lots <> mv.moves`);
  assert.deepEqual(bad, []);
  // ใบรับทุกใบ: landed_thb = ค่าขนส่ง + ค่าใช้จ่ายนำเข้า และกระจายเข้ารายการครบ
  const gr = await q(`
    SELECT g.id FROM goods_receipts g
      LEFT JOIN (SELECT receipt_id, SUM(amount_thb) s FROM landed_costs GROUP BY receipt_id) lc ON lc.receipt_id = g.id
      JOIN (SELECT receipt_id, SUM(landed_thb) s FROM goods_receipt_items GROUP BY receipt_id) gi ON gi.receipt_id = g.id
    WHERE g.landed_thb <> g.shipping_thb + g.charge_thb + COALESCE(lc.s, 0) OR gi.s <> g.landed_thb`);
  assert.deepEqual(gr, []);
  // เจ้าหนี้: received_amount ของ PO = มูลค่าสินค้าที่รับ − คืน + ค่าขนส่งที่กระจายแล้ว
  const po = await q(`
    SELECT p.id FROM purchase_orders p
      JOIN (SELECT po_id, SUM(unit_price * (received_qty - returned_qty)) s FROM purchase_order_items GROUP BY po_id) i ON i.po_id = p.id
      LEFT JOIN (SELECT po_id, SUM(shipping_amount + charge_amount) s FROM goods_receipts GROUP BY po_id) g ON g.po_id = p.id
    WHERE p.received_amount <> i.s + COALESCE(g.s, 0)`);
  assert.deepEqual(po, []);
});

// ---------- 2026-11-15: สกุลฐาน THB (กฎ E1–E13) ----------

test('THB เป็นฐาน: ราคาบาทเก็บเป็น DECIMAL บาท, เรตเก็บประวัติ (ใคร เมื่อไร เดิม→ใหม่), สิทธิ์', async () => {
  await ok('owner', 'post', '/products/import', { rows: [{ name: 'Profender THB test', price_retail: '5700', price_dealer: '5000', opening_qty: '20', opening_cost: '2000' }] });
  const p = (await ok('sales', 'get', `/products?${new URLSearchParams({ q: 'Profender THB test' })}`)).rows[0];
  assert.deepEqual([p.price_retail, p.price_dealer, p.price_wholesale], [570000, 500000, 0]);
  assert.equal(p.price_currency, undefined, 'ไม่มีราคาสกุลอื่นรายสินค้าแล้ว');
  S.thb = p;
  const [raw] = await m.sequelize.query('SELECT price_retail FROM products WHERE id = ?', { replacements: [p.id], type: m.sequelize.QueryTypes.SELECT });
  assert.equal(String(raw.price_retail), '5700.00', 'ฐานเก็บบาท ทศนิยม 2 ตำแหน่ง');

  // เปลี่ยนเรต USD เป็นค่าจริง 33.50 → แถวใหม่ เก็บค่าเดิม ผู้แก้ หมายเหตุ
  await ok('owner', 'post', '/rates', { currency: 'USD', rate: '33.50', note: 'bank rate' });
  const hist = await ok('accountant', 'get', '/rates?currency=USD');
  assert.ok(hist.length >= 2);
  assert.deepEqual([hist[0].rate, hist[0].prev_rate, hist[0].note, hist[0].user.full_name], ['33.500000', '215.000000', 'bank rate', 'Owner']);
  assert.equal(hist[1].rate, '215.000000', 'แถวเก่ายังอยู่');
  const log = await m.AuditLog.findOne({ where: { action: 'set_rate' }, order: [['id', 'DESC']] });
  assert.deepEqual([log.detail.old, log.detail.new], ['215', '33.5']);
  await fail('owner', 'put', `/rates/${hist[0].id}`, { rate: 1 }, 404);
  await fail('owner', 'delete', `/rates/${hist[0].id}`, null, 404);

  const meta = await ok('sales', 'get', '/meta');
  assert.deepEqual([meta.rates.THB, meta.rates.LAK, meta.rates.USD], ['1', '600', '33.5']);
  assert.deepEqual(meta.currencies.map((c) => c.code), ['THB', 'LAK', 'USD']);
  assert.deepEqual(meta.methods, ['cash', 'transfer']);
  // ขั้นปัด: พนักงานขายแก้ไม่ได้, ปิด THB ไม่ได้, กีบต้องเป็นจำนวนเต็ม
  await fail('sales', 'put', '/currencies/LAK', { change_step: 500 }, 403);
  await fail('owner', 'put', '/currencies/THB', { is_active: false }, 400, 'INVALID_VALUE');
  await fail('owner', 'put', '/currencies/LAK', { change_step: '500.5' }, 400, 'INVALID_NUMBER');
});

test('รับเงินหลายสกุล + ทอน (บิล 5,700 บาท · 1 THB = 600 LAK · 1 USD = 33.50 THB)', async () => {
  const sale = (payments, extra = {}) => ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }], deliver_now: true, payments, ...extra });
  const lines = (o) => o.payments[0].lines.map((l) => [l.method, l.currency, Number(l.amount), l.amount_thb]);

  // บาท 6,000 ทอน 300 บาท
  let o = await sale([{ method: 'cash', currency: 'THB', amount: 6000 }], { change_currency: 'THB' });
  assert.equal(o.paid_thb, 570000);
  assert.deepEqual(lines(o), [['cash', 'THB', 6000, 600000], ['cash', 'THB', -300, -30000]]);
  assert.equal(o.payments[0].rounding_thb, 0);

  // กีบ 3,500,000 (= 5,833.33) ทอน 80,000 กีบ
  o = await sale([{ method: 'cash', currency: 'LAK', amount: 3500000 }]);
  assert.deepEqual(lines(o), [['cash', 'LAK', 3500000, 583333], ['cash', 'LAK', -80000, -13333]]);
  assert.equal(o.payments[0].rounding_thb, 0);
  S.lakOrder = o;

  // ดอลลาร์ 200 (= 6,700) ทอนเป็นดอลลาร์ 29 (971.50) ที่เหลือ 28.50 บาท ทอนกีบ 17,000 (28.33) เศษ 0.17 ไม่ทอน
  o = await sale([{ method: 'cash', currency: 'USD', amount: 200 }], { change_currency: 'USD' });
  assert.deepEqual(lines(o), [['cash', 'USD', 200, 670000], ['cash', 'USD', -29, -97150], ['cash', 'LAK', -17000, -2833]]);
  assert.equal(o.payments[0].rounding_thb, 17);
  assert.equal(o.paid_thb, 570000);

  // โอน USD ตามยอดที่ต้องจ่าย 170.15 (ปัดขึ้น) = 5,700.025 → 5,700.03 เศษ 0.03 ไม่ทอน
  o = await sale([{ method: 'transfer', currency: 'USD', amount: '170.15', received: true }]);
  assert.deepEqual(lines(o), [['transfer', 'USD', 170.15, 570003]]);
  assert.equal(o.payments[0].rounding_thb, 3);

  // แบ่งจ่าย: บาท 2,000 + โอนกีบ 2,220,000 (= 3,700) พอดี
  o = await sale([{ method: 'cash', currency: 'THB', amount: 2000 }, { method: 'transfer', currency: 'LAK', amount: 2220000, received: true }]);
  assert.deepEqual(lines(o), [['cash', 'THB', 2000, 200000], ['transfer', 'LAK', 2220000, 370000]]);

  // แบ่งจ่าย กีบ + ดอลลาร์: กีบ 1,200,000 (= 2,000) + $110.45 (= 3,700.075 → 3,700.08) เกิน 0.08 บาท ทอนไม่ได้ = เศษ 8 สตางค์
  o = await sale([{ method: 'cash', currency: 'LAK', amount: 1200000 }, { method: 'cash', currency: 'USD', amount: '110.45' }]);
  assert.deepEqual(lines(o), [['cash', 'LAK', 1200000, 200000], ['cash', 'USD', 110.45, 370008]]);
  assert.equal(o.payments[0].rounding_thb, 8);
  assert.equal(o.paid_thb, 570000);

  // QR = โอน (E15): ส่ง qr มาบันทึกเป็น transfer เข้าบัญชีธนาคาร · บัตรไม่รับ · โอนเกินโดยไม่มีเงินสดให้ทอนไม่ได้ · กีบมีทศนิยมไม่ได้ · จ่ายไม่พอส่งของไม่ได้
  o = await sale([{ method: 'qr', currency: 'LAK', amount: 3420000, received: true }]);
  assert.equal(o.payments[0].lines[0].method, 'transfer');
  assert.equal((await m.CashTransaction.findOne({ where: { ref_type: 'payment', ref_id: o.payments[0].id } })).account_id, (await m.FinancialAccount.findOne({ where: { type: 'bank', currency: 'LAK', is_default: true } })).id);
  const body = (payments) => ({ items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }], deliver_now: true, payments });
  await fail('sales', 'post', '/sales-orders', body([{ method: 'card', currency: 'LAK', amount: 3420000 }]), 400, 'INVALID_VALUE');
  await fail('sales', 'post', '/sales-orders', body([{ method: 'transfer', currency: 'LAK', amount: 3421000, received: true }]), 409, 'OVER_PAYMENT');
  // กฎ D39: โอน/QR ที่ไม่ได้ยืนยันว่าเงินเข้า → ปฏิเสธทั้งบิล (rollback ไม่มีบิล/สต็อก/เงินค้าง) · เงินสดไม่ต้องยืนยัน
  const soBefore = await m.SalesOrder.count(); const cashBefore = await m.CashTransaction.count();
  await fail('sales', 'post', '/sales-orders', body([{ method: 'transfer', currency: 'LAK', amount: 3420000 }]), 400, 'TRANSFER_NOT_CONFIRMED');
  await fail('sales', 'post', '/sales-orders', body([{ method: 'qr', currency: 'LAK', amount: 3420000, received: 'true' }]), 400, 'TRANSFER_NOT_CONFIRMED');
  await fail('sales', 'post', '/sales-orders', body([{ method: 'cash', currency: 'LAK', amount: 2000000 }, { method: 'transfer', currency: 'LAK', amount: 1420000, received: false }]), 400, 'TRANSFER_NOT_CONFIRMED');
  assert.equal(await m.SalesOrder.count(), soBefore);
  assert.equal(await m.CashTransaction.count(), cashBefore);
  await fail('sales', 'post', '/sales-orders', { ...body(cashThb(600000)), change_currency: 'EUR' }, 400, 'INVALID_VALUE');
  await fail('sales', 'post', '/sales-orders', body([{ method: 'cash', currency: 'LAK', amount: '3420000.5' }]), 400, 'INVALID_NUMBER');
  await fail('sales', 'post', '/sales-orders', body([{ method: 'cash', currency: 'LAK', amount: 3419000 }]), 409, 'PAYMENT_REQUIRED');

  // ledger เงินลูกค้าสุทธิ = paid ทุกบิล + เศษที่ไม่ทอน; ทุกใบรับเงิน ผลรวมบรรทัด = ยอดตัดบิล + เศษ
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const [{ paid }] = await q('SELECT SUM(paid_thb) AS paid FROM sales_orders');
  const [{ rnd }] = await q("SELECT COALESCE(SUM(rounding_thb),0) AS rnd FROM payments WHERE status='posted'");
  const [{ net }] = await q(`SELECT SUM(CASE WHEN direction='in' THEN amount_thb ELSE -amount_thb END) AS net
    FROM cash_transactions WHERE voided = 0 AND source IN ('sale','deposit','refund','change')`);
  assert.equal(Number(net).toFixed(2), (Number(paid) + Number(rnd)).toFixed(2));
  const bad = await q(`SELECT p.id FROM payments p JOIN (SELECT payment_id, SUM(amount_thb) s FROM payment_lines GROUP BY payment_id) l ON l.payment_id = p.id
    WHERE p.type <> 'refund' AND l.s <> p.total_thb + p.rounding_thb`);
  assert.deepEqual(bad, []);
  // ทุกบรรทัดสกุลอื่นมีแถวเรตอ้างอิง
  const noRate = await q("SELECT id FROM payment_lines WHERE currency <> 'THB' AND rate_id IS NULL");
  assert.deepEqual(noRate, []);
});

test('เปลี่ยนเรตแล้วบิลเก่าไม่เปลี่ยน, client_ref กันรับซ้ำ, คืนเงินตามสกุลที่จ่าย, ปิดรับสกุล', async () => {
  await ok('accountant', 'post', '/rates', { currency: 'LAK', rate: 610 });
  const old = await ok('owner', 'get', `/sales-orders/${S.lakOrder.id}`);
  const ln = old.payments[0].lines[0];
  assert.deepEqual([ln.currency, Number(ln.amount), ln.exchange_rate, ln.amount_thb, old.paid_thb], ['LAK', 3500000, '600.000000', 583333, 570000]);
  assert.ok(ln.rate_id);
  assert.equal(old.deliveries[0].rate_lak, '600.000000');

  // บิลใหม่ใช้ 610: 5,700 บาท = 3,477,000 กีบ
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }], deliver_now: true, payments: [{ method: 'cash', currency: 'LAK', amount: 3477000 }] });
  assert.deepEqual([o.payments[0].lines[0].amount_thb, o.payments[0].lines[0].exchange_rate], [570000, '610.000000']);
  assert.deepEqual([o.deliveries[0].rate_lak, o.deliveries[0].rate_usd], ['610.000000', '33.500000']);

  // client_ref: ส่งซ้ำได้บิลเดิม (กดซ้ำ / เน็ตหลุดแล้วส่งใหม่) ทั้งแบบต่อกันและพร้อมกัน
  const req = { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }], deliver_now: true, payments: cashThb(570000) };
  const before = (await ok('owner', 'get', '/sales-orders')).count;
  const qty0 = await qtyOf(S.thb.id);
  const a = await ok('sales', 'post', '/sales-orders', { ...req, client_ref: `pos-a-${Date.now()}` });
  const b = await ok('sales', 'post', '/sales-orders', { ...req, client_ref: a.payments[0].client_ref });
  assert.equal(a.id, b.id);
  const ref2 = `pos-b-${Date.now()}`;
  const [x, y] = await Promise.all([call('sales', 'post', '/sales-orders', { ...req, client_ref: ref2 }), call('manager', 'post', '/sales-orders', { ...req, client_ref: ref2 })]);
  assert.deepEqual([x.status, y.status], [200, 200], JSON.stringify([x.body, y.body]));
  assert.equal(x.body.id, y.body.id);
  assert.equal((await ok('owner', 'get', '/sales-orders')).count, before + 2);
  assert.equal(await qtyOf(S.thb.id), qty0 - 2, 'ตัด stock ครั้งเดียวต่อ client_ref');

  const open = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }] });
  const pref = `pay-${Date.now()}`;
  const p1 = await ok('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: cashThb(100000), client_ref: pref });
  const p2 = await ok('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: cashThb(100000), client_ref: pref });
  assert.equal(p1.payment_id, p2.payment_id);
  assert.equal(p2.order.paid_thb, 100000);
  const other = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }] });
  await fail('sales', 'post', `/sales-orders/${other.id}/pay`, { lines: cashThb(100000), client_ref: pref }, 409, 'DUPLICATE_REF');
  await fail('sales', 'post', `/sales-orders/${other.id}/pay`, { lines: cashThb(100000), client_ref: 'bad ref!' }, 400, 'INVALID_VALUE');

  // ยกเลิกมัดจำ คืนเป็นกีบตามที่ลูกค้าขอ: 1,000 บาท × 610 = 610,000 กีบ
  const c = await ok('sales', 'post', `/sales-orders/${open.id}/cancel`, { refund_method: 'cash', refund_currency: 'LAK' });
  const rf = c.payments.find((p) => p.type === 'refund').lines[0];
  assert.deepEqual([rf.currency, Number(rf.amount), rf.amount_thb, rf.exchange_rate], ['LAK', -610000, -100000, '610.000000']);
  // คืนสินค้า: ค่าเริ่มต้นคืนเป็นสกุลที่จ่ายมา (กีบ) ด้วยเรตวันนี้ 5,700 × 610 = 3,477,000
  const r = await ok('sales', 'post', `/sales-orders/${S.lakOrder.id}/return`, { items: [{ order_item_id: old.items[0].id, qty: 1 }], refund_method: 'cash' });
  const rf2 = r.payments.find((p) => p.type === 'refund').lines[0];
  assert.deepEqual([rf2.currency, Number(rf2.amount), rf2.amount_thb], ['LAK', -3477000, -570000]);
  assert.equal(r.returns[0].rate_lak, '610.000000');

  // ปิดรับดอลลาร์ชั่วคราว
  await ok('owner', 'put', '/currencies/USD', { is_active: false });
  await fail('sales', 'post', `/sales-orders/${other.id}/pay`, { lines: [{ method: 'cash', currency: 'USD', amount: 200 }] }, 409, 'CURRENCY_INACTIVE');
  await ok('owner', 'put', '/currencies/USD', { is_active: true });
  await ok('sales', 'post', `/sales-orders/${other.id}/cancel`, {});
});

test('รายงานกำไร THB / LAK / USD ด้วยเรตของเอกสาร, ค่าใช้จ่ายกีบตรงยอดจริง, เงินสดแยกสกุล', async () => {
  const cats = (await ok('accountant', 'get', '/finance-categories')).rows;
  const wage = cats.find((c) => c.kind === 'expense');
  await ok('accountant', 'post', '/finance/entries', { category_id: wage.id, currency: 'LAK', amount: 15000000, note: 'wages' });
  const get = (cur) => ok('owner', 'get', `/reports/profit?from=${today}&to=${today}${cur ? `&currency=${cur}` : ''}`);
  const [thb, lak, usd] = [await get(), await get('LAK'), await get('USD')];
  await fail('owner', 'get', `/reports/profit?currency=EUR`, null, 400, 'INVALID_VALUE');
  assert.deepEqual([thb.currency, lak.currency, usd.currency], ['THB', 'LAK', 'USD']);
  assert.equal(lak.missing_rate + usd.missing_rate, 0);
  // แนวโน้ม (trend) รวมทุกช่อง = ยอดรวมของงบ ทุกสกุล
  for (const r of [thb, lak, usd]) {
    assert.equal(r.trend_group, 'day');
    for (const k of ['revenue', 'cost', 'gross_profit', 'expenses', 'net_profit']) assert.equal(r.trend.reduce((a, x) => a + x[k], 0), r[k], `${r.currency} ${k}`);
    assert.equal(r.trend.reduce((a, x) => a + x.other_income, 0), r.other_income + r.forfeited_deposits);
  }
  // ค่าเช่า 5,000 บาท (เรต 600) = 3,000,000 กีบ + ค่าแรง 15,000,000 กีบ (ยอดจริง ไม่ผ่านการปัดบาท)
  assert.equal(lak.expenses, 18000000);
  assert.equal(thb.expenses, 500000 + 2459016); // 15,000,000 ÷ 610 = 24,590.16
  const wageRow = thb.by_currency.find((r) => r.kind === 'expense' && r.currency === 'LAK');
  assert.deepEqual([wageRow.amount, wageRow.amount_thb], ['15000000.00', 2459016]);
  // รายได้เป็นกีบ = Σ ยอดบาท × เรตกีบของใบส่งของแต่ละใบ − คืน (เรตเก่าไม่ถูกแทนด้วยเรตวันนี้)
  const q = async (sql) => (await m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT }))[0];
  const d = await q('SELECT ROUND(SUM(di.revenue_thb * d.rate_lak)) r, SUM(d.rate_lak = 600) old600 FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id');
  const rr = await q('SELECT ROUND(SUM(ri.amount_thb * r.rate_lak)) r FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id');
  assert.equal(lak.revenue, Number(d.r) - Number(rr.r));
  assert.ok(Number(d.old600) > 0);
  assert.equal(thb.net_profit, thb.gross_profit + thb.other_income - thb.expenses);
  assert.equal(usd.net_profit, usd.gross_profit + usd.other_income - usd.expenses);

  // เงินสดแยกสกุล: ยอดจริงต่อสกุล + ส่วนต่างจากเรต = มูลค่าตามเรตวันนี้ − ยอดบาทที่บันทึก
  const cash = await ok('owner', 'get', '/finance/cash-summary');
  const lakCash = cash.by_currency.find((x) => x.currency === 'LAK');
  const net = await q("SELECT SUM(CASE WHEN direction='in' THEN amount ELSE -amount END) a FROM cash_transactions WHERE voided = 0 AND currency = 'LAK'");
  assert.equal(lakCash.net_amount, Number(net.a).toFixed(2));
  assert.equal(lakCash.rate, '610');
  assert.equal(lakCash.fx_diff_thb, lakCash.value_thb - lakCash.booked_thb);
  assert.notEqual(lakCash.fx_diff_thb, 0, 'มีเงินกีบที่รับตอนเรต 600');
  assert.equal(cash.fx_diff_thb, cash.by_currency.reduce((a, x) => a + (x.fx_diff_thb || 0), 0));
});

test('บัญชีเงินแยกสกุล: ทุกรายการมีบัญชี, ยอดคงเหลือ = ยอดยกมา + เข้า − ออก, เลือกบัญชีตอนรับเงิน, สิทธิ์', async () => {
  const q = async (sql) => (await m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT }));
  // ทุกแถว ledger ผูกบัญชีที่สกุลตรงและประเภทตรงช่องทาง
  const [bad1] = await q(`SELECT COUNT(*) n FROM cash_transactions ct LEFT JOIN financial_accounts a ON a.id = ct.account_id
    WHERE a.id IS NULL OR a.currency <> ct.currency OR a.type <> IF(ct.method = 'cash', 'cash', 'bank')`);
  assert.equal(Number(bad1.n), 0);

  const acc = await ok('accountant', 'get', '/finance/accounts');
  assert.deepEqual(acc.rows.map((a) => a.code).sort(), ['BANK-LAK', 'BANK-THB', 'BANK-USD', 'CASH-LAK', 'CASH-THB', 'CASH-USD']);
  // ยอด = ยอดยกมา + Σ เข้า − Σ ออก (คิดใน SQL เป็น DECIMAL ไม่ผ่าน float)
  const sums = await q(`SELECT a.id AS account_id, a.opening_balance + COALESCE(SUM(CASE WHEN ct.direction='in' THEN ct.amount ELSE -ct.amount END), 0) AS net
    FROM financial_accounts a LEFT JOIN cash_transactions ct ON ct.account_id = a.id AND ct.voided = 0 GROUP BY a.id, a.opening_balance`);
  for (const a of acc.rows) {
    const s = sums.find((x) => x.account_id === a.id);
    assert.equal(a.balance, String(s.net), a.code);
  }
  const lak = acc.by_currency.find((x) => x.currency === 'LAK');
  assert.equal(Number(lak.total), Number(lak.cash) + Number(lak.bank));
  assert.equal(lak.value_thb, Math.round((Number(lak.total) / 610) * 100));
  S.acc = Object.fromEntries(acc.rows.map((a) => [a.code, a]));

  // สิทธิ์: พนักงานขายเห็นรายชื่อบัญชี (ไม่มียอด) แต่ไม่เห็นยอดและสร้าง/โอนไม่ได้ · ช่างไม่เห็นเลย
  const opts = await ok('sales', 'get', '/finance/accounts/options');
  assert.equal(opts.length, 6);
  assert.equal(opts[0].balance, undefined);
  await fail('sales', 'get', '/finance/accounts', null, 403);
  await fail('technician', 'get', '/finance/accounts/options', null, 403);
  await fail('sales', 'post', '/finance/accounts', { code: 'X1', name: 'x', type: 'bank', currency: 'THB' }, 403);
  await fail('sales', 'post', '/finance/transfers', {}, 403);

  // บัญชีธนาคารที่สอง (BCEL บาท) ยอดยกมา 0 · บัญชีเงินสดสำรองยอดยกมา 500 บาท
  const bcel = await ok('accountant', 'post', '/finance/accounts', { code: 'bcel-thb', name: 'BCEL THB', type: 'bank', currency: 'THB', bank_name: 'BCEL', account_no: '010-12-00-1234' });
  await fail('accountant', 'post', '/finance/accounts', { code: 'BCEL-THB', name: 'dup', type: 'bank', currency: 'THB' }, 409, 'DUPLICATE_CODE');
  await fail('accountant', 'post', '/finance/accounts', { code: 'L1', name: 'x', type: 'cash', currency: 'LAK', opening_balance: '100.50' }, 400, 'INVALID_NUMBER');
  const spare = await ok('accountant', 'post', '/finance/accounts', { code: 'CASH-THB-2', name: 'Drawer 2', type: 'cash', currency: 'THB', opening_balance: '500', opening_date: today });
  const list2 = await ok('accountant', 'get', '/finance/accounts');
  assert.equal(list2.rows.find((a) => a.id === spare.id).balance, '500.00');
  assert.equal(list2.rows.find((a) => a.id === bcel.id).code, 'BCEL-THB');

  // รับโอนเข้าบัญชีที่เลือก / บัญชีไม่ตรงช่องทางหรือสกุล / บัญชีปิด
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }] });
  await fail('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'cash', currency: 'THB', amount: '100.00', account_id: bcel.id }] }, 400, 'ACCOUNT_MISMATCH');
  await fail('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'transfer', currency: 'LAK', amount: 61000, account_id: bcel.id, received: true }] }, 400, 'ACCOUNT_MISMATCH');
  await fail('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'transfer', currency: 'THB', amount: '5700.00', account_id: bcel.id }] }, 400, 'TRANSFER_NOT_CONFIRMED');
  await ok('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'transfer', currency: 'THB', amount: '5700.00', account_id: bcel.id, received: true }] });
  const st = await ok('accountant', 'get', `/finance/accounts/${bcel.id}/statement`);
  assert.deepEqual([st.opening, st.in_amount, st.closing, st.rows.length, st.rows[0].balance], ['0.00', '5700.00', '5700.00', 1, '5700.00']);
  await ok('accountant', 'put', `/finance/accounts/${spare.id}`, { is_active: false });
  const o2 = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }] });
  await fail('sales', 'post', `/sales-orders/${o2.id}/pay`, { lines: [{ method: 'cash', currency: 'THB', amount: '100.00', account_id: spare.id }] }, 409, 'ACCOUNT_INACTIVE');

  // บัญชีตั้งต้น: ตั้ง BCEL เป็นค่าเริ่มต้น → โอนเข้าไม่ระบุบัญชีจะเข้า BCEL · ปิดบัญชีตั้งต้นไม่ได้ · ประเภท/สกุลแก้ไม่ได้
  await ok('accountant', 'put', `/finance/accounts/${bcel.id}`, { is_default: true });
  assert.equal((await ok('accountant', 'get', '/finance/accounts')).rows.find((a) => a.code === 'BANK-THB').is_default, false);
  await fail('accountant', 'put', `/finance/accounts/${bcel.id}`, { is_active: false }, 409, 'ACCOUNT_IS_DEFAULT');
  await fail('accountant', 'put', `/finance/accounts/${bcel.id}`, { currency: 'LAK' }, 409, 'ACCOUNT_LOCKED_FIELDS');
  await ok('sales', 'post', `/sales-orders/${o2.id}/pay`, { lines: [{ method: 'transfer', currency: 'THB', amount: '100.00', received: true }] });
  assert.equal((await ok('accountant', 'get', `/finance/accounts/${bcel.id}/statement`)).closing, '5800.00');
  await ok('accountant', 'put', `/finance/accounts/${S.acc['BANK-THB'].id}`, { is_default: true });
  // คืนเงินออกจากบัญชีที่เลือก
  await ok('sales', 'post', `/sales-orders/${o2.id}/cancel`, { refund_method: 'transfer', refund_currency: 'THB', refund_account_id: bcel.id });
  assert.equal((await ok('accountant', 'get', `/finance/accounts/${bcel.id}/statement`)).closing, '5700.00');

  // จ่ายค่าใช้จ่ายจากบัญชีที่เลือก
  const cats = await ok('accountant', 'get', '/finance-categories');
  const rent = (cats.rows || cats).find((c) => c.kind === 'expense');
  await ok('accountant', 'post', '/finance/entries', { category_id: rent.id, method: 'transfer', currency: 'THB', amount: '700.00', account_id: bcel.id });
  assert.equal((await ok('accountant', 'get', `/finance/accounts/${bcel.id}/statement`)).closing, '5000.00');
  S.bcel = bcel.id;
});

test('โอน/ฝาก/ถอน/แลกเงินข้ามสกุล: ยอดย้ายตรง, ไม่นับเป็นรายรับรายจ่าย, ส่วนต่างเรต, กันกดซ้ำ, ยกเลิก', async () => {
  const bal = async () => Object.fromEntries((await ok('accountant', 'get', '/finance/accounts')).rows.map((a) => [a.id, a.balance]));
  const A = S.acc;
  const sum0 = await ok('owner', 'get', '/finance/cash-summary');
  const b0 = await bal();

  // ฝากเงินสดบาทเข้า BCEL 1,000 บาท (สกุลเดียวกัน ยอดเข้า = ยอดออก)
  await fail('accountant', 'post', '/finance/transfers', { from_account_id: S.bcel, to_account_id: S.bcel, from_amount: '1' }, 400, 'SAME_ACCOUNT');
  await fail('accountant', 'post', '/finance/transfers', { from_account_id: A['CASH-THB'].id, to_account_id: S.bcel, from_amount: '1000', to_amount: '999' }, 400, 'AMOUNT_MISMATCH');
  await fail('accountant', 'post', '/finance/transfers', { from_account_id: A['CASH-THB'].id, to_account_id: S.bcel, from_amount: '999999999' }, 409, 'INSUFFICIENT_BALANCE');
  const ref = `tf-${Date.now()}`;
  const d1 = await ok('accountant', 'post', '/finance/transfers', { from_account_id: A['CASH-THB'].id, to_account_id: S.bcel, from_amount: '1000', client_ref: ref });
  const d2 = await ok('accountant', 'post', '/finance/transfers', { from_account_id: A['CASH-THB'].id, to_account_id: S.bcel, from_amount: '1000', client_ref: ref });
  assert.equal(d1.id, d2.id, 'กดซ้ำได้รายการเดิม');
  const b1 = await bal();
  assert.equal(Number(b1[A['CASH-THB'].id]), Number(b0[A['CASH-THB'].id]) - 1000);
  assert.equal(Number(b1[S.bcel]), Number(b0[S.bcel]) + 1000);

  // แลกเงินกีบ → บาท: 610,000 กีบ ได้ 990 บาท (เรตร้าน 610 = 1,000 บาท) ขาดทุนจากการแลก 10 บาท
  if (Number(b1[A['CASH-LAK'].id]) < 610000) {
    await ok('accountant', 'put', `/finance/accounts/${A['CASH-LAK'].id}`, { opening_balance: 1000000 });
  }
  const b1b = await bal();
  await fail('accountant', 'post', '/finance/transfers', { from_account_id: A['CASH-LAK'].id, to_account_id: A['CASH-THB'].id, from_amount: 610000 }, 400, 'INVALID_NUMBER');
  const ex = await ok('accountant', 'post', '/finance/transfers', { from_account_id: A['CASH-LAK'].id, to_account_id: A['CASH-THB'].id, from_amount: 610000, to_amount: '990', note: 'exchange' });
  const list = await ok('accountant', 'get', `/finance/transfers?account_id=${A['CASH-LAK'].id}`);
  const row = list.rows.find((x) => x.id === ex.id);
  assert.deepEqual([row.from_amount_thb, row.to_amount_thb, row.fx_diff_thb, row.from_rate, row.to_rate], [100000, 99000, -1000, '610.000000', '1.000000']);
  assert.match(row.number, /^TF-/);
  const b2 = await bal();
  assert.equal(Number(b2[A['CASH-LAK'].id]), Number(b1b[A['CASH-LAK'].id]) - 610000);
  assert.equal(Number(b2[A['CASH-THB'].id]), Number(b1b[A['CASH-THB'].id]) + 990);

  // ถอนเกินเงินที่มีไม่ได้
  const usdHave = Number(b2[A['BANK-USD'].id]);
  await fail('accountant', 'post', '/finance/transfers', { from_account_id: A['BANK-USD'].id, to_account_id: A['CASH-USD'].id, from_amount: (usdHave + 1).toFixed(2) }, 409, 'INSUFFICIENT_BALANCE');

  // รายรับ/รายจ่ายไม่เปลี่ยนเพราะการโอน · ส่วนต่างจากการแลกแสดงแยก · ยอดแยกสกุลเปลี่ยนตามเงินที่ย้ายจริง
  const sum1 = await ok('owner', 'get', '/finance/cash-summary');
  assert.deepEqual([sum1.in_thb, sum1.out_thb], [sum0.in_thb, sum0.out_thb]);
  assert.equal(sum1.exchange_fx_thb, sum0.exchange_fx_thb - 1000);
  assert.ok(!sum1.by_source.some((r) => r.source === 'transfer'));
  const thbNet = (s) => Number(s.by_currency.find((x) => x.currency === 'THB').net_amount);
  assert.equal(thbNet(sum1), thbNet(sum0) + 990);

  // รายการเดินบัญชี: ยอดสะสมแถวสุดท้าย = ยอดปิด = ยอดคงเหลือในรายการบัญชี
  const st = await ok('accountant', 'get', `/finance/accounts/${A['CASH-THB'].id}/statement`);
  assert.equal(st.rows.at(-1).balance, st.closing);
  assert.equal(st.closing, b2[A['CASH-THB'].id]);
  assert.equal(st.rows.at(-1).ref_type, 'account_transfer');

  // ยกเลิกการแลก → ยอดกลับ, ยกเลิกซ้ำไม่ได้, มี audit log
  await ok('accountant', 'post', `/finance/transfers/${ex.id}/void`, { reason: 'wrong' });
  await fail('accountant', 'post', `/finance/transfers/${ex.id}/void`, {}, 409, 'ALREADY_VOID');
  const b3 = await bal();
  assert.equal(b3[A['CASH-LAK'].id], b1b[A['CASH-LAK'].id]);
  assert.equal(b3[A['CASH-THB'].id], b1b[A['CASH-THB'].id]);
  assert.equal((await ok('owner', 'get', '/finance/cash-summary')).exchange_fx_thb, sum0.exchange_fx_thb);
  const logs = await m.AuditLog.findAll({ where: { entity: 'account_transfer', entity_id: ex.id } });
  assert.deepEqual(logs.map((l) => l.action).sort(), ['create', 'void']);
});

test('หน่วยนับจัดการได้ + เพิ่มอัตโนมัติ, ตัวเลือกช่องสเปก, ประวัติลูกค้าตามรถ', async () => {
  // หน่วยจากหมวดตั้งต้น (inch, mm …) และสินค้า (ຄູ່) อยู่ในตารางหน่วย
  const units = (await ok('owner', 'get', '/units?limit=200')).rows.map((u) => u.name);
  assert.ok(units.includes('inch') && units.includes('mm'), JSON.stringify(units));
  await ok('warehouse', 'post', '/units', { name: 'ກ່ອງ' });
  await fail('sales', 'post', '/units', { name: 'x' }, 403);
  // หมวดใหม่: ช่องสเปกหน่วยใหม่ → เพิ่มหน่วยให้เอง · ตัวเลือกสีเก็บไว้ (ตัดซ้ำ/ว่าง)
  const cat = await ok('warehouse', 'post', '/categories', { name: 'ໄຟ LED', sku_prefix: 'lgt', spec_schema: [
    { key: 'watt', label: 'ກຳລັງໄຟ', unit: 'W' }, { key: 'color', label: 'ສີ', options: ['ຂາວ', 'ເຫຼືອງ', 'ຂາວ', ' '] },
  ] });
  const saved = await ok('warehouse', 'get', `/categories/${cat.id}`);
  assert.deepEqual(saved.spec_schema[1].options, ['ຂາວ', 'ເຫຼືອງ']);
  const p = await ok('warehouse', 'post', '/products', { name: 'LED H4', category_id: cat.id, unit: 'ແພັກ', specs: { color: 'ຂາວ' } });
  assert.ok(p.id);
  const after = (await ok('owner', 'get', '/units?limit=200')).rows.map((u) => u.name);
  assert.ok(after.includes('W') && after.includes('ແພັກ') && after.includes('ກ່ອງ') && after.includes('ຊຸດ'));
  const vo = await ok('warehouse', 'get', '/products/value-options');
  assert.deepEqual(vo.specs[`${cat.id}:color`], ['ຂາວ', 'ເຫຼືອງ']);
  assert.ok(vo.units.includes('ແພັກ'));

  // ประวัติลูกค้า: บิลพร้อมรายการ + ใบงาน + กรองตามรถ
  const h = await ok('sales', 'get', `/customers/${S.cust.id}/history`);
  assert.ok(h.orders.length > 0 && h.orders[0].items.length > 0);
  assert.ok(h.jobs.some((j) => j.vehicle?.id === S.vehicle.id));
  assert.equal(h.summary.orders, h.orders.filter((o) => o.status !== 'cancelled').length);
  const hv = await ok('sales', 'get', `/customers/${S.cust.id}/history?vehicle_id=${S.vehicle.id}`);
  assert.ok(hv.jobs.every((j) => j.vehicle_id === S.vehicle.id) && hv.orders.every((o) => o.vehicle_id === S.vehicle.id));
  await fail('technician', 'get', `/customers/${S.cust.id}/history`, null, 403);
  const vv = await ok('sales', 'get', '/vehicles/value-options');
  assert.ok(vv.brands.includes('TOYOTA') && vv.models.TOYOTA.includes('HILUX'));
});

test('C65 เบอร์ลาว 020+8 / 030+7 · C66 ยี่ห้อ/รุ่น/VIN ตัวพิมพ์ใหญ่ · ค้นหาไม่สนตัวเล็ก/ใหญ่', async () => {
  for (const phone of ['020-555', '1', '030 1234 5678', '020 1234 567', '040 1234 5678']) {
    await fail('sales', 'post', '/customers', { name: 'Bad phone', phone }, 400, 'INVALID_PHONE');
  }
  const a = await ok('sales', 'post', '/customers', { name: 'Phone 020', phone: '+856 20 5588 7789' });
  assert.equal(a.phone, '02055887789');
  const b = await ok('sales', 'post', '/customers', { name: 'Phone 030', phone: '305551234' });
  assert.equal(b.phone, '0305551234');
  const n = await ok('sales', 'post', '/customers', { name: 'No phone C65', phone: '' });
  assert.equal(n.phone, null);
  await fail('sales', 'put', `/customers/${a.id}`, { name: 'Phone 020', phone: '2055' }, 400, 'INVALID_PHONE');
  assert.equal((await ok('sales', 'put', `/customers/${a.id}`, { name: 'Phone 020', phone: '030 555 1235' })).phone, '0305551235');
  assert.ok((await ok('sales', 'get', '/customers', { q: '5551235' })).rows.some((c) => c.id === a.id), 'ค้นด้วยตัวเลขบางส่วน');

  const v = await ok('sales', 'post', '/vehicles', { customer_id: a.id, plate: ' ກຂ6655 ', brand: ' toyota ', model: 'hilux revo', vin: 'mr0abc123' });
  assert.deepEqual([v.plate, v.brand, v.model, v.vin], ['ກຂ 6655', 'TOYOTA', 'HILUX REVO', 'MR0ABC123'], 'C68 ทะเบียนลาวเว้นวรรค');
  assert.equal((await ok('sales', 'put', `/vehicles/${v.id}`, { plate: 'ດຈ   0425' })).plate, 'ດຈ 0425');
  const up = await ok('sales', 'put', `/vehicles/${v.id}`, { brand: 'Isuzu', model: 'd-max' });
  assert.deepEqual([up.brand, up.model], ['ISUZU', 'D-MAX']);
  for (const q of ['d-max', 'D-MAX', 'IsUzU', 'mr0abc']) {
    assert.ok((await ok('sales', 'get', '/vehicles', { q })).rows.some((x) => x.id === v.id), `ค้น "${q}" เจอ`);
  }
  const vv = await ok('sales', 'get', '/vehicles/value-options');
  assert.equal(vv.brands.filter((x) => x.toUpperCase() === 'ISUZU').length, 1, 'ยี่ห้อไม่ซ้ำตามตัวเล็ก/ใหญ่');
});

test('dashboard summary: KPI = รายงานเดิม, รับเงิน = payment_lines, ช่วงเทียบ, สิทธิ์ตามบทบาท', async () => {
  const q = async (sql) => (await m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT }))[0];
  const st = (v) => Math.round(Number(v || 0) * 100);
  const d = await ok('owner', 'get', `/dashboard/summary?from=${today}&to=${today}`);
  assert.equal(d.days, 1);
  assert.equal(d.group, 'day');
  const rep = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}`);
  assert.equal(d.sales.revenue, rep.total.revenue);
  assert.equal(d.sales.gross_profit, rep.total.gross_profit);
  assert.equal(d.sales.orders, rep.total.orders);
  const lak = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}&currency=LAK`);
  assert.equal(d.sales.lak.revenue, lak.total.revenue);
  assert.equal(d.trend.rows.reduce((a, x) => a + x.revenue, 0), d.sales.revenue);
  // รับเงิน = payment_lines ของใบรับที่ posted (ไม่รวมคืนเงิน) · แยกสกุลเก็บยอดเดิม ไม่บวกข้ามสกุล
  const pay = await q("SELECT SUM(l.amount_thb) s FROM payment_lines l JOIN payments p ON p.id = l.payment_id WHERE p.status = 'posted' AND p.type <> 'refund'");
  assert.equal(d.payments.total_thb, st(pay.s));
  assert.equal(d.payments.by_currency.reduce((a, x) => a + x.amount_thb, 0), d.payments.total_thb);
  assert.equal(d.payments.by_method.reduce((a, x) => a + x.amount_thb, 0), d.payments.total_thb);
  const ar = await ok('owner', 'get', '/finance/receivables');
  assert.equal(d.receivables.total_thb, ar.total_thb);
  // ช่วงเทียบ = ความยาวเท่ากันก่อนหน้า
  const w = await ok('owner', 'get', '/dashboard/summary?from=2026-11-10&to=2026-11-16');
  assert.equal(w.prev_from, '2026-11-03');
  assert.equal(w.prev_to, '2026-11-09');
  await fail('owner', 'get', '/dashboard/summary?from=2026-11-16&to=2026-11-01', null, 400);
  // สิทธิ์: พนักงานขายไม่เห็นกำไร/ลูกหนี้/เงินในบัญชี · ช่างไม่เห็นยอดขาย
  const s = await ok('sales', 'get', `/dashboard/summary?from=${today}&to=${today}`);
  assert.equal(s.sales, undefined);
  assert.equal(s.receivables, undefined);
  assert.equal(s.cash, undefined);
  const t = await ok('technician', 'get', `/dashboard/summary?from=${today}&to=${today}`);
  assert.equal(t.sales, undefined);
  assert.equal(t.payments, undefined);
  assert.equal(t.recent.orders, undefined);
  const acc = await ok('accountant', 'get', `/dashboard/summary?from=${today}&to=${today}`);
  assert.ok(acc.sales && acc.payments && acc.receivables && acc.cash);
  // งานซ่อม (ข้อ 11): จำนวนตรงกับรายงานงานซ่อม · รายได้ = ส่วนงานซ่อมในรายงานแยกส่วนงาน · ช่าง/ฝ่ายขายไม่ได้กล่องนี้
  assert.ok(d.repairs);
  const rr = await ok('owner', 'get', `/reports/repairs?from=${today}&to=${today}`);
  assert.deepEqual(d.repairs.steps.map((x) => x.jobs), rr.steps.map((x) => x.jobs));
  assert.equal(d.repairs.in_shop, rr.steps.reduce((a, x) => a + x.jobs, 0));
  const line = await ok('owner', 'get', `/reports/breakdown?by=line&from=${today}&to=${today}`);
  assert.equal(d.repairs.revenue.revenue, (line.rows.find((x) => x.key === 3) || { revenue: 0 }).revenue);
  assert.ok(Number.isInteger(d.repairs.ready_unpaid.due_thb) && d.repairs.ready_unpaid.due_thb >= 0);
  assert.equal(t.repairs, undefined); // ช่างดูงานของตัวเองที่หน้าแรกช่าง
  assert.ok(s.repairs && s.repairs.ready_unpaid); // หน้าร้านรับรถ/ส่งรถ เห็นจำนวน + ยอดค้าง
  assert.equal(s.repairs.revenue, undefined); // แต่ไม่เห็นรายได้ (ไม่มีสิทธิ์รายงานขาย)
});

test('กฎ F9: ยอดบัญชีเงินห้ามติดลบ — จ่ายเกินยอดไม่ได้, ทั้งเอกสาร rollback, ยกเลิกเงินเข้าที่ถูกใช้แล้วไม่ได้', async () => {
  const count = async () => Number((await m.sequelize.query('SELECT COUNT(*) n FROM cash_transactions', { type: m.sequelize.QueryTypes.SELECT }))[0].n);
  // บัญชีธนาคารบาทใหม่ ยอดยกมา 0
  const acc = await ok('accountant', 'post', '/finance/accounts', { code: 'F9-THB', name: 'F9 bank', type: 'bank', currency: 'THB' });
  const cats = await ok('accountant', 'get', '/finance-categories');
  const exp = (cats.rows || cats).find((c) => c.kind === 'expense');
  const entry = (amount) => ({ category_id: exp.id, method: 'transfer', currency: 'THB', amount, account_id: acc.id });

  // จ่ายจากบัญชีว่าง → 409 ขาด 50 บาท · ไม่มีแถว ledger และไม่มีรายการรายจ่ายค้าง
  const n0 = await count();
  const entries0 = (await ok('accountant', 'get', '/finance/entries?limit=500')).count;
  const e1 = await fail('accountant', 'post', '/finance/entries', entry('50.00'), 409, 'INSUFFICIENT_FUNDS');
  assert.deepEqual([e1.error.details.short, e1.error.details.currency, e1.error.details.code], ['50.00', 'THB', 'F9-THB']);
  assert.equal(await count(), n0, 'rollback ledger');
  assert.equal((await ok('accountant', 'get', '/finance/entries?limit=500')).count, entries0, 'rollback entry');

  // รับโอน 5,700 เข้าบัญชีนี้ → จ่าย 5,700 ได้พอดี (ยอด 0 ไม่ติดลบ) · จ่ายเพิ่ม 0.01 ไม่ได้
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }] });
  const paid = await ok('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'transfer', currency: 'THB', amount: '5700.00', account_id: acc.id, received: true }] });
  await ok('accountant', 'post', '/finance/entries', entry('5700.00'));
  await fail('accountant', 'post', '/finance/entries', entry('0.01'), 409, 'INSUFFICIENT_FUNDS');
  const st = await ok('accountant', 'get', `/finance/accounts/${acc.id}/statement`);
  assert.equal(st.closing, '0.00');

  // ยกเลิกใบรับเงินที่เงินถูกจ่ายออกไปแล้ว → ยอดจะติดลบ จึงยกเลิกไม่ได้ (ใบรับเงินยังอยู่)
  const pay = (await ok('owner', 'get', `/sales-orders/${o.id}`)).payments.find((p) => p.status === 'posted');
  assert.ok(pay, JSON.stringify(paid).slice(0, 80));
  await fail('owner', 'post', `/payments/${pay.id}/void`, { reason: 'test' }, 409, 'INSUFFICIENT_FUNDS');
  assert.equal((await ok('owner', 'get', `/sales-orders/${o.id}`)).payments.find((p) => p.id === pay.id).status, 'posted');

  // ทุกบัญชีในฐานไม่มียอดติดลบ
  const neg = await m.sequelize.query(`SELECT a.code, a.opening_balance + COALESCE(SUM(CASE WHEN ct.direction='in' THEN ct.amount ELSE -ct.amount END), 0) AS bal
    FROM financial_accounts a LEFT JOIN cash_transactions ct ON ct.account_id = a.id AND ct.voided = 0
    AND (a.opening_date IS NULL OR ct.txn_date >= a.opening_date) GROUP BY a.id, a.code, a.opening_balance HAVING bal < 0`, { type: m.sequelize.QueryTypes.SELECT });
  assert.deepEqual(neg, []);
});

// ---------- 2026-11-16: ชุด A — รถที่ใส่ได้, รหัสผู้ผลิต, ประกันสินค้า, รายงานแยกหมวด/ยี่ห้อ/ลูกค้า, อายุลูกหนี้ ----------

test('สินค้า: รถที่ใส่ได้ + ค้นตามรถ, รหัสผู้ผลิต/supplier, ประกันคัดลอกไปที่บิล, นำเข้าจาก Excel', async () => {
  const cats = await ok('owner', 'get', '/categories');
  const shock = await ok('owner', 'post', '/products', {
    name: 'Bilstein B6 front', category_id: cats.rows[1].id, mpn: 'T4430', supplier_sku: 'GW-778812', price_retail: 450000,
    warranty_months: 24, warranty_km: 40000, warranty_terms: 'ຮົ່ວ/ແຕກ ປ່ຽນໃໝ່',
    fitments: [
      { make: 'Toyota', model: 'Hilux Revo', chassis: 'AN120', year_from: 2015, year_to: 2024, position: 'ໜ້າ' },
      { make: 'Toyota', model: 'Fortuner', year_from: 2016 },
    ],
  });
  assert.equal(shock.fitments.length, 2);
  assert.deepEqual([shock.mpn, shock.supplier_sku, shock.warranty_months, shock.warranty_km], ['T4430', 'GW-778812', 24, 40000]);
  const bar = await ok('owner', 'post', '/products', { name: 'ARB Summit bar', price_retail: 9000000, fitments: [{ make: 'Isuzu', model: 'MU-X', year_from: 2021, year_to: 2024 }] });
  const anyToyota = await ok('owner', 'post', '/products', { name: 'Toyota emblem', price_retail: 10000, fitments: [{ make: 'Toyota' }] });

  // ปีผิด / ไม่มียี่ห้อ → 400 และสินค้าไม่ถูกสร้าง (ทั้งเอกสาร rollback)
  await fail('owner', 'post', '/products', { name: 'x', fitments: [{ make: 'Toyota', year_from: 2024, year_to: 2015 }] }, 400, 'INVALID_RANGE');
  await fail('owner', 'post', '/products', { name: 'x', fitments: [{ model: 'Hilux' }] }, 400, 'REQUIRED');
  await fail('owner', 'post', '/products', { name: 'x', fitments: [{ make: 'Toyota', year_from: 'abc' }] }, 400);
  assert.equal((await ok('owner', 'get', '/products?q=BAD-FIT')).count, 0);

  const NM = { 'Bilstein B6 front': 'BIL-T4430', 'Toyota emblem': 'TOY-ALL', 'ARB Summit bar': 'ARB-3448620' }; // SKU อัตโนมัติ → เทียบด้วยชื่อ
  const find = async (qs) => (await ok('sales', 'get', `/products?${new URLSearchParams(qs)}`)).rows.map((r) => NM[r.name]).filter(Boolean).sort();
  assert.deepEqual(await find({ fit_make: 'Toyota', fit_model: 'Hilux Revo', fit_year: '2020' }), ['BIL-T4430', 'TOY-ALL']);
  assert.deepEqual(await find({ fit_make: 'Toyota', fit_model: 'Hilux Revo', fit_year: '2025' }), ['TOY-ALL'], 'นอกช่วงปี');
  assert.deepEqual(await find({ fit_make: 'Toyota', fit_model: 'Fortuner', fit_year: '2030' }), ['BIL-T4430', 'TOY-ALL'], 'ไม่มีปีสิ้นสุด');
  assert.deepEqual(await find({ fit_make: 'Isuzu' }), ['ARB-3448620']);
  // รุ่นจับคู่คำนำหน้า (C16): ค้น "Hilux" เจอ "Hilux Revo" · รถ "Hilux Revo Rocco" เจอสินค้า "Hilux Revo" · "Hil" ไม่ใช่ "Fortuner"
  assert.deepEqual(await find({ fit_make: 'Toyota', fit_model: 'Hilux', fit_year: '2020' }), ['BIL-T4430', 'TOY-ALL']);
  assert.deepEqual(await find({ fit_make: 'Toyota', fit_model: 'Hilux Revo Rocco', fit_year: '2020' }), ['BIL-T4430', 'TOY-ALL']);
  assert.deepEqual(await find({ fit_make: 'Toyota', fit_model: 'Vios', fit_year: '2020' }), ['TOY-ALL']);
  assert.deepEqual(await find({ fit_make: 'Toyota', fit_model: "x' OR 1=1 -- " }), ['TOY-ALL'], 'ค่าแปลกในรุ่นไม่หลุด SQL');
  assert.deepEqual(await find({ fit_make: "Toyota' OR 1=1 -- " }), [], 'ค่าแปลกไม่หลุด SQL');
  // ค้นด้วยคำ: รหัสผู้ผลิต, รหัส supplier, ชื่อรถ
  assert.deepEqual(await find({ q: 't4430' }), ['BIL-T4430']);
  assert.deepEqual(await find({ q: 'GW-778812' }), ['BIL-T4430']);
  assert.deepEqual(await find({ q: 'mu-x' }), ['ARB-3448620']);
  assert.deepEqual(await find({ q: 'AN120 bilstein' }), ['BIL-T4430']);
  const opts = await ok('sales', 'get', '/products/fitment-options');
  assert.ok(opts.makes.includes('Toyota') && opts.models.Toyota.includes('Hilux Revo') && opts.positions.includes('ໜ້າ'));

  // แก้รายการรถ: แทนทั้งชุด + บันทึกการใช้งาน · ไม่ส่ง fitments = คงเดิม
  await ok('owner', 'put', `/products/${bar.id}`, { fitments: [{ make: 'Isuzu', model: 'MU-X', year_from: 2021 }, { make: 'Isuzu', model: 'D-Max', year_from: 2020 }] });
  await ok('owner', 'put', `/products/${bar.id}`, { price_retail: 9100000 });
  assert.equal((await ok('owner', 'get', `/products/${bar.id}`)).fitments.length, 2);
  const log = (await ok('owner', 'get', '/audit-logs?entity=products')).rows.find((r) => r.entity_id === bar.id && r.detail?.fitments_after);
  assert.ok(log.detail.fitments_after.includes('Isuzu D-Max 2020-'), JSON.stringify(log.detail));
  await fail('sales', 'put', `/products/${bar.id}`, { fitments: [] }, 403);

  // ประกัน: คัดลอกไปที่รายการบิลตอนขาย · แก้สินค้าทีหลัง บิลเดิมไม่เปลี่ยน
  await ok('owner', 'post', '/products/import', { rows: [{ sku: shock.sku, name: shock.name, opening_qty: '5', opening_cost: '2500' }], update_existing: true });
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: shock.id, qty: 1 }], payments: cashThb(450000), deliver_now: true });
  await ok('owner', 'put', `/products/${shock.id}`, { warranty_months: 6, warranty_km: 0 });
  const line = (await ok('sales', 'get', `/sales-orders/${o.id}`)).items[0];
  assert.deepEqual([line.warranty_months, line.warranty_km, line.warranty_terms], [24, 40000, 'ຮົ່ວ/ແຕກ ປ່ຽນໃໝ່']);
  await fail('owner', 'put', `/products/${shock.id}`, { warranty_months: -1 }, 400, 'INVALID_NUMBER');

  // นำเข้า: รหัสผู้ผลิต, ประกัน, รถหลายคัน "ยี่ห้อ|รุ่น|ปี|ตำแหน่ง; …" · รูปแบบรถผิด → แจ้งแถว ไม่บันทึก
  const bad = await ok('owner', 'post', '/products/import', { rows: [{ name: 'Import fit', fitment: 'Toyota|Hilux|20x5' }] });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => e.field), ['fitment']);
  const imp = await ok('owner', 'post', '/products/import', { rows: [{ name: 'Import fit', mpn: 'KYB-339', warranty_months: '12', fitment: 'Toyota|Hilux Revo|2015-2024|ໜ້າ; Isuzu|D-Max|2020-; Ford||2018' }] });
  assert.equal(imp.ok, true, JSON.stringify(imp));
  const ip = (await ok('owner', 'get', '/products?q=Import%20fit')).rows[0];
  assert.equal(ip.mpn, 'KYB-339'); assert.equal(ip.warranty_months, 12);
  assert.deepEqual(ip.fitments.map((f) => [f.make, f.model, f.year_from, f.year_to, f.position]).sort(),
    [['Ford', null, 2018, 2018, null], ['Isuzu', 'D-Max', 2020, null, null], ['Toyota', 'Hilux Revo', 2015, 2024, 'ໜ້າ']]);
  S.fitShock = shock;
  void anyToyota;
});

test('รายงานแยกหมวด/ยี่ห้อ/ลูกค้า: ยอดรวมตรงกับรายงานยอดขาย (THB และ LAK), สิทธิ์เห็นต้นทุน', async () => {
  const from = '2000-01-01';
  for (const currency of ['THB', 'LAK']) {
    const sales = await ok('owner', 'get', `/reports/sales?from=${from}&to=${today}&currency=${currency}`);
    for (const by of ['category', 'brand', 'customer']) {
      const r = await ok('owner', 'get', `/reports/breakdown?by=${by}&from=${from}&to=${today}&currency=${currency}`);
      const sum = (k) => r.rows.reduce((a, x) => a + x[k], 0);
      assert.equal(sum('revenue'), sales.total.revenue, `${by} ${currency} revenue`);
      assert.equal(sum('cost'), sales.total.cost, `${by} ${currency} cost`);
      assert.equal(r.total.revenue, sales.total.revenue);
      assert.equal(r.total.profit, sales.total.gross_profit, `${by} ${currency} profit`);
      for (const x of r.rows) if (x.revenue > 0) assert.equal(x.margin_bp, Math.round((x.profit * 10000) / x.revenue));
    }
  }
  const byCat = await ok('owner', 'get', `/reports/breakdown?by=category&from=${from}&to=${today}`);
  const svc = byCat.rows.find((x) => x.key === -1);
  const sales = await ok('owner', 'get', `/reports/sales?from=${from}&to=${today}`);
  assert.equal(svc.revenue, sales.total.service_revenue, 'แถวบริการ = รายได้บริการ');
  const byCust = await ok('owner', 'get', `/reports/breakdown?by=customer&from=${from}&to=${today}`);
  assert.ok(byCust.rows.some((x) => x.id === S.cust.id && x.name === 'Garage One'));
  // บทบาทที่ดูรายงานได้ (เจ้าของ/ผู้จัดการ/บัญชี) เห็นต้นทุนทั้งหมด · พนักงานขาย/ช่างดูรายงานไม่ได้ (margin_bp อยู่ในรายการซ่อนต้นทุนด้วย)
  await fail('sales', 'get', '/reports/breakdown', null, 403);
  await fail('technician', 'get', '/reports/breakdown', null, 403);
  await fail('owner', 'get', '/reports/breakdown?by=color', null, 400, 'INVALID_VALUE');
});

test('อายุลูกหนี้: แยกช่วงวันเกินกำหนด, ไม่มีวันครบกำหนด = ครบวันที่ขาย, ยอดรวม = ลูกหนี้คงค้าง', async () => {
  const rec = await ok('accountant', 'get', '/finance/receivables');
  const ag = await ok('accountant', 'get', '/reports/ar-aging');
  assert.equal(ag.total.total, rec.total_thb, 'ยอดรวม = ลูกหนี้');
  assert.equal(ag.buckets.reduce((a, b) => a + ag.total[b], 0), ag.total.total, 'ผลรวมทุกช่วง = ยอดรวม');
  assert.equal(ag.rows.reduce((a, r) => a + r.total, 0), ag.total.total);

  // บิลเชื่อใหม่ 1,000 บาท ครบกำหนดอีก 30 วัน → ยังไม่ถึงกำหนด · เลื่อน due_date ย้อน 45 วัน (ฐานทดสอบ) → ช่อง 31–60
  const o = await ok('manager', 'post', '/sales-orders', {
    customer_id: S.cust.id, payment_term: 'credit', items: [{ item_type: 'product', product_id: S.fitShock.id, qty: 1, unit_price_thb: 100000 }], deliver_now: true, approve_credit: true,
  });
  const find = async () => (await ok('accountant', 'get', '/reports/ar-aging')).bills.find((b) => b.id === o.id);
  assert.equal((await find()).bucket, 'not_due');
  const past = new Date(Date.parse(`${today}T00:00:00Z`) - 45 * 86400000).toISOString().slice(0, 10);
  await m.sequelize.query('UPDATE sales_orders SET due_date = ? WHERE id = ?', { replacements: [past, o.id] });
  const b = await find();
  assert.deepEqual([b.bucket, b.days_overdue, b.balance_thb], ['d31_60', 45, 100000]);
  // ไม่มีวันครบกำหนด → นับจากวันที่ขาย
  await m.sequelize.query('UPDATE sales_orders SET due_date = NULL WHERE id = ?', { replacements: [o.id] });
  assert.equal((await find()).bucket, 'not_due', 'ขายวันนี้ ครบกำหนดวันนี้ = ยังไม่เกิน');
  // ดูย้อนหลัง ณ วันก่อนขาย → ไม่มีบิลนี้
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  assert.equal((await ok('accountant', 'get', `/reports/ar-aging?as_of=${yesterday}`)).bills.some((x) => x.id === o.id), false);
  await fail('sales', 'get', '/reports/ar-aging', null, 403);
});

test('ชุด B: DOT/ล็อตตอนรับ, อายุสต็อก, ประวัติราคาซื้อ, ปิดยอดประจำวัน, งานเกินกำหนด', async () => {
  // DOT/ล็อต: กรอกตอนรับ → เก็บที่ใบรับ + ล็อต + ยอดคงเหลือ · ค่าแปลกถูกปฏิเสธ
  const tyre = await ok('owner', 'post', '/products', { name: 'Tyre 265/65R17', price_retail: 350000 });
  const po1 = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: tyre.id, qty: 4, unit_price: 2000 }] });
  await fail('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: po1.items[0].id, qty: 4, lot_code: '<b>x</b>' }] }, 400, 'INVALID_VALUE');
  await ok('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: po1.items[0].id, qty: 4, lot_code: ' DOT 2425 ' }] });
  const lots = await ok('warehouse', 'get', `/stock/lots?product_id=${tyre.id}`);
  assert.deepEqual(lots.map((l) => l.lot_code), ['DOT 2425']);
  assert.equal((await ok('owner', 'get', `/purchase-orders/${po1.id}`)).receipts[0].items[0].lot_code, 'DOT 2425');
  assert.equal((await ok('warehouse', 'get', `/stock/balances?q=${tyre.sku}`)).find((r) => r.product_id === tyre.id).lot_codes, 'DOT 2425');

  // ประวัติราคาซื้อ: ล็อตที่ 2 แพงขึ้น 2,000 → 2,300 บาท = +15.00% (1,500 bp)
  const po2 = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: tyre.id, qty: 2, unit_price: 2300 }] });
  await ok('manager', 'post', `/purchase-orders/${po2.id}/receive`, { items: [{ po_item_id: po2.items[0].id, qty: 2, lot_code: 'DOT 3825' }] });
  const pp = await ok('owner', 'get', `/reports/purchase-prices?from=2000-01-01&to=${today}&q=${tyre.sku}`);
  assert.deepEqual(pp.rows.map((r) => [r.qty, r.unit_cost_thb, r.prev_unit_cost_thb, r.change_bp, r.lot_code]),
    [[2, 230000, 200000, 1500, 'DOT 3825'], [4, 200000, null, null, 'DOT 2425']]);
  await fail('warehouse', 'get', '/reports/purchase-prices', null, 403);
  await fail('sales', 'get', '/reports/purchase-prices', null, 403);

  // อายุสต็อก: จำนวนรวม = ยอดคงเหลือทั้งร้าน · ย้อนวันรับล็อตแรก 200 วัน (ฐานทดสอบ) → ช่อง 181–365
  await m.sequelize.query("UPDATE stock_lots SET received_at = DATE_SUB(NOW(), INTERVAL 200 DAY) WHERE product_id = ? AND lot_code = 'DOT 2425'", { replacements: [tyre.id] });
  const ag = await ok('owner', 'get', '/reports/stock-aging');
  const onHand = await ok('owner', 'get', '/reports/stock');
  assert.equal(ag.total.qty.all, onHand.total_qty, 'จำนวนรวม = stock');
  assert.equal(ag.total.value_thb.all, onHand.total_value_thb, 'มูลค่ารวม = มูลค่า stock');
  const row = ag.rows.find((r) => r.product_id === tyre.id);
  assert.deepEqual([row.qty.d0_90, row.qty.d181_365, row.qty.all, row.value_thb.d181_365, row.oldest_days], [2, 4, 6, 800000, 200]);
  assert.deepEqual(row.lot_codes.sort(), ['DOT 2425', 'DOT 3825']);
  assert.equal(ag.rows[0].product_id, tyre.id, 'ของค้างนานขึ้นก่อน');
  const agW = await ok('warehouse', 'get', '/reports/stock-aging');
  assert.equal(agW.total.value_thb, undefined, 'พนักงานคลังไม่เห็นมูลค่า');
  assert.equal(agW.rows.find((r) => r.product_id === tyre.id).value_thb, undefined);
  assert.equal((await ok('sales', 'get', '/reports/stock-aging')).total.value_thb, undefined, 'พนักงานขายเห็นจำนวน ไม่เห็นมูลค่า');

  // ปิดยอดประจำวัน: ต้นวัน + เข้า − ออก = ปลายวัน และ = ยอดบัญชีวันเดียวกัน · แยกตามประเภท
  const dc = await ok('accountant', 'get', `/reports/daily-close?date=${today}`);
  const acc = await ok('accountant', 'get', `/finance/accounts?date=${today}`);
  assert.ok(dc.rows.length > 0);
  for (const r of dc.rows) {
    const cents = (v) => Math.round(Number(v) * 100);
    assert.equal(cents(r.opening) + cents(r.in_amount) - cents(r.out_amount), cents(r.closing), r.code);
    assert.equal(r.closing, acc.rows.find((a) => a.id === r.id).balance, `${r.code} = ยอดบัญชี`);
    assert.equal(r.lines.filter((l) => l.direction === 'in').reduce((a, l) => a + cents(l.amount), 0), cents(r.in_amount));
  }
  for (const c of dc.by_currency) {
    const sumC = dc.rows.filter((r) => r.currency === c.currency).reduce((a, r) => a + Math.round(Number(r.closing) * 100), 0);
    assert.equal(Math.round(Number(c.closing) * 100), sumC, c.currency);
  }
  assert.ok(dc.rows.some((r) => r.lines.some((l) => l.source === 'sale')), 'มีรายการขายวันนี้');
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const dcY = await ok('accountant', 'get', `/reports/daily-close?date=${yesterday}`);
  for (const r of dc.rows) assert.equal(dcY.rows.find((y) => y.id === r.id)?.closing ?? r.opening, r.opening, `${r.code} ปลายวันก่อน = ต้นวันนี้`);
  await fail('sales', 'get', '/reports/daily-close', null, 403);
  await fail('accountant', 'get', '/reports/daily-close?date=2026-13-40', null, 400);

  // งานเกินกำหนด: นัดเมื่อวานยังไม่จบ = เกินกำหนด · นัดวันนี้ไม่นับ
  const svc = (await ok('owner', 'get', '/services')).rows[0];
  const late = await ok('sales', 'post', '/jobs', {
    scheduled_at: `${yesterday}T09:00:00+07:00`, technician_ids: [S.technicianId],
    order: { customer_id: S.cust.id, confirm_zero: true, items: [{ item_type: 'service', service_id: svc.id, qty: 1 }] },
  });
  const onTime = await ok('sales', 'post', '/jobs', {
    scheduled_at: `${today}T09:00:00+07:00`, technician_ids: [S.technicianId],
    order: { customer_id: S.cust.id, confirm_zero: true, items: [{ item_type: 'service', service_id: svc.id, qty: 1 }] },
  });
  const od = (await ok('manager', 'get', '/jobs?overdue=1&limit=100')).rows.map((j) => j.id);
  assert.ok(od.includes(late.id) && !od.includes(onTime.id), JSON.stringify(od));
  assert.ok((await ok('technician', 'get', '/jobs?overdue=1')).rows.some((j) => j.id === late.id), 'ช่างเห็นงานเกินกำหนดของตัวเอง');
  assert.equal((await ok('technician2', 'get', '/jobs?overdue=1')).count, 0);
});

test('ชุด C: ค้นตามตำแหน่ง, กำไรต่อบิล = รายงานยอดขาย, สรุปส่วนลด, อะไหล่ในงาน, รายการยกเลิก', async () => {
  // ตำแหน่ง: ค้นอย่างเดียว / พร้อมรถ (สินค้าไม่ระบุตำแหน่ง = ทุกตำแหน่ง) / ค้นด้วยคำ
  const front = await ok('owner', 'post', '/products', { name: 'Pad front', fitments: [{ make: 'Mazda', model: 'BT-50', position: 'ໜ້າຊ້າຍ' }] });
  await ok('owner', 'post', '/products', { name: 'Pad rear', fitments: [{ make: 'Mazda', model: 'BT-50', position: 'ຫຼັງ' }] });
  await ok('owner', 'post', '/products', { name: 'Mazda badge', fitments: [{ make: 'Mazda' }] });
  const NM = { 'Pad front': 'POS-F', 'Pad rear': 'POS-R', 'Mazda badge': 'POS-ANY' };
  const find = async (qs) => (await ok('sales', 'get', `/products?${new URLSearchParams(qs)}`)).rows.map((r) => NM[r.name]).filter(Boolean).sort();
  assert.deepEqual(await find({ fit_position: 'ໜ້າ' }), ['POS-F']);
  assert.deepEqual(await find({ fit_make: 'Mazda', fit_model: 'BT-50', fit_position: 'ຫຼັງ' }), ['POS-ANY', 'POS-R']);
  assert.deepEqual(await find({ q: 'ຫຼັງ' }), ['POS-R']);
  assert.deepEqual(await find({ fit_position: '%' }), [], '% ไม่ใช่ wildcard');
  void front;

  const from = '2000-01-01';
  // กำไรต่อบิล: ผลรวม = รายงานยอดขาย
  const sales = await ok('owner', 'get', `/reports/sales?from=${from}&to=${today}`);
  const bp = await ok('accountant', 'get', `/reports/bill-profit?from=${from}&to=${today}`);
  assert.equal(bp.total.revenue, sales.total.revenue, 'รายได้รวม');
  assert.equal(bp.total.cost, sales.total.cost, 'ต้นทุนรวม');
  assert.equal(bp.total.profit, sales.total.gross_profit);
  assert.equal(bp.rows.reduce((a, r) => a + r.revenue, 0), bp.total.revenue);
  await fail('sales', 'get', '/reports/bill-profit', null, 403);

  // ส่วนลด: บิลใหม่ 2 รายการ ส่วนลดรายการ 100 บาท + ท้ายบิล 50 บาท
  const before = await ok('manager', 'get', `/reports/discounts?from=${today}&to=${today}`);
  const o = await ok('manager', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.fitShock.id, qty: 2, unit_price_thb: 100000, discount_thb: 10000 }], discount_thb: 5000,
  });
  const d = await ok('manager', 'get', `/reports/discounts?from=${today}&to=${today}`);
  const row = d.rows.find((r) => r.id === o.id);
  assert.deepEqual([row.gross, row.line_discount, row.bill_discount, row.discount, row.total, row.discount_bp], [200000, 10000, 5000, 15000, 185000, 750]);
  assert.equal(d.total.discount - before.total.discount, 15000);
  assert.equal(d.total.bills - before.total.bills, 1);
  assert.equal(d.by_salesperson.reduce((a, x) => a + x.discount, 0), d.total.discount);
  await ok('manager', 'post', `/sales-orders/${o.id}/cancel`, { reason: 'ลูกค้าเปลี่ยนใจ' });
  assert.equal((await ok('manager', 'get', `/reports/discounts?from=${today}&to=${today}`)).rows.some((r) => r.id === o.id), false, 'บิลยกเลิกไม่นับ');
  await fail('warehouse', 'get', '/reports/discounts', null, 403);

  // รายการยกเลิก: บิลที่เพิ่งยกเลิก + เหตุผล + ยอด · ผู้ทำ
  const v = await ok('accountant', 'get', `/reports/voids?from=${today}&to=${today}`);
  const cx = v.rows.find((r) => r.entity === 'sales_order' && r.entity_id === o.id);
  assert.deepEqual([cx.action, cx.number, cx.reason, cx.amount_thb], ['cancel', o.number, 'ลูกค้าเปลี่ยนใจ', 185000]);
  assert.ok(cx.user_name);
  assert.ok(v.rows.some((r) => r.entity === 'payment' && r.action === 'void'), 'ใบรับเงินที่ยกเลิก');
  assert.equal(v.total.count, v.rows.length);
  assert.equal(v.by_type.reduce((a, x) => a + x.count, 0), v.total.count);
  await fail('sales', 'get', '/reports/voids', null, 403);

  // อะไหล่ในงาน: งานที่จบมี LED set (จากเทสต์งานช่าง)
  const jp = await ok('manager', 'get', `/reports/job-parts?from=${from}&to=${today}`);
  const led = jp.by_product.find((x) => x.product_id === S.led.id);
  assert.ok(led && led.qty >= 1 && led.jobs >= 1, JSON.stringify(jp.by_product));
  assert.equal(jp.rows.reduce((a, r) => a + r.qty, 0), jp.total.qty);
  assert.equal(jp.by_product.reduce((a, r) => a + r.revenue, 0), jp.total.revenue);
  await fail('technician', 'get', '/reports/job-parts', null, 403);
});

test('ปิดยอด: บันทึกยอดที่นับได้จริง — ส่วนต่าง, นับซ้ำใช้ล่าสุด, ไม่เปลี่ยนยอดบัญชี, ยอดเปลี่ยนหลังนับ, สิทธิ์', async () => {
  const dc0 = await ok('accountant', 'get', `/reports/daily-close?date=${today}`);
  const lak = dc0.rows.find((r) => r.currency === 'LAK' && r.type === 'cash');
  const thbAcc = dc0.rows.find((r) => r.currency === 'THB' && r.type === 'cash');
  const sys = Number(lak.closing);
  // ขาด 3,000 กีบ
  await ok('accountant', 'post', '/finance/cash-counts', { date: today, account_id: lak.id, counted: String(sys - 3000), note: 'ນັບຕອນແລງ' });
  let dc = await ok('accountant', 'get', `/reports/daily-close?date=${today}`);
  let r = dc.rows.find((x) => x.id === lak.id);
  assert.deepEqual([Number(r.count.counted), Number(r.count.system), Number(r.count.difference), r.count.changed_after, r.count.times], [sys - 3000, sys, -3000, false, 1]);
  assert.equal(r.closing, lak.closing, 'ยอดบัญชีไม่เปลี่ยน');
  // นับซ้ำ → ใช้แถวล่าสุด (ตรง)
  await ok('accountant', 'post', '/finance/cash-counts', { date: today, account_id: lak.id, counted: String(sys) });
  r = (await ok('accountant', 'get', `/reports/daily-close?date=${today}`)).rows.find((x) => x.id === lak.id);
  assert.deepEqual([Number(r.count.difference), r.count.times], [0, 2]);
  // บาท ทศนิยม 2 ตำแหน่ง เกิน 0.50
  await ok('accountant', 'post', '/finance/cash-counts', { date: today, account_id: thbAcc.id, counted: (Number(thbAcc.closing) + 0.5).toFixed(2) });
  r = (await ok('accountant', 'get', `/reports/daily-close?date=${today}`)).rows.find((x) => x.id === thbAcc.id);
  assert.equal(r.count.difference, '0.50');
  // ขายเงินสดบาทหลังนับ → ยอดระบบเปลี่ยน แจ้งให้นับใหม่
  await ok('manager', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.fitShock.id, qty: 1, unit_price_thb: 100000 }], payments: cashThb(100000), deliver_now: true });
  r = (await ok('accountant', 'get', `/reports/daily-close?date=${today}`)).rows.find((x) => x.id === thbAcc.id);
  assert.equal(r.count.changed_after, true);
  // ค่าผิด / วันอนาคต / กีบมีทศนิยม / สิทธิ์
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  await fail('accountant', 'post', '/finance/cash-counts', { date: tomorrow, account_id: lak.id, counted: '1' }, 400, 'INVALID_DATE');
  await fail('accountant', 'post', '/finance/cash-counts', { account_id: lak.id, counted: '10.5' }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', '/finance/cash-counts', { account_id: thbAcc.id, counted: '-1' }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', '/finance/cash-counts', { account_id: 999999, counted: '1' }, 400, 'INVALID_ACCOUNT');
  await fail('sales', 'post', '/finance/cash-counts', { account_id: lak.id, counted: '1' }, 403);
  // บันทึกการใช้งาน
  const log = (await ok('owner', 'get', '/audit-logs?entity=cash_count')).rows[0];
  assert.equal(log.detail.currency, 'THB');
});

test('ปิดขายติดหนี้ (D16) + ของพร้อม รอลูกค้ามารับ (C25)', async () => {
  // ปิดสวิตช์ → ขายเชื่อ/ผ่อนไม่ได้ทั้งหน้าขายและแปลงใบเสนอราคา · ขายสด/สั่งจองยังได้
  await fail('accountant', 'put', '/settings', { credit_enabled: false }, 403);
  await ok('owner', 'put', '/settings', { credit_enabled: false });
  assert.equal((await ok('sales', 'get', '/meta')).settings.credit_enabled, false);
  const w1 = (await ok('owner', 'get', '/warehouses')).rows[0];
  const p = await ok('owner', 'post', '/products', { name: 'Ready test', price_retail: 100000 });
  await fail('manager', 'post', '/sales-orders', { customer_id: S.cust.id, payment_term: 'credit', items: [{ item_type: 'product', product_id: p.id, qty: 1 }] }, 400, 'CREDIT_DISABLED');
  await fail('manager', 'post', '/sales-orders', { customer_id: S.cust.id, payment_term: 'installment', items: [{ item_type: 'product', product_id: p.id, qty: 1 }], installments: [{ due_date: today, amount_thb: 100000 }] }, 400, 'CREDIT_DISABLED');

  // สั่งจอง 2 ชิ้น มัดจำ 30% (ยังไม่มีของ) → ไม่อยู่ในรายการพร้อมรับ
  const o = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: p.id, qty: 2 }], deliver_now: false, payments: cashThb(60000) });
  assert.deepEqual([o.payment_term, o.total_thb, o.paid_thb], ['cash', 200000, 60000]);
  const ready = async () => (await ok('sales', 'get', '/sales-orders?ready=1&limit=100')).rows.map((x) => x.id);
  assert.ok(!(await ready()).includes(o.id), 'ยังไม่มีของ');
  // ของเข้า 1 ชิ้น → ยังไม่พอ · ครบ 2 ชิ้น → พร้อมรับ
  await ok('warehouse', 'post', '/stock/adjustments', { type: 'count', warehouse_id: w1.id, items: [{ product_id: p.id, counted_qty: 1 }] });
  assert.ok(!(await ready()).includes(o.id), 'ของไม่พอ');
  await ok('warehouse', 'post', '/stock/adjustments', { type: 'count', warehouse_id: w1.id, items: [{ product_id: p.id, counted_qty: 2 }] });
  assert.ok((await ready()).includes(o.id), 'ของครบ → พร้อมรับ');
  // ส่งของก่อนจ่ายครบไม่ได้ (บิลเงินสด) → จ่ายส่วนที่เหลือ 1,400 → ส่ง → หายจากรายการ
  await fail('sales', 'post', `/sales-orders/${o.id}/deliver`, {}, 409, 'PAYMENT_REQUIRED');
  await ok('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: cashThb(140000) });
  await ok('sales', 'post', `/sales-orders/${o.id}/deliver`, {});
  assert.ok(!(await ready()).includes(o.id), 'ส่งแล้ว');
  await ok('owner', 'put', '/settings', { credit_enabled: true });
});

test('D40: ส่งของพร้อมรับเงิน ทอนตามสกุลที่ส่งมา (change_currency) ไม่ใช่ LAK เสมอ', async () => {
  const p = await ok('owner', 'post', '/products', { name: 'D40 rim', price_retail: 100000 });
  const w1 = (await ok('owner', 'get', '/warehouses')).rows[0];
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const o = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: false, payments: cashThb(30000) });
  await ok('warehouse', 'post', '/stock/adjustments', { type: 'count', warehouse_id: w1.id, items: [{ product_id: p.id, counted_qty: 1 }] });
  // ค้าง 700 บาท จ่ายเงินสด 800 THB ตอนส่งของ → ทอน 100 THB (ก่อนแก้ server ทิ้ง change_currency แล้วทอนเป็น LAK)
  await ok('sales', 'post', `/sales-orders/${o.id}/deliver`, { payments: cashThb(80000), change_currency: 'THB' });
  const rows = await q(`SELECT c.currency, c.amount FROM cash_transactions c JOIN payments p ON p.id = c.ref_id AND c.ref_type = 'payment'
    WHERE p.order_id = ${o.id} AND c.source = 'change'`);
  assert.deepEqual(rows.map((r) => [r.currency, Number(r.amount)]), [['THB', 100]]);
  assert.equal((await ok('sales', 'get', `/sales-orders/${o.id}`)).paid_thb, 100000);
});

test('สั่งจอง: บันทึกการโทร + วันกำหนดรับ (D18), ยกเลิกแล้วริบมัดจำเป็นรายได้ (D17)', async () => {
  const p = await ok('owner', 'post', '/products', { name: 'Preorder rim', price_retail: 7000000 });
  // สั่งจอง 70,000 มัดจำ 30% = 21,000
  const o = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: false, payments: cashThb(2100000) });
  assert.equal(o.paid_thb, 2100000);
  const depBefore = (await ok('owner', 'get', '/finance/deposits')).total_thb;
  const prBefore = await ok('owner', 'get', `/reports/profit?from=${today}&to=${today}`);

  // โทรแจ้ง 2 ครั้ง → จำนวนครั้งในรายการบิล · ช่างไม่มีสิทธิ์
  await fail('technician', 'post', `/sales-orders/${o.id}/contacts`, { note: 'x' }, 403);
  await ok('sales', 'post', `/sales-orders/${o.id}/contacts`, { note: 'ໂທຄັ້ງທີ 1 ບໍ່ຮັບສາຍ' });
  let d = await ok('sales', 'post', `/sales-orders/${o.id}/contacts`, { note: 'ໂທຄັ້ງທີ 2 ຈະມາອາທິດໜ້າ' });
  assert.equal(d.contacts.length, 2);
  assert.equal(d.contacts[0].note, 'ໂທຄັ້ງທີ 2 ຈະມາອາທິດໜ້າ', 'ล่าสุดอยู่บน');
  const row = (await ok('sales', 'get', '/sales-orders?status=open&limit=200')).rows.find((x) => x.id === o.id);
  assert.equal(Number(row.contact_count), 2);

  // วันกำหนดรับ: ก่อนวันสั่งไม่ได้ · ตั้งวันนี้ → ยังไม่เกิน · ย้อนวันสั่ง+กำหนด (ฐานทดสอบ) → เกินกำหนด
  const past = (days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  await fail('sales', 'put', `/sales-orders/${o.id}/pickup-deadline`, { date: past(1) }, 400, 'INVALID_DATE');
  d = await ok('sales', 'put', `/sales-orders/${o.id}/pickup-deadline`, { date: today });
  assert.equal(d.pickup_deadline, today);
  const overdue = async () => (await ok('sales', 'get', '/sales-orders?pickup_overdue=1&limit=200')).rows.map((x) => x.id);
  assert.ok(!(await overdue()).includes(o.id), 'วันนี้ยังไม่เกิน');
  await m.sequelize.query('UPDATE sales_orders SET order_date = ?, pickup_deadline = ? WHERE id = ?', { replacements: [past(10), past(2), o.id] });
  assert.ok((await overdue()).includes(o.id), 'เกินกำหนด');

  // ยกเลิก: ไม่เลือกทาง → ต้องคืนหรือริบ · ริบต้องมีเหตุผล · ริบแล้ว: เงินในบัญชีไม่เปลี่ยน, มัดจำค้างลดลง, กำไรเพิ่ม 21,000
  const cashBefore = (await ok('owner', 'get', '/finance/accounts')).rows.map((a) => [a.id, a.balance]);
  await fail('sales', 'post', `/sales-orders/${o.id}/cancel`, {}, 400, 'REFUND_METHOD_REQUIRED');
  await fail('sales', 'post', `/sales-orders/${o.id}/cancel`, { deposit_action: 'forfeit' }, 400, 'REASON_REQUIRED');
  const c = await ok('sales', 'post', `/sales-orders/${o.id}/cancel`, { deposit_action: 'forfeit', reason: 'ໂທແຈ້ງ 5 ຄັ້ງ ບໍ່ມາຮັບຕາມກຳນົດ' });
  assert.equal(c.status, 'cancelled');
  assert.equal(c.forfeit.amount_thb, 2100000);
  assert.equal((await ok('owner', 'get', '/finance/accounts')).rows.map((a) => [a.id, a.balance]).toString(), cashBefore.toString(), 'ไม่มีเงินเข้า/ออก');
  assert.equal((await ok('owner', 'get', '/finance/deposits')).total_thb, depBefore - 2100000);
  const pr = await ok('owner', 'get', `/reports/profit?from=${today}&to=${today}`);
  assert.equal(pr.forfeited_deposits - (prBefore.forfeited_deposits || 0), 2100000);
  assert.equal(pr.net_profit - prBefore.net_profit, 2100000);
  const prLak = await ok('owner', 'get', `/reports/profit?from=${today}&to=${today}&currency=LAK`);
  assert.ok(prLak.forfeited_deposits > 0, 'รายงานกีบใช้เรตวันที่ริบ');
  // หลังยกเลิก: ยกเลิกรับเงิน/โทร/ตั้งกำหนดไม่ได้
  await fail('accountant', 'post', `/payments/${c.payments[0].id}/void`, null, 409, 'ORDER_CLOSED');
  await fail('sales', 'post', `/sales-orders/${o.id}/contacts`, {}, 409, 'ORDER_CLOSED');
  await fail('sales', 'put', `/sales-orders/${o.id}/pickup-deadline`, { date: null }, 409, 'ORDER_CLOSED');

  // ทางเลือกเดิม: ยกเลิกแล้วคืนเงิน ยังใช้ได้ (กรณีเจ้าของอยากคืนให้)
  const o2 = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: false, payments: cashThb(100000) });
  const c2 = await ok('sales', 'post', `/sales-orders/${o2.id}/cancel`, { refund_method: 'cash', reason: 'owner ok' });
  assert.equal(c2.forfeit, null);
});


test('สั่งจองต้องมีลูกค้าที่มีเบอร์ (D19) · ขายส่งของทันทีไม่ต้องมีลูกค้า', async () => {
  const p = await ok('owner', 'post', '/products', { name: 'D19 rim', price_retail: 500000 });
  const items = [{ item_type: 'product', product_id: p.id, qty: 1 }];
  await fail('sales', 'post', '/sales-orders', { items, deliver_now: false, payments: cashThb(100000) }, 400, 'PREORDER_CUSTOMER_REQUIRED');
  const noPhone = await ok('sales', 'post', '/customers', { name: 'No phone', type: 'general', price_level: 'retail' });
  await fail('sales', 'post', '/sales-orders', { customer_id: noPhone.id, items, deliver_now: false, payments: cashThb(100000) }, 400, 'PREORDER_PHONE_REQUIRED');
  await ok('sales', 'put', `/customers/${noPhone.id}`, { name: 'No phone', phone: '020 1234 5678', type: 'general', price_level: 'retail' });
  const o = await ok('sales', 'post', '/sales-orders', { customer_id: noPhone.id, items, deliver_now: false, payments: cashThb(100000) });
  assert.equal(o.status, 'open');
});

test('ชุดข้อมูลบัญชี: ทุก sheet รวมแล้วเท่ารายงานกำไร, สต็อก/ลูกหนี้-เจ้าหนี้ ณ วันสิ้นงวด, ของเสียหายแยกบรรทัด, ผู้ตรวจบัญชีอ่านอย่างเดียว', async () => {
  const past = (days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  const url = (from, to) => `/reports/accountant-pack?from=${from}&to=${to}`;
  // ทั้งช่วง (ข้อมูลจากเทสต์ก่อนหน้าทั้งหมด): R1–R9 ตรงทุกข้อ และเท่ากับ /reports/profit
  let pk = await ok('owner', 'get', url('2000-01-01', today));
  const pr = await ok('owner', 'get', `/reports/profit?from=2000-01-01&to=${today}`);
  for (const c of pk.checks) assert.ok(c.ok, `check ${c.key} ${c.account || ''}: pack ${c.pack} ≠ report ${c.report}`);
  assert.ok(pk.all_ok);
  const t = pk.summary.totals;
  assert.deepEqual([t.revenue, t.cost, t.gross_profit, t.other_income, t.forfeited_deposits, t.expenses, t.net_profit],
    [pr.revenue, pr.cost, pr.gross_profit, pr.other_income, pr.forfeited_deposits, pr.expenses, pr.net_profit]);
  assert.ok(pk.sales.length > 0 && pk.returns.length > 0 && pk.entries.length > 0 && pk.purchases.receipts.length > 0 && pk.forfeits.length > 0, 'มีข้อมูลทุก sheet');
  const sum = (rows, k) => rows.reduce((a, r) => a + r[k], 0);
  assert.equal(sum(pk.sales, 'revenue') - sum(pk.returns, 'amount'), pr.revenue, 'Σ ขายต่อใบส่ง − Σ คืน = รายได้');
  assert.equal(sum(pk.entries.filter((e) => e.kind === 'expense'), 'amount_thb'), pr.expenses, 'Σ รายจ่ายต่อรายการ = รายจ่าย');
  // กีบ: ปัดต่อใบแล้วรวม ต่างจากรายงานกีบ (ปัดผลรวม) ได้ไม่เกินจำนวนใบ
  const prLak = await ok('owner', 'get', `/reports/profit?from=2000-01-01&to=${today}&currency=LAK`);
  const docs = pk.sales.length + pk.returns.length + pk.entries.length + pk.forfeits.length;
  assert.ok(Math.abs(pk.summary.lak.net_profit - prLak.net_profit) <= docs, `LAK ${pk.summary.lak.net_profit} vs ${prLak.net_profit}`);
  // มูลค่าสต็อกสิ้นงวด (วันนี้) = รายงานสต็อก
  assert.equal(pk.stock.closing_value_thb, (await ok('owner', 'get', '/reports/stock')).total_value_thb);

  // รับสินค้าย้อนหลัง 5 วัน (ยังไม่จ่าย) → สต็อกและเจ้าหนี้ ณ เมื่อวานต้องเห็น ตามวันที่ในเอกสาร ไม่ใช่วันที่กดบันทึก
  const p = await ok('owner', 'post', '/products', { name: 'Accountant pack item', price_retail: 150000 });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 3, unit_price: 1000 }] });
  await ok('owner', 'post', `/purchase-orders/${po.id}/receive`, { receipt_date: past(5), items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  const y = await ok('owner', 'get', url(past(30), past(1)));
  for (const c of y.checks) assert.ok(c.ok, `ย้อนหลัง: check ${c.key} ${c.account || ''}: ${c.pack} ≠ ${c.report}`);
  assert.deepEqual(y.stock.rows.filter((r) => r.product_id === p.id).map((r) => [r.qty, r.value_thb]), [[3, 300000]]);
  assert.equal(y.purchases.receipts.find((r) => r.po_no === po.number).total_thb, 300000);
  assert.equal(y.balances.payables.find((r) => r.id === po.id).balance, '3000.00');
  const old = await ok('owner', 'get', url(past(30), past(6)));
  assert.ok(!old.stock.rows.some((r) => r.product_id === p.id), 'ก่อนวันรับยังไม่มีของ');
  assert.ok(!old.balances.payables.some((r) => r.id === po.id));

  // ของเสียหาย 1 ชิ้น (ต้นทุน 1,000) → บรรทัด "ขาดทุนของเสียหาย/ปรับยอด" เพิ่ม 100000 สตางค์ · กำไรสุทธิเดิมไม่เปลี่ยน
  pk = await ok('owner', 'get', url(today, today));
  const w = await m.Warehouse.findOne({ order: [['id', 'ASC']] });
  await ok('owner', 'post', '/stock/adjustments', { type: 'damage', warehouse_id: w.id, items: [{ product_id: p.id, qty: 1, reason: 'broken' }] });
  const pk2 = await ok('owner', 'get', url(today, today));
  assert.equal(pk2.summary.totals.stock_adjust_loss - pk.summary.totals.stock_adjust_loss, 100000);
  assert.equal(pk2.summary.totals.net_profit, pk.summary.totals.net_profit);
  assert.equal(pk2.summary.totals.net_after_stock_loss, pk2.summary.totals.net_profit - pk2.summary.totals.stock_adjust_loss);
  assert.ok(pk2.all_ok);

  // ขายส่งทันที 1 ชิ้น + สั่งจองมีมัดจำ → ลูกหนี้ 0, เงินรับล่วงหน้าแสดงบิลสั่งจอง
  await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: true, payments: cashThb(150000) });
  const pre = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: p.id, qty: 5 }], deliver_now: false, payments: cashThb(200000) });
  const pk3 = await ok('owner', 'get', url('2000-01-01', today));
  assert.ok(pk3.all_ok, JSON.stringify(pk3.checks.filter((c) => !c.ok)));
  assert.equal(pk3.balances.advances.find((r) => r.id === pre.id).balance, 200000);

  // สิทธิ์: ผู้ตรวจบัญชีดูได้ แต่บันทึกอะไรไม่ได้ · พนักงานขายดูชุดบัญชีไม่ได้
  await ok('auditor', 'get', url(today, today));
  await ok('auditor', 'get', `/reports/profit?from=${today}&to=${today}`);
  await ok('accountant', 'get', url(today, today));
  await fail('sales', 'get', url(today, today), null, 403);
  await fail('auditor', 'post', '/finance/entries', { kind: 'expense', category_id: 1, amount: '10.00', currency: 'THB' }, 403);
  await fail('auditor', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: true, payments: cashThb(150000) }, 403);
  await fail('auditor', 'post', `/purchase-orders/${po.id}/pay`, { amount: '10.00' }, 403);
  await fail('auditor', 'post', '/rates', { currency: 'LAK', rate: '600' }, 403);
  await fail('owner', 'get', url(today, past(1)), null, 400, 'INVALID_DATE');
});

// ---------- 2026-11-20: Product Master, Supplier Mapping & Smart Reordering (16 สถานการณ์ของเจ้าของ) ----------
const PM = {};
const count = async (model) => m[model].count();

test('PM-1..6: สินค้าแม่ + 3 รุ่นย่อย, SKU อัตโนมัติ TK-TYR, MPN/OEM, บาร์โค้ดผู้ผลิต + ภายใน, mapping supplier A', async () => {
  const cats = (await ok('owner', 'get', '/categories')).rows;
  PM.tyr = cats.find((c) => c.sku_prefix === 'TYR');
  PM.acc = cats.find((c) => c.sku_prefix === 'ACC');
  PM.brk = cats.find((c) => c.sku_prefix === 'BRK');
  assert.equal(cats.filter((c) => ['AUD', 'CAM', 'BRK'].includes(c.sku_prefix)).length, 3);
  PM.mich = await ok('owner', 'post', '/manufacturers', { name: 'Michelin', country: 'France' });
  PM.supA = await ok('owner', 'post', '/suppliers', { name: 'Tyre Supplier A', currency: 'THB' });
  PM.supB = await ok('owner', 'post', '/suppliers', { name: 'Tyre Supplier B', currency: 'THB' });
  PM.supC = await ok('owner', 'post', '/suppliers', { name: 'Tyre Supplier C', currency: 'THB' });
  const pmSvc = require('../src/services/productMasterService');
  const ean = (d12) => d12 + pmSvc.ean13Check(d12);
  PM.mfgBarcode = ean('352870123456');
  const wrongCheck = PM.mfgBarcode.slice(0, 12) + String((Number(PM.mfgBarcode[12]) + 1) % 10);

  await fail('sales', 'post', '/product-masters', { name: 'x' }, 403);
  await fail('owner', 'post', '/product-masters', { name: 'x', variants: [{ sku: 'MY-SKU' }] }, 400, 'SKU_AUTO');
  await fail('owner', 'post', '/product-masters', { name: 'x', variants: [{ barcodes: [{ code: wrongCheck }] }] }, 400, 'INVALID_BARCODE');
  const before = { masters: await count('ProductMaster'), variants: await count('Product') };
  const pm = await ok('owner', 'post', '/product-masters', {
    name: 'Michelin Primacy 4', category_id: PM.tyr.id, description: 'ยางเงียบ',
    variants: [
      { variant_name: '205/55R16', unit: 'ເສັ້ນ', price_retail: 350000, price_wholesale: 320000, price_dealer: 300000, min_stock: 4, specs: { size: '205/55R16' },
        part_numbers: [{ manufacturer_id: PM.mich.id, type: 'MPN', part_no: 'mi-205 55/16' }, { manufacturer: 'Toyota', type: 'OEM', part_no: '42611-0K010' }],
        barcodes: [{ code: PM.mfgBarcode, source: 'manufacturer' }],
        suppliers: [{ supplier_id: PM.supA.id, supplier_sku: 'A-MI-20555', purchase_unit: 'ແພັກ 4', conversion_factor: 4, moq: 1, pack_size: 4, lead_time_days: 7, is_preferred: true }] },
      { variant_name: '225/45R17', unit: 'ເສັ້ນ', price_retail: 420000, part_numbers: [{ manufacturer_id: PM.mich.id, part_no: 'MI-225-45-17' }] },
      { variant_name: '235/60R18', unit: 'ເສັ້ນ', price_retail: 480000 },
    ],
  });
  // 1) สินค้าแม่ 1 + รุ่นย่อย 3
  assert.equal(await count('ProductMaster'), before.masters + 1);
  assert.equal(await count('Product'), before.variants + 3);
  assert.equal(pm.variants.length, 3);
  // 2) SKU อัตโนมัติ เลขต่อกันตาม prefix หมวด
  const skus = pm.variants.map((v) => v.sku);
  assert.ok(skus.every((s) => /^TK-TYR-[0-9]{6}$/.test(s)), skus.join());
  const nums = skus.map((s) => Number(s.slice(-6)));
  assert.deepEqual(nums, [nums[0], nums[0] + 1, nums[0] + 2]);
  [PM.v1, PM.v2, PM.v3] = pm.variants;
  assert.equal(PM.v1.name, 'Michelin Primacy 4 205/55R16');
  assert.equal(PM.v1.category_id, PM.tyr.id);
  // 3) เลขอะไหล่: เก็บตามที่พิมพ์, MPN หลัก sync ไปที่สินค้า, OEM แยกผู้ผลิต
  const mpn = PM.v1.part_numbers.find((p) => p.type === 'MPN');
  assert.equal(mpn.part_no, 'mi-205 55/16');
  assert.equal(mpn.part_no_norm, 'MI2055516');
  assert.equal(mpn.manufacturer.name, 'Michelin');
  assert.equal(PM.v1.part_numbers.find((p) => p.type === 'OEM').manufacturer.name, 'Toyota');
  assert.equal(PM.v1.mpn, 'mi-205 55/16');
  // เลขเดียวกันคนละผู้ผลิตได้ · เลขอะไหล่ไม่ใช่ SKU
  const other = await ok('owner', 'post', '/product-masters', { name: 'Other brand tyre', category_id: PM.tyr.id, variants: [{ part_numbers: [{ manufacturer: 'Generic', part_no: 'MI-205-55-16' }] }] });
  assert.notEqual(other.variants[0].sku, 'MI-205-55-16');
  const amb = await ok('sales', 'get', '/products/lookup?code=MI2055516');
  assert.equal(amb.variant, null, 'เลขเดียวกัน 2 ผู้ผลิต → ไม่เดา');
  assert.equal(amb.candidates.length, 2);
  const byMan = await ok('sales', 'get', `/products/lookup?code=MI-205-55-16&manufacturer_id=${PM.mich.id}`);
  assert.equal(byMan.variant.id, PM.v1.id);
  // 4) บาร์โค้ดผู้ผลิต = ค่าหลัก (POS สแกนช่องเดิม)
  assert.equal(PM.v1.barcode, PM.mfgBarcode);
  assert.equal((await ok('sales', 'get', `/products/lookup?code=${PM.mfgBarcode}`)).match_by, 'barcode');
  await fail('owner', 'put', `/product-masters/${other.id}`, { variants: [{ id: other.variants[0].id, barcodes: [{ code: PM.mfgBarcode }] }] }, 409, 'BARCODE_TAKEN');
  // 5) บาร์โค้ดภายใน EAN-13 ขึ้นต้น 20 หลักตรวจสอบถูก · เรียกซ้ำได้ตัวเดิม
  const ib = await ok('owner', 'post', `/variants/${PM.v2.id}/barcodes/internal`);
  assert.match(ib.code, /^20[0-9]{11}$/);
  assert.ok(pmSvc.validEan13(ib.code));
  assert.equal(ib.source, 'internal');
  assert.equal((await ok('owner', 'post', `/variants/${PM.v2.id}/barcodes/internal`)).code, ib.code);
  assert.equal((await ok('owner', 'get', `/products/${PM.v2.id}`)).barcode, ib.code, 'ไม่มีบาร์โค้ดอื่น → ตัวภายในเป็นหลัก');
  // 6) mapping supplier A + เงื่อนไขซื้อ
  const sA = await ok('owner', 'get', `/variants/${PM.v1.id}/suppliers`);
  assert.equal(sA.rows.length, 1);
  assert.deepEqual([sA.rows[0].supplier_sku, sA.rows[0].conversion_factor, sA.rows[0].moq, sA.rows[0].lead_time_days, sA.rows[0].is_preferred], ['A-MI-20555', 4, 1, 7, true]);
  // รหัสซ้ำใน supplier เดียวกัน (คนละรุ่น) ไม่ได้ · คนละ supplier ใช้รหัสเดียวกันได้
  await fail('owner', 'post', `/variants/${PM.v2.id}/suppliers`, { supplier_id: PM.supA.id, supplier_sku: 'A-MI-20555' }, 409, 'SUPPLIER_CODE_TAKEN');
  await ok('owner', 'post', `/variants/${PM.v2.id}/suppliers`, { supplier_id: PM.supC.id, supplier_sku: 'A-MI-20555' });
  // SKU แก้ไม่ได้
  await fail('owner', 'put', `/product-masters/${pm.id}`, { variants: [{ id: PM.v1.id, sku: 'TK-TYR-999999' }] }, 400, 'SKU_LOCKED');
  await fail('owner', 'put', `/products/${PM.v1.id}`, { sku: 'NEW' }, 400, 'SKU_LOCKED');
  // หมวดที่ไม่มี prefix สร้างสินค้าไม่ได้ · prefix ซ้ำ/ผิดรูปแบบไม่ได้
  const noPrefix = await ok('owner', 'post', '/categories', { name: 'No prefix cat' });
  await fail('owner', 'post', '/product-masters', { name: 'y', category_id: noPrefix.id }, 409, 'CATEGORY_NO_PREFIX');
  await fail('owner', 'put', `/categories/${noPrefix.id}`, { sku_prefix: 'TYR' }, 409, 'DUPLICATE');
  await fail('owner', 'put', `/categories/${noPrefix.id}`, { sku_prefix: 'TOO-LONG' }, 400, 'INVALID_VALUE');
  PM.master = pm;
});

test('PM-SKU: บันทึกพร้อมกัน 8 คำขอ → SKU ไม่ชน เลขต่อกัน', async () => {
  const res = await Promise.all(Array.from({ length: 8 }, (_, i) => call('owner', 'post', '/products', { name: `Brake pad ${i}`, category_id: PM.brk.id, price_retail: 100000 })));
  assert.deepEqual(res.map((r) => r.status), Array(8).fill(200), JSON.stringify(res.map((r) => r.body.error).filter(Boolean)));
  const skus = res.map((r) => r.body.sku);
  assert.equal(new Set(skus).size, 8);
  const nums = skus.map((s) => Number(s.slice(-6))).sort((a, b) => a - b);
  assert.deepEqual(nums, Array.from({ length: 8 }, (_, i) => nums[0] + i));
  assert.ok(skus.every((s) => s.startsWith('TK-BRK-')));
  assert.equal(new Set(res.map((r) => r.body.master_id)).size, 8, 'แต่ละตัวได้สินค้าแม่ของตัวเอง');
});

test('PM-7,15,16: PO supplier A (หน่วยซื้อ ແພັກ 4, ส่วนลด, VAT 7%) → รับ 2 ครั้ง → ล็อต FIFO ต่อเส้น · สแนปช็อต PO ไม่เปลี่ยน', async () => {
  // 2 แพ็ก × 8,000.00 = 16,000.00 − ส่วนลด 1,000.00 = 15,000.00 + VAT 7% 1,050.00 = 16,050.00 บาท
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: PM.supA.id, items: [{ product_id: PM.v1.id, qty: 2, unit_price: '8000', discount_amount: '1000', tax_rate: '7' }] });
  const it = po.items[0];
  assert.equal(po.total_amount, '16050.00');
  assert.deepEqual([it.sku, it.name, it.mpn, it.supplier_code, it.purchase_unit, it.conversion_factor, it.discount_amount, it.tax_amount, it.line_total],
    [PM.v1.sku, 'Michelin Primacy 4 205/55R16', 'mi-205 55/16', 'A-MI-20555', 'ແພັກ 4', 4, '1000.00', '1050.00', '16050.00']);
  await fail('manager', 'post', '/purchase-orders', { supplier_id: PM.supA.id, items: [{ product_id: PM.v1.id, qty: 1, unit_price: '100', discount_amount: '100.01' }] }, 400, 'INVALID_NUMBER');
  assert.equal(await qtyOf(PM.v1.id), 0, 'PO ไม่เปลี่ยน stock');
  // รับ 1 แพ็ก = 4 เส้น · มูลค่า 16,050 × 1/2 = 8,025.00 → ต้นทุน/เส้น 2,006.25
  await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: it.id, qty: 1, lot_code: 'DOT 0126' }] });
  await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: it.id, qty: 1 }] });
  assert.equal(await qtyOf(PM.v1.id), 8);
  const lots = await m.StockLot.findAll({ where: { product_id: PM.v1.id }, order: [['id', 'ASC']] });
  assert.deepEqual(lots.map((l) => [l.qty_in, l.unit_cost_thb]), [[4, 200625], [4, 200625]]);
  const full = await ok('owner', 'get', `/purchase-orders/${po.id}`);
  assert.equal(full.status, 'received');
  assert.equal(full.received_amount, '16050.00');
  assert.deepEqual(full.receipts.map((r) => [r.items[0].qty, r.items[0].stock_qty, r.items[0].conversion_factor, r.goods_thb]), [[1, 4, 4, 802500], [1, 4, 4, 802500]]);
  assert.equal((await ok('owner', 'get', `/variants/${PM.v1.id}/suppliers`)).rows[0].last_purchase_price, '8000.00');
  // เปลี่ยนชื่อ/ราคาสินค้าภายหลัง → PO เก่าและต้นทุนล็อตไม่เปลี่ยน
  await ok('owner', 'put', `/product-masters/${PM.master.id}`, { name: 'Michelin Primacy 4 ST', variants: [{ id: PM.v1.id, price_retail: 370000, cost_price: 1 }] });
  const again = await ok('owner', 'get', `/purchase-orders/${po.id}`);
  assert.equal(again.items[0].name, 'Michelin Primacy 4 205/55R16');
  assert.equal(again.items[0].product.name, 'Michelin Primacy 4 ST 205/55R16', 'สินค้าปัจจุบันเปลี่ยนแล้ว');
  assert.deepEqual((await m.StockLot.findAll({ where: { product_id: PM.v1.id } })).map((l) => l.unit_cost_thb), [200625, 200625]);
  // FIFO ขาย 5 เส้น → ต้นทุน 5 × 2,006.25 = 10,031.25
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: PM.v1.id, qty: 5 }], deliver_now: true, payments: cashThb(1850000) });
  const so = await ok('owner', 'get', `/sales-orders/${o.id}`);
  assert.equal(so.items[0].cost_thb, 1003125);
  assert.equal(await qtyOf(PM.v1.id), 3);
  // คืน supplier อ้างล็อตของใบรับเดิม: ล็อตของ PO นี้เหลือ 3 เส้น คืน 1 แพ็ก (4 เส้น) ไม่ได้
  await fail('manager', 'post', `/purchase-orders/${po.id}/return`, { items: [{ po_item_id: it.id, qty: 1 }] }, 409, 'RECEIPT_STOCK_USED');
  PM.poA = po;
});

test('PM-8,9: ประวัติซื้อ → สั่งซ้ำจาก PO เก่า = PO ใหม่ ใช้รุ่นย่อยเดิม ไม่สร้างสินค้า/รุ่นซ้ำ · PO เก่าไม่ถูกแตะ', async () => {
  const hist = await ok('manager', 'get', `/suppliers/${PM.supA.id}/purchase-history?group=variant`);
  const h = hist.rows.find((r) => r.product_id === PM.v1.id);
  assert.deepEqual([h.sku, h.mpn, h.supplier_code, h.unit_price, h.purchase_unit, h.qty, h.times], [PM.v1.sku, 'mi-205 55/16', 'A-MI-20555', '8000.00', 'ແພັກ 4', 2, 1]);
  const draft = await ok('manager', 'get', `/purchase-orders/reorder/${PM.poA.id}`);
  assert.equal(draft.items.length, 1);
  assert.deepEqual([draft.items[0].product_id, draft.items[0].qty, draft.items[0].unit_price, draft.items[0].supplier_code, draft.items[0].conversion_factor, draft.items[0].moq],
    [PM.v1.id, 2, '8000.00', 'A-MI-20555', 4, 1]);
  const before = { masters: await count('ProductMaster'), variants: await count('Product'), codes: await count('SupplierProductCode'), poA: JSON.stringify((await ok('owner', 'get', `/purchase-orders/${PM.poA.id}`)).items) };
  const re = await ok('manager', 'post', `/purchase-orders/${PM.poA.id}/reorder`, {});
  assert.notEqual(re.id, PM.poA.id);
  assert.equal(re.items[0].product_id, PM.v1.id);
  assert.equal(re.items[0].name, 'Michelin Primacy 4 ST 205/55R16', 'สแนปช็อตใหม่ = ชื่อปัจจุบัน');
  assert.equal(re.items[0].conversion_factor, 4);
  assert.equal(re.total_amount, '16000.00');
  assert.equal(await count('ProductMaster'), before.masters);
  assert.equal(await count('Product'), before.variants);
  assert.equal(await count('SupplierProductCode'), before.codes);
  assert.equal(JSON.stringify((await ok('owner', 'get', `/purchase-orders/${PM.poA.id}`)).items), before.poA, 'PO เก่าไม่เปลี่ยน');
  // ซื้อบ่อย (จากประวัติจริง)
  const fq = await ok('manager', 'get', `/suppliers/${PM.supA.id}/purchase-history?frequent=1`);
  assert.equal(fq.rows[0].id, PM.v1.id);
  assert.equal(fq.rows[0].times, 2);
  // รับของ PO ใหม่ แล้วคืนจากล็อตของ PO ใหม่ได้ ต้นทุนคืน = ต้นทุนล็อตที่รับ
  await ok('warehouse', 'post', `/purchase-orders/${re.id}/receive`, { items: [{ po_item_id: re.items[0].id, qty: 2 }] });
  const ret = await ok('manager', 'post', `/purchase-orders/${re.id}/return`, { items: [{ po_item_id: re.items[0].id, qty: 1 }] });
  const ri = ret.returns[0].items;
  assert.equal(ri.reduce((a, x) => a + x.stock_qty, 0), 4);
  assert.ok(ri.every((x) => x.goods_receipt_item_id === ret.receipts[0].items[0].id), 'อ้างใบรับของ PO นี้');
  assert.equal(ri.reduce((a, x) => a + x.cost_thb, 0), 4 * 200000, 'ต้นทุนคืน = 8,000 ÷ 4 ต่อเส้น');
  assert.equal(ret.returns[0].amount, '8000.00');
  assert.equal(await qtyOf(PM.v1.id), 3 + 8 - 4);
  const griA = (await m.GoodsReceiptItem.findAll({ where: { po_item_id: PM.poA.items[0].id } })).map((x) => x.id);
  const lotsA = await m.StockLot.findAll({ where: { goods_receipt_item_id: { [m.Op.in]: griA } } });
  assert.equal(lotsA.reduce((a, l) => a + l.qty_remaining, 0), 3, 'ล็อตของ PO แรกไม่ถูกแตะ');
  PM.poA2 = re;
});

test('PM-10..12: ซื้อรุ่นเดียวกันจาก supplier B — หาด้วย MPN, ถามรหัส B ครั้งเดียว, ไม่คัดลอกรหัส A, สั่งซ้ำจาก B', async () => {
  const found = await ok('manager', 'get', `/products/lookup?code=${encodeURIComponent('MI 205-55-16')}&manufacturer=Michelin&supplier_id=${PM.supB.id}`);
  assert.equal(found.variant.id, PM.v1.id);
  assert.equal(found.variant.has_mapping, false);
  assert.equal(found.variant.supplier_code, null, 'ไม่เอารหัสของ A มาใช้');
  assert.equal(found.variant.conversion_factor, 1, 'เงื่อนไขของ A ไม่ติดมา');
  const variantsBefore = await count('Product');
  const poB = await ok('manager', 'post', '/purchase-orders', { supplier_id: PM.supB.id, items: [{ product_id: PM.v1.id, qty: 4, unit_price: '1950', supplier_code: 'B-778' }] });
  assert.equal(poB.items[0].supplier_code, 'B-778');
  assert.equal(poB.items[0].conversion_factor, 1);
  assert.equal(await count('Product'), variantsBefore, 'ไม่สร้างรุ่นใหม่');
  const s = await ok('manager', 'get', `/variants/${PM.v1.id}/suppliers`);
  assert.deepEqual(s.rows.map((r) => [r.supplier_id, r.supplier_sku]).sort((a, b) => a[0] - b[0]), [[PM.supA.id, 'A-MI-20555'], [PM.supB.id, 'B-778']]);
  // บันทึกแล้ว ครั้งต่อไปไม่ต้องถาม · ส่งรหัสอื่นมา = แจ้ง ไม่เขียนทับ
  const look2 = await ok('manager', 'get', `/products/lookup?code=B-778&supplier_id=${PM.supB.id}`);
  assert.deepEqual([look2.match_by, look2.variant.supplier_code, look2.variant.last_purchase_price], ['supplier_code', 'B-778', '1950.00']);
  await fail('manager', 'post', '/purchase-orders', { supplier_id: PM.supB.id, items: [{ product_id: PM.v1.id, qty: 1, unit_price: '1', supplier_code: 'B-999' }] }, 409, 'SUPPLIER_CODE_MISMATCH');
  await fail('manager', 'get', `/products/lookup?code=A-MI-20555&supplier_id=${PM.supB.id}`, null, 404);
  // สั่งซ้ำจาก B ใช้รหัส/ราคาของ B
  const reB = await ok('manager', 'post', `/purchase-orders/${poB.id}/reorder`, {});
  assert.deepEqual([reB.supplier_id, reB.items[0].supplier_code, reB.items[0].unit_price, reB.items[0].qty], [PM.supB.id, 'B-778', '1950.00', 4]);
  const a = (await ok('manager', 'get', `/variants/${PM.v1.id}/suppliers`)).rows.find((r) => r.supplier_id === PM.supA.id);
  assert.deepEqual([a.supplier_sku, a.conversion_factor, a.is_preferred], ['A-MI-20555', 4, true], 'supplier A ไม่ถูกแตะ');
  // เพิ่มรายการใน PO ที่ยังไม่รับ
  const added = await ok('manager', 'post', `/purchase-orders/${reB.id}/items`, { items: [{ product_id: PM.v3.id, qty: 2, unit_price: '2400', supplier_code: 'B-780' }] });
  assert.equal(added.items.length, 2);
  assert.equal(added.total_amount, '12600.00');
  await fail('manager', 'post', `/purchase-orders/${reB.id}/items`, { items: [{ product_id: PM.v3.id, qty: 1, unit_price: '1' }] }, 400, 'DUPLICATE_ITEM');
  const all = await ok('owner', 'get', `/purchase-history?product_id=${PM.v1.id}`);
  assert.deepEqual([...new Set(all.rows.map((r) => r.supplier.id))].sort(), [PM.supA.id, PM.supB.id].sort());
  await fail('sales', 'get', '/purchase-history', null, 403);
});

test('PM-13,14: นำเข้าไฟล์ Excel ของ supplier B 2 ครั้ง → จับคู่ตามลำดับ, บันทึก mapping, ครั้งที่ 2 ไม่สร้างซ้ำ', async () => {
  const rows = [
    { supplier_sku: 'B-778', name: 'MICHELIN 205/55R16', unit_price: '1,940', qty: '8' }, // 1) รหัส B ที่บันทึกไว้
    { supplier_sku: 'B-779', part_no: 'MI 225 45 17', manufacturer: 'Michelin', unit_price: '2300', qty: '4' }, // 2) ผู้ผลิต + เลขอะไหล่
    { supplier_sku: 'B-781', name: 'Michelin Primacy 4 ST 235/60R18', unit_price: '2400', qty: '2' }, // 3) ชื่อตรงในแคตตาล็อก
    { supplier_sku: 'B-NEW-1', name: 'Valve cap chrome', part_no: 'VC-01', detail: 'Chrome\nPower: 720W at 12V', unit_price: '50', qty: '20' }, // 4) ไม่เจอ → สร้างเมื่อยืนยัน
    { supplier_sku: 'B-NEW-2', name: 'Tyre bag', unit_price: '30', qty: '5' }, // 4) จับคู่เอง
  ];
  const dry = await ok('manager', 'post', `/suppliers/${PM.supB.id}/import`, { rows, dry_run: true });
  assert.deepEqual(dry.rows.map((r) => r.match_by), ['supplier_code', 'part_number', 'name', null, null]);
  assert.deepEqual(dry.rows.slice(0, 3).map((r) => r.variant_id), [PM.v1.id, PM.v2.id, PM.v3.id]);
  assert.deepEqual([dry.summary.matched, dry.summary.unmatched], [3, 2]);
  const before = { masters: await count('ProductMaster'), variants: await count('Product') };
  await fail('warehouse', 'post', `/suppliers/${PM.supB.id}/import`, { rows, dry_run: true }, 403);
  // สร้างสินค้าใหม่ต้องมีหน่วยนับ → ไม่มีหน่วย = ไม่บันทึกอะไรเลย
  await fail('manager', 'post', `/suppliers/${PM.supB.id}/import`, { rows, dry_run: false, mappings: [{ row: 4, create: { category_id: PM.acc.id } }] }, 400, 'REQUIRED');
  assert.equal(await count('Product'), before.variants);
  const mappings = [{ row: 4, create: { category_id: PM.acc.id, unit: ' ອັນ ' } }, { row: 5, variant_id: PM.v3.id }];
  const r1 = await ok('manager', 'post', `/suppliers/${PM.supB.id}/import`, { rows, dry_run: false, mappings, file_name: 'supplierB-2026-11.xlsx' });
  assert.equal(r1.summary.created, 1);
  assert.equal((await m.Product.findByPk(r1.items.find((i) => i.row === 4).id)).unit, 'ອັນ', 'หน่วยนับตามที่เลือก (ตัดช่องว่าง)');
  assert.ok(await m.Unit.findOne({ where: { name: 'ອັນ' } }), 'หน่วยใหม่ถูกเพิ่มในตารางหน่วย');
  assert.equal(await count('Product'), before.variants + 1);
  assert.equal(await count('ProductMaster'), before.masters + 1);
  const cap = r1.items.find((i) => i.row === 4);
  assert.match(cap.sku, /^TK-ACC-/);
  // ช่องรายละเอียดในไฟล์ → สินค้าใหม่ + สินค้าแม่ (ขึ้นบรรทัดใหม่ได้)
  const capRow = await m.Product.findByPk(cap.id);
  assert.equal(capRow.description, 'Chrome\nPower: 720W at 12V');
  assert.equal((await m.ProductMaster.findByPk(capRow.master_id)).description, 'Chrome\nPower: 720W at 12V');
  assert.equal(cap.supplier_code, 'B-NEW-1');
  assert.equal(cap.mpn, 'VC-01');
  assert.deepEqual(r1.items.map((i) => [i.row, i.qty, i.unit_price]), [[1, 8, '1940.00'], [2, 4, '2300.00'], [3, 2, '2400.00'], [4, 20, '50.00'], [5, 5, '30.00']]);
  const codesAfter1 = await count('SupplierProductCode');
  assert.equal((await m.SupplierProductCode.findOne({ where: { supplier_id: PM.supB.id, variant_id: PM.v2.id } })).supplier_sku, 'B-779');
  assert.equal((await m.SupplierProductCode.findOne({ where: { supplier_id: PM.supB.id, variant_id: PM.v3.id } })).supplier_sku, 'B-780', 'รหัสเดิมไม่ถูกเขียนทับ');
  assert.equal((await m.SupplierProductCode.findOne({ where: { supplier_id: PM.supA.id, variant_id: PM.v1.id } })).supplier_sku, 'A-MI-20555', 'ไม่แตะ supplier อื่น');
  // นำเข้าไฟล์เดิมซ้ำ: แถวที่บันทึก mapping แล้วจับคู่ด้วยรหัส B → ไม่สร้างสินค้า/mapping ซ้ำ
  rows[3].detail = 'changed in the file'; // นำเข้าซ้ำ: รายละเอียดของสินค้าที่มีอยู่แล้วต้องไม่ถูกแก้
  const dry2 = await ok('manager', 'post', `/suppliers/${PM.supB.id}/import`, { rows, dry_run: true });
  assert.deepEqual(dry2.rows.map((r) => r.match_by), ['supplier_code', 'supplier_code', 'name', 'supplier_code', null]);
  const r2 = await ok('manager', 'post', `/suppliers/${PM.supB.id}/import`, { rows, dry_run: false, mappings: [{ row: 5, variant_id: PM.v3.id }] });
  assert.equal((await m.Product.findByPk(cap.id)).description, 'Chrome\nPower: 720W at 12V');
  assert.equal(r2.summary.created, 0);
  assert.equal(await count('Product'), before.variants + 1);
  assert.equal(await count('ProductMaster'), before.masters + 1);
  assert.equal(await count('SupplierProductCode'), codesAfter1);
  assert.equal(await m.SupplierImport.count({ where: { supplier_id: PM.supB.id } }), 2);
  // รายการที่ได้ใส่ PO ได้ทันที (รหัส supplier มาจาก mapping ของ B)
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: PM.supB.id, items: r2.items.filter((i) => i.row !== 5).map((i) => ({ product_id: i.id, qty: i.qty, unit_price: i.unit_price })) });
  assert.deepEqual(po.items.map((i) => i.supplier_code), ['B-778', 'B-779', 'B-780', 'B-NEW-1']);
});

test('PM: ค้นแคตตาล็อกด้วยเลขอะไหล่/รหัส supplier/บาร์โค้ด + ซ่อนราคาซื้อ + ความถูกต้องรวม', async () => {
  const s1 = await ok('manager', 'get', `/products/search?q=2055516&supplier_id=${PM.supB.id}`);
  assert.ok(s1.rows.some((r) => r.id === PM.v1.id && r.supplier_code === 'B-778' && r.last_purchase_price));
  assert.ok((await ok('manager', 'get', '/products/search?q=A-MI-20555')).rows.some((r) => r.id === PM.v1.id));
  assert.ok((await ok('manager', 'get', `/products/search?q=${PM.mfgBarcode}`)).rows.some((r) => r.id === PM.v1.id));
  assert.ok((await ok('sales', 'get', '/products?q=42611-0K010')).rows.some((r) => r.id === PM.v1.id), 'ค้นหน้าขายด้วยเลข OEM');
  const sales = await ok('sales', 'get', `/products/search?q=2055516&supplier_id=${PM.supB.id}`);
  assert.equal(sales.rows.find((r) => r.id === PM.v1.id).last_purchase_price, undefined);
  const mine = await ok('manager', 'get', `/suppliers/${PM.supB.id}/products`);
  assert.ok(mine.count >= 4 && mine.rows.every((r) => r.has_mapping));
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  assert.deepEqual(await q(`SELECT l.product_id FROM (SELECT product_id, SUM(qty_remaining) s FROM stock_lots GROUP BY product_id) l
    JOIN (SELECT product_id, SUM(qty) s FROM stock_movements GROUP BY product_id) mv ON mv.product_id = l.product_id WHERE l.s <> mv.s`), []);
  // ยอด PO = Σ line_total + ค่าขนส่ง (ทุก PO)
  assert.deepEqual(await q(`SELECT p.id FROM purchase_orders p JOIN (SELECT po_id, SUM(line_total) s FROM purchase_order_items GROUP BY po_id) i ON i.po_id = p.id
    WHERE p.total_amount <> i.s + p.shipping_amount + p.supplier_charge_amount`), []);
  // ใบรับ: goods_amount = Σ มูลค่าสุทธิของรายการ (สกุล PO) · PO รับครบ: ค่าขนส่ง/ค่าใช้จ่ายอื่นกระจายครบ
  assert.deepEqual(await q(`SELECT p.id FROM purchase_orders p JOIN (SELECT po_id, SUM(shipping_amount) sh, SUM(charge_amount) ch FROM goods_receipts GROUP BY po_id) g ON g.po_id = p.id
    WHERE p.status = 'received' AND (g.sh <> p.shipping_amount OR g.ch <> p.supplier_charge_amount)`), []);
  // ใบรับ: stock ที่เข้า = qty × ตัวคูณ
  assert.deepEqual(await q('SELECT id FROM goods_receipt_items WHERE stock_qty <> qty * conversion_factor'), []);
});

test('D31: ราคาล่าสุด = รับจริงก่อน → สั่งแล้วยังไม่รับ · ยกเลิกไม่นับ · แยกหน่วยซื้อ · แยก supplier · สั่งซ้ำบางรายการ · ซ่อนราคา', async () => {
  const sup = await ok('owner', 'post', '/suppliers', { name: 'Price Rule Co', currency: 'THB' });
  const other = await ok('owner', 'post', '/suppliers', { name: 'Other Price Co', currency: 'THB' });
  const a = await ok('owner', 'post', '/products', { name: 'Price rule A', unit: 'ຊິ້ນ', price_retail: 50000 });
  const b = await ok('owner', 'post', '/products', { name: 'Price rule B', unit: 'ຊິ້ນ', price_retail: 50000 });
  const last = async (sid, vid) => (await ok('owner', 'get', `/variants/${vid}/suppliers`)).rows.find((r) => r.supplier_id === sid);
  const pick = (r) => [r?.last_purchase_price ?? null, r?.last_price_source ?? null];

  // 1) PO ที่ 100 (VAT 7%, ส่วนลด 10) → ยังไม่รับ = ordered
  const po1 = await ok('manager', 'post', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: a.id, qty: 2, unit_price: '100', discount_amount: '10', tax_rate: '7' }] });
  assert.deepEqual(pick(await last(sup.id, a.id)), ['100.00', 'ordered']);
  // 2) รับของ → received พร้อม VAT/ส่วนลด/หน่วย/จำนวน
  await ok('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: po1.items[0].id, qty: 2 }] });
  const r1 = await last(sup.id, a.id);
  assert.deepEqual([...pick(r1), r1.last_tax_rate, r1.last_discount_amount, r1.last_purchase_unit, r1.last_qty, r1.last_po_id], ['100.00', 'received', '7.00', '10.00', 'ຊິ້ນ', 2, po1.id]);
  // 3) PO ใหม่ที่ 120 ยังไม่รับ → ราคาที่ใช้ยังเป็น 100 ที่รับจริง
  const po2 = await ok('manager', 'post', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: a.id, qty: 1, unit_price: '120' }, { product_id: b.id, qty: 3, unit_price: '50' }] });
  assert.deepEqual(pick(await last(sup.id, a.id)), ['100.00', 'received']);
  assert.deepEqual(pick(await last(sup.id, b.id)), ['50.00', 'ordered'], 'ไม่เคยรับ → ใช้ราคา PO ที่สั่งแล้ว');
  // 4) supplier อื่นซื้อ A ที่ 999 → ไม่กระทบราคา/ประวัติของ supplier นี้
  await ok('manager', 'post', '/purchase-orders', { supplier_id: other.id, items: [{ product_id: a.id, qty: 1, unit_price: '999' }] });
  assert.deepEqual(pick(await last(sup.id, a.id)), ['100.00', 'received']);
  assert.deepEqual(pick(await last(other.id, a.id)), ['999.00', 'ordered']);
  const hist = await ok('manager', 'get', `/suppliers/${sup.id}/purchase-history?group=variant`);
  assert.ok(hist.rows.every((r) => r.supplier.id === sup.id), 'ประวัติเฉพาะ supplier ที่เลือก');
  const ha = hist.rows.find((r) => r.product_id === a.id);
  assert.deepEqual([ha.unit_price, ha.last_purchase_price, ha.last_price_source, ha.times], ['120.00', '100.00', 'received', 2], 'แถวล่าสุด 120 แต่ราคาที่ใช้สั่ง = 100 ที่รับจริง');
  // 5) สั่งซ้ำบางรายการจาก PO2 → PO ใหม่มีเฉพาะ B ราคา 50 · PO2 ไม่เปลี่ยน
  const po2Before = JSON.stringify((await ok('owner', 'get', `/purchase-orders/${po2.id}`)).items);
  const draft = await ok('manager', 'get', `/purchase-orders/reorder/${po2.id}`);
  assert.deepEqual(draft.items.map((i) => [i.product_id, i.unit_price]), [[a.id, '100.00'], [b.id, '50.00']], 'ร่างสั่งซ้ำใช้ราคาที่รับจริง');
  const re = await ok('manager', 'post', `/purchase-orders/${po2.id}/reorder`, { items: [{ product_id: b.id, qty: 4, unit_price: '50' }] });
  assert.deepEqual(re.items.map((i) => [i.product_id, i.qty]), [[b.id, 4]]);
  assert.equal(JSON.stringify((await ok('owner', 'get', `/purchase-orders/${po2.id}`)).items), po2Before, 'PO เก่าไม่เปลี่ยน');
  // 6) ยกเลิก PO ที่ยังไม่รับ → ราคาของ B ถอยไป PO ที่เหลือ (ใบสั่งซ้ำ) · ยกเลิกทุกใบ → ไม่มีราคา
  await ok('manager', 'post', `/purchase-orders/${re.id}/cancel`, {});
  assert.deepEqual(pick(await last(sup.id, b.id)), ['50.00', 'ordered']);
  await ok('manager', 'post', `/purchase-orders/${po2.id}/cancel`, {});
  assert.deepEqual(pick(await last(sup.id, b.id)), [null, null], 'PO ยกเลิกไม่นับเป็นราคา');
  assert.deepEqual(pick(await last(sup.id, a.id)), ['100.00', 'received']);
  // 7) เปลี่ยนหน่วยซื้อเป็น ກ່ອງ ×4 → ราคาของหน่วย ຊິ້ນ ใช้ไม่ได้ · PO ใหม่เป็นกล่อง → ราคากล่อง
  await ok('owner', 'post', `/variants/${a.id}/suppliers`, { supplier_id: sup.id, purchase_unit: 'ກ່ອງ', conversion_factor: 4 });
  assert.deepEqual(pick(await last(sup.id, a.id)), [null, null], 'ราคาคนละหน่วยไม่นำมาใช้');
  await ok('manager', 'post', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: a.id, qty: 1, unit_price: '380' }] });
  const box = await last(sup.id, a.id);
  assert.deepEqual([...pick(box), box.last_purchase_unit], ['380.00', 'ordered', 'ກ່ອງ']);
  // 8) ผู้ไม่มีสิทธิ์ดูต้นทุน: ไม่เห็นราคา/ส่วนลด/เรต แต่เห็นที่มาและหน่วย
  const wh = await ok('warehouse', 'get', `/suppliers/${sup.id}/purchase-history?group=variant`);
  const wa = wh.rows.find((r) => r.product_id === a.id);
  assert.deepEqual([wa.last_purchase_price, wa.last_discount_amount, wa.last_exchange_rate, wa.unit_price], [undefined, undefined, undefined, undefined]);
  // 9) noCostInput: คลังแก้สินค้าได้ แต่ส่งต้นทุนมาไม่ถูกบันทึก
  const costBefore = (await m.Product.findByPk(PM.v1.id)).cost_price;
  await ok('warehouse', 'put', `/product-masters/${PM.master.id}`, { variants: [{ id: PM.v1.id, cost_price: 1 }] });
  assert.equal((await m.Product.findByPk(PM.v1.id)).cost_price, costBefore, 'คลังส่ง cost_price มา → ไม่เปลี่ยน');
});

test('D34: ใบเสนอราคา Profender — ส่วนลด 25% ทุกรายการ, ค่าใช้จ่ายอื่นจาก supplier ตามยอดยืนยัน (ไม่คิด VAT ซ้ำ), รับ 2 ครั้ง, ต้นทุนอัตโนมัติ, เจ้าหนี้หลังส่วนลด', async () => {
  const sup = await ok('owner', 'post', '/suppliers', { name: 'Profender test', currency: 'THB' });
  const mk = (name) => ok('owner', 'post', '/products', { name, unit: 'ຊິ້ນ', price_retail: 6000 });
  const [a, b, c] = [await mk('Shock MG4-4680A50'), await mk('Shock MG4-4680A51'), await mk('Bush 598')];
  // ราคาในใบ (ไม่รวม VAT) · ส่วนลด 25% ต่อรายการ ปัดทีละรายการ · ไม่ใส่ VAT ต่อรายการ
  const lines = [[a, 2, '5303.74', '2651.87'], [b, 4, '3644.86', '3644.86'], [c, 1, '598.13', '149.53']];
  const body = {
    supplier_id: sup.id, supplier_charge_amount: '1222.50', supplier_charge_note: 'ใบเสนอราคาเขียน VAT 7% (ยอดยืนยันจาก supplier)',
    items: lines.map(([p, qty, unit_price, discount_amount]) => ({ product_id: p.id, qty, unit_price, discount_amount })),
  };
  await fail('manager', 'post', '/purchase-orders', { ...body, supplier_charge_amount: -1 }, 400, 'INVALID_NUMBER');
  const po = await ok('manager', 'post', '/purchase-orders', body);
  // สินค้าหลังลด 7,955.61 + 10,934.58 + 448.60 = 19,338.79 + ค่าใช้จ่ายอื่น 1,222.50
  assert.equal(po.total_amount, '20561.29');
  assert.equal(po.supplier_charge_amount, '1222.50');
  assert.ok(po.items.every((i) => i.tax_amount === '0.00'), 'ไม่คิด VAT ซ้ำ');
  assert.equal((await ok('warehouse', 'get', `/purchase-orders/${po.id}`)).supplier_charge_amount, undefined, 'คลังไม่เห็นยอดซื้อ');

  // จ่ายบางส่วนก่อน (ยอดจ่ายได้ไม่เกินยอด PO)
  await fail('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: '20561.30', method: 'transfer' }, 409, 'OVER_PAYMENT');
  await ok('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: '10000', method: 'transfer' });

  const item = (p) => po.items.find((i) => i.product_id === p.id);
  // รับครั้งที่ 1: A ครบ 2 ชิ้น → ค่าใช้จ่ายอื่น round(1,222.50 × 7,955.61 / 19,338.79) = 502.91
  let r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item(a).id, qty: 2 }] });
  let gr = r.receipts.at(-1);
  assert.equal(gr.charge_amount, '502.91');
  assert.equal(gr.goods_amount, '7955.61');
  assert.equal(gr.landed_thb, 50291);
  // ต้นทุนต่อชิ้น = (7,955.61 + 502.91) / 2 = 4,229.26 — คำนวณเอง
  assert.equal(gr.items[0].unit_cost_thb, 422926);
  assert.equal(r.received_amount, '8458.52');
  // รับครั้งที่ 2 (ครบ PO): ได้ส่วนที่เหลือ 1,222.50 − 502.91 = 719.59
  r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item(b).id, qty: 4 }, { po_item_id: item(c).id, qty: 1 }] });
  gr = r.receipts.at(-1);
  assert.equal(gr.charge_amount, '719.59');
  assert.equal(gr.items.reduce((s, i) => s + i.landed_thb, 0), 71959, 'กระจายครบทุกสตางค์');
  assert.equal(r.received_amount, '20561.29');
  // เจ้าหนี้ = ยอดหลังส่วนลด + ค่าใช้จ่ายอื่น − จ่ายแล้ว (ทั้งหน้าเจ้าหนี้และชุดข้อมูลบัญชี)
  const ap = await ok('accountant', 'get', '/finance/payables');
  assert.equal(ap.rows.find((x) => x.id === po.id).balance, '10561.29');
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const pack = await ok('accountant', 'get', `/reports/accountant-pack?from=${today}&to=${today}`);
  assert.equal(pack.balances.payables.find((x) => x.id === po.id).balance, '10561.29');
  assert.ok(pack.checks.filter((x) => x.key === 'payables_now').every((x) => x.ok), 'เจ้าหนี้ในชุดข้อมูลบัญชี = หน้าเจ้าหนี้');
});

test('ฉลากใบรับ: รายการ + จำนวนตามที่รับ, สร้างบาร์โค้ดร้านเฉพาะตัวที่ยังไม่มี (ไม่ทับบาร์โค้ดผู้ผลิต, กดซ้ำไม่สร้างซ้ำ), สิทธิ์', async () => {
  const sup = await ok('owner', 'post', '/suppliers', { name: 'Label test', currency: 'THB' });
  const plain = await ok('owner', 'post', '/products', { name: 'Label shock', unit: 'ຊິ້ນ', price_retail: 450000 });
  const mfg = await ok('owner', 'post', '/products', { name: 'Label bush', unit: 'ຊິ້ນ', price_retail: 0, barcode: 'MFG-LBL-001' });
  const other = await ok('owner', 'post', '/products', { name: 'Label other', unit: 'ຊິ້ນ' });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: plain.id, qty: 8, unit_price: 100 }, { product_id: mfg.id, qty: 2, unit_price: 50 }] });
  const r = await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
  const grId = r.receipts.at(-1).id;

  let lb = await ok('warehouse', 'get', `/goods-receipts/${grId}/labels`);
  const row = (id) => lb.rows.find((x) => x.product_id === id);
  assert.equal(lb.rows.length, 2);
  assert.deepEqual([row(plain.id).qty, row(plain.id).has_barcode, row(plain.id).price_retail], [8, false, 450000]);
  assert.deepEqual([row(mfg.id).qty, row(mfg.id).has_barcode, row(mfg.id).code], [2, true, 'MFG-LBL-001']);
  await fail('sales', 'get', `/goods-receipts/${grId}/labels`, undefined, 403);
  await fail('accountant', 'post', `/goods-receipts/${grId}/labels`, { product_ids: [plain.id] }, 403);
  await fail('warehouse', 'post', `/goods-receipts/${grId}/labels`, { product_ids: [other.id] }, 400, 'INVALID_PRODUCT');
  await fail('warehouse', 'post', `/goods-receipts/${grId}/labels`, { product_ids: [] }, 400, 'NO_ITEMS');

  lb = await ok('warehouse', 'post', `/goods-receipts/${grId}/labels`, { product_ids: [plain.id, mfg.id] });
  const code = row(plain.id).code;
  assert.ok(/^20\d{11}$/.test(code), 'บาร์โค้ดร้าน EAN-13 ขึ้นต้น 20');
  assert.equal(row(plain.id).source, 'internal');
  assert.equal(row(mfg.id).code, 'MFG-LBL-001', 'บาร์โค้ดผู้ผลิตไม่ถูกทับ');
  lb = await ok('warehouse', 'post', `/goods-receipts/${grId}/labels`, { product_ids: [plain.id] });
  assert.equal(row(plain.id).code, code, 'กดซ้ำได้รหัสเดิม');
  assert.equal(await m.Barcode.count({ where: { variant_id: plain.id } }), 1);
  assert.equal(await m.Barcode.count({ where: { variant_id: mfg.id, source: 'internal' } }), 0);
  // POS ยิงบาร์โค้ดร้านเจอสินค้า
  const found = await ok('sales', 'get', `/products/lookup?code=${code}`);
  assert.deepEqual([found.match_by, found.variant.id], ['barcode', plain.id]);
});

test('ใบเสร็จ 80mm (H3): นับครั้งที่พิมพ์ ครั้งที่ 2+ = สำเนา, บิลยกเลิกพิมพ์ไม่ได้, สิทธิ์', async () => {
  const sup = await ok('owner', 'post', '/suppliers', { name: 'Receipt test', currency: 'THB' });
  const p = await ok('owner', 'post', '/products', { name: 'Receipt item', unit: 'ຊິ້ນ', price_retail: 50000 });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: sup.id, items: [{ product_id: p.id, qty: 3, unit_price: 200 }] });
  await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })) });
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: cashThb(50000), deliver_now: true });
  assert.equal(o.receipt_prints, 0);
  const first = await ok('sales', 'post', `/sales-orders/${o.id}/receipt-print`, {});
  assert.deepEqual([first.receipt_prints, first.copy], [1, false]);
  const second = await ok('manager', 'post', `/sales-orders/${o.id}/receipt-print`, {});
  assert.deepEqual([second.receipt_prints, second.copy], [2, true]);
  assert.equal((await ok('owner', 'get', `/sales-orders/${o.id}`)).receipt_prints, 2);
  assert.equal(await m.AuditLog.count({ where: { action: 'print', entity: 'receipt', entity_id: o.id } }), 2);
  await fail('auditor', 'post', `/sales-orders/${o.id}/receipt-print`, {}, 403);
  await fail('warehouse', 'post', `/sales-orders/${o.id}/receipt-print`, {}, 403);
  const pending = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }] });
  await ok('sales', 'post', `/sales-orders/${pending.id}/cancel`, {});
  await fail('sales', 'post', `/sales-orders/${pending.id}/receipt-print`, {}, 409, 'ORDER_CLOSED');
  assert.equal((await ok('owner', 'get', `/sales-orders/${pending.id}`)).receipt_prints, 0);
});

test('ค่าตั้งอุปกรณ์หน้าร้าน: ค่าตั้งต้น = พฤติกรรมเดิม, รับเฉพาะตัวเลือกที่กำหนด, เฉพาะผู้ตั้งค่าได้', async () => {
  const meta = await ok('sales', 'get', '/meta');
  assert.deepEqual(
    ['receipt_print_mode', 'receipt_paper_mm', 'receipt_language', 'receipt_show_fx', 'display_show_account'].map((k) => meta.settings[k]),
    ['button', 'a4', 'lo', 'true', 'true'], // กฎ D51–D53 (เจ้าของยืนยัน 2026-12-07)
  );
  assert.deepEqual(meta.hardware.receipt_paper_mm.options, ['a4', '80', '58']);
  assert.ok(Object.values(meta.hardware).every((h) => h.confirmed && !h.pending)); // PD ทุกข้อของค่าตั้งอุปกรณ์ได้คำตอบแล้ว
  assert.deepEqual([meta.hardware.display_show_account.confirmed, meta.hardware.display_done_seconds.confirmed, meta.settings.display_done_seconds], ['D48', 'D49', '20']); // เจ้าของยืนยัน PD-3/PD-6
  await fail('owner', 'put', '/settings', { receipt_paper_mm: '72' }, 400, 'INVALID_OPTION');
  await fail('manager', 'put', '/settings', { receipt_paper_mm: '58' }, 403);
  const s = await ok('owner', 'put', '/settings', { receipt_paper_mm: '58', receipt_language: 'en', receipt_print_mode: 'auto' });
  assert.deepEqual([s.receipt_paper_mm, s.receipt_language, s.receipt_print_mode, s.shop_name], ['58', 'en', 'auto', (await ok('owner', 'get', '/settings')).shop_name]);
  await ok('owner', 'put', '/settings', { receipt_paper_mm: '80', receipt_language: 'ui', receipt_print_mode: 'button' });
});

test('ข้อความท้ายบิลขาย (C61): ยังไม่บันทึก = ขอบใจตั้งต้น 3 ภาษา, บันทึกหลายบรรทัดได้, ว่าง = ไม่พิมพ์, ยาวเกิน 300 ไม่รับ, เฉพาะผู้ตั้งค่า', async () => {
  const meta = await ok('sales', 'get', '/meta');
  assert.deepEqual(['receipt_footer', 'receipt_footer_th', 'receipt_footer_en'].map((k) => meta.settings[k]), ['ຂອບໃຈທີ່ໃຊ້ບໍລິການ', 'ขอบคุณที่ใช้บริการ', 'Thank you for your business']);
  await fail('manager', 'put', '/settings', { receipt_footer: 'x' }, 403);
  await fail('owner', 'put', '/settings', { receipt_footer: 'ກ'.repeat(301) }, 400, 'TOO_LONG');
  let s = await ok('owner', 'put', '/settings', { receipt_footer: '  ຂອບໃຈ\r\nຮັບປະກັນ 7 ວັນ  ', receipt_footer_th: '', receipt_footer_en: null });
  assert.deepEqual([s.receipt_footer, s.receipt_footer_th, s.receipt_footer_en], ['ຂອບໃຈ\nຮັບປະກັນ 7 ວັນ', '', '']); // ว่าง = ใช้ข้อความลาว (หน้าจอ)
  s = await ok('owner', 'put', '/settings', { receipt_footer: '' });
  assert.equal(s.receipt_footer, ''); // บันทึกว่าง = ไม่พิมพ์ ไม่กลับเป็นค่าตั้งต้น
  await ok('owner', 'put', '/settings', { receipt_footer: 'ຂອບໃຈທີ່ໃຊ້ບໍລິການ', receipt_footer_th: 'ขอบคุณที่ใช้บริการ', receipt_footer_en: 'Thank you for your business' });
});

test('งานซ่อม R-1: ใบรับรถ (ไม่มีบิล), ตรวจช่อง, กระดานงาน/สถานะ, สิทธิ์ช่าง, ไม่กระทบเงิน/stock, แยกจากงานติดตั้ง', async () => {
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const counts = async () => (await q('SELECT (SELECT COUNT(*) FROM cash_transactions) c, (SELECT COUNT(*) FROM stock_movements) s, (SELECT COUNT(*) FROM sales_orders) o'))[0];
  const before = await counts();
  const dashBefore = (await ok('owner', 'get', '/dashboard')).jobs;
  const systems = (await ok('sales', 'get', '/repair-systems?active=1')).rows;
  assert.ok(systems.length >= 7, 'ระบบตั้งต้นตาม R1');
  const engine = systems.find((x) => x.name_en === 'Engine');
  const other = await ok('sales', 'post', '/customers', { name: 'Repair other', phone: '020 8888 0888' });
  const otherCar = await ok('sales', 'post', '/vehicles', { customer_id: other.id, brand: 'Ford', model: 'Ranger', plate: 'ນວ 5521' });
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const base = { customer_id: S.cust.id, vehicle_id: S.vehicle.id, odometer_in: 85000, symptom: 'ເບຣກມີສຽງ', fuel_level: 2, system_ids: [engine.id] };

  await fail('technician', 'post', '/repairs', base, 403);
  await fail('sales', 'post', '/repairs', { ...base, customer_id: null }, 400, 'REPAIR_CUSTOMER_REQUIRED');
  await fail('sales', 'post', '/repairs', { ...base, vehicle_id: null }, 400, 'VEHICLE_REQUIRED');
  await fail('sales', 'post', '/repairs', { ...base, vehicle_id: otherCar.id }, 400, 'VEHICLE_NOT_CUSTOMER');
  await fail('sales', 'post', '/repairs', { ...base, odometer_in: '' }, 400, 'REQUIRED');
  await fail('sales', 'post', '/repairs', { ...base, odometer_in: 12.5 }, 400, 'INVALID_VALUE');
  await fail('sales', 'post', '/repairs', { ...base, symptom: '  ' }, 400, 'REQUIRED');
  await fail('sales', 'post', '/repairs', { ...base, fuel_level: 5 }, 400, 'INVALID_VALUE');
  await fail('sales', 'post', '/repairs', { ...base, system_ids: [999999] }, 400, 'INVALID_VALUE');

  const j = await ok('sales', 'post', '/repairs', { ...base, belongings: 'ກ້ອງໜ້າລົດ', technician_ids: [tech.id] });
  assert.match(j.number, /^RP-\d{4}-\d{5}$/);
  assert.deepEqual([j.job_type, j.repair_status, j.status, j.order_id, j.odometer_in, j.fuel_level, j.system_ids], ['repair', 'inspecting', 'scheduled', null, 85000, 2, [engine.id]]);
  // C41: รถคันเดิมมีใบงานซ่อมเปิดอยู่ (ยังไม่ปิดบิล) → เปิดใบใหม่ไม่ได้ บอกเลขใบเดิม
  const dup = await fail('sales', 'post', '/repairs', { ...base, symptom: 'ແອຣ໌ບໍ່ເຢັນ' }, 409, 'REPAIR_OPEN_JOB');
  assert.equal(dup.error.details.number, j.number);
  const j2 = await ok('sales', 'post', '/repairs', { ...base, vehicle_id: await freshCar(), symptom: 'ແອຣ໌ບໍ່ເຢັນ', system_ids: [] });

  // รายการ: แยกจากงานติดตั้ง · กระดาน open=1 · ป้ายประกัน (รถมีประกันจากงานอื่นที่ยังไม่หมด)
  const ids = async (qs) => (await ok('sales', 'get', `/jobs?${qs}&limit=200`)).rows.map((x) => x.id);
  assert.ok((await ids('job_type=repair&open=1')).includes(j.id));
  assert.ok(!(await ids('job_type=install')).includes(j.id), 'ใบงานติดตั้งไม่มีงานซ่อม');
  const inst = await m.JobOrder.findOne({ where: { job_type: 'install' } });
  await m.Warranty.create({ job_id: inst ? inst.id : j2.id, customer_id: S.cust.id, vehicle_id: S.vehicle.id, description: 'R-1 test', start_date: today, end_date: '2099-01-01' });
  const row = (await ok('sales', 'get', '/jobs?job_type=repair&open=1&limit=200')).rows.find((x) => x.id === j.id);
  assert.equal(row.active_warranty, true);

  // สถานะ: ช่างที่ไม่ได้รับมอบหมายย้ายไม่ได้ · ช่างของงานย้ายได้ · ส่งรถต้องมีบิลก่อน · ปุ่มเริ่ม/จบงานติดตั้งใช้ไม่ได้
  await fail('technician2', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'xx' }, 400, 'INVALID_STATUS');
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'delivered' }, 409, 'REPAIR_NEEDS_BILL');
  // C79: ยังไม่มีรายการประเมิน/อะไหล่ที่อนุมัติ → ไปขั้น "รอ…" ไม่ได้
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'awaiting_approval' }, 409, 'NO_PENDING_LINES');
  await fail('manager', 'post', `/jobs/${j.id}/repair-status`, { status: 'awaiting_parts' }, 409, 'NO_APPROVED_PARTS');
  const rej = await ok('sales', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'customer_part', description: 'ລາຍການທີ່ລູກຄ້າບໍ່ເອົາ' });
  await fail('manager', 'post', `/jobs/${j.id}/repair-status`, { status: 'awaiting_parts' }, 409, 'NO_APPROVED_PARTS'); // มีอะไหล่แต่ลูกค้ายังไม่ตอบ
  let r = await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'awaiting_approval' });
  assert.deepEqual([r.repair_status, r.status, r.started_at], ['awaiting_approval', 'in_progress', null]);
  // R-2: เริ่มซ่อมต้องมีคำตอบลูกค้าก่อน (C27) — อะไหล่ลูกค้าเอามา (ไม่เข้าบิล ไม่แตะเงิน) อนุมัติหน้าร้าน
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'APPROVAL_REQUIRED');
  // C42: ลูกค้าปฏิเสธทุกรายการ → มีคำตอบแล้วแต่ยังเริ่มซ่อมไม่ได้
  await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [], declined_ids: rej.estimate_lines.map((x) => x.id) });
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'NO_APPROVED_WORK');
  const cp = await ok('sales', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'customer_part', description: 'ຜ້າເບຣກລູກຄ້າເອົາມາ' });
  await ok('sales', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: cp.estimate_lines.filter((x) => x.status === 'pending').map((x) => x.id) });
  r = await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' });
  assert.ok(r.started_at, 'เริ่มซ่อม = เวลาเริ่ม');
  await fail('technician', 'post', `/jobs/${j.id}/start`, null, 409, 'JOB_TYPE');
  await fail('technician', 'post', `/jobs/${j.id}/complete`, {}, 409, 'JOB_TYPE');
  const audits = await q(`SELECT action FROM audit_logs WHERE entity = 'job_order' AND entity_id = ${j.id} AND action = 'repair_status'`);
  assert.equal(audits.length, 2);

  // แก้ใบรับรถ · ยกเลิกแล้วย้ายไม่ได้ · ไม่อยู่ในกระดาน
  r = await ok('sales', 'put', `/jobs/${j2.id}`, { odometer_in: 85010, symptom: 'ແອຣ໌ບໍ່ເຢັນ ມີສຽງ' });
  assert.deepEqual([r.odometer_in, r.symptom], [85010, 'ແອຣ໌ບໍ່ເຢັນ ມີສຽງ']);
  await fail('sales', 'put', `/jobs/${j2.id}`, { vehicle_id: otherCar.id }, 400, 'VEHICLE_NOT_CUSTOMER');
  r = await ok('sales', 'post', `/jobs/${j2.id}/cancel`);
  assert.deepEqual([r.status, r.repair_status], ['cancelled', 'cancelled']);
  await fail('sales', 'post', `/jobs/${j2.id}/repair-status`, { status: 'repairing' }, 409, 'JOB_CLOSED');
  assert.ok(!(await ids('job_type=repair&open=1')).includes(j2.id));

  // งานซ่อมไม่นับเป็นงานติดตั้งเกินกำหนด / สรุปหน้าแรก
  await m.JobOrder.update({ scheduled_at: '2020-01-01 09:00:00' }, { where: { id: j.id } });
  assert.ok(!(await ids('overdue=1')).includes(j.id));
  assert.deepEqual((await ok('owner', 'get', '/dashboard')).jobs, dashBefore);
  // ใบรับรถไม่สร้างบิล ไม่แตะเงินหรือ stock
  assert.deepEqual(await counts(), before);
});

test('งานซ่อม R-2: ใบประเมิน (ค่าแรงเหมา/ชั่วโมง, อะไหล่, อะไหล่ลูกค้า), อนุมัติ 3 ช่องทาง, บิลเปิด, กฎมัดจำ, อนุญาตเริ่มซ่อม, ยกเลิกริบมัดจำ', async () => {
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const stockCount = async () => (await q('SELECT COUNT(*) n FROM stock_movements'))[0].n;
  const stockBefore = await stockCount();
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const newJob = async (extra = {}) => ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 90000, symptom: 'ແອຣ໌ບໍ່ເຢັນ', technician_ids: [tech.id], ...extra });
  const line = (j, body, role = 'manager') => ok(role, 'post', `/jobs/${j.id}/estimate-lines`, body);
  const last = (r) => r.estimate_lines[r.estimate_lines.length - 1];
  const detail = (row) => (typeof row.detail === 'string' ? JSON.parse(row.detail) : row.detail);

  // ค่าตั้ง: อัตราต่อชั่วโมงร้าน (RQ-5) · วงเงินซ่อมเพิ่ม (RQ-6) ตั้งต้น 0 · เฉพาะผู้ตั้งค่า · ต้องเป็นสตางค์จำนวนเต็ม
  const st = await ok('owner', 'get', '/settings');
  assert.deepEqual([st.repair_hourly_rate_thb, st.repair_extra_auto_approve_thb], [0, 0]);
  await fail('manager', 'put', '/settings', { repair_hourly_rate_thb: 35000 }, 403);
  await fail('owner', 'put', '/settings', { repair_hourly_rate_thb: -1 }, 400, 'INVALID_NUMBER');
  await fail('owner', 'put', '/settings', { repair_hourly_rate_thb: 1.5 }, 400, 'INVALID_NUMBER');

  // บริการ: เหมา 1,500.00 ประกัน 30 วัน/1,000 กม. · ชั่วโมง (ใช้อัตราร้าน) · ชั่วโมง อัตราเอง 333.33
  const flat = await ok('owner', 'post', '/services', { name: 'ລ້າງແອຣ໌ R2', price: 150000, pricing: 'flat', warranty_days: 30, warranty_km: 1000 });
  const hourly = await ok('owner', 'post', '/services', { name: 'ກວດໄຟຟ້າ R2', price: 0, pricing: 'hourly' });
  const hourlyOwn = await ok('owner', 'post', '/services', { name: 'ສ້ອມເກຍ R2', price: 0, pricing: 'hourly', hourly_rate_thb: 33333 });
  await fail('owner', 'post', '/services', { name: 'x', pricing: 'daily' }, 400, 'INVALID_VALUE');
  assert.deepEqual([flat.warranty_days, flat.warranty_km, hourly.hourly_rate_thb], [30, 1000, null]);

  const j = await newJob({ system_ids: [] });
  // ช่างแก้ใบประเมินไม่ได้ · ไม่มีอัตราชั่วโมงร้าน → HOURLY_RATE_NOT_SET
  await fail('technician', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', service_id: flat.id }, 403);
  await fail('manager', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', service_id: hourly.id, qty: 1.5 }, 409, 'HOURLY_RATE_NOT_SET');
  await ok('owner', 'put', '/settings', { repair_hourly_rate_thb: 35000 });

  // ตรวจช่อง: ชั่วโมง 0 / ทศนิยม 3 ตำแหน่ง / เกิน 999.99 · ส่วนลดเกินยอด · อะไหล่ลูกค้าไม่มีชื่อ · ประเภทผิด · สินค้าไม่มี
  for (const qty of [0, 1.234, 1000]) await fail('manager', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', service_id: hourly.id, qty }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', service_id: flat.id, discount_thb: 150001 }, 400, 'INVALID_DISCOUNT');
  await fail('manager', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'customer_part', description: ' ' }, 400, 'REQUIRED');
  await fail('manager', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'gift' }, 400, 'INVALID_VALUE');
  await fail('manager', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'part', product_id: 999999 }, 400, 'INVALID_PRODUCT');
  await fail('manager', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor' }, 400, 'REQUIRED');
  // พนักงานขายลดราคาต่ำกว่าราคาตั้งไม่ได้ (สิทธิ์ sales.price_override)
  await fail('sales', 'post', `/jobs/${j.id}/estimate-lines`, { line_type: 'labor', service_id: flat.id, unit_price_thb: 100000 }, 403, 'PRICE_OVERRIDE_DENIED');

  // คำนวณ: เหมา 1,500 − ส่วนลด 100 = 1,400 · 1.5 ชม. × 350 = 525.00 · 1.33 ชม. × 333.33 = 443.3289 → 443.33
  let r = await line(j, { line_type: 'labor', service_id: flat.id, discount_thb: 10000 });
  assert.deepEqual([last(r).line_total_thb, last(r).warranty_days, last(r).warranty_km, last(r).round, last(r).status], [140000, 30, 1000, 1, 'pending']);
  r = await line(j, { line_type: 'labor', service_id: hourly.id, qty: 1.5 });
  assert.deepEqual([last(r).pricing, last(r).qty, last(r).unit_price_thb, last(r).line_total_thb, last(r).warranty_days], ['hourly', 1.5, 35000, 52500, 0]);
  r = await line(j, { line_type: 'labor', service_id: hourlyOwn.id, qty: 1.33 });
  assert.deepEqual([last(r).unit_price_thb, last(r).line_total_thb], [33333, 44333]);
  // อะไหล่ร้าน: ราคาตามระดับลูกค้า (dealer) · อะไหล่ลูกค้า: ราคา 0 ประกัน 0 แม้ส่งราคามา (RQ-4)
  const led = await ok('owner', 'get', `/products/${S.led.id}`);
  const ledPrice = led.price_dealer > 0 ? led.price_dealer : led.price_retail;
  r = await line(j, { line_type: 'part', product_id: S.led.id, qty: 2 });
  assert.deepEqual([last(r).unit_price_thb, last(r).line_total_thb, last(r).description], [ledPrice, ledPrice * 2, led.name]);
  r = await line(j, { line_type: 'customer_part', description: 'ຄອມເພຣສເຊີລູກຄ້າ', unit_price_thb: 99900, warranty_days: 90 });
  assert.deepEqual([last(r).unit_price_thb, last(r).line_total_thb, last(r).warranty_days], [0, 0, 0]);
  r = await line(j, { line_type: 'labor', description: 'ລ້າງຫົວສີດ', unit_price_thb: 50000 }); // พิมพ์ชื่อเอง ไม่มีราคาตั้ง
  const extraId = last(r).id;
  r = await line(j, { line_type: 'labor', description: 'ລາຍການລຶບ', unit_price_thb: 1000 });
  const toDelete = last(r).id;

  // แก้/ลบบรรทัดที่ยังรอ
  r = await ok('manager', 'put', `/jobs/${j.id}/estimate-lines/${extraId}`, { unit_price_thb: 60000 });
  assert.equal(r.estimate_lines.find((x) => x.id === extraId).line_total_thb, 60000);
  r = await ok('manager', 'delete', `/jobs/${j.id}/estimate-lines/${toDelete}`);
  assert.equal(r.estimate_lines.length, 6);
  assert.equal(r.deposit.required_thb, 0, 'ไม่มีกฎมัดจำ = ไม่เก็บ (ค่าตั้งต้นไม่คิดเงินเอง)');

  // ช่างเห็นรายการแต่ไม่เห็นราคา/มัดจำ
  const techView = await ok('technician', 'get', `/jobs/${j.id}`);
  assert.equal(techView.estimate_lines.length, 6);
  assert.ok(techView.estimate_lines.every((x) => x.unit_price_thb === undefined && x.line_total_thb === undefined));
  assert.equal(techView.deposit, undefined);

  // เริ่มซ่อมก่อนลูกค้าตอบไม่ได้ (C27)
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'APPROVAL_REQUIRED');

  // กฎมัดจำ (R4): เฉพาะเจ้าของตั้ง · % 1–100 · ยอดขั้นต่ำเป็นสตางค์
  await fail('manager', 'post', '/deposit-rules', { percent: 30 }, 403);
  await fail('owner', 'post', '/deposit-rules', { percent: 0 }, 400, 'INVALID_NUMBER');
  await fail('owner', 'post', '/deposit-rules', { percent: 101 }, 400, 'INVALID_NUMBER');
  await ok('owner', 'post', '/deposit-rules', { min_total_thb: 100000, percent: 30 });
  await ok('owner', 'post', '/deposit-rules', { min_total_thb: 100000000, percent: 50 }); // ไม่ถึงขั้นต่ำ → ไม่ใช้
  const offRule = await ok('owner', 'post', '/deposit-rules', { percent: 90 });
  await ok('owner', 'put', `/deposit-rules/${offRule.id}`, { is_active: false }); // ปิดแล้วไม่ใช้

  // ตอบไม่ครบ / ซ้ำ / หน้าร้านไม่ติ๊กยืนยัน / WhatsApp ไม่มีภาพ / ภายในวงเงินตอนวงเงิน 0
  const allIds = r.estimate_lines.map((x) => x.id);
  const declineId = r.estimate_lines.find((x) => x.service_id === hourlyOwn.id).id;
  const approveIds = allIds.filter((x) => x !== declineId);
  const url = `/jobs/${j.id}/estimate-approvals`;
  await fail('manager', 'post', url, { channel: 'in_store', customer_confirmed: true, approved_ids: approveIds }, 400, 'APPROVAL_INCOMPLETE');
  await fail('manager', 'post', url, { channel: 'in_store', customer_confirmed: true, approved_ids: allIds, declined_ids: [declineId] }, 400, 'APPROVAL_INCOMPLETE');
  await fail('manager', 'post', url, { channel: 'in_store', approved_ids: approveIds, declined_ids: [declineId] }, 400, 'CONFIRM_REQUIRED');
  await fail('manager', 'post', url, { channel: 'whatsapp', approved_ids: approveIds, declined_ids: [declineId] }, 400, 'EVIDENCE_REQUIRED');
  await fail('manager', 'post', url, { channel: 'within_limit', approved_ids: approveIds, declined_ids: [declineId] }, 409, 'WITHIN_LIMIT_OFF');
  await fail('technician', 'post', url, { channel: 'in_store', customer_confirmed: true, approved_ids: approveIds, declined_ids: [declineId] }, 403);
  const cashBefore = (await q('SELECT COUNT(*) n FROM cash_transactions'))[0].n;

  // อนุมัติหน้าร้าน: 5 อนุมัติ 1 ไม่อนุมัติ → บิลเปิด (ไม่รวมอะไหล่ลูกค้า) ค่าแรงชั่วโมงเป็น 1 รายการ
  r = await ok('manager', 'post', url, { channel: 'in_store', customer_confirmed: true, approved_ids: approveIds, declined_ids: [declineId], note: 'ລູກຄ້າບໍ່ສ້ອມເກຍ' });
  const billed = 140000 + 52500 + ledPrice * 2 + 60000;
  assert.ok(r.order_id, 'สร้างบิลให้งาน');
  const order = await ok('owner', 'get', `/sales-orders/${r.order_id}`);
  assert.deepEqual([order.status, order.total_thb, order.items.length, order.paid_thb], ['open', billed, 4, 0]);
  const hourlyItem = order.items.find((x) => x.description.includes('1.5 h'));
  assert.deepEqual([hourlyItem.qty, hourlyItem.unit_price_thb, hourlyItem.line_total_thb], [1, 52500, 52500]);
  assert.equal(order.items.reduce((a, x) => a + x.net_total_thb, 0), billed, 'ยอดสุทธิต่อบรรทัดรวมเท่ายอดบิล');
  assert.ok(r.estimate_lines.filter((x) => x.status === 'approved' && x.line_type !== 'customer_part').every((x) => x.order_item_id));
  assert.equal(r.estimate_lines.find((x) => x.id === declineId).status, 'declined');
  assert.equal(r.approvals.length, 1);
  assert.deepEqual([r.approvals[0].channel, r.approvals[0].approved_thb, r.approvals[0].declined_thb, !!r.approvals[0].user.full_name], ['in_store', billed, 44333, true]);
  // มัดจำ 30% ปัดขึ้นเป็นสตางค์ · กฎ 50% ไม่ถึงขั้นต่ำ · กฎ 90% ปิด
  const required = Math.ceil(billed * 30 / 100);
  assert.deepEqual([r.deposit.approved_thb, r.deposit.required_thb, r.deposit.short_thb, r.deposit.rule.percent], [billed, required, required, 30]);
  // ตอบแล้วแก้/ลบไม่ได้ · ไม่มีรายการรอ
  await fail('manager', 'put', `/jobs/${j.id}/estimate-lines/${extraId}`, { unit_price_thb: 1 }, 409, 'LINE_DECIDED');
  await fail('manager', 'delete', `/jobs/${j.id}/estimate-lines/${declineId}`, null, 409, 'LINE_DECIDED');
  await fail('manager', 'post', url, { channel: 'in_store', customer_confirmed: true, approved_ids: [] }, 409, 'NOTHING_TO_APPROVE');
  // อนุมัติไม่แตะ stock ไม่แตะเงิน (ใบประเมินไม่จอง stock C29)
  assert.equal(await stockCount(), stockBefore);
  assert.equal((await q('SELECT COUNT(*) n FROM cash_transactions'))[0].n, cashBefore);

  // มัดจำไม่ครบ → เริ่มซ่อมไม่ได้ · รับมัดจำบางส่วน → ยังไม่ได้ · ครบ → ได้
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'DEPOSIT_REQUIRED');
  await ok('sales', 'post', `/sales-orders/${r.order_id}/pay`, { lines: cashThb(required - 100) });
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' }, 409, 'DEPOSIT_REQUIRED');
  await ok('sales', 'post', `/sales-orders/${r.order_id}/pay`, { lines: cashThb(100) });
  const pays = await q(`SELECT type FROM payments WHERE order_id = ${r.order_id}`);
  assert.ok(pays.length === 2 && pays.every((p) => p.type === 'deposit'), 'บิลยังไม่ส่ง = มัดจำ');
  r = await ok('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'repairing' });
  assert.equal(r.repair_status, 'repairing');

  // ซ่อมเพิ่มรอบ 2 (RQ-6): ตั้งวงเงิน 1,000 → ภายในวงเงินได้ · เกินวงเงินไม่ได้ → ถามทาง WhatsApp พร้อมภาพ
  r = await line(j, { line_type: 'labor', description: 'ປ່ຽນລີເລ', unit_price_thb: 80000 });
  assert.equal(last(r).round, 2);
  await ok('owner', 'put', '/settings', { repair_extra_auto_approve_thb: 100000 });
  r = await ok('manager', 'post', url, { channel: 'within_limit', approved_ids: [last(r).id] });
  assert.equal((await ok('owner', 'get', `/sales-orders/${r.order_id}`)).total_thb, billed + 80000);
  r = await line(j, { line_type: 'labor', description: 'ປ່ຽນພັດລົມ', unit_price_thb: 150000 });
  const big = last(r).id;
  await fail('manager', 'post', url, { channel: 'within_limit', approved_ids: [big] }, 409, 'OVER_LIMIT');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d3a0b70000000049454e44ae426082', 'hex');
  const wa = await call('manager', 'post', url).field('data', JSON.stringify({ channel: 'whatsapp', approved_ids: [big] })).attach('file', png, 'reply.png');
  assert.equal(wa.status, 200, JSON.stringify(wa.body));
  assert.equal(wa.body.approvals.length, 3);
  assert.match(wa.body.approvals[2].evidence_path, /^\/uploads\//);
  assert.equal((await ok('owner', 'get', `/sales-orders/${r.order_id}`)).total_thb, billed + 80000 + 150000);
  await ok('owner', 'put', '/settings', { repair_extra_auto_approve_thb: 0 });

  // R-3: "ซ่อมเสร็จ" ต้องผ่านปิดงาน/ออกบิล (ready_at ตั้งตอนปิดบิล — ดูเทสต์ R-3)
  await fail('technician', 'post', `/jobs/${j.id}/repair-status`, { status: 'ready' }, 409, 'REPAIR_NEEDS_CLOSE');

  // RQ-1: งานที่ 2 มัดจำไม่ครบ → พนักงานขายอนุญาตไม่ได้ · ผู้จัดการต้องมีเหตุผล · อนุญาตแล้วเริ่มได้ + audit
  const j2 = await newJob({ system_ids: [] });
  r = await line(j2, { line_type: 'labor', service_id: flat.id });
  r = await ok('manager', 'post', `/jobs/${j2.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((x) => x.id) });
  assert.equal(r.deposit.required_thb, 45000);
  await fail('sales', 'post', `/jobs/${j2.id}/deposit-waiver`, { reason: 'x' }, 403);
  await fail('manager', 'post', `/jobs/${j2.id}/deposit-waiver`, { reason: '  ' }, 400, 'REASON_REQUIRED');
  r = await ok('manager', 'post', `/jobs/${j2.id}/deposit-waiver`, { reason: 'ລູກຄ້າປະຈຳ' });
  assert.ok(r.deposit_waived_at && r.waived_by.full_name);
  await fail('manager', 'post', `/jobs/${j2.id}/deposit-waiver`, { reason: 'again' }, 409, 'DEPOSIT_WAIVED');
  await ok('technician', 'post', `/jobs/${j2.id}/repair-status`, { status: 'repairing' });
  const wv = await q(`SELECT user_id, detail FROM audit_logs WHERE entity = 'job_order' AND entity_id = ${j2.id} AND action = 'deposit_waiver'`);
  assert.deepEqual([wv.length, wv[0].user_id, detail(wv[0]).short_thb, detail(wv[0]).reason], [1, S.managerId, 45000, 'ລູກຄ້າປະຈຳ']);

  // กฎตามระบบงานซ่อม: เฉพาะระบบแอร์ 60% (ไม่ใช้กับงานที่ไม่ได้เลือกระบบนี้)
  const systems = (await ok('sales', 'get', '/repair-systems?active=1')).rows;
  const ac = systems.find((x) => x.name_en === 'Air conditioning');
  await ok('owner', 'post', '/deposit-rules', { repair_system_id: ac.id, percent: 60 });
  const j3 = await newJob({ system_ids: [ac.id] });
  r = await line(j3, { line_type: 'labor', service_id: flat.id });
  r = await ok('manager', 'post', `/jobs/${j3.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((x) => x.id) });
  assert.deepEqual([r.deposit.required_thb, r.deposit.rule.percent], [90000, 60]);
  // ยกเลิกงานที่รับมัดจำแล้ว (C31): ต้องเลือกริบ/คืน · ริบต้องมีเหตุผล · บิลยกเลิก งานยกเลิก มีแถวริบมัดจำ
  await ok('sales', 'post', `/sales-orders/${r.order_id}/pay`, { lines: cashThb(90000) });
  await fail('sales', 'post', `/jobs/${j3.id}/cancel`, {}, 400, 'REFUND_METHOD_REQUIRED');
  await fail('sales', 'post', `/jobs/${j3.id}/cancel`, { deposit_action: 'forfeit' }, 400, 'REASON_REQUIRED');
  r = await ok('sales', 'post', `/jobs/${j3.id}/cancel`, { deposit_action: 'forfeit', reason: 'ລູກຄ້າຍົກເລີກ' });
  assert.deepEqual([r.status, r.repair_status, r.order.status], ['cancelled', 'cancelled', 'cancelled']);
  assert.equal((await m.DepositForfeit.findOne({ where: { order_id: r.order_id } })).amount_thb, 90000);
  await fail('manager', 'post', `/jobs/${j3.id}/estimate-lines`, { line_type: 'customer_part', description: 'x' }, 409, 'JOB_CLOSED');

  // ทุกการตอบลูกค้ามีบันทึก: ผู้ทำ เวลา ช่องทาง รายการ
  const ap = await q(`SELECT user_id, created_at, detail FROM audit_logs WHERE entity = 'job_order' AND entity_id = ${j.id} AND action = 'estimate_approval' ORDER BY id`);
  assert.equal(ap.length, 3);
  assert.ok(ap[0].created_at);
  assert.deepEqual([ap[0].user_id, detail(ap[0]).channel, detail(ap[0]).declined_ids, detail(ap[0]).deposit_required_thb], [S.managerId, 'in_store', [declineId], required]);
  // ปิดกฎมัดจำทั้งหมด (เทสต์อื่นไม่ได้รับผล)
  await m.DepositRule.update({ is_active: false }, { where: {} });
  assert.equal(await stockCount(), stockBefore, 'R-2 ไม่ตัด stock');
});

test('งานซ่อม R-3: เบิก/คืนอะไหล่ (FIFO, สิทธิ์, เกินอนุมัติ), ปิดงาน/ออกบิล (ชั่วโมงจริงไม่เกินอนุมัติ, ใช้ไม่หมดคืนคลัง), ส่งรถ+รับเงินครบ, ประกันวัน+กม., ยกเลิกคืนอะไหล่, เคลมประกัน', async () => {
  // R-5: ค่าตั้งต้น QC = ทุกงาน (RQ-18) — เทสต์ R-3/R-4 ทดสอบการปิดบิลโดยไม่มี QC จึงปิดไว้ (R-5 เปิดกลับและทดสอบเอง)
  const s0 = await ok('owner', 'get', '/settings');
  assert.deepEqual([s0.qc_mode, s0.qc_self_check], ['all', false]);
  await ok('owner', 'put', '/settings', { qc_mode: 'off' });
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const stockSvc = require('../src/services/stockService');
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const wh = (await ok('owner', 'get', '/warehouses')).rows[0];
  const wh2 = await ok('owner', 'post', '/warehouses', { code: 'WHR3', name: 'ສາງ R3' });
  // สินค้า: น้ำยาแอร์ 450 บาท (ล็อต A 2 ชิ้น ทุน 280 · ล็อต B 5 ชิ้น ทุน 300) · ฟิวเตอร์ 350 ประกัน 1 เดือน (3 ชิ้น ทุน 200) · ของไม่มีในคลัง
  const gas = await ok('owner', 'post', '/products', { name: 'ນ້ຳຢາແອ R3', price_retail: 45000 });
  const filter = await ok('owner', 'post', '/products', { name: 'ຟິວເຕີແອ R3', price_retail: 35000, warranty_months: 1 });
  const none = await ok('owner', 'post', '/products', { name: 'ອາໄຫຼ່ບໍ່ມີ R3', price_retail: 10000 });
  await m.sequelize.transaction(async (t) => {
    const base = { warehouse_id: wh.id, source_type: 'adjust', type: 'adjust_in', ref: { type: 'test', id: 0, no: 'R3' } };
    await stockSvc.addLot({ ...base, product_id: gas.id, qty: 2, unit_cost_thb: 28000, received_at: new Date('2026-01-01') }, t);
    await stockSvc.addLot({ ...base, product_id: gas.id, qty: 5, unit_cost_thb: 30000, received_at: new Date('2026-02-01') }, t);
    await stockSvc.addLot({ ...base, product_id: filter.id, qty: 3, unit_cost_thb: 20000 }, t);
  });
  const svcFlat = await ok('owner', 'post', '/services', { name: 'ປ່ຽນຄອມແອ R3', price: 200000, pricing: 'flat', warranty_days: 90, warranty_km: 5000 });
  const svcHour = await ok('owner', 'post', '/services', { name: 'ກວດໄຟແອ R3', price: 0, pricing: 'hourly', hourly_rate_thb: 40000 });
  const newJob = async (odometer_in = 90000, car = null) => ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: car || await freshCar(), odometer_in, symptom: 'ແອບໍ່ເຢັນ R3', technician_ids: [tech.id] });
  const add = (j, body) => ok('manager', 'post', `/jobs/${j.id}/estimate-lines`, body);
  const approveAll = (j, lines) => ok('manager', 'post', `/jobs/${j.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: lines.filter((x) => x.status === 'pending').map((x) => x.id) });
  const byDesc = (r, d) => r.estimate_lines.find((x) => x.description.startsWith(d));
  const issue = (role, j, line, qty, extra = {}) => call(role, 'post', `/jobs/${j.id}/part-issues`, { estimate_line_id: line.id, qty, ...extra });

  // ----- งาน A: อนุมัติ 1.5 ชม. × 400 = 600 · เหมา 2,000 · น้ำยา 2 × 450 · ฟิวเตอร์ 1 × 350 · ของไม่มี 1 × 100 · อะไหล่ลูกค้า = 3,950 -----
  const A = await newJob();
  await add(A, { line_type: 'labor', service_id: svcHour.id, qty: 1.5 });
  await add(A, { line_type: 'labor', service_id: svcFlat.id });
  await add(A, { line_type: 'part', product_id: gas.id, qty: 2 });
  await add(A, { line_type: 'part', product_id: filter.id, qty: 1 });
  await add(A, { line_type: 'part', product_id: none.id, qty: 1 });
  let r = await add(A, { line_type: 'customer_part', description: 'ຄອມແອລູກຄ້າ R3' });
  r = await approveAll(A, r.estimate_lines);
  const L = { hour: byDesc(r, 'ກວດໄຟແອ'), flat: byDesc(r, 'ປ່ຽນຄອມແອ'), gas: byDesc(r, 'ນ້ຳຢາແອ'), filter: byDesc(r, 'ຟິວເຕີແອ'), none: byDesc(r, 'ອາໄຫຼ່ບໍ່ມີ'), cust: byDesc(r, 'ຄອມແອລູກຄ້າ') };
  const orderId = r.order_id;
  assert.equal((await ok('owner', 'get', `/sales-orders/${orderId}`)).total_thb, 395000);
  await ok('sales', 'post', `/sales-orders/${orderId}/pay`, { lines: cashThb(158000) }); // มัดจำ 40%
  await ok('technician', 'post', `/jobs/${A.id}/repair-status`, { status: 'repairing' });

  // ① เบิก: ช่างคนอื่น 403 · ฝ่ายขายไม่มีสิทธิ์ 403 · เกินที่อนุมัติ 409 · ของไม่พอ 409 · บรรทัดค่าแรง/อะไหล่ลูกค้าเบิกไม่ได้
  const gasBefore = await qtyOf(gas.id);
  assert.equal((await issue('technician2', A, L.gas, 1)).status, 403);
  assert.equal((await issue('sales', A, L.gas, 1)).status, 403);
  let x = await issue('technician', A, L.gas, 3);
  assert.deepEqual([x.status, x.body.error.code], [409, 'OVER_APPROVED']);
  x = await issue('technician', A, L.none, 1);
  assert.deepEqual([x.status, x.body.error.code], [409, 'INSUFFICIENT_STOCK']);
  x = await issue('technician', A, L.hour, 1);
  assert.deepEqual([x.status, x.body.error.code], [409, 'NOT_ISSUABLE']);
  x = await issue('technician', A, L.cust, 1);
  assert.deepEqual([x.status, x.body.error.code], [409, 'NOT_ISSUABLE']);
  x = await issue('technician', A, L.gas, 0);
  assert.deepEqual([x.status, x.body.error.code], [400, 'INVALID_NUMBER']);
  // ช่างเบิก 2 จากล็อต A (ทุน 280) · ช่างไม่เห็นต้นทุน
  x = await issue('technician', A, L.gas, 2);
  assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal(x.body.estimate_lines.find((l) => l.id === L.gas.id).issued_qty, 2);
  assert.ok(!JSON.stringify(x.body).includes('issued_cost_thb') && !JSON.stringify(x.body).includes('unit_cost_thb'), 'ช่างไม่เห็นต้นทุน');
  assert.equal(await qtyOf(gas.id), gasBefore - 2);
  r = await ok('manager', 'get', `/jobs/${A.id}`);
  assert.equal(r.estimate_lines.find((l) => l.id === L.gas.id).issued_cost_thb, 56000);
  // คืน 1 → กลับล็อตเดิม · คืนเกินที่เบิก 409 · เบิกอีก 1 → ล็อต A อีกครั้ง (ทุน 280)
  x = await issue('technician', A, L.gas, -3);
  assert.deepEqual([x.status, x.body.error.code], [409, 'OVER_RETURN']);
  await ok('technician', 'post', `/jobs/${A.id}/part-issues`, { estimate_line_id: L.gas.id, qty: -1 });
  await ok('technician', 'post', `/jobs/${A.id}/part-issues`, { estimate_line_id: L.gas.id, qty: 1 });
  r = await ok('manager', 'get', `/jobs/${A.id}`);
  assert.deepEqual([r.estimate_lines.find((l) => l.id === L.gas.id).issued_qty, r.estimate_lines.find((l) => l.id === L.gas.id).issued_cost_thb], [2, 56000]);
  assert.equal(r.part_issues.length, 3); // เบิก 2 (ล็อต A แถวเดียว) · คืน 1 · เบิก 1
  assert.equal(r.parts_on_hand[gas.id], gasBefore - 2);
  // งานเดียวเบิกจากคลังเดียว · คลังเบิกได้ (RQ-10)
  x = await issue('warehouse', A, L.filter, 1, { warehouse_id: wh2.id });
  assert.deepEqual([x.status, x.body.error.code], [409, 'WAREHOUSE_MISMATCH']);
  // ย้ายไป "ซ่อมเสร็จ" เองไม่ได้ ต้องปิดบิล
  await fail('technician', 'post', `/jobs/${A.id}/repair-status`, { status: 'ready' }, 409, 'REPAIR_NEEDS_CLOSE');

  // ② ปิดงาน: ช่างปิดไม่ได้ · มีบรรทัดรอลูกค้า = ปิดไม่ได้ · จำนวนใช้เกินที่อนุมัติ 400 (ไม่เปลี่ยนอะไร)
  await fail('technician', 'post', `/jobs/${A.id}/repair-close`, {}, 403);
  r = await add(A, { line_type: 'labor', description: 'ລໍຖ້າ R3', unit_price_thb: 1000 });
  await fail('manager', 'post', `/jobs/${A.id}/repair-close`, {}, 409, 'PENDING_LINES');
  await ok('manager', 'delete', `/jobs/${A.id}/estimate-lines/${r.estimate_lines.find((l) => l.status === 'pending').id}`);
  await fail('manager', 'post', `/jobs/${A.id}/repair-close`, { lines: [{ id: L.gas.id, used_qty: 3 }] }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', `/jobs/${A.id}/repair-close`, { lines: [{ id: L.hour.id, actual_hours: 1.234 }] }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', `/jobs/${A.id}/repair-close`, { lines: [{ id: 999999 }] }, 400, 'INVALID_LINE');
  assert.equal(await qtyOf(gas.id), gasBefore - 2, 'ปิดไม่ผ่าน = stock ไม่เปลี่ยน');
  // ชั่วโมงจริง 1.25 → 500 · น้ำยาใช้ 1 (คืน 1) · ฟิวเตอร์ใช้ 1 (ยังไม่เบิก → ตัดตอนปิด) · ของไม่มีไม่ได้ใช้ → ออกจากบิล
  const filterBefore = await qtyOf(filter.id);
  r = await ok('manager', 'post', `/jobs/${A.id}/repair-close`, { lines: [
    { id: L.hour.id, actual_hours: 1.25 }, { id: L.gas.id, used_qty: 1 }, { id: L.filter.id, used_qty: 1 },
  ] });
  assert.deepEqual([r.repair_status, !!r.closed_at, !!r.ready_at, r.closed_by], ['ready', true, true, S.managerId]);
  let o = await ok('owner', 'get', `/sales-orders/${orderId}`);
  assert.deepEqual([o.status, o.total_thb, o.paid_thb], ['delivered', 50000 + 200000 + 45000 + 35000, 158000]);
  assert.equal(o.items.find((i) => i.id === L.hour.order_item_id).description, 'ກວດໄຟແອ R3 · 1.25 h');
  assert.equal(o.items.find((i) => i.id === L.none.order_item_id).qty, 0);
  assert.equal(await qtyOf(gas.id), gasBefore - 1);
  assert.equal(await qtyOf(filter.id), filterBefore - 1);
  // ต้นทุนในบิล = ล็อตที่เบิก: น้ำยา 280 · ฟิวเตอร์ 200 · ค่าแรงไม่มีต้นทุน
  const items = await m.SalesOrderItem.findAll({ where: { order_id: orderId } });
  const cost = (id) => items.find((i) => i.id === id).cost_thb;
  assert.deepEqual([cost(L.gas.order_item_id), cost(L.filter.order_item_id), cost(L.hour.order_item_id)], [28000, 20000, 0]);
  const mv = await q(`SELECT type, SUM(qty) q FROM stock_movements WHERE product_id = ${gas.id} AND (ref_type = 'job_order' OR ref_type = 'delivery') GROUP BY type ORDER BY type`);
  assert.deepEqual(mv.map((v) => [v.type, Number(v.q)]).sort((a, b) => a[0].localeCompare(b[0])), [['repair_issue', -3], ['repair_return', 3], ['sale', -1]]);
  // ชุดข้อมูลบัญชี: ต้นทุนขาย = ยอด stock ที่ขาย และยอด stock ยกไปตรงทุกข้อ
  const pk = await ok('accountant', 'get', `/reports/accountant-pack?from=${today}&to=${today}`);
  for (const c of pk.checks) assert.ok(c.ok, `check ${c.key} ${c.account || ''}: pack ${c.pack} ≠ report ${c.report}`);
  // ปิดแล้ว: ปิดซ้ำ / เบิก / แก้ใบประเมิน / ย้ายขั้น / ยกเลิก ไม่ได้ (C34)
  await fail('manager', 'post', `/jobs/${A.id}/repair-close`, {}, 409, 'BILL_CLOSED');
  x = await issue('technician', A, L.gas, -1);
  assert.deepEqual([x.status, x.body.error.code], [409, 'BILL_CLOSED']);
  await fail('manager', 'post', `/jobs/${A.id}/estimate-lines`, { line_type: 'customer_part', description: 'x' }, 409, 'BILL_CLOSED');
  await fail('technician', 'post', `/jobs/${A.id}/repair-status`, { status: 'repairing' }, 409, 'BILL_CLOSED');
  await fail('sales', 'post', `/jobs/${A.id}/cancel`, {}, 409, 'BILL_CLOSED');

  // ③ ส่งรถ: ค้าง 3,300 − 1,580 = 1,720 · ไม่จ่าย / จ่ายไม่ครบ 409 (ไม่บันทึกเงิน) · เลขไมล์ต่ำกว่าตอนรับ 400 · ช่างทำไม่ได้
  await fail('technician', 'post', `/jobs/${A.id}/handover`, {}, 403);
  await fail('sales', 'post', `/jobs/${A.id}/handover`, {}, 409, 'PAYMENT_REQUIRED');
  await fail('sales', 'post', `/jobs/${A.id}/handover`, { payments: cashThb(100000) }, 409, 'PAYMENT_REQUIRED');
  await fail('sales', 'post', `/jobs/${A.id}/handover`, { payments: cashThb(172000), odometer_out: 89999 }, 400, 'ODOMETER_LOWER');
  assert.equal((await ok('owner', 'get', `/sales-orders/${orderId}`)).paid_thb, 158000, 'ส่งรถไม่ผ่าน = ไม่รับเงิน');
  const refA = 'r3-handover-A-0001';
  r = await ok('sales', 'post', `/jobs/${A.id}/handover`, { payments: cashThb(172000), odometer_out: 90012, client_ref: refA });
  assert.deepEqual([r.repair_status, r.status, r.odometer_out, r.delivered_by, !!r.completed_at], ['delivered', 'completed', 90012, S.salesId, true]);
  r = await ok('sales', 'post', `/jobs/${A.id}/handover`, { payments: cashThb(172000), odometer_out: 90012, client_ref: refA }); // กดซ้ำ
  o = await ok('owner', 'get', `/sales-orders/${orderId}`);
  assert.equal(o.paid_thb, 330000);
  assert.equal((await m.Payment.count({ where: { order_id: orderId, type: 'payment' } })), 1, 'กดซ้ำไม่รับเงินซ้ำ');
  // ประกัน: ค่าแรงเหมา 90 วัน / 5,000 กม. จากเลขไมล์ตอนส่ง · ฟิวเตอร์ 1 เดือน (ประกันสินค้า) · ชั่วโมง/น้ำยา/อะไหล่ลูกค้า ไม่มี
  const ws = await m.Warranty.findAll({ where: { job_id: A.id }, order: [['id', 'ASC']] });
  const d90 = new Date(`${today}T00:00:00Z`); d90.setUTCDate(d90.getUTCDate() + 90);
  assert.deepEqual(ws.map((w) => [w.description, w.covers, w.start_date, w.start_km, w.end_km]), [
    ['ປ່ຽນຄອມແອ R3', 'labor', today, 90012, 95012], ['ຟິວເຕີແອ R3', 'part', today, 90012, null],
  ]);
  assert.equal(ws[0].end_date, d90.toISOString().slice(0, 10));
  assert.ok(ws[1].end_date > today);
  await fail('sales', 'post', `/jobs/${A.id}/handover`, { payments: cashThb(1) }, 409, 'JOB_CLOSED');
  const ho = await q(`SELECT user_id, detail FROM audit_logs WHERE entity = 'job_order' AND entity_id = ${A.id} AND action IN ('repair_close','handover','part_issue','part_return') ORDER BY id`);
  assert.deepEqual(ho.map((a) => a.user_id), [tech.id, tech.id, tech.id, S.managerId, S.salesId]);

  // ----- งาน B: ชั่วโมงจริงเกินที่อนุมัติ → คิดเท่าที่อนุมัติ (RQ-9) · มัดจำเกินบิล → คืนเงินตอนส่งรถ -----
  const B = await newJob();
  await add(B, { line_type: 'labor', service_id: svcHour.id, qty: 1 });
  r = await add(B, { line_type: 'part', product_id: gas.id, qty: 1 });
  r = await approveAll(B, r.estimate_lines);
  await ok('sales', 'post', `/sales-orders/${r.order_id}/pay`, { lines: cashThb(85000) });
  await ok('technician', 'post', `/jobs/${B.id}/repair-status`, { status: 'repairing' });
  r = await ok('manager', 'post', `/jobs/${B.id}/repair-close`, { lines: [{ id: byDesc(r, 'ກວດໄຟແອ').id, actual_hours: 2 }, { id: byDesc(r, 'ນ້ຳຢາແອ').id, used_qty: 0 }] });
  assert.equal(r.estimate_lines.find((l) => l.pricing === 'hourly').actual_hours, 2);
  o = await ok('owner', 'get', `/sales-orders/${r.order_id}`);
  assert.equal(o.total_thb, 40000, 'คิดไม่เกิน 1 ชม. ที่อนุมัติ');
  await fail('sales', 'post', `/jobs/${B.id}/handover`, {}, 400, 'REFUND_METHOD_REQUIRED');
  await ok('sales', 'post', `/jobs/${B.id}/handover`, { refund_method: 'cash', refund_currency: 'THB' });
  o = await ok('owner', 'get', `/sales-orders/${r.order_id}`);
  assert.equal(o.paid_thb, 40000);

  // ----- งาน C: ยกเลิกงานที่เบิกอะไหล่แล้ว → คืนเข้าล็อตเดิมทั้งหมด (C36) -----
  const C = await newJob();
  r = await add(C, { line_type: 'part', product_id: gas.id, qty: 2 });
  r = await approveAll(C, r.estimate_lines);
  await ok('technician', 'post', `/jobs/${C.id}/repair-status`, { status: 'repairing' });
  const beforeC = await qtyOf(gas.id);
  await ok('technician', 'post', `/jobs/${C.id}/part-issues`, { estimate_line_id: r.estimate_lines[0].id, qty: 2 });
  assert.equal(await qtyOf(gas.id), beforeC - 2);
  r = await ok('sales', 'post', `/jobs/${C.id}/cancel`, {});
  assert.deepEqual([r.repair_status, r.estimate_lines[0].issued_qty], ['cancelled', 0]);
  assert.equal(await qtyOf(gas.id), beforeC);

  // ----- งาน D: รถกลับมาในประกัน (RQ-13) ที่ 91,000 km → ประกันค่าแรงยังคุ้มครอง เหลือ 4,012 km -----
  const D = await newJob(91000, A.vehicle_id); // เคลมประกันต้องเป็นรถคันเดียวกับงาน A (ส่งรถแล้ว จึงเปิดใบใหม่ได้)
  r = await ok('sales', 'get', `/jobs/${D.id}`);
  const wLabor = r.vehicle_warranties.find((w) => w.id === ws[0].id);
  assert.deepEqual([wLabor.active, wLabor.km_left], [true, 4012]);
  assert.ok((await ok('sales', 'get', '/jobs?job_type=repair&open=1')).rows.find((j) => j.id === D.id).active_warranty);
  // ฝ่ายขาย (ไม่มีสิทธิ์ลดราคา) เพิ่มบรรทัดเคลมได้ ราคา 0 ไม่ออกประกันใหม่
  r = await ok('sales', 'post', `/jobs/${D.id}/estimate-lines`, { line_type: 'labor', service_id: svcFlat.id, warranty_id: ws[0].id });
  const claim = r.estimate_lines[0];
  assert.deepEqual([claim.line_total_thb, claim.warranty_id, claim.warranty_days, claim.warranty_km], [0, ws[0].id, 0, 0]);
  // ประกันหมดตาม กม. → เคลมไม่ได้ · ประกันของรถคันอื่น → ไม่ได้
  await ws[0].update({ end_km: 90500 });
  await fail('sales', 'post', `/jobs/${D.id}/estimate-lines`, { line_type: 'labor', service_id: svcFlat.id, warranty_id: ws[0].id }, 409, 'WARRANTY_EXPIRED');
  await ws[0].update({ end_km: 95012 });
  const otherCar = await ok('sales', 'post', '/vehicles', { customer_id: S.retail.id, brand: 'Ford', model: 'Ranger', plate: 'ຂຂ 3333' });
  const other = await m.Warranty.create({ job_id: A.id, vehicle_id: otherCar.id, description: 'x', start_date: today, end_date: today });
  await fail('sales', 'post', `/jobs/${D.id}/estimate-lines`, { line_type: 'labor', service_id: svcFlat.id, warranty_id: other.id }, 400, 'INVALID_WARRANTY');
  await other.destroy();
  // อนุมัติเคลม (ยอด 0 ไม่ต้องมัดจำ) → เริ่มซ่อม → ปิด → ส่งรถโดยไม่ต้องรับเงิน · ไม่มีประกันใหม่
  r = await approveAll(D, r.estimate_lines);
  assert.equal(r.deposit.required_thb, 0);
  await ok('technician', 'post', `/jobs/${D.id}/repair-status`, { status: 'repairing' });
  await ok('manager', 'post', `/jobs/${D.id}/repair-close`, {});
  r = await ok('sales', 'post', `/jobs/${D.id}/handover`, {});
  assert.equal(r.repair_status, 'delivered');
  assert.equal(await m.Warranty.count({ where: { job_id: D.id } }), 0);
});

test('งานซ่อม R-4: ค่าคอมช่าง (ค่าแรงหลังส่วนลด, สัดส่วนต่องาน, ไม่คิดอะไหล่), รายงาน 3 ส่วนงาน = ยอดขายเดิม, รายงานงานซ่อม/เคลม, สิทธิ์', async () => {
  const stockSvc = require('../src/services/stockService');
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const tech2 = await m.User.findOne({ where: { username: 'technician2' } });
  const wh = (await ok('owner', 'get', '/warehouses')).rows[0];
  // ตั้ง % คอม: ช่าง 1 = 10% · ช่าง 2 = 5% · เงินเดือนเป็นข้อมูลอ้างอิง · ค่าผิด 400 · ฝ่ายขายแก้ไม่ได้
  await fail('owner', 'put', `/users/${tech.id}`, { commission_bp: 10001 }, 400);
  await fail('sales', 'put', `/users/${tech.id}`, { commission_bp: 1000 }, 403);
  let u = await ok('owner', 'put', `/users/${tech.id}`, { commission_bp: 1000, salary_thb: 300000000 });
  assert.deepEqual([u.commission_bp, u.salary_thb], [1000, 300000000]);
  await ok('owner', 'put', `/users/${tech2.id}`, { commission_bp: 500 });
  assert.equal((await ok('owner', 'get', '/users')).find((x) => x.id === tech2.id).commission_bp, 500);

  const day = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const range = `from=${day}&to=${day}`;
  const before = await ok('owner', 'get', `/reports/commissions?${range}`);
  const lineBefore = await ok('owner', 'get', `/reports/breakdown?by=line&${range}`);
  const rowOf = (rep, id) => rep.rows.find((x) => x.user_id === id) || { base: 0, commission: 0 };

  const part = await ok('owner', 'post', '/products', { name: 'ອາໄຫຼ່ R4', price_retail: 50000 });
  await m.sequelize.transaction((t) => stockSvc.addLot({ warehouse_id: wh.id, source_type: 'adjust', type: 'adjust_in', ref: { type: 'test', id: 0, no: 'R4' }, product_id: part.id, qty: 1, unit_cost_thb: 30000 }, t));
  const svc = await ok('owner', 'post', '/services', { name: 'ຄ່າແຮງ R4', price: 200000, pricing: 'flat' });
  const J = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 95000, symptom: 'R4', technician_ids: [tech.id, tech2.id] });
  // ค่าแรง 2,000 ลด 200 = 1,800 · อะไหล่ 500 (ไม่คิดคอม)
  await ok('manager', 'post', `/jobs/${J.id}/estimate-lines`, { line_type: 'labor', service_id: svc.id, discount_thb: 20000 });
  let r = await ok('manager', 'post', `/jobs/${J.id}/estimate-lines`, { line_type: 'part', product_id: part.id, qty: 1 });
  r = await ok('manager', 'post', `/jobs/${J.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((x) => x.id) });
  const partLine = r.estimate_lines.find((x) => x.line_type === 'part');

  // สัดส่วน 70/30: ผู้จัดการเท่านั้น · ต้องครบทุกคน รวม 100% · ส่ง [] = แบ่งเท่ากัน
  const shares = (a, b) => ({ shares: [{ user_id: tech.id, share_bp: a }, { user_id: tech2.id, share_bp: b }] });
  await fail('sales', 'put', `/jobs/${J.id}/technician-shares`, shares(7000, 3000), 403);
  await fail('technician', 'put', `/jobs/${J.id}/technician-shares`, shares(7000, 3000), 403);
  await fail('manager', 'put', `/jobs/${J.id}/technician-shares`, shares(7000, 2000), 400, 'INVALID_SHARES');
  await fail('manager', 'put', `/jobs/${J.id}/technician-shares`, { shares: [{ user_id: tech.id, share_bp: 10000 }] }, 400, 'INVALID_SHARES');
  r = await ok('manager', 'put', `/jobs/${J.id}/technician-shares`, shares(7000, 3000));
  assert.deepEqual(r.technicians.map((x) => [x.user_id, x.share_bp]).sort((a, b) => a[0] - b[0]), [[tech.id, 7000], [tech2.id, 3000]].sort((a, b) => a[0] - b[0]));
  // แก้ใบงานด้วยทีมเดิม = สัดส่วนยังอยู่
  await ok('manager', 'put', `/jobs/${J.id}`, { technician_ids: [tech2.id, tech.id] });
  assert.equal((await ok('manager', 'get', `/jobs/${J.id}`)).technicians.find((x) => x.user_id === tech.id).share_bp, 7000);

  await ok('technician', 'post', `/jobs/${J.id}/repair-status`, { status: 'repairing' });
  await ok('technician', 'post', `/jobs/${J.id}/part-issues`, { estimate_line_id: partLine.id, qty: 1 });
  await ok('manager', 'post', `/jobs/${J.id}/repair-close`, {});
  await ok('sales', 'post', `/jobs/${J.id}/handover`, { payments: cashThb(230000), odometer_out: 95010, client_ref: 'r4-handover-0001' });

  const after = await ok('owner', 'get', `/reports/commissions?${range}`);
  assert.equal(rowOf(after, tech.id).base - rowOf(before, tech.id).base, 126000);
  assert.equal(rowOf(after, tech2.id).base - rowOf(before, tech2.id).base, 54000);
  assert.equal(rowOf(after, tech.id).commission, Math.round(rowOf(after, tech.id).base / 10));
  assert.equal(rowOf(after, tech2.id).commission, Math.round(rowOf(after, tech2.id).base / 20));
  const jobRow = rowOf(after, tech.id).jobs.find((x) => x.job_id === J.id);
  assert.deepEqual([jobRow.labour, jobRow.share_bp, jobRow.custom, jobRow.base], [180000, 7000, true, 126000]);
  assert.equal(after.labour - before.labour, 180000, 'ค่าแรงเพิ่ม 1,800 ไม่รวมอะไหล่ 500');
  assert.equal(after.labour, after.total.base + after.unassigned);
  // ฐานค่าแรงทั้งหมด = รายได้บริการในรายงานยอดขาย
  const sales = await ok('owner', 'get', `/reports/sales?${range}&group=year`);
  assert.equal(after.labour, sales.total.service_revenue);
  // สิทธิ์: ฝ่ายขาย/ช่างดูรายงานคอมไม่ได้
  await fail('sales', 'get', `/reports/commissions?${range}`, undefined, 403);
  await fail('technician', 'get', `/reports/commissions?${range}`, undefined, 403);

  // รายงาน 3 ส่วนงาน: ยอดรวม = รายงานยอดขาย/กำไร · ส่วนงานซ่อม (key 3) เพิ่ม 2,300
  const lines = await ok('owner', 'get', `/reports/breakdown?by=line&${range}`);
  assert.equal(lines.total.revenue, sales.total.revenue);
  assert.equal(lines.total.cost, sales.total.cost);
  const rev = (rep, k) => rep.rows.find((x) => x.key === k)?.revenue || 0;
  assert.equal(rev(lines, 3) - rev(lineBefore, 3), 230000);
  assert.ok(lines.rows.every((x) => [1, 2, 3].includes(x.key)));
  const profit = await ok('owner', 'get', `/reports/profit?${range}`);
  assert.equal(lines.total.profit, profit.gross_profit);

  // รายงานงานซ่อม: 5 ขั้น, งานที่ส่งแล้วไม่อยู่ในรายการค้าง, เคลม/อัตราซ่อมซ้ำ
  const rp = await ok('manager', 'get', `/reports/repairs?${range}`);
  assert.deepEqual(rp.steps.map((x) => x.status), ['inspecting', 'awaiting_approval', 'awaiting_parts', 'repairing', 'ready']);
  assert.ok(!rp.open.some((x) => x.id === J.id));
  assert.equal(rp.open.length, rp.steps.reduce((a, x) => a + x.jobs, 0));
  assert.ok(rp.delivered >= 1);
  assert.equal(rp.claim_jobs, new Set(rp.claims.map((x) => x.job_id)).size);
  await fail('technician', 'get', `/reports/repairs?${range}`, undefined, 403);
});

test('งานซ่อม R-5: ใบตรวจรถฟรี (ไม่สร้างเงิน/stock, ไม่ได้ตรวจ ≠ ดี, สแนปช็อต, เพิ่มเข้าใบประเมิน), QC ก่อนปิดบิล (ไม่ผ่านปิดไม่ได้, รอบ 2 คัดลอกข้อผ่าน, งานเปลี่ยน = ตรวจใหม่, ช่างในงานตรวจตัวเองไม่ได้), ค่าตั้ง', async () => {
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const counts = async () => (await q('SELECT (SELECT COUNT(*) FROM cash_transactions) c, (SELECT COUNT(*) FROM stock_movements) s, (SELECT COUNT(*) FROM sales_orders) o, (SELECT COUNT(*) FROM job_estimate_lines) l'))[0];
  const stockSvc = require('../src/services/stockService');
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const wh = (await ok('owner', 'get', '/warehouses')).rows[0];
  // ค่าตั้ง: ตัวเลือกผิด 400 · ฝ่ายขายตั้งไม่ได้ · เปิด QC ทุกงาน
  await fail('owner', 'put', '/settings', { qc_mode: 'sometimes' }, 400);
  await fail('sales', 'put', '/settings', { qc_mode: 'all' }, 403);
  await ok('owner', 'put', '/settings', { qc_mode: 'all', qc_self_check: false });

  // รายการตั้งต้น RQ-16: ตรวจ 30 · QC ทั่วไป 8 + ช่วงล่าง 2 · migration 036 (C108/C109): ทั่วไป +1 = 9, ช่วงล่าง +5 = 7
  const items = async (kind) => (await ok('technician', 'get', `/check-items?kind=${kind}&active=1&limit=200`)).rows;
  const insItems = await items('inspection');
  const qcItems = await items('qc');
  assert.equal(insItems.length, 30);
  assert.equal(qcItems.filter((x) => !x.repair_system_id).length, 9);
  const susp = (await ok('sales', 'get', '/repair-systems?active=1')).rows.find((x) => x.name_en === 'Suspension');
  assert.equal(qcItems.filter((x) => x.repair_system_id === susp.id).length, 7);
  await fail('technician', 'post', '/check-items', { kind: 'qc', group_name: 'X', name: 'X' }, 403);
  await fail('owner', 'post', '/check-items', { kind: 'other', group_name: 'X', name: 'X' }, 400);
  await fail('owner', 'post', '/check-items', { kind: 'qc', name: 'X' }, 400);

  const before = await counts();
  const part = await ok('owner', 'post', '/products', { name: 'ອາໄຫຼ່ R5', price_retail: 50000 });
  await m.sequelize.transaction((t) => stockSvc.addLot({ warehouse_id: wh.id, source_type: 'adjust', type: 'adjust_in', ref: { type: 'test', id: 0, no: 'R5' }, product_id: part.id, qty: 3, unit_cost_thb: 30000 }, t));
  const J = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 120000, symptom: 'ຊ່ວງລ່າງມີສຽງ R5', system_ids: [susp.id], technician_ids: [tech.id] });
  const afterJob = await counts();
  const draftOf = (job, kind) => job.checks.find((c) => c.kind === kind && c.status === 'draft');
  const res = (check, name) => check.results.find((x) => x.name === name);

  // ① ใบตรวจรถ: ช่างที่ไม่ได้รับงาน 403 · ช่างในงานเริ่มได้ · กดซ้ำได้ใบเดิม · ตั้งต้น "ບໍ່ໄດ້ກວດ" ทุกข้อ (Q2)
  await fail('technician2', 'post', `/jobs/${J.id}/checks`, { kind: 'inspection' }, 403, 'NOT_ASSIGNED');
  await fail('technician', 'post', `/jobs/${J.id}/checks`, { kind: 'paint' }, 400);
  let r = await ok('technician', 'post', `/jobs/${J.id}/checks`, { kind: 'inspection' });
  const ins = draftOf(r, 'inspection');
  assert.equal(ins.results.length, 30);
  assert.ok(ins.results.every((x) => x.status === 'not_checked' && !x.copied));
  r = await ok('technician', 'post', `/jobs/${J.id}/checks`, { kind: 'inspection' });
  assert.equal(r.checks.filter((c) => c.kind === 'inspection').length, 1, 'กดซ้ำไม่สร้างใบซ้ำ');
  const tread = ins.results.find((x) => x.unit);
  const shocks = res(ins, 'ໂຊ້ກໜ້າ');
  const bush = res(ins, 'ບູດປີກນົກ');
  const good = ins.results.find((x) => ![shocks.id, bush.id, tread.id].includes(x.id));
  await fail('technician', 'put', `/job-checks/${ins.id}`, { results: [{ id: shocks.id, status: 'pass' }] }, 400);
  await fail('technician', 'put', `/job-checks/${ins.id}`, { results: [{ id: 999999, status: 'good' }] }, 400, 'INVALID_LINE');
  await fail('technician', 'put', `/job-checks/${ins.id}`, { results: [{ id: tread.id, value: -1 }] }, 400, 'INVALID_NUMBER');
  await fail('technician2', 'put', `/job-checks/${ins.id}`, { results: [{ id: shocks.id, status: 'critical' }] }, 403);
  await ok('technician', 'put', `/job-checks/${ins.id}`, { odometer: 120000, results: [
    { id: shocks.id, status: 'critical', note: 'ນ້ຳມັນຊຶມ' }, { id: bush.id, status: 'watch' }, { id: tread.id, status: 'watch', value: '3.5' }, { id: good.id, status: 'good' },
  ] });
  r = await ok('technician', 'post', `/job-checks/${ins.id}/finish`, { na_reason: 'not_requested' });
  const insDone = r.checks.find((c) => c.id === ins.id);
  assert.deepEqual([insDone.status, insDone.result, insDone.odometer], ['done', null, 120000]);
  assert.equal(res(insDone, 'ໂຊ້ກໜ້າ').note, 'ນ້ຳມັນຊຶມ');
  assert.equal(insDone.results.find((x) => x.id === tread.id).value, 3.5);
  assert.equal(insDone.results.filter((x) => x.status === 'not_checked').length, 26, 'ข้อที่ไม่ได้กด = ไม่ได้ตรวจ ไม่ใช่ดี');
  await fail('technician', 'put', `/job-checks/${ins.id}`, { results: [{ id: good.id, status: 'critical' }] }, 409, 'CHECK_DONE');
  // Scenario A: ใบตรวจไม่สร้างเงิน/บิล/stock/บรรทัดใบประเมิน
  assert.deepEqual(await counts(), afterJob);

  // ② สแนปช็อต: แก้ชื่อในข้อมูลหลักแล้วใบเก่าไม่เปลี่ยน
  const itemId = res(insDone, 'ໂຊ້ກໜ້າ').item_id;
  await ok('owner', 'put', `/check-items/${itemId}`, { name: 'ໂຊ້ກໜ້າ (ໃໝ່)' });
  assert.equal(res((await ok('manager', 'get', `/jobs/${J.id}`)).checks.find((c) => c.id === ins.id), 'ໂຊ້ກໜ້າ').item_id, itemId);
  await ok('owner', 'put', `/check-items/${itemId}`, { name: 'ໂຊ້ກໜ້າ' });

  // ③ เพิ่มเข้าใบประเมิน (Q7): เฉพาะ ควรดู/เร่งด่วน · ข้อละครั้ง · ผู้จัดการใบงาน · ราคา 0 รอลูกค้าตอบ
  await fail('technician', 'post', `/job-check-results/${shocks.id}/estimate`, {}, 403);
  await fail('manager', 'post', `/job-check-results/${good.id}/estimate`, {}, 409, 'NOT_A_FINDING');
  r = await ok('manager', 'post', `/job-check-results/${shocks.id}/estimate`, {});
  const fromCheck = r.estimate_lines.find((l) => l.check_result_id === shocks.id);
  assert.deepEqual([fromCheck.line_type, fromCheck.status, fromCheck.unit_price_thb, fromCheck.description], ['labor', 'pending', 0, 'ໂຊ້ກໜ້າ (ຈາກໃບກວດ)']);
  assert.equal(r.checks.find((c) => c.id === ins.id).results.find((x) => x.id === shocks.id).estimate_line.id, fromCheck.id);
  await fail('manager', 'post', `/job-check-results/${shocks.id}/estimate`, {}, 409, 'ALREADY_IN_ESTIMATE');
  const mid = await counts();
  assert.deepEqual([mid.c, mid.s, mid.l - afterJob.l], [afterJob.c, afterJob.s, 1], 'เพิ่มเข้าใบประเมินยังไม่สร้างเงิน/stock');

  // ราคาค่าแรง 1,500 + อะไหล่ 2 ชิ้น → ลูกค้าอนุมัติ → เริ่มซ่อม → เบิก 1
  await ok('manager', 'put', `/jobs/${J.id}/estimate-lines/${fromCheck.id}`, { unit_price_thb: 150000 });
  r = await ok('manager', 'post', `/jobs/${J.id}/estimate-lines`, { line_type: 'part', product_id: part.id, qty: 2 });
  r = await ok('manager', 'post', `/jobs/${J.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.filter((x) => x.status === 'pending').map((x) => x.id) });
  const partLine = r.estimate_lines.find((x) => x.line_type === 'part');
  await fail('technician2', 'post', `/jobs/${J.id}/checks`, { kind: 'qc' }, 409, 'NOT_STARTED');
  await ok('technician', 'post', `/jobs/${J.id}/repair-status`, { status: 'repairing' });
  await ok('technician', 'post', `/jobs/${J.id}/part-issues`, { estimate_line_id: partLine.id, qty: 1 });

  // ④ QC: ยังไม่ทำ = ปิดบิลไม่ได้ · ช่างในงานตรวจตัวเองไม่ได้ (RQ-19) · ช่างคนอื่นได้ · ระบบช่วงล่าง = 16 ข้อ (ทั่วไป 9 + ช่วงล่าง 7, migration 036)
  await fail('manager', 'post', `/jobs/${J.id}/repair-close`, {}, 409, 'QC_REQUIRED');
  assert.equal((await ok('manager', 'get', `/jobs/${J.id}`)).qc.state, 'none');
  await fail('technician', 'post', `/jobs/${J.id}/checks`, { kind: 'qc' }, 403, 'QC_SELF_CHECK');
  // ช่างคนอื่นเห็นงานที่รอ QC บนกระดาน (ไม่เห็นงานที่ยังไม่เริ่มซ่อมของคนอื่น) และไม่เห็นราคา
  const t2Board = (await ok('technician2', 'get', '/jobs?job_type=repair&open=1&limit=200')).rows;
  assert.ok(t2Board.some((j) => j.id === J.id));
  assert.ok(!t2Board.some((j) => !j.started_at && !j.technicians.some((x) => x.user_id !== tech.id) && j.technicians.some((x) => x.user_id === tech.id)), 'งานคนอื่นที่ยังไม่เริ่ม ไม่แสดง');
  r = await ok('technician2', 'post', `/jobs/${J.id}/checks`, { kind: 'qc' });
  assert.ok(!JSON.stringify(r).includes('unit_price_thb'), 'ช่างไม่เห็นราคา');
  const qc1 = draftOf(r, 'qc');
  assert.deepEqual([qc1.round, qc1.results.length], [1, 16]);
  assert.ok(qc1.results.every((x) => x.status === null));
  const boardState = async () => (await ok('manager', 'get', '/jobs?job_type=repair&open=1&limit=200')).rows.find((j) => j.id === J.id).qc_state;
  assert.equal(await boardState(), 'draft');
  // ตอบไม่ครบ = ปิดใบไม่ได้ · ข้อ "ความสูงรถ" ไม่ผ่าน → QC ไม่ผ่าน → ปิดบิลไม่ได้
  await fail('technician2', 'post', `/job-checks/${qc1.id}/finish`, { results: [{ id: qc1.results[0].id, status: 'pass' }] }, 409, 'QC_INCOMPLETE');
  const height = qc1.results.find((x) => x.name.startsWith('ຄວາມສູງລົດ'));
  const naId = qc1.results.find((x) => x.id !== height.id).id;
  r = await ok('technician2', 'post', `/job-checks/${qc1.id}/finish`, { odometer: 120005, results: qc1.results.map((x) => {
    if (x.id === height.id) return { id: x.id, status: 'fail', note: 'ຊ້າຍຕ່ຳກວ່າ 2 ຊມ' };
    return x.id === naId ? { id: x.id, status: 'na', note: 'ບໍ່ມີໃນລົດຄັນນີ້' } : { id: x.id, status: 'pass' }; // C109 N/A ข้อบังคับต้องมีเหตุผล
  }) });
  assert.deepEqual([r.checks.find((c) => c.id === qc1.id).result, r.qc.state], ['fail', 'fail']);
  assert.equal(await boardState(), 'fail');
  await fail('manager', 'post', `/jobs/${J.id}/repair-close`, {}, 409, 'QC_REQUIRED');

  // ⑤ รอบ 2 (RQ-20): คัดลอกข้อผ่าน/ไม่เกี่ยว ตรวจซ้ำเฉพาะข้อไม่ผ่าน · ผู้จัดการตรวจได้เสมอ
  r = await ok('manager', 'post', `/jobs/${J.id}/checks`, { kind: 'qc' });
  const qc2 = draftOf(r, 'qc');
  assert.equal(qc2.round, 2);
  assert.deepEqual([qc2.results.filter((x) => x.copied).length, qc2.results.filter((x) => x.status === null).map((x) => x.name)], [15, [height.name]]);
  assert.equal(qc2.results.find((x) => x.item_id === qc1.results.find((y) => y.id === naId).item_id).status, 'na');
  r = await ok('manager', 'post', `/job-checks/${qc2.id}/finish`, { results: [{ id: qc2.results.find((x) => x.status === null).id, status: 'pass' }] });
  assert.equal(r.qc.state, 'pass');
  assert.equal(await boardState(), 'pass');
  await fail('manager', 'post', `/jobs/${J.id}/checks`, { kind: 'qc' }, 409, 'QC_PASSED');

  // ⑥ งานเปลี่ยนหลัง QC ผ่าน (เบิกอะไหล่เพิ่ม) = ต้อง QC ใหม่ทั้งใบ (Q5)
  await ok('technician', 'post', `/jobs/${J.id}/part-issues`, { estimate_line_id: partLine.id, qty: 1 });
  assert.equal((await ok('manager', 'get', `/jobs/${J.id}`)).qc.state, 'stale');
  assert.equal(await boardState(), 'stale');
  await fail('manager', 'post', `/jobs/${J.id}/repair-close`, {}, 409, 'QC_REQUIRED');
  r = await ok('technician2', 'post', `/jobs/${J.id}/checks`, { kind: 'qc' });
  const qc3 = draftOf(r, 'qc');
  assert.deepEqual([qc3.round, qc3.results.filter((x) => x.copied).length], [3, 0]);
  r = await ok('technician2', 'post', `/job-checks/${qc3.id}/finish`, { results: qc3.results.map((x) => ({ id: x.id, status: 'pass' })) });
  assert.equal(r.qc.state, 'pass');
  // ใบตรวจ/QC ไม่สร้างเงินหรือ stock เอง: ก่อนปิดบิล stock เปลี่ยนเฉพาะเบิก 2 ครั้ง ไม่มีเงินเข้า
  const preClose = await counts();
  assert.deepEqual([preClose.c, preClose.s - afterJob.s], [before.c, 2]);
  r = await ok('manager', 'post', `/jobs/${J.id}/repair-close`, {});
  assert.equal(r.repair_status, 'ready');
  await fail('technician2', 'post', `/jobs/${J.id}/checks`, { kind: 'qc' }, 409, 'BILL_CLOSED');

  // ⑦ qc_self_check เปิด = ช่างในงานตรวจเองได้ · systems = เฉพาะงานที่มีรายการ QC ของระบบ · off = ไม่บังคับ
  const K = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 121000, symptom: 'R5 K', system_ids: [], technician_ids: [tech.id] });
  r = await ok('manager', 'post', `/jobs/${K.id}/estimate-lines`, { line_type: 'labor', description: 'ກວດທົ່ວໄປ R5', unit_price_thb: 20000 });
  await ok('manager', 'post', `/jobs/${K.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((x) => x.id) });
  await ok('technician', 'post', `/jobs/${K.id}/repair-status`, { status: 'repairing' });
  await ok('owner', 'put', '/settings', { qc_self_check: true });
  r = await ok('technician', 'post', `/jobs/${K.id}/checks`, { kind: 'qc' });
  const qcK = draftOf(r, 'qc');
  assert.equal(qcK.results.length, 9, 'ไม่มีระบบ = QC ทั่วไป 9 ข้อ (migration 036 +1)');
  await ok('owner', 'put', '/settings', { qc_mode: 'systems', qc_self_check: false });
  assert.equal((await ok('manager', 'get', `/jobs/${K.id}`)).qc.required, false, 'systems: งานไม่มีรายการ QC ของระบบ ไม่บังคับ');
  assert.equal((await ok('manager', 'get', `/jobs/${J.id}`)).qc.required, true);
  await ok('owner', 'put', '/settings', { qc_mode: 'off' });
  assert.equal((await ok('manager', 'get', `/jobs/${K.id}`)).qc.required, false);
  await ok('owner', 'put', '/settings', { qc_mode: 'all' });
  await ok('manager', 'post', `/job-checks/${qcK.id}/finish`, { results: qcK.results.map((x) => ({ id: x.id, status: 'pass' })) });
  assert.equal((await ok('manager', 'get', `/jobs/${K.id}`)).qc.state, 'pass');
});

test('งานซ่อม A/B/C/F: ส่งรถคืนไม่ซ่อม (แยกจากยกเลิก, ไม่สร้างเงิน), ค่าวินิจฉัย (ปฏิเสธ/อนุมัติ, ไม่หักจากค่าซ่อม, ไม่ต้อง QC), ผลวินิจฉัย → ใบเสนอราคา, QC ไม่ผ่าน → งานต้องแก้ + ช่างแจ้งแก้แล้ว', async () => {
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const counts = async () => (await q('SELECT (SELECT COUNT(*) FROM cash_transactions) c, (SELECT COUNT(*) FROM stock_movements) s, (SELECT COUNT(*) FROM sales_orders) o'))[0];
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const tech2 = await m.User.findOne({ where: { username: 'technician2' } });
  const day = require('../src/utils/money').today();
  const range = `from=${day}&to=${day}`;
  await ok('owner', 'put', '/settings', { qc_mode: 'all', qc_self_check: false });
  const newJob = async (symptom) => ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 130000, symptom, system_ids: [], technician_ids: [tech.id] });
  const draftOf = (job, kind) => job.checks.find((c) => c.kind === kind && c.status === 'draft');
  const audit = async (id, action) => q(`SELECT user_id, detail FROM audit_logs WHERE entity = 'job_order' AND entity_id = ${id} AND action = '${action}'`);

  // ---------- A: ตรวจฟรีอย่างเดียว → ส่งรถคืนไม่ซ่อม ----------
  const c0 = await counts();
  const A = await newJob('ກວດຟຣີ A');
  let r = await ok('technician', 'post', `/jobs/${A.id}/checks`, { kind: 'inspection' });
  const insA = draftOf(r, 'inspection');
  await ok('technician', 'post', `/job-checks/${insA.id}/finish`, { na_reason: 'not_requested', results: [{ id: insA.results[0].id, status: 'good' }] });
  await fail('technician', 'post', `/jobs/${A.id}/return`, { reason: 'not_wanted' }, 403);
  await fail('sales', 'post', `/jobs/${A.id}/return`, { reason: 'later' }, 400);
  await fail('sales', 'post', `/jobs/${A.id}/return`, { reason: 'other' }, 400, 'REQUIRED');
  await fail('sales', 'post', `/jobs/${A.id}/return`, { reason: 'not_wanted', odometer_out: 129999 }, 400, 'ODOMETER_LOWER');
  r = await ok('sales', 'post', `/jobs/${A.id}/return`, { reason: 'not_wanted', note: 'ລູກຄ້າຈະກັບມາໃໝ່', odometer_out: 130002 });
  assert.deepEqual([r.repair_status, r.status, r.return_reason, r.return_note, r.odometer_out, r.returned_user.id], ['cancelled', 'cancelled', 'not_wanted', 'ລູກຄ້າຈະກັບມາໃໝ່', 130002, (await m.User.findOne({ where: { username: 'sales' } })).id]);
  assert.ok(r.returned_at && !r.order_id);
  assert.deepEqual(await counts(), c0, 'A: ไม่สร้างเงิน/บิล/stock');
  assert.equal((await audit(A.id, 'repair_return')).length, 1);
  await fail('sales', 'post', `/jobs/${A.id}/return`, { reason: 'not_wanted' }, 409, 'JOB_CLOSED');
  await fail('technician', 'post', `/jobs/${A.id}/checks`, { kind: 'inspection' }, 409, 'JOB_CLOSED');
  // ยกเลิกธรรมดายังแยกจากส่งคืน (returned_at ว่าง)
  const X = await newJob('ຍົກເລີກ X');
  r = await ok('sales', 'post', `/jobs/${X.id}/cancel`, {});
  assert.deepEqual([r.repair_status, r.returned_at], ['cancelled', null]);

  // ---------- B: ลูกค้าไม่อนุมัติค่าวินิจฉัย → ส่งรถคืนไม่ซ่อม ----------
  await fail('sales', 'post', '/services', { name: 'ຄ່າກວດວິເຄາະ B', price: 50000, is_diagnosis: true }, 403);
  const diag = await ok('owner', 'post', '/services', { name: 'ຄ່າກວດວິເຄາະລະບົບໄຟ', price: 50000, warranty_days: 30, is_diagnosis: true });
  assert.equal(diag.is_diagnosis, true);
  const B = await newJob('ໄຟບໍ່ຕິດ B');
  r = await ok('manager', 'post', `/jobs/${B.id}/estimate-lines`, { line_type: 'labor', service_id: diag.id, scope: 'ກວດສາຍໄຟ ແລະ ຟິວ', expected_minutes: 60 });
  const lineB = r.estimate_lines[0];
  assert.deepEqual([lineB.is_diagnosis, lineB.scope, lineB.expected_minutes, lineB.unit_price_thb, lineB.warranty_days], [true, 'ກວດສາຍໄຟ ແລະ ຟິວ', 60, 50000, 0], 'ค่าวินิจฉัยจากบริการ ไม่มีประกันงาน');
  await fail('manager', 'post', `/jobs/${B.id}/estimate-lines`, { line_type: 'labor', description: 'X', expected_minutes: 0 }, 400);
  // แก้ราคาต่องานได้ (สูงขึ้น) · ติ๊กเองได้ในบรรทัดพิมพ์ชื่อ
  r = await ok('manager', 'put', `/jobs/${B.id}/estimate-lines/${lineB.id}`, { unit_price_thb: 60000 });
  assert.deepEqual([r.estimate_lines[0].unit_price_thb, r.estimate_lines[0].is_diagnosis, r.estimate_lines[0].scope], [60000, true, 'ກວດສາຍໄຟ ແລະ ຟິວ']);
  await fail('technician', 'post', `/jobs/${B.id}/checks`, { kind: 'diagnosis' }, 409, 'DIAGNOSIS_NOT_APPROVED');
  r = await ok('manager', 'post', `/jobs/${B.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [], declined_ids: [lineB.id] });
  assert.ok(!r.order_id, 'ไม่อนุมัติ = ไม่มีบิล');
  await fail('technician', 'post', `/jobs/${B.id}/checks`, { kind: 'diagnosis' }, 409, 'DIAGNOSIS_NOT_APPROVED');
  const cB = await counts();
  r = await ok('manager', 'post', `/jobs/${B.id}/return`, { reason: 'diagnosis_declined' });
  assert.deepEqual([r.repair_status, r.return_reason], ['cancelled', 'diagnosis_declined']);
  assert.deepEqual(await counts(), cB);

  // ---------- C: ลูกค้าอนุมัติค่าวินิจฉัย → ผลวินิจฉัย → ใบเสนอราคา → ไม่ซ่อมต่อ = จ่ายค่าวินิจฉัยอย่างเดียว ----------
  const C = await newJob('ເຄື່ອງສັ່ນ C');
  r = await ok('manager', 'post', `/jobs/${C.id}/estimate-lines`, { line_type: 'labor', description: 'ກວດວິເຄາະເຄື່ອງຍົນ', unit_price_thb: 80000, is_diagnosis: true, scope: 'ກວດເຄື່ອງສັ່ນ' });
  const lineC = r.estimate_lines[0];
  assert.equal(lineC.is_diagnosis, true);
  r = await ok('manager', 'post', `/jobs/${C.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [lineC.id] });
  assert.ok(r.order_id, 'อนุมัติ = บิลเปิด');
  assert.equal(r.qc.required, false, 'RQ-26 ค่าวินิจฉัยอย่างเดียว ไม่ต้อง QC');
  await fail('sales', 'post', `/jobs/${C.id}/return`, { reason: 'repair_declined' }, 409, 'RETURN_HAS_BILL');
  // ผลวินิจฉัย: ช่างในงาน · ช่างอื่น 403 · กดซ้ำได้ใบเดิม · คำแนะนำเพิ่ม/ลบ · ปิดต้องมีสิ่งที่พบ
  await fail('technician2', 'post', `/jobs/${C.id}/checks`, { kind: 'diagnosis' }, 403, 'NOT_ASSIGNED');
  r = await ok('technician', 'post', `/jobs/${C.id}/checks`, { kind: 'diagnosis' });
  const dg = draftOf(r, 'diagnosis');
  assert.equal(dg.results.length, 0);
  r = await ok('technician', 'post', `/jobs/${C.id}/checks`, { kind: 'diagnosis' });
  assert.equal(r.checks.filter((c) => c.kind === 'diagnosis').length, 1);
  await fail('technician', 'put', `/job-checks/${dg.id}`, { results: [{ name: '' }] }, 400, 'REQUIRED');
  await fail('technician', 'put', `/job-checks/${dg.id}`, { results: [{ name: 'X', status: 'good' }] }, 400);
  r = await ok('technician', 'put', `/job-checks/${dg.id}`, { procedure: 'ອ່ານໂຄດ OBD, ກວດຫົວທຽນ', results: [{ name: 'ປ່ຽນຫົວທຽນ 4 ຫົວ', status: 'critical' }, { name: 'ລ້າງປີກຜີເສື້ອ', status: 'watch' }] });
  let dgr = r.checks.find((c) => c.id === dg.id);
  assert.deepEqual(dgr.results.map((x) => [x.name, x.status]), [['ປ່ຽນຫົວທຽນ 4 ຫົວ', 'critical'], ['ລ້າງປີກຜີເສື້ອ', 'watch']]);
  await fail('technician', 'post', `/job-checks/${dg.id}/finish`, {}, 400, 'REQUIRED');
  r = await ok('technician', 'post', `/job-checks/${dg.id}/finish`, { findings: 'ຫົວທຽນສູບ 3 ເສື່ອມ', recommendation: 'ປ່ຽນຫົວທຽນທັງຊຸດ', remove: [dgr.results[1].id] });
  dgr = r.checks.find((c) => c.id === dg.id);
  assert.deepEqual([dgr.status, dgr.findings, dgr.procedure, dgr.recommendation, dgr.results.length], ['done', 'ຫົວທຽນສູບ 3 ເສື່ອມ', 'ອ່ານໂຄດ OBD, ກວດຫົວທຽນ', 'ປ່ຽນຫົວທຽນທັງຊຸດ', 1]);
  await fail('technician', 'put', `/job-checks/${dg.id}`, { findings: 'x' }, 409, 'CHECK_DONE');
  // C3: คำแนะนำ → บรรทัดใบเสนอราคาซ่อม (ราคา 0 รอลูกค้าตอบ) ข้อละครั้ง
  const rec = dgr.results[0];
  await fail('technician', 'post', `/job-check-results/${rec.id}/estimate`, {}, 403);
  r = await ok('manager', 'post', `/job-check-results/${rec.id}/estimate`, {});
  const repairLine = r.estimate_lines.find((l) => l.check_result_id === rec.id);
  assert.deepEqual([repairLine.description, repairLine.status, repairLine.is_diagnosis, repairLine.unit_price_thb], ['ປ່ຽນຫົວທຽນ 4 ຫົວ (ຈາກຜົນກວດວິເຄາະ)', 'pending', false, 0]);
  await fail('manager', 'post', `/job-check-results/${rec.id}/estimate`, {}, 409, 'ALREADY_IN_ESTIMATE');
  await ok('manager', 'put', `/jobs/${C.id}/estimate-lines/${repairLine.id}`, { unit_price_thb: 120000 });
  // ลูกค้าไม่ซ่อมต่อ → ปิดบิลได้โดยไม่เริ่มซ่อม ไม่ต้อง QC · บิล = ค่าวินิจฉัย 800.00 เต็ม (RQ-25 ไม่หัก)
  r = await ok('manager', 'post', `/jobs/${C.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [], declined_ids: [repairLine.id] });
  assert.deepEqual([r.qc.required, r.started_at], [false, null]);
  r = await ok('manager', 'post', `/jobs/${C.id}/repair-close`, {});
  assert.deepEqual([r.repair_status, r.order.total_thb], ['ready', 80000]);
  const cC = await counts();
  r = await ok('sales', 'post', `/jobs/${C.id}/handover`, { payments: cashThb(80000), odometer_out: 130001 });
  assert.deepEqual([r.repair_status, r.returned_at], ['delivered', null]);
  assert.equal((await counts()).c - cC.c, 1, 'รับเงินค่าวินิจฉัย 1 รายการ');

  // ---------- F: QC ไม่ผ่าน → งานต้องแก้ (รายการ/ช่าง/วิธีแก้) → ช่างแจ้งแก้แล้ว → QC รอบใหม่ ----------
  const F = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 131000, symptom: 'ປ່ຽນໂຊ້ກ F', system_ids: [], technician_ids: [tech.id] });
  r = await ok('manager', 'post', `/jobs/${F.id}/estimate-lines`, { line_type: 'labor', service_id: diag.id });
  r = await ok('manager', 'post', `/jobs/${F.id}/estimate-lines`, { line_type: 'labor', description: 'ປ່ຽນໂຊ້ກໜ້າ', unit_price_thb: 100000 });
  r = await ok('manager', 'post', `/jobs/${F.id}/estimate-lines`, { line_type: 'labor', description: 'ລ້າງລົດ', unit_price_thb: 10000 });
  const [fDiag, fWork, fWash] = r.estimate_lines;
  r = await ok('manager', 'post', `/jobs/${F.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [fDiag.id, fWork.id], declined_ids: [fWash.id] });
  assert.equal(r.qc.required, true, 'มีงานซ่อมจริง = ต้อง QC');
  await ok('technician', 'post', `/jobs/${F.id}/repair-status`, { status: 'repairing' });
  r = await ok('manager', 'post', `/jobs/${F.id}/checks`, { kind: 'qc' });
  const qf = draftOf(r, 'qc');
  const [bad1, other] = qf.results;
  await fail('manager', 'put', `/job-checks/${qf.id}`, { results: [{ id: bad1.id, status: 'fail', assignee_id: tech2.id }] }, 400, 'NOT_ASSIGNED');
  await fail('manager', 'put', `/job-checks/${qf.id}`, { results: [{ id: bad1.id, status: 'fail', estimate_line_id: fWash.id }] }, 400, 'INVALID_LINE');
  await fail('manager', 'put', `/job-checks/${qf.id}`, { results: [{ id: bad1.id, status: 'fail', estimate_line_id: lineC.id }] }, 400, 'INVALID_LINE');
  // ข้อที่ผ่านไม่เก็บงานต้องแก้
  r = await ok('manager', 'put', `/job-checks/${qf.id}`, { results: [{ id: other.id, status: 'pass', assignee_id: tech.id, action: 'x' }] });
  const otherRow = r.checks.find((c) => c.id === qf.id).results.find((x) => x.id === other.id);
  assert.deepEqual([otherRow.assignee_id, otherRow.action], [null, null]);
  r = await ok('manager', 'post', `/job-checks/${qf.id}/finish`, { results: qf.results.map((x) => (x.id === bad1.id
    ? { id: x.id, status: 'fail', note: 'ນັອດບໍ່ແໜ້ນ', estimate_line_id: fWork.id, assignee_id: tech.id, action: 'ຂັນນັອດໃໝ່ຕາມແຮງບິດ' }
    : { id: x.id, status: 'pass' })) });
  const failRow = r.checks.find((c) => c.id === qf.id).results.find((x) => x.id === bad1.id);
  assert.deepEqual([r.qc.state, failRow.estimate_line_id, failRow.assignee.id, failRow.action], ['fail', fWork.id, tech.id, 'ຂັນນັອດໃໝ່ຕາມແຮງບິດ']);
  await fail('manager', 'post', `/jobs/${F.id}/repair-close`, {}, 409, 'QC_REQUIRED');
  // ช่างแจ้งแก้แล้ว: คนที่ไม่ได้ถูกระบุ 403 · คนที่ถูกระบุได้ · กดซ้ำไม่เปลี่ยน · ป้ายกระดาน fixed
  await fail('technician2', 'post', `/job-checks/${qf.id}/rework-done`, {}, 403);
  await fail('sales', 'post', `/job-checks/${qf.id}/rework-done`, {}, 403);
  r = await ok('technician', 'post', `/job-checks/${qf.id}/rework-done`, {});
  const firstAt = r.checks.find((c) => c.id === qf.id).rework_done_at;
  assert.ok(firstAt);
  assert.deepEqual([r.qc.state, r.checks.find((c) => c.id === qf.id).rework_user.id], ['fail', tech.id], 'แจ้งเท่านั้น QC ยังไม่ผ่าน');
  r = await ok('technician', 'post', `/job-checks/${qf.id}/rework-done`, {});
  assert.equal(r.checks.find((c) => c.id === qf.id).rework_done_at, firstAt);
  assert.equal((await audit(F.id, 'qc_rework_done')).length, 1);
  assert.equal((await ok('manager', 'get', '/jobs?job_type=repair&open=1&limit=200')).rows.find((j) => j.id === F.id).qc_state, 'fixed');
  // รอบ 2 คัดลอกข้อผ่าน ตรวจซ้ำข้อไม่ผ่าน → ผ่าน → ปิดบิลได้ · แจ้งแก้แล้วบนรอบเก่า = 409
  r = await ok('manager', 'post', `/jobs/${F.id}/checks`, { kind: 'qc' });
  const qf2 = draftOf(r, 'qc');
  await fail('technician', 'post', `/job-checks/${qf.id}/rework-done`, {}, 409, 'NOT_REWORK');
  await fail('technician', 'post', `/job-checks/${qf2.id}/rework-done`, {}, 409, 'NOT_REWORK');
  r = await ok('manager', 'post', `/job-checks/${qf2.id}/finish`, { results: qf2.results.filter((x) => x.status === null).map((x) => ({ id: x.id, status: 'pass' })) });
  assert.equal(r.qc.state, 'pass');
  r = await ok('manager', 'post', `/jobs/${F.id}/repair-close`, {});
  assert.equal(r.order.total_thb, 150000, 'ค่าวินิจฉัย 500 + ค่าซ่อม 1,000 คิดแยก ไม่หัก');

  // ช่างไม่ได้ระบุคน (RQ-29) = ช่างทุกคนในงานกดแจ้งได้
  const G = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 132000, symptom: 'G', system_ids: [], technician_ids: [tech.id] });
  r = await ok('manager', 'post', `/jobs/${G.id}/estimate-lines`, { line_type: 'labor', description: 'ງານ G', unit_price_thb: 10000 });
  await ok('manager', 'post', `/jobs/${G.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: [r.estimate_lines[0].id] });
  await ok('technician', 'post', `/jobs/${G.id}/repair-status`, { status: 'repairing' });
  r = await ok('technician2', 'post', `/jobs/${G.id}/checks`, { kind: 'qc' });
  const qg = draftOf(r, 'qc');
  await ok('technician2', 'post', `/job-checks/${qg.id}/finish`, { results: qg.results.map((x, i) => ({ id: x.id, status: i ? 'pass' : 'fail', ...(i ? {} : { note: 'ຕ້ອງແກ້' }) })) });
  await fail('technician2', 'post', `/job-checks/${qg.id}/rework-done`, {}, 403, 'NOT_ASSIGNED');
  await ok('technician', 'post', `/job-checks/${qg.id}/rework-done`, {});
  // ส่งรถคืนไม่ได้เมื่อมีบิล (มีงานอนุมัติ) · ยังยกเลิกได้ตามเดิม
  await fail('sales', 'post', `/jobs/${G.id}/return`, { reason: 'repair_declined' }, 409, 'RETURN_HAS_BILL');

  // รายงานงานซ่อม: ส่งคืนไม่ซ่อมนับแยกตามเหตุผล (ไม่รวมงานที่ยกเลิก)
  const rp = await ok('manager', 'get', `/reports/repairs?${range}`);
  assert.ok(rp.returned.rows.some((x) => x.id === A.id) && rp.returned.rows.some((x) => x.id === B.id));
  assert.ok(!rp.returned.rows.some((x) => x.id === X.id));
  assert.ok(rp.returned.by_reason.not_wanted >= 1 && rp.returned.by_reason.diagnosis_declined >= 1);
  assert.equal(rp.returned.total, rp.returned.rows.length);
});

test('audit 2026-11-27: PO กีบใช้เรตกีบต่อบาท · บิลงานซ่อมส่งมอบ/ยกเลิก/คืนผ่านหน้าบิลขายไม่ได้ (stock ไม่ถูกตัดซ้ำ)', async () => {
  // ① PO กีบ: ต้นทุนล็อต = ยอดกีบ ÷ เรต (เดิมใช้เรต 1 → ต้นทุนสูง 600 เท่า)
  const lakRate = Number((await ok('owner', 'get', '/meta')).rates.LAK);
  const supLak = await ok('owner', 'post', '/suppliers', { name: 'LAK Co audit', currency: 'LAK' });
  const pLak = await ok('owner', 'post', '/products', { name: 'Audit LAK part', price_retail: 200000 });
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: supLak.id, currency: 'LAK', items: [{ product_id: pLak.id, qty: 2, unit_price: lakRate * 1000 }] });
  assert.equal(Number(po.exchange_rate), lakRate);
  const rcv = await ok('owner', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 2 }] });
  const gr = rcv.receipts[0];
  assert.equal(Number(gr.exchange_rate), lakRate);
  assert.equal(gr.goods_thb, 200000, '2 × 1,000 บาท');
  assert.equal(gr.items[0].unit_cost_thb, 100000);
  // เรตที่กรอกตอนรับ (เช่น 650) ใช้แทนเรต PO
  const po2 = await ok('owner', 'post', '/purchase-orders', { supplier_id: supLak.id, currency: 'LAK', items: [{ product_id: pLak.id, qty: 1, unit_price: 650000 }] });
  const gr2 = (await ok('owner', 'post', `/purchase-orders/${po2.id}/receive`, { exchange_rate: 650, items: [{ po_item_id: po2.items[0].id, qty: 1 }] })).receipts[0];
  assert.equal(gr2.items[0].unit_cost_thb, 100000);

  // ② บิลงานซ่อม: เบิกอะไหล่แล้ว → ส่งมอบ/ยกเลิก/คืนผ่าน /sales-orders ไม่ได้ (REPAIR_BILL) · stock เท่าเดิม
  await ok('owner', 'put', '/settings', { qc_mode: 'off' });
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const job = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 1000, symptom: 'audit', technician_ids: [tech.id] });
  let r = await ok('manager', 'post', `/jobs/${job.id}/estimate-lines`, { line_type: 'part', product_id: pLak.id, qty: 2 });
  r = await ok('manager', 'post', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((x) => x.id) });
  await ok('sales', 'post', `/sales-orders/${r.order_id}/pay`, { lines: cashThb(400000) });
  await ok('technician', 'post', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
  await ok('technician', 'post', `/jobs/${job.id}/part-issues`, { estimate_line_id: r.estimate_lines[0].id, qty: 2 });
  const afterIssue = await qtyOf(pLak.id);
  assert.equal(afterIssue, 1);
  await fail('sales', 'post', `/sales-orders/${r.order_id}/deliver`, {}, 409, 'REPAIR_BILL');
  await fail('sales', 'post', `/sales-orders/${r.order_id}/cancel`, { refund_method: 'cash' }, 409, 'REPAIR_BILL');
  assert.equal(await qtyOf(pLak.id), afterIssue, 'stock ไม่ถูกตัดซ้ำ/ไม่หาย');
  // ปิดบิลที่หน้างานซ่อม (ส่งมอบจากล็อตที่เบิก) → ก่อนส่งรถยังคืนผ่านบิลขายไม่ได้ · ส่งรถแล้วคืนได้
  await ok('manager', 'post', `/jobs/${job.id}/repair-close`, {});
  assert.equal(await qtyOf(pLak.id), afterIssue, 'ปิดบิลไม่ตัด stock เพิ่ม');
  const od = await ok('owner', 'get', `/sales-orders/${r.order_id}`);
  assert.equal(od.jobs[0].job_type, 'repair');
  await fail('sales', 'post', `/sales-orders/${r.order_id}/return`, { items: [{ order_item_id: od.items[0].id, qty: 1 }], refund_method: 'cash' }, 409, 'REPAIR_BILL');
  await ok('sales', 'post', `/jobs/${job.id}/handover`, {});
  await ok('sales', 'post', `/sales-orders/${r.order_id}/return`, { items: [{ order_item_id: od.items[0].id, qty: 1 }], refund_method: 'cash', refund_currency: 'THB' });
  assert.equal(await qtyOf(pLak.id), afterIssue + 1);
  // ยกเลิกงานซ่อมที่หน้างาน (คืนอะไหล่) ยังทำได้ตามเดิม
  const job2 = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 1000, symptom: 'audit2', technician_ids: [tech.id] });
  let r2 = await ok('manager', 'post', `/jobs/${job2.id}/estimate-lines`, { line_type: 'part', product_id: pLak.id, qty: 1 });
  r2 = await ok('manager', 'post', `/jobs/${job2.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r2.estimate_lines.map((x) => x.id) });
  await ok('technician', 'post', `/jobs/${job2.id}/repair-status`, { status: 'repairing' });
  await ok('technician', 'post', `/jobs/${job2.id}/part-issues`, { estimate_line_id: r2.estimate_lines[0].id, qty: 1 });
  const s1 = await qtyOf(pLak.id);
  await ok('manager', 'post', `/jobs/${job2.id}/cancel`, {});
  assert.equal(await qtyOf(pLak.id), s1 + 1, 'ยกเลิกงานคืนอะไหล่');
  await ok('owner', 'put', '/settings', { qc_mode: 'all' });
});

test('audit 2026-11-27 (2): MED-1 ยอดยกมาติดลบไม่ได้ · MED-2 บิลไม่มีเงินกันซ้ำ · LOW-1…7', async () => {
  // MED-1: ยกมา 100 USD ใช้ไป 80 → แก้ยอดยกมาเป็น 0 ไม่ได้ (ขาด 80) · แก้เป็น 80 ได้
  const acc = await ok('owner', 'post', '/finance/accounts', { code: 'AUDMED1', name: 'Audit MED-1', type: 'cash', currency: 'USD', opening_balance: 100 });
  const cat = (await ok('owner', 'get', '/finance-categories')).rows.find((x) => x.kind === 'expense');
  await ok('owner', 'post', '/finance/entries', { kind: 'expense', category_id: cat.id, method: 'cash', currency: 'USD', amount: 80, account_id: acc.id });
  const neg = await fail('owner', 'put', `/finance/accounts/${acc.id}`, { opening_balance: 0 }, 409, 'INSUFFICIENT_FUNDS');
  assert.equal(neg.error.details.short, '80.00');
  assert.equal((await m.FinancialAccount.findByPk(acc.id)).opening_balance, '100.00', 'rollback');
  await ok('owner', 'put', `/finance/accounts/${acc.id}`, { opening_balance: 80 });

  // MED-2: บิลสั่งจองไม่รับเงิน ส่ง client_ref เดิม 2 ครั้ง (ตามลำดับ + พร้อมกัน) → บิลเดียว
  const pre = { customer_id: S.retail.id, items: [{ item_type: 'product', product_id: S.led.id, qty: 1 }], client_ref: 'audit-med2-0001' };
  const a = await ok('sales', 'post', '/sales-orders', pre);
  const b = await ok('sales', 'post', '/sales-orders', pre);
  assert.equal(a.id, b.id);
  const par = { ...pre, client_ref: 'audit-med2-0002' };
  const [c, d] = await Promise.all([call('sales', 'post', '/sales-orders', par), call('sales', 'post', '/sales-orders', par)]);
  assert.equal(c.body.id, d.body.id, JSON.stringify([c.body, d.body]));
  assert.equal(await m.SalesOrder.count({ where: { client_ref: ['audit-med2-0001', 'audit-med2-0002'] } }), 2);
  await ok('sales', 'post', `/sales-orders/${a.id}/cancel`, {});
  await ok('sales', 'post', `/sales-orders/${c.body.id}/cancel`, {});

  // LOW-1: ข้อความเลขฐาน 16 / exponent ไม่รับ · " 2 " ยังรับ
  const item = (qty) => ({ customer_id: S.retail.id, items: [{ item_type: 'product', product_id: S.led.id, qty }] });
  for (const v of ['0x10', '1e3', 'Infinity', '12.0']) await fail('sales', 'post', '/sales-orders', item(v), 400, 'INVALID_NUMBER');
  const open = await ok('sales', 'post', '/sales-orders', item(' 2 '));
  for (const amount of ['0x10', '1e2', ' ']) await fail('sales', 'post', `/sales-orders/${open.id}/pay`, { lines: [{ method: 'cash', currency: 'USD', amount }] }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', '/rates', { currency: 'USD', rate: '0x20' }, 400, 'INVALID_NUMBER');
  await ok('sales', 'post', `/sales-orders/${open.id}/cancel`, {});

  // LOW-2: description ที่ไม่ใช่ข้อความ = 400 (เดิม 500)
  await fail('owner', 'post', '/sales-orders', { customer_id: S.retail.id, items: [{ item_type: 'product', product_id: S.led.id, qty: 1, description: 123 }] }, 400, 'INVALID_VALUE');

  // LOW-3: จำนวนเกิน 1,000,000 = 400 (เดิม 500 INT ล้น)
  const wh = (await ok('owner', 'get', '/warehouses')).rows[0];
  for (const [type, k] of [['adjust', 'qty'], ['damage', 'qty'], ['count', 'counted_qty']]) {
    await fail('warehouse', 'post', '/stock/adjustments', { type, warehouse_id: wh.id, items: [{ product_id: S.led.id, [k]: 3000000000 }] }, 400, 'INVALID_NUMBER');
  }

  // LOW-4: คืน 1+1+1 ของบรรทัด 1,000.00 × 3 (หารไม่ลงตัวต่อชิ้น) รวมคืน = ยอดบรรทัดพอดี
  const p3 = await ok('owner', 'post', '/products', { name: 'Audit LOW-4', price_retail: 33334 });
  await m.sequelize.transaction((t) => require('../src/services/stockService').addLot({ product_id: p3.id, warehouse_id: wh.id, qty: 3, unit_cost_thb: 10000, source_type: 'adjust', type: 'adjust_in', ref: { type: 'test', id: 0, no: 'LOW4' } }, t));
  const so = await ok('owner', 'post', '/sales-orders', { customer_id: S.retail.id, deliver_now: true, items: [{ item_type: 'product', product_id: p3.id, qty: 3, discount_thb: 2 }], payments: cashThb(100000) });
  assert.equal(so.total_thb, 100000);
  for (let i = 0; i < 3; i += 1) await ok('owner', 'post', `/sales-orders/${so.id}/return`, { items: [{ order_item_id: so.items[0].id, qty: 1 }], refund_method: 'cash', refund_currency: 'THB' });
  const back = await ok('owner', 'get', `/sales-orders/${so.id}`);
  assert.deepEqual([back.returned_thb, back.paid_thb, back.returns.map((r) => r.total_thb)], [100000, 0, [33333, 33334, 33333]]);

  // LOW-5: เปลี่ยนรหัสผ่านแล้ว token เดิมใช้ไม่ได้ · token ใหม่ที่ได้กลับมาใช้ได้
  const u = await ok('owner', 'post', '/users', { username: 'audit_low5', full_name: 'Audit LOW-5', role: 'sales', password: 'Password-1' });
  const login = async (pw) => (await request(app).post('/api/auth/login').send({ username: 'audit_low5', password: pw })).body.token;
  const me = (tok) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${tok}`);
  const t1 = await login('Password-1');
  const t2 = await login('Password-1');
  const ch = await request(app).post('/api/auth/password').set('Authorization', `Bearer ${t1}`).send({ current_password: 'Password-1', new_password: 'Password-2' });
  assert.equal(ch.status, 200);
  assert.equal((await me(t2)).status, 401, 'เครื่องอื่นต้องเข้าใหม่');
  const fresh = await me(ch.body.token);
  assert.equal(fresh.status, 200);
  assert.ok(!JSON.stringify(fresh.body).includes('password'));
  await ok('owner', 'put', `/users/${u.id}`, { password: 'Password-3' }); // เจ้าของตั้งรหัสใหม่ → token ของผู้ใช้หมดอายุ
  assert.equal((await me(ch.body.token)).status, 401);

  // LOW-6: มี limiter รวม (header RateLimit)
  const hdr = await call('owner', 'get', '/auth/me');
  assert.ok(hdr.headers['ratelimit-limit'] || hdr.headers.ratelimit, 'RateLimit header');

  // LOW-7: คลังย้อนวันใบปรับ/โอน stock ไม่ได้ · ผู้มีสิทธิ์การเงินทำได้
  const y = new Date(Date.now() + 7 * 3600 * 1000 - 86400000).toISOString().slice(0, 10);
  await fail('warehouse', 'post', '/stock/adjustments', { type: 'adjust', adjust_date: y, warehouse_id: wh.id, items: [{ product_id: S.led.id, qty: 1 }] }, 403, 'BACKDATE_DENIED');
  const wh2 = await ok('owner', 'post', '/warehouses', { code: 'WHLOW7', name: 'LOW-7' });
  await fail('warehouse', 'post', '/stock/transfers', { from_warehouse_id: wh.id, to_warehouse_id: wh2.id, transfer_date: y, items: [{ product_id: S.led.id, qty: 1 }] }, 403, 'BACKDATE_DENIED');
  await ok('manager', 'post', '/stock/adjustments', { type: 'adjust', adjust_date: y, warehouse_id: wh.id, items: [{ product_id: S.led.id, qty: 1 }] });
});

test('MED-3 / C46: ยกเลิกรับเงินของบิลที่ส่งของแล้ว ต้องใส่เหตุผล · เหตุผลขึ้นในรายงานรายการยกเลิก', async () => {
  const p = await ok('owner', 'post', '/products', { name: 'Audit MED-3', price_retail: 50000 });
  const wh = (await ok('owner', 'get', '/warehouses')).rows[0];
  await m.sequelize.transaction((t) => require('../src/services/stockService').addLot({ product_id: p.id, warehouse_id: wh.id, qty: 2, unit_cost_thb: 20000, source_type: 'adjust', type: 'adjust_in', ref: { type: 'test', id: 0, no: 'MED3' } }, t));
  const so = await ok('sales', 'post', '/sales-orders', { customer_id: S.retail.id, deliver_now: true, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: cashThb(50000) });
  const pay = so.payments[0];
  await fail('accountant', 'post', `/payments/${pay.id}/void`, {}, 400, 'REASON_REQUIRED');
  await fail('accountant', 'post', `/payments/${pay.id}/void`, { reason: '   ' }, 400, 'REASON_REQUIRED');
  assert.equal((await ok('owner', 'get', `/sales-orders/${so.id}`)).paid_thb, 50000, 'ไม่ถูกยกเลิก');
  await ok('accountant', 'post', `/payments/${pay.id}/void`, { reason: 'ກົດຮັບເງິນຜິດບິນ' });
  const after = await ok('owner', 'get', `/sales-orders/${so.id}`);
  assert.deepEqual([after.paid_thb, after.balance_thb], [0, 50000]);
  const v = await ok('owner', 'get', `/reports/voids?from=${today}&to=${today}`);
  const row = v.rows.find((r) => r.entity === 'payment' && r.entity_id === pay.id);
  assert.equal(row.reason, 'ກົດຮັບເງິນຜິດບິນ');
  // มัดจำของบิลที่ยังไม่ส่งของ: ไม่บังคับเหตุผล (กฎเดิม)
  const pre = await ok('sales', 'post', '/sales-orders', { customer_id: S.retail.id, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: cashThb(10000) });
  await ok('accountant', 'post', `/payments/${pre.payments[0].id}/void`, {});
  await ok('sales', 'post', `/sales-orders/${pre.id}/cancel`, {});
  // รับเงินใหม่ให้บิลที่ค้าง (เคลียร์ยอด)
  await ok('sales', 'post', `/sales-orders/${so.id}/pay`, { lines: cashThb(50000) });
});

test('MED-4 / C47: คืนของ supplier หลังจ่ายครบ → รับเงินคืนเข้าบัญชี ไม่เกินยอดจ่ายเกิน · ยกเลิกได้ · ชุดข้อมูลบัญชีติดลบ', async () => {
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const acc = await ok('owner', 'post', '/finance/accounts', { code: 'AUDMED4', name: 'Audit MED-4', type: 'bank', currency: 'THB', opening_balance: 1000 });
  const bal = async () => (await ok('accountant', 'get', '/finance/accounts')).rows.find((a) => a.id === acc.id).balance;
  const p = await ok('owner', 'post', '/products', { name: 'Audit MED-4', price_retail: 50000 });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 10, unit_price: 100 }] });
  await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 10 }] });
  // ยังไม่จ่ายเกิน → รับคืนไม่ได้
  await fail('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 1, account_id: acc.id }, 409, 'NO_REFUND_DUE');
  const paid = await ok('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 1000, method: 'transfer', account_id: acc.id });
  assert.equal(await bal(), '0.00');
  await ok('manager', 'post', `/purchase-orders/${po.id}/return`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  let cur = await ok('accountant', 'get', `/purchase-orders/${po.id}`);
  assert.deepEqual([cur.received_amount, cur.paid_amount], ['700.00', '1000.00'], 'จ่ายเกิน 300');
  assert.equal((await ok('accountant', 'get', '/finance/payables')).rows.find((r) => r.id === po.id).balance, '-300.00');

  await fail('sales', 'post', `/purchase-orders/${po.id}/refund`, { amount: 300, account_id: acc.id }, 403);
  const over = await fail('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 300.01, account_id: acc.id }, 409, 'OVER_REFUND');
  assert.equal(over.error.details.max, '300.00');
  cur = await ok('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 300, method: 'transfer', account_id: acc.id, note: 'คืนโช้ค 3 ตัว' });
  const rf = cur.payments.find((x) => x.type === 'refund');
  assert.ok(rf.number.startsWith('SF-'));
  assert.equal(cur.paid_amount, '700.00');
  assert.equal(await bal(), '300.00', 'เงินเข้าบัญชี');
  assert.ok(!(await ok('accountant', 'get', '/finance/payables')).rows.some((r) => r.id === po.id), 'เจ้าหนี้กลับเป็น 0');
  await fail('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 1, account_id: acc.id }, 409, 'NO_REFUND_DUE');
  const [ct] = await q(`SELECT direction, source, amount FROM cash_transactions WHERE ref_type = 'supplier_payment' AND ref_id = ${rf.id}`);
  assert.deepEqual([ct.direction, ct.source, ct.amount], ['in', 'supplier_refund', '300.00']);

  // ยกเลิกเงินจ่ายเดิมก่อนเงินรับคืน = ยอดจ่ายติดลบ → ไม่ได้
  await fail('accountant', 'post', `/supplier-payments/${paid.payments.find((x) => x.type === 'payment').id}/void`, {}, 409, 'VOID_REFUND_FIRST');
  // ยกเลิกเงินรับคืน → ยอดจ่ายกลับ 1,000 เงินออกจากบัญชี · รับคืนใหม่ได้
  await ok('accountant', 'post', `/supplier-payments/${rf.id}/void`, {});
  cur = await ok('accountant', 'get', `/purchase-orders/${po.id}`);
  assert.equal(cur.paid_amount, '1000.00');
  assert.equal(await bal(), '0.00');
  await ok('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 300, account_id: acc.id });

  // ชุดข้อมูลบัญชี: เงินรับคืนเป็นยอดติดลบ · เจ้าหนี้ตรงหน้าเจ้าหนี้
  const pack = await ok('accountant', 'get', `/reports/accountant-pack?from=${today}&to=${today}`);
  const rows = pack.purchases.supplier_payments.filter((x) => x.po_no === po.number);
  assert.deepEqual(rows.map((x) => [x.type, x.amount, x.amount_thb]), [['payment', '1000.00', 100000], ['refund', '-300.00', -30000]]);
  assert.ok(!pack.balances.payables.some((x) => x.id === po.id));
  assert.ok(pack.checks.filter((x) => x.key === 'payables_now').every((x) => x.ok));
});

test('C48: จ่าย supplier ได้ไม่เกินยอด PO − มูลค่าที่คืน · จ่ายล่วงหน้าก่อนรับของยังได้', async () => {
  const p = await ok('owner', 'post', '/products', { name: 'Audit C48', price_retail: 50000 });
  const mk = () => ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 10, unit_price: 100 }] });
  // คืนของก่อนจ่าย → จ่ายได้แค่ 700
  const po = await mk();
  await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 10 }] });
  await ok('manager', 'post', `/purchase-orders/${po.id}/return`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  const over = await fail('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 700.01 }, 409, 'OVER_PAYMENT');
  assert.equal(over.error.details.remaining, '700.00');
  await ok('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 400 });
  assert.equal((await fail('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 300.01 }, 409, 'OVER_PAYMENT')).error.details.remaining, '300.00');
  const done = await ok('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 300 });
  assert.deepEqual([done.received_amount, done.paid_amount], ['700.00', '700.00']);
  await fail('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 1 }, 409, 'NO_REFUND_DUE');
  // จ่ายล่วงหน้าก่อนรับของ (ยังไม่คืน) ได้เต็มยอด PO
  const pre = await mk();
  await ok('accountant', 'post', `/purchase-orders/${pre.id}/pay`, { amount: 1000 });
  await fail('accountant', 'post', `/purchase-orders/${pre.id}/pay`, { amount: 0.01 }, 409, 'OVER_PAYMENT');
});

test('D44: PO เว้นราคาได้ → รับของไม่ได้จนใส่ราคาครบ · ส่วนลดต้องมีราคา · ราคาซื้อล่าสุดไม่ใช้รายการที่ยังไม่มีราคา', async () => {
  const p1 = await ok('owner', 'post', '/products', { name: 'D44 Shock A', price_retail: 50000 });
  const p2 = await ok('owner', 'post', '/products', { name: 'D44 Shock B', price_retail: 50000 });
  // ส่วนลดในบรรทัดที่ยังไม่มีราคา = ผิด
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p1.id, qty: 2, discount_amount: 10 }] }, 400, 'INVALID_NUMBER');
  // บรรทัดหนึ่งยังไม่มีราคา อีกบรรทัดมีราคา
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p1.id, qty: 2 }, { product_id: p2.id, qty: 3, unit_price: 100 }] });
  const a = po.items.find((i) => i.product_id === p1.id);
  assert.equal(a.unit_price, null);
  assert.equal(a.line_total, '0.00');
  assert.equal(po.total_amount, '300.00');
  // รับของไม่ได้ (ทั้งบรรทัดที่มีราคาก็ไม่ได้) — กันต้นทุน 0 / เจ้าหนี้ 0
  const b = po.items.find((i) => i.product_id === p2.id);
  const err = await fail('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: b.id, qty: 3 }] }, 409, 'PO_UNPRICED');
  assert.deepEqual(err.error.details.po_item_ids, [a.id]);
  // ราคาซื้อล่าสุดของ p1 ยังว่าง (ไม่เอารายการไม่มีราคามาเป็นราคาล่าสุด)
  const sp = await ok('manager', 'get', `/suppliers/${S.supThb.id}/products`);
  const row = (sp.rows || sp).find((r) => (r.variant_id ?? r.product_id ?? r.id) === p1.id);
  if (row) assert.equal(row.last_purchase_price ?? null, null);
  // ใส่ราคาแล้วรับได้ ต้นทุนล็อตถูกต้อง
  await ok('manager', 'put', `/purchase-orders/${po.id}`, { items: [{ product_id: p1.id, qty: 2, unit_price: 250 }, { product_id: p2.id, qty: 3, unit_price: 100 }] });
  const po2 = await ok('manager', 'get', `/purchase-orders/${po.id}`);
  assert.equal(po2.total_amount, '800.00');
  const a2 = po2.items.find((i) => i.product_id === p1.id);
  await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: a2.id, qty: 2 }] });
  const lots = await m.sequelize.query('SELECT unit_cost_thb FROM stock_lots WHERE product_id = ?', { replacements: [p1.id], type: m.sequelize.QueryTypes.SELECT });
  assert.equal(Number(lots[0].unit_cost_thb), 250);
  // ราคา 0 ที่ตั้งใจ (ของแถม) ยังรับได้
  const free = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p2.id, qty: 1, unit_price: 0 }] });
  await ok('manager', 'post', `/purchase-orders/${free.id}/receive`, { items: [{ po_item_id: free.items[0].id, qty: 1 }] });
});

test('ใบขอราคาที่ส่งให้ผู้ขาย: API ให้ข้อมูลติดต่อผู้ขาย, MPN, supplier_refs, อีเมลร้าน · ไม่มีราคาขาย/ต้นทุน', async () => {
  await ok('owner', 'put', '/settings', { shop_email: 'shop@example.com' });
  const st = await ok('owner', 'get', '/settings');
  assert.equal(st.shop_email, 'shop@example.com');
  const sup = await ok('owner', 'post', '/suppliers', { name: 'Doc Supplier', currency: 'THB', contact_name: 'Khun A', email: 'a@example.com', phone: '+66 1', address: 'Bangkok' });
  const p = await ok('owner', 'post', '/products', { name: 'Doc Shock', price_retail: 90000, mpn: 'MG4-1' });
  const created = await ok('manager', 'post', '/rfqs', { supplier_ids: [sup.id], items: [{ product_id: p.id, qty: 3 }] });
  const rfq = await ok('manager', 'get', `/rfqs/${created.id}`);
  const s = rfq.suppliers[0].supplier;
  assert.deepEqual([s.contact_name, s.email, s.phone, s.address], ['Khun A', 'a@example.com', '+66 1', 'Bangkok']);
  assert.equal(rfq.items[0].product.mpn, 'MG4-1');
  assert.ok(rfq.items[0].supplier_refs && sup.id in rfq.items[0].supplier_refs);
  assert.equal(rfq.items[0].supplier_refs[sup.id].code, null); // ยังไม่มีรหัส supplier → เอกสารแสดง MPN แทน
  assert.ok(rfq.user && 'phone' in rfq.user);
  assert.equal(rfq.items[0].product.price_retail, undefined); // ราคาขายไม่ติดไปกับข้อมูลเอกสาร
});

test('P2 / D47: ใบขอราคา 2 supplier → ใบเสนอราคา → เทียบ (ไม่เลือกให้) → เลือกต่อรายการ → PO ละ supplier · หมดอายุ = เตือน · สิทธิ์', async () => {
  const pA = await ok('owner', 'post', '/products', { name: 'P2 Bumper', price_retail: 90000 });
  const pB = await ok('owner', 'post', '/products', { name: 'P2 Winch', price_retail: 90000 });
  // ต้องมี supplier อย่างน้อย 1 · คลังสร้างไม่ได้
  await fail('manager', 'post', '/rfqs', { supplier_ids: [], items: [{ product_id: pA.id, qty: 1 }] }, 400, 'NO_SUPPLIERS');
  await fail('warehouse', 'post', '/rfqs', { supplier_ids: [S.supThb.id], items: [{ product_id: pA.id, qty: 1 }] }, 403);
  const rfq = await ok('manager', 'post', '/rfqs', { supplier_ids: [S.supThb.id, S.supUsd.id], items: [{ product_id: pA.id, qty: 2 }, { product_id: pB.id, qty: 1 }], note: 'urgent' });
  assert.match(rfq.number, /^RFQ-\d{4}-\d{5}$/);
  assert.equal(rfq.items.length, 2);
  assert.equal(rfq.suppliers.length, 2);
  const iA = rfq.items.find((i) => i.product_id === pA.id);
  const iB = rfq.items.find((i) => i.product_id === pB.id);
  // ใบเสนอ THB: A 1,000 × 2 ส่วนลด 100 VAT 7% · B ไม่เสนอ · ขนส่ง 50
  await fail('manager', 'post', `/rfqs/${rfq.id}/quotes`, { supplier_id: S.supThb.id, items: [{ rfq_item_id: iA.id }] }, 400, 'NO_PRICES');
  await fail('manager', 'post', `/rfqs/${rfq.id}/quotes`, { supplier_id: S.supThb.id, items: [{ rfq_item_id: iA.id, discount_amount: 5 }] }, 400, 'INVALID_NUMBER');
  let r = await ok('manager', 'post', `/rfqs/${rfq.id}/quotes`, {
    supplier_id: S.supThb.id, quote_ref: 'Q-THB-1', valid_until: today, shipping_amount: 50, lead_days: 3,
    items: [{ rfq_item_id: iA.id, unit_price: 1000, discount_amount: 100, tax_rate: 7 }, { rfq_item_id: iB.id }],
  });
  const qThb = r.quotes.find((q) => q.supplier_id === S.supThb.id);
  assert.equal(qThb.items_total, '2033.00'); // (2000 − 100) × 1.07
  assert.equal(qThb.quote_total, '2083.00');
  // ใบเสนอ USD: A 20 USD/ชิ้น · B 300 USD
  r = await ok('manager', 'post', `/rfqs/${rfq.id}/quotes`, {
    supplier_id: S.supUsd.id, currency: 'USD', items: [{ rfq_item_id: iA.id, unit_price: 20 }, { rfq_item_id: iB.id, unit_price: 300 }],
  });
  const usdRate = r.compare_rates.USD;
  const offA = r.items.find((i) => i.id === iA.id).offers;
  const thbOffer = offA.find((o) => o.supplier_id === S.supThb.id);
  const usdOffer = offA.find((o) => o.supplier_id === S.supUsd.id);
  assert.equal(thbOffer.unit_net, '1016.50');
  assert.equal(thbOffer.unit_net_thb, 101650);
  assert.equal(usdOffer.unit_net_thb, Math.round(20 * Number(usdRate) * 100));
  assert.equal([thbOffer, usdOffer].filter((o) => o.lowest).length, 1); // ป้ายถูกสุด 1 ราย
  assert.equal(r.items.every((i) => i.selected_quote_item_id === null), true); // ไม่เลือกให้อัตโนมัติ
  // คลังเห็น RFQ แต่ไม่เห็นราคา
  const wh = await ok('warehouse', 'get', `/rfqs/${rfq.id}`);
  assert.equal(wh.quotes[0].items[0].unit_price, undefined);
  assert.equal(wh.items[0].offers[0].unit_net_thb, undefined);
  // เลือกรายการที่ supplier ไม่ได้เสนอราคาไม่ได้
  const thbB = r.items.find((i) => i.id === iB.id).offers.find((o) => o.supplier_id === S.supThb.id);
  await fail('manager', 'put', `/rfqs/${rfq.id}/selection`, { items: [{ rfq_item_id: iB.id, quote_item_id: thbB.quote_item_id }] }, 400, 'QUOTE_UNPRICED');
  await fail('manager', 'post', `/rfqs/${rfq.id}/create-po`, {}, 400, 'NOTHING_SELECTED');
  const usdB = r.items.find((i) => i.id === iB.id).offers.find((o) => o.supplier_id === S.supUsd.id);
  await ok('manager', 'put', `/rfqs/${rfq.id}/selection`, { items: [{ rfq_item_id: iA.id, quote_item_id: thbOffer.quote_item_id }, { rfq_item_id: iB.id, quote_item_id: usdB.quote_item_id }] });
  // สร้าง PO: 2 ใบ ราคาตามใบเสนอ
  const out = await ok('manager', 'post', `/rfqs/${rfq.id}/create-po`, {});
  assert.equal(out.purchase_order_ids.length, 2);
  assert.equal(out.rfq.status, 'closed');
  const pos = await Promise.all(out.purchase_order_ids.map((id) => ok('manager', 'get', `/purchase-orders/${id}`)));
  const poThb = pos.find((p) => p.supplier_id === S.supThb.id);
  const poUsd = pos.find((p) => p.supplier_id === S.supUsd.id);
  assert.equal(poThb.total_amount, '2083.00');
  assert.equal(poThb.shipping_amount, '50.00');
  assert.equal(poThb.rfq_id, rfq.id);
  assert.equal(poThb.items[0].quote_item_id, thbOffer.quote_item_id);
  assert.equal(poUsd.currency, 'USD');
  assert.equal(poUsd.total_amount, '300.00');
  // RFQ ปิดแล้ว บันทึกใบเสนอไม่ได้
  await fail('manager', 'post', `/rfqs/${rfq.id}/quotes`, { supplier_id: S.supThb.id, items: [{ rfq_item_id: iA.id, unit_price: 1 }] }, 409, 'RFQ_LOCKED');

  // ใบเสนอหมดอายุ: เตือน (409) แล้วยืนยันได้ · ยกเลิกใบเสนอที่สั่งแล้วไม่ได้
  const rfq2 = await ok('manager', 'post', '/rfqs', { supplier_ids: [S.supThb.id], items: [{ product_id: pA.id, qty: 1 }, { product_id: pB.id, qty: 1 }] });
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const r2 = await ok('manager', 'post', `/rfqs/${rfq2.id}/quotes`, {
    supplier_id: S.supThb.id, quote_date: yesterday, valid_until: yesterday, shipping_amount: 40,
    items: rfq2.items.map((i) => ({ rfq_item_id: i.id, unit_price: 500 })),
  });
  assert.equal(r2.quotes[0].expired, true);
  const o1 = r2.items[0].offers[0];
  const o2 = r2.items[1].offers[0];
  await ok('manager', 'put', `/rfqs/${rfq2.id}/selection`, { items: [{ rfq_item_id: r2.items[0].id, quote_item_id: o1.quote_item_id }] });
  const exp = await fail('manager', 'post', `/rfqs/${rfq2.id}/create-po`, {}, 409, 'QUOTE_EXPIRED');
  assert.equal(exp.error.details.quotes.length, 1);
  const first = await ok('manager', 'post', `/rfqs/${rfq2.id}/create-po`, { confirm_expired: true });
  assert.equal(first.rfq.status, 'open'); // ยังเหลืออีกรายการ
  const po1 = await ok('manager', 'get', `/purchase-orders/${first.purchase_order_ids[0]}`);
  assert.equal(po1.shipping_amount, '40.00');
  await fail('manager', 'post', `/rfqs/${rfq2.id}/quotes/${r2.quotes[0].id}/void`, {}, 409, 'QUOTE_ORDERED');
  // รอบที่ 2 จากใบเสนอเดิม: ไม่คิดค่าขนส่งซ้ำ
  await ok('manager', 'put', `/rfqs/${rfq2.id}/selection`, { items: [{ rfq_item_id: r2.items[1].id, quote_item_id: o2.quote_item_id }] });
  const second = await ok('manager', 'post', `/rfqs/${rfq2.id}/create-po`, { confirm_expired: true });
  const po2 = await ok('manager', 'get', `/purchase-orders/${second.purchase_order_ids[0]}`);
  assert.equal(po2.shipping_amount, '0.00');
  assert.equal(second.rfq.status, 'closed');

  // แก้ RFQ: ลบ supplier ที่มีใบเสนอไม่ได้ · ราคาเสนอเดิมคงอยู่ · ยกเลิก RFQ
  const rfq3 = await ok('manager', 'post', '/rfqs', { supplier_ids: [S.supThb.id, S.supUsd.id], items: [{ product_id: pA.id, qty: 1 }] });
  await ok('manager', 'post', `/rfqs/${rfq3.id}/quotes`, { supplier_id: S.supThb.id, items: [{ rfq_item_id: rfq3.items[0].id, unit_price: 10 }] });
  await fail('manager', 'put', `/rfqs/${rfq3.id}`, { supplier_ids: [S.supUsd.id], items: [{ product_id: pA.id, qty: 1 }] }, 409, 'SUPPLIER_HAS_QUOTE');
  const upd = await ok('manager', 'put', `/rfqs/${rfq3.id}`, { supplier_ids: [S.supThb.id], items: [{ product_id: pA.id, qty: 4 }, { product_id: pB.id, qty: 1 }] });
  assert.equal(upd.items.length, 2);
  assert.equal(upd.quotes[0].items.length, 1);
  const c = await ok('manager', 'post', `/rfqs/${rfq3.id}/cancel`, {});
  assert.equal(c.status, 'cancelled');
  const list = await ok('accountant', 'get', '/rfqs');
  const row = list.rows.find((x) => x.id === rfq.id);
  assert.equal(Number(row.ordered_count), 2);
});

test('P3: แนะนำสั่งซื้อ (คงเหลือ + กำลังมา − สั่งจอง เทียบจุดแจ้งเตือน/เป้า) · ผูก PO กับบิลสั่งจอง ไม่เกินค้างส่ง · PO ยกเลิก = ลิงก์ไม่นับ', async () => {
  const pX = await ok('owner', 'post', '/products', { name: 'P3 Filter', price_retail: 10000, min_stock: 3, target_stock: 10 });
  const pY = await ok('owner', 'post', '/products', { name: 'P3 Lightbar', price_retail: 90000 });
  await fail('owner', 'put', `/products/${pX.id}`, { target_stock: -1 }, 400, 'INVALID_NUMBER');
  // ลูกค้าสั่งจอง Lightbar 2 (ยังไม่ส่ง)
  const order = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: pY.id, qty: 2 }] });
  const oi = order.items.find((i) => i.product_id === pY.id);

  let s = await ok('manager', 'get', '/purchase-suggestions?q=P3');
  let rx = s.rows.find((r) => r.product_id === pX.id);
  let ry = s.rows.find((r) => r.product_id === pY.id);
  assert.deepEqual([rx.on_hand, rx.incoming, rx.target, rx.suggested, rx.reason], [0, 0, 10, 10, 'out']);
  assert.deepEqual([ry.preorder_qty, ry.projected, ry.suggested, ry.reason], [2, -2, 2, 'customer']);
  assert.deepEqual(ry.preorders.map((p) => [p.number, p.outstanding, p.linked]), [[order.number, 2, 0]]);
  // คลังดูได้ แต่ไม่เห็นราคาซื้อล่าสุด
  const wh = await ok('warehouse', 'get', '/purchase-suggestions?q=P3');
  assert.ok(wh.rows.length >= 2 && wh.rows.every((r) => !('last_price' in r)));
  await fail('sales', 'get', '/purchase-suggestions', undefined, 403);

  // ร่าง PO จากหน้าแนะนำ
  const d = await ok('manager', 'get', `/purchase-orders/draft?supplier_id=${S.supThb.id}&product_ids=${pX.id},${pY.id}`);
  assert.deepEqual(d.items.map((i) => i.product_id).sort(), [pX.id, pY.id].sort());

  // PO: Filter 4 · Lightbar 2 ผูกบิล · ผูกสินค้าผิด/เกิน = ไม่ได้
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: pX.id, qty: 1, unit_price: 10, links: [{ order_item_id: oi.id, qty: 1 }] }] }, 400, 'INVALID_LINK');
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: pY.id, qty: 5, unit_price: 10, links: [{ order_item_id: oi.id, qty: 3 }] }] }, 409, 'LINK_OVER');
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: pY.id, qty: 1, unit_price: 10, links: [{ order_item_id: oi.id, qty: 2 }] }] }, 409, 'LINK_OVER_LINE');
  const po = await ok('manager', 'post', '/purchase-orders', {
    supplier_id: S.supThb.id, items: [{ product_id: pX.id, qty: 4, unit_price: 10 }, { product_id: pY.id, qty: 2, unit_price: 100, links: [{ order_item_id: oi.id, qty: 2 }] }],
  });
  const full = await ok('manager', 'get', `/purchase-orders/${po.id}`);
  const ly = full.items.find((i) => i.product_id === pY.id).links;
  assert.deepEqual(ly.map((l) => [l.qty, l.order_item.order.number, l.order_item.order.customer.name]), [[2, order.number, S.cust.name]]);
  // ผูกครบแล้ว ใบที่ 2 ผูกเพิ่มไม่ได้ (กันสั่งซ้ำ)
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: pY.id, qty: 1, unit_price: 10, links: [{ order_item_id: oi.id, qty: 1 }] }] }, 409, 'LINK_OVER');
  const ord = await ok('sales', 'get', `/sales-orders/${order.id}`);
  assert.deepEqual(ord.po_links.map((l) => [l.order_item_id, l.qty, l.number]), [[oi.id, 2, po.number]]);

  // กำลังมา 4 → Filter คาดว่าจะเหลือ 4 > 3 ไม่ต้องสั่ง · Lightbar มา 2 = พอบิลลูกค้า
  s = await ok('manager', 'get', '/purchase-suggestions?q=P3');
  assert.equal(s.rows.find((r) => r.product_id === pX.id), undefined);
  assert.equal(s.rows.find((r) => r.product_id === pY.id), undefined);
  s = await ok('manager', 'get', '/purchase-suggestions?q=P3&all=1');
  rx = s.rows.find((r) => r.product_id === pX.id);
  assert.deepEqual([rx.incoming, rx.projected, rx.suggested], [4, 4, 0]);

  // ยกเลิก PO → กำลังมา/ลิงก์ไม่นับ กลับมาแนะนำ
  await ok('manager', 'post', `/purchase-orders/${po.id}/cancel`, {});
  s = await ok('manager', 'get', '/purchase-suggestions?q=P3');
  ry = s.rows.find((r) => r.product_id === pY.id);
  assert.deepEqual([ry.incoming, ry.suggested, ry.preorders[0].linked], [0, 2, 0]);
  assert.equal((await ok('sales', 'get', `/sales-orders/${order.id}`)).po_links.length, 0);
});


test('P4 / D46: รับของ ดี 6 เสีย 2 ปฏิเสธ 1 → สต็อกเข้า 6 เจ้าหนี้ 600 ยังค้าง 4 · ปิดส่วนที่ค้าง → จ่ายได้เท่าที่รับ · ไฟล์แนบใบรับ', async () => {
  const pZ = await ok('owner', 'post', '/products', { name: 'P4 Shock', price_retail: 90000 });
  const acc = await ok('owner', 'post', '/finance/accounts', { code: 'P4ACC', name: 'P4 account', type: 'bank', currency: 'THB', opening_balance: 5000 });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: pZ.id, qty: 10, unit_price: 100 }] });
  const item = po.items[0].id;
  const before = await qtyOf(pZ.id);
  // ของเสีย/ปฏิเสธ ต้องบอกเหตุผล · รวมเกินค้างรับไม่ได้
  await fail('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item, qty: 6, damaged_qty: 2 }] }, 400, 'ISSUE_NOTE_REQUIRED');
  await fail('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item, qty: 9, damaged_qty: 2, issue_note: 'x' }] }, 409, 'OVER_RECEIPT');
  let r = await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item, qty: 6, damaged_qty: 2, rejected_qty: 1, issue_note: 'ກ່ອງແຕກ 2, ຜິດລຸ້ນ 1' }] });
  assert.equal(await qtyOf(pZ.id), before + 6);
  assert.equal(r.status, 'partial');
  assert.equal(r.items[0].received_qty, 6);
  const gr = r.receipts[0];
  assert.deepEqual(gr.issues.map((x) => [x.damaged_qty, x.rejected_qty, x.note]), [[2, 1, 'ກ່ອງແຕກ 2, ຜິດລຸ້ນ 1']]);
  const pm = await ok('manager', 'get', `/purchase-orders/${po.id}`);
  assert.equal(pm.received_amount, '600.00'); // ของเสีย/ปฏิเสธไม่เป็นเจ้าหนี้
  // บันทึกของเสียอย่างเดียว (ไม่มีของดี) ได้ · สต็อกไม่เปลี่ยน · ค่าใช้จ่ายนำเข้าต้องมีของที่รับ
  await fail('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item, qty: 0, damaged_qty: 1, issue_note: 'ແຕກ' }], landed_costs: [{ type: 'freight', amount: 10 }] }, 400, 'NO_GOODS_FOR_COST');
  r = await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item, qty: 0, damaged_qty: 1, issue_note: 'ແຕກອີກ 1' }] });
  assert.equal(r.status, 'partial');
  assert.equal(r.receipts.length, 2);
  assert.equal(await qtyOf(pZ.id), before + 6);
  // แนะนำสั่งซื้อ: ยังรอ 4
  let s = await ok('manager', 'get', '/purchase-suggestions?q=P4%20Shock&all=1');
  assert.equal(s.rows.find((x) => x.product_id === pZ.id).incoming, 4);
  // จ่ายล่วงหน้าเกินที่รับได้ (ยังไม่ปิด) → 700
  await ok('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 700, method: 'transfer', account_id: acc.id });

  // ไฟล์แนบใบรับ: PDF ได้ · ไฟล์อื่นไม่ได้
  const up = (role, buf, name, type) => request(app).post(`/api/goods-receipts/${gr.id}/attachment`).set('Authorization', `Bearer ${tokens[role]}`).attach('file', buf, { filename: name, contentType: type });
  let res = await up('warehouse', Buffer.from('%PDF-1.4\n%test\n'), 'ໃບສົ່ງຂອງ.pdf', 'application/pdf');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const att = res.body.receipts.find((x) => x.id === gr.id);
  assert.match(att.attachment_url, /^\/uploads\//);
  assert.equal(att.attachment_name, 'ໃບສົ່ງຂອງ.pdf');
  res = await up('warehouse', Buffer.from('MZ fake exe'), 'x.pdf', 'application/pdf');
  assert.equal(res.status, 400);
  res = await up('sales', Buffer.from('%PDF-1.4\n'), 'x.pdf', 'application/pdf');
  assert.equal(res.status, 403);

  // ปิดส่วนที่ค้าง: ต้องมีเหตุผล · คลังทำไม่ได้ · PO ยังไม่รับเลย = ให้ยกเลิกแทน
  await fail('manager', 'post', `/purchase-orders/${po.id}/close-remaining`, { note: '' }, 400, 'REASON_REQUIRED');
  await fail('warehouse', 'post', `/purchase-orders/${po.id}/close-remaining`, { note: 'supplier out of stock' }, 403);
  const po2 = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: pZ.id, qty: 1, unit_price: 100 }] });
  await fail('manager', 'post', `/purchase-orders/${po2.id}/close-remaining`, { note: 'no longer needed' }, 409, 'NOTHING_RECEIVED');
  await ok('manager', 'post', `/purchase-orders/${po2.id}/cancel`, {});
  r = await ok('manager', 'post', `/purchase-orders/${po.id}/close-remaining`, { note: 'supplier out of stock' });
  assert.equal(r.status, 'received');
  assert.equal(r.items[0].closed_qty, 4);
  assert.equal(r.close_note, 'supplier out of stock');
  assert.ok(r.closed_at);
  await fail('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item, qty: 1 }] }, 409, 'PO_CLOSED');
  s = await ok('manager', 'get', '/purchase-suggestions?q=P4%20Shock&all=1');
  assert.equal(s.rows.find((x) => x.product_id === pZ.id).incoming, 0);
  // จ่ายได้เท่าที่รับจริง 600 → จ่ายเกิน 100 → จ่ายเพิ่มไม่ได้ · รับเงินคืนได้ 100
  await fail('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 1, method: 'transfer', account_id: acc.id }, 409, 'OVER_PAYMENT');
  await fail('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 101, method: 'transfer', account_id: acc.id }, 409, 'OVER_REFUND');
  await ok('accountant', 'post', `/purchase-orders/${po.id}/refund`, { amount: 100, method: 'transfer', account_id: acc.id });
  const fin = await ok('manager', 'get', `/purchase-orders/${po.id}`);
  assert.deepEqual([fin.received_amount, fin.paid_amount], ['600.00', '600.00']);
});

test('P5: Dashboard + รายงานจัดซื้อ — ค้างรับ, ใบรับ, เจ้าหนี้, จ่าย supplier, เทียบราคา 2 supplier · สิทธิ์และการซ่อนเงิน', async () => {
  const pA = await ok('owner', 'post', '/products', { name: 'P5 Filter', price_retail: 50000 });
  const sB = await ok('owner', 'post', '/suppliers', { name: 'P5 Second Co', currency: 'THB' });
  const acc = await ok('owner', 'post', '/finance/accounts', { code: 'P5ACC', name: 'P5 account', type: 'bank', currency: 'THB', opening_balance: 5000 });
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const poA = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supThb.id, expected_date: '2026-01-02', items: [{ product_id: pA.id, qty: 10, unit_price: 100 }] });
  const poB = await ok('manager', 'post', '/purchase-orders', { supplier_id: sB.id, items: [{ product_id: pA.id, qty: 4, unit_price: 80 }] });
  await ok('warehouse', 'post', `/purchase-orders/${poA.id}/receive`, { items: [{ po_item_id: poA.items[0].id, qty: 4, damaged_qty: 1, issue_note: 'cracked' }] });
  await ok('warehouse', 'post', `/purchase-orders/${poB.id}/receive`, { items: [{ po_item_id: poB.items[0].id, qty: 4 }] });
  await ok('accountant', 'post', `/purchase-orders/${poB.id}/pay`, { amount: 100, method: 'transfer', account_id: acc.id });

  // ค้างรับ: PO A ค้าง 6 (ของเสียยังค้าง) มูลค่า 600 เลยกำหนด · คลังไม่เห็นเงิน
  const out = await ok('manager', 'get', '/reports/po-outstanding?q=P5%20Filter');
  assert.deepEqual(out.rows.map((r) => [r.po_no, r.left_qty, r.left_amount, r.left_thb, r.overdue]), [[poA.number, 6, '600.00', 60000, true]]);
  const outW = await ok('warehouse', 'get', '/reports/po-outstanding?q=P5%20Filter');
  assert.equal(outW.rows[0].left_qty, 6);
  assert.equal(outW.rows[0].left_amount, undefined);
  assert.equal(outW.total.left_thb, undefined);
  await fail('sales', 'get', '/reports/po-outstanding', null, 403);

  // ใบรับ: 2 ใบ ของเสีย 1 · มูลค่า 400 + 320
  const gr = await ok('manager', 'get', `/reports/goods-receipts?from=${today}&to=${today}`);
  const mine = gr.rows.filter((r) => [poA.number, poB.number].includes(r.po_no));
  assert.deepEqual(mine.map((r) => [r.qty, r.damaged, r.goods_thb]).sort((a, b) => a[2] - b[2]), [[4, 0, 32000], [4, 1, 40000]]);
  assert.ok(gr.issues.some((x) => x.note === 'cracked' && x.damaged_qty === 1));
  assert.equal((await ok('warehouse', 'get', `/reports/goods-receipts?from=${today}&to=${today}`)).rows[0].goods_thb, undefined);

  // เจ้าหนี้: A ค้างจ่าย 400, B ค้างจ่าย 220 · คลังเข้าไม่ได้
  const pay = await ok('accountant', 'get', '/reports/payables');
  const byPo = Object.fromEntries(pay.pos.map((p) => [p.po_no, [p.balance, p.kind]]));
  assert.deepEqual(byPo[poA.number], ['400.00', 'payable']);
  assert.deepEqual(byPo[poB.number], ['220.00', 'payable']);
  assert.equal(pay.rows.find((r) => r.supplier_id === sB.id).payable_thb, 22000);
  await fail('warehouse', 'get', '/reports/payables', null, 403);

  // จ่าย supplier: มีรายการ 100 ของ B
  const sp = await ok('accountant', 'get', `/reports/supplier-payments?from=${today}&to=${today}`);
  assert.ok(sp.rows.some((r) => r.po_no === poB.number && r.amount === '100.00' && r.amount_thb === 10000));

  // เทียบราคา: P5 Filter จาก 2 ราย · B (80) ถูกสุด · A แพงกว่า 25%
  const cmp = await ok('manager', 'get', '/reports/supplier-compare?q=P5%20Filter');
  const pr = cmp.products.find((p) => p.product_id === pA.id);
  assert.deepEqual(pr.suppliers.map((s) => [s.supplier_id, s.last_cost, s.lowest, s.diff_bp]), [[sB.id, 8000, true, 0], [S.supThb.id, 10000, false, 2500]]);
  await fail('warehouse', 'get', '/reports/supplier-compare', null, 403);

  // Dashboard: คลังเห็นจำนวน ไม่เห็นเงิน · ผู้จัดการเห็นเงิน
  const dw = await ok('warehouse', 'get', '/purchase-dashboard');
  assert.equal(dw.money, undefined);
  assert.ok(dw.open.overdue >= 1);
  assert.ok(dw.overdue.some((o) => o.po_no === poA.number && o.left_qty === 6));
  const dm = await ok('manager', 'get', '/purchase-dashboard');
  assert.ok(dm.money.payable_thb >= 62000);
  assert.equal(dm.money.trend.length, 6);
  await fail('sales', 'get', '/purchase-dashboard', null, 403);
  await fail('manager', 'get', '/reports/goods-receipts?from=2026-12-01&to=2026-01-01', null, 400);
});

test('P5: รายงานจัดซื้อกับ PO ดอลลาร์/กีบ — ≈ บาทคิดด้วยเรตของเอกสาร (USD ×, LAK ÷)', async () => {
  const p = await ok('owner', 'post', '/products', { name: 'P5 FX Lamp', price_retail: 50000 });
  const sU = await ok('owner', 'post', '/suppliers', { name: 'P5 USD Co', currency: 'USD' });
  const sL = await ok('owner', 'post', '/suppliers', { name: 'P5 LAK Co', currency: 'LAK' });
  // USD: 10 × 2.00 เรต 35 บาท/ดอลลาร์ · รับ 4 ที่เรต 35 → ค่าของ 280 บาท
  const poU = await ok('manager', 'post', '/purchase-orders', { supplier_id: sU.id, currency: 'USD', exchange_rate: 35, items: [{ product_id: p.id, qty: 10, unit_price: 2 }] });
  await ok('manager', 'post', `/purchase-orders/${poU.id}/receive`, { exchange_rate: 35, items: [{ po_item_id: poU.items[0].id, qty: 4 }] });
  // LAK: 5 × 60,000 กีบ เรต 600 กีบ/บาท · รับ 2 → 120,000 กีบ = 200 บาท
  const poL = await ok('manager', 'post', '/purchase-orders', { supplier_id: sL.id, currency: 'LAK', exchange_rate: 600, items: [{ product_id: p.id, qty: 5, unit_price: 60000 }] });
  await ok('manager', 'post', `/purchase-orders/${poL.id}/receive`, { exchange_rate: 600, items: [{ po_item_id: poL.items[0].id, qty: 2 }] });

  // ค้างรับ: USD 6 × 2 = 12.00 USD ≈ 420 บาท · LAK 3 × 60,000 = 180,000 กีบ ≈ 300 บาท
  const out = await ok('manager', 'get', '/reports/po-outstanding?q=P5%20FX');
  const o = Object.fromEntries(out.rows.map((r) => [r.currency, [r.left_qty, r.left_amount, r.left_thb]]));
  assert.deepEqual(o.USD, [6, '12.00', 42000]);
  assert.deepEqual(o.LAK, [3, '180000.00', 30000]);
  assert.equal(out.total.left_thb, 72000);

  // ใบรับ: ค่าของเป็นบาทตามเรตใบรับ
  const gr = await ok('manager', 'get', '/reports/goods-receipts');
  const g = Object.fromEntries(gr.rows.filter((r) => [poU.number, poL.number].includes(r.po_no)).map((r) => [r.currency, r.goods_thb]));
  assert.deepEqual(g, { USD: 28000, LAK: 20000 });

  // หนี้ผู้ขาย: ยอดสกุลเดิม + ≈ บาท แยกต่อสกุล
  const pay = await ok('accountant', 'get', '/reports/payables');
  const rU = pay.rows.find((r) => r.supplier_id === sU.id);
  const rL = pay.rows.find((r) => r.supplier_id === sL.id);
  assert.deepEqual([rU.currency, rU.payable, rU.payable_thb], ['USD', '8.00', 28000]);
  assert.deepEqual([rL.currency, rL.payable, rL.payable_thb], ['LAK', '120000.00', 20000]);

  // เทียบราคา: ต้นทุน/หน่วยเป็นบาท USD 70 < LAK 100 → USD ถูกสุด แพงกว่า 42.86%
  const cmp = await ok('manager', 'get', '/reports/supplier-compare?q=P5%20FX');
  const pr = cmp.products.find((x) => x.product_id === p.id);
  assert.deepEqual(pr.suppliers.map((s) => [s.supplier_id, s.last_cost, s.lowest, s.diff_bp]), [[sU.id, 7000, true, 0], [sL.id, 10000, false, 4286]]);
});

test('C57: PO จากใบขอราคาผูกบิลสั่งจองให้เอง (เก่าสุดก่อน ไม่เกินที่สั่ง) · เทียบราคาผู้ขายรวมใบเสนอที่ยังไม่ซื้อ (ไม่ใช้ตัดสินถูกสุด)', async () => {
  const pZ = await ok('owner', 'post', '/products', { name: 'C57 Snorkel', price_retail: 90000 });
  const supB = await ok('owner', 'post', '/suppliers', { name: 'C57 Quote Co', currency: 'THB' });
  const o1 = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: pZ.id, qty: 2 }] });
  const o2 = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: pZ.id, qty: 3 }] });
  // RFQ 4 ชิ้น → ใบเสนอ A 100 → เลือก → PO
  const rfq = await ok('manager', 'post', '/rfqs', { supplier_ids: [S.supThb.id], items: [{ product_id: pZ.id, qty: 4 }] });
  let r = await ok('manager', 'post', `/rfqs/${rfq.id}/quotes`, { supplier_id: S.supThb.id, items: [{ rfq_item_id: rfq.items[0].id, unit_price: 100 }] });
  const offer = r.items[0].offers[0];
  await ok('manager', 'put', `/rfqs/${rfq.id}/selection`, { items: [{ rfq_item_id: rfq.items[0].id, quote_item_id: offer.quote_item_id }] });
  const out = await ok('manager', 'post', `/rfqs/${rfq.id}/create-po`, {});
  const po = await ok('manager', 'get', `/purchase-orders/${out.purchase_order_ids[0]}`);
  // บิลเก่าก่อน: o1 ได้ 2 (ครบ), o2 ได้ 2 (จาก 3) — รวม = จำนวนที่สั่ง 4
  assert.deepEqual(po.items[0].links.map((k) => [k.order_item_id, k.qty]), [[o1.items[0].id, 2], [o2.items[0].id, 2]]);
  const s = await ok('manager', 'get', '/purchase-suggestions?q=C57&all=1');
  assert.deepEqual(s.rows.find((x) => x.product_id === pZ.id).preorders.map((p) => [p.number, p.outstanding, p.linked]), [[o1.number, 2, 2], [o2.number, 3, 2]]);

  // รับของ 100/ชิ้น → ใบขอราคาใหม่ ผู้ขาย B เสนอ 90 + VAT 10% ยังไม่ซื้อ
  await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 4 }] });
  const rfq2 = await ok('manager', 'post', '/rfqs', { supplier_ids: [supB.id], items: [{ product_id: pZ.id, qty: 10 }] });
  await ok('manager', 'post', `/rfqs/${rfq2.id}/quotes`, { supplier_id: supB.id, items: [{ rfq_item_id: rfq2.items[0].id, unit_price: 90, tax_rate: 10 }] });
  const cmp = await ok('manager', 'get', '/reports/supplier-compare?q=C57');
  const p = cmp.products.find((x) => x.product_id === pZ.id);
  assert.ok(p, 'ซื้อจริง 1 ราย + ใบเสนอ 1 ราย = 2 ผู้ขาย ผ่านตัวกรอง ≥ 2');
  assert.deepEqual(p.suppliers.map((x) => [x.supplier_id, x.last_cost, x.lowest]), [[S.supThb.id, 10000, true]]); // ป้ายถูกสุดจากที่ซื้อจริงเท่านั้น
  // ใบเสนอ A ที่ซื้อแล้วไม่ขึ้น · B 90 × 1.10 = 99.00 ≈ ฿99 ถูกกว่าที่เคยซื้อ 1%
  assert.deepEqual(p.quotes.map((q) => [q.supplier_id, q.rfq_id, q.unit_net, q.unit_cost, q.diff_bp, q.expired]), [[supB.id, rfq2.id, '99.00', 9900, -100, false]]);
  assert.ok(cmp.total.quotes >= 1);
  const noQ = await ok('manager', 'get', '/reports/supplier-compare?q=C57&quotes=0');
  assert.equal(noQ.products.find((x) => x.product_id === pZ.id), undefined); // ไม่รวมใบเสนอ → เหลือ 1 ผู้ขาย ไม่ผ่านตัวกรอง
  await fail('warehouse', 'get', '/reports/supplier-compare', undefined, 403);
  // ยกเลิกใบขอราคา → ใบเสนอไม่ขึ้นแล้ว
  await ok('manager', 'post', `/rfqs/${rfq2.id}/cancel`, {});
  const after = await ok('manager', 'get', '/reports/supplier-compare?q=C57&multi=0');
  assert.deepEqual(after.products.find((x) => x.product_id === pZ.id).quotes, []);
});

test('จอลูกค้า: รูป QR คงที่ของบัญชีธนาคาร (settings account_qr_<id>) — ธนาคารเท่านั้น, finance.manage, ตรวจเนื้อไฟล์, รายชื่อบัญชีส่ง qr_image', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d3a0b70000000049454e44ae426082', 'hex');
  const accs = (await ok('owner', 'get', '/finance/accounts')).rows;
  const bank = accs.find((a) => a.type === 'bank' && a.is_active);
  const cashAcc = accs.find((a) => a.type === 'cash');
  const up = (role, accId, buf, name, type) => request(app).post(`/api/finance/accounts/${accId}/qr`).set('Authorization', `Bearer ${tokens[role]}`).attach('file', buf, { filename: name, contentType: type });
  let r = await up('owner', bank.id, png, 'qr.png', 'image/png');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const url = r.body.data?.qr_image ?? r.body.qr_image;
  assert.match(url, /^\/uploads\/.+\.png$/);
  const opts = await ok('sales', 'get', '/finance/accounts/options');
  assert.equal(opts.find((a) => a.id === bank.id).qr_image, url);
  assert.equal(opts.find((a) => a.id === cashAcc.id).qr_image, null);
  // บัญชีเงินสดตั้ง QR ไม่ได้ · พนักงานขายตั้งไม่ได้ · ไฟล์ที่ไม่ใช่รูปจริงถูกปฏิเสธ
  assert.equal((await up('owner', cashAcc.id, png, 'qr.png', 'image/png')).status, 400);
  assert.equal((await up('sales', bank.id, png, 'qr.png', 'image/png')).status, 403);
  assert.equal((await up('owner', bank.id, Buffer.from('not an image at all'), 'qr.png', 'image/png')).status, 400);
  assert.equal((await ok('owner', 'get', '/finance/accounts')).rows.find((a) => a.id === bank.id).qr_image, url); // ไฟล์เสียไม่ทับรูปเดิม
  await ok('owner', 'delete', `/finance/accounts/${bank.id}/qr`);
  assert.equal((await ok('sales', 'get', '/finance/accounts/options')).find((a) => a.id === bank.id).qr_image, null);
});

test('ประเภทบิลในรายการบิล (C58): ขาย / สั่งจอง / งานซ่อม / งานติดตั้ง — คิดจากข้อมูลเดิม อ่านอย่างเดียว, กรองด้วย kind', async () => {
  const cust = await ok('sales', 'post', '/customers', { name: 'C58 kind', phone: '020 5858 5858', type: 'general', price_level: 'retail' });
  const p = await ok('owner', 'post', '/products', { name: 'C58 lamp', price_retail: 100000 });
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 3, unit_price: '100' }] });
  await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  const items = [{ item_type: 'product', product_id: p.id, qty: 1 }];
  const sale = await ok('sales', 'post', '/sales-orders', { customer_id: cust.id, items, payments: cashThb(100000), deliver_now: true });
  const pre = await ok('sales', 'post', '/sales-orders', { customer_id: cust.id, items, deliver_now: false, payments: cashThb(50000) });
  // สั่งจองแล้วมารับทีหลัง ยังเป็นสั่งจอง (ใบส่งของสร้างหลังบิล)
  await new Promise((r) => setTimeout(r, 6000));
  await ok('sales', 'post', `/sales-orders/${pre.id}/deliver`, { payments: cashThb(50000) });
  const all = (await ok('owner', 'get', '/sales-orders?limit=200')).rows;
  const kindOf = (id) => all.find((o) => o.id === id)?.bill_kind;
  assert.deepEqual([kindOf(sale.id), kindOf(pre.id)], ['sale', 'preorder']);
  assert.ok(all.every((o) => ['sale', 'preorder', 'repair', 'install'].includes(o.bill_kind)));
  assert.ok(all.some((o) => o.bill_kind === 'repair')); // บิลของงานซ่อมจากเทสต์ก่อนหน้า
  let total = 0;
  for (const k of ['sale', 'preorder', 'repair', 'install']) {
    const r = await ok('owner', 'get', `/sales-orders?limit=200&kind=${k}`);
    assert.ok(r.rows.every((o) => o.bill_kind === k), k);
    total += r.count;
  }
  assert.equal(total, (await ok('owner', 'get', '/sales-orders?limit=1')).count);
  await fail('owner', 'get', '/sales-orders?kind=bogus', undefined, 400);
});

test('เลข serial ต่อชิ้น (C62): หมวดเปิด track_serial → ใส่ได้หลังส่งของ ≤ จำนวนส่ง−คืน, ซ้ำบิลอื่นไม่ได้, คืนของต้องเลือกเลข, เลขที่คืนขายใหม่ได้, ค้นหาได้', async () => {
  const cat = await ok('owner', 'post', '/categories', { name: 'C62 ກ້ອງ', sku_prefix: 'C62SN', track_serial: true });
  assert.equal(cat.track_serial, true);
  const p = await ok('owner', 'post', '/products', { name: 'C62 dashcam', category_id: cat.id, price_retail: 100000, warranty_months: 12 });
  const plain = await ok('owner', 'post', '/products', { name: 'C62 plain', price_retail: 100000 });
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 5, unit_price: '100' }, { product_id: plain.id, qty: 1, unit_price: '100' }] });
  await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: po.items.map((x) => ({ po_item_id: x.id, qty: x.qty })) });

  // ขาย 2 ตัว ส่งเลย: ยังไม่ใส่เลข = บิลบอกขาด 2 (ไม่บังคับตอนขาย)
  const sale = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 2 }, { item_type: 'product', product_id: plain.id, qty: 1 }], payments: cashThb(300000), deliver_now: true });
  const line = sale.items.find((x) => x.product_id === p.id);
  const pl = sale.items.find((x) => x.product_id === plain.id);
  assert.deepEqual([line.track_serial, line.serial_need, line.serial_count, pl.track_serial, sale.serials_missing], [true, 2, 0, false, 2]);

  await fail('sales', 'put', `/sales-order-items/${pl.id}/serials`, { serials: ['X1'] }, 409, 'SERIAL_NOT_TRACKED');
  await fail('sales', 'put', `/sales-order-items/${line.id}/serials`, { serials: ['A1', 'B2', 'C3'] }, 400, 'TOO_MANY_SERIALS');
  await fail('sales', 'put', `/sales-order-items/${line.id}/serials`, { serials: ['sn-1', 'SN-1'] }, 400, 'DUPLICATE_SERIAL');
  await fail('sales', 'put', `/sales-order-items/${line.id}/serials`, { serials: ['x'.repeat(81)] }, 400, 'TOO_LONG');
  await fail('technician', 'put', `/sales-order-items/${line.id}/serials`, { serials: ['SN-1'] }, 403);
  let o = await ok('sales', 'put', `/sales-order-items/${line.id}/serials`, { serials: ['  SN-0001 ', 'SN-0002', ''] });
  let l = o.items.find((x) => x.id === line.id);
  assert.deepEqual(l.serials.map((s) => s.serial), ['SN-0001', 'SN-0002']);
  assert.equal(o.serials_missing, 0);
  // แก้พิมพ์ผิด: แทนรายการเดิม
  o = await ok('sales', 'put', `/sales-order-items/${line.id}/serials`, { serials: ['SN-0001', 'SN-0003'] });
  assert.deepEqual(o.items.find((x) => x.id === line.id).serials.map((s) => s.serial), ['SN-0001', 'SN-0003']);

  // บิลอื่นใช้เลขเดียวกันไม่ได้ · สั่งจองยังไม่ส่ง = ใส่ไม่ได้
  const sale2 = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: cashThb(100000), deliver_now: true });
  const line2 = sale2.items[0];
  const e = await fail('sales', 'put', `/sales-order-items/${line2.id}/serials`, { serials: ['sn-0003'] }, 409, 'SERIAL_TAKEN');
  assert.equal(e.error.details.number, sale.number);
  const pre = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: false, payments: cashThb(50000) });
  await fail('sales', 'put', `/sales-order-items/${pre.items[0].id}/serials`, { serials: ['SN-9'] }, 409, 'NOT_DELIVERED');

  // คืน 1 ตัว: ต้องเลือกเลข · เลือกเลขที่ไม่อยู่ในบรรทัด = ผิด
  const ret = (serials) => ({ items: [{ order_item_id: line.id, qty: 1, ...(serials ? { serials } : {}) }], refund_method: 'cash' });
  await fail('sales', 'post', `/sales-orders/${sale.id}/return`, ret(), 400, 'SERIALS_REQUIRED');
  await fail('sales', 'post', `/sales-orders/${sale.id}/return`, ret(['SN-NOPE']), 400, 'INVALID_SERIAL');
  o = await ok('sales', 'post', `/sales-orders/${sale.id}/return`, ret(['sn-0003']));
  l = o.items.find((x) => x.id === line.id);
  assert.deepEqual(l.serials.map((s) => [s.serial, s.status]), [['SN-0001', 'sold'], ['SN-0003', 'returned']]);
  assert.deepEqual([l.serial_need, l.serial_count, o.serials_missing], [1, 1, 0]);
  // เลขที่คืนแล้วขายใหม่ได้
  const o2 = await ok('sales', 'put', `/sales-order-items/${line2.id}/serials`, { serials: ['SN-0003'] });
  assert.equal(o2.serials_missing, 0);

  // ค้นหา: เลขบางส่วน · ล่าสุดก่อน · บอกบิล ลูกค้า ประกัน · ไม่ส่งเบอร์โทร
  const s = (await ok('sales', 'get', '/serials?q=0003')).rows;
  assert.deepEqual(s.map((r) => [r.serial, r.status, r.order.number]), [['SN-0003', 'sold', sale2.number], ['SN-0003', 'returned', sale.number]]);
  assert.equal(s[0].order_item.warranty_months, 12);
  assert.equal(s[0].order.customer?.phone, undefined);
  assert.deepEqual((await ok('sales', 'get', '/serials?q=0')).rows, []); // สั้นกว่า 2 ตัว
  await fail('technician', 'get', '/serials?q=SN', undefined, 403);
});

test('S/N ในงานซ่อม (C62): ใส่ได้หลังเบิก ≤ จำนวนเบิก (ช่างในงาน/คลัง/ผู้จัดการ), คืน/ใช้น้อยกว่าเลข = ลบเลขก่อน, ปิดบิล+ส่งรถเลขตามไป, ยกเลิกงานลบเลข', async () => {
  await ok('owner', 'put', '/settings', { qc_mode: 'off' });
  const cat = await ok('owner', 'post', '/categories', { name: 'C62R ກ້ອງ', sku_prefix: 'C62RS', track_serial: true });
  const p = await ok('owner', 'post', '/products', { name: 'C62R dashcam', category_id: cat.id, price_retail: 100000 });
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: p.id, qty: 4, unit_price: '100' }] });
  await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 4 }] });
  const tech = await m.User.findOne({ where: { username: 'technician' } });
  const newJob = async (qty) => {
    const job = await ok('sales', 'post', '/repairs', { customer_id: S.cust.id, vehicle_id: await freshCar(), odometer_in: 1000, symptom: 'C62R', technician_ids: [tech.id] });
    let r = await ok('manager', 'post', `/jobs/${job.id}/estimate-lines`, { line_type: 'part', product_id: p.id, qty });
    r = await ok('manager', 'post', `/jobs/${job.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: r.estimate_lines.map((x) => x.id) });
    await ok('technician', 'post', `/jobs/${job.id}/repair-status`, { status: 'repairing' });
    return { job, r, line: r.estimate_lines[0] };
  };
  const { job, r, line } = await newJob(2);
  const sn = (role, serials, j = job, l = line) => call(role, 'put', `/jobs/${j.id}/serials`, { estimate_line_id: l.id, serials });
  const put = (role, serials) => ok(role, 'put', `/jobs/${job.id}/serials`, { estimate_line_id: line.id, serials });
  const err = (role, serials, status, code) => fail(role, 'put', `/jobs/${job.id}/serials`, { estimate_line_id: line.id, serials }, status, code);

  // ยังไม่เบิก = ใส่ไม่ได้ · หน้างานรู้ว่าหมวดนี้ต้องใส่เลข
  let j = await ok('technician', 'get', `/jobs/${job.id}`);
  assert.equal(j.estimate_lines[0].product.category.track_serial, true);
  await err('technician', ['R-1'], 409, 'NOT_DELIVERED');
  await ok('technician', 'post', `/jobs/${job.id}/part-issues`, { estimate_line_id: line.id, qty: 1 });
  await err('technician', ['R-1', 'R-2'], 400, 'TOO_MANY_SERIALS');
  await err('sales', ['R-1'], 403); // ฝ่ายขายเบิกไม่ได้ = ใส่เลขที่หน้างานไม่ได้
  await err('technician2', ['R-1'], 403, 'NOT_ASSIGNED');
  j = await put('technician', ['R-1']);
  assert.deepEqual(j.order.items.find((x) => x.id === line.order_item_id).serials.map((s) => s.serial), ['R-1']);
  assert.equal(j.order.items[0].unit_price_thb, undefined, 'ช่างยังไม่เห็นราคา');
  await ok('technician', 'post', `/jobs/${job.id}/part-issues`, { estimate_line_id: line.id, qty: 1 });
  await put('warehouse', ['R-1', 'R-2']);
  let o = await ok('owner', 'get', `/sales-orders/${r.order_id}`);
  assert.deepEqual([o.items[0].serial_need, o.items[0].serial_count, o.serials_missing], [2, 2, 0]);
  // หน้าบิลก็ใส่ได้ (นับตามที่เบิก) · เลขซ้ำกับบิลอื่นไม่ได้เหมือนกัน
  await fail('sales', 'put', `/sales-order-items/${line.order_item_id}/serials`, { serials: ['R-1', 'R-2', 'R-3'] }, 400, 'TOO_MANY_SERIALS');

  // คืน 1 ชิ้นขณะมี 2 เลข → ต้องลบเลขก่อน · ปิดบิลใช้ 1 ก็เช่นกัน
  await fail('technician', 'post', `/jobs/${job.id}/part-issues`, { estimate_line_id: line.id, qty: -1 }, 409, 'SERIALS_OVER');
  await fail('manager', 'post', `/jobs/${job.id}/repair-close`, { lines: [{ id: line.id, used_qty: 1 }] }, 409, 'SERIALS_OVER');
  await put('technician', ['R-1']);
  await ok('technician', 'post', `/jobs/${job.id}/part-issues`, { estimate_line_id: line.id, qty: -1 });
  await ok('manager', 'post', `/jobs/${job.id}/repair-close`, {});
  o = await ok('owner', 'get', `/sales-orders/${r.order_id}`);
  await ok('sales', 'post', `/sales-orders/${r.order_id}/pay`, { lines: cashThb(o.balance_thb) });
  await ok('sales', 'post', `/jobs/${job.id}/handover`, {});
  o = await ok('owner', 'get', `/sales-orders/${r.order_id}`);
  assert.deepEqual([o.items[0].delivered_qty, o.items[0].serials.map((s) => s.serial), o.serials_missing], [1, ['R-1'], 0]);
  await fail('technician', 'put', `/jobs/${job.id}/serials`, { estimate_line_id: line.id, serials: [] }, 409, 'JOB_CLOSED'); // ส่งรถแล้ว แก้ที่หน้าบิล

  // ยกเลิกงาน: อะไหล่กลับคลัง → เลขหาย ใช้กับบิลอื่นได้
  const b = await newJob(1);
  await ok('technician', 'post', `/jobs/${b.job.id}/part-issues`, { estimate_line_id: b.line.id, qty: 1 });
  assert.equal((await sn('technician', ['R-1'], b.job, b.line)).status, 409, 'R-1 อยู่กับงานแรกแล้ว');
  await ok('technician', 'put', `/jobs/${b.job.id}/serials`, { estimate_line_id: b.line.id, serials: ['R-9'] });
  await ok('manager', 'post', `/jobs/${b.job.id}/cancel`, {});
  assert.deepEqual((await ok('sales', 'get', '/serials?q=R-9')).rows, []);
  await ok('owner', 'put', '/settings', { qc_mode: 'all' });
});

test('ตั้งราคาขายหลายรายการ (C63): สตางค์, ช่องว่าง = ไม่เปลี่ยน, ทั้งชุดหรือไม่เลย, ต้องมีสิทธิ์ราคา, บันทึกการใช้งาน, กรองยังไม่มีราคา/ตามใบรับ', async () => {
  const a = await ok('owner', 'post', '/products', { name: 'C63 shock A', price_retail: 0 });
  const b = await ok('owner', 'post', '/products', { name: 'C63 shock B', price_retail: 120000, price_wholesale: 100000 });
  const po = await ok('owner', 'post', '/purchase-orders', { supplier_id: S.supThb.id, items: [{ product_id: a.id, qty: 2, unit_price: '530.37' }] });
  await ok('warehouse', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 2 }] });
  const grId = (await m.GoodsReceipt.findOne({ where: { po_id: po.id } })).id;

  // กรอง: ยังไม่มีราคาปลีก / สินค้าในใบรับ
  let list = await ok('owner', 'get', '/products?no_price=1&q=C63%20shock&limit=50');
  assert.deepEqual(list.rows.map((r) => r.id), [a.id]);
  list = await ok('owner', 'get', `/products?receipt_id=${grId}&limit=50`);
  assert.deepEqual(list.rows.map((r) => r.id), [a.id]);
  assert.equal(list.rows[0].cost_price, 53037, 'ต้นทุนล่าสุดจากใบรับ (สตางค์)');

  // สิทธิ์: คลังมี products.manage แต่ไม่มีสิทธิ์ราคา · ฝ่ายขายไม่มีทั้งคู่
  await fail('warehouse', 'post', '/products/prices', { items: [{ id: a.id, price_retail: 75000 }] }, 403);
  await fail('sales', 'post', '/products/prices', { items: [{ id: a.id, price_retail: 75000 }] }, 403);
  // ผิดตัวเดียว = ไม่บันทึกทั้งชุด
  await fail('manager', 'post', '/products/prices', { items: [{ id: a.id, price_retail: 75000 }, { id: b.id, price_retail: 12.5 }] }, 400);
  await fail('manager', 'post', '/products/prices', { items: [{ id: a.id, price_retail: 75000 }, { id: 99999999, price_retail: 1 }] }, 404);
  await fail('manager', 'post', '/products/prices', { items: [{ id: a.id, price_retail: 1 }, { id: a.id, price_retail: 2 }] }, 400, 'DUPLICATE_ITEM');
  await fail('manager', 'post', '/products/prices', { items: [] }, 400, 'NO_ITEMS');
  assert.equal((await ok('owner', 'get', `/products/${a.id}`)).price_retail, 0);

  // บันทึก: A ตั้ง 3 ราคา · B แก้แค่ตัวแทน (ปลีก/ส่งไม่ส่ง = เดิม) · ค่าเดิม = ไม่นับ
  const res = await ok('manager', 'post', '/products/prices', { items: [
    { id: a.id, price_retail: 75000, price_wholesale: 70000, price_dealer: '65000' },
    { id: b.id, price_retail: null, price_wholesale: '', price_dealer: 90000 },
  ] });
  assert.deepEqual(res, { updated: 2, unchanged: 0 });
  const pa = await ok('owner', 'get', `/products/${a.id}`);
  assert.deepEqual([pa.price_retail, pa.price_wholesale, pa.price_dealer], [75000, 70000, 65000]);
  const pb = await ok('owner', 'get', `/products/${b.id}`);
  assert.deepEqual([pb.price_retail, pb.price_wholesale, pb.price_dealer], [120000, 100000, 90000]);
  assert.deepEqual(await ok('owner', 'post', '/products/prices', { items: [{ id: a.id, price_retail: 75000 }] }), { updated: 0, unchanged: 1 });
  const log = await m.AuditLog.findOne({ where: { entity: 'products', entity_id: b.id }, order: [['id', 'DESC']] });
  const d = typeof log.detail === 'string' ? JSON.parse(log.detail) : log.detail;
  assert.deepEqual(d, { before: { price_dealer: 0 }, after: { price_dealer: 90000 }, source: 'price_grid' });
  // % ราคาส่ง/ตัวแทนต่ำกว่าปลีก (ค่าตั้งต้นตัวช่วย): 0–90 ทศนิยม 1 · ว่าง = 0 · ผิด = ไม่บันทึก
  let st = await ok('owner', 'put', '/settings', { price_wholesale_off_pct: '10', price_dealer_off_pct: 12.5 });
  assert.deepEqual([st.price_wholesale_off_pct, st.price_dealer_off_pct], [10, 12.5]);
  await fail('owner', 'put', '/settings', { price_dealer_off_pct: '95' }, 400, 'INVALID_NUMBER');
  await fail('owner', 'put', '/settings', { price_dealer_off_pct: '-5' }, 400, 'INVALID_NUMBER');
  await fail('owner', 'put', '/settings', { price_dealer_off_pct: '1.25' }, 400, 'INVALID_NUMBER');
  await fail('manager', 'put', '/settings', { price_dealer_off_pct: '5' }, 403);
  st = await ok('owner', 'put', '/settings', { price_wholesale_off_pct: '', price_dealer_off_pct: null });
  assert.deepEqual([st.price_wholesale_off_pct, st.price_dealer_off_pct], [0, 0]);
  // ไม่มีราคาแล้ว = ไม่อยู่ในตัวกรอง
  list = await ok('owner', 'get', '/products?no_price=1&q=C63%20shock&limit=50');
  assert.equal(list.rows.length, 0);
});

test('ตั้งประกันหลายรายการ (C69): เดือน/กม./เงื่อนไข, ช่องว่าง = ไม่เปลี่ยน, ทั้งชุดหรือไม่เลย, สิทธิ์ products.manage, บันทึกการใช้งาน, กรองยังไม่มีประกัน', async () => {
  const a = await ok('owner', 'post', '/products', { name: 'C69 tyre A' });
  const b = await ok('owner', 'post', '/products', { name: 'C69 tyre B', warranty_months: 6, warranty_terms: 'old terms' });
  let list = await ok('owner', 'get', '/products?no_warranty=1&q=C69%20tyre&limit=50');
  assert.deepEqual(list.rows.map((r) => r.id), [a.id]);

  // สิทธิ์: ฝ่ายขายไม่มี products.manage · คลังมี (เท่าแก้สินค้าทีละตัว)
  await fail('sales', 'post', '/products/warranty', { items: [{ id: a.id, warranty_months: 12 }] }, 403);
  // ผิดตัวเดียว = ไม่บันทึกทั้งชุด
  await fail('warehouse', 'post', '/products/warranty', { items: [{ id: a.id, warranty_months: 12 }, { id: b.id, warranty_months: 1.5 }] }, 400);
  await fail('warehouse', 'post', '/products/warranty', { items: [{ id: a.id, warranty_months: 12 }, { id: b.id, warranty_months: 601 }] }, 400);
  await fail('warehouse', 'post', '/products/warranty', { items: [{ id: a.id, warranty_terms: 'x'.repeat(256) }] }, 400, 'TOO_LONG');
  await fail('warehouse', 'post', '/products/warranty', { items: [{ id: a.id, warranty_km: 1 }, { id: a.id, warranty_km: 2 }] }, 400, 'DUPLICATE_ITEM');
  await fail('warehouse', 'post', '/products/warranty', { items: [{ id: a.id, warranty_km: 1 }, { id: 99999999, warranty_km: 1 }] }, 404);
  assert.equal((await ok('owner', 'get', `/products/${a.id}`)).warranty_months, 0);

  // บันทึก: A ตั้งครบ · B แก้กม. + ล้างเงื่อนไข (เดือนไม่ส่ง = เดิม) · ค่าเดิม = ไม่นับ
  const res = await ok('warehouse', 'post', '/products/warranty', { items: [
    { id: a.id, warranty_months: '12', warranty_km: 20000, warranty_terms: '  ບໍ່ຮັບປະກັນຢາງແຕກ  ' },
    { id: b.id, warranty_months: '', warranty_km: 5000, warranty_terms: '' },
  ] });
  assert.deepEqual(res, { updated: 2, unchanged: 0 });
  const pa = await ok('owner', 'get', `/products/${a.id}`);
  assert.deepEqual([pa.warranty_months, pa.warranty_km, pa.warranty_terms], [12, 20000, 'ບໍ່ຮັບປະກັນຢາງແຕກ']);
  const pb = await ok('owner', 'get', `/products/${b.id}`);
  assert.deepEqual([pb.warranty_months, pb.warranty_km, pb.warranty_terms], [6, 5000, null]);
  assert.deepEqual(await ok('warehouse', 'post', '/products/warranty', { items: [{ id: a.id, warranty_months: 12 }] }), { updated: 0, unchanged: 1 });
  const log = await m.AuditLog.findOne({ where: { entity: 'products', entity_id: b.id }, order: [['id', 'DESC']] });
  const d = typeof log.detail === 'string' ? JSON.parse(log.detail) : log.detail;
  assert.deepEqual(d, { before: { warranty_km: 0, warranty_terms: 'old terms' }, after: { warranty_km: 5000, warranty_terms: null }, source: 'warranty_grid' });
  list = await ok('owner', 'get', '/products?no_warranty=1&q=C69%20tyre&limit=50');
  assert.deepEqual(list.rows, []);
});

test('สวิตช์ฟังก์ชัน (C64): ค่าเริ่ม = ปิด, เปิด/ปิดได้, ชื่อผิด/ค่าผิดไม่บันทึกเลย, ทุกบทบาทอ่านได้', async () => {
  const FEATS = ['rfq', 'purchase_insights', 'all_reports', 'accountant_pack', 'commission', 'inspection', 'customer_display'];
  await m.Setting.destroy({ where: { key: FEATS.map((k) => `feature_${k}`) } });
  let st = await ok('owner', 'get', '/settings');
  assert.deepEqual(st.features, Object.fromEntries(FEATS.map((k) => [k, false])));
  st = await ok('owner', 'put', '/settings', { features: { rfq: true, commission: true } });
  assert.equal(st.features.rfq, true); assert.equal(st.features.commission, true); assert.equal(st.features.inspection, false);
  // ชื่อที่ไม่รู้จัก/ค่าไม่ใช่ true-false → ปฏิเสธทั้งชุด (rfq ไม่ถูกปิด)
  await fail('owner', 'put', '/settings', { features: { rfq: false, nope: true } }, 400, 'INVALID_OPTION');
  await fail('owner', 'put', '/settings', { features: { rfq: 'false' } }, 400, 'INVALID_VALUE');
  await fail('owner', 'put', '/settings', { features: [true] }, 400, 'INVALID_VALUE');
  await fail('manager', 'put', '/settings', { features: { rfq: false } }, 403);
  assert.equal((await ok('technician', 'get', '/settings')).features.rfq, true);
  st = await ok('owner', 'put', '/settings', { features: { rfq: false, commission: false } });
  assert.equal(st.features.rfq, false);
});
