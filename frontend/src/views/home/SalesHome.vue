<script setup>
// หน้าแรกฝ่ายขาย (ข้อ 10): งานหน้าร้านวันนี้ — ปุ่มลัด, งานซ่อมในร้าน, ของพร้อมรอมารับ, สินค้าหมด/ใกล้หมด
// ตัวเลขจาก /dashboard/summary (server ตัดช่องที่ไม่มีสิทธิ์ออกให้) + รายการบิล ready=1 (กฎ C25)
import { ref, onMounted } from 'vue';
import api from '../../api';
import { useApp } from '../../stores/app';
import { thb, num, date, today } from '../../utils/format';
import RepairSummaryCard from '../../components/RepairSummaryCard.vue';

const app = useApp();
const d = ref(null);
const ready = ref({ rows: [], count: 0 });
const loading = ref(true);
const error = ref('');
async function load() {
  loading.value = true; error.value = '';
  const td = today();
  try {
    const [s, r] = await Promise.all([
      api.get('/dashboard/summary', { from: td, to: td }),
      app.can('sales.view') ? api.get('/sales-orders', { ready: 1, limit: 6 }) : Promise.resolve({ rows: [], count: 0 }),
    ]);
    d.value = s; ready.value = r;
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(load);
</script>

<template>
  <div class="page home">
    <header class="head">
      <div class="min-w-0">
        <h1 class="title">{{ $t('home.shopToday') }}</h1>
        <div class="muted small">{{ app.user?.full_name }} · {{ date(today()) }}</div>
      </div>
      <div class="head-actions">
        <v-btn icon="mdi-refresh" variant="text" :loading="loading" :aria-label="$t('dsh.refresh')" @click="load" />
        <v-btn variant="text" :to="{ path: '/', query: { view: 'overview' } }">{{ $t('home.overview') }}</v-btn>
      </div>
    </header>

    <!-- ปุ่มลัด: ขาย = ปุ่มหลักปุ่มเดียว -->
    <div class="quick">
      <router-link v-if="app.can('sales.manage')" to="/sell" class="q main"><v-icon icon="mdi-cash-register" size="26" /><span>{{ $t('nav.sell') }}</span></router-link>
      <router-link v-if="app.can('sales.manage')" to="/sell/order" class="q"><v-icon icon="mdi-calendar-clock" size="24" /><span>{{ $t('sale.newPreorder') }}</span></router-link>
      <router-link v-if="app.can('jobs.manage')" to="/repairs/new" class="q"><v-icon icon="mdi-car-arrow-right" size="24" /><span>{{ $t('nav.repairIntake') }}</span></router-link>
    </div>

    <v-alert v-if="error" type="error" variant="tonal">
      {{ $t('dsh.loadError') }}: {{ error }}
      <template #append><v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></template>
    </v-alert>

    <RepairSummaryCard v-if="d?.repairs" :repairs="d.repairs" :dim="loading" />

    <div class="row2">
      <section v-if="app.can('sales.view')" class="card pad">
        <div class="sec-head">
          <div class="section-title"><v-icon icon="mdi-package-variant-closed-check" size="18" class="muted" /> {{ $t('sale.readyPickup') }} <span v-if="ready.count" class="count">{{ num(ready.count) }}</span></div>
          <v-btn variant="text" size="small" color="primary" :to="{ path: '/orders', query: { ready: 1 } }">{{ $t('c.viewAll') }}</v-btn>
        </div>
        <div v-if="!loading && !ready.rows.length" class="empty"><div class="muted">{{ $t('home.noReady') }}</div></div>
        <router-link v-for="o in ready.rows" :key="o.id" :to="`/orders/${o.id}`" class="list-row">
          <div class="min-w-0"><div class="clamp1"><b>{{ o.customer?.name || $t('c.walkIn') }}</b> <span class="muted small">· {{ o.number }}</span></div><div class="small muted">{{ o.customer?.phone }}<template v-if="o.pickup_deadline"> · {{ $t('sale.pickupDeadline') }} {{ date(o.pickup_deadline) }}</template></div></div>
          <div class="num"><span class="small muted">{{ $t('c.balance') }}</span> <b :class="{ 'text-warning': o.balance_thb > 0 }">฿{{ thb(o.balance_thb) }}</b></div>
        </router-link>
      </section>

      <section v-if="d?.low_stock" class="card pad">
        <div class="sec-head">
          <div class="section-title"><v-icon icon="mdi-alert-outline" size="18" class="muted" /> {{ $t('dsh.lowStock') }} <span v-if="d.low_stock.count" class="count warn">{{ num(d.low_stock.count) }}</span></div>
          <v-btn variant="text" size="small" color="primary" :to="{ path: '/stock', query: { low: 1 } }">{{ $t('c.viewAll') }}</v-btn>
        </div>
        <div v-if="!d.low_stock.count" class="empty"><v-icon icon="mdi-check-circle-outline" size="28" color="success" /><div class="muted">{{ $t('dsh.stockOk') }}</div></div>
        <div v-for="p in d.low_stock.rows" :key="p.product_id" class="list-row">
          <div class="min-w-0"><div class="clamp1">{{ p.name }}</div><div class="small muted">{{ p.sku }}</div></div>
          <div class="num" :class="p.stock_status === 'out' ? 'text-error' : 'text-warning'">{{ num(p.qty) }} {{ p.unit }}</div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.home { display: flex; flex-direction: column; gap: var(--sp-4); }
.head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--sp-3); }
.head-actions { display: flex; align-items: center; gap: var(--sp-2); flex-shrink: 0; }
.title { font-size: 24px; font-weight: 700; line-height: 1.3; }
.min-w-0 { min-width: 0; }
.small { font-size: var(--fs-xs); }
.pad { padding: var(--sp-5); min-width: 0; }
.quick { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-3); }
.q { display: flex; align-items: center; gap: var(--sp-3); min-height: 64px; padding: var(--sp-3) var(--sp-4); border: 1px solid var(--c-border); border-radius: var(--r-md); background: var(--c-surface); color: inherit; text-decoration: none; font-weight: 600; font-size: var(--fs-md); }
.q:hover { border-color: var(--c-border-strong); background: var(--c-hover); }
.q:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.q.main { background: var(--c-primary-fill); border-color: var(--c-primary-fill); color: var(--c-on-primary); }
.q.main:hover { background: var(--c-primary-hover); }
.row2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.sec-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-3); }
.section-title { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: 0; }
.count { font-size: 12px; font-weight: 700; padding: 1px 8px; border-radius: 6px; background: var(--c-surface-2); }
.count.warn { background: var(--c-warning-soft); color: var(--c-warning); }
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-1); padding: var(--sp-6) 0; text-align: center; }
.list-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: 10px 0; border-bottom: 1px solid var(--c-border); font-size: 13px; color: inherit; text-decoration: none; }
.list-row:last-child { border-bottom: 0; }
a.list-row:hover { background: var(--c-hover); }
.clamp1 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 900px) { .row2 { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 600px) {
  .head { align-items: flex-start; flex-direction: column; }
  .quick { grid-template-columns: minmax(0, 1fr); }
  .q { min-height: 52px; }
}
</style>
