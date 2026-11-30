<script setup>
import { LOGO } from '../utils/brand';
// ชุดข้อมูลบัญชี: เลือกช่วง → สรุป + ตรวจยอด → ดาวน์โหลด Excel ไฟล์เดียวหลายแผ่น (docs/ACCOUNTANT_PACK.md)
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, minor, num, cur, date, today, locName } from '../utils/format';
import { buildXlsx, downloadBlob } from '../utils/xlsx';
import { buildPackSheets } from '../utils/accountantPack';
import PageHeader from '../components/PageHeader.vue';
import DateField from '../components/DateField.vue';
import KpiCard from '../components/charts/KpiCard.vue';

const { t, te, locale } = useI18n();
const app = useApp();

const now = today();
const thisYear = Number(now.slice(0, 4));
const mode = ref('year');
const year = ref(thisYear);
const month = ref(now.slice(0, 7));
const from = ref(`${thisYear}-01-01`);
const to = ref(now);
const years = Array.from({ length: 6 }, (_, i) => thisYear - i);
const months = computed(() => {
  const out = [];
  for (let y = thisYear; y >= thisYear - 2; y -= 1) {
    for (let m = 12; m >= 1; m -= 1) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (key <= now.slice(0, 7)) out.push({ value: key, title: `${String(m).padStart(2, '0')}/${y}` });
    }
  }
  return out;
});
const lastDay = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const capToday = (d) => (d > now ? now : d);
const period = computed(() => {
  if (mode.value === 'year') return { from: `${year.value}-01-01`, to: capToday(`${year.value}-12-31`) };
  if (mode.value === 'month') return { from: `${month.value}-01`, to: capToday(lastDay(month.value)) };
  return { from: from.value, to: to.value };
});

const data = ref(null);
const loading = ref(false);
const error = ref('');
const downloading = ref(false);
let seq = 0;
async function load() {
  const p = period.value;
  if (!p.from || !p.to) return;
  const my = ++seq;
  loading.value = true; error.value = '';
  try {
    const r = await api.get('/reports/accountant-pack', p);
    if (my === seq) data.value = r;
  } catch (e) {
    if (my === seq) { error.value = e.message; data.value = null; }
  } finally {
    if (my === seq) loading.value = false;
  }
}
watch(period, load, { immediate: true, deep: true });

const sheets = computed(() => (data.value ? buildPackSheets(data.value, { t, te, locName, locale: locale.value, shopName: app.settings?.shop_name }) : []));
const failed = computed(() => (data.value ? data.value.checks.filter((c) => !c.ok) : []));
const s = computed(() => data.value?.summary);
const lak = (v) => minor(v, 'LAK');
const checkLabel = (c) => t(`ap.ck.${c.key}`, { a: c.account || c.currency || '' });
const checkVal = (c, v) => (c.key === 'cash' || c.key === 'payables_now' ? cur(v, c.currency) : thb(v));

function download() {
  if (!data.value) return;
  downloading.value = true;
  try {
    const blob = buildXlsx(sheets.value.map(({ name, rows, bold }) => ({ name, rows, bold })));
    downloadBlob(blob, `TK-accountant-pack_${data.value.from}_${data.value.to}.xlsx`);
  } finally {
    downloading.value = false;
  }
}
const doPrint = () => window.print();
const ICON = {
  summary: 'mdi-scale-balance', sales: 'mdi-receipt-text-outline', returns: 'mdi-keyboard-return', forfeits: 'mdi-cash-lock', entries: 'mdi-wallet-outline',
  purchases: 'mdi-truck-delivery-outline', stock: 'mdi-warehouse', cash: 'mdi-bank-outline', cashRows: 'mdi-swap-vertical', balances: 'mdi-account-cash-outline',
  voids: 'mdi-cancel', vat: 'mdi-percent-outline',
};
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('ap.title')" :subtitle="$t('ap.subtitle')">
      <v-btn variant="outlined" prepend-icon="mdi-printer-outline" :disabled="!data" @click="doPrint">{{ $t('ap.printSummary') }}</v-btn>
      <v-btn color="primary" variant="flat" prepend-icon="mdi-microsoft-excel" :disabled="!data || loading" :loading="downloading" @click="download">{{ $t('ap.download') }}</v-btn>
    </PageHeader>

    <div class="card card-pad mb-4 no-print period">
      <v-btn-toggle v-model="mode" mandatory divided variant="outlined" density="comfortable" color="primary" class="toggle" :aria-label="$t('ap.year')">
        <v-btn value="year">{{ $t('ap.year') }}</v-btn>
        <v-btn value="month">{{ $t('ap.month') }}</v-btn>
        <v-btn value="custom">{{ $t('ap.custom') }}</v-btn>
      </v-btn-toggle>
      <v-select v-if="mode === 'year'" v-model="year" :items="years" :label="$t('ap.pickYear')" hide-details class="pick" />
      <v-select v-else-if="mode === 'month'" v-model="month" :items="months" :label="$t('ap.pickMonth')" hide-details class="pick" />
      <template v-else>
        <DateField v-model="from" :label="$t('c.from')" class="pick" />
        <DateField v-model="to" :label="$t('c.to')" class="pick" />
      </template>
      <div class="range muted">{{ date(period.from) }} – {{ date(period.to) }}</div>
    </div>

    <v-progress-linear v-if="loading" indeterminate color="primary" class="mb-4" />
    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <div v-if="data" class="print-area">
      <div class="print-title">
        <div class="font-weight-bold d-flex align-center ga-2"><img :src="LOGO" class="print-logo" alt="" />{{ app.settings?.shop_name }} — {{ $t('ap.title') }}</div>
        <div class="text-caption">{{ date(data.from) }} – {{ date(data.to) }} · {{ $t('ap.reportCur') }}</div>
      </div>

      <v-alert v-if="!failed.length" type="success" variant="tonal" density="compact" class="mb-4" icon="mdi-check-decagram">{{ $t('ap.checksOk', { n: data.checks.length }) }}</v-alert>
      <v-alert v-else type="error" variant="tonal" density="compact" class="mb-4">{{ $t('ap.checksBad', { n: failed.length }) }}</v-alert>
      <v-alert v-if="s.missing_lak" type="warning" variant="tonal" density="compact" class="mb-4">{{ $t('ap.missingLak', { n: s.missing_lak }) }}</v-alert>

      <div class="kpis mb-4">
        <KpiCard :label="$t('rep.revenue')" icon="mdi-cash-register" tone="navy" :value="thb(s.totals.revenue)" :sub="`${lak(s.lak.revenue)} LAK`" />
        <KpiCard :label="$t('ap.cost')" icon="mdi-package-variant-closed" tone="violet" :value="thb(s.totals.cost)" :sub="`${lak(s.lak.cost)} LAK`" />
        <KpiCard :label="$t('rep.expenses')" icon="mdi-wallet-outline" tone="warning" :value="thb(s.totals.expenses)" :sub="`${lak(s.lak.expenses)} LAK`" />
        <KpiCard :label="$t('rep.netProfit')" icon="mdi-scale-balance" :tone="s.totals.net_profit < 0 ? 'error' : 'success'" :value="thb(s.totals.net_profit)" :sub="`${lak(s.lak.net_profit)} LAK`" />
      </div>

      <div class="grid mb-4">
        <div class="card card-pad">
          <div class="section-title">{{ $t('ap.pl') }}</div>
          <div class="pl">
            <div class="row head"><span /><span class="num">THB</span><span class="num">LAK</span></div>
            <div class="row sub"><span>{{ $t('rep.productRevenue') }}</span><span class="num">{{ thb(s.totals.product_revenue) }}</span><span /></div>
            <div class="row sub"><span>{{ $t('rep.serviceRevenue') }}</span><span class="num">{{ thb(s.totals.service_revenue) }}</span><span /></div>
            <div class="row sub"><span>{{ $t('ap.returns') }}</span><span class="num">{{ thb(s.totals.returns) }}</span><span /></div>
            <div class="row strong"><span>{{ $t('rep.revenue') }}</span><span class="num">{{ thb(s.totals.revenue) }}</span><span class="num">{{ lak(s.lak.revenue) }}</span></div>
            <div class="row"><span>{{ $t('ap.cost') }}</span><span class="num">−{{ thb(s.totals.cost) }}</span><span class="num">−{{ lak(s.lak.cost) }}</span></div>
            <div class="row strong"><span>{{ $t('rep.grossProfit') }}</span><span class="num">{{ thb(s.totals.gross_profit) }}</span><span class="num">{{ lak(s.lak.gross_profit) }}</span></div>
            <div class="row"><span>{{ $t('rep.otherIncome') }}</span><span class="num">{{ thb(s.totals.other_income) }}</span><span class="num">{{ lak(s.lak.other_income) }}</span></div>
            <div class="row"><span>{{ $t('rep.forfeited') }}</span><span class="num">{{ thb(s.totals.forfeited_deposits) }}</span><span class="num">{{ lak(s.lak.forfeited_deposits) }}</span></div>
            <div class="row"><span>{{ $t('rep.expenses') }}</span><span class="num">−{{ thb(s.totals.expenses) }}</span><span class="num">−{{ lak(s.lak.expenses) }}</span></div>
            <div class="row total"><span>{{ $t('rep.netProfit') }}</span><span class="num" :class="{ neg: s.totals.net_profit < 0 }">{{ thb(s.totals.net_profit) }}</span><span class="num">{{ lak(s.lak.net_profit) }}</span></div>
            <div class="row"><span>{{ $t('ap.stockLoss') }}<div class="hint">{{ $t('ap.stockLossNote') }}</div></span><span class="num">{{ s.totals.stock_adjust_loss < 0 ? '+' : '' }}{{ thb(-s.totals.stock_adjust_loss) }}</span><span /></div>
            <div class="row strong"><span>{{ $t('ap.netAfterLoss') }}</span><span class="num">{{ thb(s.totals.net_after_stock_loss) }}</span><span /></div>
          </div>
          <div class="hint mt-3">{{ $t('ap.lakNote') }}</div>
        </div>

        <div class="card card-pad no-print">
          <div class="section-title">{{ $t('ap.sheets') }}</div>
          <div class="sheets">
            <div v-for="sh in sheets" :key="sh.key" class="sheet">
              <span class="ic-tile tone-navy"><v-icon :icon="ICON[sh.key]" /></span>
              <div class="min-w-0">
                <div class="font-weight-medium">{{ sh.name }}</div>
                <div class="hint clamp1">{{ $t(`ap.d.${sh.key}`) }}</div>
              </div>
              <span class="count">{{ sh.key === 'summary' ? '' : $t('ap.rows', { n: num(sh.count) }) }}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="card mb-4">
        <div class="section-title card-pad pb-0">{{ $t('ap.checks') }}</div>
        <v-table density="comfortable">
          <thead><tr><th>{{ $t('ap.check') }}</th><th class="num">{{ $t('ap.inPack') }}</th><th class="num">{{ $t('ap.inReport') }}</th><th>{{ $t('ap.result') }}</th></tr></thead>
          <tbody>
            <tr v-for="(c, i) in data.checks" :key="i">
              <td>{{ checkLabel(c) }}</td>
              <td class="num">{{ checkVal(c, c.pack) }}</td>
              <td class="num">{{ checkVal(c, c.report) }}</td>
              <td><span class="badge" :class="c.ok ? 'ok' : 'bad'"><v-icon :icon="c.ok ? 'mdi-check' : 'mdi-alert'" size="14" />{{ c.ok ? $t('ap.match') : $t('ap.mismatch') }}</span></td>
            </tr>
          </tbody>
        </v-table>
      </div>

      <div class="card card-pad">
        <div class="section-title">{{ $t('ap.notes') }}</div>
        <ul class="notes">
          <li>{{ $t('ap.note1') }}</li>
          <li>{{ $t('ap.note2') }}</li>
          <li>{{ $t('ap.note3') }}</li>
          <li>{{ $t('ap.note4') }}</li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.period { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; }
.toggle { height: 40px; }
.pick { max-width: 180px; min-width: 150px; }
.range { font-size: var(--fs-sm); font-variant-numeric: tabular-nums; }
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-3); }
@media (max-width: 1100px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 560px) { .kpis { grid-template-columns: 1fr; } }
.grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
@media (max-width: 1000px) { .grid { grid-template-columns: 1fr; } }
.grid > * { min-width: 0; }
@media (max-width: 560px) {
  .pick { max-width: none; flex: 1 1 140px; }
}
.pl .row { display: grid; grid-template-columns: 1fr minmax(110px, auto) minmax(130px, auto); gap: var(--sp-3); padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); align-items: baseline; }
.pl .row.head { font-size: var(--fs-xs); color: var(--c-muted); font-weight: 600; }
.pl .row.sub { padding-left: var(--sp-5); color: var(--c-muted); font-size: var(--fs-xs); border-bottom: 0; padding-top: 2px; padding-bottom: 2px; }
.pl .row.strong { font-weight: 600; }
.pl .row.total { font-weight: 700; font-size: var(--fs-md); border-bottom: 0; border-top: 2px solid var(--c-text); margin-top: var(--sp-2); }
/* มือถือ: ต้องอยู่หลังกฎ .pl .row ด้านบน (เดิมอยู่ก่อน จึงไม่เคยมีผล) */
@media (max-width: 560px) {
  .pl .row { grid-template-columns: minmax(0, 1fr) auto auto; gap: var(--sp-2); font-size: var(--fs-sm); }
  .pl .row.sub { padding-left: var(--sp-3); }
}
/* จอแคบมาก: ชื่อบรรทัดบน ยอด THB / LAK บรรทัดล่าง (3 คอลัมน์ไม่พอที่ 320px) */
@media (max-width: 400px) {
  .pl .row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); row-gap: 0; }
  .pl .row > span:first-child { grid-column: 1 / -1; }
  .pl .row.head > span:first-child { display: none; }
}
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.neg { color: var(--c-error); }
.hint { font-size: var(--fs-xs); color: var(--c-muted); font-weight: 400; }
.sheets { display: grid; gap: var(--sp-2); }
.sheet { display: grid; grid-template-columns: auto 1fr auto; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.sheet:last-child { border-bottom: 0; }
.count { font-size: var(--fs-xs); color: var(--c-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.min-w-0 { min-width: 0; }
.badge { display: inline-flex; align-items: center; gap: 4px; padding: 1px 10px; border-radius: 999px; font-size: var(--fs-xs); font-weight: 600; }
.badge.ok { background: var(--c-success-soft); color: var(--c-success); }
.badge.bad { background: var(--c-error-soft); color: var(--c-error); }
.notes { padding-left: 1.2em; margin: 0; display: grid; gap: var(--sp-1); font-size: var(--fs-sm); }
.print-title { display: none; margin-bottom: 12px; }
.print-logo { width: 14mm; height: 14mm; object-fit: contain; }
@media print { .print-title { display: block; } .grid { display: block; } .kpis { grid-template-columns: repeat(4, 1fr); } }
</style>
