<script setup>
// หน้าลูกค้า: ข้อมูล + สรุป · รถของลูกค้า (เพิ่ม/แก้) · ประวัติการซื้อและบริการติดตั้ง กรองตามรถได้
import { ref, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, date, dateTime, num } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';
import VehicleDialog from '../components/VehicleDialog.vue';
import FormDialog from '../components/FormDialog.vue';
import { useI18n } from 'vue-i18n';
import { customerFields } from '../utils/customerFields';
import { formatLaoPhone } from '../utils/laoPhone';

const props = defineProps({ id: { type: [String, Number], required: true } });
const app = useApp();
const route = useRoute();
const router = useRouter();
const canWrite = app.can('customers.manage');

const c = ref(null);
const hist = ref({ orders: [], jobs: [], summary: {} });
const loading = ref(true);
const error = ref('');
const summary = ref({});
const vehicleId = ref(route.query.vehicle ? Number(route.query.vehicle) : null);
const view = ref('all');
const vDlg = ref({ show: false, row: null });
const { t } = useI18n();
// แก้ข้อมูลลูกค้าในหน้านี้ (เดิมต้องกลับไปคลิกแถวในรายการ) — API เดิม PUT /customers/:id
const editDlg = ref({ show: false, busy: false });
const fields = computed(() => customerFields(t, app));
async function saveCustomer(form) {
  editDlg.value.busy = true;
  try {
    await api.put(`/customers/${props.id}`, form);
    editDlg.value.show = false;
    app.ok();
    c.value = await api.get(`/customers/${props.id}`);
  } catch (e) { app.fail(e); } finally { editDlg.value.busy = false; }
}
// ยอดเงินที่ backend ซ่อนตามสิทธิ์ (undefined) → ไม่แสดงการ์ด/ตัวเลขนั้นเลย
const has = (v) => v !== undefined && v !== null;
// ยอดค้าง: ร้านปิดขายติดหนี้ (D16) และไม่มียอดค้าง → ไม่ต้องแสดง
const showOutstanding = computed(() => has(c.value?.outstanding_thb) && (app.settings.credit_enabled || Number(c.value.outstanding_thb) > 0));

async function load() {
  loading.value = true; error.value = '';
  try {
    c.value = await api.get(`/customers/${props.id}`);
    // สรุปด้านบนเป็นของลูกค้าทั้งคน ไม่เปลี่ยนตามรถที่เลือก
    const all = await api.get(`/customers/${props.id}/history`);
    summary.value = all.summary;
    if (vehicleId.value) await loadHistory(); else hist.value = all;
  } catch (e) { error.value = app.errText(e); app.fail(e); } finally { loading.value = false; }
}
async function loadHistory() {
  hist.value = await api.get(`/customers/${props.id}/history`, vehicleId.value ? { vehicle_id: vehicleId.value } : {});
}
watch(() => props.id, load, { immediate: true });
watch(vehicleId, (v) => {
  router.replace({ query: v ? { vehicle: v } : {} });
  loadHistory().catch((e) => app.fail(e));
});

const veh = (v) => (v ? [v.plate, v.brand, v.model].filter(Boolean).join(' · ') : '');
const vehicleCount = (id) => hist.value.orders.filter((o) => o.vehicle_id === id).length + hist.value.jobs.filter((j) => j.vehicle_id === id).length;

// รวมบิลขายและใบงานเป็นเส้นเวลาเดียว ใบงานที่มาจากบิลจะแสดงคู่กับบิลนั้น
const timeline = computed(() => {
  const jobsByOrder = new Map();
  for (const j of hist.value.jobs) if (j.order_id) (jobsByOrder.get(j.order_id) || jobsByOrder.set(j.order_id, []).get(j.order_id)).push(j);
  const rows = [];
  if (view.value !== 'jobs') {
    for (const o of hist.value.orders) rows.push({ kind: 'order', at: o.order_date, o, jobs: jobsByOrder.get(o.id) || [] });
  }
  const shown = new Set(view.value !== 'jobs' ? hist.value.orders.map((o) => o.id) : []);
  for (const j of hist.value.jobs) {
    if (j.order_id && shown.has(j.order_id)) continue;
    if (view.value === 'orders') continue;
    rows.push({ kind: 'job', at: j.completed_at || j.scheduled_at, j });
  }
  if (view.value === 'jobs') return rows;
  return rows.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
});
const services = (o) => o.items.filter((i) => i.item_type === 'service');
const products = (o) => o.items.filter((i) => i.item_type === 'product');
const orderOf = (j) => hist.value.orders.find((o) => o.id === j.order_id);
const techs = (j) => (j.technicians || []).map((x) => x.user?.full_name).filter(Boolean).join(', ');
const vehicleRows = computed(() => c.value?.vehicles || []);

async function onVehicleSaved() { c.value = await api.get(`/customers/${props.id}`); }
</script>

<template>
  <div class="page">
    <PageHeader :title="c?.name || $t('nav.customers')" :subtitle="c ? [c.code, formatLaoPhone(c.phone)].filter(Boolean).join(' · ') : ''" back="/customers">
      <v-btn v-if="canWrite && c" variant="outlined" prepend-icon="mdi-pencil-outline" @click="editDlg = { show: true, busy: false }">{{ $t('c.edit') }}</v-btn>
      <!-- OD-2: ขาย / รับรถ ให้ลูกค้าคนนี้ — เปิดหน้าขาย/ใบรับรถ พร้อมเลือกลูกค้า (+ รถที่เลือกอยู่) ไว้ให้ -->
      <v-btn v-if="c && c.is_active !== false && app.can('jobs.manage')" variant="outlined" prepend-icon="mdi-car-arrow-right" @click="router.push({ path: '/repairs/new', state: { customer: c.id, vehicle: vehicleId || null } })">{{ $t('nav.repairIntake') }}</v-btn>
      <v-btn v-if="c && c.is_active !== false && app.can('sales.manage')" variant="flat" color="primary" prepend-icon="mdi-cash-register" @click="router.push({ path: '/sell', state: { customer: c.id } })">{{ $t('cust.sellTo') }}</v-btn>
    </PageHeader>

    <v-progress-linear v-if="loading" indeterminate color="primary" />
    <v-alert v-else-if="error" type="error" variant="tonal">{{ error }}</v-alert>

    <template v-else-if="c">
      <div class="kpis card">
        <div v-if="has(summary.spent_thb)"><div class="kpi-label">{{ $t('cust.spent') }}</div><div class="kpi-value">{{ thb(summary.spent_thb) }}</div></div>
        <div><div class="kpi-label">{{ $t('cust.orderCount') }}</div><div class="kpi-value">{{ summary.orders }}</div></div>
        <div><div class="kpi-label">{{ $t('cust.jobsDone') }}</div><div class="kpi-value">{{ summary.jobs }}</div></div>
        <div><div class="kpi-label">{{ $t('cust.lastVisit') }}</div><div class="kpi-value">{{ summary.last_visit ? date(summary.last_visit) : '–' }}</div></div>
        <div v-if="showOutstanding"><div class="kpi-label">{{ $t('cust.outstanding') }}</div><div class="kpi-value" :class="{ 'text-warning': c.outstanding_thb > 0 }">{{ thb(c.outstanding_thb) }}</div></div>
      </div>

      <div class="grid">
        <!-- รถของลูกค้า -->
        <section class="card pad">
          <div class="d-flex align-center mb-2">
            <div class="section-title mb-0">{{ $t('veh.title') }} <span class="muted">({{ vehicleRows.length }})</span></div>
            <v-spacer />
            <v-btn v-if="canWrite" variant="outlined" size="small" prepend-icon="mdi-plus" @click="vDlg = { show: true, row: null }">{{ $t('veh.add') }}</v-btn>
          </div>
          <div v-if="!vehicleRows.length" class="empty">
            <v-icon icon="mdi-car-outline" size="28" class="muted" />
            <div class="muted">{{ $t('veh.none') }}</div>
          </div>
          <button type="button" class="veh" :class="{ on: !vehicleId }" v-if="vehicleRows.length" @click="vehicleId = null">
            <v-icon icon="mdi-format-list-bulleted" size="18" /><span class="font-weight-medium">{{ $t('veh.allVehicles') }}</span>
          </button>
          <div v-for="v in vehicleRows" :key="v.id" class="veh" :class="{ on: vehicleId === v.id }" role="button" tabindex="0" @click="vehicleId = v.id" @keydown.enter="vehicleId = v.id">
            <v-icon icon="mdi-car-outline" size="18" />
            <div class="flex-grow-1 min-w-0">
              <div class="font-weight-medium">{{ v.plate || '–' }}</div>
              <div class="text-caption muted text-truncate">{{ [v.brand, v.model, v.year, v.color].filter(Boolean).join(' · ') || '–' }}</div>
            </div>
            <v-btn v-if="canWrite" icon="mdi-pencil-outline" variant="text" size="small" :aria-label="$t('c.edit')" @click.stop="vDlg = { show: true, row: v }" />
          </div>
        </section>

        <!-- ประวัติ -->
        <section class="card pad">
          <div class="d-flex align-center flex-wrap ga-2 mb-3">
            <div class="section-title mb-0">{{ $t('cust.serviceHistory') }}</div>
            <v-chip v-if="vehicleId" size="small" closable @click:close="vehicleId = null">{{ veh(vehicleRows.find((v) => v.id === vehicleId)) }}</v-chip>
            <v-spacer />
            <v-btn-toggle v-model="view" mandatory density="compact" variant="outlined" divided color="primary">
              <v-btn value="all" size="small">{{ $t('c.all') }}</v-btn>
              <v-btn value="jobs" size="small">{{ $t('cust.installs') }}</v-btn>
              <v-btn value="orders" size="small">{{ $t('cust.purchases') }}</v-btn>
            </v-btn-toggle>
          </div>

          <div v-if="!timeline.length" class="empty"><v-icon icon="mdi-history" size="28" class="muted" /><div class="muted">{{ $t('cust.noHistory') }}</div></div>

          <div v-for="r in timeline" :key="`${r.kind}-${r.kind === 'order' ? r.o.id : r.j.id}`" class="entry" :class="{ void: (r.o || r.j).status === 'cancelled' }">
            <template v-if="r.kind === 'order'">
              <div class="entry-head">
                <v-icon icon="mdi-receipt-text-outline" size="18" class="muted" />
                <router-link v-if="app.can('sales.view')" :to="`/orders/${r.o.id}`" class="font-weight-medium link tap-link">{{ r.o.number }}</router-link>
                <span v-else class="font-weight-medium">{{ r.o.number }}</span>
                <span class="muted text-caption">{{ date(r.o.order_date) }}</span>
                <span v-if="r.o.vehicle" class="text-caption">{{ veh(r.o.vehicle) }}</span>
                <v-spacer />
                <span v-if="has(r.o.total_thb)" class="num font-weight-medium">{{ thb(r.o.total_thb - (r.o.returned_thb || 0)) }}</span>
                <StatusChip :status="r.o.status" />
              </div>
              <ul class="items">
                <li v-for="i in services(r.o)" :key="i.id"><v-icon icon="mdi-wrench-outline" size="14" class="muted" /> {{ i.description }}<span v-if="i.returned_qty > 0" class="muted"> ({{ $t('cust.returned') }})</span></li>
                <li v-for="i in products(r.o)" :key="i.id"><v-icon icon="mdi-package-variant-closed" size="14" class="muted" /> {{ i.description }} <span class="muted">× {{ i.qty }}</span><span v-if="i.returned_qty > 0" class="muted"> ({{ $t('cust.returned') }} {{ i.returned_qty }})</span></li>
              </ul>
              <div v-for="j in r.jobs" :key="j.id" class="job-line">
                <v-icon icon="mdi-car-wrench" size="16" class="muted" />
                <router-link :to="`/jobs/${j.id}`" class="link tap-link">{{ j.number }}</router-link>
                <span class="muted text-caption">{{ dateTime(j.completed_at || j.scheduled_at) }}</span>
                <span v-if="techs(j)" class="text-caption">{{ $t('job.technicians') }}: {{ techs(j) }}</span>
                <span v-for="w in j.warranties" :key="w.id" class="text-caption warranty"><v-icon icon="mdi-shield-check-outline" size="14" /> {{ $t('cust.warrantyUntil', { d: [w.end_date ? date(w.end_date) : '', w.end_km != null ? `${num(w.end_km)} km` : ''].filter(Boolean).join(' · ') }) }}</span>
                <v-spacer /><StatusChip :status="j.status" />
              </div>
            </template>
            <template v-else>
              <div class="entry-head">
                <v-icon icon="mdi-car-wrench" size="18" class="muted" />
                <router-link :to="`/jobs/${r.j.id}`" class="font-weight-medium link tap-link">{{ r.j.number }}</router-link>
                <span class="muted text-caption">{{ dateTime(r.at) }}</span>
                <span v-if="r.j.vehicle" class="text-caption">{{ veh(r.j.vehicle) }}</span>
                <v-spacer /><StatusChip :status="r.j.status" />
              </div>
              <ul v-if="orderOf(r.j)" class="items">
                <li v-for="i in services(orderOf(r.j))" :key="i.id"><v-icon icon="mdi-wrench-outline" size="14" class="muted" /> {{ i.description }}</li>
                <li v-for="i in products(orderOf(r.j))" :key="i.id"><v-icon icon="mdi-package-variant-closed" size="14" class="muted" /> {{ i.description }} <span class="muted">× {{ i.qty }}</span></li>
              </ul>
              <div class="items text-caption">
                <span v-if="techs(r.j)">{{ $t('job.technicians') }}: {{ techs(r.j) }}</span>
                <span v-for="w in r.j.warranties" :key="w.id" class="warranty ml-3"><v-icon icon="mdi-shield-check-outline" size="14" /> {{ w.description }} · {{ $t('cust.warrantyUntil', { d: [w.end_date ? date(w.end_date) : '', w.end_km != null ? `${num(w.end_km)} km` : ''].filter(Boolean).join(' · ') }) }}</span>
                <div v-if="r.j.note" class="muted">{{ r.j.note }}</div>
              </div>
            </template>
          </div>
        </section>
      </div>
    </template>

    <FormDialog v-model="editDlg.show" :title="$t('c.edit')" :fields="fields" :initial="c || {}" :busy="editDlg.busy" @save="saveCustomer" />
    <VehicleDialog v-model="vDlg.show" :vehicle="vDlg.row" :customer-id="c?.id" @saved="onVehicleSaved" />
  </div>
</template>

<style scoped>
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--sp-4); padding: var(--sp-4) var(--sp-6); margin-bottom: var(--sp-4); }
.grid { display: grid; grid-template-columns: 320px 1fr; gap: var(--sp-4); align-items: start; }
.pad { padding: var(--sp-4); }
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-2); padding: var(--sp-6) 0; }
.veh { display: flex; align-items: center; gap: var(--sp-3); width: 100%; padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); cursor: pointer; text-align: left; color: inherit; background: none; border: 0; }
.veh:hover { background: var(--c-bg); }
.veh.on { background: var(--c-select-bg); color: var(--c-select-on); }
.veh.on .muted { color: inherit; opacity: 0.75; }
.min-w-0 { min-width: 0; }
.entry { padding: var(--sp-3) 0; border-top: 1px solid var(--c-border); }
.entry-head, .job-line { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2) var(--sp-3); }
.job-line { margin: var(--sp-2) 0 0 26px; padding: var(--sp-2) var(--sp-3); background: var(--c-bg); border-radius: var(--r-sm); }
.items { list-style: none; margin: var(--sp-1) 0 0 26px; padding: 0; display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-4); }
.warranty { color: var(--c-success); }
.entry.void { opacity: .55; }
.entry.void .num { text-decoration: line-through; }
@media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
@media (max-width: 600px) { .kpis { grid-template-columns: repeat(2, 1fr); } }
.veh { min-height: 44px; }
</style>
