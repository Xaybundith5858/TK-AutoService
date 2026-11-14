<script setup>
import { ref, computed, onMounted } from 'vue';
import api from '../api';
import { useApp } from '../stores/app';
import { lak, cur, num, dateTime, date } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';

const app = useApp();
const d = ref(null);
const jobs = ref([]);
const loading = ref(true);
const error = ref('');

async function load() {
  loading.value = true; error.value = '';
  try {
    d.value = await api.get('/dashboard');
    if (app.can('jobs.view', 'jobs.work')) {
      jobs.value = (await api.get('/jobs', { status: 'scheduled', sort: 'asc', limit: 6 })).rows;
    }
  } catch (e) { error.value = e.message; } finally { loading.value = false; }
}
onMounted(load);

// KPI แสดงเฉพาะตัวที่ผู้ใช้มีสิทธิ์เห็น (server ไม่ส่ง field ที่ไม่มีสิทธิ์)
const kpis = computed(() => {
  const x = d.value || {};
  const list = [];
  if (x.sales_today !== undefined) list.push({ label: 'dash.salesToday', value: lak(x.sales_today), unit: 'LAK', sub: ['dash.bills', { n: x.orders_today }], to: '/reports' });
  if (x.sales_month !== undefined) list.push({ label: 'dash.salesMonth', value: lak(x.sales_month), unit: 'LAK', to: '/reports' });
  if (x.profit_month !== undefined) list.push({ label: 'dash.profitMonth', value: lak(x.profit_month), unit: 'LAK', to: '/reports' });
  if (x.receivable_lak !== undefined) list.push({ label: 'dash.receivable', value: lak(x.receivable_lak), unit: 'LAK', to: '/finance' });
  if (x.open_orders !== undefined) list.push({ label: 'dash.openOrders', value: num(x.open_orders), to: '/orders' });
  if (x.low_stock !== undefined) list.push({ label: 'dash.lowStock', value: num(x.low_stock), warn: x.low_stock > 0, to: '/stock' });
  if (x.jobs) list.push({ label: 'dash.jobsToday', value: num(x.jobs.today), sub: ['dash.jobsInProgress', { n: x.jobs.in_progress }], to: '/jobs' });
  return list;
});
const payables = computed(() => Object.entries(d.value?.payable || {}).filter(([, v]) => Number(v) !== 0));
const chart = computed(() => {
  const rows = d.value?.sales_14d || [];
  const max = Math.max(...rows.map((r) => r.revenue), 0);
  return { rows, max };
});
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.dashboard')" :subtitle="date(d?.date)">
      <v-btn variant="flat" v-if="app.can('sales.manage')" color="primary" prepend-icon="mdi-cash-register" to="/sell">{{ $t('nav.sell') }}</v-btn>
    </PageHeader>

    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">
      {{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn>
    </v-alert>
    <v-progress-linear v-if="loading" indeterminate color="primary" class="mb-4" />

    <template v-if="d">
      <div class="kpis">
        <router-link v-for="k in kpis" :key="k.label" :to="k.to" class="card kpi">
          <div class="kpi-label">{{ $t(k.label) }}</div>
          <div class="kpi-value" :class="{ warn: k.warn }">{{ k.value }} <span v-if="k.unit" class="unit">{{ k.unit }}</span></div>
          <div v-if="k.sub" class="kpi-label">{{ $t(k.sub[0], k.sub[1]) }}</div>
        </router-link>
      </div>

      <div class="grid">
        <div v-if="d.sales_14d" class="card card-pad">
          <div class="section-title">{{ $t('dash.sales14') }}</div>
          <div v-if="chart.max > 0" class="bars" role="img" :aria-label="$t('dash.sales14')">
            <div v-for="r in chart.rows" :key="r.period" class="bar-col" :title="`${date(r.period)}: ${lak(r.revenue)} LAK`">
              <div class="bar" :style="{ height: `${Math.max((r.revenue / chart.max) * 100, 2)}%` }" />
              <div class="bar-label">{{ r.period.slice(8) }}</div>
            </div>
          </div>
          <div v-else class="muted empty">{{ $t('dash.noSales') }}</div>
        </div>

        <div v-if="app.can('jobs.view', 'jobs.work')" class="card card-pad">
          <div class="d-flex align-center mb-2">
            <div class="section-title mb-0">{{ $t('dash.upcomingJobs') }}</div>
            <v-spacer />
            <v-btn variant="text" size="small" color="primary" to="/jobs">{{ $t('c.viewAll') }}</v-btn>
          </div>
          <div v-if="!jobs.length" class="muted empty">{{ $t('dash.noJobs') }}</div>
          <router-link v-for="j in jobs" :key="j.id" :to="`/jobs/${j.id}`" class="job">
            <div>
              <div class="font-weight-medium">{{ j.customer?.name || $t('c.walkIn') }} <span class="muted">· {{ j.number }}</span></div>
              <div class="kpi-label">{{ [j.vehicle?.brand, j.vehicle?.model, j.vehicle?.plate].filter(Boolean).join(' ') }}</div>
            </div>
            <div class="text-right">
              <div class="kpi-label">{{ dateTime(j.scheduled_at) }}</div>
              <StatusChip :status="j.status" />
            </div>
          </router-link>
        </div>

        <div v-if="d.payable && (payables.length || d.deposit_lak)" class="card card-pad">
          <div class="section-title">{{ $t('dash.money') }}</div>
          <dl class="dl">
            <template v-for="[c, v] in payables" :key="c"><dt>{{ $t('dash.payable') }} ({{ c }})</dt><dd class="num">{{ cur(v, c) }}</dd></template>
            <template v-if="d.deposit_lak"><dt>{{ $t('dash.deposits') }}</dt><dd class="num">{{ lak(d.deposit_lak) }} LAK</dd></template>
          </dl>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: var(--sp-3); margin-bottom: var(--sp-4); }
.kpi { padding: var(--sp-4); text-decoration: none; color: inherit; transition: border-color 0.15s; }
.kpi:hover, .kpi:focus-visible { border-color: var(--c-primary); }
.kpi-value.warn { color: var(--c-warning); }
.unit { font-size: 11px; font-weight: 400; color: var(--c-muted); }
.kpi .kpi-value { font-size: 18px; white-space: nowrap; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: var(--sp-4); align-items: start; }
.bars { display: flex; align-items: flex-end; gap: 6px; height: 180px; }
.bar-col { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px; }
.bar { width: 100%; max-width: 28px; background: var(--c-primary); border-radius: 3px 3px 0 0; opacity: 0.85; }
.bar-col:hover .bar { opacity: 1; background: var(--c-accent); }
.bar-label { font-size: 11px; color: var(--c-muted); }
.empty { padding: var(--sp-6) 0; text-align: center; }
.job { display: flex; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); text-decoration: none; color: inherit; }
.job:hover { color: var(--c-primary); }
</style>
