<script setup>
// หน้าขายหน้าร้าน (POS): แตะสินค้า/ชุด → ตะกร้า → รับเงิน → พิมพ์ใบเสร็จ
// เงินทุกตัวเป็น LAK จำนวนเต็ม ยอดที่แสดงเป็นค่าตรวจสอบก่อนส่ง ราคาและยอดจริงคิดที่ server ตามระดับราคาลูกค้า
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import { VNavigationDrawer } from 'vuetify/components';
import api from '../api';
import { useApp } from '../stores/app';
import { lak, locName } from '../utils/format';
import MoneyInput from '../components/MoneyInput.vue';
import PaymentLines from '../components/PaymentLines.vue';

const app = useApp();
const router = useRouter();
const { t, locale } = useI18n();
const { width } = useDisplay();
const wide = computed(() => width.value >= 1100);
const canOverride = app.can('sales.price_override');
const canPay = app.can('sales.pay');

// ---------- ลูกค้า ----------
const customers = ref([]);
const customer = ref(null);
let custTimer;
function searchCustomers(q) {
  clearTimeout(custTimer);
  custTimer = setTimeout(async () => {
    try { customers.value = (await api.get('/customers', { q, active: 1, limit: 30 })).rows; } catch (e) { app.fail(e); }
  }, 250);
}
const level = computed(() => customer.value?.price_level || 'retail');
const priceOf = (p) => p[`price_${level.value}`] || p.price_retail;
watch(customer, () => {
  for (const it of cart.value) if (it.item_type === 'product' && !it.touched) it.unit_price_lak = priceOf(it.product);
  if (!customer.value && term.value !== 'cash') term.value = 'cash';
});
const custTitle = (c) => (c ? `${c.name}${c.phone ? ` · ${c.phone}` : ''}` : '');

// ---------- แคตตาล็อก ----------
const categories = ref([]);
const services = ref([]);
const sets = ref([]);
const products = ref([]);
const loading = ref(false);
const loadError = ref(null);
const tab = ref('all'); // all | sets | services | <category id>
const q = ref('');
const searchEl = ref(null);

const words = computed(() => q.value.trim().toLowerCase().split(/\s+/).filter(Boolean));
const matchAll = (text) => words.value.every((w) => text.toLowerCase().includes(w));
const shownSets = computed(() => {
  if (!['all', 'sets'].includes(tab.value) && typeof tab.value !== 'number') return [];
  return sets.value.filter((s) => (typeof tab.value !== 'number' || s.category_id === tab.value) && matchAll(`${s.name} ${s.code}`));
});
const shownServices = computed(() => (['all', 'services'].includes(tab.value) && (tab.value === 'services' || words.value.length)
  ? services.value.filter((s) => matchAll(`${locName(s, locale.value)} ${s.code}`)) : []));
const showProducts = computed(() => tab.value === 'all' || typeof tab.value === 'number');

let prodTimer; let reqNo = 0;
async function loadProducts() {
  if (!showProducts.value) { products.value = []; return; }
  const my = ++reqNo;
  loading.value = true; loadError.value = null;
  try {
    const r = await api.get('/products', { active: 1, limit: 60, q: q.value.trim(), category_id: typeof tab.value === 'number' ? tab.value : undefined });
    if (my === reqNo) products.value = r.rows;
  } catch (e) { if (my === reqNo) loadError.value = e; } finally { if (my === reqNo) loading.value = false; }
}
watch(q, () => { clearTimeout(prodTimer); prodTimer = setTimeout(loadProducts, 220); });
watch(tab, loadProducts);

async function loadAll() {
  try {
    const [cats, svc, st] = await Promise.all([
      api.get('/categories', { active: 1, limit: 100 }), api.get('/services', { active: 1, limit: 200 }), api.get('/product-sets', { active: 1, limit: 300 }),
    ]);
    categories.value = cats.rows.filter((c) => c.is_active !== false);
    services.value = svc.rows;
    sets.value = st.rows;
  } catch (e) { app.fail(e); }
  loadProducts();
}

/** Enter ในช่องค้นหา: ตรงบาร์โค้ด/SKU → ใส่ตะกร้าทันที (ใช้กับเครื่องสแกน) */
async function onEnter() {
  const code = q.value.trim();
  if (!code) return;
  try {
    const r = await api.get('/products', { active: 1, limit: 5, q: code });
    const hit = r.rows.find((p) => p.barcode === code || p.sku.toLowerCase() === code.toLowerCase());
    if (hit) { addProduct(hit); q.value = ''; return; }
    if (r.rows.length === 1) { addProduct(r.rows[0]); q.value = ''; }
  } catch (e) { app.fail(e); }
}

const catIcon = (id) => ({ 'Alloy wheels': 'mdi-tire', Tires: 'mdi-circle-double', Suspension: 'mdi-car-brake-abs', Lighting: 'mdi-car-light-high',
  'Body kits': 'mdi-car-side', 'Off-road': 'mdi-terrain', 'Pickup accessories': 'mdi-truck-outline' }[categories.value.find((c) => c.id === id)?.name_en] || 'mdi-package-variant-closed');
// ชื่อสินค้ามีสเปกอยู่แล้ว (ชื่อมาตรฐาน) บรรทัดรองจึงแสดง SKU + ยี่ห้อ
const specLine = (p) => p.brand?.name || '';
const setPrice = (s) => s.items.reduce((a, i) => a + priceOf(i.product) * i.qty, 0);

// ---------- ตะกร้า ----------
const cart = ref([]);
const flash = ref(null);
function bump(key) { flash.value = key; setTimeout(() => { if (flash.value === key) flash.value = null; }, 600); }

function addProduct(p, qty = 1) {
  const ex = cart.value.find((i) => i.item_type === 'product' && i.product_id === p.id);
  if (ex) ex.qty += qty;
  else cart.value.push({ key: `p${p.id}`, item_type: 'product', product_id: p.id, product: p, description: p.name, sku: p.sku, unit: p.unit, stock: p.stock_qty ?? 0, qty, unit_price_lak: priceOf(p), discount_lak: 0, touched: false });
  bump(`p${p.id}`);
}
function addSet(s) {
  for (const i of s.items) addProduct(i.product, i.qty);
  app.ok(t('pos.setAdded', { n: s.items.length, name: s.name }));
}
function addService(s) {
  cart.value.push({ key: `s${s.id}-${Date.now()}`, item_type: 'service', service_id: s.id, description: locName(s, locale.value), qty: 1, unit_price_lak: s.price, discount_lak: 0, touched: false });
  bump(cart.value.at(-1).key);
}
const inCart = (pid) => cart.value.filter((i) => i.product_id === pid).reduce((a, i) => a + i.qty, 0);
const setQty = (line, n) => { line.qty = Math.max(1, Math.min(100000, n || 1)); };
const removeLine = (k) => cart.value.splice(k, 1);
async function clearCart() {
  if (cart.value.length && !(await app.confirm(t('pos.clearTitle')))) return;
  cart.value = []; discount.value = 0; customer.value = null;
}

const lineTotal = (i) => (i.qty || 0) * (i.unit_price_lak || 0) - (i.discount_lak || 0);
const subtotal = computed(() => cart.value.reduce((a, i) => a + lineTotal(i), 0));
const discount = ref(0);
const total = computed(() => subtotal.value - (discount.value || 0));
const vat = computed(() => (app.settings.vat_enabled ? Math.round((total.value * app.settings.vat_rate) / (100 + app.settings.vat_rate)) : 0));
const count = computed(() => cart.value.reduce((a, i) => a + (i.qty || 0), 0));
const short = computed(() => cart.value.filter((i) => i.item_type === 'product' && i.qty > i.stock));
const editing = ref(null);

const problems = computed(() => {
  const p = [];
  if (!cart.value.length) return p;
  if (cart.value.some((i) => lineTotal(i) < 0)) p.push(t('sale.badDiscount'));
  if (total.value < 0) p.push(t('sale.badDiscount'));
  if (short.value.length) p.push(t('pos.shortStock'));
  return p;
});

// ---------- รับเงิน ----------
const payDlg = ref(false);
const term = ref('cash');
const method = ref('cash');
const cashIn = ref(null);
const multi = ref(false);
const lines = ref([]);
const busy = ref(false);
const done = ref(null);
const cartOpen = ref(false);

const roundUp = (v, step) => Math.ceil(v / step) * step;
const quickCash = computed(() => {
  const due = total.value;
  const opts = [due, roundUp(due, 10000), roundUp(due, 50000), roundUp(due, 100000), roundUp(due, 500000), roundUp(due, 1000000)];
  return [...new Set(opts)].filter((v) => v >= due).slice(0, 5);
});
const payments = computed(() => {
  if (term.value === 'credit' && !multi.value && !cashIn.value) return [];
  if (multi.value) return lines.value.filter((l) => l.amount);
  if (method.value === 'cash') return cashIn.value ? [{ method: 'cash', currency: 'LAK', amount: cashIn.value }] : [];
  return [{ method: method.value, currency: 'LAK', amount: term.value === 'credit' ? (cashIn.value || 0) : total.value }].filter((l) => l.amount);
});
const paidSimple = computed(() => (multi.value ? null : payments.value.reduce((a, l) => a + Number(l.amount), 0)));
const change = computed(() => (paidSimple.value !== null && method.value === 'cash' ? Math.max(0, paidSimple.value - total.value) : 0));
const payProblem = computed(() => {
  if (term.value === 'credit') return null;
  if (multi.value) return null; // PaymentLines แสดงยอดค้าง server ตรวจซ้ำ
  if (method.value === 'cash' && (cashIn.value || 0) < total.value) return t('pos.cashShort', { a: lak(total.value - (cashIn.value || 0)) });
  return null;
});
const canCredit = computed(() => !!customer.value);

function openPay() {
  if (!cart.value.length || problems.value.length) return;
  editing.value = null;
  term.value = 'cash'; method.value = 'cash'; cashIn.value = null; multi.value = false; lines.value = [];
  payDlg.value = true;
}
watch(method, () => { cashIn.value = method.value === 'cash' ? null : cashIn.value; });

async function submit(approve = false) {
  if (busy.value || payProblem.value) return;
  busy.value = true;
  try {
    const body = {
      customer_id: customer.value?.id || null, channel: 'store', payment_term: term.value, discount_lak: discount.value || 0, deliver_now: true,
      items: cart.value.map((i) => ({
        item_type: i.item_type, product_id: i.product_id, service_id: i.service_id, description: i.description, qty: i.qty,
        ...(i.touched ? { unit_price_lak: i.unit_price_lak || 0 } : {}), discount_lak: i.discount_lak || 0,
      })),
      payments: payments.value, approve_credit: approve,
    };
    const o = await api.post('/sales-orders', body);
    payDlg.value = false;
    done.value = { id: o.id, number: o.number, total: o.total_lak, paid: o.paid_lak, balance: o.balance_lak, change: change.value };
    cart.value = []; discount.value = 0; customer.value = null; cartOpen.value = false;
    loadAll(); // ยอดคงเหลือใหม่
  } catch (e) {
    if (e.code === 'CREDIT_LIMIT_EXCEEDED' && app.can('sales.approve_credit') && !approve) {
      busy.value = false;
      const d = e.details || {};
      if (await app.confirm(t('sale.creditOverTitle'), t('sale.creditOverText', { a: lak(d.exposure), b: lak(d.credit_limit) }))) return submit(true);
      return;
    }
    app.fail(e);
  } finally { busy.value = false; }
}
function newSale() { done.value = null; nextTick(() => searchEl.value?.focus()); }
const printReceipt = () => router.push({ name: 'order', params: { id: done.value.id }, query: { print: 'receipt' } });

// ---------- คีย์ลัด: F2 ค้นหา, F9 รับเงิน ----------
function onKey(e) {
  if (e.key === 'F2') { e.preventDefault(); searchEl.value?.focus(); }
  if (e.key === 'F9') { e.preventDefault(); if (!payDlg.value && !done.value) openPay(); }
}
onMounted(() => { loadAll(); searchCustomers(''); window.addEventListener('keydown', onKey); });
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="pos" :class="{ wide }">
    <!-- ===== ซ้าย: สินค้า ===== -->
    <section class="catalog">
      <div class="bar">
        <v-text-field
          ref="searchEl" v-model="q" :placeholder="$t('pos.search')" prepend-inner-icon="mdi-barcode-scan" clearable autofocus hide-details
          :aria-label="$t('pos.search')" class="search" @keydown.enter.prevent="onEnter"
        >
          <template #append-inner><kbd class="kbd">F2</kbd></template>
        </v-text-field>
        <v-btn variant="outlined" prepend-icon="mdi-file-document-edit-outline" :to="{ name: 'sell-order' }" class="more">{{ $t('pos.fullForm') }}</v-btn>
      </div>

      <div class="chips" role="tablist">
        <button type="button" class="chip" :class="{ on: tab === 'all' }" role="tab" @click="tab = 'all'">{{ $t('pos.all') }}</button>
        <button v-if="sets.length" type="button" class="chip" :class="{ on: tab === 'sets' }" role="tab" @click="tab = 'sets'">
          <v-icon size="16" icon="mdi-package-variant" />{{ $t('pos.sets') }}
        </button>
        <button v-for="c in categories" :key="c.id" type="button" class="chip" :class="{ on: tab === c.id }" role="tab" @click="tab = c.id">{{ locName(c, locale) }}</button>
        <button type="button" class="chip" :class="{ on: tab === 'services' }" role="tab" @click="tab = 'services'">
          <v-icon size="16" icon="mdi-wrench-outline" />{{ $t('pos.services') }}
        </button>
      </div>

      <div class="grid-wrap">
        <v-progress-linear v-if="loading" indeterminate color="primary" height="2" class="loader" />
        <div v-if="loadError" class="state">
          <v-icon icon="mdi-alert-circle-outline" color="error" size="32" />
          <div>{{ loadError.message }}</div>
          <v-btn variant="outlined" size="small" @click="loadProducts">{{ $t('c.retry') }}</v-btn>
        </div>
        <div v-else class="grid">
          <!-- ชุดสินค้า -->
          <button
            v-for="s in shownSets" :key="`set${s.id}`" type="button" class="tile set" :disabled="s.available < 1"
            :aria-label="`${s.name} ${lak(setPrice(s))} LAK`" @click="addSet(s)"
          >
            <div class="thumb set-thumb">
              <img v-if="s.items[0]?.product.images?.[0]" :src="s.items[0].product.images[0].path" alt="" loading="lazy">
              <v-icon v-else icon="mdi-package-variant" size="34" />
              <span class="badge">{{ $t('pos.setBadge', { n: s.items.reduce((a, i) => a + i.qty, 0) }) }}</span>
            </div>
            <div class="name">{{ s.name }}</div>
            <div class="meta">{{ s.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ''}${i.product.name}`).join(' + ') }}</div>
            <div class="foot">
              <span class="price">{{ lak(setPrice(s)) }}</span>
              <span class="stock" :class="{ out: s.available < 1 }">{{ s.available < 1 ? $t('pos.out') : $t('pos.setsLeft', { n: s.available }) }}</span>
            </div>
          </button>

          <!-- สินค้า -->
          <template v-if="showProducts">
            <button
              v-for="p in products" :key="p.id" type="button" class="tile" :class="{ flash: flash === `p${p.id}` }" :disabled="p.stock_qty < 1"
              :aria-label="`${p.name} ${lak(priceOf(p))} LAK`" @click="addProduct(p)"
            >
              <div class="thumb">
                <img v-if="p.images?.[0]" :src="p.images[0].path" alt="" loading="lazy">
                <v-icon v-else :icon="catIcon(p.category_id)" size="34" />
                <span v-if="inCart(p.id)" class="in-cart">{{ inCart(p.id) }}</span>
              </div>
              <div class="name">{{ p.name }}</div>
              <div class="meta">{{ p.sku }}<template v-if="specLine(p)"> · {{ specLine(p) }}</template></div>
              <div class="foot">
                <span class="price">{{ lak(priceOf(p)) }}</span>
                <span class="stock" :class="{ out: p.stock_qty < 1, low: p.stock_qty > 0 && p.stock_qty <= (p.min_stock || 0) }">
                  {{ p.stock_qty < 1 ? $t('pos.out') : $t('pos.left', { n: p.stock_qty, u: p.unit || '' }) }}
                </span>
              </div>
            </button>
          </template>

          <!-- บริการ -->
          <button v-for="s in shownServices" :key="`svc${s.id}`" type="button" class="tile svc" @click="addService(s)">
            <div class="thumb"><v-icon icon="mdi-wrench-outline" size="34" /></div>
            <div class="name">{{ locName(s, locale) }}</div>
            <div class="meta">{{ s.code }}</div>
            <div class="foot"><span class="price">{{ lak(s.price) }}</span><span class="stock">{{ $t('c.service') }}</span></div>
          </button>
        </div>
        <div v-if="!loadError && !loading && !shownSets.length && !shownServices.length && (!showProducts || !products.length)" class="state">
          <v-icon icon="mdi-magnify" size="32" class="muted" />
          <div class="muted">{{ q ? $t('pos.noMatch', { q }) : $t('c.empty') }}</div>
        </div>
      </div>
    </section>

    <!-- ===== ขวา: ตะกร้า ===== -->
    <component :is="wide ? 'aside' : VNavigationDrawer" v-bind="wide ? {} : { modelValue: cartOpen, location: 'right', temporary: true, width: 420 }" class="cart" @update:model-value="cartOpen = $event">
      <div class="cart-inner">
        <div class="cart-head">
          <v-autocomplete
            v-model="customer" :items="customers" :item-title="custTitle" return-object clearable no-filter hide-details :label="$t('c.customer')"
            :placeholder="$t('c.walkIn')" persistent-placeholder prepend-inner-icon="mdi-account-outline" @update:search="searchCustomers"
          />
          <div class="cust-meta">
            <span class="level" :class="level">{{ $t(`level.${level}`) }}</span>
            <span v-if="customer?.credit_limit" class="muted">{{ $t('sale.creditInfo', { a: lak(customer.credit_limit), d: customer.credit_days }) }}</span>
            <v-spacer />
            <v-btn v-if="cart.length" variant="text" size="small" prepend-icon="mdi-delete-outline" @click="clearCart">{{ $t('pos.clear') }}</v-btn>
            <v-btn v-if="!wide" icon="mdi-close" variant="text" size="small" :aria-label="$t('c.close')" @click="cartOpen = false" />
          </div>
        </div>

        <div class="lines">
          <div v-if="!cart.length" class="empty">
            <v-icon icon="mdi-cart-outline" size="40" />
            <div>{{ $t('pos.emptyCart') }}</div>
            <div class="small">{{ $t('pos.emptyHint') }}</div>
          </div>
          <div v-for="(i, k) in cart" :key="i.key" class="line" :class="{ flash: flash === i.key, warn: i.item_type === 'product' && i.qty > i.stock }">
            <div class="line-top">
              <button type="button" class="line-name" :aria-expanded="editing === i.key" @click="editing = editing === i.key ? null : i.key">
                <div class="ln">{{ i.description }}</div>
                <div class="small muted">
                  <template v-if="i.item_type === 'product'">{{ i.sku }} · {{ lak(i.unit_price_lak) }}<template v-if="i.discount_lak"> − {{ lak(i.discount_lak) }}</template></template>
                  <template v-else>{{ $t('c.service') }} · {{ lak(i.unit_price_lak) }}</template>
                </div>
                <div v-if="i.item_type === 'product' && i.qty > i.stock" class="small text-warning">{{ $t('pos.onlyLeft', { n: i.stock }) }}</div>
              </button>
              <div class="line-total num">{{ lak(lineTotal(i)) }}</div>
            </div>
            <div class="line-ctl">
              <div class="stepper">
                <button type="button" :aria-label="$t('pos.less')" :disabled="i.qty <= 1" @click="setQty(i, i.qty - 1)"><v-icon icon="mdi-minus" size="18" /></button>
                <input :value="i.qty" inputmode="numeric" :aria-label="$t('c.qty')" @change="setQty(i, parseInt($event.target.value.replace(/\D/g, ''), 10))">
                <button type="button" :aria-label="$t('pos.more')" @click="setQty(i, i.qty + 1)"><v-icon icon="mdi-plus" size="18" /></button>
              </div>
              <v-spacer />
              <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="removeLine(k)" />
            </div>
            <div v-if="editing === i.key && (canOverride || i.item_type === 'service')" class="line-edit">
              <MoneyInput v-model="i.unit_price_lak" :label="$t('c.unitPrice')" hide-details @update:model-value="i.touched = true" />
              <MoneyInput v-if="canOverride" v-model="i.discount_lak" :label="$t('c.discount')" hide-details />
            </div>
          </div>
        </div>

        <div class="totals">
          <div class="row"><span class="muted">{{ $t('pos.items', { n: count }) }}</span><span class="num">{{ lak(subtotal) }}</span></div>
          <div v-if="canOverride && cart.length" class="row align-center">
            <span class="muted">{{ $t('sale.billDiscount') }}</span>
            <MoneyInput v-model="discount" hide-details density="compact" class="disc" :aria-label="$t('sale.billDiscount')" />
          </div>
          <div v-if="vat" class="row small muted"><span>{{ $t('sale.vatIncluded', { r: app.settings.vat_rate }) }}</span><span class="num">{{ lak(vat) }}</span></div>
          <div v-for="p in problems" :key="p" class="problem">{{ p }}</div>
          <v-btn
            variant="flat" color="primary" size="x-large" block class="pay-btn" :disabled="!cart.length || !!problems.length || !canPay" @click="openPay"
          >
            <span class="pay-row"><span>{{ $t('pos.pay') }}</span><span class="num">{{ lak(total) }} <small>LAK</small></span></span>
          </v-btn>
          <div class="hint muted">F9 · {{ $t('pos.payHint') }}</div>
        </div>
      </div>
    </component>

    <!-- แถบล่างบนแท็บเล็ต/มือถือ -->
    <div v-if="!wide" class="mobile-bar">
      <v-btn variant="outlined" prepend-icon="mdi-cart-outline" @click="cartOpen = true">{{ $t('pos.cart') }} · {{ count }}</v-btn>
      <v-btn variant="flat" color="primary" class="flex-grow-1" :disabled="!cart.length || !!problems.length || !canPay" @click="openPay">
        {{ $t('pos.pay') }} · {{ lak(total) }}
      </v-btn>
    </div>

    <!-- ===== รับเงิน ===== -->
    <v-dialog v-model="payDlg" max-width="560" :persistent="busy">
      <v-card>
        <v-card-title class="pt-5 px-6">{{ $t('pay.title') }}</v-card-title>
        <v-card-text class="px-6">
          <div class="due">
            <div class="muted small">{{ $t('pay.due') }}</div>
            <div class="due-amt num">{{ lak(total) }} <small>LAK</small></div>
          </div>

          <v-btn-toggle v-if="canCredit" v-model="term" mandatory divided variant="outlined" class="w-100 mb-4 seg">
            <v-btn value="cash" class="flex-grow-1">{{ $t('term.cash') }}</v-btn>
            <v-btn value="credit" class="flex-grow-1">{{ $t('term.credit') }}</v-btn>
          </v-btn-toggle>
          <div v-if="term === 'credit'" class="small muted mb-3">{{ $t('pos.creditHint') }}</div>

          <template v-if="!multi">
            <div class="methods">
              <button v-for="mth in ['cash', 'transfer', 'qr', 'card']" :key="mth" type="button" class="mth" :class="{ on: method === mth }" @click="method = mth">
                <v-icon :icon="{ cash: 'mdi-cash', transfer: 'mdi-bank-transfer', qr: 'mdi-qrcode', card: 'mdi-credit-card-outline' }[mth]" size="22" />
                <span>{{ $t(`method.${mth}`) }}</span>
              </button>
            </div>
            <template v-if="method === 'cash' || term === 'credit'">
              <MoneyInput v-model="cashIn" :label="term === 'credit' ? $t('pos.payNow') : $t('pay.received')" suffix="LAK" class="cash-in mt-4" autofocus @keydown.enter="submit(false)" />
              <div v-if="method === 'cash' && term === 'cash'" class="quick">
                <button v-for="v in quickCash" :key="v" type="button" class="qbtn" @click="cashIn = v">{{ v === total ? $t('pos.exact') : lak(v) }}</button>
              </div>
            </template>
            <div v-else class="small muted mt-3">{{ $t('pos.nonCashHint', { a: lak(total) }) }}</div>
            <div v-if="change" class="change"><span>{{ $t('pay.change') }}</span><span class="num">{{ lak(change) }} LAK</span></div>
          </template>
          <PaymentLines v-else v-model="lines" :due="total" />

          <v-btn variant="text" size="small" color="primary" class="mt-3 px-0" :prepend-icon="multi ? 'mdi-arrow-left' : 'mdi-cash-multiple'" @click="multi = !multi; lines = multi ? [{ method: 'cash', currency: 'LAK', amount: null }] : []">
            {{ multi ? $t('pos.simplePay') : $t('pos.multiPay') }}
          </v-btn>
          <v-alert v-if="payProblem" type="warning" variant="tonal" density="compact" class="mt-3">{{ payProblem }}</v-alert>
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-btn variant="text" :disabled="busy" @click="payDlg = false">{{ $t('c.cancel') }}</v-btn>
          <v-spacer />
          <v-btn variant="flat" color="primary" size="large" :loading="busy" :disabled="!!payProblem" prepend-icon="mdi-check" @click="submit(false)">
            {{ $t('pos.confirmPay') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ===== สำเร็จ ===== -->
    <v-dialog :model-value="!!done" max-width="420" persistent>
      <v-card v-if="done" class="text-center pa-6">
        <v-icon icon="mdi-check-circle" color="success" size="56" class="mx-auto" />
        <div class="text-h6 mt-2">{{ $t('pos.doneTitle') }}</div>
        <div class="muted">{{ done.number }}</div>
        <div class="done-grid">
          <span class="muted">{{ $t('c.grandTotal') }}</span><span class="num">{{ lak(done.total) }}</span>
          <span class="muted">{{ $t('pay.received') }}</span><span class="num">{{ lak(done.paid + done.change) }}</span>
          <template v-if="done.change"><span class="muted">{{ $t('pay.change') }}</span><span class="num big">{{ lak(done.change) }}</span></template>
          <template v-if="done.balance"><span class="muted">{{ $t('c.balance') }}</span><span class="num text-warning">{{ lak(done.balance) }}</span></template>
        </div>
        <div class="d-flex flex-column ga-2 mt-4">
          <v-btn variant="flat" color="primary" size="large" prepend-icon="mdi-printer-outline" @click="printReceipt">{{ $t('pos.printReceipt') }}</v-btn>
          <v-btn variant="outlined" size="large" prepend-icon="mdi-cart-plus" @click="newSale">{{ $t('pos.newSale') }}</v-btn>
        </div>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.pos { display: grid; grid-template-columns: minmax(0, 1fr); height: calc(100dvh - 64px); background: var(--c-bg); }
.pos.wide { grid-template-columns: minmax(0, 1fr) 400px; }
.catalog { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: var(--sp-4) var(--sp-4) 0; }
.bar { display: flex; gap: var(--sp-3); align-items: center; }
.search { flex: 1; }
.search :deep(.v-field) { background: var(--c-surface); }
.kbd { font: 600 11px/1 var(--font); color: var(--c-muted); border: 1px solid var(--c-border); border-radius: 4px; padding: 3px 5px; }
@media (max-width: 700px) { .more { display: none; } }

.chips { display: flex; gap: var(--sp-2); overflow-x: auto; padding: var(--sp-3) 0; scrollbar-width: none; }
.chips::-webkit-scrollbar { display: none; }
.chip {
  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; height: 34px; padding: 0 var(--sp-3); border-radius: 999px;
  border: 1px solid var(--c-border); background: var(--c-surface); color: var(--c-text); font-size: var(--fs-sm);
}
.chip:hover { border-color: #c9ced6; }
.chip.on { background: var(--c-primary); border-color: var(--c-primary); color: #fff; }
.chip:focus-visible, .tile:focus-visible, .mth:focus-visible, .qbtn:focus-visible { outline: 2px solid var(--c-accent); outline-offset: 2px; }

.grid-wrap { position: relative; flex: 1; overflow-y: auto; padding-bottom: var(--sp-4); }
.loader { position: sticky; top: 0; z-index: 1; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(176px, 1fr)); gap: var(--sp-3); }
.tile {
  display: flex; flex-direction: column; text-align: left; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r-md);
  padding: var(--sp-2); gap: 2px; transition: border-color 0.12s, transform 0.08s; min-width: 0;
}
.tile:hover:not(:disabled) { border-color: var(--c-primary); }
.tile:active:not(:disabled) { transform: scale(0.98); }
.tile:disabled { opacity: 0.55; cursor: not-allowed; }
.tile.flash { border-color: var(--c-accent); box-shadow: 0 0 0 2px rgba(226, 112, 42, 0.25); }
.thumb {
  position: relative; aspect-ratio: 4 / 3; border-radius: var(--r-sm); background: #f0f2f5; display: grid; place-items: center; color: #98a2b3;
  overflow: hidden; margin-bottom: var(--sp-1);
}
.thumb img { width: 100%; height: 100%; object-fit: cover; }
.set-thumb { background: var(--c-primary-soft); color: var(--c-primary); }
.badge { position: absolute; left: 6px; top: 6px; background: var(--c-primary); color: #fff; font-size: 12px; padding: 1px 8px; border-radius: 999px; }
.in-cart { position: absolute; right: 6px; top: 6px; min-width: 24px; height: 24px; border-radius: 12px; background: var(--c-accent); color: #fff; font-size: 13px; font-weight: 600; display: grid; place-items: center; padding: 0 6px; }
.name { font-weight: 600; font-size: var(--fs-sm); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2.9em; }
.meta { font-size: 12px; color: var(--c-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.foot { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-2); margin-top: auto; padding-top: var(--sp-1); }
.price { font-weight: 700; font-variant-numeric: tabular-nums; color: var(--c-primary); }
.stock { font-size: 12px; color: var(--c-muted); white-space: nowrap; }
.stock.low { color: var(--c-warning); }
.stock.out { color: var(--c-error); }
.state { display: flex; flex-direction: column; align-items: center; gap: var(--sp-2); padding: var(--sp-8) 0; text-align: center; }

.cart { background: var(--c-surface); border-left: 1px solid var(--c-border); min-height: 0; }
aside.cart { display: flex; flex-direction: column; }
.cart-inner { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.cart-head { padding: var(--sp-4) var(--sp-4) var(--sp-2); border-bottom: 1px solid var(--c-border); }
.cust-meta { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-2); font-size: var(--fs-xs); min-height: 28px; }
.level { padding: 1px 8px; border-radius: 999px; background: #f0f2f5; color: var(--c-text); font-weight: 600; }
.level.wholesale { background: #e8f2ec; color: var(--c-success); }
.level.dealer { background: #fdf0e7; color: #a4521d; }
.lines { flex: 1; overflow-y: auto; padding: var(--sp-2) var(--sp-4); }
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-1); color: var(--c-muted); padding: var(--sp-8) var(--sp-4); text-align: center; }
.small { font-size: var(--fs-xs); }
.line { padding: var(--sp-3) 0; border-bottom: 1px solid var(--c-border); transition: background 0.3s; }
.line.flash { background: #fff7f1; }
.line-top { display: flex; gap: var(--sp-3); align-items: flex-start; }
.line-name { flex: 1; text-align: left; min-width: 0; }
.ln { font-weight: 600; font-size: var(--fs-sm); line-height: 1.45; }
.line-total { font-weight: 600; }
.line-ctl { display: flex; align-items: center; margin-top: var(--sp-2); }
.stepper { display: inline-flex; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.stepper button { width: 36px; height: 34px; display: grid; place-items: center; }
.stepper button:hover:not(:disabled) { background: var(--c-primary-soft); }
.stepper button:disabled { opacity: 0.35; }
.stepper input { width: 52px; text-align: center; font-variant-numeric: tabular-nums; border-left: 1px solid var(--c-border); border-right: 1px solid var(--c-border); outline: none; }
.line-edit { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); margin-top: var(--sp-2); }
.totals { border-top: 1px solid var(--c-border); padding: var(--sp-3) var(--sp-4) var(--sp-4); }
.row { display: flex; justify-content: space-between; gap: var(--sp-3); padding: 2px 0; }
.disc { max-width: 150px; }
.problem { font-size: var(--fs-xs); color: var(--c-warning); padding: var(--sp-1) 0; }
.pay-btn { margin-top: var(--sp-3); height: 60px !important; font-size: var(--fs-md); font-weight: 600; }
.pay-btn :deep(.v-btn__content) { width: 100%; }
.pay-row { display: flex; width: 100%; justify-content: space-between; align-items: baseline; gap: var(--sp-3); }
.pay-btn small { font-size: var(--fs-xs); font-weight: 400; opacity: 0.8; }
.hint { font-size: 12px; text-align: center; margin-top: var(--sp-2); }

.mobile-bar {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4);
  background: var(--c-surface); border-top: 1px solid var(--c-border);
}
.pos:not(.wide) .catalog { padding-bottom: 72px; }

.due { text-align: center; padding: var(--sp-3) 0 var(--sp-4); }
.due-amt { font-size: 34px; font-weight: 700; text-align: center; color: var(--c-primary); line-height: 1.3; }
.due-amt small { font-size: var(--fs-sm); font-weight: 400; color: var(--c-muted); }
.methods { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--sp-2); }
.mth { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: var(--sp-3) var(--sp-1); border: 1px solid var(--c-border); border-radius: var(--r-sm); font-size: var(--fs-xs); }
.mth:hover { border-color: #c9ced6; }
.mth.on { border-color: var(--c-primary); background: var(--c-primary-soft); color: var(--c-primary); font-weight: 600; }
.cash-in :deep(input) { font-size: 22px; font-weight: 600; }
.quick { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.qbtn { flex: 1 1 auto; min-width: 96px; height: 40px; border: 1px solid var(--c-border); border-radius: var(--r-sm); font-variant-numeric: tabular-nums; font-weight: 600; }
.qbtn:hover { border-color: var(--c-primary); background: var(--c-primary-soft); }
.change { display: flex; justify-content: space-between; margin-top: var(--sp-4); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); background: #e8f2ec; color: var(--c-success); font-weight: 700; font-size: var(--fs-lg); }
.seg :deep(.v-btn) { text-transform: none; }
.done-grid { display: grid; grid-template-columns: 1fr auto; gap: var(--sp-1) var(--sp-4); text-align: left; margin-top: var(--sp-4); padding: var(--sp-3) var(--sp-4); background: var(--c-bg); border-radius: var(--r-sm); }
.done-grid .big { font-size: var(--fs-lg); font-weight: 700; color: var(--c-success); }
</style>
