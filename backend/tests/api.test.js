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
const ok = async (role, method, url, body) => {
  const res = await call(role, method, url, body);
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
const cashLak = (lak) => [{ method: 'cash', currency: 'LAK', amount: lak }];

before(async () => {
  m = await initDb({ reset: true });
  app = require('../src/app');
  const logins = { owner: [env.ADMIN_USERNAME, env.ADMIN_PASSWORD] };
  for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant']) logins[r] = [r, env.TEST_PASSWORD];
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
  assert.equal(cats.count, 8);
  assert.equal((await ok('owner', 'get', '/services')).count, 8);

  S.supUsd = await ok('owner', 'post', '/suppliers', { name: 'Import Co', currency: 'USD', country: 'Thailand' });
  S.supLak = await ok('owner', 'post', '/suppliers', { name: 'Local Co', currency: 'LAK' });
  S.wheel = await ok('owner', 'post', '/products', {
    sku: 'WH-001', barcode: '8850000000011', name: 'Wheel 18"', category_id: cats.rows[0].id,
    specs: { diameter: '18', pcd: '6x139.7' }, price_retail: 7000000, price_wholesale: 6500000, price_dealer: 6200000, min_stock: 4,
  });
  S.led = await ok('owner', 'post', '/products', { sku: 'LED-001', name: 'LED set', price_retail: 2000000, min_stock: 2 });
  S.partA = await ok('owner', 'post', '/products', { sku: 'A-001', name: 'Part A', price_retail: 1500000 });
  await fail('owner', 'post', '/products', { sku: 'WH-001', name: 'dup' }, 409, 'DUPLICATE');
  await fail('owner', 'post', '/products', { sku: 'X-1', name: 'float price', price_retail: 10.5 }, 400, 'INVALID_NUMBER');
  await fail('sales', 'post', '/products', { sku: 'X-2', name: 'no perm' }, 403);

  S.cust = await ok('sales', 'post', '/customers', { name: 'Garage One', type: 'garage', price_level: 'dealer', phone: '020-555', credit_limit: 5000000, credit_days: 30 });
  assert.match(S.cust.code, /^CUS-/);
  S.vehicle = await ok('sales', 'post', '/vehicles', { customer_id: S.cust.id, brand: 'Toyota', model: 'Hilux', year: 2022, plate: 'ກກ 1234', vin: 'VIN123' });

  // ยังไม่ตั้งเรต → รับเงิน USD ไม่ได้ (ทดสอบทีหลัง) ตั้งเรตวันนี้
  await fail('sales', 'post', '/rates', { currency: 'USD', rate: 21500 }, 403);
  await ok('accountant', 'post', '/rates', { currency: 'USD', rate: 21500, rate_date: today });
  await ok('accountant', 'post', '/rates', { currency: 'THB', rate: 600, rate_date: today });
  await ok('accountant', 'post', '/rates', { currency: 'USD', rate: 21500, rate_date: today }); // ซ้ำวันเดิม = แก้ไข ไม่ error
});

test('จัดซื้อนำเข้า USD + ค่าใช้จ่ายนำเข้า → ต้นทุนล็อตตามตัวอย่างใน SYSTEM_DESIGN', async () => {
  const po = await ok('manager', 'post', '/purchase-orders', {
    supplier_id: S.supUsd.id, currency: 'USD', exchange_rate: 21500, is_import: true,
    items: [{ product_id: S.wheel.id, qty: 4, unit_price: 250 }, { product_id: S.led.id, qty: 10, unit_price: 50 }],
  });
  assert.equal(po.total_amount, '1500.00');
  S.poUsd = po;
  await fail('sales', 'get', `/purchase-orders/${po.id}`, null, 403);

  const after1 = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, {
    items: po.items.map((i) => ({ po_item_id: i.id, qty: i.qty })),
    landed_costs: [
      { type: 'freight', amount: 2000000 }, { type: 'import_tax', amount: 1000000 }, { type: 'bank_fee', amount: 225000 },
    ],
  });
  assert.equal(after1.status, 'received');
  assert.equal(after1.received_amount, '1500.00');
  const gr = after1.receipts[0];
  S.grUsd = gr;
  assert.equal(gr.goods_lak, 32250000);
  assert.equal(gr.landed_lak, 3225000);
  const wheelLine = gr.items.find((i) => i.product_id === S.wheel.id);
  const ledLine = gr.items.find((i) => i.product_id === S.led.id);
  assert.equal(wheelLine.landed_lak, 2150000);
  assert.equal(ledLine.landed_lak, 1075000);
  assert.equal(wheelLine.unit_cost_lak, 5912500);
  assert.equal(ledLine.unit_cost_lak, 1182500);
  assert.equal(await qtyOf(S.wheel.id), 4);
  assert.equal((await ok('owner', 'get', `/products/${S.wheel.id}`)).cost_price, 5912500);

  // รับเกิน / PO ปิดแล้ว
  await fail('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 1 }] }, 409, 'PO_CLOSED');
});

test('รับสินค้าไม่ครบ + ล็อต FIFO 2 ล็อต + ซ่อนราคาซื้อจากพนักงานคลัง', async () => {
  const po1 = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supLak.id, items: [{ product_id: S.partA.id, qty: 10, unit_price: 1000000 }] });
  const item = po1.items[0];
  const view = await ok('warehouse', 'get', `/purchase-orders/${po1.id}`);
  assert.equal(view.total_amount, undefined, 'warehouse must not see PO amounts');
  assert.equal(view.items[0].unit_price, undefined);

  let r = await ok('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: item.id, qty: 6 }] });
  assert.equal(r.status, 'partial');
  await fail('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: item.id, qty: 5 }] }, 409, 'OVER_RECEIPT');
  r = await ok('warehouse', 'post', `/purchase-orders/${po1.id}/receive`, { items: [{ po_item_id: item.id, qty: 4 }] });
  assert.equal(r.status, 'received');
  S.poLak1 = po1;

  const po2 = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supLak.id, items: [{ product_id: S.partA.id, qty: 10, unit_price: 1200000 }] });
  await ok('manager', 'post', `/purchase-orders/${po2.id}/receive`, { items: [{ po_item_id: po2.items[0].id, qty: 10 }] });
  S.poLak2 = po2;
  assert.equal(await qtyOf(S.partA.id), 20);

  const stockForSales = await ok('sales', 'get', '/stock/balances');
  assert.equal(stockForSales[0].value_lak, undefined, 'sales must not see stock value');
  const prodForSales = await ok('sales', 'get', `/products/${S.partA.id}`);
  assert.equal(prodForSales.cost_price, undefined, 'sales must not see cost');
});

test('ขาย FIFO: 12 ชิ้น → ต้นทุน 12,400,000 กำไร 5,600,000', async () => {
  const o = await ok('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.partA.id, qty: 12 }], payments: cashLak(18000000), deliver_now: true,
  });
  assert.equal(o.total_lak, 18000000);
  assert.equal(o.status, 'delivered');
  assert.equal(o.paid_lak, 18000000);
  assert.equal(o.balance_lak, 0);
  assert.equal(o.items[0].cost_lak, undefined, 'sales must not see cost');
  assert.equal(o.payments[0].type, 'payment');
  S.orderFifo = o;
  const full = await ok('owner', 'get', `/sales-orders/${o.id}`);
  assert.equal(full.items[0].cost_lak, 12400000);
  assert.equal(full.items[0].revenue_lak, 18000000);
  assert.equal(await qtyOf(S.partA.id), 8);
  const rep = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}`);
  assert.equal(rep.total.revenue, 18000000);
  assert.equal(rep.total.gross_profit, 5600000);
});

test('stock ไม่พอ / บิลเงินสดไม่จ่าย → ไม่สร้างบิล ไม่ตัด stock', async () => {
  const before = (await ok('owner', 'get', '/sales-orders')).count;
  await fail('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.partA.id, qty: 9 }], payments: cashLak(13500000), deliver_now: true,
  }, 409, 'INSUFFICIENT_STOCK');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.partA.id, qty: 1 }], deliver_now: true }, 409, 'PAYMENT_REQUIRED');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.partA.id, qty: 1.5 }] }, 400, 'INVALID_NUMBER');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.partA.id, qty: -1 }] }, 400, 'INVALID_NUMBER');
  assert.equal((await ok('owner', 'get', '/sales-orders')).count, before, 'rolled back');
  assert.equal(await qtyOf(S.partA.id), 8);
  const cash = await ok('owner', 'get', '/finance/cash-summary');
  assert.equal(cash.by_source.find((x) => x.source === 'sale').amount_lak, 18000000, 'failed sales left no cash rows');
});

test('ชำระหลายสกุลในบิลเดียว + เงินทอน', async () => {
  // 100 USD × 21,500 = 2,150,000 ; 1,000 THB × 600 = 600,000 ; เงินสด 4,300,000 → รวม 7,050,000 ทอน 50,000
  const o = await ok('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], deliver_now: true,
    payments: [
      { method: 'cash', currency: 'USD', amount: 100 }, { method: 'transfer', currency: 'THB', amount: 1000 },
      { method: 'cash', currency: 'LAK', amount: 4300000 },
    ],
  });
  assert.equal(o.total_lak, 7000000);
  assert.equal(o.paid_lak, 7000000);
  const lines = o.payments[0].lines;
  assert.equal(lines.length, 4);
  assert.equal(lines.reduce((a, l) => a + l.amount_lak, 0), 7000000);
  assert.equal(lines.find((l) => Number(l.amount) < 0).amount_lak, -50000);
  // จ่ายเกินด้วยเงินโอน (ไม่มีเงินสดให้ทอน) ไม่ได้
  await fail('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], deliver_now: true, payments: [{ method: 'transfer', currency: 'LAK', amount: 7500000 }],
  }, 409, 'OVER_PAYMENT');
  // เรตที่ client ส่งมาต้องไม่ถูกใช้
  const o2 = await ok('sales', 'post', '/sales-orders', {
    items: [{ item_type: 'product', product_id: S.led.id, qty: 1 }], deliver_now: true,
    payments: [{ method: 'cash', currency: 'USD', amount: 100, exchange_rate: 99999999 }],
  });
  assert.equal(o2.paid_lak, 2000000);
  assert.equal(o2.payments[0].lines[0].amount_lak, 2150000);
});

test('ราคาตามระดับลูกค้า + สิทธิ์ลดราคา', async () => {
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1, unit_price_lak: 1 }] }, 403, 'PRICE_OVERRIDE_DENIED');
  await fail('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], discount_lak: 100000 }, 403, 'PRICE_OVERRIDE_DENIED');
  const q = await ok('sales', 'post', '/quotations', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.wheel.id, qty: 2 }] });
  assert.equal(q.items[0].unit_price_lak, 6200000, 'dealer price level');
  assert.equal(q.total_lak, 12400000);
  S.quote = q;
});

test('สั่งจอง + มัดจำ + ยกเลิกคืนเงิน', async () => {
  // ล้อเหลือ 3 จอง 5 → เปิดบิลได้ แต่ส่งไม่ได้
  const o = await ok('sales', 'post', '/sales-orders', { customer_id: S.cust.id, items: [{ item_type: 'product', product_id: S.wheel.id, qty: 5 }] });
  assert.equal(o.status, 'open');
  assert.equal(o.total_lak, 31000000);
  const paid = await ok('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: cashLak(2000000) });
  assert.equal(paid.order.payments[0].type, 'deposit');
  assert.match(paid.order.payments[0].number, /^DP-/);
  assert.equal((await ok('owner', 'get', '/finance/deposits')).total_lak, 2000000);
  await fail('sales', 'post', `/sales-orders/${o.id}/deliver`, { payments: cashLak(29000000) }, 409, 'INSUFFICIENT_STOCK');
  assert.equal((await ok('owner', 'get', `/sales-orders/${o.id}`)).paid_lak, 2000000, 'payment in failed delivery rolled back');
  await fail('sales', 'post', `/sales-orders/${o.id}/cancel`, {}, 400, 'REFUND_METHOD_REQUIRED');
  const c = await ok('sales', 'post', `/sales-orders/${o.id}/cancel`, { refund_method: 'cash' });
  assert.equal(c.status, 'cancelled');
  assert.equal(c.paid_lak, 0);
  assert.equal((await ok('owner', 'get', '/finance/deposits')).total_lak, 0);
  await fail('sales', 'post', `/sales-orders/${o.id}/pay`, { lines: cashLak(1000) }, 409, 'ORDER_CLOSED');
});

test('ขายเชื่อ: เกินวงเงินต้องให้ผู้จัดการอนุมัติ', async () => {
  // ใบเสนอราคา 12,400,000 > วงเงิน 5,000,000
  const o = await ok('sales', 'post', `/quotations/${S.quote.id}/convert`, { payment_term: 'credit' });
  assert.equal(o.total_lak, 12400000);
  assert.ok(o.due_date);
  await fail('sales', 'post', `/quotations/${S.quote.id}/convert`, {}, 409, 'QUOTATION_CLOSED');
  await fail('sales', 'post', `/sales-orders/${o.id}/deliver`, { approve_credit: true }, 409, 'CREDIT_LIMIT_EXCEEDED');
  assert.equal(await qtyOf(S.wheel.id), 3, 'stock untouched after failed delivery');
  const d = await ok('manager', 'post', `/sales-orders/${o.id}/deliver`, { approve_credit: true });
  assert.equal(d.status, 'delivered');
  assert.equal(d.credit_approved_by, S.managerId);
  assert.equal(await qtyOf(S.wheel.id), 1);
  let ar = await ok('accountant', 'get', '/finance/receivables');
  assert.equal(ar.total_lak, 12400000);
  await ok('accountant', 'post', `/sales-orders/${o.id}/pay`, { lines: [{ method: 'transfer', currency: 'LAK', amount: 4400000 }] });
  ar = await ok('accountant', 'get', '/finance/receivables');
  assert.equal(ar.total_lak, 8000000);
  assert.equal((await ok('sales', 'get', `/customers/${S.cust.id}`)).outstanding_lak, 8000000);
  // ลูกค้าไม่ระบุชื่อขายเชื่อไม่ได้
  await fail('sales', 'post', '/sales-orders', { payment_term: 'credit', items: [{ item_type: 'product', product_id: S.led.id, qty: 1 }] }, 400, 'CUSTOMER_REQUIRED');
  S.orderCredit = o;
});

test('ผ่อนชำระ: ผลรวมงวดต้องเท่ายอดบิล และตัดงวดตามลำดับ', async () => {
  const items = [{ item_type: 'product', product_id: S.led.id, qty: 2 }]; // 4,000,000
  await fail('manager', 'post', '/sales-orders', {
    customer_id: S.cust.id, payment_term: 'installment', items, installments: [{ due_date: today, amount_lak: 1000000 }],
  }, 400, 'INSTALLMENT_MISMATCH');
  const o = await ok('manager', 'post', '/sales-orders', {
    customer_id: S.cust.id, payment_term: 'installment', items, deliver_now: true, approve_credit: true, payments: cashLak(1000000),
    installments: [{ due_date: today, amount_lak: 1000000 }, { due_date: '2027-01-15', amount_lak: 1500000 }, { due_date: '2027-02-15', amount_lak: 1500000 }],
  });
  assert.deepEqual(o.installments.map((i) => i.paid_lak), [1000000, 0, 0]);
  const p = await ok('accountant', 'post', `/sales-orders/${o.id}/pay`, { lines: cashLak(2000000) });
  assert.deepEqual(p.order.installments.map((i) => i.paid_lak), [1000000, 1500000, 500000]);
  // void แล้วงวดต้องย้อนกลับ
  await fail('sales', 'post', `/payments/${p.payment_id}/void`, null, 403);
  await ok('accountant', 'post', `/payments/${p.payment_id}/void`);
  const after1 = await ok('owner', 'get', `/sales-orders/${o.id}`);
  assert.equal(after1.paid_lak, 1000000);
  assert.deepEqual(after1.installments.map((i) => i.paid_lak), [1000000, 0, 0]);
  await fail('accountant', 'post', `/payments/${p.payment_id}/void`, null, 409, 'ALREADY_VOID');
});

test('คืนสินค้า: รับเข้า stock ด้วยต้นทุนเดิม + คืนเงิน', async () => {
  const item = S.orderFifo.items[0];
  await fail('sales', 'post', `/sales-orders/${S.orderFifo.id}/return`, { items: [{ order_item_id: item.id, qty: 13 }] }, 409, 'OVER_RETURN');
  await fail('sales', 'post', `/sales-orders/${S.orderFifo.id}/return`, { items: [{ order_item_id: item.id, qty: 2 }] }, 400, 'REFUND_METHOD_REQUIRED');
  const o = await ok('sales', 'post', `/sales-orders/${S.orderFifo.id}/return`, { items: [{ order_item_id: item.id, qty: 2 }], refund_method: 'cash' });
  assert.equal(o.returned_lak, 3000000);
  assert.equal(o.paid_lak, 15000000);
  assert.equal(o.balance_lak, 0);
  assert.equal(o.returns[0].refund_lak, 3000000);
  assert.equal(await qtyOf(S.partA.id), 10);
  const lots = await ok('owner', 'get', `/stock/lots?product_id=${S.partA.id}`);
  const back = lots.find((l) => l.source_type === 'sale_return');
  assert.equal(back.unit_cost_lak, 1033333); // round(12,400,000 / 12)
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
  assert.equal(job.order.total_lak, 2300000);
  assert.equal(await qtyOf(S.led.id), ledBefore, 'no stock cut before completion');

  await fail('technician2', 'get', `/jobs/${job.id}`, null, 403, 'NOT_ASSIGNED');
  await fail('technician2', 'post', `/jobs/${job.id}/start`, null, 403, 'NOT_ASSIGNED');
  assert.equal((await ok('technician2', 'get', '/jobs')).count, 0);
  assert.equal((await ok('technician', 'get', '/jobs')).count, 1);
  await ok('technician', 'post', `/jobs/${job.id}/start`);
  const done = await ok('technician', 'post', `/jobs/${job.id}/complete`, {});
  assert.equal(done.status, 'completed');
  assert.equal(done.order.status, 'delivered');
  assert.equal(done.warranties.length, 1);
  assert.equal(await qtyOf(S.led.id), ledBefore - 1);
  await fail('technician', 'post', `/jobs/${job.id}/complete`, {}, 409, 'JOB_STATE');

  // ยอดค้างของงานแสดงในลูกหนี้ แล้วเก็บเงินตอนส่งมอบรถ
  let ar = await ok('accountant', 'get', '/finance/receivables');
  assert.ok(ar.rows.some((r) => r.id === job.order.id && r.balance_lak === 2300000));
  await ok('sales', 'post', `/sales-orders/${job.order.id}/pay`, { lines: [{ method: 'qr', currency: 'LAK', amount: 2300000 }] });
  ar = await ok('accountant', 'get', '/finance/receivables');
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
  await ok('accountant', 'post', `/purchase-orders/${S.poUsd.id}/pay`, { amount: 1000, exchange_rate: 21600, method: 'transfer' });
  await fail('accountant', 'post', `/purchase-orders/${S.poUsd.id}/pay`, { amount: 500.01 }, 409, 'OVER_PAYMENT');
  let ap = await ok('accountant', 'get', '/finance/payables');
  assert.equal(ap.totals.USD, '500.00');
  assert.equal(ap.totals.LAK, '22000000.00');
  const cash = await ok('owner', 'get', '/finance/cash-summary');
  assert.equal(cash.by_source.find((x) => x.source === 'supplier_payment').amount_lak, 21600000);
  assert.equal(cash.by_source.find((x) => x.source === 'landed_cost').amount_lak, 3225000);

  // ล็อตของใบรับ USD ถูกขายไปแล้ว → เพิ่มค่าใช้จ่ายนำเข้าไม่ได้
  await fail('manager', 'post', `/goods-receipts/${S.grUsd.id}/landed-costs`, { landed_costs: [{ type: 'other', amount: 100000 }] }, 409, 'LOT_ALREADY_USED');

  // คืน supplier 2 ชิ้นจาก PO ล็อต 2 → เจ้าหนี้ LAK ลด 2,400,000
  const item = S.poLak2.items[0];
  await fail('manager', 'post', `/purchase-orders/${S.poLak2.id}/return`, { items: [{ po_item_id: item.id, qty: 11 }] }, 409, 'OVER_RETURN');
  await ok('manager', 'post', `/purchase-orders/${S.poLak2.id}/return`, { items: [{ po_item_id: item.id, qty: 2 }] });
  ap = await ok('accountant', 'get', '/finance/payables');
  assert.equal(ap.totals.LAK, '19600000.00');
  assert.equal(await qtyOf(S.partA.id), 9);

  // void การจ่าย
  const po = await ok('owner', 'get', `/purchase-orders/${S.poUsd.id}`);
  await ok('accountant', 'post', `/supplier-payments/${po.payments[0].id}/void`);
  ap = await ok('accountant', 'get', '/finance/payables');
  assert.equal(ap.totals.USD, '1500.00');
});

test('ค่าใช้จ่ายนำเข้าย้อนหลังบนล็อตที่ยังไม่ถูกใช้', async () => {
  const p = await ok('owner', 'post', '/products', { sku: 'B-001', name: 'Part B', price_retail: 500000 });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supLak.id, items: [{ product_id: p.id, qty: 3, unit_price: 100000 }] });
  const r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 3 }] });
  await ok('manager', 'post', `/goods-receipts/${r.receipts[0].id}/landed-costs`, { landed_costs: [{ type: 'freight', amount: 100000 }] });
  const lots = await ok('owner', 'get', `/stock/lots?product_id=${p.id}`);
  assert.equal(lots[0].unit_cost_lak, 133333); // round((300,000 + 100,000) / 3)
});

test('รายรับ-รายจ่าย + รายงานกำไร', async () => {
  const cats = (await ok('accountant', 'get', '/finance-categories')).rows;
  const rent = cats.find((c) => c.kind === 'expense');
  await fail('sales', 'post', '/finance/entries', { category_id: rent.id, amount: 1 }, 403);
  await fail('accountant', 'post', '/finance/entries', { category_id: rent.id, amount: 0 }, 400, 'INVALID_NUMBER');
  const e = await ok('accountant', 'post', '/finance/entries', { category_id: rent.id, amount: 500000, note: 'rent' });
  const e2 = await ok('accountant', 'post', '/finance/entries', { category_id: rent.id, amount: 999 });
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
  const p = await ok('owner', 'post', '/products', { sku: 'V-001', name: 'VAT item', price_retail: 1100000, is_stocked: false });
  const po = await ok('manager', 'post', '/purchase-orders', { supplier_id: S.supLak.id, items: [{ product_id: p.id, qty: 1, unit_price: 700000 }] });
  await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: po.items[0].id, qty: 1 }] });
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], payments: cashLak(1100000), deliver_now: true });
  assert.equal(o.vat_lak, 100000);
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
  // ตั้งเรตเมื่อวานให้สูงกว่า แล้วพนักงานขายพยายามย้อนวันเพื่อใช้เรตนั้น
  await ok('accountant', 'post', '/rates', { currency: 'USD', rate: 30000, rate_date: yesterday });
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
  await fail('manager', 'post', '/sales-orders', { items: [{ ...item[0], unit_price_lak: 9e15 }] }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', '/sales-orders', { items: item, discount_lak: -5 }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', '/sales-orders', { items: item, discount_lak: 99999999 }, 400, 'INVALID_DISCOUNT');
  // ยกเลิกซ้ำ / ทำรายการบนบิลที่ยกเลิก
  await ok('sales', 'post', `/sales-orders/${open.id}/cancel`, {});
  await fail('sales', 'post', `/sales-orders/${open.id}/cancel`, {}, 409, 'ORDER_CLOSED');
  await fail('sales', 'post', `/sales-orders/${open.id}/deliver`, {}, 409, 'ORDER_CLOSED');
  // จัดซื้อ / เรต / การเงิน: ค่าผิด
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supLak.id, items: [{ product_id: S.partA.id, qty: 0, unit_price: 1 }] }, 400, 'INVALID_NUMBER');
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supLak.id, items: [{ product_id: S.partA.id, qty: 1, unit_price: -1 }] }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', `/purchase-orders/${S.poLak1.id}/pay`, { amount: -100 }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', '/rates', { currency: 'USD', rate: 0 }, 400, 'INVALID_NUMBER');
  await fail('accountant', 'post', '/rates', { currency: 'USD', rate: -5 }, 400, 'INVALID_NUMBER');
  const cats = (await ok('accountant', 'get', '/finance-categories')).rows;
  await fail('accountant', 'post', '/finance/entries', { category_id: cats[0].id, amount: 1000, entry_date: tomorrow }, 400, 'FUTURE_DATE');
  await ok('accountant', 'post', '/rates', { currency: 'USD', rate: 21500, rate_date: yesterday });
  // token ลายเซ็นผิด
  const forged = await request(app).get('/api/products').set('Authorization', `Bearer ${tokens.owner.slice(0, -4)}AAAA`);
  assert.equal(forged.status, 401);
  // ช่างต้องไม่ได้รับราคาในใบงานผ่าน API
  const jobsForTech = await ok('technician', 'get', '/jobs');
  const j = await ok('technician', 'get', `/jobs/${jobsForTech.rows[0].id}`);
  assert.equal(j.order.total_lak, undefined);
  assert.equal(j.order.items[0].unit_price_lak, undefined);
  assert.equal(j.order.items[0].line_total_lak, undefined);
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
  const rep = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}`);
  const d = await q('SELECT SUM(revenue_lak) r, SUM(cost_lak) c FROM delivery_items');
  const r = await q('SELECT SUM(amount_lak) r, SUM(cost_lak) c FROM sales_return_items');
  assert.equal(rep.total.revenue, n(d.r) - n(r.r));
  assert.equal(rep.total.cost, n(d.c) - n(r.c));
  assert.equal(rep.total.gross_profit, rep.total.revenue - rep.total.cost);
  // รายวัน / รายเดือน / รายปี ต้องได้ยอดเดียวกัน
  for (const g of ['month', 'year']) {
    const x = await ok('owner', 'get', `/reports/sales?from=${today}&to=${today}&group=${g}`);
    assert.equal(x.total.revenue, rep.total.revenue);
  }
  const pl = await ok('owner', 'get', `/reports/profit?from=${today}&to=${today}`);
  assert.equal(pl.revenue, rep.total.revenue);
  const ex = await q("SELECT SUM(amount_lak) s FROM finance_entries WHERE status='posted' AND kind='expense'");
  assert.equal(pl.expenses, n(ex.s));
  // ลูกหนี้ = ยอดค้างของบิลที่ส่งสินค้าแล้ว
  const ar = await ok('owner', 'get', '/finance/receivables');
  const arDb = await q("SELECT SUM(total_lak - returned_lak - paid_lak) s FROM sales_orders WHERE status IN ('partial','delivered') AND total_lak - returned_lak - paid_lak > 0");
  assert.equal(ar.total_lak, n(arDb.s));
  assert.equal(ar.total_lak, ar.rows.reduce((a, x) => a + x.balance_lak, 0));
  // เงินเข้า-ออก
  const cash = await ok('owner', 'get', '/finance/cash-summary');
  const cashDb = await q("SELECT SUM(CASE WHEN direction='in' THEN amount_lak ELSE 0 END) i, SUM(CASE WHEN direction='out' THEN amount_lak ELSE 0 END) o FROM cash_transactions WHERE voided=0");
  assert.equal(cash.in_lak, n(cashDb.i));
  assert.equal(cash.out_lak, n(cashDb.o));
  assert.equal(cash.by_day.reduce((a, x) => a + x.in_lak - x.out_lak, 0), cash.net_lak);
  // สต็อก
  const st = await ok('owner', 'get', '/reports/stock');
  const stDb = await q('SELECT SUM(l.qty_remaining) qty, SUM(l.qty_remaining * l.unit_cost_lak) v FROM stock_lots l JOIN products p ON p.id = l.product_id AND p.is_active = 1');
  assert.equal(st.total_qty, n(stDb.qty));
  assert.equal(st.total_value_lak, n(stDb.v));
  // สินค้าขายดี: ผลรวมรายได้ = รายได้สินค้าในรายงานยอดขาย
  const top = await ok('owner', 'get', `/reports/top-products?from=${today}&to=${today}&limit=200`);
  assert.equal(top.rows.reduce((a, x) => a + x.revenue, 0), rep.total.product_revenue);
  // ผลงานพนักงานขายรวม = รายได้ที่ส่งแล้วทั้งหมด (ก่อนหักคืน)
  const staff = await ok('owner', 'get', `/reports/staff?from=${today}&to=${today}`);
  assert.equal(staff.salespersons.reduce((a, x) => a + x.revenue, 0), n(d.r));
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

  // เงินรับสุทธิจากลูกค้าใน ledger = ยอด paid_lak รวมทุกบิล
  const [{ paid }] = await q('SELECT SUM(paid_lak) AS paid FROM sales_orders');
  const [{ net }] = await q(`
    SELECT SUM(CASE WHEN direction='in' THEN amount_lak ELSE -amount_lak END) AS net
    FROM cash_transactions WHERE voided = 0 AND source IN ('sale','deposit','refund','change')`);
  assert.equal(Number(net), Number(paid));

  // paid_lak ของแต่ละบิล = ผลรวม payment ที่ไม่ void (refund เป็นลบ)
  const diff = await q(`
    SELECT o.id FROM sales_orders o LEFT JOIN (
      SELECT order_id, SUM(CASE WHEN type='refund' THEN -total_lak ELSE total_lak END) AS s FROM payments WHERE status='posted' GROUP BY order_id
    ) p ON p.order_id = o.id WHERE o.paid_lak <> COALESCE(p.s, 0)`);
  assert.deepEqual(diff, []);

  // รายได้ที่รับรู้ของบิลที่ส่งครบ = ยอดบิล
  const rev = await q(`
    SELECT o.id FROM sales_orders o JOIN (SELECT order_id, SUM(revenue_lak) AS r FROM sales_order_items GROUP BY order_id) i ON i.order_id = o.id
    WHERE o.status = 'delivered' AND i.r <> o.total_lak`);
  assert.deepEqual(rev, []);

  // เลขเอกสารไม่ซ้ำและต่อเนื่อง
  const [{ c, mx }] = await q("SELECT COUNT(*) AS c, MAX(CAST(SUBSTRING_INDEX(number,'-',-1) AS UNSIGNED)) AS mx FROM sales_orders");
  assert.equal(Number(c), Number(mx));
});

test('ขายพร้อมกัน 2 รายการ แย่ง stock ชิ้นสุดท้าย → สำเร็จรายการเดียว', async () => {
  assert.equal(await qtyOf(S.wheel.id), 1);
  const body = { items: [{ item_type: 'product', product_id: S.wheel.id, qty: 1 }], payments: cashLak(7000000), deliver_now: true };
  const [a, b] = await Promise.all([call('sales', 'post', '/sales-orders', body), call('manager', 'post', '/sales-orders', body)]);
  const codes = [a.status, b.status].sort();
  assert.deepEqual(codes, [200, 409], JSON.stringify([a.body, b.body]));
  assert.equal(await qtyOf(S.wheel.id), 0);
});
