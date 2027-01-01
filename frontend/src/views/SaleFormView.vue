<script setup>
// ฟอร์มเดียวใช้ 3 งาน: mode = order (ขาย/สั่งจอง), quotation (ใบเสนอราคา), job (ใบงานบริการ)
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { useRouter, useRoute, onBeforeRouteLeave } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { withZeroConfirm, noPrice } from '../utils/zeroPrice';
import { useApp } from '../stores/app';
import { thb, today, date, locName, fromLocalInput, newRef } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import MoneyInput from '../components/MoneyInput.vue';
import CustomerQuickAdd from '../components/CustomerQuickAdd.vue';
import VehicleDialog from '../components/VehicleDialog.vue';
import { askAddCar } from '../utils/customerFields';
import PaymentLines from '../components/PaymentLines.vue';
import { payCurrency } from '../utils/changePlan';
import D from '../utils/decimal';
import DateField from '../components/DateField.vue';

const props = defineProps({ mode: { type: String, default: 'order' } });
const app = useApp();
const router = useRouter();
const route = useRoute();
const { t, locale } = useI18n();
const canOverride = app.can('sales.price_override');
const canPay = app.can('sales.pay');

// ----- ลูกค้า / รถ -----
const customers = ref([]);
const customer = ref(null);
const custQ = ref(''); // คำที่พิมพ์ค้นลูกค้าล่าสุด (ใช้เติมในฟอร์มลูกค้าใหม่)
const quickCust = ref(false);
const canAddCust = app.can('customers.manage');
// ลูกค้าใหม่ → ถามว่าจะเพิ่มรถเลยไหม (C67) → เพิ่มแล้วเลือกรถนั้นให้
async function onCustCreated(c) {
  customers.value = [c, ...customers.value]; customer.value = c;
  if (await askAddCar(app, t, c.name)) carDlg.value = true;
}
const carDlg = ref(false);
function onCarSaved(v) { vehicles.value = [...vehicles.value.filter((x) => x.id !== v.id), v]; vehicleId.value = v.id; }
const vehicles = ref([]);
const vehicleId = ref(null);
let pendingVehicle = null; // รถจากร่างบิล รอเลือกหลังโหลดรถของลูกค้า
let custTimer;
async function searchCustomers(q) {
  clearTimeout(custTimer);
  custTimer = setTimeout(async () => {
    try { customers.value = (await api.get('/customers', { q, active: 1, limit: 30 })).rows; } catch (e) { app.fail(e); }
  }, 250);
}
watch(customer, async (c) => {
  vehicleId.value = null; vehicles.value = [];
  if (c) {
    try { vehicles.value = (await api.get('/vehicles', { customer_id: c.id, limit: 100 })).rows; } catch (e) { app.fail(e); }
    if (pendingVehicle && vehicles.value.some((v) => v.id === pendingVehicle)) vehicleId.value = pendingVehicle;
    else if (vehicles.value.length === 1) vehicleId.value = vehicles.value[0].id;
    pendingVehicle = null;
  } else if (term.value !== 'cash') term.value = 'cash';
  // ราคาเปลี่ยนตามระดับลูกค้า (เฉพาะรายการที่ยังไม่ถูกแก้ราคาเอง)
  for (const it of items.value) if (it.item_type === 'product' && !it.touched) it.unit_price_thb = priceOf(it.product);
});
const level = computed(() => customer.value?.price_level || 'retail');
const priceOf = (p) => p[`price_${level.value}`] || p.price_retail;

// ----- ค้นสินค้า / บริการ -----
const q = ref('');
const found = ref([]);
const searching = ref(false);
const services = ref([]);
let prodTimer;
async function searchProducts(exactBarcode = false) {
  searching.value = true;
  try {
    const rows = (await api.get('/products', { q: q.value, active: 1, limit: 12 })).rows;
    const hit = exactBarcode && rows.find((r) => r.barcode === q.value.trim() || r.sku === q.value.trim());
    if (hit) { addProduct(hit); q.value = ''; found.value = []; } else found.value = rows;
  } catch (e) { app.fail(e); } finally { searching.value = false; }
}
watch(q, (v) => {
  clearTimeout(prodTimer);
  if (!v) { found.value = []; return; }
  prodTimer = setTimeout(() => searchProducts(false), 250);
});

// ----- รายการ -----
const items = ref([]);
function addProduct(p) {
  const ex = items.value.find((i) => i.item_type === 'product' && i.product_id === p.id);
  if (ex) { ex.qty += 1; return; }
  items.value.push({ item_type: 'product', product_id: p.id, product: p, description: p.name, sku: p.sku, stock: p.stock_qty, qty: 1, unit_price_thb: priceOf(p), list: priceOf(p), discount_thb: 0, touched: false });
}
function addService(s) {
  if (!s) return;
  items.value.push({ item_type: 'service', service_id: s.id, description: locName(s, locale.value), qty: 1, unit_price_thb: s.price, list: s.price, discount_thb: 0, touched: false });
}
const pickService = ref(null);
watch(pickService, (s) => { if (s) { addService(s); pickService.value = null; } });

const lineTotal = (i) => (i.qty || 0) * (i.unit_price_thb || 0) - (i.discount_thb || 0);
const subtotal = computed(() => items.value.reduce((a, i) => a + lineTotal(i), 0));
const discount = ref(0);
const total = computed(() => subtotal.value - (discount.value || 0));
const vat = computed(() => (app.settings.vat_enabled ? Math.round((total.value * app.settings.vat_rate) / (100 + app.settings.vat_rate)) : 0));
const shortItems = computed(() => items.value.filter((i) => i.item_type === 'product' && i.qty > i.stock));

// ----- เงื่อนไขการขาย -----
const orderDate = ref(today());
const channel = ref('store');
const term = ref('cash');
const note = ref('');
// ร้านไม่ขายติดหนี้ (D16): หน้านี้ใช้ทำบิลสั่งจอง → เริ่มที่ "ยังไม่ส่งของ" (ขายส่งทันทีใช้ POS) · เปิดขายติดหนี้ = เริ่มที่ส่งทันทีแบบเดิม
const deliverNow = ref(props.mode === 'order' && !!app.settings.credit_enabled);
const payments = ref([]);
const validUntil = ref('');
const scheduledAt = ref('');
const technicianIds = ref([]);
const technicians = ref([]);
const installments = ref([]);
const instCount = ref(3);

function buildInstallments() {
  const n = Math.max(1, Math.min(36, instCount.value || 1));
  const base = Math.floor(total.value / n);
  const rows = [];
  for (let k = 0; k < n; k += 1) {
    const d = new Date(`${orderDate.value}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + k);
    rows.push({ due_date: d.toISOString().slice(0, 10), amount_thb: k === n - 1 ? total.value - base * (n - 1) : base });
  }
  installments.value = rows;
}
watch([term, total], () => { if (term.value === 'installment') buildInstallments(); });
const instSum = computed(() => installments.value.reduce((a, r) => a + (r.amount_thb || 0), 0));

onMounted(async () => {
  try {
    searchCustomers('');
    services.value = (await api.get('/services', { active: 1, limit: 200 })).rows;
    if (props.mode === 'job') technicians.value = await api.get('/staff', { role: 'technician' });
    if (copyFrom) await loadCopy();
  } catch (e) { app.fail(e); }
});

// ----- คัดลอกใบเสนอราคาเดิมเป็นใบใหม่ (?copy=<id>, ข้อสมมติ C59) -----
// ลูกค้า/รถ/รายการ/จำนวน/หมายเหตุ ตามใบเดิม · ราคาและสต็อกเป็นปัจจุบัน (ราคาตามระดับลูกค้า) · ส่วนลดคัดลอกเฉพาะผู้มีสิทธิ์ลดราคา
// สินค้า/บริการที่ปิดใช้งานหรือไม่พบ ไม่คัดลอก และแจ้งชื่อให้เห็น · วันที่ = วันนี้, ใช้ได้ถึง = ว่าง · บันทึกเป็นใบใหม่เลขใหม่ ใบเดิมไม่เปลี่ยน
const copyFrom = props.mode === 'quotation' && /^\d+$/.test(String(route.query.copy || '')) ? Number(route.query.copy) : null;
const copyInfo = ref(null);
async function loadCopy() {
  const src = await api.get(`/quotations/${copyFrom}`);
  if (src.customer) {
    pendingVehicle = src.vehicle_id || null;
    customer.value = src.customer;
    customers.value = [src.customer, ...customers.value.filter((c) => c.id !== src.customer.id)];
  }
  const rows = []; const skipped = []; let changed = 0;
  for (const it of src.items || []) {
    if (it.item_type === 'product') {
      const p = await api.get(`/products/${it.product_id}`).catch((e) => { if (e?.status === 404) return null; throw e; });
      if (!p || !p.is_active) { skipped.push(it.description); continue; }
      const price = priceOf(p);
      if (price !== it.unit_price_thb) changed += 1;
      rows.push({ item_type: 'product', product_id: p.id, product: p, description: p.name, sku: p.sku, stock: p.stock_qty, qty: Number(it.qty), unit_price_thb: price, list: price, discount_thb: canOverride ? it.discount_thb || 0 : 0, touched: false });
    } else {
      const sv = services.value.find((x) => x.id === it.service_id);
      if (!sv) { skipped.push(it.description); continue; }
      if (sv.price !== it.unit_price_thb) changed += 1;
      rows.push({ item_type: 'service', service_id: sv.id, description: locName(sv, locale.value), qty: Number(it.qty), unit_price_thb: sv.price, list: sv.price, discount_thb: canOverride ? it.discount_thb || 0 : 0, touched: false });
    }
  }
  items.value = rows;
  discount.value = canOverride ? src.discount_thb || 0 : 0;
  note.value = src.note || '';
  copyInfo.value = { number: src.number, changed, skipped };
  if (rows.length) step.value = 2;
}

// ----- ใบงานติดตั้ง: เตือนเมื่อรถคันนี้มีใบงานติดตั้งที่ยังไม่เสร็จ (ข้อสมมติ C60 — เตือน ไม่ห้าม: งานคนละบิลทำพร้อมกันได้) -----
const openJobs = ref([]);
watch(vehicleId, async (v) => {
  openJobs.value = [];
  if (props.mode !== 'job' || !v) return;
  try {
    const rows = (await api.get('/jobs', { job_type: 'install', vehicle_id: v, limit: 50 })).rows;
    if (vehicleId.value === v) openJobs.value = rows.filter((j) => ['scheduled', 'in_progress'].includes(j.status));
  } catch (e) { app.fail(e); }
});
const openJobNos = computed(() => openJobs.value.map((j) => j.number).join(', '));

// ----- บันทึก -----
const busy = ref(false);
// กฎ D19: บิลสั่งจอง (มีสินค้า ยังไม่ส่ง) ต้องมีลูกค้าที่มีเบอร์ ไว้โทรแจ้งมารับของ
const needPhone = computed(() => props.mode === 'order' && !deliverNow.value && items.value.some((i) => i.item_type === 'product'));
const custNoPhone = computed(() => needPhone.value && !!customer.value && !String(customer.value.phone || '').trim());
const phoneFix = ref({ v: '', busy: false });
async function savePhone() {
  const c = customer.value; const v = phoneFix.value.v.trim();
  if (!c || !v) return;
  phoneFix.value.busy = true;
  try {
    const u = await api.put(`/customers/${c.id}`, { name: c.name, phone: v, type: c.type, price_level: c.price_level });
    customer.value = { ...c, ...u }; customers.value = customers.value.map((x) => (x.id === c.id ? customer.value : x));
    phoneFix.value.v = ''; app.ok();
  } catch (e) { app.fail(e); } finally { phoneFix.value.busy = false; }
}
const problems = computed(() => {
  const p = [];
  if (!items.value.length) p.push(t('sale.needItems'));
  if (needPhone.value && !customer.value) p.push(t('sale.needCustomer'));
  if (custNoPhone.value) p.push(t('sale.needPhone'));
  if (items.value.some((i) => !i.qty || i.qty < 1)) p.push(t('sale.badQty'));
  if (total.value < 0) p.push(t('sale.badDiscount'));
  if (term.value === 'installment' && instSum.value !== total.value) p.push(t('sale.instMismatch', { a: thb(instSum.value), b: thb(total.value) }));
  if (props.mode === 'order' && deliverNow.value && shortItems.value.length) p.push(t('sale.shortStock'));
  return p;
});

function payload(extra = {}) {
  return {
    customer_id: customer.value?.id || null, vehicle_id: vehicleId.value, order_date: orderDate.value, channel: channel.value,
    payment_term: term.value, discount_thb: discount.value || 0, note: note.value || null,
    items: items.value.map((i) => ({
      item_type: i.item_type, product_id: i.product_id, service_id: i.service_id, description: i.description, qty: i.qty,
      // ส่งราคาเฉพาะเมื่อผู้ใช้แก้เอง ไม่งั้นให้ server ใช้ราคาตามระดับลูกค้า
      ...(i.touched ? { unit_price_thb: i.unit_price_thb || 0 } : {}), discount_thb: i.discount_thb || 0,
    })),
    ...(term.value === 'installment' ? { installments: installments.value } : {}),
    ...extra,
  };
}

const clientRef = newRef(); // กันบันทึกบิล/รับเงินซ้ำเมื่อกดซ้ำ/เน็ตหลุด (กฎ E9) — ส่งทุกครั้ง แม้ไม่มีมัดจำ (audit MED-2)
async function save(approve = false) {
  if (problems.value.length) return;
  busy.value = true;
  try {
    if (props.mode === 'quotation') {
      const body = payload();
      const r = await withZeroConfirm(app, t, (z) => api.post('/quotations', { ...body, ...z, quote_date: orderDate.value, valid_until: validUntil.value || null }));
      if (!r) return;
      app.ok();
      clearDraft();
      router.push({ name: 'quotations', query: { open: r.id } });
    } else if (props.mode === 'job') {
      if (openJobs.value.length && !(await app.confirm(t('job.openDupTitle'), t('job.openDupText', { n: openJobNos.value })))) return;
      const r = await withZeroConfirm(app, t, (z) => api.post('/jobs', { scheduled_at: fromLocalInput(scheduledAt.value), technician_ids: technicianIds.value, note: note.value || null, order: payload(z) }));
      if (!r) return;
      app.ok();
      clearDraft();
      router.push({ name: 'job', params: { id: r.id } });
    } else {
      const pays = payments.value.filter((l) => l.amount);
      // บิลสั่งจองไม่รับมัดจำได้ แต่ถามก่อน (D55)
      if (!deliverNow.value && !pays.length && canPay && total.value > 0
        && !(await app.confirm(t('pay.noDepositTitle'), t('pay.noDepositText', { a: thb(total.value) }), false, { ok: t('pay.noDepositOk'), cancel: t('pay.noDepositBack') }))) return;
      const r = await withZeroConfirm(app, t, (z) => api.post('/sales-orders', payload({ deliver_now: deliverNow.value, payments: pays, approve_credit: approve, change_currency: payCurrency(pays), client_ref: clientRef, ...z })));
      if (!r) return;
      app.ok();
      clearDraft();
      router.push({ name: 'order', params: { id: r.id } });
    }
  } catch (e) {
    if (e.code === 'CREDIT_LIMIT_EXCEEDED' && app.can('sales.approve_credit') && !approve) {
      busy.value = false;
      const d = e.details || {};
      if (await app.confirm(t('sale.creditOverTitle'), t('sale.creditOverText', { a: thb(d.exposure), b: thb(d.credit_limit) }))) return save(true);
      return;
    }
    app.fail(e);
  } finally { busy.value = false; }
}

// กฎ D16: ร้านปิดขายติดหนี้ → หน้านี้เป็น "สั่งจอง / มัดจำ" อย่างเดียว
const credit = computed(() => !!app.settings.credit_enabled);
const title = computed(() => t({ order: credit.value ? 'sale.newOrder' : 'sale.newPreorder', quotation: 'sale.newQuotation', job: 'sale.newJob' }[props.mode]));
// มัดจำตอนสั่งจอง: ปุ่มลัด % ของยอดบิล (ปัดขึ้นเป็นบาทเต็ม) — ใช้เป็นยอดที่ต้องรับในช่องรับเงิน
const DEPOSIT_PCTS = [20, 30, 50, 100];
// มัดจำไม่บังคับ (D55): ยังไม่เลือก % = ยังไม่มีมัดจำ · กด % = ใส่เงินสดตามยอดนั้นให้ (เปลี่ยนเป็นโอน/สกุลอื่นได้)
const depositPct = ref(null);
const depositOf = (pct) => (pct >= 100 ? total.value : Math.min(total.value, Math.ceil((total.value * pct) / 100 / 100) * 100));
const depositDue = computed(() => (depositPct.value ? depositOf(depositPct.value) : 0));
function pickDeposit(p) {
  depositPct.value = p;
  const amount = D.fromCents(depositOf(p));
  const lines = payments.value;
  if (!lines.length) payments.value = [{ method: 'cash', currency: 'THB', amount }];
  else if (lines.length === 1 && lines[0].currency === 'THB') payments.value = [{ ...lines[0], amount }];
}
watch(total, () => { if (depositPct.value && payments.value.length === 1 && payments.value[0].currency === 'THB') pickDeposit(depositPct.value); });
const backTo = computed(() => ({ order: '/orders', quotation: '/quotations', job: '/jobs' }[props.mode]));
const custTitle = (c) => (c ? `${c.name}${c.phone ? ` · ${c.phone}` : ''}` : '');
const vehicleTitle = (v) => [v.brand, v.model, v.plate].filter(Boolean).join(' ');

// ----- ร่างบิล + กันออกจากหน้าโดยไม่ตั้งใจ (critique 2026-11-28) -----
// เหมือนร่างตะกร้า POS: เก็บในเครื่องนี้ แยกตามผู้ใช้และชนิดเอกสาร ไม่เกิน 12 ชั่วโมง · ราคา/สต็อกตรวจซ้ำที่ server ตอนบันทึก
// ไม่เก็บช่องรับเงิน (มัดจำ) — กลับมาแล้วต้องรับเงินใหม่ทุกครั้ง
const DRAFT_KEY = `tk_sale_draft_${props.mode}_${app.user?.id || 0}`;
const DRAFT_TTL = 12 * 3600e3;
let saved = false;
function clearDraft() { saved = true; try { localStorage.removeItem(DRAFT_KEY); } catch { /* ไม่มีที่เก็บ */ } }
function saveDraft() {
  if (saved) return;
  try {
    if (!items.value.length) { localStorage.removeItem(DRAFT_KEY); return; }
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      at: Date.now(), items: items.value, customer: customer.value, vehicleId: vehicleId.value, discount: discount.value, note: note.value, channel: channel.value,
    }));
  } catch { /* เครื่องไม่ให้เก็บ → ไม่มีร่าง */ }
}
watch([items, customer, vehicleId, discount, note, channel], saveDraft, { deep: true });
onMounted(() => {
  if (copyFrom) return; // คัดลอกจากใบเดิม: ไม่กู้ร่างทับ
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!d || !Array.isArray(d.items) || !d.items.length || Date.now() - d.at > DRAFT_TTL) { localStorage.removeItem(DRAFT_KEY); return; }
    if (d.customer) { pendingVehicle = d.vehicleId || null; customer.value = d.customer; customers.value = [d.customer, ...customers.value.filter((c) => c.id !== d.customer.id)]; }
    // ตั้งรายการหลังลูกค้า: watch ลูกค้าจะคิดราคาตามระดับใหม่ให้รายการที่ไม่ได้แก้ราคาเอง
    items.value = d.items; discount.value = d.discount || 0; note.value = d.note || ''; channel.value = d.channel || 'store';
    step.value = 2;
    app.ok(t('sale.draftRestored', { n: d.items.length }));
  } catch { /* ร่างเสีย → ข้าม */ }
});
// ----- ขั้นตอน (UX close-out T3): 1 ลูกค้า/รถ → 2 รายการ → 3 ตรวจ ราคา บันทึก · ข้อมูลอยู่ใน state เดียว ย้อนไปมาไม่หาย -----
// ไม่ใช้ query เก็บขั้น เพราะ router-view ผูก key กับ fullPath (เปลี่ยน query = หน้าโหลดใหม่ ข้อมูลหาย)
const step = ref(1);
const steps = computed(() => [1, 2, 3].map((n) => ({ n, label: t(`sf.s${n}`) })));
const itemProblems = computed(() => {
  const p = [];
  if (!items.value.length) p.push(t('sale.needItems'));
  if (items.value.some((i) => !i.qty || i.qty < 1)) p.push(t('sale.badQty'));
  return p;
});
const stepErr = ref(false);
const searchEl = ref(null); // ขั้น 2 เปิด → โฟกัสช่องค้น/ยิงบาร์โค้ดทันที
const custProblem = computed(() => (needPhone.value && !customer.value) || custNoPhone.value);
function focusSearch() {
  if (step.value !== 2) return;
  const a = document.activeElement; // ไม่แย่งโฟกัสถ้าผู้ใช้กำลังพิมพ์ช่องอื่นในขั้น 2 อยู่
  if (!a || a === document.body || a.closest('.step-nav') || a.closest('.steps') || a.getAttribute('role') === 'combobox') searchEl.value?.focus();
}
function go(n) {
  if (n === 3 && itemProblems.value.length) { step.value = 2; stepErr.value = true; nextTick(focusSearch); return; } // พร้อมยิงบาร์โค้ดต่อทันที
  stepErr.value = false; step.value = n;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (n === 2) nextTick(() => { for (const ms of [80, 400, 900]) setTimeout(focusSearch, ms); }); // เมนูช่องลูกค้าปิดช้า แล้วดึงโฟกัสคืน → ลองซ้ำ
}
const selVehicle = computed(() => vehicles.value.find((v) => v.id === vehicleId.value));
const custSummary = computed(() => [customer.value ? custTitle(customer.value) : t('c.walkIn'), selVehicle.value && vehicleTitle(selVehicle.value)].filter(Boolean).join(' · '));
const techNames = computed(() => technicians.value.filter((x) => technicianIds.value.includes(x.id)).map((x) => x.full_name).join(', '));

onBeforeRouteLeave(async () => {
  if (saved || !items.value.length) return true;
  return app.confirm(t('sale.leaveTitle'), t('sale.leaveText', { n: items.value.length }));
});
</script>

<template>
  <div class="page">
    <PageHeader :title="title" :subtitle="mode === 'order' ? $t(credit ? 'sale.orderWhen' : 'sale.preorderWhen') : ''" :back="backTo" />

    <v-alert v-if="copyInfo" type="info" variant="tonal" density="compact" class="mb-3" data-testid="copy-info">
      {{ $t('sale.copiedFrom', { n: copyInfo.number }) }}
      <template v-if="copyInfo.changed"> · {{ $t('sale.copyChanged', { n: copyInfo.changed }) }}</template>
      <div v-if="copyInfo.skipped.length" class="text-error">{{ $t('sale.copySkipped', { list: copyInfo.skipped.join(', ') }) }}</div>
    </v-alert>

    <v-alert v-if="openJobs.length" type="warning" variant="tonal" density="compact" class="mb-3" data-testid="open-jobs">
      {{ $t('job.openDupAlert') }}
      <router-link v-for="j in openJobs" :key="j.id" :to="`/jobs/${j.id}`" target="_blank" class="ml-2 font-weight-bold">{{ j.number }}</router-link>
    </v-alert>

    <!-- ขั้นตอน -->
    <ol class="steps" :aria-label="$t('sf.progress')">
      <li v-for="st in steps" :key="st.n">
        <button type="button" class="step" :class="{ on: step === st.n, done: step > st.n }" :aria-current="step === st.n ? 'step' : undefined" @click="go(st.n)">
          <span class="dot"><v-icon v-if="step > st.n" icon="mdi-check" size="16" /><template v-else>{{ st.n }}</template></span>
          <span class="lbl">{{ st.label }}</span>
        </button>
      </li>
    </ol>

    <!-- ขั้น 1: ลูกค้า / รถ / รายละเอียด -->
    <section v-show="step === 1" class="card card-pad s1" :aria-label="steps[0].label">
      <div class="grid2">
        <v-autocomplete
          v-model="customer" :items="customers" :item-title="custTitle" return-object clearable no-filter :label="$t('c.customer')"
          :placeholder="$t('c.walkIn')" persistent-placeholder prepend-inner-icon="mdi-account-outline" @update:search="(v) => { custQ = v || ''; searchCustomers(v); }"
        >
          <template v-if="canAddCust" #append-item>
            <v-divider />
            <v-list-item prepend-icon="mdi-account-plus-outline" class="text-primary" @click="quickCust = true">
              <v-list-item-title>{{ custQ ? $t('cust.addNamed', { q: custQ }) : $t('cust.quickAdd') }}</v-list-item-title>
            </v-list-item>
          </template>
          <template v-if="canAddCust" #no-data>
            <v-list-item prepend-icon="mdi-account-plus-outline" class="text-primary" @click="quickCust = true">
              <v-list-item-title>{{ custQ ? $t('cust.addNamed', { q: custQ }) : $t('cust.quickAdd') }}</v-list-item-title>
            </v-list-item>
          </template>
        </v-autocomplete>
        <v-select
          v-model="vehicleId" :items="vehicles" :item-title="vehicleTitle" item-value="id" clearable :label="$t('c.vehicle')" :disabled="!customer"
          :placeholder="customer ? '' : $t('sf.pickCustFirst')" persistent-placeholder
          :no-data-text="$t('sale.noVehicle')" prepend-inner-icon="mdi-car-outline"
        />
      </div>
      <CustomerQuickAdd v-model="quickCust" :seed="custQ" :phone-required="needPhone" @created="onCustCreated" />
      <VehicleDialog v-model="carDlg" :customer-id="customer?.id || null" @saved="onCarSaved" />
      <div v-if="needPhone && !customer" class="small text-warning">{{ $t('sale.needCustomer') }}</div>
      <div v-if="custNoPhone" class="d-flex ga-2 align-start">
        <v-text-field v-model="phoneFix.v" :label="$t('sale.addPhone') + ' *'" inputmode="tel" autocomplete="off" :hint="$t('sale.needPhone')" persistent-hint @keydown.enter.prevent="savePhone" />
        <v-btn variant="tonal" color="primary" :loading="phoneFix.busy" :disabled="!phoneFix.v.trim()" style="height: 40px" @click="savePhone">{{ $t('c.save') }}</v-btn>
      </div>
      <div class="grid2">
        <DateField v-model="orderDate" :label="$t('c.date')" />
        <v-select
          v-if="mode !== 'quotation'" v-model="channel" :label="$t('sale.channel')"
          :items="['store', 'phone', 'online', 'wholesale'].map((v) => ({ value: v, title: $t(`channel.${v}`) }))"
        />
        <DateField v-else v-model="validUntil" :label="$t('sale.validUntil')" />
        <template v-if="mode === 'job'">
          <DateField v-model="scheduledAt" time :label="$t('job.scheduledAt')" />
          <v-select v-model="technicianIds" :items="technicians" item-title="full_name" item-value="id" multiple chips closable-chips :label="$t('job.technicians')" />
        </template>
      </div>
      <v-textarea v-model="note" :label="$t('c.note')" rows="2" auto-grow />
    </section>

    <!-- ขั้น 2: รายการ -->
    <section v-show="step === 2" class="s2" :aria-label="steps[1].label">
      <div class="card card-pad">
        <div class="add-row">
          <div class="search-box">
            <v-text-field
              ref="searchEl" v-model="q" :placeholder="$t('sale.searchProduct')" prepend-inner-icon="mdi-barcode-scan" clearable :loading="searching"
              :aria-label="$t('sale.searchProduct')" @keydown.enter.prevent="searchProducts(true)"
            />
            <div v-if="found.length" class="results">
              <button v-for="p in found" :key="p.id" type="button" class="result" @click="addProduct(p); q = ''">
                <div>
                  <div class="font-weight-medium">{{ p.name }}</div>
                  <div class="muted small">{{ p.sku }}<template v-if="p.brand"> · {{ p.brand.name }}</template><template v-if="p.model"> · {{ p.model }}</template></div>
                </div>
                <div class="text-right">
                  <div class="num">{{ thb(priceOf(p)) }}</div>
                  <div class="small" :class="p.stock_qty > 0 ? 'muted' : 'text-warning'">{{ $t('sale.inStock', { n: p.stock_qty }) }}</div>
                </div>
              </button>
            </div>
            <div v-else-if="q && !searching" class="results"><div class="result muted">{{ $t('c.empty') }}</div></div>
          </div>
          <v-autocomplete
            v-model="pickService" :items="services" :item-title="(s) => `${locName(s, locale)}${s.is_diagnosis ? ` · ${$t('sv.diag')}` : ''}${noPrice(s) ? ` · ${$t('zp.none')}` : ''}`" return-object :label="$t('sale.addService')"
            prepend-inner-icon="mdi-wrench-outline" class="svc"
          />
        </div>
      </div>

      <div class="card">
        <v-table class="lines-tbl">
          <thead>
            <tr>
              <th style="min-width: 220px">{{ $t('c.item') }}</th>
              <th class="num" style="width: 110px">{{ $t('c.qty') }}</th>
              <th class="num" style="width: 160px">{{ $t('c.unitPrice') }}</th>
              <th v-if="canOverride" class="num" style="width: 140px">{{ $t('c.discount') }}</th>
              <th class="num" style="width: 140px">{{ $t('c.total') }}</th>
              <th style="width: 44px"><span class="sr-only">{{ $t('c.remove') }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!items.length"><td :colspan="canOverride ? 6 : 5" class="text-center muted py-8">{{ $t('sale.emptyItems') }}</td></tr>
            <tr v-for="(i, k) in items" :key="k" class="line-row">
              <td class="c-it">
                <div class="font-weight-medium">{{ i.description }}</div>
                <div class="small muted">
                  <template v-if="i.item_type === 'product'">{{ i.sku }} · <span :class="{ 'text-warning': i.qty > i.stock }">{{ $t('sale.inStock', { n: i.stock }) }}</span></template>
                  <template v-else>{{ $t('c.service') }}</template>
                </div>
              </td>
              <td class="c-q" :data-label="$t('c.qty')"><MoneyInput v-model="i.qty" :aria-label="$t('c.qty')" /></td>
              <td class="c-p" :data-label="$t('c.unitPrice')">
                <MoneyInput v-if="canOverride || i.item_type === 'service'" v-model="i.unit_price_thb" satang :aria-label="$t('c.unitPrice')" @update:model-value="i.touched = true" />
                <div v-else class="num">{{ thb(i.unit_price_thb) }}</div>
              </td>
              <td v-if="canOverride" class="c-d" :data-label="$t('c.discount')"><MoneyInput v-model="i.discount_thb" satang :aria-label="$t('c.discount')" /></td>
              <td class="c-t num font-weight-medium" :data-label="$t('c.total')">{{ thb(lineTotal(i)) }}</td>
              <td class="c-x"><v-btn icon="mdi-close" variant="text" size="small" :aria-label="`${$t('c.remove')} ${i.description}`" @click="items.splice(k, 1)" /></td>
            </tr>
          </tbody>
        </v-table>
      </div>

      <v-alert v-if="shortItems.length" type="warning" variant="tonal" density="compact">
        {{ mode === 'order' && deliverNow ? $t('sale.shortStock') : $t('sale.shortStockPreorder') }}
      </v-alert>
      <v-alert v-if="stepErr && itemProblems.length" type="error" variant="tonal" density="compact" role="alert">
        <div v-for="p in itemProblems" :key="p">{{ p }}</div>
      </v-alert>
    </section>

    <!-- ขั้น 3: ตรวจ + ราคา + มัดจำ + บันทึก -->
    <section v-if="step === 3" class="layout" :aria-label="steps[2].label">
      <div class="d-flex flex-column ga-4">
        <div class="card card-pad">
          <div class="rv-head"><span class="section-title mb-0">{{ steps[0].label }}</span><v-btn variant="text" size="small" prepend-icon="mdi-pencil-outline" @click="go(1)">{{ $t('c.edit') }}</v-btn></div>
          <dl class="rv">
            <dt>{{ $t('c.customer') }}</dt><dd>{{ custSummary }}</dd>
            <dt>{{ $t('c.date') }}</dt><dd>{{ date(orderDate) }}</dd>
            <template v-if="mode === 'quotation' && validUntil"><dt>{{ $t('sale.validUntil') }}</dt><dd>{{ date(validUntil) }}</dd></template>
            <template v-if="mode !== 'quotation'"><dt>{{ $t('sale.channel') }}</dt><dd>{{ $t(`channel.${channel}`) }}</dd></template>
            <template v-if="mode === 'job' && scheduledAt"><dt>{{ $t('job.scheduledAt') }}</dt><dd>{{ scheduledAt.replace('T', ' ') }}</dd></template>
            <template v-if="mode === 'job' && techNames"><dt>{{ $t('job.technicians') }}</dt><dd>{{ techNames }}</dd></template>
            <template v-if="note"><dt>{{ $t('c.note') }}</dt><dd>{{ note }}</dd></template>
          </dl>
          <v-alert v-if="custProblem" type="warning" variant="tonal" density="compact" class="mt-2">
            {{ customer ? $t('sale.needPhone') : $t('sale.needCustomer') }}
            <template #append><v-btn variant="text" size="small" @click="go(1)">{{ $t('c.edit') }}</v-btn></template>
          </v-alert>
        </div>
        <div class="card">
          <div class="rv-head card-pad pb-0"><span class="section-title mb-0">{{ steps[1].label }} · {{ items.length }}</span><v-btn variant="text" size="small" prepend-icon="mdi-pencil-outline" @click="go(2)">{{ $t('c.edit') }}</v-btn></div>
          <v-table density="compact" class="rv-items">
            <tbody>
              <tr v-for="(i, k) in items" :key="k">
                <td>{{ i.description }}<div class="small muted">{{ i.qty }} × {{ thb(i.unit_price_thb) }}<template v-if="i.discount_thb"> − {{ thb(i.discount_thb) }}</template></div></td>
                <td class="num font-weight-medium">{{ thb(lineTotal(i)) }}</td>
              </tr>
            </tbody>
          </v-table>
        </div>
      </div>

      <div class="d-flex flex-column ga-4">
        <div v-if="mode !== 'quotation' && app.settings.credit_enabled" class="card card-pad">
          <v-select
            v-model="term" :label="$t('sale.term')" :disabled="!customer"
            :items="['cash', 'credit', 'installment'].map((v) => ({ value: v, title: $t(`term.${v}`) }))"
            :hint="!customer ? $t('sale.termNeedsCustomer') : customer && term === 'credit' ? $t('sale.creditInfo', { a: thb(customer.credit_limit), d: customer.credit_days }) : ''" persistent-hint
          />
        </div>
        <div v-if="term === 'installment'" class="card card-pad">
          <div class="d-flex align-center ga-2 mb-3">
            <div class="section-title mb-0">{{ $t('sale.installments') }}</div>
            <v-spacer />
            <MoneyInput v-model="instCount" :label="$t('sale.instCount')" style="max-width: 110px" @update:model-value="buildInstallments" />
          </div>
          <div v-for="(r, k) in installments" :key="k" class="two mb-2">
            <DateField v-model="r.due_date" :label="`${$t('sale.instNo')} ${k + 1}`" />
            <MoneyInput v-model="r.amount_thb" satang suffix="THB" />
          </div>
          <div class="small" :class="instSum === total ? 'muted' : 'text-error'">{{ $t('sale.instSum') }}: {{ thb(instSum) }} / {{ thb(total) }}</div>
        </div>

        <div class="card card-pad">
          <div class="sum-row"><span class="muted">{{ $t('c.subtotal') }}</span><span class="num">{{ thb(subtotal) }}</span></div>
          <div v-if="canOverride" class="sum-row align-center">
            <span class="muted">{{ $t('sale.billDiscount') }}</span>
            <MoneyInput v-model="discount" satang style="max-width: 160px" :aria-label="$t('sale.billDiscount')" />
          </div>
          <div class="sum-row total"><span>{{ $t('c.grandTotal') }}</span><span class="num">฿{{ thb(total) }}</span></div>
          <div v-if="vat" class="sum-row small muted"><span>{{ $t('sale.vatIncluded', { r: app.settings.vat_rate }) }}</span><span class="num">{{ thb(vat) }}</span></div>
        </div>

        <div v-if="mode === 'order'" class="card card-pad">
          <v-switch v-model="deliverNow" :label="$t('sale.deliverNow')" class="mb-2" />
          <div class="small muted mb-3">{{ deliverNow ? $t('sale.deliverNowHint') : $t('sale.preorderHint') }}</div>
          <template v-if="canPay">
            <div class="section-title">{{ deliverNow ? $t('pay.title') : $t('pay.deposit') }}</div>
            <template v-if="!deliverNow && total > 0">
              <div class="dep-row mb-1">
                <span class="small muted">{{ $t('pay.depositPct') }}</span>
                <v-chip v-for="p in DEPOSIT_PCTS" :key="p" :variant="depositPct === p ? 'flat' : 'outlined'" :color="depositPct === p ? 'primary' : undefined" :data-testid="`dep-${p}`" @click="pickDeposit(p)">{{ p }}%</v-chip>
              </div>
              <div v-if="depositPct" class="small muted mb-3">= ฿{{ thb(depositDue) }} · {{ $t('pay.remainOnPickup') }} ฿{{ thb(total - depositDue) }}</div>
              <div v-else class="small muted mb-3">{{ $t('pay.depositPick') }}</div>
            </template>
            <PaymentLines v-model="payments" :due="deliverNow || !depositPct ? total : depositDue" :change-above="total" />
          </template>
        </div>

        <v-alert v-if="problems.length" type="info" variant="tonal" density="compact" role="status">
          <div v-for="p in problems" :key="p">{{ p }}</div>
        </v-alert>
        <v-btn variant="flat" color="primary" size="large" block :loading="busy" :disabled="!!problems.length || busy" @click="save(false)">
          {{ mode === 'quotation' ? $t('sale.saveQuotation') : mode === 'job' ? $t('sale.saveJob') : deliverNow ? $t('sale.saveSale') : $t('sale.saveOrder') }}
        </v-btn>
      </div>
    </section>

    <!-- ปุ่มเดินขั้น (ติดล่าง) -->
    <div class="step-nav">
      <v-btn v-if="step > 1" variant="outlined" prepend-icon="mdi-arrow-left" @click="go(step - 1)">{{ $t('c.back') }}</v-btn>
      <span v-if="step === 1" class="small muted nav-sum">{{ customer ? custTitle(customer) : $t('c.walkIn') }}</span>
      <span v-if="step === 2" class="small muted">{{ $t('c.items', { n: items.length }) }} · ฿{{ thb(subtotal) }}</span>
      <v-spacer />
      <v-btn v-if="step < 3" variant="flat" color="primary" append-icon="mdi-arrow-right" @click="go(step + 1)">{{ $t('sf.next') }}</v-btn>
    </div>
  </div>
</template>

<style scoped>
.steps { display: flex; gap: var(--sp-2); list-style: none; padding: 0; margin: 0 0 var(--sp-4); }
.steps li { flex: 1 1 0; min-width: 0; }
.step { display: flex; align-items: center; gap: var(--sp-2); width: 100%; min-height: 44px; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--c-border); border-radius: var(--r-sm); background: var(--c-surface); color: var(--c-muted); text-align: left; }
.step .dot { flex: 0 0 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; font-size: 13px; background: var(--c-hover); color: var(--c-text); }
.step .lbl { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.step.on { border-color: var(--c-select-bg); color: var(--c-text); }
.step.on .dot { background: var(--c-select-bg); color: var(--c-select-on); }
.step:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
.s2 { display: flex; flex-direction: column; gap: var(--sp-4); }
.s1 { display: flex; flex-direction: column; gap: var(--sp-3); }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); }
@media (max-width: 700px) { .grid2 { grid-template-columns: minmax(0, 1fr); } .step { padding: var(--sp-2); } .step .lbl { white-space: normal; font-size: 12px; line-height: 1.25; overflow-wrap: anywhere; } }
/* รายการในขั้นตรวจ 2 บรรทัด (ชื่อ + จำนวน × ราคา) — แถว compact สูง 40px ตัดบรรทัดล่าง */
.rv-items :deep(td) { height: auto !important; padding-top: 8px !important; padding-bottom: 8px !important; vertical-align: top; }
.step-nav { position: sticky; bottom: 0; z-index: 4; display: flex; align-items: center; gap: var(--sp-3); margin-top: var(--sp-4); padding: var(--sp-3) 0; background: var(--c-bg); border-top: 1px solid var(--c-border); }
.step-nav .v-btn { min-height: 44px; }
.rv-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-2); }
.rv { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--sp-1) var(--sp-4); margin: 0; }
.rv dt { color: var(--c-muted); }
.rv dd { margin: 0; overflow-wrap: anywhere; }
.dep-row { display: flex; align-items: center; gap: var(--sp-2); overflow-x: auto; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 400px; gap: var(--sp-4); align-items: start; }
@media (max-width: 1100px) { .layout { grid-template-columns: minmax(0, 1fr); } }
.add-row { display: grid; grid-template-columns: 1fr 280px; gap: var(--sp-3); }
@media (max-width: 700px) { .add-row { grid-template-columns: minmax(0, 1fr); } }
.search-box { position: relative; }
.results {
  position: absolute; z-index: 5; left: 0; right: 0; top: 44px; background: var(--c-surface); border: 1px solid var(--c-border);
  border-radius: var(--r-sm); box-shadow: var(--shadow-overlay); max-height: 380px; overflow: auto;
}
.result { display: flex; justify-content: space-between; gap: var(--sp-3); width: 100%; text-align: left; padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border); }
.result:last-child { border-bottom: 0; }
button.result:hover, button.result:focus-visible { background: var(--c-primary-soft); outline: none; }
.small { font-size: var(--fs-xs); }
/* มือถือ: แถวรายการเป็นบล็อก ชื่อเต็มบรรทัด แล้วช่องจำนวน/ราคา/ส่วนลดมีป้ายกำกับ (critique: เดิมช่องจำนวนแคบจนเห็นเป็นจุด) */
@media (max-width: 700px) {
  .lines-tbl thead { display: none; }
  .lines-tbl .line-row {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) 36px; grid-template-areas: 'it it it x' 'q p d d' 't t t t';
    gap: var(--sp-1) var(--sp-2); padding: var(--sp-3) var(--sp-4); border-bottom: 1px solid var(--c-border);
  }
  .lines-tbl.v-table > .v-table__wrapper > table > tbody > .line-row > td { border: 0 !important; height: auto !important; padding: 0 !important; }
  .lines-tbl .c-it { grid-area: it; }
  .lines-tbl .c-q { grid-area: q; }
  .lines-tbl .c-p { grid-area: p; }
  .lines-tbl .c-d { grid-area: d; }
  .lines-tbl .c-t { grid-area: t; display: flex; justify-content: space-between; padding-top: var(--sp-1) !important; }
  .lines-tbl .c-x { grid-area: x; }
  .lines-tbl .c-q::before, .lines-tbl .c-p::before, .lines-tbl .c-d::before, .lines-tbl .c-t::before {
    content: attr(data-label); display: block; font-size: var(--fs-xs); font-weight: 400; color: var(--c-muted); text-align: left;
  }
}
.two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); }
.sum-row { display: flex; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-1) 0; }
.sum-row.total { font-size: var(--fs-lg); font-weight: 700; border-top: 1px solid var(--c-border); margin-top: var(--sp-2); padding-top: var(--sp-3); }
.sum-row.total small { font-size: var(--fs-xs); font-weight: 400; color: var(--c-muted); }
</style>
