<script setup>
// ค้นหารวม (Ctrl+K): สินค้า, บิลขาย, ลูกค้า, ใบงาน — ใช้ API รายการเดิม ค้นเฉพาะส่วนที่ผู้ใช้มีสิทธิ์
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, date } from '../utils/format';
import { useI18n } from 'vue-i18n';

const app = useApp();
const { t } = useI18n();
const router = useRouter();
const open = ref(false);
const q = ref('');
const busy = ref(false);
const groups = ref([]);
const active = ref(0);
const input = ref(null);

const SOURCES = [
  { key: 'products', icon: 'mdi-tag-outline', tone: 'tone-primary', endpoint: '/products', can: () => true,
    map: (r) => ({ title: r.name, sub: [r.sku, r.brand].filter(Boolean).join(' · '), to: { name: 'products', query: { q: r.sku } } }) },
  { key: 'orders', icon: 'mdi-receipt-text-outline', tone: 'tone-navy', endpoint: '/sales-orders', can: () => app.can('sales.view'),
    map: (r) => ({ title: r.number, sub: r.customer?.name || '', right: thb(r.total_thb), to: { name: 'order', params: { id: r.id } } }) },
  // เลข S/N (C62): เจอบิล ลูกค้า วันขาย · คืนแล้วบอกด้วย
  { key: 'serials', icon: 'mdi-barcode', tone: 'tone-warning', endpoint: '/serials', can: () => app.can('sales.view'),
    map: (r) => ({
      title: r.serial, to: { name: 'order', params: { id: r.order_id } }, right: r.order?.number,
      sub: [r.order_item?.description, r.order?.customer?.name, r.status === 'returned' ? t('sn.returned') : t('sn.soldOn', { d: date(r.createdAt) })].filter(Boolean).join(' · '),
    }) },
  { key: 'customers', icon: 'mdi-account-outline', tone: 'tone-success', endpoint: '/customers', can: () => app.can('customers.manage', 'sales.view', 'jobs.view', 'finance.view'),
    map: (r) => ({ title: r.name, sub: [r.code, r.phone].filter(Boolean).join(' · '), to: { name: 'customer', params: { id: r.id } } }) },
  { key: 'jobs', icon: 'mdi-wrench-outline', tone: 'tone-violet', endpoint: '/jobs', can: () => app.can('jobs.view', 'jobs.work'),
    map: (r) => ({ title: r.number, sub: [r.vehicle?.plate, r.customer?.name].filter(Boolean).join(' · '), to: { name: r.job_type === 'repair' ? 'repair' : 'job', params: { id: r.id } } }) },
];

const flat = computed(() => groups.value.flatMap((g) => g.items));
let timer = null;
let seq = 0;
watch(q, (v) => {
  clearTimeout(timer);
  active.value = 0;
  if (!v || v.trim().length < 2) { groups.value = []; return; }
  timer = setTimeout(() => run(v.trim()), 250);
});

async function run(term) {
  const my = ++seq;
  busy.value = true;
  const list = SOURCES.filter((s) => s.can());
  const res = await Promise.allSettled(list.map((s) => api.get(s.endpoint, { q: term, limit: 5 })));
  if (my !== seq) return;
  groups.value = list.map((s, i) => ({
    key: s.key, icon: s.icon, tone: s.tone,
    items: res[i].status === 'fulfilled' ? (res[i].value.rows || []).slice(0, 5).map(s.map) : [],
    failed: res[i].status === 'rejected',
  })).filter((g) => g.items.length || g.failed);
  busy.value = false;
}

function go(item) {
  if (!item) return;
  open.value = false;
  router.push(item.to);
}
function onKey(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); show(); }
}
function nav(e) {
  if (e.key === 'ArrowDown') { e.preventDefault(); active.value = Math.min(active.value + 1, flat.value.length - 1); }
  if (e.key === 'ArrowUp') { e.preventDefault(); active.value = Math.max(active.value - 1, 0); }
  if (e.key === 'Enter') { e.preventDefault(); go(flat.value[active.value]); }
}
function show() {
  open.value = true;
  nextTick(() => input.value?.focus());
}
const idx = (gi, ii) => groups.value.slice(0, gi).reduce((a, g) => a + g.items.length, 0) + ii;
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
defineExpose({ show });
</script>

<template>
  <button type="button" class="gs-trigger" @click="show">
    <v-icon icon="mdi-magnify" size="18" />
    <span class="gs-ph">{{ $t('gs.placeholder') }}</span>
    <kbd class="kbd" aria-hidden="true">Ctrl K</kbd>
  </button>

  <v-dialog v-model="open" max-width="620" :scrollable="false" location="top" :persistent="false" class="gs-dialog dlg-view">
    <div class="gs-panel">
      <div class="gs-input">
        <v-icon icon="mdi-magnify" size="20" class="muted" />
        <input ref="input" v-model="q" :placeholder="$t('gs.placeholder')" :aria-label="$t('gs.placeholder')" @keydown="nav">
        <v-progress-circular v-if="busy" indeterminate size="16" width="2" color="primary" />
        <kbd class="kbd">Esc</kbd>
      </div>
      <div class="gs-body">
        <div v-if="!q || q.trim().length < 2" class="gs-empty">{{ $t('gs.hint') }}</div>
        <div v-else-if="!busy && !groups.length" class="gs-empty">{{ $t('gs.none', { q }) }}</div>
        <div v-for="(g, gi) in groups" :key="g.key" class="gs-group">
          <div class="gs-gtitle">{{ $t(`gs.${g.key}`) }}</div>
          <div v-if="g.failed" class="gs-empty small">{{ $t('gs.failed') }}</div>
          <button
            v-for="(it, ii) in g.items" :key="ii" type="button" class="gs-item" :class="{ on: idx(gi, ii) === active }"
            @mouseenter="active = idx(gi, ii)" @click="go(it)"
          >
            <span class="ic-tile" :class="g.tone"><v-icon :icon="g.icon" /></span>
            <span class="gs-text"><b>{{ it.title }}</b><small v-if="it.sub">{{ it.sub }}</small></span>
            <span v-if="it.right" class="num gs-right">{{ it.right }}</span>
          </button>
        </div>
      </div>
    </div>
  </v-dialog>
</template>

<style scoped>
.gs-trigger { display: flex; align-items: center; gap: var(--sp-2); height: 38px; width: min(380px, 40vw); min-width: 38px; flex-shrink: 1; padding: 0 var(--sp-3); border-radius: var(--r-sm); background: var(--c-surface-2); border: 1px solid var(--c-border); color: var(--c-faint); font-size: var(--fs-sm); }
.gs-trigger:hover { border-color: var(--c-border-strong); }
.gs-trigger:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 1px; }
.gs-ph { flex: 1; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.kbd { flex: none; font-size: 12px; border: 1px solid var(--c-border-strong); border-radius: 4px; padding: 0 5px; color: var(--c-faint); font-family: inherit; white-space: nowrap; }
.gs-panel { margin-top: 10vh; background: var(--c-surface); border: 1px solid var(--c-border-strong); border-radius: var(--r-md); box-shadow: var(--shadow-overlay); overflow: hidden; }
.gs-input { display: flex; align-items: center; gap: var(--sp-3); padding: 0 var(--sp-4); height: 56px; border-bottom: 1px solid var(--c-border); }
.gs-input input { flex: 1; outline: none; font-size: var(--fs-md); color: var(--c-text); background: transparent; }
.gs-body { max-height: 60vh; overflow-y: auto; padding: var(--sp-2); }
.gs-empty { padding: var(--sp-6) var(--sp-4); text-align: center; color: var(--c-muted); font-size: var(--fs-sm); }
.gs-gtitle { font-size: 12.5px; font-weight: 600; color: var(--c-faint); padding: var(--sp-2) var(--sp-3) var(--sp-1); }
.gs-item { display: flex; align-items: center; gap: var(--sp-3); width: 100%; padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); text-align: left; }
.gs-item.on { background: var(--c-hover); box-shadow: inset 0 0 0 1px var(--c-border-strong); }
.gs-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.gs-text b { font-weight: 600; font-size: var(--fs-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gs-text small { font-size: 12px; color: var(--c-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gs-right { font-weight: 600; font-size: var(--fs-sm); }
.ic-tile { width: 32px; height: 32px; }
/* มือถือ: ข้อความซ่อนด้วยตา แต่ยังเป็นชื่อปุ่มให้ screen reader (ชื่อ = ข้อความที่เห็นบนจอคอม — axe label-in-name) */
@media (max-width: 700px) { .gs-ph { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; } .gs-trigger .kbd { display: none; } .gs-trigger { width: 38px; justify-content: center; padding: 0; } }
</style>
