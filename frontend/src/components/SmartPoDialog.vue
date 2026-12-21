<script setup>
// Smart PO: 1) เลือก supplier  2) เพิ่มสินค้าจาก 4 แท็บ (ค้นแคตตาล็อก / ประวัติซื้อ / ซื้อบ่อย / นำเข้าไฟล์ supplier) เลือกหลายรายการ
// แต่ละรายการเติมหน่วยซื้อ, ตัวคูณ, ราคาล่าสุด, MOQ, รหัสของ supplier นี้ให้เอง · ยังไม่มีรหัส supplier → ถามครั้งเดียว (บันทึกพร้อม PO)
// ใช้ทั้งสร้างใหม่ และ "สั่งซ้ำ" จาก PO เก่า (สร้าง PO ใหม่ PO เดิมไม่ถูกแก้)
import { nextTick, ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, date, today, rateUnit } from '../utils/format';
import MoneyInput from './MoneyInput.vue';
import DateField from './DateField.vue';
import SupplierImport from './SupplierImport.vue';

const props = defineProps({ suppliers: { type: Array, default: () => [] }, categories: { type: Array, default: () => [] } });
const emit = defineEmits(['saved']);
const app = useApp();
const { t } = useI18n();
const { smAndDown } = useDisplay();

const show = ref(false);
const busy = ref(false);
const f = ref({});
const lines = ref([]);
const source = ref(null); // PO ต้นทาง เมื่อสั่งซ้ำ
const editing = ref(null); // PO ที่กำลังแก้/ใส่ราคา (D44) → บันทึกด้วย PUT
const skipped = ref([]);
const tab = ref('catalog');

const supplier = computed(() => props.suppliers.find((s) => s.id === f.value.supplier_id) || null);
const blankHead = () => ({ supplier_id: null, order_date: today(), expected_date: '', currency: 'THB', exchange_rate: null, is_import: false, shipping_amount: null, supplier_charge_amount: null, supplier_charge_note: '', note: '' });

function open() {
  f.value = blankHead(); lines.value = []; source.value = null; editing.value = null; skipped.value = []; tab.value = 'catalog';
  resetLists();
  show.value = true;
}
/** สั่งซ้ำจาก PO เก่า: ใช้สินค้าเดิม + รหัส/หน่วย/ราคาล่าสุดปัจจุบันของ supplier */
/** only = รายการ product_id ที่เลือกจากหน้า PO (ไม่ส่ง = ทั้งใบ) */
async function openReorder(poId, only = null) {
  try {
    const d = await api.get(`/purchase-orders/reorder/${poId}`);
    if (Array.isArray(only) && only.length) d.items = d.items.filter((i) => only.includes(i.product_id));
    editing.value = null;
    f.value = { ...blankHead(), supplier_id: d.supplier_id, currency: d.currency, is_import: d.currency !== 'THB', note: '' };
    applyRate();
    source.value = d.source; skipped.value = d.skipped || [];
    lines.value = d.items.map((i) => toLine(i, { qty: i.qty, unit_price: i.unit_price }));
    tab.value = 'history';
    resetLists();
    show.value = true;
  } catch (e) { app.fail(e); }
}
/**
 * จากหน้าแนะนำสั่งซื้อ (P3): wants = [{ product_id, qty (หน่วย stock), links: [{ order_item_id, qty }] }]
 * จำนวนแปลงเป็นหน่วยซื้อ (ปัดขึ้น) · links = บิลสั่งจองที่บรรทัดนี้ซื้อให้ ส่งไปตอนบันทึก
 */
async function openPrefill(supplierId, wants) {
  try {
    const d = await api.get('/purchase-orders/draft', { supplier_id: supplierId, product_ids: wants.map((w) => w.product_id).join(',') });
    const want = new Map(wants.map((w) => [w.product_id, w]));
    editing.value = null; source.value = null; skipped.value = [];
    f.value = { ...blankHead(), supplier_id: d.supplier_id, currency: d.currency, is_import: d.currency !== 'THB' };
    applyRate();
    lines.value = d.items.map((i) => {
      const w = want.get(i.product_id) || {};
      const conv = Number(i.conversion_factor) || 1;
      return { ...toLine(i, { qty: Math.max(1, Math.ceil((Number(w.qty) || 1) / conv)), unit_price: i.unit_price }), links: w.links || [] };
    });
    tab.value = 'catalog';
    resetLists();
    show.value = true;
  } catch (e) { app.fail(e); }
}
/** ลิงก์บิลสั่งจองไม่เกินจำนวนบรรทัด (หน่วย stock) — ลดจำนวนในหน้านี้แล้ว ลิงก์ลดตาม */
function capLinks(l) {
  let left = Number(l.qty) * (Number(l.conversion_factor) || 1);
  const out = [];
  for (const k of l.links || []) { const q = Math.min(k.qty, left); if (q > 0) out.push({ order_item_id: k.order_item_id, qty: q }); left -= q; }
  return out.length ? out : undefined;
}
/** แก้ PO ที่ยังไม่รับของ/ยังไม่จ่าย (D32) — ใช้ใส่ราคาเมื่อได้ใบเสนอราคาจาก supplier (D44) · supplier/สกุลเปลี่ยนไม่ได้ */
async function openEdit(poId) {
  try {
    const po = await api.get(`/purchase-orders/${poId}`);
    editing.value = { id: po.id, number: po.number };
    source.value = null; skipped.value = [];
    f.value = blankHead(); lines.value = [];
    await nextTick(); // ให้ watch(supplier_id) เห็นค่าเดิมเป็นว่าง → ไม่ล้างรายการ/ไม่ทับสกุลและเรต
    f.value = {
      ...blankHead(), supplier_id: po.supplier_id, order_date: po.order_date, expected_date: po.expected_date || '', currency: po.currency,
      exchange_rate: po.currency === 'THB' ? null : po.exchange_rate, is_import: !!po.is_import,
      shipping_amount: Number(po.shipping_amount) ? String(po.shipping_amount) : null, supplier_charge_amount: Number(po.supplier_charge_amount) ? String(po.supplier_charge_amount) : null,
      supplier_charge_note: po.supplier_charge_note || '', note: po.note || '',
    };
    lines.value = po.items.map((i) => ({
      ...toLine({ ...(i.product || {}), ...i, id: i.product_id, name: i.name || i.product?.name, sku: i.sku || i.product?.sku, last_purchase_price: null }, { qty: i.qty }),
      unit_price: i.unit_price === null || i.unit_price === undefined ? null : String(i.unit_price),
      discount_amount: Number(i.discount_amount) ? String(i.discount_amount) : null, tax_rate: Number(i.tax_rate) ? String(Number(i.tax_rate)) : null,
      purchase_unit: i.purchase_unit || i.product?.unit || '', conversion_factor: Number(i.conversion_factor) || 1, supplier_code: i.supplier_code || null,
    }));
    tab.value = 'catalog'; resetLists();
    show.value = true;
  } catch (e) { app.fail(e); }
}
defineExpose({ open, openReorder, openEdit, openPrefill });

watch(() => f.value.supplier_id, (id, old) => {
  if (!id || id === old) return;
  const s = supplier.value;
  if (s && !source.value && !editing.value) { f.value.currency = s.currency; f.value.is_import = s.currency !== 'THB'; applyRate(); }
  if (old) lines.value = []; // เปลี่ยน supplier = รหัส/ราคาเป็นของอีกร้าน → เริ่มรายการใหม่
  resetLists();
  if (id) loadTab();
});
function applyRate() { f.value.exchange_rate = f.value.currency === 'THB' ? null : (app.rates[f.value.currency] ? String(app.rates[f.value.currency]) : null); }
const decimals = computed(() => (f.value.currency === 'LAK' ? 0 : 2));

// ----- เงิน (BigInt สตางค์ ไม่ใช้ float — ยอดจริงคิดที่ server สูตรเดียวกัน) -----
const toC = (v) => {
  const s = String(v ?? '').trim();
  if (!s) return 0n;
  const [i, d = ''] = s.split('.');
  return BigInt(i || '0') * 100n + BigInt((d + '00').slice(0, 2));
};
const fromC = (c) => `${c < 0n ? '-' : ''}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, '0')}`;
const roundDiv = (n, d) => (n * 2n + d) / (2n * d);
function calc(l) {
  const gross = toC(l.unit_price) * BigInt(Number(l.qty) || 0);
  const disc = toC(l.discount_amount);
  const net = gross - disc;
  const tax = net > 0n ? roundDiv(net * toC(l.tax_rate), 10000n) : 0n; // tax_rate ×100 (2 ทศนิยม)
  return { gross, disc, net, tax, total: net + tax };
}
const totals = computed(() => {
  const s = lines.value.reduce((a, l) => { const c = calc(l); return { gross: a.gross + c.gross, disc: a.disc + c.disc, tax: a.tax + c.tax, total: a.total + c.total }; }, { gross: 0n, disc: 0n, tax: 0n, total: 0n });
  const ship = toC(f.value.shipping_amount); const charge = toC(f.value.supplier_charge_amount);
  return { ...s, ship, charge, grand: s.total + ship + charge };
});
// ส่วนลด % ทุกรายการ (เช่น supplier ลด 25% ทั้งใบ) → ใส่ยอดส่วนลดต่อรายการ ปัดทีละรายการ (ปัดครึ่งขึ้น)
const discPct = ref(null);
function applyDiscPct() {
  const pct = toC(discPct.value); // ×100
  if (pct < 0n || pct > 10000n) return;
  for (const l of lines.value) {
    const gross = calc(l).gross;
    // กีบไม่มีทศนิยม → ปัดเป็นกีบเต็ม
    const d = f.value.currency === 'LAK' ? roundDiv(gross * pct, 1000000n) * 100n : roundDiv(gross * pct, 10000n);
    l.discount_amount = pct && !noPrice(l) ? fromC(d) : null;
  }
  app.ok(t('spo.discPctDone', { n: lines.value.length }));
}
// VAT % ทุกรายการ (เช่น supplier คิด VAT 7% ทั้งใบ) → ใส่อัตราเดียวกันทุกบรรทัด แก้รายบรรทัดทีหลังได้ · 0 = ล้างช่อง
const vatPct = ref(null);
const vatBad = computed(() => vatPct.value === null || vatPct.value === '' || !/^\d{1,3}(\.\d{1,2})?$/.test(String(vatPct.value)) || Number(vatPct.value) > 100);
function applyVatPct() {
  if (vatBad.value) return;
  const v = Number(vatPct.value);
  for (const l of lines.value) l.tax_rate = v ? String(v) : null;
  app.ok(t('spo.vatPctDone', { n: lines.value.length }));
}
const discBad = (l) => calc(l).disc > calc(l).gross;
// D44: ราคาว่าง = ยังไม่ได้ราคาจาก supplier (บันทึกได้ ส่งเป็นใบขอราคา · รับของไม่ได้จนใส่ราคา)
const noPrice = (l) => l.unit_price === null || l.unit_price === undefined || l.unit_price === '';
const unpricedN = computed(() => lines.value.filter(noPrice).length);
const money = (c) => cur(fromC(c), f.value.currency);

// ----- รายการ -----
/** แปลงข้อมูลสินค้าจากทุกแท็บ (shape ของ /products/search) เป็นรายการ PO */
function toLine(v, over = {}) {
  const sameCur = v.last_purchase_price != null && (!v.currency_code || v.currency_code === f.value.currency);
  const moq = Number(v.moq) || 0;
  return {
    product_id: v.product_id || v.id, sku: v.sku, name: v.name, mpn: v.mpn || null, image: v.image || v.images?.[0]?.path || null, unit: v.unit || '',
    supplier_code: v.supplier_code || null, new_code: '', purchase_unit: v.purchase_unit || v.unit || '', conversion_factor: Number(v.conversion_factor) || 1, moq,
    last_price: v.last_purchase_price ?? null, last_date: v.last_purchase_date || null, last_cur: v.currency_code || null, last_source: v.last_price_source || null,
    qty: over.qty || Math.max(1, moq), unit_price: over.unit_price != null && over.unit_price !== '' ? String(over.unit_price) : (sameCur ? String(v.last_purchase_price) : null),
    // VAT % ตามรายการล่าสุดของ supplier นี้ (ส่วนลดเป็นจำนวนเงินต่อรายการ ไม่คัดลอก — แสดงให้ดูเท่านั้น)
    discount_amount: null, tax_rate: over.tax_rate ?? (sameCur && Number(v.last_tax_rate) ? String(Number(v.last_tax_rate)) : null),
    last_disc: Number(v.last_discount_amount) ? v.last_discount_amount : null, last_qty: v.last_qty || null,
  };
}
const inCart = (id) => lines.value.some((l) => l.product_id === id);
function addMany(list) {
  let added = 0; let merged = 0;
  for (const v of list) {
    const id = v.product_id || v.id;
    const ex = lines.value.find((l) => l.product_id === id);
    if (ex) { ex.qty = Number(ex.qty || 0) + (Number(v.qty) || 1); merged += 1; continue; }
    lines.value.push(toLine(v, { qty: v.qty, unit_price: v.unit_price }));
    added += 1;
  }
  if (added || merged) app.ok(t('spo.added', { n: added + merged }));
}
const remove = (k) => lines.value.splice(k, 1);

// ----- แท็บเลือกสินค้า -----
const TABS = [
  { key: 'catalog', icon: 'mdi-magnify' }, { key: 'history', icon: 'mdi-history' },
  { key: 'frequent', icon: 'mdi-star-outline' }, { key: 'import', icon: 'mdi-microsoft-excel' },
];
const q = ref('');
const onlyMapped = ref(false);
const list = ref([]);
const listBusy = ref(false);
const listErr = ref('');
const picked = ref({}); // id → qty
function resetLists() { list.value = []; picked.value = {}; q.value = ''; listErr.value = ''; }
let timer;
async function loadTab() {
  if (!f.value.supplier_id || tab.value === 'import') return;
  listBusy.value = true; listErr.value = '';
  const sid = f.value.supplier_id;
  try {
    if (tab.value === 'catalog') list.value = (await api.get('/products/search', { supplier_id: sid, q: q.value || undefined, mapped: onlyMapped.value ? 1 : undefined, limit: 30 })).rows;
    else if (tab.value === 'history') {
      // ราคาที่ใช้ = ราคาล่าสุดของ supplier นี้ตามกฎ D31 (server ส่งมา) ไม่ใช่ราคาของรายการล่าสุดที่อาจยังไม่รับ
      list.value = (await api.get(`/suppliers/${sid}/purchase-history`, { group: 'variant', q: q.value || undefined, limit: 50 })).rows.map(({ unit_price, ...r }) => ({ ...r, id: r.product_id })); // ตัดราคาของแถวล่าสุดออก ไม่ให้ทับราคาตามกฎ
    } else list.value = (await api.get(`/suppliers/${sid}/purchase-history`, { frequent: 1 })).rows;
  } catch (e) { listErr.value = app.errText(e); list.value = []; } finally { listBusy.value = false; }
}
watch(tab, () => { picked.value = {}; list.value = []; q.value = ''; loadTab(); });
watch([q, onlyMapped], () => { clearTimeout(timer); timer = setTimeout(loadTab, 250); });
const shownList = computed(() => (tab.value === 'frequent' && q.value
  ? list.value.filter((v) => `${v.sku} ${v.name} ${v.mpn || ''} ${v.supplier_code || ''}`.toLowerCase().includes(q.value.toLowerCase()))
  : list.value));
function toggle(v) {
  const id = v.id;
  if (picked.value[id] !== undefined) delete picked.value[id];
  else picked.value[id] = Math.max(1, Number(v.moq) || 0);
}
const pickedCount = computed(() => Object.keys(picked.value).length);
function addPicked() {
  const sel = list.value.filter((v) => picked.value[v.id] !== undefined).map((v) => ({ ...v, qty: picked.value[v.id] || 1 }));
  addMany(sel);
  picked.value = {};
}
function allVisible() {
  for (const v of shownList.value) if (!inCart(v.id) && picked.value[v.id] === undefined) picked.value[v.id] = Math.max(1, Number(v.moq) || 0);
}

// ----- บันทึก -----
const missing = computed(() => {
  const out = [];
  if (!f.value.supplier_id) out.push(t('spo.needSupplier'));
  if (!lines.value.length) out.push(t('spo.needItems'));
  if (lines.value.some((l) => !(Number(l.qty) > 0))) out.push(t('spo.needQty'));
  if (lines.value.some(discBad)) out.push(t('spo.discBad'));
  if (f.value.currency !== 'THB' && !f.value.exchange_rate) out.push(t('spo.needRate'));
  return out;
});
async function save() {
  if (missing.value.length) return;
  busy.value = true;
  try {
    const items = lines.value.map((l) => ({
      product_id: l.product_id, qty: Number(l.qty), unit_price: noPrice(l) ? null : String(l.unit_price), discount_amount: l.discount_amount ? String(l.discount_amount) : undefined,
      tax_rate: l.tax_rate ? String(l.tax_rate) : undefined, purchase_unit: l.purchase_unit || undefined, conversion_factor: l.conversion_factor || 1,
      supplier_code: !l.supplier_code && l.new_code.trim() ? l.new_code.trim() : undefined,
      links: editing.value ? undefined : capLinks(l),
    }));
    const head = {
      order_date: f.value.order_date, expected_date: f.value.expected_date || null, currency: f.value.currency, is_import: f.value.is_import,
      exchange_rate: f.value.currency === 'LAK' ? undefined : f.value.exchange_rate || undefined, shipping_amount: f.value.shipping_amount || 0, note: f.value.note || undefined,
      supplier_charge_amount: f.value.supplier_charge_amount || 0, supplier_charge_note: f.value.supplier_charge_note?.trim() || undefined,
    };
    const po = editing.value
      ? await api.put(`/purchase-orders/${editing.value.id}`, { ...head, items })
      : source.value
        ? await api.post(`/purchase-orders/${source.value.id}/reorder`, { ...head, items })
        : await api.post('/purchase-orders', { ...head, supplier_id: f.value.supplier_id, items });
    app.ok();
    show.value = false;
    emit('saved', po);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
const canSave = computed(() => !missing.value.length);
</script>

<template>
  <v-dialog v-model="show" :fullscreen="smAndDown" max-width="1240" scrollable persistent>
    <v-card class="spo">
      <div class="spo-head">
        <div class="flex-grow-1">
          <div class="text-subtitle-1 font-weight-bold">{{ editing ? $t('po.editTitle', { n: editing.number }) : source ? $t('spo.reorderTitle', { n: source.number }) : $t('po.new') }}</div>
          <div class="text-caption muted">{{ editing ? $t('po.editHint') : source ? $t('spo.reorderHint') : $t('spo.hint') }}</div>
        </div>
        <v-btn icon="mdi-close" variant="text" :aria-label="$t('c.close')" @click="show = false" />
      </div>

      <v-card-text class="spo-body">
        <!-- 1. supplier + หัวเอกสาร -->
        <div class="step">
          <div class="step-n" :class="{ done: f.supplier_id }">1</div>
          <div class="flex-grow-1 min-w-0">
            <v-row dense>
              <v-col cols="12" md="4">
                <v-autocomplete
                  v-model="f.supplier_id" :items="suppliers" item-title="name" item-value="id" :label="$t('po.supplier') + ' *'" :disabled="!!source || !!editing"
                  :hint="supplier ? `${supplier.code || ''} · ${supplier.currency}${supplier.phone ? ` · ${supplier.phone}` : ''}` : $t('spo.pickSupplier')" persistent-hint autofocus
                />
              </v-col>
              <template v-if="f.supplier_id">
                <v-col cols="6" md="2"><DateField v-model="f.order_date" :label="$t('c.date')" /></v-col>
                <v-col cols="6" md="2"><DateField v-model="f.expected_date" :label="$t('po.expected')" /></v-col>
                <v-col cols="6" md="2"><v-select v-model="f.currency" :disabled="!!editing" :items="app.currencies.map((c) => c.code)" :label="$t('c.currency')" @update:model-value="applyRate" /></v-col>
                <v-col v-if="f.currency !== 'THB'" cols="6" md="2"><MoneyInput v-model="f.exchange_rate" :decimals="4" :label="$t('pay.rate') + ' *'" :suffix="rateUnit(f.currency)" @update:model-value="f.exchange_rate = $event === null ? null : String($event)" /></v-col>
                <v-col cols="12" :md="f.currency !== 'THB' ? 12 : 2" class="d-flex align-center"><v-switch v-model="f.is_import" :label="$t('po.isImport')" hide-details density="compact" /></v-col>
              </template>
            </v-row>
            <v-alert v-if="skipped.length" type="warning" variant="tonal" density="compact" class="mt-2">
              {{ $t('spo.skipped', { n: skipped.length }) }}: {{ skipped.map((s) => s.sku || s.name).join(', ') }}
            </v-alert>
          </div>
        </div>

        <!-- 2. เลือกสินค้า -->
        <div class="step" :class="{ off: !f.supplier_id }">
          <div class="step-n" :class="{ done: lines.length }">2</div>
          <div class="flex-grow-1 min-w-0">
            <v-tabs v-model="tab" density="compact" color="primary" show-arrows :disabled="!f.supplier_id">
              <v-tab v-for="x in TABS" :key="x.key" :value="x.key"><v-icon :icon="x.icon" size="16" class="mr-1" />{{ $t(`spo.tab.${x.key}`) }}</v-tab>
            </v-tabs>
            <div v-if="!f.supplier_id" class="empty">{{ $t('spo.pickSupplierFirst') }}</div>
            <div v-else-if="tab === 'import'" class="pt-3"><SupplierImport :supplier="supplier" :categories="categories" @add="addMany" /></div>
            <template v-else>
              <div class="pick-bar">
                <v-text-field v-model="q" :placeholder="$t(`spo.ph.${tab}`)" prepend-inner-icon="mdi-magnify" density="compact" hide-details clearable autofocus class="flex-grow-1" @click:clear="q = ''" />
                <v-switch v-if="tab === 'catalog'" v-model="onlyMapped" :label="$t('spo.onlyMapped', { name: supplier?.name })" density="compact" hide-details class="flex-grow-0" />
              </div>
              <v-progress-linear v-if="listBusy" indeterminate color="primary" height="2" />
              <div class="pick-list">
                <div v-if="listErr" class="empty text-error">{{ listErr }}</div>
                <div v-else-if="!listBusy && !shownList.length" class="empty">{{ $t(`spo.empty.${tab}`) }}</div>
                <div
                  v-for="v in shownList" :key="v.id" class="pick" :class="{ on: picked[v.id] !== undefined, dis: inCart(v.id) }"
                  role="checkbox" :aria-checked="picked[v.id] !== undefined" tabindex="0" @click="!inCart(v.id) && toggle(v)" @keydown.space.prevent="!inCart(v.id) && toggle(v)"
                >
                  <v-icon :icon="inCart(v.id) ? 'mdi-cart-check' : picked[v.id] !== undefined ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline'" :color="picked[v.id] !== undefined || inCart(v.id) ? 'primary' : undefined" size="20" />
                  <img v-if="v.image || v.images?.length" :src="v.image || v.images[0].path" alt="" class="thumb" loading="lazy">
                  <div v-else class="thumb ph"><v-icon icon="mdi-image-outline" size="16" /></div>
                  <div class="pick-main">
                    <div class="text-body-2 font-weight-medium text-truncate">{{ v.name }}</div>
                    <div class="text-caption muted text-truncate">
                      <span class="num">{{ v.sku }}</span><template v-if="v.mpn"> · {{ v.mpn }}</template>
                      <template v-if="v.supplier_code"> · <v-icon icon="mdi-truck-outline" size="12" /> {{ v.supplier_code }}</template>
                      <span v-else-if="tab === 'catalog' && v.has_mapping === false" class="text-warning"> · {{ $t('spo.noCode') }}</span>
                    </div>
                  </div>
                  <div class="pick-meta text-caption">
                    <template v-if="tab === 'frequent' || tab === 'history'"><div><b class="num">{{ v.times }}</b> {{ $t('spo.times') }}</div></template>
                    <div v-if="v.last_purchase_price != null" class="muted"><span class="num">{{ cur(v.last_purchase_price, v.currency_code || f.currency) }}</span><template v-if="v.last_purchase_date"> · {{ date(v.last_purchase_date) }}</template>
                      <span v-if="v.last_price_source" class="src" :class="v.last_price_source">{{ $t(`spo.src.${v.last_price_source}`) }}</span></div>
                    <div v-if="v.conversion_factor > 1" class="muted">1 {{ v.purchase_unit }} = {{ v.conversion_factor }} {{ v.unit }}</div>
                  </div>
                  <div v-if="picked[v.id] !== undefined" class="pick-qty" @click.stop>
                    <MoneyInput v-model="picked[v.id]" :label="$t('c.qty')" density="compact" hide-details :suffix="v.purchase_unit || ''" />
                  </div>
                  <v-chip v-else-if="inCart(v.id)" size="x-small" color="primary" variant="tonal">{{ $t('spo.inCart') }}</v-chip>
                </div>
              </div>
              <div class="pick-foot">
                <v-btn variant="text" size="small" :disabled="!shownList.length" @click="allVisible">{{ $t('spo.selectAll') }}</v-btn>
                <v-spacer />
                <v-btn variant="flat" color="primary" :disabled="!pickedCount" prepend-icon="mdi-cart-plus" @click="addPicked">{{ $t('spo.addPicked', { n: pickedCount }) }}</v-btn>
              </div>
            </template>
          </div>
        </div>

        <!-- 3. รายการในใบสั่งซื้อ -->
        <div class="step" :class="{ off: !lines.length }">
          <div class="step-n">3</div>
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex align-center mb-2">
              <div class="font-weight-medium">{{ $t('spo.lines') }} <span class="muted">({{ lines.length }})</span></div>
            </div>
            <div v-if="!lines.length" class="empty">{{ $t('sale.emptyItems') }}</div>
            <div v-else class="lines">
              <div class="line head">
                <span /><span>{{ $t('c.item') }}</span><span>{{ $t('spo.supplierCode') }}</span><span>{{ $t('spo.unitConv') }}</span>
                <span class="r">{{ $t('c.qty') }}</span><span class="r">{{ $t('po.unitPrice') }}</span><span class="r">{{ $t('spo.discount') }}</span><span class="r">{{ $t('spo.vat') }}</span><span class="r">{{ $t('c.total') }}</span><span />
              </div>
              <div v-for="(l, k) in lines" :key="l.product_id" class="line">
                <div class="c-img">
                  <img v-if="l.image" :src="l.image" alt="" class="thumb" loading="lazy">
                  <div v-else class="thumb ph"><v-icon icon="mdi-image-outline" size="16" /></div>
                </div>
                <div class="c-item">
                  <div class="text-body-2 font-weight-medium">{{ l.name }}</div>
                  <div class="text-caption muted"><span class="num">{{ l.sku }}</span><template v-if="l.mpn"> · {{ l.mpn }}</template></div>
                  <div v-if="l.last_price != null" class="text-caption muted">{{ $t('spo.last') }} <span class="num">{{ cur(l.last_price, l.last_cur || f.currency) }}</span><template v-if="l.last_date"> · {{ date(l.last_date) }}</template>
                    <span v-if="l.last_source" class="src" :class="l.last_source">{{ $t(`spo.src.${l.last_source}`) }}</span>
                    <template v-if="l.last_disc"> · {{ $t('spo.lastDisc', { a: cur(l.last_disc, l.last_cur || f.currency), q: l.last_qty }) }}</template></div>
                  <div v-if="l.links?.length" class="text-caption text-info"><v-icon icon="mdi-account-clock-outline" size="13" /> {{ $t('sug.forPreorders', { n: l.links.reduce((a, k) => a + k.qty, 0), u: l.unit }) }}</div>
                </div>
                <div class="c-code">
                  <div v-if="l.supplier_code" class="code num" :title="$t('spo.supplierCode')"><v-icon icon="mdi-truck-outline" size="13" /> {{ l.supplier_code }}</div>
                  <v-text-field v-else v-model="l.new_code" :label="$t('spo.askCode')" :hint="$t('spo.askCodeHint')" density="compact" maxlength="80" class="num" persistent-hint />
                </div>
                <div class="c-unit">
                  <v-text-field v-model="l.purchase_unit" :label="$t('pm.purchaseUnit')" density="compact" hide-details maxlength="30" />
                  <MoneyInput v-model="l.conversion_factor" :label="$t('pm.conversion')" density="compact" hide-details :prefix="'×'" :suffix="l.unit" />
                </div>
                <div class="c-qty">
                  <MoneyInput v-model="l.qty" :label="$t('c.qty')" density="compact" :hide-details="!(l.moq && l.qty < l.moq) && l.conversion_factor <= 1" :suffix="l.purchase_unit"
                    :hint="l.moq && l.qty < l.moq ? $t('spo.belowMoq', { n: l.moq }) : l.conversion_factor > 1 ? `= ${Number(l.qty || 0) * l.conversion_factor} ${l.unit}` : ''" persistent-hint
                    :class="{ warnq: l.moq && l.qty < l.moq }"
                  />
                </div>
                <div class="c-price">
                  <MoneyInput v-model="l.unit_price" :decimals="decimals" :label="$t('po.unitPrice')" :placeholder="$t('po.noPriceYet')" persistent-placeholder density="compact" hide-details @update:model-value="l.unit_price = $event === null ? null : String($event)" />
                </div>
                <div class="c-disc">
                  <MoneyInput v-model="l.discount_amount" :decimals="decimals" :label="$t('spo.discount')" density="compact" :error-messages="discBad(l) ? [$t('spo.discBad')] : []" hide-details="auto" @update:model-value="l.discount_amount = $event === null ? null : String($event)" />
                </div>
                <div class="c-vat">
                  <MoneyInput v-model="l.tax_rate" :decimals="2" :label="$t('spo.vat')" suffix="%" density="compact" hide-details @update:model-value="l.tax_rate = $event === null ? null : String($event)" />
                </div>
                <div class="c-total num"><span v-if="noPrice(l)" class="small muted">{{ $t('po.waitPrice') }}</span><template v-else>{{ money(calc(l).total) }}</template></div>
                <div class="c-x"><v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="remove(k)" /></div>
              </div>
            </div>

            <v-alert v-if="unpricedN" type="info" variant="tonal" density="compact" class="mt-3" icon="mdi-tag-off-outline">{{ $t('po.unpricedNote', { n: unpricedN }) }}</v-alert>
            <div v-if="lines.length" class="foot">
              <v-textarea v-model="f.note" :label="$t('c.note')" rows="2" auto-grow hide-details class="foot-note" />
              <div class="sums">
                <div><span>{{ $t('spo.subtotal') }}</span><span class="num">{{ money(totals.gross) }}</span></div>
                <div class="disc-all">
                  <span>{{ $t('spo.discPct') }}</span>
                  <span class="disc-all-f">
                    <v-text-field v-model="discPct" type="number" min="0" max="100" density="compact" hide-details suffix="%" style="max-width: 96px" :aria-label="$t('spo.discPct')" @keydown.enter.prevent="applyDiscPct" />
                    <v-btn size="small" variant="tonal" :disabled="discPct === null || discPct === '' || Number(discPct) < 0 || Number(discPct) > 100" @click="applyDiscPct">{{ $t('spo.discPctBtn') }}</v-btn>
                  </span>
                </div>
                <div class="disc-all">
                  <span>{{ $t('spo.vatPct') }}</span>
                  <span class="disc-all-f">
                    <v-text-field v-model="vatPct" type="number" min="0" max="100" step="0.01" density="compact" hide-details suffix="%" style="max-width: 96px" :aria-label="$t('spo.vatPct')" data-testid="vat-all" @keydown.enter.prevent="applyVatPct" />
                    <v-btn size="small" variant="tonal" :disabled="vatBad" data-testid="vat-all-btn" @click="applyVatPct">{{ $t('spo.discPctBtn') }}</v-btn>
                  </span>
                </div>
                <div v-if="totals.disc"><span>{{ $t('spo.discount') }}</span><span class="num">− {{ money(totals.disc) }}</span></div>
                <div v-if="totals.disc"><span>{{ $t('spo.afterDisc') }}</span><span class="num">{{ money(totals.gross - totals.disc) }}</span></div>
                <div v-if="totals.tax"><span>VAT</span><span class="num">{{ money(totals.tax) }}</span></div>
                <div class="ship">
                  <span>{{ $t('po.shipping') }}</span>
                  <MoneyInput v-model="f.shipping_amount" :decimals="decimals" density="compact" hide-details :suffix="f.currency" style="max-width: 170px" :title="$t('po.shippingHint')" @update:model-value="f.shipping_amount = $event === null ? null : String($event)" />
                </div>
                <div class="ship">
                  <span :title="$t('po.chargeHint')">{{ $t('po.charge') }}</span>
                  <MoneyInput v-model="f.supplier_charge_amount" :decimals="decimals" density="compact" hide-details :suffix="f.currency" style="max-width: 170px" :title="$t('po.chargeHint')" @update:model-value="f.supplier_charge_amount = $event === null ? null : String($event)" />
                </div>
                <v-text-field v-if="totals.charge" v-model="f.supplier_charge_note" class="charge-note" :label="$t('po.chargeNote')" density="compact" hide-details maxlength="200" />
                <div class="grand"><span>{{ $t('c.grandTotal') }}</span><span class="num">{{ money(totals.grand) }}</span></div>
              </div>
            </div>
          </div>
        </div>
      </v-card-text>

      <v-card-actions class="spo-actions">
        <span v-if="missing.length && (lines.length || f.supplier_id)" class="text-caption text-warning text-truncate">{{ missing[0] }}</span>
        <v-spacer />
        <v-btn variant="text" @click="show = false">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="busy" :disabled="!canSave" prepend-icon="mdi-content-save-outline" @click="save">{{ source ? $t('spo.saveReorder') : $t('spo.save') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.src { display: inline-block; margin-left: 4px; padding: 0 6px; border-radius: var(--r-sm); font-size: var(--fs-xs); line-height: 18px; white-space: nowrap; }
.src.received { background: var(--c-success-soft); color: var(--c-success); }
.src.ordered { background: var(--c-warning-soft); color: var(--c-warning); }
.spo-head { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-4) var(--sp-5) var(--sp-3); border-bottom: 1px solid var(--c-border); }
.spo-body { padding: var(--sp-4) var(--sp-5) !important; }
.step { display: flex; gap: var(--sp-3); padding-bottom: var(--sp-4); margin-bottom: var(--sp-4); border-bottom: 1px solid var(--c-border); }
.step:last-child { border-bottom: 0; margin-bottom: 0; }
.step.off { opacity: .7; }
.step-n { flex: 0 0 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font-size: var(--fs-xs); font-weight: 700; border: 1.5px solid var(--c-border); color: var(--c-muted); margin-top: 6px; }
.step-n.done { background: rgb(var(--v-theme-primary)); border-color: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); }
.min-w-0 { min-width: 0; }
.empty { border: 1px dashed var(--c-border); border-radius: var(--r-sm); padding: var(--sp-4); color: var(--c-muted); font-size: var(--fs-sm, 13px); text-align: center; margin-top: var(--sp-2); }
.pick-bar { display: flex; gap: var(--sp-3); align-items: center; flex-wrap: wrap; padding: var(--sp-3) 0 var(--sp-2); }
/* ช่องค้นกว้างอย่างน้อย 220px — จอแคบให้สวิตช์ลงบรรทัดใหม่ (เดิมช่องค้นถูกบีบเหลือ ~100px บนมือถือ) */
.pick-bar > .v-text-field { flex: 1 1 220px; }
.pick-list { max-height: 300px; overflow: auto; border: 1px solid var(--c-border); border-radius: var(--r-sm); }
.pick-list .empty { border: 0; margin: 0; }
.pick { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border); cursor: pointer; outline: none; }
.pick:last-child { border-bottom: 0; }
.pick:hover, .pick:focus-visible { background: rgba(var(--v-theme-primary), .05); }
.pick.on { background: rgba(var(--v-theme-primary), .08); }
.pick.dis { cursor: default; background: var(--c-surface-2, rgba(127,127,127,.06)); } /* อยู่ในใบแล้ว: ไอคอนตะกร้าบอก ไม่ทำให้ตัวจาง (คอนทราสต์) */
.pick-main { flex: 1; min-width: 0; }
.pick-meta { text-align: right; flex: 0 0 auto; }
.pick-qty { flex: 0 0 130px; }
.pick-foot { display: flex; align-items: center; gap: var(--sp-2); padding-top: var(--sp-2); }
.thumb { width: 36px; height: 36px; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--c-border); display: block; flex: 0 0 36px; }
.thumb.ph { display: grid; place-items: center; color: var(--c-muted); background: var(--c-bg); }
.lines { border: 1px solid var(--c-border); border-radius: var(--r-sm); container-type: inline-size; }
.line { display: grid; grid-template-columns: 40px minmax(140px, 1.6fr) 130px 160px 100px 120px 105px 80px 115px 36px; gap: var(--sp-2); align-items: start; padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border); }
.line:last-child { border-bottom: 0; }
.line.head { font-size: var(--fs-xs); color: var(--c-muted); font-weight: 600; padding-top: var(--sp-2); padding-bottom: var(--sp-2); background: var(--c-bg); }
.line .r { text-align: right; }
.c-unit { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.c-total { text-align: right; font-weight: 600; padding-top: 10px; }
.code { font-size: var(--fs-sm, 13px); padding-top: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.warnq :deep(.v-messages) { color: rgb(var(--v-theme-warning)); opacity: 1; }
.foot { display: flex; gap: var(--sp-5); margin-top: var(--sp-4); align-items: flex-start; flex-wrap: wrap; }
.foot-note { flex: 1 1 280px; }
.sums { flex: 0 0 340px; display: flex; flex-direction: column; gap: var(--sp-2); font-size: var(--fs-sm, 13px); }
.sums > div { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-3); }
.sums > .charge-note { display: block; flex: 0 0 auto; }
.disc-all-f { display: flex; align-items: center; gap: var(--sp-2); }
.sums .grand { font-size: var(--fs-md, 15px); font-weight: 700; border-top: 1px solid var(--c-border); padding-top: var(--sp-2); }
.spo-actions { border-top: 1px solid var(--c-border); padding: var(--sp-3) var(--sp-5) !important; gap: var(--sp-2); }
@container (max-width: 1130px) {
    .line.head { display: none; }
  .line { grid-template-columns: 40px 1fr 1fr 1fr 36px; grid-template-areas: 'img item item item x' 'img code unit unit .' 'img qty price disc .' 'img vat total total .'; }
  .c-img { grid-area: img; } .c-item { grid-area: item; } .c-code { grid-area: code; } .c-unit { grid-area: unit; } .c-qty { grid-area: qty; }
  .c-price { grid-area: price; } .c-disc { grid-area: disc; } .c-vat { grid-area: vat; } .c-total { grid-area: total; } .c-x { grid-area: x; }
}
@media (max-width: 700px) {
  .spo-body { padding: var(--sp-3) !important; }
  .step { gap: var(--sp-2); }
  .step-n { display: none; }
  .line { grid-template-columns: 1fr 1fr 36px; grid-template-areas: 'item item x' 'code code .' 'unit unit unit' 'qty price price' 'disc vat vat' 'total total total'; }
  .c-img { display: none; }
  /* มือถือ: ข้อมูลซื้อล่าสุด (ครั้ง, ราคา, ป้ายรับแล้ว/ยังไม่รับ) ลงไปบรรทัดล่างใต้ชื่อ ไม่ซ่อน */
  .pick { flex-wrap: wrap; }
  .pick-meta { order: 5; flex: 1 1 100%; text-align: left; padding-left: 80px; display: flex; flex-wrap: wrap; column-gap: var(--sp-2); }
  .pick-qty { flex-basis: 110px; }
  .sums { flex: 1 1 100%; }
}
</style>
