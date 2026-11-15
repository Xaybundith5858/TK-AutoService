<script setup>
// ພາບລວມທຸລະກິດ: ตัวเลขทุกตัวมาจาก GET /dashboard/summary (ข้อมูลจริง) — ส่วนที่ผู้ใช้ไม่มีสิทธิ์ server ไม่ส่งมา หน้าจอจึงไม่แสดง
// รายงานบริหารแบบ BOTH: ยอดบาท (สกุลฐาน) + ยอดกีบตามเรตของเอกสารแต่ละใบ · เงินที่รับแสดงยอดจริงแยกสกุล ไม่บวกข้ามสกุล
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, cur, lak, num, date, dateTime, today, monthStart, locName } from '../utils/format';
import StatusChip from '../components/StatusChip.vue';

const app = useApp();
const { t, locale } = useI18n();

// ---------- ช่วงวันที่ ----------
const shift = (d, k) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10);
const PRESETS = computed(() => {
  const td = today();
  const ms = monthStart();
  const lastMonthEnd = shift(ms, -1);
  return [
    { k: 'today', from: td, to: td },
    { k: 'd7', from: shift(td, -6), to: td },
    { k: 'month', from: ms, to: td },
    { k: 'lastMonth', from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
    { k: 'd90', from: shift(td, -89), to: td },
    { k: 'year', from: `${td.slice(0, 4)}-01-01`, to: td },
  ];
});
const preset = ref('month');
const from = ref(monthStart());
const to = ref(today());
const group = ref(null); // null = ให้ server เลือกตามความยาวช่วง
const customOpen = ref(false);
function usePreset(p) { preset.value = p.k; from.value = p.from; to.value = p.to; group.value = null; load(); }
function applyCustom() { preset.value = 'custom'; customOpen.value = false; group.value = null; load(); }

// ---------- โหลด ----------
const d = ref(null);
const jobs = ref([]);
const loading = ref(true);
const error = ref('');
const loadedAt = ref(null);
async function load() {
  loading.value = true; error.value = '';
  try {
    const [s, j] = await Promise.all([
      api.get('/dashboard/summary', { from: from.value, to: to.value, group: group.value || undefined }),
      app.can('jobs.view', 'jobs.work') ? api.get('/jobs', { status: 'scheduled', sort: 'asc', limit: 5 }).then((r) => r.rows) : Promise.resolve([]),
    ]);
    d.value = s; jobs.value = j; loadedAt.value = new Date();
  } catch (e) { error.value = e.message || String(e); } finally { loading.value = false; }
}
onMounted(load);
function setGroup(g) { group.value = g; load(); }

// ---------- KPI ----------
/** % เปลี่ยนจากช่วงก่อน · ไม่มีข้อมูลช่วงก่อน → ไม่แสดง (ไม่เดาตัวเลข) */
const delta = (now, prev) => (prev ? Math.round(((now - prev) / Math.abs(prev)) * 1000) / 10 : null);
const kpis = computed(() => {
  const x = d.value;
  if (!x) return [];
  const list = [];
  if (x.sales) {
    const s = x.sales;
    list.push({ k: 'sales', value: thb(s.revenue), unit: 'THB', sub: `≈ ${lak(s.lak.revenue)} LAK`, delta: delta(s.revenue, s.prev.revenue), to: '/reports' });
    if (s.gross_profit !== undefined) {
      const margin = s.revenue ? Math.round((s.gross_profit / s.revenue) * 1000) / 10 : 0;
      list.push({ k: 'profit', value: thb(s.gross_profit), unit: 'THB', sub: `${t('dsh.margin')} ${margin}% · ≈ ${lak(s.lak.gross_profit)} LAK`, delta: delta(s.gross_profit, s.prev.gross_profit), to: '/reports' });
    }
  }
  if (x.payments) list.push({ k: 'received', value: thb(x.payments.total_thb), unit: 'THB', sub: t('dsh.receipts', { n: x.payments.count }), delta: delta(x.payments.total_thb, x.payments.prev.total_thb), to: '/finance' });
  if (x.receivables) list.push({ k: 'receivable', value: thb(x.receivables.total_thb), unit: 'THB', sub: x.receivables.overdue_thb ? t('dsh.overdue', { a: thb(x.receivables.overdue_thb) }) : t('dsh.bills', { n: x.receivables.orders }), warn: x.receivables.overdue_thb > 0, to: '/finance', snapshot: true });
  if (x.sales) {
    list.push({ k: 'orders', value: num(x.sales.orders), unit: t('dsh.billsUnit'), delta: delta(x.sales.orders, x.sales.prev.orders), to: '/orders' });
    list.push({ k: 'avg', value: thb(x.sales.avg), unit: 'THB', delta: delta(x.sales.avg, x.sales.prev.avg), to: '/orders' });
  }
  return list;
});
const missingRate = computed(() => d.value?.sales?.lak.missing_rate || 0);

// ---------- กราฟยอดขาย ----------
const isoWeek = (s) => {
  const dt = new Date(`${s}T00:00:00Z`);
  const day = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - day + 3);
  const y = dt.getUTCFullYear();
  const first = new Date(Date.UTC(y, 0, 4));
  const w = 1 + Math.round(((dt - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
};
const keyOf = (s, g) => (g === 'month' ? s.slice(0, 7) : g === 'week' ? isoWeek(s) : s);
/** ทุกช่วงตั้งแต่ from ถึง to (ช่วงที่ไม่มีขาย = 0 ไม่ข้าม) */
function buckets(f, tt, g) {
  const keys = [];
  for (let s = f; s <= tt; s = shift(s, 1)) { const k = keyOf(s, g); if (keys[keys.length - 1] !== k) keys.push(k); }
  return keys;
}
const chart = computed(() => {
  const tr = d.value?.trend;
  if (!tr) return null;
  const g = tr.group;
  const map = new Map(tr.rows.map((r) => [r.period, r]));
  const pmap = new Map(tr.prev.map((r) => [r.period, r]));
  const cur = buckets(d.value.from, d.value.to, g).map((k) => ({ k, revenue: map.get(k)?.revenue || 0, orders: map.get(k)?.orders || 0 }));
  const prevKeys = buckets(d.value.prev_from, d.value.prev_to, g);
  const prev = prevKeys.map((k) => pmap.get(k)?.revenue || 0);
  const max = Math.max(1, ...cur.map((c) => c.revenue), ...prev);
  return { g, cur, prev, max, total: cur.reduce((a, c) => a + c.revenue, 0), any: cur.some((c) => c.revenue) || prev.some((v) => v) };
});
const label = (k, g) => {
  if (g === 'month') return k.slice(2).replace('-', '/');
  if (g === 'week') return k.slice(5);
  return `${k.slice(8)}/${k.slice(5, 7)}`;
};
const W = 640; const H = 200; const PAD = 28;
const bar = (i, n) => { const slot = (W - PAD) / n; return { x: PAD + i * slot + slot * 0.18, w: Math.max(slot * 0.64, 1) }; };
const yOf = (v, max) => H - 18 - (v / max) * (H - 30);
const prevPath = computed(() => {
  const c = chart.value;
  if (!c || !c.prev.some((v) => v)) return '';
  const n = c.cur.length;
  return c.prev.slice(0, n).map((v, i) => { const b = bar(i, n); return `${i ? 'L' : 'M'}${(b.x + b.w / 2).toFixed(1)},${yOf(v, c.max).toFixed(1)}`; }).join(' ');
});
const ticks = computed(() => (chart.value ? [0.5, 1].map((f) => ({ y: yOf(chart.value.max * f, chart.value.max), v: chart.value.max * f })) : []));
const short = (satang) => {
  const v = satang / 100;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}K`;
  return String(Math.round(v));
};
const hover = ref(null);
const labelEvery = computed(() => Math.max(1, Math.ceil((chart.value?.cur.length || 1) / 12)));

// ---------- การรับเงิน ----------
const pct = (v, total) => (total ? Math.round((v / total) * 100) : 0);
const methodRows = computed(() => {
  const p = d.value?.payments;
  if (!p) return [];
  return ['cash', 'transfer', 'qr'].map((m) => ({ m, v: p.by_method.find((x) => x.method === m)?.amount_thb || 0 }))
    .concat(p.by_method.filter((x) => !['cash', 'transfer', 'qr'].includes(x.method)).map((x) => ({ m: x.method, v: x.amount_thb })));
});

// ---------- สิ่งที่ต้องดู (ช่วยตัดสินใจ) ----------
const actions = computed(() => {
  const x = d.value;
  if (!x) return [];
  const a = [];
  if (x.receivables?.overdue_thb > 0) a.push({ icon: 'mdi-account-clock-outline', tone: 'warn', text: t('dsh.actOverdue', { a: thb(x.receivables.overdue_thb) }), to: '/finance' });
  if (x.low_stock?.count) a.push({ icon: 'mdi-package-variant-remove', tone: 'warn', text: t('dsh.actLowStock', { n: x.low_stock.count }), to: '/stock' });
  if (x.cash) for (const c of x.cash.by_currency) if (Number(c.total) < 0) a.push({ icon: 'mdi-bank-remove', tone: 'bad', text: t('dsh.actNegative', { a: cur(c.total, c.currency) }), to: '/finance' });
  const pay = Object.entries(x.payables || {}).filter(([, v]) => Number(v) > 0);
  if (pay.length) a.push({ icon: 'mdi-truck-delivery-outline', tone: 'info', text: t('dsh.actPayable', { a: pay.map(([c, v]) => cur(v, c)).join(' · ') }), to: '/purchases' });
  if (x.sales && x.sales.prev.revenue && x.sales.revenue < x.sales.prev.revenue) a.push({ icon: 'mdi-trending-down', tone: 'info', text: t('dsh.actSalesDown', { p: Math.abs(delta(x.sales.revenue, x.sales.prev.revenue)) }), to: '/reports' });
  if (missingRate.value) a.push({ icon: 'mdi-alert-outline', tone: 'warn', text: t('dsh.actMissingRate', { n: missingRate.value }), to: '/settings' });
  return a;
});

// ---------- กิจกรรมล่าสุด ----------
const actTab = ref('orders');
const actTabs = computed(() => ['orders', 'payments', 'returns', 'stock'].filter((k) => d.value?.recent?.[k]));
const lineText = (ls) => ls.map((l) => `${cur(l.amount, l.currency)} ${t(`method.${l.method}`)}`).join(' + ');
const mvSign = (q) => (q > 0 ? `+${q}` : String(q));

// ---------- Export CSV (ตัวเลขชุดเดียวกับที่แสดง) ----------
function exportCsv() {
  const x = d.value;
  if (!x) return;
  const money = (s) => (s / 100).toFixed(2);
  const rows = [[t('dsh.title'), `${x.from} – ${x.to}`], []];
  rows.push([t('dsh.metric'), t('c.amount'), t('c.currency'), t('dsh.prevPeriod')]);
  if (x.sales) {
    rows.push([t('dsh.k_sales'), money(x.sales.revenue), 'THB', money(x.sales.prev.revenue)]);
    rows.push([t('dsh.k_sales'), x.sales.lak.revenue, 'LAK', '']);
    if (x.sales.gross_profit !== undefined) { rows.push([t('dsh.k_profit'), money(x.sales.gross_profit), 'THB', money(x.sales.prev.gross_profit)]); rows.push([t('dsh.k_profit'), x.sales.lak.gross_profit, 'LAK', '']); }
    rows.push([t('dsh.k_orders'), x.sales.orders, '', x.sales.prev.orders]);
    rows.push([t('dsh.k_avg'), money(x.sales.avg), 'THB', money(x.sales.prev.avg)]);
  }
  if (x.payments) {
    rows.push([t('dsh.k_received'), money(x.payments.total_thb), 'THB', money(x.payments.prev.total_thb)]);
    for (const l of x.payments.lines) rows.push([`${t('dsh.k_received')} · ${t(`method.${l.method}`)}`, l.amount, l.currency, `= ${money(l.amount_thb)} THB`]);
  }
  if (x.receivables) rows.push([t('dsh.k_receivable'), money(x.receivables.total_thb), 'THB', '']);
  if (chart.value) { rows.push([], [t('dsh.trend'), t('dsh.k_sales'), 'THB']); for (const c of chart.value.cur) rows.push([c.k, money(c.revenue), 'THB']); }
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
  a.download = `dashboard_${x.from}_${x.to}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const rangeText = computed(() => (d.value ? (d.value.from === d.value.to ? date(d.value.from) : `${date(d.value.from)} – ${date(d.value.to)}`) : ''));
</script>

<template>
  <div class="page dash">
    <!-- ===== หัวข้อ ===== -->
    <header class="head">
      <div class="min-w-0">
        <h1 class="title">{{ $t('dsh.title') }}</h1>
        <div class="muted small">
          {{ $t('dsh.businessDate') }} {{ date(d?.today || today()) }}
          <template v-if="loadedAt"> · {{ $t('dsh.updated') }} {{ loadedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) }}</template>
        </div>
      </div>
      <div class="head-actions">
        <div class="presets" role="tablist" :aria-label="$t('dsh.range')">
          <button v-for="p in PRESETS" :key="p.k" type="button" role="tab" class="pill" :class="{ on: preset === p.k }" :aria-selected="preset === p.k" @click="usePreset(p)">{{ $t(`dsh.p_${p.k}`) }}</button>
          <v-menu v-model="customOpen" :close-on-content-click="false" location="bottom end">
            <template #activator="{ props: mp }">
              <button v-bind="mp" type="button" class="pill" :class="{ on: preset === 'custom' }"><v-icon icon="mdi-calendar-range" size="16" /> {{ preset === 'custom' ? rangeText : $t('dsh.p_custom') }}</button>
            </template>
            <v-card class="pa-4" min-width="300">
              <v-text-field v-model="from" type="date" :label="$t('c.from')" class="mb-2" />
              <v-text-field v-model="to" type="date" :label="$t('c.to')" />
              <v-btn block color="primary" variant="flat" class="mt-3" :disabled="!from || !to || from > to" @click="applyCustom">{{ $t('dsh.apply') }}</v-btn>
            </v-card>
          </v-menu>
        </div>
        <v-btn icon="mdi-refresh" variant="text" :loading="loading" :aria-label="$t('dsh.refresh')" @click="load" />
        <v-btn variant="outlined" prepend-icon="mdi-file-delimited-outline" :disabled="!d" @click="exportCsv">{{ $t('dsh.export') }}</v-btn>
        <v-btn v-if="app.can('sales.manage')" variant="flat" color="primary" prepend-icon="mdi-cash-register" to="/sell">{{ $t('nav.sell') }}</v-btn>
      </div>
    </header>

    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">
      {{ $t('dsh.loadError') }}: {{ error }}
      <template #append><v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></template>
    </v-alert>

    <!-- โหลดครั้งแรก -->
    <div v-if="loading && !d" class="kpis">
      <div v-for="i in 6" :key="i" class="card kpi"><v-skeleton-loader type="text, heading" /></div>
    </div>

    <template v-if="d">
      <div class="range-line small muted">
        {{ rangeText }} · {{ $t('dsh.days', { n: d.days }) }}
        <template v-if="d.sales"> · {{ $t('dsh.vs') }} {{ date(d.prev_from) }} – {{ date(d.prev_to) }}</template>
        <span v-if="missingRate" class="text-warning"> · {{ $t('dsh.actMissingRate', { n: missingRate }) }}</span>
      </div>

      <!-- ===== KPI ===== -->
      <div v-if="kpis.length" class="kpis" :class="{ dim: loading }">
        <router-link v-for="k in kpis" :key="k.k" :to="k.to" class="card kpi">
          <div class="kpi-top">
            <span class="kpi-name">{{ $t(`dsh.k_${k.k}`) }}</span>
            <span v-if="k.delta !== null && k.delta !== undefined" class="delta" :class="k.delta > 0 ? 'up' : k.delta < 0 ? 'down' : ''">
              <v-icon :icon="k.delta > 0 ? 'mdi-arrow-up' : k.delta < 0 ? 'mdi-arrow-down' : 'mdi-minus'" size="13" />{{ Math.abs(k.delta) }}%
            </span>
            <span v-else-if="k.snapshot" class="delta muted">{{ $t('dsh.now') }}</span>
          </div>
          <div class="kpi-num" :class="{ warn: k.warn }"><span class="num">{{ k.value }}</span> <span class="unit">{{ k.unit }}</span></div>
          <div class="kpi-sub" :class="{ 'text-warning': k.warn }">{{ k.sub || (k.delta === null && !k.snapshot ? $t('dsh.noPrev') : $t('dsh.vsPrev')) }}</div>
        </router-link>
      </div>

      <!-- สิ่งที่ควรดู -->
      <div v-if="actions.length" class="actions">
        <router-link v-for="(a, i) in actions" :key="i" :to="a.to" class="action" :class="a.tone">
          <v-icon :icon="a.icon" size="18" /><span>{{ a.text }}</span><v-icon icon="mdi-chevron-right" size="16" class="ml-auto" />
        </router-link>
      </div>

      <!-- ===== ยอดขาย + การรับเงิน ===== -->
      <div class="row2">
        <section v-if="chart" class="card pad">
          <div class="sec-head">
            <div>
              <div class="section-title mb-0">{{ $t('dsh.trend') }}</div>
              <div class="small muted">THB · {{ $t('dsh.trendHint') }}</div>
            </div>
            <div class="seg" role="radiogroup" :aria-label="$t('dsh.groupBy')">
              <button v-for="g in ['day', 'week', 'month']" :key="g" type="button" role="radio" :aria-checked="chart.g === g" class="seg-btn" :class="{ on: chart.g === g }" @click="setGroup(g)">{{ $t(`dsh.g_${g}`) }}</button>
            </div>
          </div>
          <div v-if="chart.any" class="chart-wrap">
            <svg :viewBox="`0 0 ${W} ${H}`" class="chart" role="img" :aria-label="$t('dsh.trend')" @mouseleave="hover = null">
              <g v-for="tk in ticks" :key="tk.v">
                <line :x1="PAD" :x2="W" :y1="tk.y" :y2="tk.y" class="grid" />
                <text :x="PAD - 4" :y="tk.y + 3" class="axis" text-anchor="end">{{ short(tk.v) }}</text>
              </g>
              <line :x1="PAD" :x2="W" :y1="H - 18" :y2="H - 18" class="base" />
              <g v-for="(c, i) in chart.cur" :key="c.k" @mouseenter="hover = i">
                <rect :x="bar(i, chart.cur.length).x - 2" y="0" :width="bar(i, chart.cur.length).w + 4" :height="H - 18" fill="transparent" />
                <rect :x="bar(i, chart.cur.length).x" :y="yOf(c.revenue, chart.max)" :width="bar(i, chart.cur.length).w" :height="Math.max(H - 18 - yOf(c.revenue, chart.max), c.revenue ? 1 : 0)" rx="2" class="bar" :class="{ hot: hover === i }" />
                <text v-if="i % labelEvery === 0" :x="bar(i, chart.cur.length).x + bar(i, chart.cur.length).w / 2" :y="H - 4" class="axis" text-anchor="middle">{{ label(c.k, chart.g) }}</text>
              </g>
              <path v-if="prevPath" :d="prevPath" class="prev" />
            </svg>
            <div v-if="hover !== null" class="tip">
              <b>{{ chart.cur[hover].k }}</b> · ฿{{ thb(chart.cur[hover].revenue) }} · {{ $t('dsh.bills', { n: chart.cur[hover].orders }) }}
              <template v-if="chart.prev[hover] !== undefined"> · {{ $t('dsh.prevShort') }} ฿{{ thb(chart.prev[hover]) }}</template>
            </div>
            <div class="legend small muted">
              <span><i class="sw bar-sw" /> {{ $t('dsh.thisPeriod') }}</span>
              <span v-if="prevPath"><i class="sw prev-sw" /> {{ $t('dsh.prevPeriod') }}</span>
              <span v-if="d.sales" class="ml-auto">{{ $t('dsh.mix', { p: thb(d.sales.product_revenue), s: thb(d.sales.service_revenue) }) }}<template v-if="d.sales.returns"> · {{ $t('dsh.returnsAmt', { a: thb(d.sales.returns) }) }}</template></span>
            </div>
          </div>
          <div v-else class="empty"><v-icon icon="mdi-chart-bar" size="28" class="muted" /><div class="muted">{{ $t('dsh.noSales') }}</div></div>
        </section>

        <section v-if="d.payments" class="card pad">
          <div class="section-title">{{ $t('dsh.payments') }}</div>
          <template v-if="d.payments.total_thb || d.payments.lines.length">
            <div class="small muted mb-1">{{ $t('dsh.byMethod') }} · THB</div>
            <div v-for="r in methodRows" :key="r.m" class="hbar">
              <div class="hbar-top"><span>{{ $t(`method.${r.m}`) }}</span><span class="num">฿{{ thb(r.v) }} <span class="muted">· {{ pct(r.v, d.payments.total_thb) }}%</span></span></div>
              <div class="track"><div class="fill" :style="{ width: `${pct(r.v, d.payments.total_thb)}%` }" /></div>
            </div>
            <div class="small muted mt-4 mb-1">{{ $t('dsh.byCurrency') }}</div>
            <table class="mini">
              <tbody>
                <tr v-for="c in d.payments.by_currency" :key="c.currency">
                  <td><span class="cur-tag">{{ c.currency }}</span></td>
                  <td class="num text-right">{{ cur(c.amount, c.currency) }}</td>
                  <td class="num text-right muted">= ฿{{ thb(c.amount_thb) }}</td>
                </tr>
              </tbody>
            </table>
            <div class="small muted mt-2">{{ $t('dsh.paymentsNote') }}</div>
            <div v-if="d.payments.refunds_thb" class="small mt-2">{{ $t('dsh.refunds') }}: <span class="num">฿{{ thb(d.payments.refunds_thb) }}</span>
              <span class="muted"> ({{ d.payments.refunds.map((r) => cur(r.amount, r.currency)).join(' · ') }})</span></div>
          </template>
          <div v-else class="empty"><v-icon icon="mdi-cash-remove" size="28" class="muted" /><div class="muted">{{ $t('dsh.noPayments') }}</div></div>
        </section>
      </div>

      <!-- ===== สินค้า ===== -->
      <div class="row3">
        <section v-if="d.top_products" class="card pad">
          <div class="sec-head"><div class="section-title mb-0">{{ $t('dsh.topProducts') }}</div><v-btn variant="text" size="small" color="primary" to="/reports">{{ $t('c.viewAll') }}</v-btn></div>
          <table v-if="d.top_products.length" class="mini">
            <thead><tr><th>{{ $t('c.product') }}</th><th class="text-right">{{ $t('c.qty') }}</th><th class="text-right">THB</th><th v-if="d.top_products[0].gross_profit !== undefined" class="text-right">{{ $t('dsh.gp') }}</th></tr></thead>
            <tbody>
              <tr v-for="p in d.top_products" :key="p.product_id">
                <td class="name-cell"><div class="clamp">{{ p.name }}</div><div class="small muted">{{ p.sku }}</div></td>
                <td class="num text-right">{{ num(p.qty) }}</td>
                <td class="num text-right">{{ thb(p.revenue) }}</td>
                <td v-if="p.gross_profit !== undefined" class="num text-right">{{ thb(p.gross_profit) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-else class="empty"><div class="muted">{{ $t('dsh.noSales') }}</div></div>
        </section>

        <section v-if="d.top_categories" class="card pad">
          <div class="section-title">{{ $t('dsh.topCategories') }}</div>
          <template v-if="d.top_categories.length || d.service_revenue">
            <div v-for="c in d.top_categories" :key="c.category_id || 0" class="hbar">
              <div class="hbar-top"><span class="clamp1">{{ c.category_id ? locName(c, locale) : $t('dsh.noCategory') }}</span><span class="num">฿{{ thb(c.revenue) }}</span></div>
              <div class="track"><div class="fill" :style="{ width: `${pct(c.revenue, d.top_categories[0].revenue)}%` }" /></div>
              <div v-if="c.gross_profit !== undefined" class="small muted">{{ $t('dsh.gp') }} ฿{{ thb(c.gross_profit) }} · {{ $t('dsh.margin') }} {{ pct(c.gross_profit, c.revenue) }}%</div>
            </div>
            <div v-if="d.service_revenue" class="hbar">
              <div class="hbar-top"><span>{{ $t('dsh.servicesRow') }}</span><span class="num">฿{{ thb(d.service_revenue) }}</span></div>
              <div class="track"><div class="fill svc" :style="{ width: `${Math.min(100, pct(d.service_revenue, d.top_categories[0]?.revenue || d.service_revenue))}%` }" /></div>
            </div>
          </template>
          <div v-else class="empty"><div class="muted">{{ $t('dsh.noSales') }}</div></div>
        </section>

        <section v-if="d.low_stock" class="card pad">
          <div class="sec-head"><div class="section-title mb-0">{{ $t('dsh.lowStock') }} <span v-if="d.low_stock.count" class="count warn">{{ d.low_stock.count }}</span></div><v-btn variant="text" size="small" color="primary" to="/stock">{{ $t('c.viewAll') }}</v-btn></div>
          <div v-if="!d.low_stock.count" class="empty"><v-icon icon="mdi-check-circle-outline" size="28" color="success" /><div class="muted">{{ $t('dsh.stockOk') }}</div></div>
          <div v-for="s in d.low_stock.rows" :key="s.product_id" class="list-row">
            <div class="min-w-0"><div class="clamp1">{{ s.name }}</div><div class="small muted">{{ s.sku }}</div></div>
            <div class="text-right"><div class="num" :class="s.qty <= 0 ? 'text-error' : 'text-warning'">{{ num(s.qty) }} {{ s.unit }}</div><div class="small muted">{{ $t('dsh.min', { n: s.min_stock }) }}</div></div>
          </div>
        </section>
      </div>

      <!-- ===== การเงิน + กิจกรรม ===== -->
      <div class="row2">
        <section v-if="d.receivables || d.cash" class="card pad">
          <div class="section-title">{{ $t('dsh.finance') }}</div>
          <div class="fin-grid">
            <div v-if="d.receivables">
              <div class="small muted">{{ $t('dsh.k_receivable') }} · THB</div>
              <div class="fin-num num">฿{{ thb(d.receivables.total_thb) }}</div>
              <div v-if="d.receivables.overdue_thb" class="small text-warning">{{ $t('dsh.overdue', { a: thb(d.receivables.overdue_thb) }) }}</div>
              <div v-for="r in d.receivables.top" :key="r.customer_id || 0" class="list-row tight">
                <router-link v-if="r.customer_id" :to="`/customers/${r.customer_id}`" class="link clamp1">{{ r.name }}</router-link><span v-else class="clamp1">{{ $t('c.walkIn') }}</span>
                <span class="num">฿{{ thb(r.balance_thb) }}</span>
              </div>
            </div>
            <div v-if="d.payables">
              <div class="small muted">{{ $t('dsh.payables') }}</div>
              <template v-if="Object.values(d.payables).some((v) => Number(v))">
                <div v-for="(v, c) in d.payables" :key="c" class="fin-num sm num">{{ cur(v, c) }}</div>
              </template>
              <div v-else class="fin-num sm muted">–</div>
              <div class="small muted">{{ $t('dsh.payablesNote') }}</div>
            </div>
          </div>
          <div v-if="d.cash" class="mt-4">
            <div class="small muted mb-1">{{ $t('dsh.cash', { d: date(d.cash.date) }) }}</div>
            <div class="tbl-scroll"><table class="mini">
              <thead><tr><th>{{ $t('c.currency') }}</th><th class="text-right">{{ $t('dsh.cashDrawer') }}</th><th class="text-right">{{ $t('dsh.bank') }}</th><th class="text-right">{{ $t('c.total') }}</th><th class="text-right">≈ THB</th></tr></thead>
              <tbody>
                <tr v-for="c in d.cash.by_currency" :key="c.currency">
                  <td><span class="cur-tag">{{ c.currency }}</span></td>
                  <td class="num text-right">{{ cur(c.cash, c.currency).replace(` ${c.currency}`, '') }}</td>
                  <td class="num text-right">{{ cur(c.bank, c.currency).replace(` ${c.currency}`, '') }}</td>
                  <td class="num text-right" :class="{ 'text-error': Number(c.total) < 0 }">{{ cur(c.total, c.currency).replace(` ${c.currency}`, '') }}</td>
                  <td class="num text-right muted">{{ c.value_thb === null ? '–' : thb(c.value_thb) }}</td>
                </tr>
              </tbody>
            </table></div>
            <div class="small muted mt-1">{{ $t('dsh.cashNote') }}</div>
          </div>
        </section>

        <section v-if="actTabs.length" class="card pad">
          <div class="sec-head">
            <div class="section-title mb-0">{{ $t('dsh.recent') }}</div>
            <div class="seg">
              <button v-for="k in actTabs" :key="k" type="button" class="seg-btn" :class="{ on: actTab === k || (!actTabs.includes(actTab) && k === actTabs[0]) }" @click="actTab = k">{{ $t(`dsh.r_${k}`) }}</button>
            </div>
          </div>
          <template v-for="k in actTabs" :key="k">
            <div v-if="actTab === k || (!actTabs.includes(actTab) && k === actTabs[0])">
              <div v-if="!d.recent[k].length" class="empty"><div class="muted">{{ $t('c.empty') }}</div></div>
              <template v-if="k === 'orders'">
                <router-link v-for="o in d.recent.orders" :key="o.id" :to="`/orders/${o.id}`" class="list-row link-row">
                  <div class="min-w-0"><div><b>{{ o.number }}</b> <span class="muted small">{{ date(o.order_date) }}</span></div><div class="small muted clamp1">{{ o.customer_name || $t('c.walkIn') }}</div></div>
                  <div class="text-right"><div class="num">฿{{ thb(o.total_thb - o.returned_thb) }}</div>
                    <span v-if="o.status !== 'cancelled' && o.total_thb - o.returned_thb - o.paid_thb > 0" class="small text-warning">{{ $t('dsh.owes', { a: thb(o.total_thb - o.returned_thb - o.paid_thb) }) }}</span>
                    <StatusChip v-else :status="o.status" /></div>
                </router-link>
              </template>
              <template v-if="k === 'payments'">
                <router-link v-for="p in d.recent.payments" :key="p.id" :to="`/orders/${p.order_id}`" class="list-row link-row" :class="{ void: p.status === 'void' }">
                  <div class="min-w-0"><div><b>{{ p.number }}</b> <span class="muted small">{{ date(p.pay_date) }} · {{ p.order_number }}</span></div><div class="small muted clamp1">{{ lineText(p.lines) || $t(`dsh.pt_${p.type}`) }}</div></div>
                  <div class="text-right"><div class="num" :class="{ 'text-error': p.type === 'refund' }">{{ p.type === 'refund' ? '−' : '' }}฿{{ thb(p.total_thb) }}</div><div class="small muted">{{ $t(`dsh.pt_${p.type}`) }}</div></div>
                </router-link>
              </template>
              <template v-if="k === 'returns'">
                <router-link v-for="r in d.recent.returns" :key="r.id" :to="`/orders/${r.order_id}`" class="list-row link-row">
                  <div class="min-w-0"><div><b>{{ r.number }}</b> <span class="muted small">{{ date(r.return_date) }} · {{ r.order_number }}</span></div></div>
                  <div class="text-right"><div class="num">฿{{ thb(r.total_thb) }}</div><div v-if="r.refund_thb" class="small muted">{{ $t('dsh.refunded', { a: thb(r.refund_thb) }) }}</div></div>
                </router-link>
              </template>
              <template v-if="k === 'stock'">
                <div v-for="m in d.recent.stock" :key="m.id" class="list-row">
                  <div class="min-w-0"><div class="clamp1">{{ m.product_name }}</div><div class="small muted">{{ $t(`dsh.mv_${m.type}`) }}<template v-if="m.ref_no"> · {{ m.ref_no }}</template> · {{ dateTime(m.created_at) }}</div></div>
                  <div class="num" :class="m.qty > 0 ? 'text-success' : 'text-error'">{{ mvSign(m.qty) }} {{ m.unit }}</div>
                </div>
              </template>
            </div>
          </template>
        </section>
      </div>

      <section v-if="app.can('jobs.view', 'jobs.work')" class="card pad mt-4">
        <div class="sec-head"><div class="section-title mb-0">{{ $t('dash.upcomingJobs') }}</div><v-btn variant="text" size="small" color="primary" to="/jobs">{{ $t('c.viewAll') }}</v-btn></div>
        <div v-if="!jobs.length" class="empty"><div class="muted">{{ $t('dash.noJobs') }}</div></div>
        <router-link v-for="j in jobs" :key="j.id" :to="`/jobs/${j.id}`" class="list-row link-row">
          <div class="min-w-0"><div><b>{{ j.customer?.name || $t('c.walkIn') }}</b> <span class="muted small">· {{ j.number }}</span></div><div class="small muted">{{ [j.vehicle?.brand, j.vehicle?.model, j.vehicle?.plate].filter(Boolean).join(' ') }}</div></div>
          <div class="text-right"><div class="small muted">{{ dateTime(j.scheduled_at) }}</div><StatusChip :status="j.status" /></div>
        </router-link>
      </section>
    </template>
  </div>
</template>

<style scoped>
.min-w-0 { min-width: 0; }
.small { font-size: var(--fs-xs); }
.head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--sp-4); flex-wrap: wrap; margin-bottom: var(--sp-3); }
.title { font-size: var(--fs-xl, 22px); font-weight: 700; line-height: 1.3; }
.head-actions { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; }
.presets { display: flex; flex-wrap: wrap; gap: 4px; padding: 3px; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: 999px; }
.pill { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 var(--sp-3); border-radius: 999px; font-size: var(--fs-sm); white-space: nowrap; color: var(--c-text); }
.pill:hover:not(.on) { background: var(--c-bg); }
.pill.on { background: var(--c-primary); color: #fff; font-weight: 600; }
.pill:focus-visible, .seg-btn:focus-visible { outline: 2px solid var(--c-accent); outline-offset: 1px; }
.range-line { margin-bottom: var(--sp-3); }

.kpis { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--sp-3); margin-bottom: var(--sp-3); transition: opacity 0.2s; }
.kpis.dim { opacity: 0.6; }
.kpi { display: flex; flex-direction: column; gap: 2px; padding: var(--sp-3) var(--sp-4); text-decoration: none; color: inherit; min-width: 0; transition: border-color 0.15s; }
.kpi:hover, .kpi:focus-visible { border-color: var(--c-primary); }
.kpi-top { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); }
.kpi-name { font-size: var(--fs-xs); color: var(--c-muted); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-num { font-size: 22px; font-weight: 700; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-num.warn { color: var(--c-warning); }
.unit { font-size: 11px; font-weight: 600; color: var(--c-muted); }
.kpi-sub { font-size: 12px; color: var(--c-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.delta { display: inline-flex; align-items: center; font-size: 12px; font-weight: 600; padding: 0 6px; border-radius: 999px; background: var(--c-bg); white-space: nowrap; }
.delta.up { color: var(--c-success); background: #e8f2ec; }
.delta.down { color: var(--c-error); background: #fbeaea; }

.actions { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--sp-2); margin-bottom: var(--sp-3); }
.action { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); font-size: var(--fs-sm); text-decoration: none; border: 1px solid var(--c-border); background: var(--c-surface); color: var(--c-text); }
.action.warn .v-icon:first-child { color: var(--c-warning); }
.action.bad .v-icon:first-child { color: var(--c-error); }
.action.info .v-icon:first-child { color: var(--c-primary); }
.action:hover { border-color: var(--c-primary); }

.row2 { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); gap: var(--sp-3); margin-bottom: var(--sp-3); align-items: start; }
.row3 { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr); gap: var(--sp-3); margin-bottom: var(--sp-3); align-items: start; }
.pad { padding: var(--sp-4); min-width: 0; }
.sec-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-3); flex-wrap: wrap; }
.seg { display: inline-flex; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.seg-btn { height: 28px; padding: 0 var(--sp-3); font-size: 12px; border-left: 1px solid var(--c-border); white-space: nowrap; }
.seg-btn:first-child { border-left: 0; }
.seg-btn.on { background: var(--c-primary); color: #fff; font-weight: 600; }
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-1); padding: var(--sp-6) 0; text-align: center; }

.chart-wrap { position: relative; }
.chart { width: 100%; height: auto; display: block; }
.chart .grid { stroke: var(--c-border); stroke-dasharray: 3 3; }
.chart .base { stroke: #c9ced6; }
.chart .axis { font-size: 10px; fill: var(--c-muted); font-family: var(--font); }
.chart .bar { fill: var(--c-primary); opacity: 0.85; }
.chart .bar.hot { fill: var(--c-accent); opacity: 1; }
.chart .prev { fill: none; stroke: #98a2b3; stroke-width: 1.5; stroke-dasharray: 4 3; }
.tip { position: absolute; top: 0; right: 0; font-size: 12px; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: 2px var(--sp-2); font-variant-numeric: tabular-nums; }
.legend { display: flex; align-items: center; gap: var(--sp-4); flex-wrap: wrap; margin-top: var(--sp-1); }
.legend span { display: inline-flex; align-items: center; gap: 4px; }
.sw { display: inline-block; width: 12px; height: 8px; border-radius: 2px; }
.bar-sw { background: var(--c-primary); }
.prev-sw { height: 0; border-top: 2px dashed #98a2b3; }

.hbar { margin-bottom: var(--sp-2); }
.hbar-top { display: flex; justify-content: space-between; gap: var(--sp-2); font-size: var(--fs-sm); }
.track { height: 6px; border-radius: 3px; background: var(--c-bg); overflow: hidden; margin-top: 3px; }
.fill { height: 100%; background: var(--c-primary); border-radius: 3px; }
.fill.svc { background: var(--c-accent); }
.tbl-scroll { overflow-x: auto; }
.mini td.num, .mini th.text-right { white-space: nowrap; }
.mini { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
.mini th { font-size: 11px; font-weight: 600; color: var(--c-muted); text-align: left; padding: 0 0 var(--sp-1); border-bottom: 1px solid var(--c-border); }
.mini td { padding: var(--sp-1) 0; border-bottom: 1px solid var(--c-border); vertical-align: top; }
.mini tr:last-child td { border-bottom: 0; }
.mini td + td, .mini th + th { padding-left: var(--sp-2); }
.name-cell { max-width: 0; width: 55%; }
.clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.clamp1 { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.cur-tag { font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 4px; background: var(--c-bg); }
.count { font-size: 12px; padding: 0 7px; border-radius: 999px; background: var(--c-bg); margin-left: 4px; }
.count.warn { background: #fdf3e1; color: #9a6200; }
.list-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); font-size: var(--fs-sm); }
.list-row.tight { padding: 4px 0; }
.link-row { color: inherit; text-decoration: none; }
.link-row:hover { color: var(--c-primary); }
.list-row.void { opacity: 0.5; text-decoration: line-through; }
.link { color: var(--c-primary); text-decoration: none; }
.fin-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: var(--sp-4); }
.fin-num { font-size: 20px; font-weight: 700; line-height: 1.3; text-align: left; }
.fin-num.sm { font-size: 16px; }

@media (max-width: 1500px) { .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 1200px) { .row3 { grid-template-columns: 1fr 1fr; } .row3 > :first-child { grid-column: 1 / -1; } }
@media (max-width: 1000px) { .row2 { grid-template-columns: 1fr; } }
@media (max-width: 700px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .row3 { grid-template-columns: 1fr; } .fin-grid { grid-template-columns: 1fr; } .kpi-num { font-size: 18px; } }
</style>
