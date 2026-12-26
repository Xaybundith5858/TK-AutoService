<script setup>
// กระดานงานซ่อม (แบบ A — เจ้าของเลือก 2026-11-25): รถที่อยู่ในร้านแยกตามขั้นตอน ลากการ์ดหรือใช้เมนูเพื่อย้ายขั้นตอน
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import PageHeader from '../components/PageHeader.vue';
import { LANES, plateOf, carOf, since, initial, isBackward, NEEDS, MY_TURN, cardNeeds } from '../utils/repair';
import { syncQuery } from '../utils/routeQuery';
import { num, thb } from '../utils/format';

const QC_TONE = { pending: 'warning', draft: 'primary', fail: 'error', fixed: 'info', stale: 'warning', pass: 'success' };
const app = useApp();
const router = useRouter();
const { t } = useI18n();
const rows = ref([]);
const loading = ref(true);
const error = ref('');
const q = ref('');
const mineOnly = ref(false);
const need = ref(''); // กรองตาม "รออะไรอยู่" (?need=)
syncQuery({ need: [need, [MY_TURN, ...NEEDS].map((x) => x.key)] });
const now = ref(Date.now());
const isTech = !app.can('jobs.view'); // ช่าง: backend ส่งมาเฉพาะงานของตัวเองอยู่แล้ว

async function load() {
  error.value = '';
  try {
    // โหลดงานที่เปิดอยู่ให้ครบทุกหน้า (เดิม limit 200 — เกินแล้วการ์ดหายเงียบ และตัวเลข "รถในร้าน" นับผิด)
    const all = [];
    for (let page = 1; page <= 20; page += 1) {
      const r = await api.get('/jobs', { job_type: 'repair', open: '1', sort: 'asc', limit: 500, page });
      all.push(...r.rows);
      if (!r.rows.length || all.length >= r.count) break;
    }
    rows.value = all;
    // มือถือ: เปิดที่ขั้นแรกที่มีรถ
    if (!byLane.value[phoneLane.value].length) phoneLane.value = (LANES.find((l) => byLane.value[l.key].length) || LANES[0]).key;
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; nextTick(fitBoard); }
}
// แต่ละคอลัมน์เลื่อนในตัวเอง (เจ้าของเลือกแบบ A 2026-12-07): กระดานสูงพอดีจอ หัวคอลัมน์อยู่กับที่ หน้าไม่ยาวลงตามจำนวนการ์ด
const boardEl = ref(null);
const boardH = ref(0);
function fitBoard() {
  const el = boardEl.value;
  if (!el) return;
  const top = el.getBoundingClientRect().top + (document.scrollingElement?.scrollTop || 0);
  boardH.value = Math.max(360, Math.floor(window.innerHeight - top - 16));
}
let timer;
onMounted(() => { load(); timer = setInterval(() => { now.value = Date.now(); }, 60000); window.addEventListener('resize', fitBoard); });
onBeforeUnmount(() => { clearInterval(timer); window.removeEventListener('resize', fitBoard); });

const mine = (j) => j.technicians.some((x) => x.user_id === app.user.id);
const canHandover = app.can('jobs.manage') || app.can('sales.manage');
const canMove = (j) => app.can('jobs.manage') || (app.can('jobs.work') && mine(j));
const hasNeed = (j, k) => (k === MY_TURN.key ? !!j.my_turn : (j.attention || []).includes(k));
const shown = computed(() => {
  const s = q.value.trim().toLowerCase();
  return rows.value.filter((j) => (!mineOnly.value || mine(j)) && (!need.value || hasNeed(j, need.value))
    && (!s || [j.number, j.vehicle?.plate, j.customer?.name, j.customer?.phone, j.symptom].some((x) => (x || '').toLowerCase().includes(s))));
});
const byLane = computed(() => Object.fromEntries(LANES.map((l) => [l.key, shown.value.filter((j) => j.repair_status === l.key)])));
// ตัวกรองแถวเดียว: เฉพาะเรื่องที่มีงานอยู่ (หรือที่เลือกไว้) เลื่อนข้างได้เมื่อไม่พอ
const needChips = computed(() => [MY_TURN, ...NEEDS].map((x) => ({ ...x, n: rows.value.filter((j) => hasNeed(j, x.key)).length })).filter((x) => x.n || x.key === need.value));
// มือถือเห็นทีละขั้น: กดตัวกรองแล้วไปขั้นแรกที่มีงานตรงเงื่อนไข
function pickNeed(k) {
  need.value = need.value === k ? '' : k;
  if (!byLane.value[phoneLane.value].length) phoneLane.value = (LANES.find((l) => byLane.value[l.key].length) || LANES[0]).key;
}
const kpis = computed(() => [
  { key: 'all', label: t('rp.inShop'), icon: 'mdi-car-multiple', tone: 'neutral', n: rows.value.length },
  ...['awaiting_approval', 'awaiting_parts', 'ready'].map((k) => ({ key: k, label: t(`rp.st.${k}`), icon: LANES.find((l) => l.key === k).icon, tone: LANES.find((l) => l.key === k).tone, n: rows.value.filter((j) => j.repair_status === k).length })),
]);
// วันที่รอรับ (RQ-7) นับจากเวลาที่ย้ายเข้า "ซ่อมเสร็จ รอรับ"
const waitDays = (j) => (j.repair_status === 'ready' && j.ready_at ? Math.floor((now.value - new Date(j.ready_at).getTime()) / 86400000) : 0);
// ยอดค้างรับตอนส่งรถ (เห็นเฉพาะคนที่ดูราคาได้ — server ตัดช่องเงินออกให้คนอื่น)
const due = (j) => (j.order && j.order.total_thb != null ? j.order.total_thb - (j.order.returned_thb || 0) - (j.order.paid_thb || 0) : null);
// มือถือ: กระดานแสดงทีละขั้นตอนผ่านแถบแท็บ (ลากด้วยนิ้วไม่ได้ และ 5 คอลัมน์ต้องเลื่อนข้าง) — ย้ายขั้นตอนใช้เมนู ⋮
const phoneLane = ref(LANES[0].key);
const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const late = (j) => j.promised_at && new Date(j.promised_at).getTime() < now.value && j.repair_status !== 'ready';

// ----- ย้ายขั้นตอน -----
async function move(j, to) {
  if (!j || j.repair_status === to) return;
  if (!canMove(j)) { app.warn(t('rp.cantMove')); return; }
  // R-3: "รอรับ" = ปิดบิลในหน้างาน · "ส่งแล้ว" = ส่งรถ+รับเงินในหน้างาน · ปิดบิลแล้วย้ายกลับไม่ได้ (RQ-15)
  if (to === 'ready' || to === 'delivered') { router.push(`/repairs/${j.id}?act=${to === 'ready' ? 'close' : 'handover'}`); return; }
  if (j.closed_at) { app.warn(t('err.BILL_CLOSED')); return; }
  const from = j.repair_status;
  if (isBackward(from, to) && !(await app.confirm(t('rp.backTitle', { n: plateOf(j.vehicle), s: t(`rp.st.${to}`) }), t('rp.backText', { c: t(`rp.st.${from}`) }), true))) return;
  j.repair_status = to; // แสดงผลทันที ถ้า server ไม่ยอมคืนค่าเดิม
  try {
    const r = await api.post(`/jobs/${j.id}/repair-status`, { status: to });
    Object.assign(j, { repair_status: r.repair_status, status: r.status, started_at: r.started_at });
    load();
    app.ok(t('rp.moved', { n: plateOf(j.vehicle), s: t(`rp.st.${to}`) }));
  } catch (e) { j.repair_status = from; app.fail(e); }
}
const dragId = ref(null);
const overLane = ref('');
function onDrop(lane) {
  const j = rows.value.find((x) => x.id === dragId.value);
  dragId.value = null; overLane.value = '';
  move(j, lane);
}
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.repairs')" :subtitle="$t(touch ? 'rp.boardSubTouch' : 'rp.boardSub')">
      <v-btn variant="text" icon="mdi-refresh" :aria-label="$t('dsh.refresh')" @click="load" />
      <v-btn v-if="app.can('jobs.manage')" variant="flat" color="primary" prepend-icon="mdi-car-arrow-right" to="/repairs/new">{{ $t('nav.repairIntake') }}</v-btn>
    </PageHeader>

    <div class="kpis mb-4">
      <div v-for="k in kpis" :key="k.key" class="card card-pad kpi">
        <span class="ic-tile" :class="`tone-${k.tone}`"><v-icon :icon="k.icon" /></span>
        <div><div class="kpi-label">{{ k.label }}</div><div class="kpi-value">{{ num(k.n) }}</div></div>
      </div>
    </div>

    <div class="tools mb-3">
      <v-text-field v-model="q" :placeholder="$t('rp.searchBoard')" prepend-inner-icon="mdi-magnify" clearable hide-details density="compact" style="max-width: 340px" />
      <v-switch v-if="!isTech && app.can('jobs.work')" v-model="mineOnly" :label="$t('rp.mineOnly')" hide-details density="compact" color="primary" />
    </div>

    <div v-if="needChips.length" class="needs mb-3" role="group" :aria-label="$t('rp.needTitle')" data-testid="need-filter">
      <button
        v-for="x in needChips" :key="x.key" type="button" class="need" :class="{ on: need === x.key }" :aria-pressed="need === x.key" @click="pickNeed(x.key)"
      ><v-icon :icon="x.icon" size="16" :class="need === x.key ? '' : `text-${x.tone}`" /> {{ $t(`rp.need.${x.key}`) }} <b class="tn">{{ x.n }}</b><v-icon v-if="need === x.key" icon="mdi-close" size="14" /></button>
    </div>

    <v-tabs v-model="phoneLane" class="lane-tabs mb-3" density="compact" show-arrows color="primary">
      <v-tab v-for="l in LANES" :key="l.key" :value="l.key">
        <span class="dot mr-2" :class="`tone-${l.tone}`" />{{ $t(`rp.st.${l.key}`) }}<span class="lane-n ml-2">{{ byLane[l.key].length }}</span>
      </v-tab>
    </v-tabs>

    <div v-if="error" class="card card-pad text-error">{{ error }} <v-btn variant="text" color="primary" @click="load">{{ $t('c.retry') }}</v-btn></div>
    <div v-else ref="boardEl" class="board" :class="{ busy: loading }" :style="boardH ? { '--board-h': `${boardH}px` } : null" data-testid="repair-board">
      <section
        v-for="l in LANES" :key="l.key" class="lane" :class="{ over: overLane === l.key, sel: phoneLane === l.key }"
        @dragover.prevent="overLane = l.key" @dragleave="overLane === l.key && (overLane = '')" @drop.prevent="onDrop(l.key)"
      >
        <header class="lane-h">
          <span class="dot" :class="`tone-${l.tone}`" />
          <span class="lane-t">{{ $t(`rp.st.${l.key}`) }}</span>
          <span class="lane-n">{{ byLane[l.key].length }}</span>
        </header>
        <div class="lane-body">
        <div v-if="!loading && !byLane[l.key].length" class="empty">{{ $t('rp.emptyLane') }}</div>
        <article
          v-for="j in byLane[l.key]" :key="j.id" class="job" :class="{ late: late(j) }" :draggable="canMove(j)" tabindex="0"
          @dragstart="dragId = j.id" @dragend="dragId = null; overLane = ''" @click="router.push(`/repairs/${j.id}`)" @keydown.enter="router.push(`/repairs/${j.id}`)"
        >
          <div class="row1">
            <span class="plate">{{ plateOf(j.vehicle) }}</span>
            <v-spacer />
            <v-menu v-if="j.closed_at ? canHandover : canMove(j)" location="bottom end">
              <template #activator="{ props: p }">
                <v-btn v-bind="p" icon="mdi-dots-vertical" variant="text" size="small" class="menu-btn" :aria-label="$t('rp.moveTo')" @click.stop />
              </template>
              <v-list v-if="j.closed_at" density="compact">
                <v-list-item prepend-icon="mdi-car-key" @click="router.push(`/repairs/${j.id}?act=handover`)">
                  <v-list-item-title>{{ $t('rc.handover') }}</v-list-item-title>
                </v-list-item>
              </v-list>
              <v-list v-else density="compact">
                <v-list-subheader>{{ $t('rp.moveTo') }}</v-list-subheader>
                <v-list-item v-for="o in LANES.filter((x) => x.key !== j.repair_status)" :key="o.key" :prepend-icon="o.icon" @click="move(j, o.key)">
                  <v-list-item-title>{{ $t(`rp.st.${o.key}`) }}</v-list-item-title>
                </v-list-item>
              </v-list>
            </v-menu>
          </div>
          <!-- ป้ายแยกแถว ไม่บีบจนเหลือไอคอน · ประกัน = โล่, QC = ใบตรวจ (เดิมใช้ไอคอนเดียวกัน) -->
          <div v-if="j.active_warranty || j.qc_state" class="chips">
            <span v-if="j.active_warranty" class="chip tone-warning"><v-icon icon="mdi-shield-check-outline" size="14" /><span class="chip-t">{{ $t('rp.inWarranty') }}</span></span>
            <!-- R-5 RQ-21: ป้าย QC (งานเริ่มซ่อมแล้ว ยังไม่ปิดบิล) -->
            <span v-if="j.qc_state" class="chip" :class="`tone-${QC_TONE[j.qc_state]}`"><v-icon icon="mdi-clipboard-check-outline" size="14" /><span class="chip-t">{{ $t(`ck.board.${j.qc_state}`) }}</span></span>
          </div>
          <div v-if="cardNeeds(j).length" class="chips" data-testid="card-need">
            <span class="chip" :class="`tone-${cardNeeds(j)[0].tone}`"><v-icon :icon="cardNeeds(j)[0].icon" size="14" /><span class="chip-t">{{ $t(`rp.need.${cardNeeds(j)[0].key}`) }}</span></span>
          </div>
          <div class="sym">{{ j.symptom }}</div>
          <div class="meta"><span>{{ carOf(j.vehicle) || j.customer?.name }}</span><span v-if="j.odometer_in != null" class="tn">{{ num(j.odometer_in) }} km</span></div>
          <div class="meta">
            <template v-if="j.technicians.length">
              <span v-for="x in j.technicians" :key="x.user_id" class="av" :title="x.user?.full_name">{{ initial(x.user?.full_name) }}</span>
            </template>
            <span v-else class="faint">{{ $t('rp.noTech') }}</span>
            <v-spacer />
            <span v-if="late(j)" class="text-error" :title="$t('rp.promisedLate')"><v-icon icon="mdi-alarm" size="14" /></span>
            <!-- RQ-7: ไม่คิดค่าฝากรถ แต่บอกว่ารอรับมากี่วัน (ตั้งแต่ 1 วันขึ้นไป) -->
            <span v-if="j.closed_at && due(j) != null && app.can('sales.view')" class="due tn" :class="due(j) > 0 ? 'text-warning' : 'text-success'">{{ due(j) > 0 ? `${$t('rc.dueShort')} ฿${thb(due(j))}` : '✓' }}</span>
            <span v-if="waitDays(j) > 0" class="wait">{{ $t('rp.waitingDays', { n: waitDays(j) }) }}</span>
            <span class="tn">{{ since(t, j.scheduled_at, now) }}</span>
          </div>
        </article>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-3); }
.kpi { display: flex; align-items: center; gap: var(--sp-3); }
.tools { display: flex; align-items: center; gap: var(--sp-4); }
.needs { display: flex; gap: var(--sp-2); overflow-x: auto; scrollbar-width: thin; padding: 2px 2px 4px; }
.need { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; height: 34px; padding: 0 12px; border: 1px solid var(--c-border); border-radius: 999px; background: var(--c-surface); color: var(--c-text); font-size: var(--fs-xs); white-space: nowrap; }
.need:hover { border-color: var(--c-border-strong); }
.need.on { background: var(--c-text); color: var(--c-surface); border-color: var(--c-text); }
.need:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
.board { display: grid; grid-template-columns: repeat(5, minmax(184px, 1fr)); gap: var(--sp-3); overflow-x: auto; padding-bottom: var(--sp-2); align-items: start; }
.board.busy { opacity: 0.6; }
.lane { background: var(--c-surface-2); border: 1px solid var(--c-border); border-radius: var(--r-md); padding: var(--sp-2); display: flex; flex-direction: column; gap: var(--sp-2); min-height: 160px; max-height: var(--board-h, none); transition: border-color 0.15s; }
.lane-body { display: flex; flex-direction: column; gap: var(--sp-2); min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; margin-right: calc(-1 * var(--sp-1)); padding-right: var(--sp-1); }
.lane-h { flex-shrink: 0; }
.lane.over { border-color: var(--c-primary); border-style: dashed; }
.lane-h { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-1) var(--sp-2); font-size: var(--fs-sm); font-weight: 700; }
.lane-t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lane-n { margin-left: auto; color: var(--c-muted); font-weight: 600; font-size: var(--fs-xs); }
.dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; background: currentColor; }
.empty { color: var(--c-faint); font-size: var(--fs-xs); text-align: center; padding: var(--sp-5) 0; border: 1px dashed var(--c-border); border-radius: var(--r-sm); }
.job { background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); display: flex; flex-direction: column; gap: 4px; cursor: pointer; transition: border-color 0.15s; }
.job:hover { border-color: var(--c-border-strong); }
.job:focus-visible { border-color: var(--c-border-strong); outline: 2px solid var(--c-focus); outline-offset: -2px; } /* กรอบโฟกัสคีย์บอร์ด (เดิม outline: none มองไม่เห็นว่าอยู่การ์ดไหน) */
.job[draggable='true'] { cursor: grab; }
.job.late { border-left: 3px solid var(--c-error); }
.due { font-size: var(--fs-xs); font-weight: 600; }
.wait { font-size: var(--fs-xs); font-weight: 600; color: var(--c-warning); white-space: nowrap; }
.row1 { display: flex; align-items: center; gap: var(--sp-2); min-height: 28px; min-width: 0; }
.menu-btn { margin: -6px -8px -6px 0; }
.chips { display: flex; gap: var(--sp-1); min-width: 0; overflow: hidden; }
.chips .chip { min-width: 0; flex-shrink: 1; }
.chip-t { overflow: hidden; text-overflow: ellipsis; }
.plate { flex-shrink: 0; font-weight: 700; font-size: var(--fs-md); white-space: nowrap; }
.chip { display: inline-flex; align-items: center; gap: 3px; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.sym { font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta { display: flex; align-items: center; gap: var(--sp-2); font-size: var(--fs-xs); color: var(--c-muted); min-width: 0; }
.meta > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tn { font-variant-numeric: tabular-nums; white-space: nowrap; }
.faint { color: var(--c-faint); }
.av { width: 22px; height: 22px; border-radius: 50%; background: var(--c-navy-soft); color: var(--c-navy); font-size: 12px; font-weight: 700; display: inline-grid; place-items: center; flex-shrink: 0; }
@media (max-width: 960px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.lane-tabs { display: none; }
@media (max-width: 700px) {
  .lane-tabs { display: flex; }
  .need { height: 40px; }
  .board { grid-template-columns: minmax(0, 1fr); overflow: visible; }
  .lane:not(.sel) { display: none; }
  .lane-h { display: none; }
  .lane { background: transparent; border: 0; padding: 0; min-height: 0; max-height: none; }
  .lane-body { overflow: visible; margin-right: 0; padding-right: 0; }
  .tools { flex-wrap: nowrap; gap: var(--sp-2); }
  /* KPI 4 ช่องแถวเดียวแบบย่อ (เดิมกินจอ ~40%) */
  .kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-2); }
  .kpi { flex-direction: column; align-items: flex-start; gap: 0; padding: var(--sp-2) var(--sp-3) !important; }
  .kpi .ic-tile { display: none; }
  .kpi-label { font-size: 12px; line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
}
</style>
