<script setup>
// กล่องงานซ่อม (ข้อ 11, เจ้าของอนุมัติ 2026-11-28): ตัวเลขจาก GET /dashboard/summary → repairs
// ช่องเงินมีเฉพาะเมื่อ server ส่งมา (ยอดค้าง = sales.view, รายได้ = reports.sales, กำไร = cost.view)
import { computed, ref } from 'vue';
import { thb, num } from '../utils/format';
import { LANES, NEEDS } from '../utils/repair';

const props = defineProps({ repairs: { type: Object, required: true }, dim: Boolean, reportTo: { type: [Object, String], default: null } });
// W-1: รออะไรอยู่ (ไม่ซ้ำกับแถว "เลยกำหนด"/ขั้น "รอรับ") + ข้อยกเว้นของผู้จัดการ (server ส่งเฉพาะ jobs.approve)
const needs = computed(() => NEEDS.filter((x) => !['overdue', 'ready'].includes(x.key) && props.repairs.counts?.[x.key]));
const EX = { pending_deposit: ['mdi-cash-clock', 'warning'], deposit_waived: ['mdi-account-key-outline', 'info'], qc_failed: ['mdi-shield-alert-outline', 'error'], overdue: ['mdi-alarm', 'error'] };
const exAll = ref(false);
const exceptions = computed(() => (exAll.value ? props.repairs.exceptions : (props.repairs.exceptions || []).slice(0, 4)));
const repDelta = computed(() => {
  const r = props.repairs.revenue;
  return r && r.prev.revenue ? Math.round(((r.revenue - r.prev.revenue) / Math.abs(r.prev.revenue)) * 1000) / 10 : null;
});
</script>

<template>
  <section class="card pad rp-block" :class="{ dim }">
    <div class="sec-head">
      <div class="section-title mb-0"><v-icon icon="mdi-wrench-outline" size="18" class="muted" /> {{ $t('nav.repairs') }} <span class="muted rp-sub">· {{ $t('dsh.rp.inShop', { n: repairs.in_shop }) }}</span></div>
      <v-btn variant="text" size="small" color="primary" append-icon="mdi-chevron-right" to="/repairs">{{ $t('dsh.rp.openBoard') }}</v-btn>
    </div>
    <div class="rp-steps">
      <router-link v-for="st in repairs.steps" :key="st.status" to="/repairs" class="rp-step" :class="{ zero: !st.jobs }">
        <span class="rp-step-t"><span class="dot" :class="`tone-${LANES.find((l) => l.key === st.status)?.tone}`" /><span class="rp-step-l">{{ $t(`rp.st.${st.status}`) }}</span></span>
        <span class="rp-step-n num">{{ num(st.jobs) }}</span>
      </router-link>
    </div>
    <div v-if="needs.length" class="rp-needs" data-testid="dash-needs">
      <router-link v-for="x in needs" :key="x.key" :to="`/repairs?need=${x.key}`" class="rp-need"><v-icon :icon="x.icon" size="16" :class="`text-${x.tone}`" /> {{ $t(`rp.need.${x.key}`) }} <b class="num">{{ num(repairs.counts[x.key]) }}</b></router-link>
    </div>
    <div v-if="exceptions?.length" class="rp-ex" data-testid="dash-exceptions">
      <div class="small fw muted">{{ $t('dsh.rp.exTitle') }} ({{ num(repairs.exceptions_count) }})</div>
      <router-link v-for="x in exceptions" :key="`${x.type}-${x.job_id}`" :to="`/repairs/${x.job_id}`" class="list-row link-row">
        <span class="ex-l"><v-icon :icon="EX[x.type][0]" size="16" :class="`text-${EX[x.type][1]}`" /> <b>{{ x.car || x.number }}</b> · {{ $t(`dsh.rp.ex.${x.type}`) }}<span v-if="x.reason" class="small muted"> — {{ x.reason }}<template v-if="x.by"> ({{ x.by }})</template></span></span>
        <v-icon icon="mdi-chevron-right" size="18" class="muted" />
      </router-link>
      <v-btn v-if="repairs.exceptions.length > 4" variant="text" size="small" color="primary" @click="exAll = !exAll">{{ exAll ? $t('jn.less') : $t('jn.more', { n: repairs.exceptions.length - 4 }) }}</v-btn>
    </div>
    <div class="rp-rows">
      <router-link to="/repairs?need=overdue" class="list-row link-row">
        <span><v-icon icon="mdi-alarm" size="16" :class="repairs.overdue ? 'text-error' : 'muted'" /> {{ $t('dsh.rp.overdue') }}</span>
        <span class="num" :class="{ 'text-error fw': repairs.overdue }">{{ $t('dsh.rp.cars', { n: repairs.overdue }) }}</span>
      </router-link>
      <router-link v-if="repairs.ready_unpaid" to="/repairs" class="list-row link-row">
        <span><v-icon icon="mdi-car-key" size="16" class="muted" /> {{ $t('dsh.rp.readyUnpaid') }}</span>
        <span class="num"><template v-if="repairs.ready_unpaid.jobs">{{ $t('dsh.rp.cars', { n: repairs.ready_unpaid.jobs }) }} · <b class="text-warning">฿{{ thb(repairs.ready_unpaid.due_thb) }}</b></template><template v-else>{{ $t('dsh.rp.cars', { n: 0 }) }}</template></span>
      </router-link>
      <router-link v-if="repairs.revenue && reportTo" :to="reportTo" class="list-row link-row">
        <span><v-icon icon="mdi-cash-plus" size="16" class="muted" /> {{ $t('dsh.rp.revenue') }} <span class="small muted">({{ $t('dsh.rp.bills', { n: repairs.revenue.orders }) }})</span></span>
        <span class="num">
          <b>฿{{ thb(repairs.revenue.revenue) }}</b>
          <span v-if="repairs.revenue.gross_profit !== undefined" class="small muted"> · {{ $t('dsh.k_profit') }} ฿{{ thb(repairs.revenue.gross_profit) }}</span>
          <span v-if="repDelta !== null" class="delta ml-1" :class="repDelta > 0 ? 'up' : repDelta < 0 ? 'down' : ''"><v-icon :icon="repDelta > 0 ? 'mdi-arrow-up' : repDelta < 0 ? 'mdi-arrow-down' : 'mdi-minus'" size="12" />{{ Math.abs(repDelta) }}%</span>
        </span>
      </router-link>
    </div>
  </section>
</template>

<style scoped>
.pad { padding: var(--sp-5); min-width: 0; }
.sec-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-3); }
.section-title { display: flex; align-items: center; gap: var(--sp-2); font-size: 15px; font-weight: 700; min-width: 0; }
.small { font-size: var(--fs-xs); }
.fw { font-weight: 600; }
.list-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: 10px 0; border-bottom: 1px solid var(--c-border); font-size: 13px; color: inherit; text-decoration: none; }
.list-row:last-child { border-bottom: 0; }
.list-row:hover { background: var(--c-hover); }
.delta { display: inline-flex; align-items: center; gap: 1px; font-size: 12px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: var(--c-surface-2); white-space: nowrap; }
.delta.up { color: var(--c-success); background: var(--c-success-soft); }
.delta.down { color: var(--c-error); background: var(--c-error-soft); }
.rp-block.dim { opacity: 0.6; }
.rp-needs { display: flex; gap: var(--sp-2); overflow-x: auto; scrollbar-width: thin; padding: 2px 2px 4px; margin-bottom: var(--sp-2); }
.rp-need { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; min-height: 34px; padding: 0 12px; border: 1px solid var(--c-border); border-radius: 999px; font-size: var(--fs-xs); color: inherit; text-decoration: none; white-space: nowrap; }
.rp-need:hover { background: var(--c-hover); }
.rp-ex { padding: var(--sp-2) 0; margin-bottom: var(--sp-1); }
.ex-l { min-width: 0; overflow-wrap: anywhere; }
.rp-sub { font-weight: 400; font-size: var(--fs-sm); }
.rp-steps { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: var(--sp-2); margin-bottom: var(--sp-3); }
.rp-step { display: flex; flex-direction: column; justify-content: space-between; gap: 2px; padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); background: var(--c-surface-2); color: inherit; text-decoration: none; min-width: 0; }
.rp-step:hover { background: var(--c-hover); }
.rp-step:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
/* ชื่อขั้นตัดบรรทัดได้ 2 บรรทัด (ภาษาลาวยาว — เดิมถูกตัดหายบนจอแคบ) · ตัวเลขชิดล่างให้ตรงกันทุกช่อง */
.rp-step-t { display: flex; align-items: flex-start; gap: 6px; font-size: var(--fs-xs); line-height: 1.4; color: var(--c-muted); min-width: 0; }
.rp-step-l { min-width: 0; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.rp-step-n { font-size: 22px; font-weight: 700; text-align: left; }
.rp-step.zero .rp-step-n { color: var(--c-faint); }
.rp-step .dot { width: 8px; height: 8px; margin-top: 0.4em; border-radius: 50%; flex-shrink: 0; background: currentColor; }
@media (max-width: 760px) { .rp-steps { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
/* แท็บเล็ต/มือถือ/จอสัมผัส: ปุ่มและแถวกดง่าย ≥ 40px */
@media (max-width: 1024px), (pointer: coarse) {
  .sec-head :deep(.v-btn) { min-height: 40px; }
  .list-row { min-height: 44px; }
  .rp-need { min-height: 40px; }
}
</style>
