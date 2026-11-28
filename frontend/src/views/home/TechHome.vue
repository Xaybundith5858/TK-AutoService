<script setup>
// หน้าแรกช่าง (ข้อ 10): งานซ่อมที่ตัวเองรับผิดชอบ + งานติดตั้งที่นัดไว้ — server ส่งเฉพาะงานของช่างคนนี้อยู่แล้ว
// เรียงงานที่ต้องลงมือก่อน: QC ไม่ผ่าน → กำลังซ่อม → รออะไหล่ → รับรถ/ตรวจ → รอลูกค้าอนุมัติ → ซ่อมเสร็จ รอรับ
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../../api';
import { useApp } from '../../stores/app';
import { num, dateTime } from '../../utils/format';
import { laneOf, plateOf, carOf, since } from '../../utils/repair';
import StatusChip from '../../components/StatusChip.vue';

const QC_TONE = { pending: 'warning', draft: 'primary', fail: 'error', fixed: 'info', stale: 'warning', pass: 'success' };
const ORDER = ['repairing', 'awaiting_parts', 'inspecting', 'awaiting_approval', 'ready'];
const app = useApp();
const { t } = useI18n();
const repairs = ref([]);
const installs = ref([]);
const loading = ref(true);
const error = ref('');
const now = ref(Date.now());

async function load() {
  loading.value = true; error.value = '';
  try {
    const [r, i] = await Promise.all([
      api.get('/jobs', { job_type: 'repair', open: '1', sort: 'asc', limit: 200 }),
      api.get('/jobs', { job_type: 'install', status: 'scheduled', sort: 'asc', limit: 10 }),
    ]);
    repairs.value = r.rows; installs.value = i.rows;
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
let timer;
onMounted(() => { load(); timer = setInterval(() => { now.value = Date.now(); }, 60000); });
onBeforeUnmount(() => clearInterval(timer));

const rank = (j) => (j.qc_state === 'fail' ? -1 : ORDER.indexOf(j.repair_status));
const sorted = computed(() => [...repairs.value].sort((a, b) => rank(a) - rank(b)));
const late = (j) => j.promised_at && new Date(j.promised_at).getTime() < now.value && j.repair_status !== 'ready';
const counts = computed(() => ({
  all: repairs.value.length,
  fix: repairs.value.filter((j) => j.qc_state === 'fail').length,
  late: repairs.value.filter(late).length,
}));
</script>

<template>
  <div class="page home">
    <header class="head">
      <div class="min-w-0">
        <h1 class="title">{{ $t('home.myJobs') }}</h1>
        <div class="muted small">{{ app.user?.full_name }} · {{ $t('home.myJobsSub', { n: counts.all }) }}<template v-if="counts.fix"> · <span class="text-error">{{ $t('home.qcFix', { n: counts.fix }) }}</span></template><template v-if="counts.late"> · <span class="text-error">{{ $t('home.late', { n: counts.late }) }}</span></template></div>
      </div>
      <div class="head-actions">
        <v-btn icon="mdi-refresh" variant="text" :loading="loading" :aria-label="$t('dsh.refresh')" @click="load" />
        <v-btn variant="outlined" prepend-icon="mdi-view-column-outline" to="/repairs">{{ $t('dsh.rp.openBoard') }}</v-btn>
      </div>
    </header>

    <v-alert v-if="error" type="error" variant="tonal">
      {{ $t('dsh.loadError') }}: {{ error }}
      <template #append><v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></template>
    </v-alert>

    <section class="card pad">
      <div class="section-title"><v-icon icon="mdi-wrench-outline" size="18" class="muted" /> {{ $t('nav.repairs') }}</div>
      <div v-if="loading && !repairs.length"><v-skeleton-loader type="list-item-two-line, list-item-two-line" /></div>
      <div v-else-if="!repairs.length" class="empty">
        <v-icon icon="mdi-check-circle-outline" size="28" class="muted" />
        <div class="muted">{{ $t('home.noRepairs') }}</div>
      </div>
      <router-link v-for="j in sorted" :key="j.id" :to="`/repairs/${j.id}`" class="job" :class="{ late: late(j) }">
        <div class="job-main">
          <div class="job-top">
            <span class="plate">{{ plateOf(j.vehicle) }}</span>
            <span class="chips">
              <span class="chip" :class="`tone-${laneOf(j.repair_status)?.tone}`">{{ $t(`rp.st.${j.repair_status}`) }}</span>
              <span v-if="j.qc_state" class="chip" :class="`tone-${QC_TONE[j.qc_state]}`"><v-icon icon="mdi-clipboard-check-outline" size="14" /> {{ $t(`ck.board.${j.qc_state}`) }}</span>
            </span>
          </div>
          <div class="sym">{{ j.symptom }}</div>
          <div class="small muted">{{ carOf(j.vehicle) }}<template v-if="j.odometer_in != null"> · {{ num(j.odometer_in) }} km</template> · {{ since(t, j.scheduled_at, now) }}</div>
        </div>
        <div class="job-side">
          <span v-if="late(j)" class="small text-error"><v-icon icon="mdi-alarm" size="14" /> {{ $t('rp.promisedLate') }}</span>
          <span v-else-if="j.promised_at" class="small muted">{{ dateTime(j.promised_at) }}</span>
          <v-icon icon="mdi-chevron-right" class="muted" />
        </div>
      </router-link>
    </section>

    <section class="card pad">
      <div class="section-title"><v-icon icon="mdi-calendar-clock" size="18" class="muted" /> {{ $t('dash.upcomingJobs') }}</div>
      <div v-if="!loading && !installs.length" class="empty"><div class="muted">{{ $t('dash.noJobs') }}</div></div>
      <router-link v-for="j in installs" :key="j.id" :to="`/jobs/${j.id}`" class="job">
        <div class="job-main">
          <div class="job-top"><span class="plate">{{ j.customer?.name || $t('c.walkIn') }}</span><span class="small muted">{{ j.number }}</span></div>
          <div class="small muted">{{ [j.vehicle?.brand, j.vehicle?.model, j.vehicle?.plate].filter(Boolean).join(' ') }}</div>
        </div>
        <div class="job-side"><span class="small muted">{{ dateTime(j.scheduled_at) }}</span><StatusChip :status="j.status" /></div>
      </router-link>
    </section>
  </div>
</template>

<style scoped>
.home { display: flex; flex-direction: column; gap: var(--sp-4); }
.head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--sp-3); }
.head-actions { display: flex; align-items: center; gap: var(--sp-2); flex-shrink: 0; }
.title { font-size: 24px; font-weight: 700; line-height: 1.3; }
.min-w-0 { min-width: 0; }
.small { font-size: var(--fs-xs); }
.pad { padding: var(--sp-5); }
.section-title { display: flex; align-items: center; gap: var(--sp-2); }
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-1); padding: var(--sp-6) 0; text-align: center; }
.job { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-3) var(--sp-2); margin: 0 calc(-1 * var(--sp-2)); border-top: 1px solid var(--c-border); color: inherit; text-decoration: none; border-radius: var(--r-sm); }
.job:hover { background: var(--c-hover); }
.job:focus-visible { outline: 2px solid var(--c-focus); outline-offset: -2px; }
.job-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.job-top { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: nowrap; min-width: 0; overflow: hidden; }
.chips { display: flex; gap: var(--sp-2); min-width: 0; overflow: hidden; }
.plate { font-weight: 700; font-size: var(--fs-md); white-space: nowrap; }
.chip { display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.sym { font-size: var(--fs-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.job-side { display: flex; align-items: center; gap: var(--sp-2); flex-shrink: 0; text-align: right; }
.job.late .plate { color: var(--c-error); }
@media (max-width: 600px) {
  .head { align-items: flex-start; flex-direction: column; }
  .job-side .muted.small { display: none; }
  .job-top { flex-direction: column; align-items: flex-start; gap: 4px; }
  .chips { max-width: 100%; }
}
/* แท็บเล็ต/มือถือ/จอสัมผัส: ปุ่มกดง่าย ≥ 40px */
@media (max-width: 1024px), (pointer: coarse) { .head-actions :deep(.v-btn), .sec-head :deep(.v-btn) { min-height: 40px; } }
</style>
