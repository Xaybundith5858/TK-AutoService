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

// ---------- 2026-11-15: ข้อมูลจริงของร้าน (PI Turnkeen, Profender, ล้อ AVIRAX) ----------

test('PO มีค่าขนส่งจากผู้ขาย (PI Turnkeen $2,865 + $75): รับ 3 ครั้ง ค่าขนส่งกระจายครบพอดี ไม่ลงเงินสดซ้ำ', async () => {
  const mk = (sku, name) => ok('owner', 'post', '/products', { sku, name, price_retail: 20000000 });
  const rf = await mk('T-2277', 'Bahren Point Ford Ranger T9 Front Bumper');
  const rr = await mk('T-2278', 'Bahren Point Ford Ranger T9 Rear Bumper');
  const hf = await mk('T-2280', 'Bahren Point Hilux Rogue Front Bumper');
  const hr = await mk('T-2281', 'Bahren Point Hilux Rogue Rear Bumper');
  const po = await ok('manager', 'post', '/purchase-orders', {
    supplier_id: S.supUsd.id, currency: 'USD', exchange_rate: 21500, is_import: true, shipping_amount: 75,
    items: [{ product_id: rf.id, qty: 1, unit_price: 543 }, { product_id: rr.id, qty: 1, unit_price: 412 },
      { product_id: hf.id, qty: 2, unit_price: 543 }, { product_id: hr.id, qty: 2, unit_price: 412 }],
  });
  assert.equal(po.total_amount, '2940.00', 'ยอด PO = สินค้า 2,865 + ค่าขนส่ง 75');
  assert.equal(po.shipping_amount, '75.00');
  await fail('manager', 'post', '/purchase-orders', { supplier_id: S.supUsd.id, shipping_amount: -1, items: [{ product_id: rf.id, qty: 1, unit_price: 1 }] }, 400, 'INVALID_NUMBER');
  // พนักงานคลังไม่เห็นค่าขนส่ง (เป็นราคาซื้อ)
  const whView = await ok('warehouse', 'get', `/purchase-orders/${po.id}`);
  assert.equal(whView.shipping_amount, undefined);

  const cashBefore = (await ok('owner', 'get', '/finance/cash-summary')).by_source.find((x) => x.source === 'landed_cost')?.amount_lak || 0;
  // จ่ายเต็มก่อนรับของ (EXW): จ่ายได้ถึง 2,940 แต่ไม่เกิน
  await fail('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 2940.01, exchange_rate: 21500 }, 409, 'OVER_PAYMENT');
  await ok('accountant', 'post', `/purchase-orders/${po.id}/pay`, { amount: 2940, exchange_rate: 21500, method: 'transfer' });

  const item = (p) => po.items.find((i) => i.product_id === p.id);
  // รับครั้งที่ 1: Ranger หน้า+หลัง = 955 → ค่าขนส่ง 75 × 955 / 2865 = 25.00
  let r = await ok('manager', 'post', `/purchase-orders/${po.id}/receive`, { items: [{ po_item_id: item(rf).id, qty: 1 }, { po_item_id: item(rr).id, qty: 1 }] });
  let gr = r.receipts.at(-1);
  assert.equal(gr.shipping_amount, '25.00');
  assert.equal(gr.shipping_lak, 537500);
  assert.equal(gr.landed_lak, 537500);
  assert.equal(gr.items.reduce((a, i) => a + i.landed_lak, 0), 537500, 'ค่าขนส่งกระจายเข้าล็อตครบทุกกีบ');
  for (const i of gr.items) assert.equal(i.unit_cost_lak, i.goods_lak + i.landed_lak);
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
  const cashAfter = (await ok('owner', 'get', '/finance/cash-summary')).by_source.find((x) => x.source === 'landed_cost')?.amount_lak || 0;
  assert.equal(cashAfter, cashBefore, 'ค่าขนส่งจ่ายผ่าน supplier แล้ว ต้องไม่ลงเงินสดซ้ำ');
});

test('นำเข้าสินค้าจาก Excel: ตรวจทุกแถวก่อน ผิดแถวเดียวไม่บันทึกเลย + ยอดยกมามีต้นทุน', async () => {
  const cats = (await ok('owner', 'get', '/categories')).rows;
  const wheelCat = cats.find((c) => c.name_en === 'Alloy wheels');
  assert.ok(wheelCat.spec_schema.some((s) => s.key === 'cb'), 'หมวดล้อมีช่อง CB');
  const rows = [
    { sku: 'AVX-AX066-20-CB', name: 'AVIRAX AX066(YA061) 20x9.5 6x139.7 ET0 CB106 CANDY BLACK', category: 'Alloy wheels', brand: 'AVIRAX', model: 'AX066(YA061)',
      unit: 'ວົງ', specs: { diameter: '20', width: '9.5', pcd: '6x139.7', offset: '0', cb: '106', color: 'CANDY BLACK' },
      price_retail: '4,500,000', opening_qty: '8', opening_cost: '3,000,000' },
    { sku: 'PF-MT20-REVO-F', name: 'PROFENDER MONOTUBE 2.0 Toyota Revo — คู่หน้า', category: 'ລະບົບຊ່ວງລຸ່ມ', brand: 'PROFENDER', model: 'MONOTUBE 2.0',
      unit: 'ຄູ່', specs: { fitment: 'Toyota Revo', position: 'คู่หน้า' }, price_retail: 6000000, opening_qty: 2, opening_cost: 4000000 },
    { sku: 'PF-MT20-REVO-R', name: 'PROFENDER MONOTUBE 2.0 Toyota Revo — คู่หลัง', category: 'ระบบช่วงล่าง', brand: 'Profender', model: 'MONOTUBE 2.0',
      unit: 'ຄູ່', specs: { fitment: 'Toyota Revo', position: 'คู่หลัง' }, price_retail: 6000000, opening_qty: 3, opening_cost: 4000000 },
  ];
  const countBefore = (await ok('owner', 'get', `/products?${new URLSearchParams({ limit: 1 })}`)).count;

  // แถวผิด: ไม่มีต้นทุนยอดยกมา, หมวดไม่รู้จัก, SKU ซ้ำในไฟล์, SKU มีในระบบแล้ว, ราคามีทศนิยม
  const badRes = await ok('owner', 'post', '/products/import', { rows: [
    ...rows,
    { sku: 'X-NOCOST', name: 'no cost', opening_qty: 1 },
    { sku: 'X-CAT', name: 'bad cat', category: 'ບໍ່ມີ' },
    { sku: 'X-CAT', name: 'dup sku' },
    { sku: 'WH-001', name: 'exists' },
    { sku: 'X-PRICE', name: 'float', price_retail: '10.5' },
  ] });
  assert.equal(badRes.ok, false);
  const codes = badRes.errors.map((e) => `${e.row}:${e.field}:${e.code}`);
  for (const c of ['4:opening_cost:REQUIRED', '5:category:UNKNOWN_CATEGORY', '6:sku:DUPLICATE_IN_FILE', '7:sku:SKU_EXISTS', '8:price_retail:INVALID_NUMBER']) {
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
  assert.deepEqual([dry.summary.create, dry.summary.opening_qty, dry.summary.opening_value_lak], [3, 13, 8 * 3000000 + 5 * 4000000]);
  assert.deepEqual(dry.summary.new_brands.map((b) => b.toLowerCase()).sort(), ['avirax', 'profender']);
  assert.equal((await ok('owner', 'get', `/products?${new URLSearchParams({ limit: 1 })}`)).count, countBefore);

  const res = await ok('owner', 'post', '/products/import', { rows });
  assert.equal(res.ok, true);
  assert.match(res.adjustment.number, /^OPN-/);
  const find = async (sku) => (await ok('owner', 'get', `/products?${new URLSearchParams({ q: sku })}`)).rows.find((p) => p.sku === sku);
  S.avx = await find('AVX-AX066-20-CB');
  S.pfF = await find('PF-MT20-REVO-F');
  S.pfR = await find('PF-MT20-REVO-R');
  assert.equal(S.avx.stock_qty, 8);
  assert.equal(S.avx.price_retail, 4500000);
  assert.equal(S.avx.cost_price, 3000000);
  assert.equal(S.avx.specs.cb, '106');
  assert.equal(S.pfF.brand.id, S.pfR.brand.id, 'ยี่ห้อพิมพ์ต่างตัวพิมพ์ ใช้ยี่ห้อเดียวกัน');
  const lots = await m.StockLot.findAll({ where: { product_id: S.avx.id } });
  assert.deepEqual(lots.map((l) => [l.qty_in, l.unit_cost_lak]), [[8, 3000000]]);

  // นำเข้าซ้ำพร้อมยอดยกมา สินค้าที่มี stock แล้วไม่ได้ (กันยอดซ้ำ)
  const again = await ok('owner', 'post', '/products/import', { rows: [rows[0]], update_existing: true });
  assert.equal(again.ok, false);
  assert.ok(again.errors.some((e) => e.code === 'HAS_STOCK_HISTORY'));
  // แก้ราคาโดยไม่ใส่ยอดยกมาได้
  const upd = await ok('owner', 'post', '/products/import', { rows: [{ sku: 'AVX-AX066-20-CB', name: rows[0].name, price_retail: 4600000 }], update_existing: true });
  assert.equal(upd.summary.update, 1);
  assert.equal((await find('AVX-AX066-20-CB')).price_retail, 4600000);
  assert.equal((await find('AVX-AX066-20-CB')).specs.cb, '106', 'แก้ราคาแล้วสเปกเดิมไม่หาย');
});

test('ค้นสินค้าด้วยหลายคำ + สเปก + ยี่ห้อ', async () => {
  const names = async (q) => (await ok('sales', 'get', `/products?${new URLSearchParams({ q })}`)).rows.map((p) => p.sku);
  assert.deepEqual(await names('avirax 6x139.7'), ['AVX-AX066-20-CB']);
  assert.deepEqual(await names('CB106'), ['AVX-AX066-20-CB']);
  assert.ok((await names('106 candy')).includes('AVX-AX066-20-CB'));
  assert.deepEqual((await names('profender revo')).sort(), ['PF-MT20-REVO-F', 'PF-MT20-REVO-R']);
  assert.deepEqual(await names('revo คู่หลัง'), ['PF-MT20-REVO-R']);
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
    items: shock.items.map((i) => ({ item_type: 'product', product_id: i.product_id, qty: i.qty })), payments: cashLak(12000000), deliver_now: true,
  });
  assert.equal(o.total_lak, 12000000);
  assert.equal(o.status, 'delivered');
  assert.equal((await ok('sales', 'get', `/product-sets/${shock.id}`)).available, 1);
  const full = await ok('owner', 'get', `/sales-orders/${o.id}`);
  assert.equal(full.items.reduce((a, i) => a + i.cost_lak, 0), 8000000, 'ต้นทุนจากล็อตยอดยกมา 4,000,000 × 2');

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
  // ใบรับทุกใบ: landed_lak = ค่าขนส่ง + ค่าใช้จ่ายนำเข้า และกระจายเข้ารายการครบ
  const gr = await q(`
    SELECT g.id FROM goods_receipts g
      LEFT JOIN (SELECT receipt_id, SUM(amount_lak) s FROM landed_costs GROUP BY receipt_id) lc ON lc.receipt_id = g.id
      JOIN (SELECT receipt_id, SUM(landed_lak) s FROM goods_receipt_items GROUP BY receipt_id) gi ON gi.receipt_id = g.id
    WHERE g.landed_lak <> g.shipping_lak + COALESCE(lc.s, 0) OR gi.s <> g.landed_lak`);
  assert.deepEqual(gr, []);
  // เจ้าหนี้: received_amount ของ PO = มูลค่าสินค้าที่รับ − คืน + ค่าขนส่งที่กระจายแล้ว
  const po = await q(`
    SELECT p.id FROM purchase_orders p
      JOIN (SELECT po_id, SUM(unit_price * (received_qty - returned_qty)) s FROM purchase_order_items GROUP BY po_id) i ON i.po_id = p.id
      LEFT JOIN (SELECT po_id, SUM(shipping_amount) s FROM goods_receipts GROUP BY po_id) g ON g.po_id = p.id
    WHERE p.received_amount <> i.s + COALESCE(g.s, 0)`);
  assert.deepEqual(po, []);
});

// ---------- 2026-11-15: ราคาเป็นบาท (D12), จ่าย 2 ทาง (D13), เศษไม่ทอน (D14), ทอนหลายสกุล (D15) ----------

test('ราคา THB: 5,700 บาท × 600 = 3,420,000 กีบ, ระดับราคา, เรตเปลี่ยนราคาเปลี่ยน, เก็บราคาบาทในบิล', async () => {
  await ok('owner', 'post', '/products/import', { rows: [{ sku: 'PF-THB-1', name: 'Profender THB test', price_currency: 'THB', price_retail: '5700', price_dealer: '5000', opening_qty: '20', opening_cost: '2000000' }] });
  const find = async () => (await ok('sales', 'get', `/products?${new URLSearchParams({ q: 'PF-THB-1' })}`)).rows[0];
  const p = await find();
  assert.equal(p.price_currency, 'THB');
  assert.equal(Number(p.fx_retail), 5700);
  assert.equal(p.price_retail, 3420000);
  assert.equal(p.price_dealer, 3000000);
  assert.equal(p.price_wholesale, 0, 'ไม่ตั้งราคาส่ง → ใช้ราคาปลีก');
  S.thb = p;

  await fail('owner', 'post', '/products', { sku: 'PF-THB-2', name: 'no price', price_currency: 'THB' }, 400, 'INVALID_NUMBER');
  await fail('owner', 'post', '/products', { sku: 'PF-THB-2', name: 'bad', price_currency: 'EUR', fx_retail: 10 }, 400, 'INVALID_VALUE');
  const p2 = await ok('owner', 'post', '/products', { sku: 'PF-THB-2', name: 'manual THB', price_currency: 'THB', fx_retail: '1234.50' });
  assert.equal(p2.price_retail, 740700);
  const p3 = await ok('owner', 'put', `/products/${p2.id}`, { price_currency: 'LAK', price_retail: 800000 });
  assert.equal(p3.fx_retail, null);
  assert.equal(p3.price_retail, 800000);

  // ขาย: บิลเก็บราคาบาทและเรต
  const o = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 2 }], deliver_now: true, payments: cashLak(6840000) });
  assert.equal(o.total_lak, 6840000);
  assert.equal(o.items[0].fx_currency, 'THB');
  assert.equal(Number(o.items[0].fx_unit_price), 5700);
  assert.equal(Number(o.items[0].fx_rate), 600);

  // ลูกค้าตัวแทน → 5,000 บาท = 3,000,000
  const dealer = await ok('owner', 'post', '/customers', { name: 'Dealer THB', price_level: 'dealer' });
  const od = await ok('sales', 'post', '/sales-orders', { customer_id: dealer.id, items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: true, payments: cashLak(3000000) });
  assert.equal(od.total_lak, 3000000);

  // เรตเปลี่ยนเป็น 610 → ราคาเป็น 3,477,000 ทันที
  await ok('accountant', 'post', '/rates', { currency: 'THB', rate: 610, rate_date: today });
  assert.equal((await find()).price_retail, 3477000);
  const o2 = await ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1 }], deliver_now: true, payments: cashLak(3477000) });
  assert.equal(o2.total_lak, 3477000);
  await ok('accountant', 'post', '/rates', { currency: 'THB', rate: 600, rate_date: today });

  // แก้ราคาเอง (มีสิทธิ์) → ไม่เก็บราคาบาท เพราะไม่ใช่ราคาตามรายการ
  const o3 = await ok('manager', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: p.id, qty: 1, unit_price_lak: 3300000 }], deliver_now: true, payments: cashLak(3300000) });
  assert.equal(o3.items[0].fx_currency, null);
});

test('รับเงินหลายสกุล + ทอน: 6,000 บาท ทอน 300 บาท / 4,000,000 กีบ ทอน 580,000 / $160 ทอน 20,000 / $159.07 เศษ 5 ไม่ทอน', async () => {
  const sale = (payments, extra = {}) => ok('sales', 'post', '/sales-orders', { items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }], deliver_now: true, payments, ...extra });
  const lines = (o) => o.payments[0].lines.map((l) => [l.method, l.currency, Number(l.amount), Number(l.amount_lak)]);

  let o = await sale([{ method: 'cash', currency: 'THB', amount: 6000 }], { change_currency: 'THB' });
  assert.equal(o.paid_lak, 3420000);
  assert.deepEqual(lines(o), [['cash', 'THB', 6000, 3600000], ['cash', 'THB', -300, -180000]]);
  assert.equal(o.payments[0].rounding_lak, 0);

  o = await sale(cashLak(4000000));
  assert.deepEqual(lines(o), [['cash', 'LAK', 4000000, 4000000], ['cash', 'LAK', -580000, -580000]]);

  o = await sale([{ method: 'cash', currency: 'USD', amount: 160 }]);
  assert.deepEqual(lines(o), [['cash', 'USD', 160, 3440000], ['cash', 'LAK', -20000, -20000]]);

  o = await sale([{ method: 'transfer', currency: 'USD', amount: '159.07' }]);
  assert.equal(o.paid_lak, 3420000);
  assert.equal(o.payments[0].rounding_lak, 5);
  assert.deepEqual(lines(o), [['transfer', 'USD', 159.07, 3420005]]);

  // ทอนเป็นบาทไม่ลงตัว: เกิน 280,000 → 466 บาท (279,600) + เศษ 400 ไม่ทอน
  o = await sale(cashLak(3700000), { change_currency: 'THB' });
  assert.deepEqual(lines(o), [['cash', 'LAK', 3700000, 3700000], ['cash', 'THB', -466, -279600]]);
  assert.equal(o.payments[0].rounding_lak, 400);

  // เงินทอนกีบปัดลงทีละ 500: เกิน 180,350 → ทอน 180,000 เศษ 350
  o = await sale(cashLak(3600350));
  assert.deepEqual(lines(o), [['cash', 'LAK', 3600350, 3600350], ['cash', 'LAK', -180000, -180000]]);
  assert.equal(o.payments[0].rounding_lak, 350);

  // QR (ค่าเดิม) = โอน, บัตรไม่รับ, โอนเกินตั้งแต่ 500 ไม่รับ
  o = await sale([{ method: 'qr', currency: 'LAK', amount: 3420000 }]);
  assert.equal(o.payments[0].lines[0].method, 'transfer');
  const body = (payments) => ({ items: [{ item_type: 'product', product_id: S.thb.id, qty: 1 }], deliver_now: true, payments });
  await fail('sales', 'post', '/sales-orders', body([{ method: 'card', currency: 'LAK', amount: 3420000 }]), 400, 'INVALID_VALUE');
  await fail('sales', 'post', '/sales-orders', body([{ method: 'transfer', currency: 'LAK', amount: 3420500 }]), 409, 'OVER_PAYMENT');
  await fail('sales', 'post', '/sales-orders', { ...body(cashLak(3500000)), change_currency: 'EUR' }, 400, 'INVALID_VALUE');
  const meta = await ok('sales', 'get', '/meta');
  assert.deepEqual(meta.methods, ['cash', 'transfer']);

  // ledger เงินลูกค้าสุทธิ = paid_lak ทุกบิล + เศษที่ไม่ทอน; ทุกใบรับเงิน ผลรวมบรรทัด = ยอดตัดบิล + เศษ
  const q = (sql) => m.sequelize.query(sql, { type: m.sequelize.QueryTypes.SELECT });
  const [{ paid }] = await q('SELECT SUM(paid_lak) AS paid FROM sales_orders');
  const [{ rnd }] = await q("SELECT COALESCE(SUM(rounding_lak),0) AS rnd FROM payments WHERE status='posted'");
  const [{ net }] = await q(`SELECT SUM(CASE WHEN direction='in' THEN amount_lak ELSE -amount_lak END) AS net
    FROM cash_transactions WHERE voided = 0 AND source IN ('sale','deposit','refund','change')`);
  assert.equal(Number(net), Number(paid) + Number(rnd));
  const bad = await q(`SELECT p.id FROM payments p JOIN (SELECT payment_id, SUM(amount_lak) s FROM payment_lines GROUP BY payment_id) l ON l.payment_id = p.id
    WHERE p.type <> 'refund' AND l.s <> p.total_lak + p.rounding_lak`);
  assert.deepEqual(bad, []);
});
