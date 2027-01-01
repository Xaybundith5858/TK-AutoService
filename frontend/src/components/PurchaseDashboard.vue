<script setup>
// ภาพรวมจัดซื้อ (P5): สิ่งที่ต้องทำวันนี้ + เงินที่ค้าง (เห็นเฉพาะผู้มีสิทธิ์ดูต้นทุน) · อ่านอย่างเดียว
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, num, date } from '../utils/format';
import BarChart from './charts/BarChart.vue';
import HBars from './charts/HBars.vue';

const app = useApp();
const { t } = useI18n();
const d = ref(null);
const loading = ref(true);
const error = ref('');
async function load() {
  loading.value = true; error.value = '';
  try { d.value = await api.get('/purchase-dashboard'); } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(load);

const canFin = app.can('reports.finance');
const rep = (tab) => `/reports?tab=${tab}`;
const baht = (v) => `฿${thb(v)}`;
const short = (v) => {
  const x = Number(v) / 100; const a = Math.abs(x);
  if (a >= 1e6) return `${+(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${Math.round(a / 1e3)}K`;
  return `${Math.round(a)}`;
};

// การ์ด: จำนวน (ทุกบทบาทที่เห็นจัดซื้อ) + เงิน (ดูต้นทุนได้) · แต่ละใบพาไปข้อมูลที่อยู่เบื้องหลังตัวเลข
const cards = computed(() => {
  const x = d.value; if (!x) return [];
  const list = [
    { k: 'open', icon: 'mdi-cart-outline', tone: 'navy', value: num(x.open.pos), sub: t('pd.partialN', { n: x.open.partial }), to: rep('poOutstanding') },
    { k: 'overdue', icon: 'mdi-calendar-alert', tone: x.open.overdue ? 'warning' : 'success', warn: x.open.overdue > 0, value: num(x.open.overdue), sub: t('pd.dueSoonN', { n: x.open.due_soon }), to: rep('poOutstanding') },
    { k: 'unpriced', icon: 'mdi-tag-off-outline', tone: x.open.unpriced ? 'warning' : 'success', warn: x.open.unpriced > 0, value: num(x.open.unpriced), sub: t('pd.unpricedSub'), to: '/purchases?tab=orders&status=ordered' },
    { k: 'suggest', icon: 'mdi-lightbulb-on-outline', tone: 'violet', value: num(x.suggestions), sub: t('pd.customerN', { n: x.suggestions_customer }), to: '/purchases?tab=suggest' },
    { k: 'rfq', icon: 'mdi-file-question-outline', tone: 'navy', value: num(x.rfq_open), sub: t('pd.rfqSub'), to: '/purchases?tab=rfq&rs=open' },
    { k: 'receipts', icon: 'mdi-package-down', tone: x.month.issue_qty ? 'warning' : 'success', value: num(x.month.receipts), sub: x.month.issue_qty ? t('pd.issueN', { n: x.month.issue_qty }) : t('pd.noIssues'), to: rep('goodsReceipts') },
  ];
  if (x.money) {
    const m = x.money;
    list.push(
      { k: 'outstanding', icon: 'mdi-truck-fast-outline', tone: 'navy', value: baht(m.outstanding_thb), sub: t('pd.approx'), to: rep('poOutstanding') },
      { k: 'payable', icon: 'mdi-cash-clock', tone: m.payable_thb ? 'warning' : 'success', value: baht(m.payable_thb), sub: m.refund_due_thb ? t('pd.refundDue', { v: baht(m.refund_due_thb) }) : m.prepaid_thb ? t('pd.prepaid', { v: baht(m.prepaid_thb) }) : t('pd.approx'), to: canFin ? rep('payables') : null },
      { k: 'received', icon: 'mdi-package-variant-closed-check', tone: 'primary', value: baht(m.month_received_thb), sub: t('pd.thisMonth'), to: rep('goodsReceipts') },
      { k: 'paid', icon: 'mdi-cash-fast', tone: 'success', value: baht(m.month_paid_thb), sub: t('pd.thisMonthNet'), to: canFin ? rep('supplierPayments') : null },
    );
  }
  return list;
});
const trend = computed(() => {
  const r = d.value?.money?.trend || [];
  return { labels: r.map((x) => x.period.split('-').reverse().join('/')), series: [{ key: 'r', label: t('pd.k_received'), color: 'var(--c-primary)', values: r.map((x) => x.received_thb) }] };
});
const payBars = computed(() => (d.value?.money?.top_payables || []).map((r) => ({
  key: `${r.supplier_id}${r.currency}`, label: r.supplier_name, value: r.payable_thb, text: baht(r.payable_thb),
  sub: [r.currency !== 'THB' ? `${num(Number(r.payable))} ${r.currency}` : '', r.oldest_days !== null ? t('pd.oldestDays', { n: r.oldest_days }) : ''].filter(Boolean).join(' · '),
})));
</script>

<template>
  <div class="pdash">
    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>
    <div v-if="loading && !d" class="kpis"><div v-for="i in 6" :key="i" class="card kpi"><v-skeleton-loader type="text, heading" /></div></div>
    <template v-if="d">
      <div class="kpis" :class="{ dim: loading }">
        <component :is="c.to ? 'router-link' : 'div'" v-for="c in cards" :key="c.k" :to="c.to || undefined" class="card kpi" :class="{ link: !!c.to }">
          <div class="kpi-top"><span class="kpi-name">{{ $t(`pd.k_${c.k}`) }}</span><span class="ic-tile" :class="`tone-${c.tone}`"><v-icon :icon="c.icon" /></span></div>
          <div class="kpi-num" :class="{ warn: c.warn }"><span class="num">{{ c.value }}</span></div>
          <div class="kpi-sub"><span class="clamp1" :class="{ 'text-warning': c.warn }">{{ c.sub }}</span></div>
        </component>
      </div>

      <div v-if="d.money" class="row2">
        <section class="card pad">
          <div class="section-title mb-3"><v-icon icon="mdi-chart-bar" size="18" class="muted" /> {{ $t('pd.trend') }}</div>
          <BarChart :labels="trend.labels" :series="trend.series" :fmt="baht" :short="short" :height="200" :total-label="$t('pd.k_received')" :aria-label="$t('pd.trend')" />
        </section>
        <section class="card pad">
          <div class="sec-head">
            <div class="section-title mb-0"><v-icon icon="mdi-cash-clock" size="18" class="muted" /> {{ $t('pd.topPayables') }}</div>
            <router-link v-if="canFin" :to="rep('payables')" class="small link">{{ $t('pd.seeAll') }}</router-link>
          </div>
          <HBars :rows="payBars" rank tone="warning" :empty-text="$t('pd.noPayables')" />
        </section>
      </div>

      <div class="row2 even">
        <section class="card pad">
          <div class="sec-head">
            <div class="section-title mb-0"><v-icon icon="mdi-calendar-alert" size="18" class="muted" /> {{ $t('pd.overdueTitle') }}</div>
            <router-link :to="rep('poOutstanding')" class="small link">{{ $t('pd.seeAll') }}</router-link>
          </div>
          <div v-if="!d.overdue.length" class="empty muted"><v-icon icon="mdi-check-circle-outline" color="success" />{{ $t('pd.noOverdue') }}</div>
          <router-link v-for="o in d.overdue" :key="o.po_id" :to="`/purchases/${o.po_id}`" class="li">
            <div class="min0"><div class="font-weight-medium"><span class="num">{{ o.po_no }}</span> · {{ o.supplier_name }}</div>
              <div class="small muted">{{ $t('po.expected') }} {{ date(o.expected_date) }} · {{ $t('po.outstanding', { n: o.left_qty }) }}</div></div>
            <span class="late">{{ $t('pd.daysLate', { n: o.days_late }) }}</span>
          </router-link>
        </section>
        <section class="card pad">
          <div class="sec-head">
            <div class="section-title mb-0"><v-icon icon="mdi-alert-outline" size="18" class="muted" /> {{ $t('pd.issuesTitle') }}</div>
            <router-link :to="rep('goodsReceipts')" class="small link">{{ $t('pd.seeAll') }}</router-link>
          </div>
          <div v-if="!d.issues.length" class="empty muted"><v-icon icon="mdi-check-circle-outline" color="success" />{{ $t('pd.noIssuesYet') }}</div>
          <router-link v-for="x in d.issues" :key="x.id" :to="`/purchases/${x.po_id}`" class="li">
            <div class="min0"><div class="font-weight-medium wrap-name">{{ x.name }}</div>
              <div class="small muted clamp1">{{ x.receipt_no }} · {{ date(x.receipt_date) }} · {{ x.supplier_name }} · {{ x.note }}</div></div>
            <span class="small text-warning nowrap">{{ $t('po.issueLine', { d: x.damaged_qty, r: x.rejected_qty }) }}</span>
          </router-link>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.pdash { display: flex; flex-direction: column; gap: var(--sp-4); }
.kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: var(--sp-3); transition: opacity 0.2s; }
.kpis.dim { opacity: 0.6; }
.kpi { display: flex; flex-direction: column; gap: var(--sp-2); padding: var(--sp-4); text-decoration: none; color: inherit; min-width: 0; }
.kpi.link { transition: border-color 0.15s; }
.kpi.link:hover, .kpi.link:focus-visible { border-color: var(--c-border-strong); }
.kpi-top { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); }
.kpi-name { font-size: 13px; color: var(--c-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-num { font-size: 22px; font-weight: 700; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-num.warn { color: var(--c-warning); }
.kpi-sub { font-size: 12px; color: var(--c-muted); min-width: 0; }
.wrap-name { overflow-wrap: anywhere; }
.clamp1 { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row2 { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: var(--sp-4); }
.row2.even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
@media (max-width: 960px) { .row2, .row2.even { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 560px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); } .kpi { padding: var(--sp-3); } .kpi-num { font-size: 18px; } }
.pad { padding: var(--sp-5); min-width: 0; }
.section-title { display: flex; align-items: center; gap: var(--sp-2); font-size: 15px; font-weight: 700; }
.sec-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-3); }
.li { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); text-decoration: none; color: inherit; min-height: 44px; }
.li:hover .font-weight-medium { color: var(--c-primary-text, var(--c-text)); text-decoration: underline; }
.min0 { min-width: 0; flex: 1; }
.late { flex-shrink: 0; font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; color: var(--c-warning); background: var(--c-warning-soft); }
.nowrap { white-space: nowrap; flex-shrink: 0; }
.empty { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-4) 0; }
.sec-head .link { color: var(--c-primary-text); display: inline-flex; align-items: center; min-height: 40px; padding-inline: 4px; }
.small { font-size: var(--fs-xs); }
</style>
