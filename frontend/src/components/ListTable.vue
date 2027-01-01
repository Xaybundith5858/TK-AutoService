<script setup>
// ตารางข้อมูลจาก API: ค้นหา แบ่งหน้า เรียง (ฝั่ง client ต่อหน้า) loading / empty / error
// endpoint คืน { rows, count } (แบ่งหน้าฝั่ง server) หรือ array / { rows } (ทั้งหมด)
// จอโทรศัพท์ (<600): การ์ดรายการ (UX A1) — หัวเรื่องตัวหนา + บรรทัดรอง + ป้ายสถานะ + ยอดชิดขวา + ช่องที่เหลือเป็นตารางเล็ก
//   ตั้งเองได้ด้วย prop `mobile` = { media, title, sub: [], badge, end, hide: [] } · ไม่ตั้ง = เดาจาก headers
//   ใช้ slot `item.<key>` เดียวกับตารางจอใหญ่ จึงแสดงค่าเหมือนกันทุกจอ
import { ref, watch, computed, onMounted, onUpdated, onBeforeUnmount, useSlots } from 'vue';
import { useRoute } from 'vue-router';
import { useDisplay } from 'vuetify';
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
  mobile: { type: Object, default: null },
  active: { type: Array, default: () => [] }, // ตัวกรองที่ใช้อยู่ [{ key, label, clear }] → ป้ายกดลบได้ + ล้างทั้งหมด (UX F)
});
const emit = defineEmits(['row', 'loaded']);
const app = useApp();
const { xs } = useDisplay();
const showFilters = ref(false); // โทรศัพท์: ตัวกรองพับไว้ ให้เห็นรายการก่อน
// พับเฉพาะช่องกรอง — ปุ่ม (เช่น "ເພີ່ມລົດ" ที่หน้าใส่ไว้ใน slot filters) ต้องเห็นเสมอ
const filterEl = ref(null);
const hasFields = ref(false);
const checkFields = () => { hasFields.value = !!filterEl.value?.querySelector(':scope > :not(.v-btn)'); };
onMounted(checkFields);
onUpdated(checkFields);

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

// UX B: คีย์ลัดในรายการ — "/" ไปช่องค้นหา, ↑↓ เลื่อนระหว่างแถว/การ์ด, Enter เปิด
const searchEl = ref(null);
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
function onSlash(e) {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
  if (document.querySelector('.v-dialog.v-overlay--active') || !searchEl.value) return;
  const input = searchEl.value.$el?.querySelector('input');
  if (!input || input.offsetParent === null) return;
  e.preventDefault();
  input.focus();
}
function moveRow(e) {
  if (e.target !== e.currentTarget || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return false;
  const all = [...(e.currentTarget.closest('tbody, .m-list')?.querySelectorAll('.clickable') || [])];
  const n = all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)];
  e.preventDefault();
  if (n) { n.focus(); n.scrollIntoView({ block: 'nearest' }); }
  return true;
}
onMounted(() => document.addEventListener('keydown', onSlash));
onBeforeUnmount(() => document.removeEventListener('keydown', onSlash));
// แถวที่คลิกได้: กด Tab ถึงและ Enter เปิดได้ (เดิมใช้เมาส์อย่างเดียว)
const rowProps = ({ item }) => (props.clickable
  ? { class: 'clickable', tabindex: 0, onKeydown: (e) => { if (moveRow(e)) return; if (e.key === 'Enter' && e.target === e.currentTarget) emit('row', item); } }
  : {});
// UX A2: คอลัมน์หลัก (ชื่อ/เลขเอกสาร) ตัวเข้ม · แถวที่คลิกได้มีลูกศรท้ายแถว
const primaryKey = computed(() => role.value.title);
const cols = computed(() => {
  const list = props.headers.map((h) => ({ sortable: true, ...h, ...(h.key === primaryKey.value ? { cellProps: { class: 'col-primary' } } : {}) }));
  if (props.clickable && !props.headers.some((h) => ['view', 'actions'].includes(h.key))) list.push({ key: '__go', title: '', sortable: false, align: 'end', width: 40 });
  return list;
});
// แบบไม่แบ่งหน้าฝั่ง server: กรองคำค้นฝั่ง client
const shown = computed(() => {
  if (serverPaged.value || !q.value) return rows.value;
  const s = q.value.toLowerCase();
  return rows.value.filter((r) => JSON.stringify(r).toLowerCase().includes(s));
});

// ----- การ์ดโทรศัพท์ -----
const CODE = ['number', 'code', 'sku', 'ref_no'];
const BADGE = ['status', 'is_active', 'stock_status'];
const role = computed(() => {
  const m = props.mobile || {};
  const hs = props.headers.filter((h) => !(m.hide || []).includes(h.key));
  const keys = hs.map((h) => h.key);
  const actions = hs.filter((h) => !h.title && h.key !== 'image').map((h) => h.key);
  const media = m.media ?? (keys.includes('image') ? 'image' : null);
  const body = hs.filter((h) => h.title && h.key !== media);
  const title = m.title ?? (body.find((h) => ['name', 'customer', 'product', 'plate'].includes(h.key)) || body[0])?.key;
  const badge = m.badge ?? body.find((h) => BADGE.includes(h.key))?.key ?? null;
  const ends = body.filter((h) => h.align === 'end' && h.key !== title && h.key !== badge);
  const end = m.end ?? (ends.find((h) => /total|amount|balance|price_retail|line_total|qty$/.test(h.key)) || ends[0])?.key ?? null;
  // wide: ช่องที่ต้องเห็นเต็ม (เช่น รายการในชุดสินค้า) แสดงเป็นบล็อกเต็มแถว ตัดคำได้ ไม่ตัด …
  const wide = (m.wide || []).filter((k) => keys.includes(k));
  const rest = body.filter((h) => ![title, badge, end, ...wide].includes(h.key));
  const sub = m.sub ?? rest.filter((h) => h.align !== 'end').slice(0, 2).map((h) => h.key);
  const meta = rest.filter((h) => !sub.includes(h.key)).map((h) => h.key);
  return { media, title, badge, end, sub, meta, wide, actions, label: Object.fromEntries(hs.map((h) => [h.key, h.title])) };
});
// บรรทัดรองบนการ์ดมือถือ: ข้ามช่องที่ว่างและไม่มี slot (ไม่ต้องโชว์ "· –")
const slots = useSlots();
const subKeys = (row) => role.value.sub.filter((k) => slots['item.' + k] || plain(row, k) !== '');
const plain = (row, key) => {
  const v = row[key];
  if (v == null || v === '') return '';
  if (typeof v === 'object') return v.name ?? v.full_name ?? v.number ?? '';
  return v;
};
const pages = computed(() => Math.max(1, Math.ceil((serverPaged.value ? total.value : shown.value.length) / perPage.value)));
const cardRows = computed(() => (serverPaged.value ? rows.value : shown.value.slice((page.value - 1) * perPage.value, page.value * perPage.value)));
function goPage(p) { page.value = p; if (serverPaged.value) load(); window.scrollTo({ top: 0 }); }
function onCardKey(e, row) { if (moveRow(e)) return; if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); emit('row', row); } }
</script>

<template>
  <div class="card">
    <div v-if="searchable || $slots.filters || $slots.actions" class="toolbar">
      <v-text-field
        v-if="searchable" v-model="q" :placeholder="$t('c.search')" prepend-inner-icon="mdi-magnify" clearable
        ref="searchEl" class="search" single-line :aria-label="$t('c.search')" aria-keyshortcuts="/"
      >
        <template v-if="!xs && !q" #append-inner><kbd class="kbd" :title="$t('c.search')">/</kbd></template>
      </v-text-field>
      <template v-if="$slots.filters">
        <v-btn
          v-if="xs && hasFields" variant="outlined" class="f-toggle" prepend-icon="mdi-tune-variant" :append-icon="showFilters ? 'mdi-chevron-up' : 'mdi-chevron-down'"
          :aria-expanded="String(showFilters)" @click="showFilters = !showFilters"
        >{{ $t('c.filters') }}<span v-if="active.length" class="f-count">{{ active.length }}</span></v-btn>
        <div ref="filterEl" class="filters" :class="{ collapsed: xs && hasFields && !showFilters }"><slot name="filters" /></div>
      </template>
      <v-spacer />
      <span class="muted count" aria-live="polite">{{ $t('c.items', { n: serverPaged ? total : shown.length }) }}</span>
      <slot name="actions" />
    </div>
    <div v-if="active.length" class="active-row" role="group" :aria-label="$t('c.activeFilters')">
      <v-chip
        v-for="c in active" :key="c.key" closable variant="tonal" class="a-chip"
        :close-label="`${$t('c.clear')} ${c.label}`" @click:close="c.clear()"
      >{{ c.label }}</v-chip>
      <v-btn v-if="active.length > 1" variant="text" size="small" class="a-clear" @click="active.forEach((c) => c.clear())">{{ $t('c.clearAll') }}</v-btn>
    </div>

    <!-- โทรศัพท์: การ์ด -->
    <template v-if="xs">
      <div v-if="loading && !cardRows.length" class="m-list" aria-busy="true">
        <div v-for="i in 4" :key="i" class="m-card m-skel"><span /><span /></div>
      </div>
      <div v-else-if="!cardRows.length" class="state">
        <template v-if="error"><v-icon color="error" icon="mdi-alert-circle-outline" /> {{ error }} <v-btn variant="text" color="primary" @click="load">{{ $t('c.retry') }}</v-btn></template>
        <template v-else>{{ emptyText || $t('c.empty') }}</template>
      </div>
      <ul v-else class="m-list" :class="{ dim: loading }">
        <li v-for="(row, i) in cardRows" :key="row.id ?? i">
          <div
            class="m-card" :class="{ clickable }" :role="clickable ? 'button' : undefined" :tabindex="clickable ? 0 : undefined"
            @click="clickable && emit('row', row)" @keydown="clickable && onCardKey($event, row)"
          >
            <div v-if="role.media" class="m-media"><slot :name="`item.${role.media}`" :item="row" :value="row[role.media]" /></div>
            <div class="m-main">
              <div class="m-top">
                <span class="m-title"><slot :name="`item.${role.title}`" :item="row" :value="row[role.title]">{{ plain(row, role.title) || '–' }}</slot></span>
                <span v-if="role.end" class="m-end num"><slot :name="`item.${role.end}`" :item="row" :value="row[role.end]">{{ plain(row, role.end) }}</slot></span>
              </div>
              <div v-if="role.sub.length || role.badge" class="m-sub">
                <span class="m-subtxt">
                  <template v-for="(k, j) in subKeys(row)" :key="k">
                    <span v-if="j" class="sep" aria-hidden="true">·</span>
                    <span class="m-subv"><slot :name="`item.${k}`" :item="row" :value="row[k]">{{ plain(row, k) || '–' }}</slot></span>
                  </template>
                </span>
                <span v-if="role.badge" class="m-badge"><slot :name="`item.${role.badge}`" :item="row" :value="row[role.badge]">{{ plain(row, role.badge) }}</slot></span>
              </div>
              <div v-for="k in role.wide" :key="`w${k}`" class="m-wide"><slot :name="`item.${k}`" :item="row" :value="row[k]">{{ plain(row, k) }}</slot></div>
              <dl v-if="role.meta.length" class="m-meta">
                <div v-for="k in role.meta" :key="k">
                  <dt>{{ role.label[k] }}</dt>
                  <dd><slot :name="`item.${k}`" :item="row" :value="row[k]">{{ plain(row, k) || '–' }}</slot></dd>
                </div>
              </dl>
            </div>
            <div v-if="role.actions.length" class="m-act" @click.stop>
              <template v-for="k in role.actions" :key="k"><slot :name="`item.${k}`" :item="row" :value="row[k]" /></template>
            </div>
            <v-icon v-else-if="clickable" icon="mdi-chevron-right" class="m-go" aria-hidden="true" />
          </div>
        </li>
      </ul>
      <nav v-if="pages > 1" class="m-pager" :aria-label="$t('c.perPage')">
        <v-btn icon="mdi-chevron-left" variant="text" :disabled="page <= 1" :aria-label="$t('c.back')" @click="goPage(page - 1)" />
        <span class="small">{{ page }} / {{ pages }}</span>
        <v-btn icon="mdi-chevron-right" variant="text" :disabled="page >= pages" :aria-label="$t('sf.next')" @click="goPage(page + 1)" />
      </nav>
    </template>

    <template v-else>
      <v-data-table-server
        v-if="serverPaged"
        v-model:page="page" v-model:items-per-page="perPage"
        :headers="cols" :items="rows" :items-length="total" :loading="loading"
        :items-per-page-text="$t('c.perPage')" page-text="{0}–{1} / {2}" :items-per-page-options="[25, 50, 100]" :row-props="rowProps" :mobile-breakpoint="0"
        @update:options="load" @click:row="(e, { item }) => clickable && emit('row', item)"
      >
        <template v-for="(_, name) in $slots" #[name]="slot"><slot :name="name" v-bind="slot || {}" /></template>
        <template #item.__go><v-icon icon="mdi-chevron-right" class="go" aria-hidden="true" /></template>
        <template v-if="!rows.length" #loading><div class="t-skel" aria-busy="true"><span v-for="i in 10" :key="i" /></div></template>
        <template #no-data>
          <div class="state">
            <template v-if="error"><v-icon color="error" icon="mdi-alert-circle-outline" /> {{ error }} <v-btn size="small" variant="text" color="primary" @click="load">{{ $t('c.retry') }}</v-btn></template>
            <template v-else>{{ emptyText || $t('c.empty') }}</template>
          </div>
        </template>
      </v-data-table-server>

      <v-data-table
        v-else
        v-model:page="page"
        :headers="cols" :items="shown" :loading="loading" :items-per-page="perPage"
        :items-per-page-text="$t('c.perPage')" page-text="{0}–{1} / {2}" :items-per-page-options="[25, 50, 100, -1]" :row-props="rowProps" :mobile-breakpoint="0"
        @update:items-per-page="(n) => (perPage = n)" @click:row="(e, { item }) => clickable && emit('row', item)"
      >
        <template v-for="(_, name) in $slots" #[name]="slot"><slot :name="name" v-bind="slot || {}" /></template>
        <template #item.__go><v-icon icon="mdi-chevron-right" class="go" aria-hidden="true" /></template>
        <template v-if="!shown.length" #loading><div class="t-skel" aria-busy="true"><span v-for="i in 10" :key="i" /></div></template>
        <template #no-data>
          <div class="state">
            <template v-if="error"><v-icon color="error" icon="mdi-alert-circle-outline" /> {{ error }} <v-btn size="small" variant="text" color="primary" @click="load">{{ $t('c.retry') }}</v-btn></template>
            <template v-else>{{ emptyText || $t('c.empty') }}</template>
          </div>
        </template>
      </v-data-table>
    </template>
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-4); border-bottom: 1px solid var(--c-border); flex-wrap: wrap; }
.search { max-width: 320px; min-width: 200px; }
.filters { display: contents; }
/* ป้ายตัวกรองที่ใช้: แถวเดียว เลื่อนข้างได้ (ไม่ขึ้นบรรทัดใหม่ — กฎ design-for-growth) */
.active-row { display: flex; align-items: center; gap: var(--sp-2); padding: 0 var(--sp-4) var(--sp-3); overflow-x: auto; scrollbar-width: none; }
.active-row::-webkit-scrollbar { display: none; }
.a-chip { flex: 0 0 auto; }
.a-chip :deep(.v-chip__close) { width: 24px; height: 24px; margin-inline-start: 4px; }
.a-clear { flex: 0 0 auto; min-height: 32px; }
.f-count { display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-inline-start: 6px; padding: 0 6px; border-radius: 10px; background: var(--c-select-bg); color: var(--c-select-on); font-size: var(--fs-xs); font-weight: 700; }
@media (max-width: 599px) {
  .search { max-width: none; flex: 1 1 100%; }
  .filters { display: flex; flex-direction: column; align-items: stretch; gap: var(--sp-3); flex: 1 1 100%; }
  .filters > :deep(*) { max-width: none !important; }
  .f-toggle { min-height: 40px; }
  .filters.collapsed > :deep(:not(.v-btn)) { display: none !important; }
}
.count { font-size: var(--fs-xs); }
.card :deep(tr.clickable) { cursor: pointer; }
.card :deep(tr.clickable:hover > td) { background: var(--c-hover); }
.card :deep(tr.clickable:focus-visible) { outline: 2px solid var(--c-focus); outline-offset: -2px; }
.card :deep(td.col-primary) { font-weight: 600; color: var(--c-text); }
.card :deep(.go) { color: var(--c-muted); opacity: 0.5; transition: opacity 0.15s, transform 0.15s; }
.card :deep(tr.clickable:hover .go), .card :deep(tr.clickable:focus-visible .go) { opacity: 1; transform: translateX(2px); }
.state { padding: var(--sp-8) var(--sp-4); color: var(--c-muted); text-align: center; }

/* ----- โทรศัพท์ ----- */
.m-list { list-style: none; margin: 0; padding: 0; transition: opacity 0.15s; }
.m-list.dim { opacity: 0.55; }
.m-list > li + li { border-top: 1px solid var(--c-border); }
.m-card { position: relative; display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-4); min-height: 64px; }
.m-card.clickable { cursor: pointer; }
.m-card.clickable:active { background: var(--c-hover); }
.m-card:focus-visible { outline: 2px solid var(--c-focus); outline-offset: -2px; }
.m-media { flex: 0 0 auto; }
.m-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.m-top { display: flex; align-items: baseline; gap: var(--sp-3); }
.m-title { flex: 1 1 auto; min-width: 0; font-weight: 600; color: var(--c-text); overflow-wrap: anywhere; line-height: 1.35; }
.m-end { flex: 0 0 auto; font-weight: 600; white-space: nowrap; }
.m-sub { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
/* ข้อความรองตัดบรรทัดแทน … (ใบเสนอราคาที่ป้าย "ເປີດບິນຂາຍແລ້ວ" กว้าง วันที่เคยถูกตัดเป็น 21/12…) */
.m-subtxt { flex: 1 1 auto; min-width: 0; color: var(--c-muted); font-size: var(--fs-sm); white-space: normal; overflow: hidden; }
.m-subtxt :deep(*) { display: inline; }
.m-subv { white-space: nowrap; } /* ตัดบรรทัดระหว่างค่า ไม่ตัดกลางเลขเอกสาร (QT-2026- / 00064) */
.m-subtxt .sep { margin: 0 6px; }
.m-subtxt .sep::after { content: '\200B'; } /* จุดตัดบรรทัดหลัง · (Vue ตัดช่องว่างระหว่าง span ออก) */
.m-badge { flex: 0 0 auto; }
.m-wide { margin-top: 4px; font-size: var(--fs-sm); color: var(--c-text); overflow-wrap: anywhere; line-height: 1.4; }
.m-meta { display: flex; flex-wrap: wrap; gap: 2px var(--sp-4); margin: 4px 0 0; font-size: var(--fs-sm); }
.m-meta > div { display: flex; gap: 6px; min-width: 0; }
.m-meta dt { color: var(--c-muted); white-space: nowrap; }
/* ค่ายาว (ชื่อสินค้า) ตัดคำได้ — เดิม nowrap ดันหน้ากว้างเกินจอ (ประวัติการซื้อ 675px) */
.m-meta dd { margin: 0; font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
.m-act { position: relative; z-index: 1; flex: 0 0 auto; display: flex; align-items: center; }
/* การ์ดที่ไม่ได้ตั้ง clickable แต่ชื่อเป็นลิงก์ (เช่น ลูกค้า): ขยายลิงก์คลุมทั้งการ์ด แตะตรงไหนก็เปิด — ปุ่มใน .m-act อยู่ข้างบน */
.m-card .m-title :deep(a.link)::after { content: ''; position: absolute; inset: 0; }
.m-go { flex: 0 0 auto; color: var(--c-muted); }
.m-pager { display: flex; align-items: center; justify-content: center; gap: var(--sp-3); padding: var(--sp-2); border-top: 1px solid var(--c-border); }
.m-pager .v-btn { width: 44px; height: 44px; }
/* โหลดครั้งแรกบนจอคอม: จองที่ ~10 แถว ไม่ให้ท้ายตารางกระโดดลงเมื่อข้อมูลมา (CLS) */
.t-skel { display: flex; flex-direction: column; gap: 0; padding: 0; }
.t-skel span { display: block; height: 48px; border-bottom: 1px solid var(--c-border); background: linear-gradient(90deg, transparent 0 16px, var(--c-hover) 16px 40%, transparent 40%) center / 100% 12px no-repeat; animation: skel 1.2s ease-in-out infinite; }
.m-skel { flex-direction: column; align-items: stretch; gap: 8px; }
.m-skel span { display: block; height: 12px; border-radius: 6px; background: var(--c-hover); animation: skel 1.2s ease-in-out infinite; }
.m-skel span:first-child { width: 60%; height: 14px; }
.m-skel span:last-child { width: 40%; }
@keyframes skel { 50% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) { .m-skel span, .t-skel span { animation: none; } .card :deep(.go) { transition: none; } }
</style>
