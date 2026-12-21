<script setup>
// ຕັ້ງປະກັນສິນຄ້າ (กฎ C69): ตั้งประกัน เดือน / กม. / เงื่อนไข หลายสินค้าในตารางเดียว — แบบเดียวกับหน้าตั้งราคาขาย (C63)
// ตัวช่วยด้านบน: พิมพ์ครั้งเดียว ใส่ให้แถวที่เลือกหรือทุกแถว · ยังไม่บันทึกจนกดบันทึก · ประกันใหม่ใช้กับบิลใหม่ (บิลเก่าไม่เปลี่ยน C17)
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { num, locName } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';

const app = useApp();
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const NUM_KEYS = ['warranty_months', 'warranty_km'];
const KEYS = [...NUM_KEYS, 'warranty_terms'];
const MAX = { warranty_months: 600, warranty_km: 10000000 };

const filter = ref(route.query.receipt_id ? 'receipt' : (route.query.filter || 'none')); // none | receipt | all
const receiptId = ref(route.query.receipt_id ? Number(route.query.receipt_id) : null);
const receiptNo = ref(route.query.receipt_no || '');
const categoryId = ref(route.query.category_id ? Number(route.query.category_id) : null);
const q = ref(route.query.q || '');
const categories = ref([]);
const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const saving = ref(false);
const selected = ref([]);

// ค่าในช่อง: ตัวเลขเก็บเป็นข้อความ ('' = 0 ไม่มีประกัน) · เงื่อนไขเป็นข้อความ
const toV = (p) => ({ warranty_months: p.warranty_months ? String(p.warranty_months) : '', warranty_km: p.warranty_km ? String(p.warranty_km) : '', warranty_terms: p.warranty_terms || '' });

let seq = 0;
async function load() {
  const my = ++seq;
  loading.value = true;
  try {
    const params = { limit: 500, active: '1', q: q.value || undefined, category_id: categoryId.value || undefined };
    if (filter.value === 'none') params.no_warranty = '1';
    if (filter.value === 'receipt' && receiptId.value) params.receipt_id = receiptId.value;
    const res = await api.get('/products', params);
    if (my !== seq) return;
    rows.value = res.rows.map((p) => ({ p, orig: toV(p), v: toV(p) }));
    total.value = res.count;
    selected.value = [];
  } catch (e) { app.fail(e); } finally { if (my === seq) loading.value = false; }
}
async function reloadAsk() {
  if (dirty.value.length && !(await app.confirm(t('wg.discardTitle'), t('pg.discardText', { n: dirty.value.length })))) return false;
  await load();
  return true;
}
function syncQuery() {
  router.replace({ query: { filter: filter.value === 'none' ? undefined : filter.value, category_id: categoryId.value || undefined, q: q.value || undefined,
    ...(filter.value === 'receipt' && receiptId.value ? { receipt_id: receiptId.value, receipt_no: receiptNo.value || undefined } : {}) } });
}
let qTimer = null;
let prevFilter = { filter: filter.value, categoryId: categoryId.value, q: q.value };
let reverting = false;
watch([filter, categoryId, q], async (now, before) => {
  if (reverting) { reverting = false; return; }
  clearTimeout(qTimer);
  qTimer = setTimeout(async () => {
    if (!(await reloadAsk())) { reverting = true; [filter.value, categoryId.value, q.value] = [prevFilter.filter, prevFilter.categoryId, prevFilter.q]; return; }
    prevFilter = { filter: filter.value, categoryId: categoryId.value, q: q.value };
    syncQuery();
  }, now[2] !== before[2] ? 300 : 0);
});

onMounted(async () => {
  load();
  try { categories.value = (await api.get('/categories', { limit: 200 })).rows.filter((c) => c.is_active !== false); } catch (e) { app.fail(e); }
  window.addEventListener('beforeunload', onUnload);
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload));
const onUnload = (e) => { if (dirty.value.length) { e.preventDefault(); e.returnValue = ''; } };
onBeforeRouteLeave(async () => (dirty.value.length ? app.confirm(t('wg.discardTitle'), t('pg.discardText', { n: dirty.value.length })) : true));

// ----- ตรวจ / ที่เปลี่ยน -----
const intOk = (v, k) => v === '' || (/^\d+$/.test(String(v).trim()) && Number(v) <= MAX[k]);
const bad = (r, k) => NUM_KEYS.includes(k) ? !intOk(r.v[k], k) : String(r.v[k]).trim().length > 255;
const same = (r, k) => (NUM_KEYS.includes(k) ? Number(r.v[k] || 0) === Number(r.orig[k] || 0) : String(r.v[k]).trim() === String(r.orig[k]).trim());
const changedKeys = (r) => KEYS.filter((k) => !same(r, k));
const dirty = computed(() => rows.value.filter((r) => changedKeys(r).length));
const badN = computed(() => rows.value.filter((r) => KEYS.some((k) => bad(r, k))).length);
const name = (p) => (p.variant_name ? `${p.name} ${p.variant_name}` : p.name);

const grid = ref(null);
function onEnter(e, ri, col) {
  e.preventDefault();
  const next = grid.value?.querySelector(`[data-cell="${ri + 1}-${col}"] input`);
  if (next) { next.focus(); next.select(); }
}

// ----- ตัวช่วย: พิมพ์ครั้งเดียว ใส่ให้แถวที่เลือก/ทุกแถว (ช่องว่าง = ไม่แตะ) -----
const h = ref({ warranty_months: '', warranty_km: '', warranty_terms: '' });
const hBad = computed(() => !intOk(h.value.warranty_months, 'warranty_months') || !intOk(h.value.warranty_km, 'warranty_km') || h.value.warranty_terms.length > 255);
const hEmpty = computed(() => KEYS.every((k) => String(h.value[k]).trim() === ''));
function applyAll() {
  if (hBad.value || hEmpty.value) return;
  const target = selected.value.length ? rows.value.filter((r) => selected.value.includes(r.p.id)) : rows.value;
  for (const r of target) for (const k of KEYS) if (String(h.value[k]).trim() !== '') r.v[k] = String(h.value[k]).trim();
  app.ok(t('wg.applied', { n: target.length }));
}

// ----- บันทึก -----
async function save() {
  if (badN.value) { app.warn(t('wg.fixBad', { n: badN.value })); return; }
  const items = dirty.value.map((r) => ({ id: r.p.id, ...Object.fromEntries(changedKeys(r).map((k) => [k, NUM_KEYS.includes(k) ? Number(r.v[k] || 0) : String(r.v[k]).trim()])) }));
  if (!items.length) return;
  saving.value = true;
  try {
    const res = await api.post('/products/warranty', { items });
    for (const r of dirty.value) for (const k of KEYS) r.orig[k] = NUM_KEYS.includes(k) ? (Number(r.v[k] || 0) ? String(Number(r.v[k])) : '') : String(r.v[k]).trim();
    for (const r of rows.value) r.v = { ...r.orig };
    app.ok(t('wg.saved', { n: res.updated }));
    if (filter.value === 'none') await load(); // ตั้งแล้วออกจากรายการ "ยังไม่มีประกัน"
  } catch (e) { app.fail(e); } finally { saving.value = false; }
}
function undoAll() { for (const r of rows.value) r.v = { ...r.orig }; }

const allSel = computed({
  get: () => rows.value.length > 0 && selected.value.length === rows.value.length,
  set: (v) => { selected.value = v ? rows.value.map((r) => r.p.id) : []; },
});
const catItems = computed(() => categories.value.map((c) => ({ value: c.id, title: locName(c, locale.value) })));
const COLS = [
  { k: 'warranty_months', label: 'wg.months', ph: '0', mode: 'numeric' },
  { k: 'warranty_km', label: 'wg.km', ph: '0', mode: 'numeric' },
  { k: 'warranty_terms', label: 'prod.wTerms', ph: '', mode: 'text' },
];
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('wg.title')" :subtitle="$t('wg.sub')" :back="{ name: 'products' }">
      <v-btn v-if="dirty.length" variant="text" @click="undoAll">{{ $t('pg.undo') }}</v-btn>
      <v-btn variant="flat" color="primary" prepend-icon="mdi-content-save" :loading="saving" :disabled="!dirty.length" data-testid="wg-save" @click="save">
        {{ dirty.length ? $t('pg.saveN', { n: dirty.length }) : $t('pg.save') }}
      </v-btn>
    </PageHeader>

    <div class="card card-pad mb-3 wg-filters">
      <v-btn-toggle v-model="filter" mandatory density="comfortable" variant="outlined" divided color="primary" class="wg-toggle">
        <v-btn value="none" data-testid="wg-f-none">{{ $t('wg.fNone') }}</v-btn>
        <v-btn v-if="receiptId" value="receipt" data-testid="wg-f-receipt">{{ $t('pg.fReceipt', { n: receiptNo || receiptId }) }}</v-btn>
        <v-btn value="all" data-testid="wg-f-all">{{ $t('pg.fAll') }}</v-btn>
      </v-btn-toggle>
      <v-select v-model="categoryId" :items="catItems" :label="$t('prod.category')" clearable hide-details density="compact" class="wg-cat" />
      <v-text-field v-model="q" :label="$t('c.search')" prepend-inner-icon="mdi-magnify" clearable hide-details density="compact" class="wg-q" />
    </div>

    <div class="card card-pad mb-3 wg-help" data-testid="wg-helper">
      <div class="d-flex align-center ga-2 mb-2"><v-icon icon="mdi-shield-check-outline" class="muted" /><span class="font-weight-medium">{{ $t('wg.helper') }}</span></div>
      <div class="wg-help-row">
        <v-text-field v-model="h.warranty_months" :label="$t('wg.months')" inputmode="numeric" hide-details="auto" density="compact" class="wg-h-num" data-testid="wg-h-months"
          :error-messages="intOk(h.warranty_months, 'warranty_months') ? [] : [$t('wg.badMonths')]" @keydown.enter.prevent="applyAll" />
        <v-text-field v-model="h.warranty_km" :label="$t('wg.km')" inputmode="numeric" hide-details="auto" density="compact" class="wg-h-num" data-testid="wg-h-km"
          :error-messages="intOk(h.warranty_km, 'warranty_km') ? [] : [$t('wg.badKm')]" @keydown.enter.prevent="applyAll" />
        <v-text-field v-model="h.warranty_terms" :label="$t('prod.wTerms')" hide-details density="compact" counter="255" class="wg-h-terms" data-testid="wg-h-terms" @keydown.enter.prevent="applyAll" />
        <v-btn variant="tonal" color="primary" :disabled="hBad || hEmpty || !rows.length" data-testid="wg-apply" @click="applyAll">
          {{ selected.length ? $t('pg.applySel', { n: selected.length }) : $t('pg.applyAll', { n: rows.length }) }}
        </v-btn>
      </div>
      <div class="small muted mt-2">{{ $t('wg.helperHint') }}</div>
    </div>

    <v-alert v-if="badN" type="error" variant="tonal" density="compact" class="mb-3" data-testid="wg-bad">{{ $t('wg.fixBad', { n: badN }) }}</v-alert>

    <div class="card">
      <div v-if="loading" class="pa-6 text-center"><v-progress-circular indeterminate color="primary" /></div>
      <div v-else-if="!rows.length" class="pa-8 text-center muted" data-testid="wg-empty">{{ filter === 'none' ? $t('wg.emptyNone') : $t('c.empty') }}</div>
      <template v-else>
        <div class="wg-scroll">
          <table ref="grid" class="wg-table">
            <thead>
              <tr>
                <th class="c-sel"><v-checkbox-btn v-model="allSel" density="compact" :aria-label="$t('pg.selAll')" /></th>
                <th class="c-hname">{{ $t('c.item') }}</th>
                <th class="num">{{ $t('prod.stock') }}</th>
                <th v-for="c in COLS" :key="c.k" :class="c.mode === 'numeric' ? 'num' : ''">{{ $t(c.label) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, ri) in rows" :key="r.p.id" :class="{ chg: changedKeys(r).length }" data-testid="wg-row">
                <td class="c-sel"><v-checkbox-btn v-model="selected" :value="r.p.id" density="compact" :aria-label="name(r.p)" /></td>
                <td class="c-name">
                  <div class="nm">{{ name(r.p) }}</div>
                  <div class="small muted"><span class="num">{{ r.p.sku }}</span><template v-if="r.p.category"> · {{ locName(r.p.category, locale) }}</template></div>
                </td>
                <td class="num c-stock" :data-label="$t('prod.stock')">{{ num(r.p.stock_qty) }}</td>
                <td v-for="(c, ci) in COLS" :key="c.k" :class="[`c-in c-in${ci}`, { 'c-terms': c.mode === 'text' }]" :data-label="$t(c.label)" :data-cell="`${ri}-${ci}`" @keydown.enter="onEnter($event, ri, ci)">
                  <v-text-field
                    v-model="r.v[c.k]" density="compact" hide-details :inputmode="c.mode" :placeholder="c.ph" :aria-label="`${$t(c.label)} ${name(r.p)}`"
                    :class="{ was: !same(r, c.k), bad: bad(r, c.k), 'text-right-input': c.mode === 'numeric' }"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="wg-foot small muted">
          <span><v-icon icon="mdi-keyboard-outline" size="16" /> {{ $t('pg.keys') }}</span>
          <v-spacer />
          <span v-if="total > rows.length">{{ $t('pg.more', { n: rows.length, t: total }) }}</span>
          <span v-else>{{ $t('pg.count', { n: rows.length }) }}</span>
        </div>
      </template>
    </div>
    <!-- มือถือ: แถบบันทึกติดล่างจอเมื่อมีที่แก้ (ปุ่มบนหัวหน้าอยู่ไกล + ป้ายแจ้งเตือนบังได้) -->
    <div v-if="dirty.length" class="m-savebar" data-testid="wg-savebar">
      <v-btn variant="text" @click="undoAll">{{ $t('pg.undo') }}</v-btn>
      <v-btn variant="flat" color="primary" prepend-icon="mdi-content-save" :loading="saving" class="flex-grow-1" data-testid="wg-save-m" @click="save">{{ $t('pg.saveN', { n: dirty.length }) }}</v-btn>
    </div>
  </div>
</template>

<style scoped>
.wg-filters { display: flex; flex-wrap: wrap; gap: var(--sp-3); align-items: center; }
.wg-cat { max-width: 240px; min-width: 180px; }
.wg-q { max-width: 320px; min-width: 200px; }
.wg-help-row { display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-3); align-items: flex-start; }
.wg-h-num { max-width: 160px; min-width: 120px; }
.wg-h-terms { flex: 1 1 260px; min-width: 200px; }
.wg-scroll { overflow-x: auto; }
.wg-table { width: 100%; border-collapse: collapse; min-width: 820px; }
.wg-table th { font-size: 12.5px; font-weight: 600; color: var(--c-muted); text-align: left; padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border-strong); white-space: nowrap; }
.wg-table th.num, .wg-table td.num { text-align: right; }
.wg-table td { padding: 4px var(--sp-3); border-bottom: 1px solid var(--c-border); vertical-align: middle; }
.wg-table tr.chg td { background: color-mix(in srgb, var(--c-warning) 12%, transparent); }
.c-sel { width: 44px; }
.c-name { min-width: 220px; max-width: 320px; }
.c-name .nm { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c-in { width: 130px; min-width: 110px; }
.c-in.c-terms { width: auto; min-width: 220px; }
.c-in .was :deep(input) { font-weight: 600; }
.c-in .text-right-input :deep(input) { text-align: right; }
.c-in .bad :deep(.v-field) { box-shadow: inset 0 0 0 2px rgb(var(--v-theme-error)); }
.wg-foot { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--c-border); }
@media (max-width: 700px) { .wg-toggle { width: 100%; height: auto !important; } .wg-toggle .v-btn { flex: 1 1 0; min-width: 0; height: auto !important; min-height: 40px; padding-inline: 6px; } .wg-toggle :deep(.v-btn__content) { white-space: normal; line-height: 1.25; } .wg-cat, .wg-q { max-width: none; flex: 1 1 100%; } .wg-h-num { flex: 1 1 40%; max-width: none; } }
/* มือถือ: แถวละการ์ด — ชื่อ+คงเหลือ / เดือน+กม. / เงื่อนไขเต็มแถว (แบบเดียวกับหน้าตั้งราคาขาย) */
@media (max-width: 600px) {
  .wg-table { min-width: 0; display: block; }
  .wg-table thead, .wg-table tbody { display: block; }
  .wg-table thead tr { display: flex; align-items: center; border-bottom: 1px solid var(--c-border-strong); }
  .wg-table thead th { border: 0; }
  .wg-table thead th:not(.c-sel):not(.c-hname) { display: none; }
  .wg-table tbody tr { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); column-gap: var(--sp-2); row-gap: 6px; padding: var(--sp-3); border-bottom: 1px solid var(--c-border); }
  .wg-table tbody td { display: block; padding: 0; border: 0; }
  .wg-table tbody tr.chg { background: color-mix(in srgb, var(--c-warning) 12%, transparent); }
  .wg-table tbody tr.chg td { background: transparent; }
  .wg-table tbody td.c-sel { grid-column: 1 / 2; width: auto; }
  .wg-table tbody td.c-name { grid-column: 2 / 6; min-width: 0; max-width: none; }
  .wg-table tbody td.c-name .nm { white-space: normal; }
  .wg-table tbody td.c-stock { grid-column: 6 / 7; }
  .wg-table tbody td.c-in { width: auto; min-width: 0; }
  .wg-table tbody td.c-in0 { grid-column: 1 / 4; }
  .wg-table tbody td.c-in1 { grid-column: 4 / 7; }
  .wg-table tbody td.c-in2 { grid-column: 1 / 7; }
  .wg-table tbody td[data-label]::before { content: attr(data-label); display: block; font-size: 12px; color: var(--c-muted); text-align: inherit; }
}
.m-savebar { display: none; }
@media (max-width: 600px) {
  .m-savebar { display: flex; gap: var(--sp-2); align-items: center; position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; padding: var(--sp-2) var(--sp-3) calc(var(--sp-2) + env(safe-area-inset-bottom)); background: var(--c-surface); border-top: 1px solid var(--c-border-strong); box-shadow: 0 -4px 16px rgb(0 0 0 / 0.25); }
  .page:has(.m-savebar) { padding-bottom: 80px; }
}
</style>
