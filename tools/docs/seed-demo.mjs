// Demo data for documentation screenshots — fictional shop data only (no real customers).
// Runs ONLY against a throwaway *_docs_test / *_test database through the API.
//   1) DB_NAME=tk_autoservice_docs_test node backend/src/scripts/initDb.js --env=.env.test --reset
//   2) DB_NAME=tk_autoservice_docs_test PORT=4103 node backend/src/server.js --env=.env.test
//   3) node tools/docs/seed-demo.mjs            (API = http://localhost:4103/api, override with DOCS_API)
// Passwords are read from backend/.env.test (never written anywhere).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API = process.env.DOCS_API || 'http://localhost:4103/api';
const envTest = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'backend/.env.test'), 'utf8')
  .split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

const tokens = {};
async function call(role, method, url, body) {
  const res = await fetch(API + url, {
    method: method.toUpperCase(),
    headers: { 'Content-Type': 'application/json', ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${role} ${method} ${url} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const get = (role, url) => call(role, 'get', url);
const post = (role, url, body = {}) => call(role, 'post', url, body);
const put = (role, url, body = {}) => call(role, 'put', url, body);
const cash = (currency, amount) => [{ method: 'cash', currency, amount: String(amount) }];

import { assertDocsDb } from './guard.mjs';
const health = { db: await assertDocsDb(API) }; // ฐานทิ้ง *_docs_test เท่านั้น (ตรวจจากข้อมูลจริง ไม่ใช่จาก /health)
const prodCount = (await (async () => {
  const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: envTest.ADMIN_USERNAME, password: envTest.ADMIN_PASSWORD }) });
  tokens.owner = (await r.json()).token;
  return (await get('owner', '/products?limit=1')).count;
})());
if (prodCount > 0) throw new Error('Database already has products — reset it first (initDb --reset)');

for (const r of ['manager', 'sales', 'warehouse', 'technician', 'technician2', 'accountant']) {
  tokens[r] = (await post(null, '/auth/login', { username: r, password: envTest.TEST_PASSWORD })).token;
}
const usersRes = await get('owner', '/users'); const users = Array.isArray(usersRes) ? usersRes : usersRes.rows;
const uid = (u) => users.find((x) => x.username === u).id;

// ---------- settings, rates, opening balances ----------
// C64: ฐานใหม่ปิดฟังก์ชันเสริมทุกตัว — เปิดให้ครบเพื่อถ่ายภาพคู่มือ
await put('owner', '/settings', { features: Object.fromEntries(['rfq', 'purchase_insights', 'all_reports', 'accountant_pack', 'commission', 'inspection', 'customer_display'].map((k) => [k, true])) });
await put('owner', '/settings', { shop_name: 'TK Offroad (ຕົວຢ່າງ)', shop_phone: '020 0000 0000', shop_address: 'ນະຄອນຫຼວງວຽງຈັນ (ທີ່ຢູ່ຕົວຢ່າງ)' });
await post('accountant', '/rates', { currency: 'LAK', rate: 620, note: 'ເລດຕົວຢ່າງ' }).catch(() => {});
await post('accountant', '/rates', { currency: 'USD', rate: '32.80', note: 'ເລດຕົວຢ່າງ' }).catch(() => {});
const accounts = (await get('owner', '/finance/accounts')).rows;
const opening = { THB: '30000', LAK: '8000000', USD: '500' };
for (const a of accounts) await put('owner', `/finance/accounts/${a.id}`, { opening_balance: a.currency === 'THB' ? (a.type === 'cash' ? '30000' : '150000') : opening[a.currency] });
await put('owner', `/users/${uid('technician')}`, { commission_bp: 1000 });
await put('owner', `/users/${uid('technician2')}`, { commission_bp: 800 });

// ---------- master data ----------
const cats = (await get('owner', '/categories')).rows;
const cat = (prefix) => cats.find((c) => c.sku_prefix === prefix)?.id;
const supTh = await post('owner', '/suppliers', { name: 'Siam Offroad Parts (ຕົວຢ່າງ)', currency: 'THB', country: 'Thailand', phone: '+66 00 000 0000', contact_name: 'ຄຸນ ສົມໃຈ' });
const supLa = await post('owner', '/suppliers', { name: 'ວຽງຈັນ ອໍໂຕ້ ຊັບພລາຍ (ຕົວຢ່າງ)', currency: 'LAK', country: 'Laos', phone: '021 000 000' });
const supUs = await post('owner', '/suppliers', { name: 'Global 4x4 Trading (sample)', currency: 'USD', country: 'China' });
const mfg = await post('owner', '/manufacturers', { name: 'TrailMax', country: 'Thailand' });

const master = (body) => post('owner', '/product-masters', body);
const wheel = await master({ name: 'ລໍ້ແມັກ TrailMax TX-6', category_id: cat('WHL'), description: 'ລໍ້ແມັກອະລູມີນຽມ ສຳລັບລົດກະບະ',
  variants: [
    { variant_name: '17x8.5 6x139.7 ດຳດ້ານ', unit: 'ວົງ', price_retail: 650000, price_dealer: 590000, min_stock: 4, warranty_months: 12, specs: { diameter: '17', pcd: '6x139.7' }, part_numbers: [{ manufacturer_id: mfg.id, type: 'MPN', part_no: 'TX6-1785-MB' }],
      suppliers: [{ supplier_id: supTh.id, supplier_sku: 'SO-TX6-17', is_preferred: true }] },
    { variant_name: '18x9 6x139.7 ເທົາ', unit: 'ວົງ', price_retail: 720000, price_dealer: 660000, min_stock: 4, warranty_months: 12, specs: { diameter: '18', pcd: '6x139.7' }, part_numbers: [{ manufacturer_id: mfg.id, type: 'MPN', part_no: 'TX6-1890-GR' }] },
  ] });
const tire = await master({ name: 'ຢາງ MudGrip A/T', category_id: cat('TYR'),
  variants: [
    { variant_name: '265/65R17', unit: 'ເສັ້ນ', price_retail: 420000, min_stock: 4, warranty_months: 24, specs: { size: '265/65R17' } },
    { variant_name: '265/70R16', unit: 'ເສັ້ນ', price_retail: 390000, min_stock: 4, warranty_months: 24, specs: { size: '265/70R16' } },
  ] });
const led = await master({ name: 'ໄຟ LED Light Bar', category_id: cat('LED'),
  variants: [
    { variant_name: '20 ນິ້ວ 120W', unit: 'ອັນ', price_retail: 280000, min_stock: 3, warranty_months: 6 },
    { variant_name: '32 ນິ້ວ 180W', unit: 'ອັນ', price_retail: 450000, min_stock: 2, warranty_months: 6 },
  ] });
const shock = await master({ name: 'ໂຊ້ກອັບ Profile 2" Nitro', category_id: cat('SUS'),
  variants: [
    { variant_name: 'ໜ້າ Hilux Revo', unit: 'ຕົ້ນ', price_retail: 380000, min_stock: 2, warranty_months: 12 },
    { variant_name: 'ຫຼັງ Hilux Revo', unit: 'ຕົ້ນ', price_retail: 340000, min_stock: 2, warranty_months: 12 },
  ] });
const pads = await master({ name: 'ຜ້າເບກໜ້າ Ceramic', category_id: cat('BRK'), variants: [{ variant_name: 'Hilux / Ranger', unit: 'ຊຸດ', price_retail: 95000, min_stock: 5 }] });
const cam = await master({ name: 'ກ້ອງໜ້າລົດ 4K WiFi', category_id: cat('CAM'), variants: [{ variant_name: 'ໜ້າ+ຫຼັງ', unit: 'ຊຸດ', price_retail: 260000, min_stock: 2, warranty_months: 12 }] });
const rack = await master({ name: 'ແຣັກຫຼັງຄາ ອະລູມີນຽມ', category_id: cat('PKP') || cat('OFR'), variants: [{ variant_name: '150x125 cm', unit: 'ຊຸດ', price_retail: 1250000, min_stock: 1 }] });
const v = (m, i = 0) => m.variants[i];

// customers + vehicles (fictional)
const custs = [];
for (const [name, phone, type, price_level] of [
  ['ທ້າວ ສົມສັກ ວົງໄຊ', '020 5555 0101', 'general', 'retail'],
  ['ນາງ ມະນີວັນ ສີສຸວັນ', '020 5555 0102', 'general', 'retail'],
  ['ທ້າວ ບຸນມີ ພົມມະຈັນ', '020 5555 0103', 'general', 'retail'],
  ['ອູ່ ເພື່ອນຊ່າງ ອໍໂຕ້ (ຕົວຢ່າງ)', '020 5555 0104', 'garage', 'dealer'],
  ['ທ້າວ ວິໄລ ແສງອາລຸນ', '020 5555 0105', 'general', 'retail'],
// ระดับราคา dealer ต้องมีสิทธิ์อนุมัติราคา (SEC) → ผู้จัดการสร้างลูกค้า
]) custs.push(await post('manager', '/customers', { name, phone, type, price_level }));
const cars = [];
for (const [ci, brand, model, year, plate] of [
  [0, 'Toyota', 'Hilux Revo', 2021, 'ກທ 1234'], [1, 'Ford', 'Ranger', 2022, 'ກຂ 5678'], [2, 'Isuzu', 'D-Max', 2020, 'ນວ 2468'],
  [3, 'Mitsubishi', 'Triton', 2019, 'ຂກ 1357'], [4, 'Toyota', 'Fortuner', 2023, 'ກງ 8080'], [0, 'Toyota', 'Hilux Vigo', 2014, 'ກທ 4321'],
]) cars.push(await post('sales', '/vehicles', { customer_id: custs[ci].id, brand, model, year, plate }));

// ---------- purchasing ----------
const po1 = await post('manager', '/purchase-orders', { supplier_id: supTh.id, note: 'ສັ່ງເຕີມສາງ (ຕົວຢ່າງ)', items: [
  { product_id: v(wheel).id, qty: 8, unit_price: '3800' }, { product_id: v(wheel, 1).id, qty: 4, unit_price: '4300' },
  { product_id: v(tire).id, qty: 8, unit_price: '2600' }, { product_id: v(tire, 1).id, qty: 4, unit_price: '2400' },
  { product_id: v(led).id, qty: 6, unit_price: '1500' }, { product_id: v(led, 1).id, qty: 3, unit_price: '2500' },
  { product_id: v(shock).id, qty: 4, unit_price: '2200' }, { product_id: v(shock, 1).id, qty: 4, unit_price: '1900' },
  { product_id: v(pads).id, qty: 10, unit_price: '520' }, { product_id: v(cam).id, qty: 4, unit_price: '1450' },
  { product_id: v(rack).id, qty: 2, unit_price: '7200' },
] });
await post('warehouse', `/purchase-orders/${po1.id}/receive`, { items: po1.items.map((it) => ({ po_item_id: it.id, qty: it.qty, lot_code: it.product_id === v(tire).id ? 'DOT 3826' : undefined })) });
const thbAcc = accounts.find((a) => a.currency === 'THB' && a.type !== 'cash') || accounts.find((a) => a.currency === 'THB');
await post('accountant', `/purchase-orders/${po1.id}/pay`, { amount: String(Number(po1.total_amount)), method: 'transfer', account_id: thbAcc.id }).catch((e) => console.warn('pay po1:', e.message));
const po2 = await post('manager', '/purchase-orders', { supplier_id: supUs.id, items: [{ product_id: v(led).id, qty: 10, unit_price: '42' }, { product_id: v(cam).id, qty: 6, unit_price: '40' }] });
await post('warehouse', `/purchase-orders/${po2.id}/receive`, { items: [{ po_item_id: po2.items[0].id, qty: 6 }] });
await post('manager', '/purchase-orders', { supplier_id: supLa.id, items: [{ product_id: v(pads).id, qty: 10, unit_price: '300000' }] });

// ใบขอราคา 2 supplier + ใบเสนอราคา 1 ใบ
const rfq = await post('manager', '/rfqs', { supplier_ids: [supTh.id, supLa.id], items: [{ product_id: v(tire).id, qty: 8 }, { product_id: v(pads).id, qty: 10 }] });
await post('manager', `/rfqs/${rfq.id}/quotes`, { supplier_id: supTh.id, currency: 'THB', items: [{ rfq_item_id: rfq.items[0].id, qty: 8, unit_price: '2550' }, { rfq_item_id: rfq.items[1].id, qty: 10, unit_price: '510' }] });

// ---------- sales ----------
const sale = (items, payments, extra = {}) => post('sales', '/sales-orders', { items, deliver_now: true, payments, ...extra });
const P = (variant, qty = 1, extra = {}) => ({ item_type: 'product', product_id: variant.id, qty, ...extra });
await sale([P(v(led)), P(v(pads))], cash('THB', 4000), { customer_id: custs[0].id, change_currency: 'THB' });
await sale([P(v(cam))], cash('LAK', 1650000), { customer_id: custs[1].id });
await sale([P(v(tire), 4)], [{ method: 'transfer', currency: 'THB', amount: '16800', received: true }], { customer_id: custs[2].id });
await sale([P(v(pads), 2)], cash('THB', 2000), { change_currency: 'THB' });
await sale([P(v(wheel), 4)], [{ method: 'cash', currency: 'THB', amount: '20000' }, { method: 'transfer', currency: 'LAK', amount: '3720000', received: true }], { customer_id: custs[3].id });
await sale([P(v(led, 1))], cash('USD', 140), { customer_id: custs[4].id, change_currency: 'THB' });

// pre-order (rack is short) with deposit
const pre = await post('sales', '/sales-orders', { customer_id: custs[4].id, items: [P(v(rack), 3)] });
await post('sales', `/sales-orders/${pre.id}/pay`, { lines: cash('THB', 10000) });
await post('sales', `/sales-orders/${pre.id}/contacts`, { note: 'ໂທແຈ້ງລູກຄ້າ ຂອງຈະມາອາທິດໜ້າ' }).catch(() => {});
// quotation
await post('sales', '/quotations', { customer_id: custs[1].id, items: [P(v(shock), 2), P(v(shock, 1), 2)], note: 'ໃບສະເໜີລາຄາໂຊ້ກ 4 ຕົ້ນ' });

// ---------- installation job ----------
const services = (await get('owner', '/services')).rows;
const svc = (code) => services.find((s) => s.code === code);
await put('manager', `/services/${svc('SV-WHEEL').id}`, { price: 50000, warranty_days: 30 });
await put('manager', `/services/${svc('SV-LIGHT').id}`, { price: 40000, warranty_days: 30 });
const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const job1 = await post('sales', '/jobs', { scheduled_at: `${today}T10:00:00+07:00`, technician_ids: [uid('technician')],
  order: { customer_id: custs[0].id, vehicle_id: cars[0].id, items: [{ item_type: 'service', service_id: svc('SV-LIGHT').id, qty: 1 }, P(v(led, 1))] } });
await post('technician', `/jobs/${job1.id}/start`);
await post('technician', `/jobs/${job1.id}/complete`, {}).catch((e) => console.warn('complete job1:', e.message));
await post('sales', '/jobs', { scheduled_at: `${today}T15:00:00+07:00`, technician_ids: [uid('technician2')],
  order: { customer_id: custs[2].id, vehicle_id: cars[2].id, items: [{ item_type: 'service', service_id: svc('SV-WHEEL').id, qty: 1 }, P(v(wheel, 1), 4)] } });

// ---------- repair jobs (R-1 … R-5) ----------
const systems = (await get('sales', '/repair-systems?active=1')).rows;
const sys = (en) => systems.find((s) => s.name_en === en)?.id;
const svcBrake = await post('owner', '/services', { name: 'ປ່ຽນຜ້າເບກໜ້າ', name_th: 'เปลี่ยนผ้าเบรกหน้า', name_en: 'Front brake pad replacement', price: 30000, pricing: 'flat', warranty_days: 30, warranty_km: 1000 });
const svcDiag = await post('owner', '/services', { name: 'ກວດວິເຄາະໄຟຟ້າ', name_th: 'ตรวจวิเคราะห์ระบบไฟ', name_en: 'Electrical diagnosis', price: 0, pricing: 'hourly', hourly_rate_thb: 40000, is_diagnosis: true }).catch(() => null);
const svcSusp = await post('owner', '/services', { name: 'ປ່ຽນໂຊ້ກອັບ', name_th: 'เปลี่ยนโช้คอัพ', name_en: 'Shock absorber replacement', price: 80000, pricing: 'flat', warranty_days: 90, warranty_km: 5000 });
await post('owner', '/deposit-rules', { min_total_thb: 500000, percent: 30 }).catch(() => {});
const newRepair = (car, cust, symptom, system, extra = {}) => post('sales', '/repairs', { customer_id: cust.id, vehicle_id: car.id, odometer_in: 60000 + car.id * 1371, symptom, fuel_level: 2, system_ids: system ? [system] : [], technician_ids: [uid('technician')], ...extra });

// R-a: just checked in → inspection in progress
const rA = await newRepair(cars[1], custs[1], 'ເບກມີສຽງດັງ ເວລາເບກແຮງ', sys('Brakes'), { belongings: 'ກ້ອງໜ້າລົດ' });
let j = await post('technician', `/jobs/${rA.id}/checks`, { kind: 'inspection' });
const ins = j.checks.find((c) => c.kind === 'inspection');
await put('technician', `/job-checks/${ins.id}`, { odometer: rA.odometer_in, results: ins.results.slice(0, 8).map((r, i) => ({ id: r.id, status: i === 2 ? 'critical' : i === 5 ? 'watch' : 'good' })) });

// R-b: awaiting approval with estimate
const rB = await newRepair(cars[3], custs[3], 'ຊ່ວງລ່າງມີສຽງ ລົດໂຍກ', sys('Suspension'));
await post('manager', `/jobs/${rB.id}/estimate-lines`, { line_type: 'labor', service_id: svcSusp.id });
await post('manager', `/jobs/${rB.id}/estimate-lines`, { line_type: 'part', product_id: v(shock).id, qty: 2 });
await post('manager', `/jobs/${rB.id}/estimate-lines`, { line_type: 'part', product_id: v(shock, 1).id, qty: 2 });
// C79: ต้องมีรายการรอคำตอบก่อน จึงไปขั้นรอลูกค้าอนุมัติได้
await post('technician', `/jobs/${rB.id}/repair-status`, { status: 'awaiting_approval' });

// R-c: approved, deposit paid, repairing, part issued
const rC = await newRepair(cars[0], custs[0], 'ຜ້າເບກໝົດ ໄຟເຕືອນເບກຂຶ້ນ', sys('Brakes'));
await post('manager', `/jobs/${rC.id}/estimate-lines`, { line_type: 'labor', service_id: svcBrake.id });
j = await post('manager', `/jobs/${rC.id}/estimate-lines`, { line_type: 'part', product_id: v(pads).id, qty: 1 });
j = await post('manager', `/jobs/${rC.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: j.estimate_lines.filter((x) => x.status === 'pending').map((x) => x.id) });
await post('technician', `/jobs/${rC.id}/repair-status`, { status: 'repairing' }).catch(async () => {
  await post('manager', `/jobs/${rC.id}/deposit-waiver`, { reason: 'ລູກຄ້າປະຈຳ' });
  await post('technician', `/jobs/${rC.id}/repair-status`, { status: 'repairing' });
});
const padLine = j.estimate_lines.find((x) => x.line_type === 'part');
await post('technician', `/jobs/${rC.id}/part-issues`, { estimate_line_id: padLine.id, qty: 1 });

// R-d: closed + handed over (QC passed)
const rD = await newRepair(cars[4], custs[4], 'ປ່ຽນຜ້າເບກ ຕາມໄລຍະ', sys('Brakes'));
await post('manager', `/jobs/${rD.id}/estimate-lines`, { line_type: 'labor', service_id: svcBrake.id });
j = await post('manager', `/jobs/${rD.id}/estimate-lines`, { line_type: 'part', product_id: v(pads).id, qty: 1 });
j = await post('manager', `/jobs/${rD.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: j.estimate_lines.filter((x) => x.status === 'pending').map((x) => x.id) });
await post('technician', `/jobs/${rD.id}/repair-status`, { status: 'repairing' }).catch(async () => {
  await post('manager', `/jobs/${rD.id}/deposit-waiver`, { reason: 'ລູກຄ້າປະຈຳ' });
  await post('technician', `/jobs/${rD.id}/repair-status`, { status: 'repairing' });
});
const pl = j.estimate_lines.find((x) => x.line_type === 'part');
await post('technician', `/jobs/${rD.id}/part-issues`, { estimate_line_id: pl.id, qty: 1 });
try {
  j = await post('manager', `/jobs/${rD.id}/checks`, { kind: 'qc' });
  const qc = j.checks.find((c) => c.kind === 'qc' && c.status === 'draft');
  await put('manager', `/job-checks/${qc.id}`, { results: qc.results.map((r) => ({ id: r.id, status: 'pass' })) });
  await post('manager', `/job-checks/${qc.id}/finish`, {});
} catch (e) { console.warn('qc:', e.message); }
j = await post('manager', `/jobs/${rD.id}/repair-close`, { lines: [{ id: pl.id, used_qty: 1 }] });
const order = await get('owner', `/sales-orders/${j.order_id}`);
await post('sales', `/jobs/${rD.id}/handover`, { payments: cash('THB', (order.total_thb - order.paid_thb) / 100), odometer_out: rD.odometer_in + 3, client_ref: `docs-${Date.now()}` });

// R-e: diagnosis fee offered, car returned without repair
const rE = await newRepair(cars[5], custs[0], 'ໄຟໜ້າປັດກະພິບ ບາງຄັ້ງສະຕາດບໍ່ຕິດ', sys('Electrical'));
if (svcDiag) await post('manager', `/jobs/${rE.id}/estimate-lines`, { line_type: 'labor', service_id: svcDiag.id, qty: 1 }).catch(() => {});

// R-f: technician work screen — one task done with hours, one running, one to do, a part to take, a problem reported (C81–C83)
const work = async (id, line, action) => post('technician', `/jobs/${id}/work`, { action, estimate_line_id: line.id });
async function approvedRepair(car, cust, symptom, system, lines) {
  const r = await newRepair(car, cust, symptom, system);
  let x;
  for (const l of lines) x = await post('manager', `/jobs/${r.id}/estimate-lines`, l);
  await post('manager', `/jobs/${r.id}/estimate-approvals`, { channel: 'in_store', customer_confirmed: true, approved_ids: x.estimate_lines.map((l) => l.id) });
  await post('manager', `/jobs/${r.id}/deposit-waiver`, { reason: 'ລູກຄ້າປະຈຳ' }).catch(() => {});
  await post('technician', `/jobs/${r.id}/repair-status`, { status: 'repairing' });
  return { id: r.id, labor: x.estimate_lines.filter((l) => l.line_type === 'labor'), parts: x.estimate_lines.filter((l) => l.line_type === 'part') };
}
const labor = (description, unit_price_thb) => ({ line_type: 'labor', description, qty: 1, unit_price_thb });
const rG = await approvedRepair(cars[4], custs[4], 'ພວງມາໄລສັ່ນ ເວລາແລ່ນໄວ', sys('Suspension'), [labor('ປ່ຽນລູກໝາກປີກນົກ', 60000), labor('ຕັ້ງສູນລໍ້', 30000)]);
for (const l of rG.labor) { await work(rG.id, l, 'start'); await work(rG.id, l, 'done'); }
const rF = await approvedRepair(cars[2], custs[2], 'ໂຊ້ກໜ້າຮົ່ວ ລົດໂຍກ', sys('Suspension'), [labor('ຖອດລໍ້ ແລະ ກວດຊ່ວງລ່າງ', 20000), labor('ປ່ຽນໂຊ້ກໜ້າ', 80000), labor('ຕັ້ງສູນລໍ້', 30000), { line_type: 'part', product_id: v(shock).id, qty: 2 }]);
await work(rF.id, rF.labor[0], 'start'); await work(rF.id, rF.labor[0], 'done');
await post('technician', `/jobs/${rF.id}/notes`, { kind: 'hours', estimate_line_id: rF.labor[0].id, hours: '0.5' });
const problems = (await get('technician', '/repair-problems?active=1&limit=500')).rows.filter((p) => p.kind === 'problem' && p.repair_system_id === sys('Suspension'));
await post('technician', `/jobs/${rF.id}/notes`, { kind: 'finding', repair_system_id: sys('Suspension'), problem_ids: [problems[1].id], severity: 'normal', advice: 'monitor' });
await work(rF.id, rF.labor[1], 'start');

// ---------- stock + finance ----------
const wh = (await get('owner', '/warehouses')).rows[0];
await post('warehouse', '/stock/adjustments', { type: 'damage', warehouse_id: wh.id, items: [{ product_id: v(led).id, qty: 1, reason: 'ກ່ອງແຕກ ໄຟບໍ່ຕິດ' }] });
const fcat = (await get('accountant', '/finance-categories')).rows;
const fc = (en) => fcat.find((c) => c.name_en === en).id;
await post('accountant', '/finance/entries', { category_id: fc('Rent'), currency: 'LAK', amount: 4500000, note: 'ຄ່າເຊົ່າຮ້ານ' });
await post('accountant', '/finance/entries', { category_id: fc('Utilities'), currency: 'LAK', amount: 850000, note: 'ຄ່າໄຟຟ້າ' });
await post('accountant', '/finance/entries', { category_id: fc('Transport'), currency: 'THB', amount: 1200, note: 'ຄ່າຂົນສົ່ງສິນຄ້າ' });
const cashThb = accounts.find((a) => a.currency === 'THB' && a.type === 'cash');
if (cashThb && thbAcc && cashThb.id !== thbAcc.id) await post('accountant', '/finance/transfers', { from_account_id: cashThb.id, to_account_id: thbAcc.id, from_amount: '10000', note: 'ຝາກເງິນເຂົ້າທະນາຄານ', client_ref: `docs-tf-${Date.now()}` });

console.log('demo data ready on', health.db);
