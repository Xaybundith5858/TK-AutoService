<script setup>
// ตารางข้อมูลจาก API: ค้นหา แบ่งหน้า เรียง (ฝั่ง client ต่อหน้า) loading / empty / error
// endpoint คืน { rows, count } (แบ่งหน้าฝั่ง server) หรือ array / { rows } (ทั้งหมด)
import { ref, watch, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import api from '../api';
import { useApp } from '../stores/app';

const props = defineProps({
  endpoint: { type: String, required: true },
  headers: { type: Array, required: true }, // [{ key, title, align, sortable, width }]
  params: { type: Object, default: () => ({}) },
  searchable: { type: Boolean, default: true },
  clickable: { type: Boolean, default: false },
  pageSize: { type: Number, default: 25 },
  emptyText: { type: String, default: '' },
});
const emit = defineEmits(['row', 'loaded']);
const app = useApp();

const rows = ref([]);
const total = ref(0);
const serverPaged = ref(true);
const loading = ref(false);
const error = ref('');
const route = useRoute();
const q = ref(typeof route.query.q === 'string' ? route.query.q : ''); // เปิดจากค้นหารวมพร้อมคำค้น
const page = ref(1);
const perPage = ref(props.pageSize);

let timer = null;
let seq = 0;
async function load() {
  const my = ++seq;
  loading.value = true;
  error.value = '';
  try {
    const data = await api.get(props.endpoint, { ...props.params, q: q.value, page: page.value, limit: perPage.value });
    if (my !== seq) return;
    if (Array.isArray(data)) { rows.value = data; total.value = data.length; serverPaged.value = false; }
    else if (data.count === undefined) { rows.value = data.rows || []; total.value = rows.value.length; serverPaged.value = false; }
    else { rows.value = data.rows; total.value = data.count; serverPaged.value = true; }
    emit('loaded', data);
  } catch (e) {
    if (my !== seq) return;
    error.value = app.errText(e); rows.value = []; total.value = 0;
    app.fail(e);
  } finally { if (my === seq) loading.value = false; }
}
function reload(resetPage = false) { if (resetPage) page.value = 1; return load(); }
defineExpose({ reload, rows });

watch(q, () => { clearTimeout(timer); timer = setTimeout(() => reload(true), 300); });
watch(() => JSON.stringify(props.params), () => reload(true));
onMounted(load);

// แถวที่คลิกได้: กด Tab ถึงและ Enter เปิดได้ (เดิมใช้เมาส์อย่างเดียว)
const rowProps = ({ item }) => (props.clickable
  ? { class: 'clickable', tabindex: 0, onKeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) emit('row', item); } }
  : {});
const cols = computed(() => props.headers.map((h) => ({ sortable: true, ...h })));
// แบบไม่แบ่งหน้าฝั่ง server: กรองคำค้นฝั่ง client
const shown = computed(() => {
  if (serverPaged.value || !q.value) return rows.value;
  const s = q.value.toLowerCase();
  return rows.value.filter((r) => JSON.stringify(r).toLowerCase().includes(s));
});
</script>

<template>
  <div class="card">
    <div v-if="searchable || $slots.filters || $slots.actions" class="toolbar">
      <v-text-field
        v-if="searchable" v-model="q" :placeholder="$t('c.search')" prepend-inner-icon="mdi-magnify" clearable
        class="search" single-line :aria-label="$t('c.search')"
      />
      <slot name="filters" />
      <v-spacer />
      <span class="muted count">{{ $t('c.items', { n: serverPaged ? total : shown.length }) }}</span>
      <slot name="actions" />
    </div>

    <v-data-table-server
      v-if="serverPaged"
      v-model:page="page" v-model:items-per-page="perPage"
      :headers="cols" :items="rows" :items-length="total" :loading="loading"
      :items-per-page-text="$t('c.perPage')" page-text="{0}–{1} / {2}" :items-per-page-options="[25, 50, 100]" :row-props="rowProps" :mobile-breakpoint="600"
      @update:options="load" @click:row="(e, { item }) => clickable && emit('row', item)"
    >
      <template v-for="(_, name) in $slots" #[name]="slot"><slot :name="name" v-bind="slot || {}" /></template>
      <template #no-data>
        <div class="state">
          <template v-if="error"><v-icon color="error" icon="mdi-alert-circle-outline" /> {{ error }} <v-btn size="small" variant="text" color="primary" @click="load">{{ $t('c.retry') }}</v-btn></template>
          <template v-else>{{ emptyText || $t('c.empty') }}</template>
        </div>
      </template>
    </v-data-table-server>

    <v-data-table
      v-else
      :headers="cols" :items="shown" :loading="loading" :items-per-page="perPage"
      :items-per-page-text="$t('c.perPage')" page-text="{0}–{1} / {2}" :items-per-page-options="[25, 50, 100, -1]" :row-props="rowProps" :mobile-breakpoint="600"
      @click:row="(e, { item }) => clickable && emit('row', item)"
    >
      <template v-for="(_, name) in $slots" #[name]="slot"><slot :name="name" v-bind="slot || {}" /></template>
      <template #no-data>
        <div class="state">
          <template v-if="error"><v-icon color="error" icon="mdi-alert-circle-outline" /> {{ error }} <v-btn size="small" variant="text" color="primary" @click="load">{{ $t('c.retry') }}</v-btn></template>
          <template v-else>{{ emptyText || $t('c.empty') }}</template>
        </div>
      </template>
    </v-data-table>
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-4); border-bottom: 1px solid var(--c-border); flex-wrap: wrap; }
.search { max-width: 320px; min-width: 200px; }
.count { font-size: var(--fs-xs); }
.card :deep(.v-data-table-headers--mobile) { display: none; } /* ช่อง "Sort by" ของ Vuetify (ไม่แปล) — เรียงจากจอใหญ่ */
.card :deep(.v-data-table__tr--mobile > td) { min-height: 30px; height: auto !important; padding: 3px var(--sp-4) !important; border-bottom: 0 !important; }
.card :deep(.v-data-table__tr--mobile) { display: block; border-bottom: 1px solid var(--c-border); padding: var(--sp-2) 0; }
.card :deep(.v-data-table__tr--mobile > td:first-child) { padding-top: var(--sp-2) !important; }
.card :deep(.v-data-table__td-title) { color: var(--c-muted); font-size: var(--fs-xs); font-weight: 600; }
.card :deep(.v-data-table__td-value) { text-align: right; min-width: 0; overflow-wrap: anywhere; }
.card :deep(.v-data-table__td-value .num) { white-space: nowrap; }
.card :deep(tr.clickable:focus-visible) { outline: 2px solid var(--c-focus); outline-offset: -2px; }
.state { padding: var(--sp-8) var(--sp-4); color: var(--c-muted); text-align: center; }
</style>
