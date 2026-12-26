<script setup>
import { LOGO } from '../utils/brand';
import { ref, reactive, computed, watch, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import TabsBar from '../components/TabsBar.vue';
import MoreRows from '../components/MoreRows.vue';
import api from '../api';
import { syncQuery } from '../utils/routeQuery';
import { useApp } from '../stores/app';
import { thb, cur, num, date, dateTime, today, monthStart, locName, minor, SYMBOL } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import DateField from '../components/DateField.vue';
import MoneyInput from '../components/MoneyInput.vue';
import { buildXlsx, rowsFromElement, downloadBlob } from '../utils/xlsx';
import KpiCard from '../components/charts/KpiCard.vue';
import BarChart from '../components/charts/BarChart.vue';
import ProfitBreakdown from '../components/charts/ProfitBreakdown.vue';
import TrendChart from '../components/charts/TrendChart.vue';
import HBars from '../components/charts/HBars.vue';
import StackBar from '../components/charts/StackBar.vue';

const app = useApp();
const { t, te, locale } = useI18n();
const showCost = app.can('cost.view');

const all = [
  { key: 'sales', url: '/reports/sales', perm: app.can('reports.sales'), range: true },
  { key: 'profit', url: '/reports/profit', perm: app.can('reports.finance') && showCost, range: true },
  { key: 'top', url: '/reports/top-products', perm: app.can('reports.sales'), range: true },
  { key: 'breakdown', url: '/reports/breakdown', perm: app.can('reports.sales'), range: true },
  { key: 'staff', url: '/reports/staff', perm: app.can('reports.sales'), range: true },
  { key: 'commission', url: '/reports/commissions', perm: app.can('reports.finance'), range: true },
  { key: 'repairs', url: '/reports/repairs', perm: app.can('reports.sales'), range: true },
  { key: 'billProfit', url: '/reports/bill-profit', perm: app.can('reports.finance') && showCost, range: true },
  { key: 'discounts', url: '/reports/discounts', perm: app.can('reports.sales'), range: true },
  { key: 'jobParts', url: '/reports/job-parts', perm: app.can('reports.sales'), range: true },
  { key: 'stock', url: '/reports/stock', perm: app.can('stock.view') },
  { key: 'low', url: '/reports/low-stock', perm: app.can('stock.view') },
  { key: 'slow', url: '/reports/slow-moving', perm: app.can('stock.view') },
  { key: 'stockAge', url: '/reports/stock-aging', perm: app.can('stock.view') },
  // จัดซื้อ P5: จำนวนเห็นตามสิทธิ์จัดซื้อ เงินเห็นเฉพาะผู้ดูต้นทุนได้ (server ไม่ส่งมา)
  { key: 'poOutstanding', url: '/reports/po-outstanding', perm: app.can('purchase.view') },
  { key: 'goodsReceipts', url: '/reports/goods-receipts', perm: app.can('purchase.view'), range: true },
  { key: 'payables', url: '/reports/payables', perm: app.can('reports.finance') },
  { key: 'supplierPayments', url: '/reports/supplier-payments', perm: app.can('reports.finance'), range: true },
  { key: 'supplierCompare', url: '/reports/supplier-compare', perm: app.can('reports.finance') && showCost, range: true },
  { key: 'purchases', url: '/reports/purchases', perm: app.can('reports.finance') && showCost, range: true },
  { key: 'purchasePrices', url: '/reports/purchase-prices', perm: app.can('reports.finance') && showCost, range: true },
  // ลูกหนี้ = บิลส่งของแล้วยังจ่ายไม่ครบ · ร้านปิดขายติดหนี้ (D16) → ไม่มีลูกหนี้ใหม่ ซ่อนแท็บ (ยอดค้างเก่า ถ้ามี ดูที่ ການເງິນ › ລູກໜີ້ และ Dashboard เตือน)
  { key: 'aging', url: '/reports/ar-aging', perm: app.can('finance.view') && !!app.settings.credit_enabled },
  { key: 'dailyClose', url: '/reports/daily-close', perm: app.can('finance.view') },
  { key: 'voids', url: '/reports/voids', perm: app.can('reports.finance'), range: true },
];
// สวิตช์ฟังก์ชัน (C64): ปิด "รายงานทั้งหมด" = เหลือรายงานที่ใช้ทุกวัน · ค่าคอม = สวิตช์ commission
const CORE = ['sales', 'profit', 'top', 'voids', 'repairs', 'stock', 'low', 'dailyClose'];
const tabs = all.filter((x) => x.perm && (app.feat('all_reports') || CORE.includes(x.key)) && (x.key !== 'commission' || app.feat('commission')));
const { xs } = useDisplay();
const tab = ref(tabs[0]?.key);
// 20 แท็บในแถวเลื่อนหาไม่เจอ → แบ่ง 4 กลุ่ม เลือกกลุ่มก่อน แล้วแท็บในกลุ่มอยู่แถวเดียว (ลิงก์ ?tab= เดิมยังใช้ได้: กลุ่มตามแท็บ)
const GROUPS = [
  { key: 'sales', icon: 'mdi-cash-register', tabs: ['sales', 'profit', 'top', 'breakdown', 'billProfit', 'discounts', 'voids'] },
  { key: 'work', icon: 'mdi-car-wrench', tabs: ['repairs', 'jobParts', 'staff', 'commission'] },
  { key: 'stock', icon: 'mdi-warehouse', tabs: ['stock', 'low', 'slow', 'stockAge'] },
  { key: 'purchase', icon: 'mdi-truck-delivery-outline', tabs: ['poOutstanding', 'goodsReceipts', 'payables', 'supplierPayments', 'purchases', 'supplierCompare', 'purchasePrices'] },
  { key: 'money', icon: 'mdi-wallet-outline', tabs: ['aging', 'dailyClose'] },
];
const groups = GROUPS.map((g) => ({ ...g, items: tabs.filter((x) => g.tabs.includes(x.key)) })).filter((g) => g.items.length);
const groupOf = (k) => groups.find((g) => g.items.some((x) => x.key === k))?.key;
const repGroup = computed({
  get: () => groupOf(tab.value) || groups[0]?.key,
  set: (g) => { const hit = groups.find((x) => x.key === g); if (hit && groupOf(tab.value) !== g) tab.value = hit.items[0].key; },
});
const groupTabs = computed(() => groups.find((g) => g.key === repGroup.value)?.items || tabs);
const current = computed(() => tabs.find((x) => x.key === tab.value));
const from = ref(monthStart());
const to = ref(today());
const group = ref('day');
const days = ref(90);
const by = ref('category'); // ยอดขายแยกกลุ่ม: category | brand | customer | line (ส่วนงาน R-4)
const asOf = ref(today());
const dcDate = ref(today()); // ปิดยอดประจำวัน
syncQuery({ tab: [tab, tabs.map((x) => x.key)], from, to }); // ลิงก์จากการ์ดหน้าหลัก
const ageMode = ref('qty'); // อายุสต็อก: qty | value (มูลค่าเห็นเฉพาะผู้มีสิทธิ์ดูต้นทุน)
const pq = ref(''); // ประวัติราคาซื้อ: ค้นสินค้า/supplier
const pqApplied = ref('');
const cmpMulti = ref(true); // เทียบราคา supplier: เฉพาะสินค้าที่ซื้อจาก ≥ 2 ราย
const cmpQuotes = ref(true); // รวมใบเสนอราคาที่ยังไม่ได้ซื้อ (C57)
let pqTimer;
watch(pq, (v) => { clearTimeout(pqTimer); pqTimer = setTimeout(() => { pqApplied.value = (v || '').trim(); }, 350); });
// ยอดขาย/กำไร ดูได้ 3 สกุล (กฎ E7) แปลงด้วยเรตที่บันทึกกับเอกสารแต่ละใบ ตัวเลขย้อนหลังไม่เปลี่ยนตามเรตวันนี้
const repCur = ref('THB');
const multiCur = computed(() => ['sales', 'profit', 'breakdown'].includes(tab.value));
const m = (v) => `${SYMBOL[data.value?.currency || 'THB']}${minor(v, data.value?.currency || 'THB')}`;
// THB + LAK: ดึง 2 ชุด แสดงคนละคอลัมน์ (ไม่นำมาบวกกัน)
const dual = computed(() => repCur.value === 'THB+LAK' && multiCur.value);
const ml = (v) => (v === undefined ? '–' : `₭${minor(v, 'LAK')}`);
const data = ref(null);
const data2 = ref(null);
const row2 = (period) => data2.value?.rows?.find((x) => x.period === period) || {};
const ent2 = (e) => data2.value?.entries?.find((x) => x.kind === e.kind && x.category_id === e.category_id) || {};
const grp2 = (r) => data2.value?.rows?.find((x) => x.key === r.key) || {};
const loading = ref(false);
const error = ref('');

let seq = 0;
async function load() {
  if (!current.value) return;
  const my = ++seq;
  loading.value = true; error.value = ''; data.value = null; data2.value = null;
  try {
    const params = current.value.range ? { from: from.value, to: to.value } : {};
    if (tab.value === 'sales') params.group = group.value;
    if (multiCur.value) params.currency = dual.value ? 'THB' : repCur.value;
    if (tab.value === 'slow') params.days = days.value;
    if (tab.value === 'breakdown') params.by = by.value;
    if (tab.value === 'aging') params.as_of = asOf.value;
    if (tab.value === 'dailyClose') params.date = dcDate.value;
    if (['purchasePrices', 'supplierCompare', 'poOutstanding'].includes(tab.value) && pqApplied.value) params.q = pqApplied.value;
    if (tab.value === 'supplierCompare' && !cmpMulti.value) params.multi = '0';
    if (tab.value === 'supplierCompare' && !cmpQuotes.value) params.quotes = '0';
    const [r, r2] = await Promise.all([api.get(current.value.url, params), dual.value ? api.get(current.value.url, { ...params, currency: 'LAK' }) : null]);
    if (my === seq) { data.value = r; data2.value = r2; }
  } catch (e) { if (my === seq) error.value = app.errText(e); } finally { if (my === seq) loading.value = false; }
}
watch([tab, from, to, group, days, repCur, by, asOf, dcDate, pqApplied, cmpMulti, cmpQuotes], load, { immediate: true });

const period = (p) => (p.length === 10 ? date(p) : p.length === 7 ? p.split('-').reverse().join('/') : p);
// ตารางยาว: แสดงทีละ PAGE แถว · Excel / พิมพ์ ใช้ทุกแถว (fullRows)
const PAGE = 50;
const lims = reactive({});
const fullRows = ref(false);
const cap = (k) => lims[k] || PAGE;
const lim = (k, arr) => (fullRows.value ? arr || [] : (arr || []).slice(0, cap(k)));
const shownN = (k, arr) => Math.min(cap(k), (arr || []).length);
watch([tab, data], () => { Object.keys(lims).forEach((k) => delete lims[k]); });
async function withAllRows(fn) { fullRows.value = true; await nextTick(); try { fn(); } finally { fullRows.value = false; } }
const doPrint = () => withAllRows(() => window.print());
if (typeof window !== 'undefined') {
  window.addEventListener('beforeprint', () => { fullRows.value = true; });
  window.addEventListener('afterprint', () => { fullRows.value = false; });
}

// ----- กราฟ/การ์ด: ใช้แสดงผลเท่านั้น ตัวเลขเงินจริงมาจาก server (THB/USD = หน่วยย่อย, LAK = กีบเต็ม) -----
const repC = () => data.value?.currency || 'THB';
const unitV = (v) => (repC() === 'LAK' ? Number(v) : Number(v) / 100);
const shortV = (v) => {
  const x = unitV(v); const a = Math.abs(x); const sg = x < 0 ? '−' : '';
  if (a >= 1e9) return `${sg}${+(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sg}${+(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${sg}${Math.round(a / 1e3)}K`;
  return `${sg}${Math.round(a)}`;
};
const ratio = (part, whole) => (whole > 0 ? Math.round((part * 1000) / whole) / 10 : 0); // % ทศนิยม 1 ตำแหน่ง (แสดงผล)
const periodShort = (p) => (p.length === 10 ? `${p.slice(8, 10)}/${p.slice(5, 7)}` : p.length === 7 ? `${p.slice(5, 7)}/${p.slice(2, 4)}` : p);
// ช่วงเวลาครบทุกช่อง (วัน/เดือน/ปี ที่ไม่มีขาย = 0) ให้เห็นจังหวะจริง ไม่ใช่เฉพาะวันที่มีบิล
function allPeriods(g, a, b) {
  const out = [];
  if (g === 'year') { for (let y = +a.slice(0, 4); y <= +b.slice(0, 4); y += 1) out.push(String(y)); return out; }
  if (g === 'month') {
    let y = +a.slice(0, 4); let mo = +a.slice(5, 7);
    const end = +b.slice(0, 4) * 12 + +b.slice(5, 7);
    while (y * 12 + mo <= end && out.length < 240) { out.push(`${y}-${String(mo).padStart(2, '0')}`); mo += 1; if (mo > 12) { mo = 1; y += 1; } }
    return out;
  }
  const d = new Date(`${a}T00:00:00Z`); const e = new Date(`${b}T00:00:00Z`);
  while (d <= e && out.length < 400) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
const salesChart = computed(() => {
  if (tab.value !== 'sales' || !data.value?.rows?.length) return null;
  const map = new Map(data.value.rows.map((r) => [r.period, r]));
  const keys = allPeriods(group.value, data.value.from || from.value, data.value.to || to.value);
  const zero = { product_revenue: 0, service_revenue: 0, revenue: 0, gross_profit: 0 };
  const rows = (keys.length ? keys : [...map.keys()]).map((k) => ({ period: k, ...zero, ...(map.get(k) || {}) }));
  return {
    labels: rows.map((r) => periodShort(r.period)),
    series: [
      { key: 'p', label: t('rep.productRevenue'), color: 'var(--c-navy)', values: rows.map((r) => r.product_revenue) },
      { key: 's', label: t('rep.serviceRevenue'), color: 'var(--c-violet)', values: rows.map((r) => r.service_revenue) },
    ],
    spark: (k) => rows.map((r) => r[k]),
  };
});
// งบกำไร-ขาดทุน: ตัวเลขทั้งหมดจาก /reports/profit (trend = ยอดเดียวกันแยกช่วงเวลา) — หน้าจอไม่คำนวณเงินใหม่
const plOther = computed(() => (data.value?.other_income || 0) + (data.value?.forfeited_deposits || 0));
const plTrend = computed(() => {
  const d = data.value;
  if (tab.value !== 'profit' || !d?.trend) return null;
  const map = new Map(d.trend.map((r) => [r.period, r]));
  const keys = allPeriods(d.trend_group || 'day', d.from, d.to);
  const zero = { revenue: 0, gross_profit: 0, expenses: 0, net_profit: 0, other_income: 0 };
  const rows = (keys.length ? keys : [...map.keys()]).map((k) => ({ period: k, ...zero, ...(map.get(k) || {}) }));
  const col = (k) => rows.map((r) => r[k]);
  return { labels: rows.map((r) => periodShort(r.period)), col, group: d.trend_group || 'day' };
});
const productShare = computed(() => { const d = data.value; return d ? ratio((d.product_profit || 0) + (d.cost || 0), d.revenue) : 0; });
const expenseBars = computed(() => {
  const d = data.value;
  if (tab.value !== 'profit' || !d?.entries) return [];
  return d.entries.filter((e) => e.kind === 'expense' && e.amount_thb).map((e) => ({ key: e.category_id, label: locName(e, locale.value), value: e.amount_thb, text: m(e.amount_thb), sub: t('rep.ofExpenses', { p: ratio(e.amount_thb, d.expenses) }), tone: 'violet' }));
});

// ----- กราฟของแท็บอื่น (แสดงผลเท่านั้น) -----
const baht = (v) => `฿${thb(v)}`;
const topBy = ref('revenue'); // ขายดี: เรียงแถบตามมูลค่า หรือ จำนวน
const topBars = computed(() => {
  if (tab.value !== 'top' || !data.value?.rows) return [];
  const k = topBy.value;
  return [...data.value.rows].sort((a, b) => b[k] - a[k]).map((r) => ({ key: r.product_id, label: r.name, sub: r.sku, value: r[k], text: k === 'qty' ? `${num(r.qty)} ${r.unit || ''}`.trim() : baht(r.revenue) }));
});
const groupBars = computed(() => (tab.value === 'breakdown' && data.value?.rows
  ? data.value.rows.map((r) => ({ key: r.key, label: grpName(r), sub: share(r), value: r.revenue, text: m(r.revenue), tone: r.key === -1 ? 'violet' : r.key === 0 ? 'faint' : 'navy' }))
  : []));
const MARGIN_BANDS = [['loss', null, 0, 'error'], ['b0_10', 0, 1000, 'warning'], ['b10_20', 1000, 2000, 'navy'], ['b20_30', 2000, 3000, 'navy'], ['b30', 3000, null, 'success']];
const marginBands = computed(() => {
  if (tab.value !== 'billProfit' || !data.value?.rows) return [];
  const withRev = data.value.rows.filter((r) => r.margin_bp !== null);
  return MARGIN_BANDS.map(([k, lo, hi, tone]) => {
    const n = withRev.filter((r) => (lo === null || r.margin_bp >= lo) && (hi === null || r.margin_bp < hi)).length;
    return { key: k, label: t(`rep.band.${k}`), value: n, text: t('rep.billsN', { n }), tone };
  });
});
const stockBars = computed(() => {
  if (tab.value !== 'stock' || !data.value?.rows) return [];
  const k = showCost ? 'value_thb' : 'qty';
  return [...data.value.rows].sort((a, b) => b[k] - a[k]).map((r) => ({ key: r.product_id, label: r.name, sub: r.sku, value: r[k], text: k === 'qty' ? num(r.qty) : baht(r.value_thb) }));
});
const lowCounts = computed(() => {
  const rows = tab.value === 'low' ? data.value?.rows || [] : [];
  const out = rows.filter((r) => r.stock_status === 'out').length;
  return { out, low: rows.length - out, all: rows.length };
});
const AGE_TONE = { d0_90: 'success', d91_180: 'navy', d181_365: 'warning', d365: 'error' };
const ageSegments = computed(() => (tab.value === 'stockAge' && data.value
  ? data.value.buckets.map((b) => ({ key: b, label: t(`rep.a.${b}`), value: (ageMode.value === 'value' ? data.value.total.value_thb : data.value.total.qty)[b], text: ageCell(data.value.total, b) || '0', tone: AGE_TONE[b] }))
  : []));
const AGING_TONE = { not_due: 'navy', d1_30: 'warning', d31_60: 'primary', d61_90: 'error', d90: 'violet' };
const agingSegments = computed(() => (tab.value === 'aging' && data.value
  ? data.value.buckets.map((b) => ({ key: b, label: t(`rep.b.${b}`), value: data.value.total[b], text: baht(data.value.total[b]), tone: AGING_TONE[b] }))
  : []));
const supplierBars = computed(() => {
  if (tab.value !== 'purchases' || !data.value?.rows) return [];
  const map = new Map();
  for (const r of data.value.rows) {
    const x = map.get(r.supplier_id) || map.set(r.supplier_id, { key: r.supplier_id, label: r.name, value: 0, orders: 0, cur: new Set() }).get(r.supplier_id);
    x.value += r.total_thb; x.orders += r.orders; x.cur.add(r.currency);
  }
  return [...map.values()].sort((a, b) => b.value - a.value).map((x) => ({ ...x, sub: `${t('rep.poN', { n: x.orders })} · ${[...x.cur].join('/')}`, text: baht(x.value) }));
});
const poTotals = computed(() => {
  const rows = tab.value === 'purchases' ? data.value?.rows || [] : [];
  return { orders: rows.reduce((a, r) => a + r.orders, 0), thb: rows.reduce((a, r) => a + r.total_thb, 0), landed: (data.value?.landed_costs || []).reduce((a, r) => a + r.amount_thb, 0) };
});
const priceCounts = computed(() => {
  const rows = tab.value === 'purchasePrices' ? data.value?.rows || [] : [];
  return { all: rows.length, up: rows.filter((r) => r.change_bp > 0).length, down: rows.filter((r) => r.change_bp < 0).length };
});
// ปิดยอดประจำวัน: เงินเข้า/ออกต่อสกุล (รวมจากบัญชี เป็นหน่วยย่อยจำนวนเต็ม ใช้แสดงผล)
const toMinor = (v) => Math.round(Number(v || 0) * 100);
const dcFlow = (c) => {
  const rows = (data.value?.rows || []).filter((r) => r.currency === c);
  const i = rows.reduce((a, r) => a + toMinor(r.in_amount), 0);
  const o = rows.reduce((a, r) => a + toMinor(r.out_amount), 0);
  return { pct: i + o ? (i * 100) / (i + o) : null, text: t('rep.inOut', { i: cur(i / 100, c), o: cur(o / 100, c) }) };
};
const VOID_TONES = ['navy', 'violet', 'warning', 'primary', 'error', 'success', 'faint'];
const voidSegments = computed(() => (tab.value === 'voids' && data.value
  ? data.value.by_type.map((b, i) => ({ key: b.entity, label: voidType(b.entity), value: b.count, text: num(b.count), tone: VOID_TONES[i % VOID_TONES.length] }))
  : []));

// ----- ยอดขายแยกกลุ่ม -----
const grpName = (r) => {
  if (by.value === 'line') return t(`rep.line${r.key}`);
  if (r.key === -1) return t('rep.svcRow');
  if (r.key === 0) return by.value === 'customer' ? t('c.walkIn') : t('rep.notSet');
  if (by.value === 'category') return locName(r, locale.value);
  return by.value === 'customer' ? [r.code, r.name].filter(Boolean).join(' · ') : r.name;
};
const pct = (bp) => (bp === null || bp === undefined ? '–' : `${(bp / 100).toFixed(1)}%`);
const share = (r) => (data.value?.total?.revenue > 0 ? pct(Math.round((r.revenue * 10000) / data.value.total.revenue)) : '–');

// ----- อายุลูกหนี้ -----
const custName = (id) => {
  const c = data.value?.rows?.find((x) => x.customer_id === id);
  return c ? [c.code, c.name].filter(Boolean).join(' · ') : t('c.walkIn');
};

// ----- อายุสต็อก -----
const ageCell = (o, b) => {
  const v = ageMode.value === 'value' ? o.value_thb?.[b] : o.qty?.[b];
  return v ? (ageMode.value === 'value' ? thb(v) : num(v)) : '';
};
// ----- ปิดยอดประจำวัน: บันทึกยอดที่นับได้จริง (กฎ C21) — เก็บส่วนต่างไว้ตรวจ ไม่ปรับยอดบัญชี -----
const canCount = app.can('finance.manage');
const cc = ref({ show: false, row: null, counted: null, note: '', busy: false });
const openCount = (r) => { cc.value = { show: true, row: r, counted: r.count ? (r.currency === 'LAK' ? Number(r.count.counted) : String(Number(r.count.counted))) : null, note: '', busy: false }; };
const ccDiff = computed(() => {
  const r = cc.value.row;
  if (!r || cc.value.counted === null || cc.value.counted === '') return null;
  return Math.round(Number(cc.value.counted) * 100) - Math.round(Number(r.closing) * 100); // หน่วยย่อย ใช้แสดงผลเท่านั้น ยอดจริงคำนวณที่ server
});
const diffTxt = (minorUnits, c) => `${minorUnits > 0 ? '+' : minorUnits < 0 ? '−' : ''}${cur(Math.abs(minorUnits) / 100, c)}`;
async function saveCount() {
  const r = cc.value.row;
  cc.value.busy = true;
  try {
    await api.post('/finance/cash-counts', { date: dcDate.value, account_id: r.id, counted: String(cc.value.counted), note: cc.value.note || undefined });
    cc.value.show = false;
    app.ok(t('rep.countSaved'));
    load();
  } catch (e) { app.fail(e); } finally { cc.value.busy = false; }
}
const signed = (l, c) => `${t(`src.${l.source}`)} ${l.direction === 'in' ? '+' : '−'}${cur(l.amount, c)}`;
const tabName = (k) => t(`rep.${k}`);
// โทรศัพท์: เมนูเดียวเลือกรายงานทุกตัว แบ่งหัวข้อตามกลุ่ม (เดิมกลุ่ม + แท็บเลื่อนด้วยลูกศร เห็นทีละ ~2)
const pickItems = computed(() => groups.flatMap((g) => g.items.map((x) => ({ value: x.key, label: tabName(x.key), group: t(`rep.grp.${g.key}`) }))));
// ----- รายการยกเลิก: ลิงก์ไปเอกสาร -----
const VOID_LINK = { sales_order: '/orders/', purchase_order: '/purchases/', job_order: '/jobs/' };
const voidType = (e) => (te(`au.e.${e}`) ? t(`au.e.${e}`) : e);
// ----- จัดซื้อ P5 -----
const payBarsRep = computed(() => (tab.value === 'payables' && data.value ? data.value.rows.filter((r) => r.payable_thb > 0).map((r) => ({
  key: `${r.supplier_id}${r.currency}`, label: r.supplier_name, value: r.payable_thb, text: baht(r.payable_thb), sub: r.currency !== 'THB' ? cur(r.payable, r.currency) : '',
})) : []));
const KIND_TONE = { payable: 'text-warning', prepaid: '', refund_due: 'text-success' };
const lateTxt = (r) => (r.days_late === null ? '' : r.days_late > 0 ? t('pd.daysLate', { n: r.days_late }) : r.days_late === 0 ? t('rep.dueToday') : t('rep.dueInDays', { n: -r.days_late }));
// ----- ประวัติราคาซื้อ -----
const changeTxt = (bp) => (bp === null || bp === undefined ? '' : `${bp > 0 ? '+' : ''}${(bp / 100).toFixed(1)}%`);

// ----- Excel: อ่านจากตารางที่แสดงอยู่ ตัวเลขเป็นตัวเลขจริง -----
const area = ref(null);
function exportExcel() { return withAllRows(exportExcelNow); }
function exportExcelNow() {
  if (!area.value) return;
  const { rows, bold } = rowsFromElement(area.value);
  const head = [[`${app.settings.shop_name || ''} — ${t(`rep.${tab.value}`)}`]];
  if (current.value.range) head.push([`${date(from.value)} – ${date(to.value)}`]);
  if (tab.value === 'aging') head.push([`${t('rep.asOf')} ${date(asOf.value)}`]);
  if (tab.value === 'dailyClose') head.push([`${t('c.date')} ${date(dcDate.value)}`]);
  if (tab.value === 'stockAge') head.push([`${t('rep.show')}: ${t(ageMode.value === 'value' ? 'rep.valueMode' : 'rep.qtyMode')}`]);
  if (multiCur.value) head.push([`${t('rep.showIn')}: ${repCur.value}`]);
  head.push([]);
  const name = t(`rep.${tab.value}`);
  downloadBlob(buildXlsx([{ name, rows: [...head, ...rows], bold: [0, ...bold.map((i) => i + head.length)] }]),
    `${tab.value}-${current.value.range ? `${from.value}_${to.value}` : tab.value === 'aging' ? asOf.value : tab.value === 'dailyClose' ? dcDate.value : today()}.xlsx`);
  app.ok(t('rep.excelDone'));
}
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.reports')">
      <v-btn v-if="app.can('reports.finance')" variant="outlined" prepend-icon="mdi-folder-zip-outline" to="/accountant-pack">{{ $t('nav.accountantPack') }}</v-btn>
      <v-btn variant="outlined" prepend-icon="mdi-microsoft-excel" :disabled="!data" @click="exportExcel">{{ $t('c.excel') }}</v-btn>
      <v-btn variant="outlined" prepend-icon="mdi-printer-outline" :disabled="!data" @click="doPrint">{{ $t('c.print') }}</v-btn>
    </PageHeader>

    <TabsBar v-if="xs" v-model="tab" class="no-print" :label="$t('nav.reports')" :items="pickItems" :fit="1" />
    <v-btn-toggle v-if="!xs && groups.length > 1" v-model="repGroup" mandatory divided variant="outlined" density="comfortable" class="rep-groups no-print mb-3" :aria-label="$t('rep.groupsLabel')">
      <v-btn v-for="g in groups" :key="g.key" :value="g.key" :prepend-icon="g.icon">{{ $t(`rep.grp.${g.key}`) }}<span class="grp-n">{{ g.items.length }}</span></v-btn>
    </v-btn-toggle>
    <!-- :key = กลุ่ม → แถบแท็บสร้างใหม่พร้อมรายการของกลุ่มนั้น · เดิมแถบเดิมยังถือแท็บกลุ่มก่อนอยู่ชั่วขณะ แล้วบังคับเลือกกลับ
         → แท็บสลับไปมา (voids ↔ jobParts) ดึงรายงาน 17 ครั้ง ค้าง 2–3 วินาทีต่อการกดกลุ่ม -->
    <v-tabs v-if="!xs" :key="repGroup" v-model="tab" class="mb-4 no-print" show-arrows>
      <v-tab v-for="x in groupTabs" :key="x.key" :value="x.key">{{ tabName(x.key) }}</v-tab>
    </v-tabs>

    <div class="d-flex ga-3 mb-4 flex-wrap no-print">
      <template v-if="current?.range">
        <DateField v-model="from" :label="$t('c.from')" style="max-width: 170px" />
        <DateField v-model="to" :label="$t('c.to')" style="max-width: 170px" />
      </template>
      <v-select v-if="tab === 'breakdown'" v-model="by" :items="[['line', 'rep.byLine'], ['category', 'rep.byCategory'], ['brand', 'rep.byBrand'], ['customer', 'rep.byCustomer']].map(([value, k]) => ({ value, title: $t(k) }))" :label="$t('rep.by')" style="max-width: 190px" />
      <DateField v-if="tab === 'aging'" v-model="asOf" :label="$t('rep.asOf')" style="max-width: 170px" />
      <DateField v-if="tab === 'dailyClose'" v-model="dcDate" :label="$t('c.date')" style="max-width: 170px" />
      <v-switch v-if="tab === 'supplierCompare'" v-model="cmpMulti" color="primary" hide-details density="compact" :label="$t('rep.cmpMulti')" class="flex-grow-0" />
      <v-switch v-if="tab === 'supplierCompare'" v-model="cmpQuotes" color="primary" hide-details density="compact" :label="$t('rep.cmpQuotes')" class="flex-grow-0" />
      <v-text-field v-if="['purchasePrices', 'supplierCompare', 'poOutstanding'].includes(tab)" v-model="pq" prepend-inner-icon="mdi-magnify" clearable :label="$t('rep.searchProduct')" style="max-width: 300px; min-width: 220px" />
      <v-btn-toggle v-if="tab === 'stockAge' && showCost" v-model="ageMode" mandatory divided variant="outlined" density="comfortable" color="primary" class="cur-toggle" :aria-label="$t('rep.show')">
        <v-btn value="qty">{{ $t('rep.qtyMode') }}</v-btn><v-btn value="value">{{ $t('rep.valueMode') }}</v-btn>
      </v-btn-toggle>
      <v-select v-if="tab === 'sales'" v-model="group" :items="['day', 'month', 'year'].map((v) => ({ value: v, title: $t(`rep.by_${v}`) }))" :label="$t('rep.groupBy')" style="max-width: 170px" />
      <v-btn-toggle v-if="multiCur" v-model="repCur" mandatory divided variant="outlined" density="comfortable" color="primary" class="cur-toggle" :aria-label="$t('rep.showIn')">
        <v-btn v-for="c in ['THB', 'LAK', 'USD', 'THB+LAK']" :key="c" :value="c">{{ c }}</v-btn>
      </v-btn-toggle>
      <v-select v-if="tab === 'slow'" v-model="days" :items="[30, 60, 90, 180, 365].map((v) => ({ value: v, title: $t('rep.days', { n: v }) }))" :label="$t('rep.noSaleFor')" style="max-width: 200px" />
    </div>

    <v-progress-linear v-if="loading" indeterminate color="primary" class="mb-4" />
    <div v-if="loading && !data" class="rep-skel no-print" role="status" :aria-label="$t('rep.loadingTab')">
      <div class="kpis mb-4"><div v-for="i in 4" :key="i" class="card sk-kpi"><span class="sk sk-l" /><span class="sk sk-v" /><span class="sk sk-b" /></div></div>
      <div class="card sk-table"><span v-for="i in 8" :key="i" class="sk-row" /></div>
    </div>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <div v-if="data" ref="area" class="print-area">
      <div class="print-title">
        <div class="font-weight-bold d-flex align-center ga-2"><img :src="LOGO" class="print-logo" alt="" />{{ app.settings.shop_name }} — {{ tabName(tab) }}</div>
        <div v-if="current.range" class="text-caption">{{ date(from) }} – {{ date(to) }}</div>
        <div v-else-if="tab === 'dailyClose'" class="text-caption">{{ date(dcDate) }}</div>
      </div>

      <!-- ยอดขาย -->
      <v-alert v-if="multiCur && (data.missing_rate || data2?.missing_rate)" type="warning" variant="tonal" density="compact" class="mb-4">{{ $t('rep.missingRate', { n: data2?.missing_rate || data.missing_rate, c: data2 ? 'LAK' : data.currency }) }}</v-alert>
      <template v-if="tab === 'sales'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.revenue')" icon="mdi-cash-register" tone="navy" :value="m(data.total.revenue || 0)" :spark="salesChart?.spark('revenue')" :sub="dual ? ml(data2?.total?.revenue || 0) : ''"
            :progress="{ pct: null, text: $t('rep.billsAvg', { n: num(data.total.orders || 0), a: m(data.total.orders ? Math.round(data.total.revenue / data.total.orders) : 0) }) }" />
          <KpiCard :label="$t('rep.productRevenue')" icon="mdi-package-variant-closed" tone="navy" :value="m(data.total.product_revenue || 0)" :sub="dual ? ml(data2?.total?.product_revenue || 0) : ''"
            :spark="salesChart?.spark('product_revenue')" :progress="{ pct: ratio(data.total.product_revenue, data.total.revenue), text: $t('rep.ofRevenue', { p: ratio(data.total.product_revenue, data.total.revenue) }) }" />
          <KpiCard :label="$t('rep.serviceRevenue')" icon="mdi-wrench-outline" tone="violet" :value="m(data.total.service_revenue || 0)" :sub="dual ? ml(data2?.total?.service_revenue || 0) : ''"
            :spark="salesChart?.spark('service_revenue')" :progress="{ pct: ratio(data.total.service_revenue, data.total.revenue), text: $t('rep.ofRevenue', { p: ratio(data.total.service_revenue, data.total.revenue) }) }" />
          <KpiCard v-if="showCost" :label="$t('rep.grossProfit')" icon="mdi-trending-up" tone="success" value-class="text-success" :value="m(data.total.gross_profit || 0)" :sub="dual ? ml(data2?.total?.gross_profit || 0) : ''"
            :spark="salesChart?.spark('gross_profit')" :progress="{ pct: ratio(data.total.gross_profit, data.total.revenue), text: $t('rep.marginIs', { p: ratio(data.total.gross_profit, data.total.revenue) }) }" />
        </div>
        <div v-if="salesChart" class="card card-pad mb-4 no-print">
          <div class="d-flex align-center mb-3"><div class="section-title mb-0">{{ $t('rep.salesChart') }}</div><span class="ml-auto small muted">{{ repC() }}</span></div>
          <BarChart :labels="salesChart.labels" :series="salesChart.series" :fmt="m" :short="shortV" :total-label="$t('rep.revenue')" :aria-label="$t('rep.salesChart')" />
        </div>
        <div class="card">
          <v-table>
            <thead><tr><th>{{ $t('rep.period') }}</th><th class="num">{{ $t('rep.bills') }}</th><th class="num">{{ $t('rep.productRevenue') }}</th><th class="num">{{ $t('rep.serviceRevenue') }}</th><th class="num">{{ $t('rep.returns') }}</th><th class="num">{{ $t('rep.revenue') }}</th><template v-if="showCost"><th class="num">{{ $t('c.cost') }}</th><th class="num">{{ $t('rep.grossProfit') }}</th></template></tr></thead>
            <tbody>
              <tr v-if="!data.rows.length"><td :colspan="showCost ? 8 : 6" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.period">
                <td>{{ period(r.period) }}</td><td class="num">{{ r.orders }}</td><td class="num">{{ m(r.product_revenue) }}<div v-if="dual" class="lak">{{ ml(row2(r.period).product_revenue) }}</div></td><td class="num">{{ m(r.service_revenue) }}<div v-if="dual" class="lak">{{ ml(row2(r.period).service_revenue) }}</div></td>
                <td class="num muted"><template v-if="r.returns">{{ m(r.returns) }}<div v-if="dual" class="lak">{{ ml(row2(r.period).returns) }}</div></template></td><td class="num font-weight-medium">{{ m(r.revenue) }}<div v-if="dual" class="lak">{{ ml(row2(r.period).revenue) }}</div></td>
                <template v-if="showCost"><td class="num muted">{{ m(r.cost) }}<div v-if="dual" class="lak">{{ ml(row2(r.period).cost) }}</div></td><td class="num">{{ m(r.gross_profit) }}<div v-if="dual" class="lak">{{ ml(row2(r.period).gross_profit) }}</div></td></template>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- กำไร -->
      <template v-else-if="tab === 'profit'">
        <!-- 1) ตัวเลขหลัก 4 ใบ -->
        <div class="kpis kpis-4 mb-4">
          <KpiCard :label="$t('rep.revenue')" icon="mdi-cash-register" tone="navy" :value="m(data.revenue)" :sub="dual ? ml(data2?.revenue) : ''" :spark="plTrend?.col('revenue')"
            :progress="data.revenue > 0 ? { pct: productShare, text: $t('rep.prodSvcSplit', { a: productShare, b: Math.round((100 - productShare) * 10) / 10 }) } : null" />
          <KpiCard :label="$t('rep.grossProfit')" icon="mdi-chart-line" tone="navy" :value="m(data.gross_profit)" :sub="dual ? ml(data2?.gross_profit) : ''" :spark="plTrend?.col('gross_profit')"
            :value-class="data.gross_profit < 0 ? 'text-error' : ''" :progress="{ pct: ratio(data.gross_profit, data.revenue), text: $t('rep.marginIs', { p: ratio(data.gross_profit, data.revenue) }) }" />
          <KpiCard :label="$t('rep.expenses')" icon="mdi-receipt-text-minus-outline" tone="violet" :value="m(data.expenses)" :sub="dual ? ml(data2?.expenses) : ''" :spark="plTrend?.col('expenses')"
            :progress="{ pct: ratio(data.expenses, data.revenue), text: $t('rep.ofRevenue', { p: ratio(data.expenses, data.revenue) }) }" />
          <KpiCard :label="$t('rep.netProfit')" icon="mdi-finance" :tone="data.net_profit < 0 ? 'error' : 'success'" :value-class="data.net_profit < 0 ? 'text-error' : 'text-success'"
            :value="m(data.net_profit)" :sub="dual ? ml(data2?.net_profit) : ''" :spark="plTrend?.col('net_profit')"
            :progress="{ pct: ratio(data.net_profit, data.revenue), text: $t('rep.netMarginIs', { p: ratio(data.net_profit, data.revenue) }) }" />
        </div>

        <!-- 2) ขายได้ 100 เงินไปไหนบ้าง -->
        <div class="card card-pad mb-4 no-print">
          <div class="d-flex align-center mb-3"><div class="section-title mb-0">{{ $t('rep.bd.title') }}</div><span class="ml-auto small muted">{{ repC() }}</span></div>
          <ProfitBreakdown v-if="data.revenue || plOther || data.expenses" :revenue="data.revenue" :cost="data.cost" :expenses="data.expenses" :other="plOther" :net="data.net_profit" :fmt="m" :sym="SYMBOL[repC()] || ''" />
          <div v-else class="text-center muted py-6">{{ $t('rep.noData') }}</div>
        </div>

        <!-- 3) แนวโน้มรายรับและกำไร -->
        <div v-if="plTrend && (data.revenue || data.expenses)" class="card card-pad mb-4 no-print">
          <div class="d-flex align-center flex-wrap ga-2 mb-1"><div class="section-title mb-0">{{ $t('rep.trend') }}</div><span class="ml-auto small muted">{{ $t(`rep.by_${plTrend.group}`) }} · {{ repC() }}</span></div>
          <div class="small muted mb-4">{{ $t('rep.trendHint') }}</div>
          <TrendChart :labels="plTrend.labels" :fmt="m" :short="shortV" :aria-label="$t('rep.trend')"
            :bar="{ label: $t('rep.revenue'), color: 'var(--c-navy)', values: plTrend.col('revenue') }"
            :extra="[{ key: 'exp', label: $t('rep.expenses'), values: plTrend.col('expenses') }]"
            :lines="[{ key: 'gp', label: $t('rep.grossProfit'), color: 'var(--c-warning)', values: plTrend.col('gross_profit') }, { key: 'np', label: $t('rep.netProfit'), color: 'var(--c-success)', values: plTrend.col('net_profit') }]" />
        </div>

        <!-- 4) งบ (พิมพ์/Excel ใช้ส่วนนี้) + ค่าใช้จ่ายแยกประเภท -->
        <div class="pl-grid">
        <div>
        <div class="card card-pad pl x-rows" :class="{ dual }">
          <div v-if="dual" class="row head"><span /><span class="num">THB</span><span class="num">LAK</span></div>
          <div class="row"><span>{{ $t('rep.revenue') }}</span><span class="num">{{ m(data.revenue) }}</span><span v-if="dual" class="num">{{ ml(data2?.revenue) }}</span></div>
          <div class="row"><span>{{ $t('rep.cogs') }}</span><span class="num">−{{ m(data.cost) }}</span><span v-if="dual" class="num">−{{ ml(data2?.cost) }}</span></div>
          <div class="row strong"><span>{{ $t('rep.grossProfit') }}</span><span class="num">{{ m(data.gross_profit) }}</span><span v-if="dual" class="num">{{ ml(data2?.gross_profit) }}</span></div>
          <div class="row sub"><span>{{ $t('rep.productProfit') }}</span><span class="num">{{ m(data.product_profit) }}</span><span v-if="dual" class="num">{{ ml(data2?.product_profit) }}</span></div>
          <div class="row sub"><span>{{ $t('rep.serviceProfit') }}</span><span class="num">{{ m(data.service_profit) }}</span><span v-if="dual" class="num">{{ ml(data2?.service_profit) }}</span></div>
          <div class="row"><span>{{ $t('rep.otherIncome') }}</span><span class="num">{{ m(data.other_income) }}</span><span v-if="dual" class="num">{{ ml(data2?.other_income) }}</span></div>
          <div v-for="e in data.entries.filter((x) => x.kind === 'income')" :key="`i${e.category_id}`" class="row sub"><span>{{ locName(e, locale) }}</span><span class="num">{{ m(e.amount_thb) }}</span><span v-if="dual" class="num">{{ ml(ent2(e).amount_thb) }}</span></div>
          <div v-if="data.forfeited_deposits" class="row"><span>{{ $t('rep.forfeited') }} <span class="muted small">({{ data.forfeited_bills }})</span></span><span class="num">{{ m(data.forfeited_deposits) }}</span><span v-if="dual" class="num">{{ ml(data2?.forfeited_deposits) }}</span></div>
          <div class="row"><span>{{ $t('rep.expenses') }}</span><span class="num">−{{ m(data.expenses) }}</span><span v-if="dual" class="num">−{{ ml(data2?.expenses) }}</span></div>
          <div v-for="e in data.entries.filter((x) => x.kind === 'expense')" :key="`e${e.category_id}`" class="row sub"><span>{{ locName(e, locale) }}</span><span class="num">{{ m(e.amount_thb) }}</span><span v-if="dual" class="num">{{ ml(ent2(e).amount_thb) }}</span></div>
          <div class="row total" :class="data.net_profit < 0 ? 'text-error' : 'text-success'"><span>{{ $t('rep.netProfit') }}</span><span class="num">{{ m(data.net_profit) }}</span><span v-if="dual" class="num">{{ ml(data2?.net_profit) }}</span></div>
        </div>
        </div>
        <div class="pl-side">
          <div class="card card-pad no-print">
            <div class="section-title mb-3">{{ $t('rep.expByCat') }}</div>
            <HBars :rows="expenseBars" :limit="12" tone="violet" :empty-text="$t('rep.noData')" />
          </div>
          <!-- รายรับ/ค่าใช้จ่ายตามสกุลที่จ่ายจริง เช่น ค่าแรงเป็นกีบ (กฎ E6) -->
          <div v-if="data.by_currency?.length" class="card card-pad pl mt-4 x-rows">
            <div class="kpi-label x-title mb-2">{{ $t('rep.paidIn') }}</div>
            <div v-for="r in data.by_currency" :key="r.kind + r.currency" class="row">
              <span>{{ $t(`fin.${r.kind}`) }} · {{ r.currency }}</span>
              <span class="num">{{ cur(r.amount, r.currency) }} <span v-if="r.currency !== 'THB'" class="muted text-caption">≈ ฿{{ thb(r.amount_thb) }}</span></span>
            </div>
          </div>
        </div>
        </div>
      </template>

      <!-- ขายดี -->
      <template v-else-if="tab === 'top'">
      <div v-if="data.rows.length" class="card card-pad mb-4 no-print">
        <div class="d-flex align-center flex-wrap ga-2 mb-4">
          <div class="section-title mb-0">{{ $t('rep.top10') }}</div>
          <v-btn-toggle v-model="topBy" mandatory divided variant="outlined" density="compact" color="primary" class="ml-auto">
            <v-btn value="revenue">{{ $t('rep.byValue') }}</v-btn><v-btn value="qty">{{ $t('rep.byQty') }}</v-btn>
          </v-btn-toggle>
        </div>
        <HBars :rows="topBars" rank />
      </div>
      <div class="card">
        <v-table>
          <thead><tr><th>#</th><th>SKU</th><th>{{ $t('c.item') }}</th><th class="num">{{ $t('rep.qtySold') }}</th><th class="num">{{ $t('rep.revenue') }}</th><th v-if="showCost" class="num">{{ $t('rep.grossProfit') }}</th></tr></thead>
          <tbody>
            <tr v-if="!data.rows.length"><td colspan="6" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
            <tr v-for="(r, k) in data.rows" :key="r.product_id"><td class="muted">{{ k + 1 }}</td><td class="sku">{{ r.sku }}</td><td>{{ r.name }}</td><td class="num font-weight-medium">{{ num(r.qty) }}</td><td class="num">{{ thb(r.revenue) }}</td><td v-if="showCost" class="num">{{ thb(r.profit) }}</td></tr>
          </tbody>
        </v-table>
      </div>
      </template>

      <!-- ยอดขายแยกกลุ่ม: หมวด / ยี่ห้อ / ลูกค้า (ยอดรวมตรงกับรายงานยอดขาย) -->
      <template v-else-if="tab === 'breakdown'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.revenue')" icon="mdi-cash-register" tone="navy" :value="m(data.total.revenue)" :sub="dual ? ml(data2?.total?.revenue || 0) : ''"
            :progress="{ pct: null, text: $t('rep.groupsN', { n: data.rows.length }) }" />
          <KpiCard :label="$t('rep.qtySold')" icon="mdi-package-variant-closed" tone="violet" :value="num(data.total.qty)" />
          <template v-if="showCost">
            <KpiCard :label="$t('rep.grossProfit')" icon="mdi-trending-up" tone="success" value-class="text-success" :value="m(data.total.profit)" :sub="dual ? ml(data2?.total?.profit || 0) : ''"
              :progress="{ pct: (data.total.margin_bp || 0) / 100, text: $t('rep.marginIs', { p: ((data.total.margin_bp || 0) / 100).toFixed(1) }) }" />
          </template>
        </div>
        <div v-if="data.rows.length" class="card card-pad mb-4 no-print">
          <div class="section-title">{{ $t('rep.groupShare') }}</div>
          <HBars :rows="groupBars" rank />
        </div>
        <div class="card">
          <v-table>
            <thead>
              <tr>
                <th>{{ $t(by === 'line' ? 'rep.byLine' : by === 'category' ? 'rep.byCategory' : by === 'brand' ? 'rep.byBrand' : 'rep.byCustomer') }}</th>
                <th class="num">{{ $t('rep.bills') }}</th><th class="num">{{ $t('rep.qtySold') }}</th><th class="num">{{ $t('rep.returns') }}</th>
                <th class="num">{{ $t('rep.revenue') }}</th><th class="num">{{ $t('rep.share') }}</th>
                <template v-if="showCost"><th class="num">{{ $t('c.cost') }}</th><th class="num">{{ $t('rep.grossProfit') }}</th><th class="num">{{ $t('rep.margin') }}</th></template>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td :colspan="showCost ? 9 : 6" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.key">
                <td :class="{ muted: r.key <= 0 }">{{ grpName(r) }}<div v-if="by === 'customer' && r.phone" class="small muted">{{ r.phone }}</div></td>
                <td class="num">{{ r.orders }}</td><td class="num">{{ r.key === -1 ? '' : num(r.qty) }}</td>
                <td class="num muted"><template v-if="r.returns">{{ m(r.returns) }}<div v-if="dual" class="lak">{{ ml(grp2(r).returns) }}</div></template></td>
                <td class="num font-weight-medium">{{ m(r.revenue) }}<div v-if="dual" class="lak">{{ ml(grp2(r).revenue) }}</div></td>
                <td class="num muted">{{ share(r) }}</td>
                <template v-if="showCost">
                  <td class="num muted">{{ m(r.cost) }}<div v-if="dual" class="lak">{{ ml(grp2(r).cost) }}</div></td>
                  <td class="num" :class="{ 'text-error': r.profit < 0 }">{{ m(r.profit) }}<div v-if="dual" class="lak">{{ ml(grp2(r).profit) }}</div></td>
                  <td class="num">{{ pct(r.margin_bp) }}</td>
                </template>
              </tr>
            </tbody>
            <tfoot v-if="data.rows.length">
              <tr class="foot">
                <td>{{ $t('c.total') }}</td><td /><td class="num">{{ num(data.total.qty) }}</td>
                <td class="num muted"><template v-if="data.total.returns">{{ m(data.total.returns) }}<div v-if="dual" class="lak">{{ ml(data2?.total?.returns) }}</div></template></td>
                <td class="num">{{ m(data.total.revenue) }}<div v-if="dual" class="lak">{{ ml(data2?.total?.revenue) }}</div></td><td class="num">100%</td>
                <template v-if="showCost">
                  <td class="num">{{ m(data.total.cost) }}<div v-if="dual" class="lak">{{ ml(data2?.total?.cost) }}</div></td>
                  <td class="num">{{ m(data.total.profit) }}<div v-if="dual" class="lak">{{ ml(data2?.total?.profit) }}</div></td>
                  <td class="num">{{ pct(data.total.margin_bp) }}</td>
                </template>
              </tr>
            </tfoot>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- อายุลูกหนี้ -->
      <template v-else-if="tab === 'aging'">
        <div class="card card-pad mb-4">
          <div class="d-flex align-center mb-3"><div class="section-title mb-0">{{ $t('rep.agingMix') }}</div><span class="ml-auto num font-weight-bold">{{ baht(data.total.total) }}</span></div>
          <StackBar :segments="agingSegments" :empty-text="$t('rep.noDebt')" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.agingHint') }}</div>
        <div class="card mb-4">
          <v-table>
            <thead>
              <tr>
                <th>{{ $t('c.customer') }}</th><th class="num">{{ $t('rep.bills') }}</th><th class="num">{{ $t('rep.oldest') }}</th>
                <th v-for="b in data.buckets" :key="b" class="num">{{ $t(`rep.b.${b}`) }}</th><th class="num">{{ $t('c.total') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td :colspan="data.buckets.length + 4" class="text-center muted py-8">{{ $t('rep.noDebt') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.customer_id || 0">
                <td>
                  <router-link v-if="r.customer_id" :to="`/customers/${r.customer_id}`" class="link">{{ [r.code, r.name].filter(Boolean).join(' · ') }}</router-link>
                  <span v-else class="muted">{{ $t('c.walkIn') }}</span>
                  <div v-if="r.phone" class="small muted">{{ r.phone }}</div>
                </td>
                <td class="num">{{ r.bills }}</td>
                <td class="num" :class="{ 'text-error': r.oldest_days > 60, 'text-warning': r.oldest_days > 0 && r.oldest_days <= 60 }">{{ r.oldest_days > 0 ? $t('rep.days', { n: r.oldest_days }) : '' }}</td>
                <td v-for="b in data.buckets" :key="b" class="num" :class="{ muted: !r[b] }">{{ r[b] ? thb(r[b]) : '' }}</td>
                <td class="num font-weight-medium">{{ thb(r.total) }}</td>
              </tr>
            </tbody>
            <tfoot v-if="data.rows.length">
              <tr class="foot"><td>{{ $t('c.total') }}</td><td /><td /><td v-for="b in data.buckets" :key="b" class="num">{{ data.total[b] ? thb(data.total[b]) : '' }}</td><td class="num">{{ thb(data.total.total) }}</td></tr>
            </tfoot>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
        <div v-if="data.bills.length" class="card">
          <div class="card-pad section-title mb-0">{{ $t('rep.overdueBills') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('c.docNo') }}</th><th>{{ $t('c.customer') }}</th><th>{{ $t('c.date') }}</th><th>{{ $t('sale.dueDate') }}</th><th class="num">{{ $t('rep.daysLate') }}</th><th class="num">{{ $t('c.balance') }}</th></tr></thead>
            <tbody>
              <tr v-for="b in lim('bills', data.bills)" :key="b.id">
                <td><router-link :to="`/orders/${b.id}`" class="link">{{ b.number }}</router-link></td>
                <td>{{ custName(b.customer_id) }}</td><td>{{ date(b.order_date) }}</td><td>{{ date(b.due_date) }}</td>
                <td class="num" :class="{ 'text-error': b.days_overdue > 60, 'text-warning': b.days_overdue > 0 && b.days_overdue <= 60 }">{{ b.days_overdue || '' }}</td>
                <td class="num font-weight-medium">{{ thb(b.balance_thb) }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('bills', data.bills)" :total="(data.bills || []).length" :step="PAGE" @more="lims['bills'] = cap('bills') + PAGE" @all="lims['bills'] = 1e9" />
        </div>
      </template>

      <!-- พนักงาน -->
      <div v-else-if="tab === 'staff'" class="two">
        <div class="card">
          <div class="card-pad section-title mb-0">{{ $t('rep.salespersons') }}</div>
          <div v-if="data.salespersons.length" class="px-4 pb-4 no-print"><HBars :rows="data.salespersons.map((r) => ({ key: r.user_id, label: r.full_name, sub: $t('rep.billsN', { n: r.orders }), value: r.revenue, text: baht(r.revenue) }))" /></div>
          <v-table>
            <thead><tr><th>{{ $t('c.name') }}</th><th class="num">{{ $t('rep.bills') }}</th><th class="num">{{ $t('rep.revenue') }}</th><th v-if="showCost" class="num">{{ $t('rep.grossProfit') }}</th></tr></thead>
            <tbody>
              <tr v-if="!data.salespersons.length"><td colspan="4" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in data.salespersons" :key="r.user_id"><td>{{ r.full_name }}</td><td class="num">{{ r.orders }}</td><td class="num font-weight-medium">{{ thb(r.revenue) }}</td><td v-if="showCost" class="num">{{ thb(r.profit) }}</td></tr>
            </tbody>
          </v-table>
        </div>
        <div class="card">
          <div class="card-pad section-title mb-0">{{ $t('rep.technicians') }}</div>
          <div v-if="data.technicians.length" class="px-4 pb-4 no-print"><HBars tone="violet" :rows="data.technicians.map((r) => ({ key: r.user_id, label: r.full_name, sub: $t('rep.jobsN', { n: r.jobs }), value: r.service_revenue, text: baht(r.service_revenue) }))" /></div>
          <v-table>
            <thead><tr><th>{{ $t('c.name') }}</th><th class="num">{{ $t('rep.jobsDone') }}</th><th class="num">{{ $t('rep.serviceRevenue') }}</th></tr></thead>
            <tbody>
              <tr v-if="!data.technicians.length"><td colspan="3" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in data.technicians" :key="r.user_id"><td>{{ r.full_name }}</td><td class="num">{{ r.jobs }}</td><td class="num font-weight-medium">{{ thb(r.service_revenue) }}</td></tr>
            </tbody>
          </v-table>
        </div>
      </div>

      <!-- ค่าคอมช่าง (R-4): ค่าแรงหลังส่วนลดที่ส่งมอบในช่วง × สัดส่วนในงาน × % ของช่าง -->
      <template v-else-if="tab === 'commission'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.labour')" icon="mdi-account-wrench-outline" tone="violet" :value="baht(data.labour)" :progress="{ pct: null, text: $t('rep.labourHint') }" />
          <KpiCard :label="$t('rep.commissionTotal')" icon="mdi-hand-coin-outline" tone="primary" :value="baht(data.total.commission)" :progress="{ pct: null, text: $t('rep.techN', { n: data.rows.length }) }" />
          <KpiCard v-if="data.unassigned" :label="$t('rep.noTechLabour')" icon="mdi-account-question-outline" tone="navy" :value="baht(data.unassigned)" :progress="{ pct: null, text: $t('rep.unassignedHint') }" />
        </div>
        <div class="small muted mb-3">{{ $t('rep.commissionHint') }}</div>
        <div class="card">
          <v-table>
            <thead>
              <tr><th>{{ $t('rep.technician') }}</th><th class="num">{{ $t('rep.jobsCount') }}</th><th class="num">{{ $t('rep.base') }}</th><th class="num">{{ $t('rep.rate') }}</th><th class="num">{{ $t('rep.commission') }}</th></tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="5" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <template v-for="r in lim('rows', data.rows)" :key="r.user_id">
                <tr>
                  <td class="font-weight-medium">{{ r.full_name }}</td><td class="num">{{ r.job_count }}</td><td class="num">{{ thb(r.base) }}</td>
                  <td class="num" :class="{ muted: !r.commission_bp }">{{ r.commission_bp ? pct(r.commission_bp) : $t('rep.rateNotSet') }}</td>
                  <td class="num font-weight-medium">{{ thb(r.commission) }}</td>
                </tr>
                <tr v-for="x in r.jobs" :key="`${r.user_id}-${x.job_id}`" class="sub-row">
                  <td class="small muted pl-8">
                    <router-link :to="x.job_type === 'repair' ? `/repairs/${x.job_id}` : `/jobs/${x.job_id}`" class="link">{{ x.number }}</router-link>
                    · {{ x.order_no }} · {{ date(x.date) }}
                  </td>
                  <td class="num small muted">{{ pct(x.share_bp) }}<span v-if="!x.custom && x.share_bp < 10000"> ({{ $t('rep.equal') }})</span></td>
                  <td class="num small muted">{{ thb(x.base) }}</td>
                  <td class="num small muted" colspan="2">{{ $t('rep.ofLabour', { v: thb(x.labour) }) }}</td>
                </tr>
              </template>
            </tbody>
            <tfoot v-if="data.rows.length">
              <tr class="foot"><td>{{ $t('c.total') }}</td><td /><td class="num">{{ thb(data.total.base) }}</td><td /><td class="num">{{ thb(data.total.commission) }}</td></tr>
            </tfoot>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- งานซ่อม (R-4): งานค้างตามขั้น + เคลมประกัน (ซ่อมซ้ำ) -->
      <template v-else-if="tab === 'repairs'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.openJobs')" icon="mdi-car-wrench" tone="navy" :value="num(data.open.length)" :progress="{ pct: null, text: $t('rep.openApproved', { v: baht(data.steps.reduce((a, s) => a + s.approved, 0)) }) }" />
          <KpiCard :label="$t('rep.deliveredJobs')" icon="mdi-car-arrow-right" tone="success" :value="num(data.delivered)" />
          <KpiCard :label="$t('rep.claimJobs')" icon="mdi-shield-refresh-outline" tone="violet" :value="num(data.claim_jobs)"
            :progress="{ pct: data.repeat_bp == null ? null : data.repeat_bp / 100, text: data.repeat_bp == null ? $t('rep.noDelivered') : $t('rep.repeatRate', { p: pct(data.repeat_bp) }) }" />
          <KpiCard v-if="data.returned" :label="$t('rep.returnedJobs')" icon="mdi-car-arrow-left" tone="primary" :value="num(data.returned.total)"
            :progress="{ pct: null, text: Object.entries(data.returned.by_reason).map(([k, n]) => `${$t(`ret.reason.${k}`)} ${n}`).join(' · ') || $t('rep.noReturned') }" />
        </div>
        <div class="card mb-4">
          <div class="card-pad section-title mb-0">{{ $t('rep.byStep') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('c.status') }}</th><th class="num">{{ $t('rep.jobsCount') }}</th><th class="num">{{ $t('rep.approvedValue') }}</th><th class="num">{{ $t('rep.oldest') }}</th></tr></thead>
            <tbody>
              <tr v-for="s in data.steps" :key="s.status">
                <td>{{ $t(`rp.st.${s.status}`) }}</td><td class="num" :class="{ muted: !s.jobs }">{{ s.jobs }}</td>
                <td class="num" :class="{ muted: !s.approved }">{{ s.approved ? thb(s.approved) : '' }}</td>
                <td class="num" :class="{ 'text-warning': s.oldest_days > 3 }">{{ s.oldest_days != null ? $t('rep.days', { n: s.oldest_days }) : '' }}</td>
              </tr>
            </tbody>
          </v-table>
        </div>
        <div class="card mb-4">
          <div class="card-pad section-title mb-0">{{ $t('rep.openList') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('c.docNo') }}</th><th>{{ $t('veh.plate') }}</th><th>{{ $t('c.customer') }}</th><th>{{ $t('c.status') }}</th><th class="num">{{ $t('rep.inShop') }}</th><th class="num">{{ $t('rep.approvedValue') }}</th></tr></thead>
            <tbody>
              <tr v-if="!data.open.length"><td colspan="6" class="text-center muted py-8">{{ $t('rep.noOpenJobs') }}</td></tr>
              <tr v-for="x in lim('open', data.open)" :key="x.id">
                <td><router-link :to="`/repairs/${x.id}`" class="link">{{ x.number }}</router-link></td><td>{{ x.plate || '–' }}</td><td>{{ x.customer || '–' }}</td>
                <td>{{ $t(`rp.st.${x.repair_status}`) }}</td>
                <td class="num" :class="{ 'text-warning': x.days > 3 }">{{ $t('rep.days', { n: x.days }) }}</td>
                <td class="num">{{ x.approved ? thb(x.approved) : '' }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('open', data.open)" :total="(data.open || []).length" :step="PAGE" @more="lims['open'] = cap('open') + PAGE" @all="lims['open'] = 1e9" />
        </div>
        <div v-if="data.returned?.rows.length" class="card mb-4">
          <div class="card-pad section-title mb-0">{{ $t('rep.returnedList') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('c.date') }}</th><th>{{ $t('c.docNo') }}</th><th>{{ $t('veh.plate') }}</th><th>{{ $t('c.customer') }}</th><th>{{ $t('ret.reasonLabel') }}</th><th>{{ $t('ret.by') }}</th></tr></thead>
            <tbody>
              <tr v-for="x in lim('returned', data.returned.rows)" :key="x.id">
                <td>{{ date(x.returned_at) }}</td>
                <td><router-link :to="`/repairs/${x.id}`" class="link">{{ x.number }}</router-link></td>
                <td>{{ x.plate || '–' }}</td><td>{{ x.customer || '–' }}</td>
                <td>{{ $t(`ret.reason.${x.return_reason}`) }}<div v-if="x.return_note" class="small muted">{{ x.return_note }}</div></td>
                <td>{{ x.returned_by || '–' }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('returned', data.returned.rows)" :total="(data.returned.rows || []).length" :step="PAGE" @more="lims['returned'] = cap('returned') + PAGE" @all="lims['returned'] = 1e9" />
        </div>
        <div class="card">
          <div class="card-pad section-title mb-0">{{ $t('rep.claims') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('c.date') }}</th><th>{{ $t('c.docNo') }}</th><th>{{ $t('veh.plate') }}</th><th>{{ $t('rep.claimItem') }}</th><th>{{ $t('rep.fromJob') }}</th><th class="num">{{ $t('rep.afterWork') }}</th></tr></thead>
            <tbody>
              <tr v-if="!data.claims.length"><td colspan="6" class="text-center muted py-8">{{ $t('rep.noClaims') }}</td></tr>
              <tr v-for="x in lim('claims', data.claims)" :key="x.id">
                <td>{{ date(x.created_at) }}</td>
                <td><router-link :to="`/repairs/${x.job_id}`" class="link">{{ x.number }}</router-link></td>
                <td>{{ x.plate || '–' }}</td>
                <td>{{ x.description }}<div class="small muted">{{ x.warranty }}</div></td>
                <td><router-link v-if="x.origin_job_id" :to="`/repairs/${x.origin_job_id}`" class="link">{{ x.origin_number }}</router-link></td>
                <td class="num small">
                  <span v-if="x.days_after != null">{{ $t('rep.days', { n: x.days_after }) }}</span>
                  <span v-if="x.km_after != null"> · {{ num(x.km_after) }} km</span>
                </td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('claims', data.claims)" :total="(data.claims || []).length" :step="PAGE" @more="lims['claims'] = cap('claims') + PAGE" @all="lims['claims'] = 1e9" />
        </div>
      </template>

      <!-- stock / ใกล้หมด / ค้าง -->
      <template v-else-if="['stock', 'low', 'slow'].includes(tab)">
        <template v-if="tab === 'stock'">
          <div class="kpis mb-4">
            <KpiCard :label="$t('rep.itemsInStock')" icon="mdi-tag-multiple-outline" tone="navy" :value="num(data.rows.length)" />
            <KpiCard :label="$t('rep.totalQty')" icon="mdi-package-variant-closed" tone="violet" :value="num(data.total_qty)" />
            <KpiCard v-if="showCost" :label="$t('stock.value')" icon="mdi-warehouse" tone="primary" :value="baht(data.total_value_thb)"
              :progress="{ pct: null, text: $t('rep.atCost') }" />
          </div>
          <div v-if="data.rows.length" class="card card-pad mb-4 no-print">
            <div class="section-title">{{ $t(showCost ? 'rep.topValue' : 'rep.topQty') }}</div>
            <HBars :rows="stockBars" rank tone="primary" />
          </div>
        </template>
        <div v-else-if="tab === 'low'" class="kpis mb-4">
          <KpiCard :label="$t('stock.out')" icon="mdi-close-circle-outline" tone="error" :value-class="lowCounts.out ? 'text-error' : ''" :value="num(lowCounts.out)"
            :progress="{ pct: ratio(lowCounts.out, lowCounts.all), tone: 'error', text: $t('rep.outHint') }" />
          <KpiCard :label="$t('stock.low')" icon="mdi-alert-outline" tone="warning" :value="num(lowCounts.low)"
            :progress="{ pct: ratio(lowCounts.low, lowCounts.all), tone: 'warning', text: $t('rep.lowHint') }" />
        </div>
        <div v-else-if="tab === 'slow'" class="kpis mb-4">
          <KpiCard :label="$t('rep.slowItems')" icon="mdi-timer-sand" tone="warning" :value="num(data.rows.length)" :progress="{ pct: null, text: $t('rep.days', { n: days }) }" />
          <KpiCard :label="$t('rep.totalQty')" icon="mdi-package-variant-closed" tone="navy" :value="num(data.rows.reduce((a, r) => a + r.qty, 0))" />
          <KpiCard v-if="showCost" :label="$t('rep.stuckValue')" icon="mdi-cash-lock" tone="error" :value="baht(data.rows.reduce((a, r) => a + r.value_thb, 0))" />
          <KpiCard :label="$t('rep.neverSold')" icon="mdi-cart-off" tone="violet" :value="num(data.rows.filter((r) => !r.last_sold_at).length)" />
        </div>
        <div class="card">
          <v-table>
            <thead>
              <tr>
                <th>SKU</th><th>{{ $t('c.item') }}</th><th class="num">{{ $t('stock.onHand') }}</th>
                <th v-if="tab !== 'slow'" class="num">{{ $t('prod.minStock') }}</th>
                <th v-if="tab === 'slow'">{{ $t('rep.lastSold') }}</th>
                <th v-if="showCost" class="num">{{ $t('stock.value') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="5" class="text-center muted py-8">{{ $t(tab === 'low' ? 'rep.noLow' : 'rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.product_id">
                <td class="sku">{{ r.sku }}</td><td>{{ r.name }}</td><td class="num font-weight-medium" :class="{ 'text-error': r.stock_status === 'out', 'text-warning': r.stock_status === 'low' }">{{ num(r.qty) }}<span v-if="r.stock_status === 'out'" class="small"> · {{ $t('stock.out') }}</span></td>
                <td v-if="tab !== 'slow'" class="num muted">{{ r.min_stock }}</td>
                <td v-if="tab === 'slow'">{{ r.last_sold_at ? dateTime(r.last_sold_at) : $t('rep.neverSold') }}</td>
                <td v-if="showCost" class="num">{{ thb(r.value_thb) }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- กำไรต่อบิล -->
      <template v-else-if="tab === 'billProfit'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.bills')" icon="mdi-receipt-text-outline" tone="navy" :value="num(data.total.bills)"
            :progress="{ pct: null, text: $t('rep.avgBill', { a: baht(data.total.bills ? Math.round(data.total.revenue / data.total.bills) : 0) }) }" />
          <KpiCard :label="$t('rep.revenue')" icon="mdi-cash-register" tone="navy" :value="baht(data.total.revenue)" />
          <KpiCard :label="$t('rep.grossProfit')" icon="mdi-trending-up" tone="success" value-class="text-success" :value="baht(data.total.profit)"
            :progress="{ pct: (data.total.margin_bp || 0) / 100, text: $t('rep.marginIs', { p: ((data.total.margin_bp || 0) / 100).toFixed(1) }) }" />
          <KpiCard :label="$t('rep.lossBills')" icon="mdi-alert-circle-outline" :tone="data.total.loss_bills ? 'error' : 'success'" :value-class="data.total.loss_bills ? 'text-error' : ''" :value="num(data.total.loss_bills)"
            :progress="{ pct: ratio(data.total.loss_bills, data.total.bills), tone: 'error', text: $t('rep.ofBills', { p: ratio(data.total.loss_bills, data.total.bills) }) }" />
        </div>
        <div v-if="data.rows.length" class="card card-pad mb-4 no-print">
          <div class="section-title mb-1">{{ $t('rep.marginBands') }}</div>
          <div class="small muted mb-4">{{ $t('rep.marginBandsHint') }}</div>
          <HBars :rows="marginBands" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.billProfitHint') }}</div>
        <div class="card">
          <v-table>
            <thead>
              <tr>
                <th>{{ $t('c.docNo') }}</th><th>{{ $t('c.date') }}</th><th>{{ $t('c.customer') }}</th><th>{{ $t('sale.salesperson') }}</th>
                <th class="num">{{ $t('rep.revenue') }}</th><th class="num">{{ $t('c.cost') }}</th><th class="num">{{ $t('rep.grossProfit') }}</th><th class="num">{{ $t('rep.margin') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="8" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.id">
                <td><router-link :to="`/orders/${r.id}`" class="link">{{ r.number }}</router-link></td>
                <td>{{ date(r.order_date) }}</td><td>{{ r.customer_name || $t('c.walkIn') }}</td><td>{{ r.salesperson || '–' }}</td>
                <td class="num">{{ thb(r.revenue) }}</td><td class="num">{{ thb(r.cost) }}</td>
                <td class="num font-weight-medium" :class="{ 'text-error': r.profit < 0 }">{{ thb(r.profit) }}</td>
                <td class="num" :class="{ 'text-error': r.margin_bp !== null && r.margin_bp < 0, 'text-warning': r.margin_bp !== null && r.margin_bp >= 0 && r.margin_bp < 1000 }">{{ pct(r.margin_bp) }}</td>
              </tr>
            </tbody>
            <tfoot v-if="data.rows.length">
              <tr class="foot"><td>{{ $t('c.total') }}</td><td /><td /><td /><td class="num">{{ thb(data.total.revenue) }}</td><td class="num">{{ thb(data.total.cost) }}</td><td class="num">{{ thb(data.total.profit) }}</td><td class="num">{{ pct(data.total.margin_bp) }}</td></tr>
            </tfoot>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- สรุปส่วนลด -->
      <template v-else-if="tab === 'discounts'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.totalDiscount')" icon="mdi-tag-outline" tone="warning" :value="baht(data.total.discount)"
            :progress="{ pct: (data.total.discount_bp || 0) / 100, text: $t('rep.discountOfGross', { p: ((data.total.discount_bp || 0) / 100).toFixed(1) }) }" />
          <KpiCard :label="$t('rep.lineDiscount')" icon="mdi-format-list-bulleted" tone="navy" :value="baht(data.total.line_discount)"
            :progress="{ pct: ratio(data.total.line_discount, data.total.discount), text: $t('rep.ofDiscount', { p: ratio(data.total.line_discount, data.total.discount) }) }" />
          <KpiCard :label="$t('rep.billDiscount')" icon="mdi-receipt-text-outline" tone="violet" :value="baht(data.total.bill_discount)"
            :progress="{ pct: ratio(data.total.bill_discount, data.total.discount), text: $t('rep.ofDiscount', { p: ratio(data.total.bill_discount, data.total.discount) }) }" />
          <KpiCard :label="$t('rep.discountedBills')" icon="mdi-percent-outline" tone="primary" :value="`${num(data.total.discounted_bills)} / ${num(data.total.bills)}`"
            :progress="{ pct: ratio(data.total.discounted_bills, data.total.bills), text: $t('rep.ofBills', { p: ratio(data.total.discounted_bills, data.total.bills) }) }" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.discountHint') }}</div>
        <div class="card mb-4">
          <div class="card-pad section-title mb-0">{{ $t('rep.salespersons') }}</div>
          <div v-if="data.by_salesperson.some((r) => r.discount)" class="px-4 pb-4 no-print"><HBars tone="warning" :rows="[...data.by_salesperson].sort((a, b) => b.discount - a.discount).map((r) => ({ key: r.salesperson || '-', label: r.salesperson || $t('rep.notSet'), sub: pct(r.discount_bp), value: r.discount, text: baht(r.discount) }))" /></div>
          <v-table>
            <thead><tr><th>{{ $t('sale.salesperson') }}</th><th class="num">{{ $t('rep.bills') }}</th><th class="num">{{ $t('rep.discountedBills') }}</th><th class="num">{{ $t('rep.gross') }}</th><th class="num">{{ $t('rep.totalDiscount') }}</th><th class="num">{{ $t('rep.discountRate') }}</th></tr></thead>
            <tbody>
              <tr v-if="!data.by_salesperson.length"><td colspan="6" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in data.by_salesperson" :key="r.salesperson || '-'">
                <td>{{ r.salesperson || $t('rep.notSet') }}</td><td class="num">{{ num(r.bills) }}</td><td class="num">{{ num(r.discounted_bills) }}</td>
                <td class="num">{{ thb(r.gross) }}</td><td class="num font-weight-medium">{{ thb(r.discount) }}</td><td class="num">{{ pct(r.discount_bp) }}</td>
              </tr>
            </tbody>
          </v-table>
        </div>
        <div class="card">
          <div class="card-pad section-title mb-0">{{ $t('rep.discountedBills') }}</div>
          <v-table>
            <thead>
              <tr>
                <th>{{ $t('c.docNo') }}</th><th>{{ $t('c.date') }}</th><th>{{ $t('c.customer') }}</th><th>{{ $t('sale.salesperson') }}</th>
                <th class="num">{{ $t('rep.gross') }}</th><th class="num">{{ $t('rep.lineDiscount') }}</th><th class="num">{{ $t('rep.billDiscount') }}</th><th class="num">{{ $t('rep.totalDiscount') }}</th><th class="num">{{ $t('rep.discountRate') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="9" class="text-center muted py-8">{{ $t('rep.noDiscount') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.id">
                <td><router-link :to="`/orders/${r.id}`" class="link">{{ r.number }}</router-link></td>
                <td>{{ date(r.order_date) }}</td><td>{{ r.customer_name || $t('c.walkIn') }}</td><td>{{ r.salesperson || '–' }}</td>
                <td class="num">{{ thb(r.gross) }}</td><td class="num">{{ r.line_discount ? thb(r.line_discount) : '' }}</td><td class="num">{{ r.bill_discount ? thb(r.bill_discount) : '' }}</td>
                <td class="num font-weight-medium">{{ thb(r.discount) }}</td><td class="num">{{ pct(r.discount_bp) }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- อะไหล่ที่ใช้ในงาน -->
      <template v-else-if="tab === 'jobParts'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.jobs')" icon="mdi-wrench-outline" tone="violet" :value="num(data.total.jobs)" />
          <KpiCard :label="$t('rep.totalQty')" icon="mdi-package-variant-closed" tone="navy" :value="num(data.total.qty)" :progress="{ pct: null, text: $t('rep.itemsN', { n: data.by_product.length }) }" />
          <KpiCard :label="$t('rep.revenue')" icon="mdi-cash-register" tone="navy" :value="baht(data.total.revenue)" />
          <KpiCard v-if="showCost" :label="$t('rep.grossProfit')" icon="mdi-trending-up" tone="success" value-class="text-success" :value="baht(data.total.profit)"
            :progress="{ pct: ratio(data.total.profit, data.total.revenue), text: $t('rep.marginIs', { p: ratio(data.total.profit, data.total.revenue) }) }" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.jobPartsHint') }}</div>
        <div class="card mb-4">
          <div class="card-pad section-title mb-0">{{ $t('rep.byProduct') }}</div>
          <div v-if="data.by_product.length" class="px-4 pb-4 no-print"><HBars rank :rows="data.by_product.map((r) => ({ key: r.product_id, label: r.name, sub: r.sku, value: r.qty, text: num(r.qty) }))" /></div>
          <v-table>
            <thead><tr><th>SKU</th><th>{{ $t('c.item') }}</th><th class="num">{{ $t('c.qty') }}</th><th class="num">{{ $t('rep.jobs') }}</th><th class="num">{{ $t('rep.revenue') }}</th><th v-if="showCost" class="num">{{ $t('c.cost') }}</th><th v-if="showCost" class="num">{{ $t('rep.grossProfit') }}</th></tr></thead>
            <tbody>
              <tr v-if="!data.by_product.length"><td colspan="7" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('by_product', data.by_product)" :key="r.product_id">
                <td class="sku">{{ r.sku }}</td><td>{{ r.name }}</td><td class="num font-weight-medium">{{ num(r.qty) }}</td><td class="num">{{ num(r.jobs) }}</td>
                <td class="num">{{ thb(r.revenue) }}</td><td v-if="showCost" class="num">{{ thb(r.cost) }}</td><td v-if="showCost" class="num">{{ thb(r.profit) }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('by_product', data.by_product)" :total="(data.by_product || []).length" :step="PAGE" @more="lims['by_product'] = cap('by_product') + PAGE" @all="lims['by_product'] = 1e9" />
        </div>
        <div v-if="data.rows.length" class="card">
          <div class="card-pad section-title mb-0">{{ $t('rep.byJob') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('nav.jobs') }}</th><th>{{ $t('c.date') }}</th><th>{{ $t('c.customer') }}</th><th>{{ $t('c.vehicle') }}</th><th>{{ $t('c.item') }}</th><th class="num">{{ $t('c.qty') }}</th><th class="num">{{ $t('rep.revenue') }}</th></tr></thead>
            <tbody>
              <tr v-for="(r, k) in data.rows" :key="k">
                <td><router-link :to="`/jobs/${r.job_id}`" class="link">{{ r.job_no }}</router-link></td>
                <td>{{ date(r.completed_at) }}</td><td>{{ r.customer_name || $t('c.walkIn') }}</td><td>{{ r.vehicle || '–' }}</td>
                <td>{{ r.name }}<div class="small muted sku">{{ r.sku }}</div></td><td class="num">{{ num(r.qty) }}</td><td class="num">{{ thb(r.revenue) }}</td>
              </tr>
            </tbody>
          </v-table>
        </div>
      </template>

      <!-- รายการที่ถูกยกเลิก -->
      <template v-else-if="tab === 'voids'">
        <div class="void-grid mb-4">
          <div class="kpis-col">
            <KpiCard :label="$t('rep.voidCount')" icon="mdi-cancel" tone="error" :value="num(data.total.count)" />
            <KpiCard :label="$t('rep.voidAmount')" icon="mdi-cash-remove" tone="warning" :value="baht(data.total.amount_thb)" />
          </div>
          <div class="card card-pad">
            <div class="section-title">{{ $t('rep.voidMix') }}</div>
            <StackBar :segments="voidSegments" :empty-text="$t('rep.noVoids')" />
          </div>
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.voidHint') }}</div>
        <div class="card">
          <v-table>
            <thead>
              <tr><th>{{ $t('rep.when') }}</th><th>{{ $t('rep.docType') }}</th><th>{{ $t('c.docNo') }}</th><th class="num">{{ $t('c.amount') }}</th><th>{{ $t('c.by') }}</th><th>{{ $t('c.reason') }}</th></tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="6" class="text-center muted py-8">{{ $t('rep.noVoids') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.id">
                <td>{{ dateTime(r.created_at) }}</td><td>{{ voidType(r.entity) }}</td>
                <td><router-link v-if="VOID_LINK[r.entity] && r.entity_id" :to="`${VOID_LINK[r.entity]}${r.entity_id}`" class="link">{{ r.number || '–' }}</router-link><span v-else>{{ r.number || '–' }}</span></td>
                <td class="num">{{ r.amount_thb !== null ? thb(r.amount_thb) : r.amount !== null ? cur(r.amount, r.currency) : '' }}</td>
                <td>{{ r.user_name || '–' }}</td><td class="small">{{ r.reason || '' }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- อายุสต็อก -->
      <template v-else-if="tab === 'stockAge'">
        <div class="card card-pad mb-4">
          <div class="d-flex align-center mb-3"><div class="section-title mb-0">{{ $t('rep.ageMix') }}</div><span class="ml-auto small muted">{{ $t(ageMode === 'value' ? 'rep.valueMode' : 'rep.qtyMode') }}</span></div>
          <StackBar :segments="ageSegments" :empty-text="$t('rep.noStock')" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.stockAgeHint') }}</div>
        <div class="card">
          <v-table>
            <thead>
              <tr>
                <th>SKU</th><th>{{ $t('c.item') }}</th><th>{{ $t('po.lotCode') }}</th><th class="num">{{ $t('rep.oldestLot') }}</th>
                <th v-for="b in data.buckets" :key="b" class="num">{{ $t(`rep.a.${b}`) }}</th><th class="num">{{ $t('c.total') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td :colspan="data.buckets.length + 5" class="text-center muted py-8">{{ $t('rep.noStock') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.product_id">
                <td class="sku">{{ r.sku }}</td><td>{{ r.name }}</td><td class="small">{{ r.lot_codes.join(', ') }}</td>
                <td class="num" :class="{ 'text-error': r.oldest_days > 365, 'text-warning': r.oldest_days > 180 && r.oldest_days <= 365 }">{{ $t('rep.days', { n: r.oldest_days }) }}</td>
                <td v-for="b in data.buckets" :key="b" class="num">{{ ageCell(r, b) }}</td>
                <td class="num font-weight-medium">{{ ageCell(r, 'all') }}</td>
              </tr>
            </tbody>
            <tfoot v-if="data.rows.length">
              <tr class="foot"><td>{{ $t('c.total') }}</td><td /><td /><td /><td v-for="b in data.buckets" :key="b" class="num">{{ ageCell(data.total, b) }}</td><td class="num">{{ ageCell(data.total, 'all') }}</td></tr>
            </tfoot>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- ประวัติราคาซื้อ -->
      <template v-else-if="tab === 'purchasePrices'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.receiptLines')" icon="mdi-truck-delivery-outline" tone="navy" :value="num(priceCounts.all)" />
          <KpiCard :label="$t('rep.priceUp')" icon="mdi-arrow-up-bold" tone="error" :value="num(priceCounts.up)"
            :progress="{ pct: ratio(priceCounts.up, priceCounts.all), tone: 'error', text: $t('rep.ofLines', { p: ratio(priceCounts.up, priceCounts.all) }) }" />
          <KpiCard :label="$t('rep.priceDown')" icon="mdi-arrow-down-bold" tone="success" :value="num(priceCounts.down)"
            :progress="{ pct: ratio(priceCounts.down, priceCounts.all), tone: 'success', text: $t('rep.ofLines', { p: ratio(priceCounts.down, priceCounts.all) }) }" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.priceHint') }}</div>
        <div class="card">
          <v-table>
            <thead>
              <tr>
                <th>{{ $t('c.item') }}</th><th>{{ $t('c.date') }}</th><th>{{ $t('po.receipt') }}</th><th>{{ $t('po.supplier') }}</th>
                <th class="num">{{ $t('c.qty') }}</th><th>{{ $t('c.currency') }}</th><th class="num">{{ $t('c.unitPrice') }}</th><th class="num">{{ $t('po.unitCost') }} (THB)</th><th class="num">{{ $t('rep.prevCost') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="9" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.id">
                <td>{{ r.name }}<div class="small muted"><span class="sku">{{ r.sku }}</span><template v-if="r.lot_code">{{ r.sku ? ' · ' : '' }}{{ $t('po.lotCode') }} {{ r.lot_code }}</template></div></td>
                <td>{{ date(r.receipt_date) }}</td>
                <td><router-link :to="`/purchases/${r.po_id}`" class="link">{{ r.receipt_no }}</router-link><div class="small muted">{{ r.po_no }}</div></td>
                <td>{{ r.supplier_name }}</td>
                <td class="num">{{ num(r.qty) }}</td>
                <td>{{ r.currency }}</td>
                <td class="num">{{ cur(r.unit_price, r.currency).replace(` ${r.currency}`, '') }}</td>
                <td class="num font-weight-medium">{{ thb(r.unit_cost_thb) }}</td>
                <td class="num"><span v-if="r.change_bp" class="chg" :class="r.change_bp > 0 ? 'up' : 'down'"><v-icon :icon="r.change_bp > 0 ? 'mdi-arrow-up' : 'mdi-arrow-down'" size="13" />{{ changeTxt(r.change_bp) }}</span><span v-else-if="r.change_bp === 0" class="muted">0.0%</span></td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- ปิดยอดประจำวัน -->
      <template v-else-if="tab === 'dailyClose'">
        <div class="kpis mb-4">
          <KpiCard v-for="c in data.by_currency" :key="c.currency" :label="`${$t('acc.closing')} ${c.currency}`" icon="mdi-safe" :tone="Number(c.closing) < 0 ? 'error' : 'navy'"
            :value-class="Number(c.closing) < 0 ? 'text-error' : ''" :value="cur(c.closing, c.currency)"
            :sub="`${$t('acc.cash')} ${cur(c.cash_closing, c.currency)} · ${$t('acc.bank')} ${cur(c.bank_closing, c.currency)}`"
            :progress="{ ...dcFlow(c.currency), tone: 'success' }" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.dcHint') }}</div>
        <v-alert v-if="data.voided_count" type="info" variant="tonal" density="compact" class="mb-3">{{ $t('rep.voidedToday', { n: data.voided_count }) }}</v-alert>
        <v-alert v-if="data.unassigned_count" type="warning" variant="tonal" density="compact" class="mb-3">{{ $t('rep.unassigned', { n: data.unassigned_count }) }}</v-alert>
        <div class="card">
          <v-table>
            <thead>
              <tr>
                <th>{{ $t('acc.tab') }}</th><th>{{ $t('c.currency') }}</th><th class="num">{{ $t('acc.opening') }}</th><th class="num">{{ $t('acc.in') }}</th>
                <th class="num">{{ $t('acc.out') }}</th><th class="num">{{ $t('acc.closing') }}</th>
                <th class="num">{{ $t('rep.counted') }}</th><th class="num">{{ $t('rep.countDiff') }}</th><th class="dc-detail-h">{{ $t('rep.detail') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="9" class="text-center muted py-8">{{ $t('rep.noAccounts') }}</td></tr>
              <tr v-for="r in data.rows" :key="r.id">
                <td class="acc-cell">{{ r.name }}<div class="small muted">{{ r.code }} · {{ $t(`acc.${r.type}`) }}</div></td>
                <td>{{ r.currency }}</td>
                <td class="num">{{ r.not_started ? '' : cur(r.opening, r.currency) }}</td>
                <td class="num">{{ Number(r.in_amount) ? cur(r.in_amount, r.currency) : '' }}</td>
                <td class="num">{{ Number(r.out_amount) ? cur(r.out_amount, r.currency) : '' }}</td>
                <td class="num font-weight-medium" :class="{ 'text-error': Number(r.closing) < 0 }">{{ r.not_started ? $t('rep.notStarted') : cur(r.closing, r.currency) }}</td>
                <td class="num">
                  <span v-if="r.count">{{ cur(r.count.counted, r.currency) }}</span>
                  <v-btn v-if="canCount && !r.not_started" class="no-print ml-1" size="x-small" variant="text" :icon="r.count ? 'mdi-pencil-outline' : 'mdi-counter'" :aria-label="$t('rep.countBtn')" :title="$t('rep.countBtn')" @click="openCount(r)" />
                  <div v-if="r.count" class="small muted x-skip">{{ r.count.by }} · {{ dateTime(r.count.at) }}</div>
                </td>
                <td class="num">
                  <template v-if="r.count">
                    <span class="font-weight-medium" :class="{ 'text-error': Number(r.count.difference) < 0, 'text-success': Number(r.count.difference) > 0 }">
                      {{ Number(r.count.difference) === 0 ? $t('rep.countOk') : diffTxt(Math.round(Number(r.count.difference) * 100), r.currency) }}
                    </span>
                    <div v-if="r.count.changed_after" class="small text-warning">{{ $t('rep.changedAfter') }}</div>
                  </template>
                </td>
                <td class="small dc-detail">{{ r.lines.map((l) => signed(l, r.currency)).join(' · ') }}</td>
              </tr>
            </tbody>
          </v-table>
        </div>
      </template>

      <!-- PO ค้างรับ (P5) -->
      <template v-else-if="tab === 'poOutstanding'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.openPos')" icon="mdi-cart-outline" tone="navy" :value="num(data.total.pos)" :progress="{ pct: null, text: $t('rep.linesN', { n: data.total.lines, q: num(data.total.left_qty) }) }" />
          <KpiCard :label="$t('rep.overduePos')" icon="mdi-calendar-alert" :tone="data.total.overdue_pos ? 'warning' : 'success'" :value="num(data.total.overdue_pos)"
            :progress="{ pct: ratio(data.total.overdue_pos, data.total.pos), tone: 'warning', text: $t('rep.ofPos', { p: ratio(data.total.overdue_pos, data.total.pos) }) }" />
          <KpiCard :label="$t('rep.unpricedLines')" icon="mdi-tag-off-outline" :tone="data.total.unpriced_lines ? 'warning' : 'success'" :value="num(data.total.unpriced_lines)" />
          <KpiCard v-if="data.total.left_thb !== undefined" :label="$t('rep.leftValue')" icon="mdi-truck-fast-outline" tone="primary" :value="baht(data.total.left_thb)" :sub="$t('pd.approx')" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.poOutHint') }}</div>
        <div class="card">
          <v-table>
            <thead>
              <tr>
                <th>{{ $t('rep.poNo') }}</th><th>{{ $t('c.item') }}</th><th>{{ $t('po.expected') }}</th>
                <th class="num">{{ $t('po.ordered') }}</th><th class="num">{{ $t('po.received') }}</th><th class="num">{{ $t('rep.leftQty') }}</th>
                <template v-if="data.total.left_thb !== undefined"><th class="num">{{ $t('rep.leftValue') }}</th><th class="num">≈ THB</th></template>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td :colspan="data.total.left_thb !== undefined ? 8 : 6" class="text-center muted py-8">{{ $t('rep.noOpenPos') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.id">
                <td><router-link :to="`/purchases/${r.po_id}`" class="link num">{{ r.po_no }}</router-link><div class="small muted">{{ r.supplier_name }} · {{ date(r.order_date) }}</div></td>
                <td>{{ r.name }}<div class="small muted"><span class="sku">{{ r.sku }}</span><span v-if="r.unpriced" class="text-warning"> · {{ $t('po.noPriceYet') }}</span></div></td>
                <td><template v-if="r.expected_date">{{ date(r.expected_date) }}<div class="small" :class="r.overdue ? 'text-warning font-weight-bold' : 'muted'">{{ lateTxt(r) }}</div></template><span v-else class="muted">–</span></td>
                <td class="num">{{ num(r.qty) }} <span class="small muted">{{ r.purchase_unit || '' }}</span></td>
                <td class="num">{{ num(r.received_qty) }}<div v-if="r.closed_qty" class="small muted">{{ $t('po.closedLine', { n: r.closed_qty }) }}</div></td>
                <td class="num font-weight-medium">{{ num(r.left_qty) }}</td>
                <template v-if="data.total.left_thb !== undefined">
                  <td class="num">{{ r.left_amount === null ? '–' : cur(r.left_amount, r.currency) }}</td>
                  <td class="num">{{ r.left_thb === null ? '–' : thb(r.left_thb) }}</td>
                </template>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- ใบรับสินค้า (P5) -->
      <template v-else-if="tab === 'goodsReceipts'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.receiptsN')" icon="mdi-package-down" tone="navy" :value="num(data.total.receipts)" :progress="{ pct: null, text: $t('rep.qtyN', { n: num(data.total.qty) }) }" />
          <KpiCard :label="$t('rep.withIssues')" icon="mdi-alert-outline" :tone="data.total.with_issues ? 'warning' : 'success'" :value="num(data.total.with_issues)"
            :progress="{ pct: null, text: $t('po.issueLine', { d: data.total.damaged, r: data.total.rejected }) }" />
          <KpiCard :label="$t('rep.withoutFile')" icon="mdi-paperclip-off" tone="navy" :value="num(data.total.without_file)" :progress="{ pct: ratio(data.total.without_file, data.total.receipts), text: $t('rep.ofReceipts', { p: ratio(data.total.without_file, data.total.receipts) }) }" />
          <KpiCard v-if="data.total.goods_thb !== undefined" :label="$t('rep.receivedCost')" icon="mdi-cash-multiple" tone="primary" :value="baht(data.total.goods_thb + data.total.landed_thb)"
            :sub="`${$t('po.landed')} ${baht(data.total.landed_thb)}`" />
        </div>
        <div class="card mb-4">
          <v-table>
            <thead>
              <tr>
                <th>{{ $t('c.date') }}</th><th>{{ $t('po.receipt') }}</th><th>{{ $t('po.supplier') }}</th><th>{{ $t('stock.warehouse') }}</th>
                <th class="num">{{ $t('c.qty') }}</th><th class="num">{{ $t('po.damagedQty') }}</th><th class="num">{{ $t('po.rejectedQty') }}</th>
                <template v-if="data.total.goods_thb !== undefined"><th class="num">{{ $t('po.goodsLak') }}</th><th class="num">{{ $t('po.landedShare') }}</th></template>
                <th>{{ $t('rep.file') }}</th><th>{{ $t('c.by') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="11" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.id">
                <td>{{ date(r.receipt_date) }}</td>
                <td><router-link :to="`/purchases/${r.po_id}`" class="link num">{{ r.number }}</router-link><div class="small muted">{{ r.po_no }}</div></td>
                <td class="gr-name">{{ r.supplier_name }}</td><td class="gr-name">{{ r.warehouse_name }}</td>
                <td class="num">{{ num(r.qty) }}<div class="small muted">{{ $t('rep.linesShort', { n: r.line_count }) }}</div></td>
                <td class="num" :class="{ 'text-warning font-weight-bold': r.damaged }">{{ r.damaged || '' }}</td>
                <td class="num" :class="{ 'text-warning font-weight-bold': r.rejected }">{{ r.rejected || '' }}</td>
                <template v-if="data.total.goods_thb !== undefined"><td class="num">{{ thb(r.goods_thb) }}</td><td class="num">{{ thb(r.landed_thb) }}</td></template>
                <td><a v-if="r.attachment_url" :href="r.attachment_url" target="_blank" rel="noopener" class="link"><v-icon icon="mdi-paperclip" size="14" /> {{ $t('rep.open') }}</a></td>
                <td class="small">{{ r.user_name }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
        <div v-if="data.issues.length" class="card">
          <div class="card-pad section-title mb-0"><v-icon icon="mdi-alert-outline" size="18" class="text-warning" /> {{ $t('po.issues') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('c.date') }}</th><th>{{ $t('po.receipt') }}</th><th>{{ $t('po.supplier') }}</th><th>{{ $t('c.item') }}</th><th class="num">{{ $t('po.damagedQty') }}</th><th class="num">{{ $t('po.rejectedQty') }}</th><th>{{ $t('c.note') }}</th></tr></thead>
            <tbody>
              <tr v-for="x in lim('issues', data.issues)" :key="x.id">
                <td>{{ date(x.receipt_date) }}</td><td><router-link :to="`/purchases/${x.po_id}`" class="link num">{{ x.receipt_no }}</router-link></td><td>{{ x.supplier_name }}</td>
                <td>{{ x.name }}<div class="small muted sku">{{ x.sku }}</div></td><td class="num">{{ x.damaged_qty || '' }}</td><td class="num">{{ x.rejected_qty || '' }}</td><td class="small">{{ x.note }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('issues', data.issues)" :total="data.issues.length" :step="PAGE" @more="lims['issues'] = cap('issues') + PAGE" @all="lims['issues'] = 1e9" />
        </div>
      </template>

      <!-- เจ้าหนี้ supplier (P5) -->
      <template v-else-if="tab === 'payables'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('po.payable')" icon="mdi-cash-clock" :tone="data.total.payable_thb ? 'warning' : 'success'" :value="baht(data.total.payable_thb)" :progress="{ pct: null, text: $t('rep.suppliersN', { n: data.total.suppliers }) }" />
          <KpiCard :label="$t('po.advance')" icon="mdi-cash-fast" tone="navy" :value="baht(data.total.prepaid_thb)" :sub="$t('rep.prepaidHint')" />
          <KpiCard :label="$t('po.refundDue')" icon="mdi-cash-refund" tone="success" :value="baht(data.total.refund_due_thb)" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.payablesHint') }}</div>
        <div v-if="payBarsRep.length" class="card card-pad mb-4 no-print">
          <div class="section-title">{{ $t('rep.bySupplier') }}</div>
          <HBars :rows="payBarsRep" rank tone="warning" />
        </div>
        <div class="card mb-4">
          <v-table>
            <thead>
              <tr><th>{{ $t('po.supplier') }}</th><th>{{ $t('c.currency') }}</th><th class="num">{{ $t('rep.poCount') }}</th><th class="num">{{ $t('po.payable') }}</th><th class="num">{{ $t('po.advance') }}</th><th class="num">{{ $t('po.refundDue') }}</th><th class="num">≈ THB</th><th class="num">{{ $t('rep.oldestDays') }}</th></tr>
            </thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="8" class="text-center muted py-8">{{ $t('rep.noPayables') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.supplier_id + r.currency">
                <td>{{ r.supplier_name }}<div class="small muted">{{ r.supplier_code }}</div></td><td>{{ r.currency }}</td><td class="num">{{ r.pos }}</td>
                <td class="num font-weight-medium" :class="{ 'text-warning': Number(r.payable) > 0 }">{{ Number(r.payable) ? cur(r.payable, r.currency) : '' }}</td>
                <td class="num">{{ Number(r.prepaid) ? cur(r.prepaid, r.currency) : '' }}</td>
                <td class="num">{{ Number(r.refund_due) ? cur(r.refund_due, r.currency) : '' }}</td>
                <td class="num">{{ r.payable_thb ? thb(r.payable_thb) : '' }}</td>
                <td class="num">{{ r.oldest_days === null ? '' : $t('rep.daysN', { n: r.oldest_days }) }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="data.rows.length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
        <div v-if="data.pos.length" class="card">
          <div class="card-pad section-title mb-0">{{ $t('rep.payablePos') }}</div>
          <v-table>
            <thead><tr><th>{{ $t('rep.poNo') }}</th><th>{{ $t('po.supplier') }}</th><th class="num">{{ $t('po.receivedValue') }}</th><th class="num">{{ $t('c.paid') }}</th><th class="num">{{ $t('rep.balance') }}</th><th class="num">{{ $t('rep.sinceReceipt') }}</th></tr></thead>
            <tbody>
              <tr v-for="p in lim('pos', data.pos)" :key="p.po_id">
                <td><router-link :to="`/purchases/${p.po_id}`" class="link num">{{ p.po_no }}</router-link><div class="small muted">{{ date(p.order_date) }} · {{ $t(`st.${p.status}`) }}</div></td>
                <td>{{ p.supplier_name }}</td>
                <td class="num">{{ cur(p.received_amount, p.currency) }}</td><td class="num">{{ cur(p.paid_amount, p.currency) }}</td>
                <td class="num font-weight-medium" :class="KIND_TONE[p.kind]">{{ cur(Math.abs(Number(p.balance)).toFixed(2), p.currency) }}<div class="small">{{ $t(p.kind === 'payable' ? 'po.payable' : p.kind === 'prepaid' ? 'po.advance' : 'po.refundDue') }}</div></td>
                <td class="num">{{ p.days_since_receipt === null ? '–' : $t('rep.daysN', { n: p.days_since_receipt }) }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('pos', data.pos)" :total="data.pos.length" :step="PAGE" @more="lims['pos'] = cap('pos') + PAGE" @all="lims['pos'] = 1e9" />
        </div>
      </template>

      <!-- จ่าย supplier (P5) -->
      <template v-else-if="tab === 'supplierPayments'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.netPaid')" icon="mdi-cash-fast" tone="primary" :value="baht(data.total.net_thb)" :sub="$t('pd.approx')" :progress="{ pct: null, text: $t('rep.paymentsN', { n: data.total.count }) }" />
          <KpiCard :label="$t('rep.refunds')" icon="mdi-cash-refund" tone="success" :value="baht(data.total.refunded_thb)" />
          <KpiCard :label="$t('rep.voidedPays')" icon="mdi-cancel" tone="navy" :value="num(data.total.voided)" :sub="$t('rep.voidedHint')" />
        </div>
        <div v-if="data.by_currency.length" class="d-flex flex-wrap ga-2 mb-3">
          <span v-for="c in data.by_currency" :key="c.currency" class="cur-chip">{{ c.currency }}: {{ $t('rep.paidRefNet', { p: cur(c.paid, c.currency), r: cur(c.refunded, c.currency), n: cur(c.net, c.currency) }) }}</span>
        </div>
        <div class="card">
          <v-table>
            <thead><tr><th>{{ $t('c.date') }}</th><th>{{ $t('rep.payNo') }}</th><th>{{ $t('po.supplier') }}</th><th>{{ $t('rep.poNo') }}</th><th>{{ $t('pay.method') }}</th><th class="num">{{ $t('c.amount') }}</th><th class="num">≈ THB</th><th>{{ $t('c.by') }}</th></tr></thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="8" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.id">
                <td>{{ date(r.pay_date) }}</td>
                <td class="num">{{ r.number }}<span v-if="r.type === 'refund'" class="refund-tag">{{ $t('po.refundTag') }}</span></td>
                <td>{{ r.supplier_name }}</td>
                <td><router-link v-if="r.po_id" :to="`/purchases/${r.po_id}`" class="link num">{{ r.po_no }}</router-link></td>
                <td>{{ $t(`method.${r.method}`) }}</td>
                <td class="num font-weight-medium">{{ r.type === 'refund' ? '− ' : '' }}{{ cur(r.amount, r.currency) }}</td>
                <td class="num">{{ r.type === 'refund' ? '−' : '' }}{{ thb(r.amount_thb) }}</td>
                <td class="small">{{ r.user_name }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="data.rows.length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
      </template>

      <!-- เทียบราคา supplier (P5) -->
      <template v-else-if="tab === 'supplierCompare'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.cmpProducts')" icon="mdi-scale-balance" tone="navy" :value="num(data.total.compared)" :progress="{ pct: null, text: $t('rep.cmpShown', { n: data.total.products }) }" />
          <KpiCard v-if="data.quotes" :label="$t('rep.cmpQuoteN')" icon="mdi-file-document-outline" tone="violet" :value="num(data.total.quotes || 0)" :sub="$t('rep.quoteNotBought')" />
        </div>
        <div class="small muted mb-3 no-print">{{ $t('rep.cmpHint') }}</div>
        <div class="card">
          <v-table>
            <thead>
              <tr><th>{{ $t('c.item') }}</th><th>{{ $t('po.supplier') }}</th><th class="num">{{ $t('rep.lastCost') }}</th><th class="num">{{ $t('rep.vsLowest') }}</th><th class="num">{{ $t('rep.minCost') }}</th><th class="num">{{ $t('rep.avgCost') }}</th><th class="num">{{ $t('rep.receiptsN') }}</th><th class="num">{{ $t('c.qty') }}</th><th>{{ $t('rep.lastDate') }}</th></tr>
            </thead>
            <tbody>
              <tr v-if="!data.products.length"><td colspan="9" class="text-center muted py-8">{{ $t(cmpMulti ? 'rep.cmpEmpty' : 'rep.noData') }}</td></tr>
              <template v-for="p in lim('products', data.products)" :key="p.product_id">
                <tr v-for="(sp, k) in p.suppliers" :key="`${p.product_id}-${sp.supplier_id}`" :class="{ 'grp-first': k === 0 }">
                  <td><template v-if="k === 0">{{ p.name }}<div class="small muted sku">{{ p.sku }}</div></template><span v-else class="small muted">{{ p.name }}</span></td>
                  <td>{{ sp.supplier_name }}<span v-if="sp.lowest && p.suppliers.length > 1" class="low-tag"><v-icon icon="mdi-check" size="12" /> {{ $t('rep.lowest') }}</span></td>
                  <td class="num font-weight-medium">{{ thb(sp.last_cost) }}</td>
                  <td class="num"><span v-if="sp.diff_bp" class="chg up">+{{ (sp.diff_bp / 100).toFixed(1) }}%</span></td>
                  <td class="num">{{ thb(sp.min_cost) }}</td><td class="num">{{ thb(sp.avg_cost) }}</td>
                  <td class="num">{{ sp.receipts }}</td><td class="num">{{ num(sp.qty) }} <span class="small muted">{{ p.unit || '' }}</span></td>
                  <td>{{ date(sp.last_date) }}</td>
                </tr>
                <!-- ใบเสนอราคาที่ยังไม่ได้ซื้อ (C57): เทียบกับราคาที่เคยซื้อต่ำสุด ไม่ได้ป้ายถูกสุด -->
                <tr v-for="(q, j) in p.quotes" :key="`${p.product_id}-q${q.quote_id}`" class="quote-row" :class="{ 'grp-first': !p.suppliers.length && j === 0 }">
                  <td><template v-if="!p.suppliers.length && j === 0">{{ p.name }}<div class="small muted sku">{{ p.sku }}</div></template><span v-else class="small muted">{{ p.name }}</span></td>
                  <td>{{ q.supplier_name }}
                    <router-link :to="`/rfqs/${q.rfq_id}`" class="quote-tag" :title="q.rfq_no"><v-icon icon="mdi-file-document-outline" size="12" /> {{ $t('rep.quoteTag') }}</router-link>
                    <span v-if="q.expired" class="small text-warning d-block">{{ $t('rep.quoteExpired', { d: date(q.valid_until) }) }}</span>
                  </td>
                  <td class="num font-weight-medium">
                    <template v-if="q.unit_cost != null">{{ thb(q.unit_cost) }}</template><span v-else class="small text-warning">{{ $t('pos.noRateShort') }}</span>
                    <div v-if="q.currency !== 'THB'" class="small muted">{{ q.unit_net }} {{ q.currency }}</div>
                  </td>
                  <td class="num"><span v-if="q.diff_bp > 0" class="chg up">+{{ (q.diff_bp / 100).toFixed(1) }}%</span><span v-else-if="q.diff_bp < 0" class="chg down">{{ (q.diff_bp / 100).toFixed(1) }}%</span></td>
                  <td colspan="4" class="small muted">{{ $t('rep.quoteNotBoughtShort') }}<template v-if="q.valid_until && !q.expired"> · {{ $t('rep.quoteValid', { d: date(q.valid_until) }) }}</template></td>
                  <td>{{ date(q.quote_date) }}</td>
                </tr>
              </template>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('products', data.products)" :total="data.products.length" :step="PAGE" @more="lims['products'] = cap('products') + PAGE" @all="lims['products'] = 1e9" />
        </div>
      </template>

      <!-- การสั่งซื้อ -->
      <template v-else-if="tab === 'purchases'">
        <div class="kpis mb-4">
          <KpiCard :label="$t('rep.poCount')" icon="mdi-cart-outline" tone="navy" :value="num(poTotals.orders)" :progress="{ pct: null, text: $t('rep.suppliersN', { n: supplierBars.length }) }" />
          <KpiCard :label="$t('rep.poTotalThb')" icon="mdi-cash-multiple" tone="primary" :value="baht(poTotals.thb)" />
          <KpiCard v-if="poTotals.landed" :label="$t('po.landed')" icon="mdi-ferry" tone="violet" :value="baht(poTotals.landed)"
            :progress="{ pct: ratio(poTotals.landed, poTotals.thb), text: $t('rep.ofPurchases', { p: ratio(poTotals.landed, poTotals.thb) }) }" />
        </div>
        <div v-if="supplierBars.length" class="card card-pad mb-4 no-print">
          <div class="section-title">{{ $t('rep.bySupplier') }}</div>
          <HBars :rows="supplierBars" rank tone="primary" />
        </div>
        <div class="card mb-4">
          <v-table>
            <thead><tr><th>{{ $t('po.supplier') }}</th><th class="num">{{ $t('rep.poCount') }}</th><th class="num">{{ $t('po.total') }}</th><th class="num">{{ $t('po.receivedValue') }}</th><th class="num">{{ $t('c.paid') }}</th><th class="num">≈ THB</th></tr></thead>
            <tbody>
              <tr v-if="!data.rows.length"><td colspan="6" class="text-center muted py-8">{{ $t('rep.noData') }}</td></tr>
              <tr v-for="r in lim('rows', data.rows)" :key="r.supplier_id + r.currency">
                <td>{{ r.name }}</td><td class="num">{{ r.orders }}</td><td class="num">{{ cur(r.total_amount, r.currency) }}</td><td class="num">{{ cur(r.received_amount, r.currency) }}</td>
                <td class="num">{{ cur(r.paid_amount, r.currency) }}</td><td class="num font-weight-medium">{{ thb(r.total_thb) }}</td>
              </tr>
            </tbody>
          </v-table>
          <MoreRows :shown="shownN('rows', data.rows)" :total="(data.rows || []).length" :step="PAGE" @more="lims['rows'] = cap('rows') + PAGE" @all="lims['rows'] = 1e9" />
        </div>
        <div v-if="data.landed_costs.length" class="card card-pad" style="max-width: 420px">
          <div class="section-title">{{ $t('po.landed') }}</div>
          <div v-for="c in data.landed_costs" :key="c.type" class="d-flex justify-space-between"><span>{{ $t(`landed.${c.type}`) }}</span><span class="num">{{ thb(c.amount_thb) }}</span></div>
        </div>
      </template>
    </div>

    <v-dialog v-model="cc.show" max-width="460">
      <v-card v-if="cc.row">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('rep.countBtn') }}</v-card-title>
        <v-card-text class="px-5">
          <div class="mb-1 font-weight-medium">{{ cc.row.name }} <span class="muted small">· {{ cc.row.code }} · {{ date(dcDate) }}</span></div>
          <div class="d-flex justify-space-between mb-3"><span class="muted">{{ $t('rep.systemAmount') }}</span><span class="num font-weight-medium">{{ cur(cc.row.closing, cc.row.currency) }}</span></div>
          <MoneyInput v-model="cc.counted" :decimals="cc.row.currency === 'LAK' ? 0 : 2" :label="$t('rep.counted')" :suffix="cc.row.currency" autofocus />
          <div v-if="ccDiff !== null" class="d-flex justify-space-between mb-3">
            <span class="muted">{{ $t('rep.countDiff') }}</span>
            <span class="num font-weight-bold" :class="{ 'text-error': ccDiff < 0, 'text-success': ccDiff > 0 }">{{ ccDiff === 0 ? $t('rep.countOk') : `${diffTxt(ccDiff, cc.row.currency)} · ${$t(ccDiff < 0 ? 'rep.short' : 'rep.over')}` }}</span>
          </div>
          <v-text-field v-model="cc.note" :label="$t('c.note')" maxlength="255" />
          <div class="small muted">{{ $t('rep.countHint') }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer />
          <v-btn variant="text" @click="cc.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="cc.busy" :disabled="cc.counted === null || cc.counted === ''" @click="saveCount">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
/* ปิดยอดประจำวัน: ช่องรายละเอียดกว้างพอ (เดิม 103px → แถวสูง 411px บนมือถือ) */
.dc-detail-h { min-width: 320px; }
/* ลิงก์เลขเอกสารในตาราง บนมือถือสูง ≥ 40px (เดิม 24px) */
@media (max-width: 700px) { td > a.link { display: inline-flex; align-items: center; min-height: 40px; } }
/* กลุ่มรายงาน: แถวเดียวเสมอ จอแคบเลื่อนข้างในแถว (ไม่ขึ้นบรรทัดใหม่) */
.rep-groups { display: flex; max-width: 100%; overflow-x: auto; height: auto !important; scrollbar-width: thin; }
.rep-groups .v-btn { flex: 0 0 auto; min-height: 40px; }
.grp-n { margin-inline-start: 6px; font-size: 12px; font-weight: 600; opacity: 0.7; font-variant-numeric: tabular-nums; }
.sk-kpi { padding: var(--sp-4); display: flex; flex-direction: column; gap: var(--sp-3); min-height: 132px; }
.sk { display: block; border-radius: 6px; background: var(--c-hover); animation: skel 1.2s ease-in-out infinite; }
.sk-l { width: 55%; height: 12px; } .sk-v { width: 70%; height: 24px; } .sk-b { width: 100%; height: 6px; margin-top: auto; }
.sk-table { overflow: hidden; }
.sk-row { display: block; height: 48px; border-bottom: 1px solid var(--c-border); background: linear-gradient(90deg, transparent 0 16px, var(--c-hover) 16px 45%, transparent 45%) center / 100% 12px no-repeat; animation: skel 1.2s ease-in-out infinite; }
@keyframes skel { 50% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) { .sk, .sk-row { animation: none; } }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--sp-3); }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: var(--sp-4); align-items: start; }
.pl { max-width: 560px; }
.pl-grid { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.pl-grid .pl { max-width: none; }
.pl-side { min-width: 0; }
.kpis-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
@media (max-width: 1100px) { .kpis-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
/* มือถือ: การ์ดตัวเลข 2 คอลัมน์ (เดิม 1 คอลัมน์ ยาว ~650px ก่อนถึงกราฟ) */
@media (max-width: 560px) { .kpis-4, .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); } }
/* มือถือ: ตารางรายงานเลื่อนข้าง คอลัมน์แรก (ช่วงเวลา/ชื่อ) ค้างไว้ ไม่หลุดว่ากำลังดูแถวไหน */
@media (max-width: 600px) {
  .v-table :deep(.v-table__wrapper > table > tbody > tr > td:first-child), .v-table :deep(.v-table__wrapper > table > thead > tr > th:first-child), .v-table :deep(.v-table__wrapper > table > tfoot > tr > td:first-child) { position: sticky; left: 0; z-index: 1; background: var(--c-surface); box-shadow: 1px 0 0 var(--c-border); }
  .v-table td.sku + td { min-width: 160px; } /* ชื่อสินค้าถัดจากรหัส ไม่บีบเหลือคำละบรรทัด */
}
@media (max-width: 1100px) { .pl-grid { grid-template-columns: 1fr; } }
@media print { .pl-grid { display: block; } }
.pl .row { display: flex; justify-content: space-between; padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.pl .row.sub { padding-left: var(--sp-6); color: var(--c-muted); font-size: var(--fs-xs); border-bottom: 0; padding-top: 2px; padding-bottom: 2px; }
.pl .row.strong { font-weight: 600; }
.pl .row.total { font-weight: 700; font-size: var(--fs-md); border-bottom: 0; border-top: 2px solid var(--c-text); margin-top: var(--sp-2); }
.print-title { display: none; margin-bottom: 12px; }
.print-logo { width: 14mm; height: 14mm; object-fit: contain; }
@media print {
  .print-title { display: block; } .dc-detail { min-width: 210px !important; }
  /* A4: การ์ดสรุปเรียงแถวเดียว (เดิมขึ้น 3 + 1) · ชื่อ supplier/คลังในใบรับไม่บีบเหลือคำละบรรทัด */
  .kpis, .kpis-4 { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
  .v-table td.gr-name { min-width: 90px !important; } /* ชนะ min-width: 0 !important ของตารางพิมพ์ใน tokens.css */
}
.cur-toggle { height: 40px; }
.lak { font-size: 12px; color: var(--c-muted); font-weight: 400; }
.kpi-sub { font-size: var(--fs-sm); color: var(--c-muted); margin-top: 2px; text-align: left; }
.pl.dual .row { display: grid; grid-template-columns: 1fr minmax(120px, auto) minmax(150px, auto); gap: var(--sp-4); }
.pl .row.head { font-size: var(--fs-xs); color: var(--c-muted); font-weight: 600; }
.void-grid { display: grid; grid-template-columns: minmax(220px, 300px) 1fr; gap: var(--sp-3); align-items: stretch; }
.kpis-col { display: grid; gap: var(--sp-3); }
@media (max-width: 800px) { .void-grid { grid-template-columns: 1fr; } }
.chg { display: inline-flex; align-items: center; gap: 2px; padding: 1px 8px; border-radius: 999px; font-size: var(--fs-xs); font-weight: 600; }
.chg.up { background: var(--c-error-soft); color: var(--c-error); }
.chg.down { background: var(--c-success-soft); color: var(--c-success); }
.cur-chip { font-size: var(--fs-xs); padding: 4px 10px; border-radius: 999px; background: var(--c-surface-2); border: 1px solid var(--c-border); }
.refund-tag { margin-left: var(--sp-2); padding: 0 6px; border-radius: 6px; font-size: 12px; background: var(--c-success-soft); color: var(--c-success); }
.quote-tag { white-space: nowrap; display: inline-flex; align-items: center; gap: 2px; margin-left: var(--sp-2); padding: 0 6px; border-radius: 6px; font-size: 12px; font-weight: 600; color: var(--c-info); background: var(--c-info-soft, var(--c-surface-2)); text-decoration: none; }
tr.quote-row td { background: var(--c-surface-2); }
.low-tag { display: inline-flex; align-items: center; gap: 2px; margin-left: var(--sp-2); padding: 0 6px; border-radius: 6px; font-size: 12px; font-weight: 600; background: var(--c-surface-2); border: 1px solid var(--c-border-strong); }
tr.grp-first td { border-top: 2px solid var(--c-border-strong) !important; }
.foot td { font-weight: 700; border-top: 2px solid var(--c-border); }
.small { font-size: var(--fs-xs); }
.acc-cell { min-width: 160px; white-space: nowrap; }
</style>
