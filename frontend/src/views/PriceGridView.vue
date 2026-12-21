<script setup>
// ຕັ້ງລາຄາຂາຍ (กฎ C63): ตั้งราคาปลีก/ส่ง/ตัวแทน หลายสินค้าในตารางเดียว — Enter ลงแถวถัดไป, บันทึกทีเดียว
// ตัวช่วย: ราคาปลีก = ต้นทุนล่าสุด + % แล้วปัดขึ้น (เฉพาะผู้เห็นต้นทุน) · เงินเป็นสตางค์จำนวนเต็ม ไม่ใช้ float
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, num, locName } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import MoneyInput from '../components/MoneyInput.vue';

const app = useApp();
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const showCost = app.can('cost.view');
const KEYS = ['price_retail', 'price_wholesale', 'price_dealer'];

const filter = ref(route.query.receipt_id ? 'receipt' : (route.query.filter || 'noprice')); // noprice | receipt | all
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

// ----- โหลด -----
let seq = 0;
async function load() {
  const my = ++seq;
  loading.value = true;
  try {
    const params = { limit: 500, active: '1', q: q.value || undefined, category_id: categoryId.value || undefined };
    if (filter.value === 'noprice') params.no_price = '1';
    if (filter.value === 'receipt' && receiptId.value) params.receipt_id = receiptId.value;
    const res = await api.get('/products', params);
    if (my !== seq) return;
    rows.value = res.rows.map((p) => ({ p, orig: Object.fromEntries(KEYS.map((k) => [k, p[k] || 0])), v: Object.fromEntries(KEYS.map((k) => [k, p[k] || null])) }));
    total.value = res.count;
    selected.value = [];
  } catch (e) { app.fail(e); } finally { if (my === seq) loading.value = false; }
}
async function reloadAsk() {
  if (dirty.value.length && !(await app.confirm(t('pg.discardTitle'), t('pg.discardText', { n: dirty.value.length })))) return false;
  await load();
  return true;
}
function syncQuery() {
  const query = { filter: filter.value === 'noprice' ? undefined : filter.value, category_id: categoryId.value || undefined, q: q.value || undefined,
    ...(filter.value === 'receipt' && receiptId.value ? { receipt_id: receiptId.value, receipt_no: receiptNo.value || undefined } : {}) };
  router.replace({ query });
}
let qTimer = null;
let prevFilter = { filter: filter.value, categoryId: categoryId.value, q: q.value };
let reverting = false; // ผู้ใช้ไม่ยอมทิ้งที่แก้ → คืนตัวกรองเดิม (ไม่โหลดใหม่)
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
onBeforeRouteLeave(async () => (dirty.value.length ? app.confirm(t('pg.discardTitle'), t('pg.discardText', { n: dirty.value.length })) : true));

// ----- แก้ / ที่เปลี่ยน -----
const changedKeys = (r) => KEYS.filter((k) => r.v[k] !== null && r.v[k] !== undefined && Number(r.v[k]) !== Number(r.orig[k]));
const dirty = computed(() => rows.value.filter((r) => changedKeys(r).length));
const margin = (r) => {
  const price = Number(r.v.price_retail) || 0; const cost = Number(r.p.cost_price) || 0;
  if (!price || !cost) return null;
  return Math.round(((price - cost) * 1000) / price) / 10;
};
const name = (p) => (p.variant_name ? `${p.name} ${p.variant_name}` : p.name);

// Enter = ช่องเดียวกันแถวถัดไป (เหมือนพิมพ์ใน Excel)
const grid = ref(null);
function onEnter(e, ri, col) {
  e.preventDefault();
  const next = grid.value?.querySelector(`[data-cell="${ri + 1}-${col}"] input`);
  if (next) { next.focus(); next.select(); } // แถวสุดท้าย: อยู่ที่เดิม (บันทึกด้วยปุ่มเท่านั้น)
}

// ----- ตัวช่วย: ต้นทุน + % ปัดขึ้น -----
const markup = ref(null);
const step = ref(100); // บาท
const STEPS = [1, 10, 50, 100, 500, 1000];
const markupBad = computed(() => markup.value === null || markup.value === '' || !/^\d{1,4}(\.\d)?$/.test(String(markup.value)));
function applyMarkup() {
  if (markupBad.value) return;
  const pct10 = Math.round(Number(markup.value) * 10); // % × 10 (ทศนิยม 1 ตำแหน่ง)
  const unit = step.value * 100; // สตางค์
  const target = selected.value.length ? rows.value.filter((r) => selected.value.includes(r.p.id)) : rows.value;
  let set = 0; let noCost = 0;
  for (const r of target) {
    const cost = Number(r.p.cost_price) || 0;
    if (!cost) { noCost += 1; continue; }
    const raw = Math.ceil((cost * (1000 + pct10)) / 1000); // สตางค์ ปัดขึ้น
    r.v.price_retail = Math.ceil(raw / unit) * unit;
    set += 1;
  }
  if (noCost) app.warn(t('pg.markupNoCost', { n: set, m: noCost })); // ไม่มีต้นทุน = ไม่ตั้งให้ (พิมพ์เอง)
  else if (set) app.ok(t('pg.markupDone', { n: set }));
}

// ----- ตัวช่วย: ราคาส่ง/ตัวแทน = ปลีก − % (ค่าตั้งต้นจากตั้งค่า แก้ในหน้านี้ได้) ปัดใกล้สุดตามหลักเดียวกัน ไม่เกินราคาปลีก -----
const offW = ref(app.settings?.price_wholesale_off_pct || null);
const offD = ref(app.settings?.price_dealer_off_pct || null);
const pctOk = (v) => v === null || v === '' || (/^\d{1,2}(\.\d)?$/.test(String(v)) && Number(v) <= 90);
const tierBad = computed(() => !pctOk(offW.value) || !pctOk(offD.value) || (!Number(offW.value) && !Number(offD.value)));
function tierPrice(retail, off) {
  const off10 = Math.round(Number(off) * 10); // % × 10
  const unit = step.value * 100; const den = 1000 * unit;
  const v = Math.floor((retail * (1000 - off10) + den / 2) / den) * unit; // ปัดใกล้สุด (ครึ่งขึ้น) เป็นจำนวนเต็ม
  return Math.min(v, retail);
}
function applyTiers() {
  if (tierBad.value) return;
  const target = selected.value.length ? rows.value.filter((r) => selected.value.includes(r.p.id)) : rows.value;
  let set = 0; let noRetail = 0;
  for (const r of target) {
    const retail = Number(r.v.price_retail) || 0;
    if (!retail) { noRetail += 1; continue; }
    if (Number(offW.value)) r.v.price_wholesale = tierPrice(retail, offW.value);
    if (Number(offD.value)) r.v.price_dealer = tierPrice(retail, offD.value);
    set += 1;
  }
  if (noRetail) app.warn(t('pg.tierNoRetail', { n: set, m: noRetail }));
  else if (set) app.ok(t('pg.tierDone', { n: set }));
}
// ราคาต่ำกว่าต้นทุน (เฉพาะผู้เห็นต้นทุน) → ช่องแดง
const below = (r, k) => showCost && Number(r.p.cost_price) > 0 && Number(r.v[k]) > 0 && Number(r.v[k]) < Number(r.p.cost_price);
const belowN = computed(() => rows.value.filter((r) => KEYS.some((k) => below(r, k))).length);

// ----- บันทึก -----
async function save() {
  const items = dirty.value.map((r) => ({ id: r.p.id, ...Object.fromEntries(changedKeys(r).map((k) => [k, Number(r.v[k])])) }));
  if (!items.length) return;
  saving.value = true;
  try {
    const res = await api.post('/products/prices', { items });
    for (const r of dirty.value) for (const k of KEYS) if (r.v[k] !== null && r.v[k] !== undefined) r.orig[k] = Number(r.v[k]);
    app.ok(t('pg.saved', { n: res.updated }));
    if (filter.value === 'noprice') await load(); // ตั้งราคาแล้วออกจากรายการ "ยังไม่มีราคา"
  } catch (e) { app.fail(e); } finally { saving.value = false; }
}
function undoAll() { for (const r of rows.value) for (const k of KEYS) r.v[k] = r.orig[k] || null; }

const allSel = computed({
  get: () => rows.value.length > 0 && selected.value.length === rows.value.length,
  set: (v) => { selected.value = v ? rows.value.map((r) => r.p.id) : []; },
});
const catItems = computed(() => categories.value.map((c) => ({ value: c.id, title: locName(c, locale.value) })));
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('pg.title')" :subtitle="$t('pg.sub')" :back="{ name: 'products' }">
      <v-btn v-if="dirty.length" variant="text" @click="undoAll">{{ $t('pg.undo') }}</v-btn>
      <v-btn variant="flat" color="primary" prepend-icon="mdi-content-save" :loading="saving" :disabled="!dirty.length" data-testid="pg-save" @click="save">
        {{ dirty.length ? $t('pg.saveN', { n: dirty.length }) : $t('pg.save') }}
      </v-btn>
    </PageHeader>

    <div class="card card-pad mb-3 pg-filters">
      <v-btn-toggle v-model="filter" mandatory density="comfortable" variant="outlined" divided color="primary" class="pg-toggle">
        <v-btn value="noprice" data-testid="pg-f-noprice">{{ $t('pg.fNoPrice') }}</v-btn>
        <v-btn v-if="receiptId" value="receipt" data-testid="pg-f-receipt">{{ $t('pg.fReceipt', { n: receiptNo || receiptId }) }}</v-btn>
        <v-btn value="all" data-testid="pg-f-all">{{ $t('pg.fAll') }}</v-btn>
      </v-btn-toggle>
      <v-select v-model="categoryId" :items="catItems" :label="$t('prod.category')" clearable hide-details density="compact" class="pg-cat" />
      <v-text-field v-model="q" :label="$t('c.search')" prepend-inner-icon="mdi-magnify" clearable hide-details density="compact" class="pg-q" />
    </div>

    <div v-if="showCost" class="card card-pad mb-3 pg-markup" data-testid="pg-markup">
      <v-icon icon="mdi-percent-outline" class="muted" />
      <span>{{ $t('pg.markupLabel') }}</span>
      <v-text-field v-model="markup" type="number" min="0" step="1" suffix="%" hide-details density="compact" style="max-width: 110px" :aria-label="$t('pg.markupPct')" data-testid="pg-markup-pct" @keydown.enter.prevent="applyMarkup" />
      <span>{{ $t('pg.roundUp') }}</span>
      <v-select v-model="step" :items="STEPS.map((s) => ({ value: s, title: num(s) }))" hide-details density="compact" style="max-width: 110px" :aria-label="$t('pg.roundUp')" suffix="฿" data-testid="pg-step" />
      <v-btn variant="tonal" color="primary" :disabled="markupBad || !rows.length" data-testid="pg-markup-btn" @click="applyMarkup">
        {{ selected.length ? $t('pg.applySel', { n: selected.length }) : $t('pg.applyAll', { n: rows.length }) }}
      </v-btn>
      <span class="small muted">{{ $t('pg.markupHint') }}</span>
    </div>

    <div class="card card-pad mb-3 pg-markup" data-testid="pg-tiers">
      <v-icon icon="mdi-tag-arrow-down-outline" class="muted" />
      <span>{{ $t('level.wholesale') }} = {{ $t('level.retail') }} −</span>
      <v-text-field v-model="offW" type="number" min="0" max="90" step="1" suffix="%" hide-details density="compact" style="max-width: 100px" :aria-label="$t('pg.offW')" data-testid="pg-off-w" />
      <span>{{ $t('level.dealer') }} = {{ $t('level.retail') }} −</span>
      <v-text-field v-model="offD" type="number" min="0" max="90" step="1" suffix="%" hide-details density="compact" style="max-width: 100px" :aria-label="$t('pg.offD')" data-testid="pg-off-d" />
      <v-btn variant="tonal" color="primary" :disabled="tierBad || !rows.length" data-testid="pg-tier-btn" @click="applyTiers">
        {{ selected.length ? $t('pg.applySel', { n: selected.length }) : $t('pg.applyAll', { n: rows.length }) }}
      </v-btn>
      <span class="small muted">{{ $t('pg.tierHint', { s: num(step) }) }}</span>
    </div>

    <v-alert v-if="belowN" type="error" variant="tonal" density="compact" class="mb-3" data-testid="pg-below">{{ $t('pg.belowCost', { n: belowN }) }}</v-alert>

    <div class="card">
      <div v-if="loading" class="pa-6 text-center"><v-progress-circular indeterminate color="primary" /></div>
      <div v-else-if="!rows.length" class="pa-8 text-center muted" data-testid="pg-empty">{{ filter === 'noprice' ? $t('pg.emptyNoPrice') : $t('c.empty') }}</div>
      <template v-else>
        <div class="pg-scroll">
          <table ref="grid" class="pg-table">
            <thead>
              <tr>
                <th v-if="showCost" class="c-sel"><v-checkbox-btn v-model="allSel" density="compact" :aria-label="$t('pg.selAll')" /></th>
                <th class="c-hname">{{ $t('c.item') }}</th>
                <th class="num">{{ $t('prod.stock') }}</th>
                <th v-if="showCost" class="num">{{ $t('pg.lastCost') }}</th>
                <th class="num">{{ $t('level.retail') }}</th>
                <th class="num">{{ $t('level.wholesale') }}</th>
                <th class="num">{{ $t('level.dealer') }}</th>
                <th v-if="showCost" class="num">{{ $t('pg.margin') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, ri) in rows" :key="r.p.id" :class="{ chg: changedKeys(r).length }" data-testid="pg-row">
                <td v-if="showCost" class="c-sel"><v-checkbox-btn v-model="selected" :value="r.p.id" density="compact" :aria-label="name(r.p)" /></td>
                <td class="c-name">
                  <div class="nm">{{ name(r.p) }}</div>
                  <div class="small muted"><span class="num">{{ r.p.sku }}</span><template v-if="r.p.category"> · {{ locName(r.p.category, locale) }}</template></div>
                </td>
                <td class="num c-stock" :data-label="$t('prod.stock')">{{ num(r.p.stock_qty) }}</td>
                <td v-if="showCost" class="num muted c-cost" :data-label="$t('pg.lastCost')">{{ r.p.cost_price ? thb(r.p.cost_price) : '–' }}</td>
                <td v-for="(k, ci) in KEYS" :key="k" class="c-in" :class="`c-in${ci}`" :data-label="$t(`level.${['retail', 'wholesale', 'dealer'][ci]}`)" :data-cell="`${ri}-${ci}`" @keydown.enter="onEnter($event, ri, ci)">
                  <MoneyInput v-model="r.v[k]" satang density="compact" hide-details :placeholder="ci === 0 ? '0' : ''" :aria-label="`${$t(`level.${['retail', 'wholesale', 'dealer'][ci]}`)} ${name(r.p)}`" :class="{ was: Number(r.v[k] ?? 0) !== Number(r.orig[k]) && r.v[k] !== null, below: below(r, k) }" :title="below(r, k) ? $t('pg.belowOne') : undefined" />
                </td>
                <td v-if="showCost" class="num c-margin" :data-label="$t('pg.margin')" :class="margin(r) === null ? 'muted' : margin(r) < 0 ? 'text-error' : 'text-success'" data-testid="pg-margin">
                  {{ margin(r) === null ? '–' : `${margin(r)}%` }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="pg-foot small muted">
          <span><v-icon icon="mdi-keyboard-outline" size="16" /> {{ $t('pg.keys') }}</span>
          <v-spacer />
          <span v-if="total > rows.length">{{ $t('pg.more', { n: rows.length, t: total }) }}</span>
          <span v-else>{{ $t('pg.count', { n: rows.length }) }}</span>
        </div>
      </template>
    </div>
    <!-- มือถือ: แถบบันทึกติดล่างจอเมื่อมีที่แก้ (ปุ่มบนหัวหน้าอยู่ไกล + ป้ายแจ้งเตือนบังได้) -->
    <div v-if="dirty.length" class="m-savebar" data-testid="pg-savebar">
      <v-btn variant="text" @click="undoAll">{{ $t('pg.undo') }}</v-btn>
      <v-btn variant="flat" color="primary" prepend-icon="mdi-content-save" :loading="saving" class="flex-grow-1" data-testid="pg-save-m" @click="save">{{ $t('pg.saveN', { n: dirty.length }) }}</v-btn>
    </div>
  </div>
</template>

<style scoped>
.pg-filters { display: flex; flex-wrap: wrap; gap: var(--sp-3); align-items: center; }
.pg-cat { max-width: 240px; min-width: 180px; }
.pg-q { max-width: 320px; min-width: 200px; }
.pg-markup { display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-3); align-items: center; }
.pg-scroll { overflow-x: auto; }
.pg-table { width: 100%; border-collapse: collapse; min-width: 860px; }
.pg-table th { font-size: 12.5px; font-weight: 600; color: var(--c-muted); text-align: left; padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border-strong); white-space: nowrap; }
.pg-table th.num, .pg-table td.num { text-align: right; }
.pg-table td { padding: 4px var(--sp-3); border-bottom: 1px solid var(--c-border); vertical-align: middle; }
.pg-table tr.chg td { background: color-mix(in srgb, var(--c-warning) 12%, transparent); }
.c-sel { width: 44px; }
.c-name { min-width: 240px; max-width: 360px; }
.c-name .nm { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c-in { width: 150px; min-width: 130px; }
.c-in .was :deep(input) { font-weight: 600; }
.c-in .below :deep(.v-field) { box-shadow: inset 0 0 0 2px rgb(var(--v-theme-error)); }
.c-in .below :deep(input) { color: rgb(var(--v-theme-error)); }
.pg-foot { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--c-border); }
/* มือถือ: แถวละการ์ด — ชื่อ+คงเหลือ / ต้นทุน+กำไร / ช่องราคา 3 ช่องมีป้าย (ตารางกว้าง 860px ช่องราคาอยู่นอกจอ) */
@media (max-width: 600px) {
  .pg-table { min-width: 0; display: block; }
  .pg-table thead, .pg-table tbody { display: block; }
  .pg-table thead tr { display: flex; align-items: center; border-bottom: 1px solid var(--c-border-strong); }
  .pg-table thead th { border: 0; }
  .pg-table thead th:not(.c-sel):not(.c-hname) { display: none; }
  .pg-table tbody tr { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); column-gap: var(--sp-2); row-gap: 6px; padding: var(--sp-3); border-bottom: 1px solid var(--c-border); }
  .pg-table tbody td { display: block; padding: 0; border: 0; }
  .pg-table tbody tr.chg { background: color-mix(in srgb, var(--c-warning) 12%, transparent); }
  .pg-table tbody tr.chg td { background: transparent; }
  .pg-table tbody td.c-sel { grid-column: 1 / 2; width: auto; }
  .pg-table tbody td.c-name { grid-column: 1 / 6; min-width: 0; max-width: none; }
  .pg-table tbody td.c-sel + td.c-name { grid-column: 2 / 6; }
  .pg-table tbody td.c-stock { grid-column: 6 / 7; }
  .pg-table tbody td.c-cost { grid-column: 1 / 4; text-align: left; }
  .pg-table tbody td.c-margin { grid-column: 4 / 7; grid-row: 2; }
  .pg-table tbody td.c-cost { grid-row: 2; }
  .pg-table tbody td.c-cost ~ td.c-in { grid-row: 3; }
  .pg-table tbody td.c-in { width: auto; min-width: 0; }
  .pg-table tbody td.c-in0 { grid-column: 1 / 3; }
  .pg-table tbody td.c-in1 { grid-column: 3 / 5; }
  .pg-table tbody td.c-in2 { grid-column: 5 / 7; }
  .pg-table tbody td[data-label]::before { content: attr(data-label); display: block; font-size: 12px; color: var(--c-muted); text-align: inherit; }
  .pg-table tbody td.c-name .nm { white-space: normal; }
  .pg-table tbody td.c-sel :deep(.v-selection-control) { min-height: 40px; }
}
@media (max-width: 700px) { .pg-toggle { width: 100%; height: auto !important; } .pg-toggle .v-btn { flex: 1 1 0; min-width: 0; height: auto !important; min-height: 40px; padding-inline: 6px; } .pg-toggle :deep(.v-btn__content) { white-space: normal; line-height: 1.25; } .pg-cat, .pg-q { max-width: none; flex: 1 1 100%; } }
.m-savebar { display: none; }
@media (max-width: 600px) {
  .m-savebar { display: flex; gap: var(--sp-2); align-items: center; position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; padding: var(--sp-2) var(--sp-3) calc(var(--sp-2) + env(safe-area-inset-bottom)); background: var(--c-surface); border-top: 1px solid var(--c-border-strong); box-shadow: 0 -4px 16px rgb(0 0 0 / 0.25); }
  .page:has(.m-savebar) { padding-bottom: 80px; }
}
</style>
