<script setup>
// ພາບລວມທຸລະກິດ: ตัวเลขทุกตัวมาจาก GET /dashboard/summary (ข้อมูลจริง) — ส่วนที่ผู้ใช้ไม่มีสิทธิ์ server ไม่ส่งมา หน้าจอจึงไม่แสดง
// รายงานบริหารแบบ BOTH: ยอดบาท (สกุลฐาน) + ยอดกีบตามเรตของเอกสารแต่ละใบ · เงินที่รับแสดงยอดจริงแยกสกุล ไม่บวกข้ามสกุล
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, cur, lak, num, date, dateTime, today, monthStart, locName } from '../utils/format';
import StatusChip from '../components/StatusChip.vue';
import DateField from '../components/DateField.vue';
import RepairSummaryCard from '../components/RepairSummaryCard.vue';

// มือถือ: รายการในการ์ดแสดง 3 แถวแรก (หน้ายาวเกิน 5,000px) — ปุ่ม 'ເບິ່ງທັງໝົດ' ของการ์ดพาไปข้อมูลเต็ม
const { xs } = useDisplay();
const cap = (arr, n = 6) => (arr || []).slice(0, xs.value ? 3 : n);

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
const dep = ref(null); // มัดจำที่ถืออยู่ (/finance/deposits)
const pre = ref(null); // บิลสั่งจองที่ยังไม่ส่ง รวมบิลที่ยังไม่มีมัดจำ (D55)
const loading = ref(true);
const error = ref('');
const loadedAt = ref(null);
async function load() {
  loading.value = true; error.value = '';
  try {
    const [s, j, dp, po] = await Promise.all([
      api.get('/dashboard/summary', { from: from.value, to: to.value, group: group.value || undefined }),
      app.can('jobs.view', 'jobs.work') ? api.get('/jobs', { job_type: 'install', status: 'scheduled', sort: 'asc', limit: 5 }).then((r) => r.rows) : Promise.resolve([]),
      app.can('finance.view') ? api.get('/finance/deposits') : Promise.resolve(null),
      app.can('finance.view') && app.can('sales.view') ? api.get('/sales-orders', { kind: 'preorder', status: 'open', limit: 500 }).then((r) => r.rows) : Promise.resolve(null),
    ]);
    d.value = s; jobs.value = j; dep.value = dp; pre.value = po; loadedAt.value = new Date();
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(load);
function setGroup(g) { group.value = g; load(); }

// ---------- KPI ----------
/** % เปลี่ยนจากช่วงก่อน · ไม่มีข้อมูลช่วงก่อน → ไม่แสดง (ไม่เดาตัวเลข) */
const delta = (now, prev) => (prev ? Math.round(((now - prev) / Math.abs(prev)) * 1000) / 10 : null);
const rq = computed(() => ({ from: from.value, to: to.value }));
const rep = (tab) => ({ path: '/reports', query: { tab, ...rq.value } }); // ไปแท็บรายงานนั้น ช่วงวันที่เดียวกับหน้าหลัก
const kpis = computed(() => {
  const x = d.value;
  if (!x) return [];
  const list = [];
  if (x.sales) {
    const s = x.sales;
    list.push({ k: 'sales', icon: 'mdi-trending-up', tone: 'primary', value: thb(s.revenue), unit: 'THB', sub: `≈ ${lak(s.lak.revenue)} LAK`, delta: delta(s.revenue, s.prev.revenue), to: rep('sales') });
    if (s.gross_profit !== undefined) {
      const margin = s.revenue ? Math.round((s.gross_profit / s.revenue) * 1000) / 10 : 0;
      list.push({ k: 'profit', icon: 'mdi-finance', tone: 'success', value: thb(s.gross_profit), unit: 'THB', sub: `${t('dsh.margin')} ${margin}% · ≈ ${lak(s.lak.gross_profit)} LAK`, delta: delta(s.gross_profit, s.prev.gross_profit), to: rep('profit') });
    }
  }
  if (x.payments) list.push({ k: 'received', icon: 'mdi-cash-check', tone: 'info', value: thb(x.payments.total_thb), unit: 'THB', sub: t('dsh.receipts', { n: x.payments.count }), delta: delta(x.payments.total_thb, x.payments.prev.total_thb), to: { path: '/finance', query: { tab: 'cash', ...rq.value } } });
  const credit = !!app.settings.credit_enabled;
  // ร้านไม่ขายติดหนี้ (D16): ไม่มีการ์ดลูกหนี้ ถ้ามีบิลส่งแล้วจ่ายไม่ครบ (ผิดปกติ) ขึ้นใน "สิ่งที่ควรดู" แทน
  if (x.receivables && credit) {
    list.push({ k: 'receivable', icon: 'mdi-account-clock-outline', tone: 'warning', value: thb(x.receivables.total_thb), unit: 'THB', sub: x.receivables.overdue_thb ? t('dsh.overdue', { a: thb(x.receivables.overdue_thb) }) : t('dsh.bills', { n: x.receivables.orders }), warn: x.receivables.overdue_thb > 0, to: { path: '/finance', query: { tab: 'ar' } }, snapshot: true });
  }
  // บิลสั่งจอง: มัดจำที่ถืออยู่ + ยอดที่จะเก็บตอนลูกค้ามารับ (กฎ G)
  // ตัวเลข = มัดจำที่รับไว้จริง · ข้อความ = บิลสั่งจองที่ยังไม่ส่งทั้งหมด รวมบิลที่ยังไม่มีมัดจำ (เดิมนับเฉพาะบิลที่มีมัดจำ → ขึ้น "ไม่มีบิลค้าง" ผิด)
  const bills = pre.value ?? dep.value?.rows ?? [];
  if (dep.value && (!credit || bills.length)) {
    const rest = bills.reduce((a, r) => a + r.total_thb - (r.returned_thb || 0) - r.paid_thb, 0);
    const noDep = bills.filter((r) => !r.paid_thb).length;
    const sub = bills.length ? t('dsh.preorderSub', { n: bills.length, a: thb(rest) }) : t('dsh.noPreorder');
    const to = dep.value.rows.length || !bills.length ? { path: '/finance', query: { tab: 'deposits' } } : { path: '/orders', query: { kind: 'preorder', status: 'open' } };
    list.push({ k: 'preorder', icon: 'mdi-calendar-clock', tone: 'info', value: thb(dep.value.total_thb), unit: 'THB', sub, note: noDep ? t('dsh.noDepositN', { n: noDep }) : '', to, snapshot: true });
  }
  if (x.sales) {
    list.push({ k: 'orders', icon: 'mdi-receipt-text-outline', tone: 'violet', value: num(x.sales.orders), unit: t('dsh.billsUnit'), delta: delta(x.sales.orders, x.sales.prev.orders), to: { path: '/orders', query: rq.value } });
    list.push({ k: 'avg', icon: 'mdi-scale-balance', tone: 'navy', value: thb(x.sales.avg), unit: 'THB', delta: delta(x.sales.avg, x.sales.prev.avg), to: { path: '/orders', query: rq.value } });
  }
  return list;
});
// ---------- งานซ่อม (ข้อ 11) — กล่องใช้ร่วมกับหน้าแรกฝ่ายขาย ----------
const repairs = computed(() => d.value?.repairs || null);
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
const W = 720; const H = 230; const PAD = 40;
const yOf = (v, max) => H - 18 - (v / max) * (H - 30);
const slotW = computed(() => (W - PAD - 8) / Math.max(1, chart.value?.cur.length || 1));
const xAt = (i) => PAD + slotW.value * (i + 0.5);
const pathOf = (vals, max) => vals.map((v, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(1)},${yOf(v, max).toFixed(1)}`).join(' ');
const linePath = computed(() => (chart.value ? pathOf(chart.value.cur.map((c) => c.revenue), chart.value.max) : ''));
const areaPath = computed(() => {
  const c = chart.value;
  if (!c || !c.cur.length) return '';
  return `${linePath.value} L${xAt(c.cur.length - 1).toFixed(1)},${H - 18} L${xAt(0).toFixed(1)},${H - 18} Z`;
});
const prevPath = computed(() => {
  const c = chart.value;
  if (!c || !c.prev.some((v) => v)) return '';
  return pathOf(c.prev.slice(0, c.cur.length), c.max);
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
  return ['cash', 'transfer'].map((m) => ({ m, v: p.by_method.find((x) => x.method === m)?.amount_thb || 0 }))
    .concat(p.by_method.filter((x) => !['cash', 'transfer'].includes(x.method)).map((x) => ({ m: x.method, v: x.amount_thb })));
});

// ข้อความเตือนสินค้า: แสดงเฉพาะส่วนที่มี (ไม่ขึ้น "ใกล้หมด 0")
const stockAlert = (out, low) => t(out && low ? 'dsh.actLowStock' : out ? 'dsh.actOut' : 'dsh.actLow', { out, low });
// เงินคืนรวมตามสกุล (เดิมแยกตามช่องทาง ทำให้ THB ขึ้นซ้ำ 2 ครั้ง) — บวกเป็นสตางค์ ไม่ใช้ float
const refundByCur = computed(() => {
  const m = new Map();
  for (const r of d.value?.payments?.refunds || []) m.set(r.currency, (m.get(r.currency) || 0n) + BigInt(Math.round(Number(r.amount) * 100)));
  return [...m].map(([c, v]) => cur((Number(v) / 100).toFixed(2), c));
});
const METHOD_COLOR = { cash: 'var(--c-success)', transfer: 'var(--c-navy)' };
const donut = computed(() => {
  const p = d.value?.payments;
  if (!p?.total_thb) return [];
  let a = -90;
  const r = (deg) => (deg * Math.PI) / 180;
  const pt = (deg) => `${(60 + 48 * Math.cos(r(deg))).toFixed(2)},${(60 + 48 * Math.sin(r(deg))).toFixed(2)}`;
  return methodRows.value.filter((x) => x.v > 0).map((x) => {
    const sweep = (x.v / p.total_thb) * 360;
    const gap = sweep >= 359.9 ? 0.05 : Math.min(2, sweep / 3);
    const seg = { m: x.m, color: METHOD_COLOR[x.m] || 'var(--c-faint)', d: `M${pt(a)} A48,48 0 ${sweep - gap > 180 ? 1 : 0} 1 ${pt(a + sweep - gap)}` };
    a += sweep;
    return seg;
  });
});

// ---------- สิ่งที่ต้องดู (ช่วยตัดสินใจ) ----------
const actions = computed(() => {
  const x = d.value;
  if (!x) return [];
  const a = [];
  if (!app.settings.credit_enabled && x.receivables?.total_thb > 0) a.push({ icon: 'mdi-account-alert-outline', tone: 'warning', text: t('dsh.actUnpaid', { n: x.receivables.orders, a: thb(x.receivables.total_thb) }), to: { path: '/finance', query: { tab: 'ar' } } });
  else if (x.receivables?.overdue_thb > 0) a.push({ icon: 'mdi-account-clock-outline', tone: 'warning', text: t('dsh.actOverdue', { a: thb(x.receivables.overdue_thb) }), to: { path: '/finance', query: { tab: 'ar' } } });
  if (x.low_stock?.count) a.push({ icon: 'mdi-package-variant-remove', tone: x.low_stock.out ? 'error' : 'warning', text: stockAlert(x.low_stock.out || 0, x.low_stock.count - (x.low_stock.out || 0)), to: { path: '/stock', query: { low: 1 } } });
  if (x.cash) for (const c of x.cash.by_currency) if (Number(c.total) < 0) a.push({ icon: 'mdi-bank-remove', tone: 'error', text: t('dsh.actNegative', { a: cur(c.total, c.currency) }), to: { path: '/finance', query: { tab: 'accounts' } } });
  const pay = Object.entries(x.payables || {}).filter(([, v]) => Number(v) > 0);
  if (pay.length) a.push({ icon: 'mdi-truck-delivery-outline', tone: 'info', text: t('dsh.actPayable', { a: pay.map(([c, v]) => cur(v, c)).join(' · ') }), to: { path: '/finance', query: { tab: 'ap' } } });
  if (x.sales && x.sales.prev.revenue && x.sales.revenue < x.sales.prev.revenue) a.push({ icon: 'mdi-trending-down', tone: 'info', text: t('dsh.actSalesDown', { p: Math.abs(delta(x.sales.revenue, x.sales.prev.revenue)) }), to: rep('sales') });
  if (missingRate.value) a.push({ icon: 'mdi-alert-outline', tone: 'warning', text: t('dsh.actMissingRate', { n: missingRate.value }), to: { path: '/settings', query: { tab: 'rates' } } });
  return a;
});

// ---------- กิจกรรมล่าสุด ----------
const actTab = ref('orders');
const ACT_TO = { orders: '/orders', payments: '/finance', returns: '/orders', stock: { path: '/stock', query: { tab: 'movements' } } };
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
        <div class="presets" role="group" :aria-label="$t('dsh.range')">
          <button v-for="p in PRESETS" :key="p.k" type="button" class="pill" :class="{ on: preset === p.k }" :aria-pressed="preset === p.k" @click="usePreset(p)">{{ $t(`dsh.p_${p.k}`) }}</button>
          <v-menu v-model="customOpen" :close-on-content-click="false" location="bottom end">
            <template #activator="{ props: mp }">
              <button v-bind="mp" type="button" class="pill" :class="{ on: preset === 'custom' }"><v-icon icon="mdi-calendar-range" size="16" /> {{ preset === 'custom' ? rangeText : $t('dsh.p_custom') }}</button>
            </template>
            <v-card class="pa-4" min-width="300">
              <DateField v-model="from" :label="$t('c.from')" class="mb-3" />
              <DateField v-model="to" :label="$t('c.to')" />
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
        <router-link v-for="k in kpis" :key="k.k" :to="k.to" class="card kpi" :data-testid="`kpi-${k.k}`">
          <div class="kpi-top">
            <span class="kpi-name">{{ $t(`dsh.k_${k.k}`) }}</span>
            <span class="ic-tile" :class="`tone-${k.tone}`"><v-icon :icon="k.icon" /></span>
          </div>
          <div class="kpi-num" :class="{ warn: k.warn }"><span class="num">{{ k.value }}</span><span class="unit">{{ k.unit }}</span></div>
          <div class="kpi-sub">
            <span v-if="k.delta !== null && k.delta !== undefined" class="delta" :class="k.delta > 0 ? 'up' : k.delta < 0 ? 'down' : ''">
              <v-icon :icon="k.delta > 0 ? 'mdi-arrow-up' : k.delta < 0 ? 'mdi-arrow-down' : 'mdi-minus'" size="12" />{{ Math.abs(k.delta) }}%
            </span>
            <span v-else-if="k.snapshot" class="delta">{{ $t('dsh.now') }}</span>
            <span class="clamp1" :class="{ 'text-warning': k.warn }">{{ k.sub || (k.delta === null && !k.snapshot ? $t('dsh.noPrev') : $t('dsh.vsPrev')) }}</span>
          </div>
          <div v-if="k.note" class="kpi-note"><v-icon icon="mdi-alert-circle-outline" size="14" />{{ k.note }}</div>
        </router-link>
      </div>

      <!-- สิ่งที่ควรดู -->
      <div v-if="actions.length" class="actions">
        <router-link v-for="(a, i) in actions" :key="i" :to="a.to" class="action">
          <span class="ic-tile" :class="`tone-${a.tone}`"><v-icon :icon="a.icon" /></span><span class="clamp2">{{ a.text }}</span><v-icon icon="mdi-chevron-right" size="20" class="ml-auto muted" />
        </router-link>
      </div>

      <!-- ===== งานซ่อม (ข้อ 11) ===== -->
      <RepairSummaryCard v-if="repairs" :repairs="repairs" :dim="loading" :report-to="rep('repairs')" />

      <!-- ===== ยอดขาย + การรับเงิน ===== -->
      <div class="row2">
        <section v-if="chart" class="card pad">
          <div class="sec-head">
            <div class="section-title mb-0"><v-icon icon="mdi-chart-areaspline" size="18" class="muted" /> {{ $t('dsh.trend') }}</div>
            <div class="seg" role="radiogroup" :aria-label="$t('dsh.groupBy')">
              <button v-for="g in ['day', 'week', 'month']" :key="g" type="button" role="radio" :aria-checked="chart.g === g" class="seg-btn" :class="{ on: chart.g === g }" @click="setGroup(g)">{{ $t(`dsh.g_${g}`) }}</button>
            </div>
          </div>
          <div v-if="d.sales" class="trend-sum">
            <div><div class="small muted">{{ $t('dsh.k_sales') }} THB</div><div class="trend-big num">{{ thb(d.sales.revenue) }}</div></div>
            <div><div class="small muted">{{ $t('c.product') }}</div><div class="num trend-mid">{{ thb(d.sales.product_revenue) }}</div></div>
            <div><div class="small muted">{{ $t('dsh.servicesRow') }}</div><div class="num trend-mid">{{ thb(d.sales.service_revenue) }}</div></div>
            <div v-if="d.sales.returns"><div class="small muted">{{ $t('dsh.returnsLabel') }}</div><div class="num trend-mid text-error">−{{ thb(d.sales.returns) }}</div></div>
          </div>
          <div v-if="chart.any" class="chart-wrap">
            <svg :viewBox="`0 0 ${W} ${H}`" class="chart" role="img" :aria-label="$t('dsh.trend')" @mouseleave="hover = null">
              <g v-for="tk in ticks" :key="tk.v">
                <line :x1="PAD" :x2="W" :y1="tk.y" :y2="tk.y" class="grid" />
                <text :x="PAD - 4" :y="tk.y + 3" class="axis" text-anchor="end">{{ short(tk.v) }}</text>
              </g>
              <line :x1="PAD" :x2="W" :y1="H - 18" :y2="H - 18" class="base" />
              <path :d="areaPath" class="area" />
              <path v-if="prevPath" :d="prevPath" class="prev" />
              <path :d="linePath" class="line" />
              <g v-for="(c, i) in chart.cur" :key="c.k" @mouseenter="hover = i">
                <rect :x="xAt(i) - slotW / 2" y="0" :width="slotW" :height="H - 18" fill="transparent" />
                <line v-if="hover === i" :x1="xAt(i)" :x2="xAt(i)" y1="6" :y2="H - 18" class="hover-line" />
                <circle v-if="hover === i || (c.revenue && chart.cur.length <= 31)" :cx="xAt(i)" :cy="yOf(c.revenue, chart.max)" :r="hover === i ? 5 : 3" class="dot" />
                <text v-if="i % labelEvery === 0" :x="xAt(i)" :y="H - 4" class="axis" text-anchor="middle">{{ label(c.k, chart.g) }}</text>
              </g>
            </svg>
            <div v-if="hover !== null" class="tip">
              <b>{{ chart.cur[hover].k }}</b> · ฿{{ thb(chart.cur[hover].revenue) }} · {{ $t('dsh.bills', { n: chart.cur[hover].orders }) }}
              <template v-if="chart.prev[hover] !== undefined"> · {{ $t('dsh.prevShort') }} ฿{{ thb(chart.prev[hover]) }}</template>
            </div>
            <div class="legend small muted">
              <span><i class="sw bar-sw" /> {{ $t('dsh.thisPeriod') }}</span>
              <span v-if="prevPath"><i class="sw prev-sw" /> {{ $t('dsh.prevPeriod') }}</span>
            </div>
          </div>
          <div v-else class="empty"><v-icon icon="mdi-chart-bar" size="28" class="muted" /><div class="muted">{{ $t('dsh.noSales') }}</div></div>
        </section>

        <section v-if="d.payments" class="card pad">
          <div class="sec-head"><div class="section-title mb-0"><v-icon icon="mdi-credit-card-outline" size="18" class="muted" /> {{ $t('dsh.payments') }}</div><span class="small muted num">{{ thb(d.payments.total_thb) }} THB</span></div>
          <template v-if="d.payments.total_thb || d.payments.lines.length">
            <div class="donut-wrap">
              <svg viewBox="0 0 120 120" class="donut" role="img" :aria-label="$t('dsh.byMethod')">
                <circle cx="60" cy="60" r="48" class="donut-bg" />
                <path v-for="sg in donut" :key="sg.m" :d="sg.d" class="donut-seg" :style="{ stroke: sg.color }" />
                <text x="60" y="56" text-anchor="middle" class="donut-l">THB</text>
                <text x="60" y="74" text-anchor="middle" class="donut-v">{{ short(d.payments.total_thb) }}</text>
              </svg>
              <div class="legend-list">
                <div v-for="r in methodRows" :key="r.m" class="lg"><i :style="{ background: METHOD_COLOR[r.m] || 'var(--c-faint)' }" /><span>{{ $t(`method.${r.m}`) }}</span><span class="num muted">{{ pct(r.v, d.payments.total_thb) }}%</span><span class="num lg-amt">฿{{ thb(r.v) }}</span></div>
              </div>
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
              <span class="muted"> ({{ refundByCur.join(' · ') }})</span></div>
          </template>
          <div v-else class="empty"><v-icon icon="mdi-cash-remove" size="28" class="muted" /><div class="muted">{{ $t('dsh.noPayments') }}</div></div>
        </section>
      </div>

      <!-- ===== สินค้า ===== -->
      <div class="row3">
        <section v-if="d.top_products" class="card pad">
          <div class="sec-head"><div class="section-title mb-0"><v-icon icon="mdi-star-outline" size="18" class="muted" /> {{ $t('dsh.topProducts') }}</div><v-btn variant="text" size="small" color="primary" :to="rep('top')">{{ $t('c.viewAll') }}</v-btn></div>
          <table v-if="d.top_products.length" class="mini">
            <thead><tr><th>{{ $t('c.product') }}</th><th class="text-right">{{ $t('c.qty') }}</th><th class="text-right">THB</th><th v-if="d.top_products[0].gross_profit !== undefined" class="text-right">{{ $t('dsh.gp') }}</th></tr></thead>
            <tbody>
              <tr v-for="p in cap(d.top_products, 99)" :key="p.product_id">
                <td class="name-cell"><div class="pc"><span class="thumb"><v-icon icon="mdi-package-variant-closed" size="16" /></span><div class="min-w-0"><div class="clamp1 fw">{{ p.name }}</div><div class="small faint sku">{{ p.sku }}</div></div></div></td>
                <td class="num text-right">{{ num(p.qty) }}</td>
                <td class="num text-right">{{ thb(p.revenue) }}</td>
                <td v-if="p.gross_profit !== undefined" class="num text-right text-success">{{ thb(p.gross_profit) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-else class="empty"><div class="muted">{{ $t('dsh.noSales') }}</div></div>
        </section>

        <section v-if="d.top_categories" class="card pad">
          <div class="section-title"><v-icon icon="mdi-shape-outline" size="18" class="muted" /> {{ $t('dsh.topCategories') }}</div>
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
          <div class="sec-head"><div class="section-title mb-0"><v-icon icon="mdi-alert-outline" size="18" class="muted" /> {{ $t('dsh.lowStock') }} <span v-if="d.low_stock.count" class="count warn">{{ d.low_stock.count }}</span></div><v-btn variant="text" size="small" color="primary" :to="{ path: '/stock', query: { low: 1 } }">{{ $t('c.viewAll') }}</v-btn></div>
          <div v-if="!d.low_stock.count" class="empty"><v-icon icon="mdi-check-circle-outline" size="28" color="success" /><div class="muted">{{ $t('dsh.stockOk') }}</div></div>
          <div v-for="s in cap(d.low_stock.rows, 99)" :key="s.product_id" class="list-row">
            <div class="pc min-w-0"><span class="thumb"><v-icon icon="mdi-package-variant-closed" size="16" /></span><div class="min-w-0"><div class="clamp1 fw">{{ s.name }}</div><div class="small faint clamp1">{{ s.sku }} · {{ $t('dsh.min', { n: s.min_stock }) }}</div></div></div>
            <span class="badge num" :class="s.stock_status === 'out' ? 'tone-error' : 'tone-warning'">{{ s.stock_status === 'out' ? $t('stock.out') : `${$t('stock.low')} · ${num(s.qty)} ${s.unit || ''}` }}</span>
          </div>
        </section>
      </div>

      <!-- ===== การเงิน + กิจกรรม ===== -->
      <div class="row2 even">
        <section v-if="d.receivables || d.cash" class="card pad">
          <div class="section-title"><v-icon icon="mdi-bank-outline" size="18" class="muted" /> {{ $t('dsh.finance') }}</div>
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
            <div class="tbl-scroll cash-tbl"><table class="mini">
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
            <!-- มือถือ: สกุลละแถว ยอดรวมเด่น · เงินสด/ธนาคาร/≈THB บรรทัดเล็ก (ตาราง 5 คอลัมน์ล้นจอ ซ่อนยอดรวม) -->
            <div class="cur-list">
              <div v-for="c in d.cash.by_currency" :key="c.currency" class="cur-row">
                <span class="cur-tag">{{ c.currency }}</span>
                <div class="flex-grow-1" style="min-width: 0">
                  <div class="num font-weight-bold text-right" :class="{ 'text-error': Number(c.total) < 0 }">{{ cur(c.total, c.currency) }}</div>
                  <div class="small muted text-right">{{ $t('dsh.cashDrawer') }} {{ cur(c.cash, c.currency).replace(` ${c.currency}`, '') }} · {{ $t('dsh.bank') }} {{ cur(c.bank, c.currency).replace(` ${c.currency}`, '') }}<template v-if="c.value_thb !== null"> · ≈ {{ thb(c.value_thb) }} THB</template></div>
                </div>
              </div>
            </div>
            <div class="small muted mt-1">{{ $t('dsh.cashNote') }}</div>
          </div>
        </section>

        <section v-if="actTabs.length" class="card pad">
          <div class="sec-head">
            <div class="section-title mb-0"><v-icon icon="mdi-history" size="18" class="muted" /> {{ $t('dsh.recent') }}</div>
            <div class="seg">
              <button v-for="k in actTabs" :key="k" type="button" class="seg-btn" :class="{ on: actTab === k || (!actTabs.includes(actTab) && k === actTabs[0]) }" @click="actTab = k">{{ $t(`dsh.r_${k}`) }}</button>
            </div>
          </div>
          <template v-for="k in actTabs" :key="k">
            <div v-if="actTab === k || (!actTabs.includes(actTab) && k === actTabs[0])">
              <div v-if="!d.recent[k].length" class="empty"><div class="muted">{{ $t('c.empty') }}</div></div>
              <template v-if="k === 'orders'">
                <router-link v-for="o in cap(d.recent.orders)" :key="o.id" :to="`/orders/${o.id}`" class="list-row link-row">
                  <div class="pc min-w-0"><span class="ic-tile tone-navy sm"><v-icon icon="mdi-receipt-text-outline" /></span><div class="min-w-0"><div><b>{{ o.number }}</b></div><div class="small muted clamp1">{{ o.customer_name || $t('c.walkIn') }} · {{ date(o.order_date) }}</div></div></div>
                  <div class="text-right"><div class="num fw">฿{{ thb(o.total_thb - o.returned_thb) }}</div>
                    <span v-if="o.status !== 'cancelled' && o.total_thb - o.returned_thb - o.paid_thb > 0" class="small text-warning">{{ $t('dsh.owes', { a: thb(o.total_thb - o.returned_thb - o.paid_thb) }) }}</span>
                    <StatusChip v-else :status="o.status" /></div>
                </router-link>
              </template>
              <template v-if="k === 'payments'">
                <router-link v-for="p in cap(d.recent.payments)" :key="p.id" :to="`/orders/${p.order_id}`" class="list-row link-row" :class="{ void: p.status === 'void' }">
                  <div class="pc min-w-0"><span class="ic-tile sm" :class="p.type === 'refund' ? 'tone-error' : 'tone-success'"><v-icon :icon="p.type === 'refund' ? 'mdi-cash-refund' : 'mdi-cash-check'" /></span><div class="min-w-0"><div><b>{{ p.number }}</b> <span class="muted small">{{ date(p.pay_date) }} · {{ p.order_number }}</span></div><div class="small muted clamp1">{{ lineText(p.lines) || $t(`dsh.pt_${p.type}`) }}</div></div></div>
                  <div class="text-right"><div class="num" :class="{ 'text-error': p.type === 'refund' }">{{ p.type === 'refund' ? '−' : '' }}฿{{ thb(p.total_thb) }}</div><div class="small muted">{{ $t(`dsh.pt_${p.type}`) }}</div></div>
                </router-link>
              </template>
              <template v-if="k === 'returns'">
                <router-link v-for="r in cap(d.recent.returns)" :key="r.id" :to="`/orders/${r.order_id}`" class="list-row link-row">
                  <div class="min-w-0"><div><b>{{ r.number }}</b> <span class="muted small">{{ date(r.return_date) }} · {{ r.order_number }}</span></div></div>
                  <div class="text-right"><div class="num">฿{{ thb(r.total_thb) }}</div><div v-if="r.refund_thb" class="small muted">{{ $t('dsh.refunded', { a: thb(r.refund_thb) }) }}</div></div>
                </router-link>
              </template>
              <template v-if="k === 'stock'">
                <div v-for="m in cap(d.recent.stock)" :key="m.id" class="list-row">
                  <div class="min-w-0"><div class="clamp1">{{ m.product_name }}</div><div class="small muted">{{ $t(`dsh.mv_${m.type}`) }}<template v-if="m.ref_no"> · {{ m.ref_no }}</template> · {{ dateTime(m.created_at) }}</div></div>
                  <div class="num" :class="m.qty > 0 ? 'text-success' : 'text-error'">{{ mvSign(m.qty) }} {{ m.unit }}</div>
                </div>
              </template>
              <v-btn v-if="xs && d.recent[k].length > 3" variant="text" size="small" color="primary" block class="mt-1" :to="ACT_TO[k]">{{ $t('c.viewAll') }}</v-btn>
            </div>
          </template>
        </section>
      </div>

      <section v-if="app.can('jobs.view', 'jobs.work')" class="card pad mt-4">
        <div class="sec-head"><div class="section-title mb-0"><v-icon icon="mdi-calendar-clock" size="18" class="muted" /> {{ $t('dash.upcomingJobs') }}</div><v-btn variant="text" size="small" color="primary" :to="{ path: '/jobs', query: { status: 'scheduled' } }">{{ $t('c.viewAll') }}</v-btn></div>
        <div v-if="!jobs.length" class="empty"><div class="muted">{{ $t('dash.noJobs') }}</div></div>
        <router-link v-for="j in cap(jobs, 99)" :key="j.id" :to="`/jobs/${j.id}`" class="list-row link-row">
          <div class="min-w-0"><div><b>{{ j.customer?.name || $t('c.walkIn') }}</b> <span class="muted small">· {{ j.number }}</span></div><div class="small muted">{{ [j.vehicle?.brand, j.vehicle?.model, j.vehicle?.plate].filter(Boolean).join(' ') }}</div></div>
          <div class="text-right"><div v-if="j.scheduled_at" class="small muted">{{ dateTime(j.scheduled_at) }}</div><StatusChip :status="j.status" /></div>
        </router-link>
      </section>
    </template>
  </div>
</template>

<style scoped>
.dash { display: flex; flex-direction: column; gap: var(--sp-4); }
.min-w-0 { min-width: 0; }
.small { font-size: var(--fs-xs); }
.faint { color: var(--c-faint); }
.fw { font-weight: 600; }
.head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--sp-4); flex-wrap: wrap; }
.title { font-size: 24px; font-weight: 700; line-height: 1.3; }
.head-actions { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: nowrap; min-width: 0; max-width: 100%; }
.presets { display: flex; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: thin; min-width: 0; flex: 0 1 auto; gap: 2px; padding: 3px; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: 10px; }
.pill { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 var(--sp-3); border-radius: 7px; font-size: 13px; white-space: nowrap; color: var(--c-muted); }
.pill:hover:not(.on) { background: var(--c-hover); color: var(--c-text); }
.pill.on { background: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.pill:focus-visible, .seg-btn:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
.range-line { margin-top: calc(-1 * var(--sp-2)); }

.kpis { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--sp-4); transition: opacity 0.2s; }
.kpis.dim { opacity: 0.6; }
.kpi { display: flex; flex-direction: column; gap: var(--sp-2); padding: var(--sp-4) var(--sp-5); text-decoration: none; color: inherit; min-width: 0; transition: border-color 0.15s; }
.kpi:hover, .kpi:focus-visible { border-color: var(--c-border-strong); }
.kpi-top { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); }
.kpi-name { font-size: 13px; color: var(--c-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-num { font-size: 24px; font-weight: 700; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-num.warn { color: var(--c-warning); }
.unit { font-size: 12px; font-weight: 600; color: var(--c-muted); margin-left: 4px; }
.kpi-sub { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--c-muted); min-width: 0; }
.delta { display: inline-flex; align-items: center; gap: 1px; font-size: 12px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: var(--c-surface-2); white-space: nowrap; flex-shrink: 0; }
.delta.up { color: var(--c-success); background: var(--c-success-soft); }
.delta.down { color: var(--c-error); background: var(--c-error-soft); }

.actions { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: var(--sp-4); }
.action { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); font-size: 13px; font-weight: 600; text-decoration: none; border: 1px solid var(--c-border); background: var(--c-surface); color: var(--c-text); line-height: 1.45; }
.action:hover { border-color: var(--c-border-strong); }
.clamp2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

.row2 { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--sp-4); align-items: stretch; }
.row3 { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr); gap: var(--sp-4); align-items: stretch; }
.row2.even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.pad { padding: var(--sp-5); min-width: 0; }
.section-title { display: flex; align-items: center; gap: var(--sp-2); font-size: 15px; font-weight: 700; }
.sec-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-4); flex-wrap: wrap; }
.seg { display: inline-flex; gap: 2px; padding: 3px; background: var(--c-surface-2); border: 1px solid var(--c-border); border-radius: 9px; }
.seg-btn { height: 26px; padding: 0 var(--sp-3); font-size: 12px; border-radius: 6px; white-space: nowrap; color: var(--c-muted); }
.seg-btn:hover:not(.on) { color: var(--c-text); }
.seg-btn.on { background: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-1); padding: var(--sp-6) 0; text-align: center; }

.trend-sum { display: flex; gap: var(--sp-6); flex-wrap: wrap; align-items: flex-end; margin-bottom: var(--sp-2); }
.trend-big { font-size: 26px; font-weight: 700; line-height: 1.2; }
.trend-mid { font-weight: 600; margin-top: 4px; }
.chart-wrap { position: relative; }
.chart { width: 100%; height: auto; display: block; }
.chart .grid { stroke: var(--c-border); }
.chart .base { stroke: var(--c-border-strong); }
.chart .axis { font-size: 12px; fill: var(--c-faint); font-family: var(--font); }
.chart .area { fill: var(--c-primary); fill-opacity: 0.14; }
.chart .line { fill: none; stroke: var(--c-primary); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.chart .prev { fill: none; stroke: var(--c-faint); stroke-width: 1.5; stroke-dasharray: 5 4; }
.chart .dot { fill: var(--c-surface); stroke: var(--c-primary); stroke-width: 2.5; }
.chart .hover-line { stroke: var(--c-border-strong); stroke-dasharray: 3 3; }
.tip { position: absolute; top: 0; right: 0; font-size: 12px; background: var(--c-surface-2); border: 1px solid var(--c-border-strong); border-radius: var(--r-sm); padding: 4px var(--sp-3); font-variant-numeric: tabular-nums; box-shadow: var(--shadow-overlay); }
.legend { display: flex; align-items: center; gap: var(--sp-4); flex-wrap: wrap; margin-top: var(--sp-2); }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.sw { display: inline-block; width: 12px; height: 8px; border-radius: 2px; }
.bar-sw { background: var(--c-primary); }
.prev-sw { height: 0; border-top: 2px dashed var(--c-faint); }

.donut-wrap { display: flex; align-items: center; gap: var(--sp-5); }
.donut { width: 136px; height: 136px; flex-shrink: 0; }
.donut-bg { fill: none; stroke: var(--c-surface-2); stroke-width: 14; }
.donut-seg { fill: none; stroke-width: 14; }
.donut-l { font-size: 12px; fill: var(--c-muted); }
.donut-v { font-size: 15px; font-weight: 700; fill: var(--c-text); font-family: 'Segoe UI', system-ui, sans-serif; }
.legend-list { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--sp-3); }
.lg { display: grid; grid-template-columns: 10px 1fr auto; column-gap: var(--sp-3); align-items: center; font-size: 13px; font-weight: 600; }
.lg i { width: 10px; height: 10px; border-radius: 3px; }
.lg-amt { grid-column: 2 / -1; font-size: 12px; font-weight: 400; color: var(--c-muted); }

.hbar { padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.hbar:last-child { border-bottom: 0; }
.hbar-top { display: flex; justify-content: space-between; gap: var(--sp-2); font-size: 13px; font-weight: 600; }
.track { height: 6px; border-radius: 99px; background: var(--c-surface-2); overflow: hidden; margin: 6px 0 4px; }
.fill { height: 100%; background: var(--c-steel); border-radius: 99px; }
.fill.svc { background: var(--c-navy); }
.tbl-scroll { overflow-x: auto; }
.cur-list { display: none; }
@media (max-width: 600px) {
  .cash-tbl { display: none; }
  .cur-list { display: block; }
  .cur-row { display: flex; align-items: flex-start; gap: var(--sp-3); padding: 10px 0; border-bottom: 1px solid var(--c-border); }
  .cur-row:last-child { border-bottom: 0; }
}
.mini td.num, .mini th.text-right { white-space: nowrap; }
.mini { width: 100%; border-collapse: collapse; font-size: 13px; }
.mini th { font-size: 12.5px; font-weight: 600; color: var(--c-muted); text-align: left; padding: 0 0 var(--sp-2); border-bottom: 1px solid var(--c-border); }
.mini td { padding: 10px 0; border-bottom: 1px solid var(--c-border); vertical-align: middle; }
.mini tr:last-child td { border-bottom: 0; }
.mini td + td, .mini th + th { padding-left: var(--sp-3); }
.name-cell { max-width: 0; width: 55%; }
.pc { display: flex; align-items: center; gap: var(--sp-3); min-width: 0; }
.thumb { width: 34px; height: 34px; border-radius: var(--r-sm); background: var(--c-surface-2); border: 1px solid var(--c-border); display: grid; place-items: center; color: var(--c-faint); flex-shrink: 0; }
.clamp1 { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.cur-tag { font-size: 12px; font-weight: 700; padding: 1px 6px; border-radius: 5px; background: var(--c-surface-2); border: 1px solid var(--c-border); }
.count { font-size: 12px; font-weight: 700; padding: 1px 8px; border-radius: 6px; background: var(--c-surface-2); }
.count.warn { background: var(--c-warning-soft); color: var(--c-warning); }
.badge { font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 6px; white-space: nowrap; }
.ic-tile.sm { width: 32px; height: 32px; }
.ic-tile.sm .v-icon { font-size: 16px; }
.list-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: 10px 0; border-bottom: 1px solid var(--c-border); font-size: 13px; }
.list-row:last-child { border-bottom: 0; }
.list-row.tight { padding: 6px 0; }
.link-row { color: inherit; text-decoration: none; }
.link-row:hover b { color: var(--c-primary-text); }
.list-row.void { opacity: 0.5; text-decoration: line-through; }
.link { color: var(--c-primary-text); text-decoration: none; }
.fin-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: var(--sp-4); margin-top: var(--sp-4); padding-top: var(--sp-4); border-top: 1px solid var(--c-border); }
.fin-num { font-size: 20px; font-weight: 700; line-height: 1.3; text-align: left; }
.fin-num.sm { font-size: 17px; }

@media (max-width: 1500px) { .head { flex-direction: column; align-items: stretch; } .head-actions { justify-content: flex-end; } }
@media (max-width: 700px) { .head-actions { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; justify-items: start; } .head-actions > .presets { justify-self: stretch; } .presets { grid-column: 1 / -1; } }
@media (max-width: 1600px) { .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 1200px) { .row3 { grid-template-columns: 1fr 1fr; } .row3 > :first-child { grid-column: 1 / -1; } }
@media (max-width: 1000px) { .row2, .row2.even { grid-template-columns: 1fr; } }
@media (max-width: 700px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .row3 { grid-template-columns: 1fr; } .fin-grid { grid-template-columns: 1fr; } .kpi-num { font-size: 19px; } .kpi { padding: var(--sp-3); } .donut-wrap { flex-direction: column; align-items: stretch; } .donut { margin: 0 auto; } }
/* มือถือ: ชื่อการ์ดและบรรทัดรองตัดคำได้ ไม่ถูกตัดเป็น … (เช่น "21 ບິນ · ເກັບອີກ ฿… ຕອນມາຮັບ" เหลือ 61px) */
@media (max-width: 700px) {
  .kpi-top { align-items: flex-start; }
  .kpi-name { white-space: normal; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .kpi-sub { flex-wrap: wrap; align-items: flex-start; row-gap: 4px; }
  .kpi-sub .clamp1 { white-space: normal; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; flex: 1 1 100%; }
  .kpi-note { align-items: flex-start; }
  .list-row a.link { min-height: 40px; }
}
.kpi-note { display: flex; align-items: center; gap: 4px; margin-top: 6px; font-size: 12.5px; color: rgb(var(--v-theme-warning)); }
</style>
