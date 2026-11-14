<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { lak, dateTime } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import CrudTable from '../components/CrudTable.vue';
import ListTable from '../components/ListTable.vue';
import FormDialog from '../components/FormDialog.vue';
import StatusChip from '../components/StatusChip.vue';

const app = useApp();
const { t } = useI18n();
const canWrite = app.can('customers.manage');
const tab = ref('customers');

const opt = (prefix, list) => list.map((v) => ({ value: v, title: t(`${prefix}.${v}`) }));
const headers = computed(() => [
  { key: 'code', title: t('c.code') }, { key: 'name', title: t('c.name') }, { key: 'phone', title: t('c.phone') },
  { key: 'type', title: t('c.type') }, { key: 'price_level', title: t('cust.priceLevel') },
  { key: 'credit_limit', title: t('cust.creditLimit'), align: 'end' }, { key: 'view', title: '', sortable: false, align: 'end' },
]);
const fields = computed(() => [
  { key: 'name', label: t('c.name'), required: true }, { key: 'phone', label: t('c.phone') },
  { key: 'type', label: t('c.type'), type: 'select', required: true, default: 'general', options: opt('custType', ['general', 'regular', 'dealer', 'garage', 'wholesale']) },
  { key: 'price_level', label: t('cust.priceLevel'), type: 'select', required: true, default: 'retail', options: opt('level', ['retail', 'wholesale', 'dealer']) },
  { key: 'credit_limit', label: t('cust.creditLimit'), type: 'money', default: 0 }, { key: 'credit_days', label: t('cust.creditDays'), type: 'int', default: 0 },
  { key: 'tax_id', label: t('doc.taxId') }, { key: 'is_active', label: t('c.active'), type: 'switch', default: true },
  { key: 'address', label: t('c.address'), type: 'textarea', cols: 12 }, { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 },
]);

const vHeaders = computed(() => [
  { key: 'plate', title: t('veh.plate') }, { key: 'brand', title: t('veh.brand') }, { key: 'model', title: t('veh.model') },
  { key: 'year', title: t('veh.year') }, { key: 'vin', title: 'VIN' }, { key: 'customer', title: t('c.customer'), sortable: false },
]);
const vFields = computed(() => [
  { key: 'plate', label: t('veh.plate'), required: true }, { key: 'vin', label: 'VIN' },
  { key: 'brand', label: t('veh.brand') }, { key: 'model', label: t('veh.model') },
  { key: 'year', label: t('veh.year'), type: 'int' }, { key: 'color', label: t('veh.color') },
  { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 },
]);

// ----- รายละเอียดลูกค้า: รถ + ประวัติ -----
const detail = ref({ show: false, c: null, jobs: [] });
const vDlg = ref({ show: false, row: null, busy: false });
async function openDetail(c) {
  try {
    const full = await api.get(`/customers/${c.id}`);
    const jobs = app.can('jobs.view') ? (await api.get('/jobs', { customer_id: c.id, limit: 20 })).rows : [];
    detail.value = { show: true, c: full, jobs };
  } catch (e) { app.fail(e); }
}
async function saveVehicle(form) {
  vDlg.value.busy = true;
  try {
    if (vDlg.value.row) await api.put(`/vehicles/${vDlg.value.row.id}`, form);
    else await api.post('/vehicles', { ...form, customer_id: detail.value.c.id });
    vDlg.value.show = false; app.ok();
    await openDetail(detail.value.c);
  } catch (e) { app.fail(e); } finally { vDlg.value.busy = false; }
}
const veh = (v) => [v.brand, v.model, v.year].filter(Boolean).join(' ');
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.customers')" />
    <v-tabs v-model="tab" class="mb-4">
      <v-tab value="customers">{{ $t('nav.customers') }}</v-tab>
      <v-tab value="vehicles">{{ $t('veh.title') }}</v-tab>
    </v-tabs>

    <CrudTable v-if="tab === 'customers'" endpoint="/customers" :headers="headers" :fields="fields" :can-write="canWrite" :add-text="$t('cust.add')">
      <template #item.type="{ item }">{{ $t(`custType.${item.type}`) }}</template>
      <template #item.price_level="{ item }">{{ $t(`level.${item.price_level}`) }}</template>
      <template #item.credit_limit="{ item }"><span class="num">{{ item.credit_limit ? lak(item.credit_limit) : '–' }}</span></template>
      <template #item.view="{ item }">
        <v-btn variant="text" size="small" color="primary" @click.stop="openDetail(item)">{{ $t('cust.vehiclesHistory') }}</v-btn>
      </template>
    </CrudTable>

    <ListTable v-else endpoint="/vehicles" :headers="vHeaders">
      <template #item.customer="{ item }">{{ item.customer?.name }}</template>
    </ListTable>

    <v-dialog v-model="detail.show" max-width="760">
      <v-card v-if="detail.c">
        <v-card-title class="pt-4 px-5">
          <div class="text-subtitle-1 font-weight-bold">{{ detail.c.name }}</div>
          <div class="text-caption muted">{{ detail.c.code }} · {{ detail.c.phone || '–' }}</div>
        </v-card-title>
        <v-card-text class="px-5">
          <div class="stats">
            <div><div class="kpi-label">{{ $t('cust.outstanding') }}</div><div class="kpi-value" :class="{ 'text-warning': detail.c.outstanding_lak > 0 }">{{ lak(detail.c.outstanding_lak) }}</div></div>
            <div><div class="kpi-label">{{ $t('cust.creditLimit') }}</div><div class="kpi-value">{{ lak(detail.c.credit_limit) }}</div></div>
            <div><div class="kpi-label">{{ $t('cust.creditDays') }}</div><div class="kpi-value">{{ detail.c.credit_days }}</div></div>
          </div>

          <div class="d-flex align-center mt-5 mb-2">
            <div class="section-title mb-0">{{ $t('veh.title') }}</div><v-spacer />
            <v-btn v-if="canWrite" variant="text" size="small" color="primary" prepend-icon="mdi-plus" @click="vDlg = { show: true, row: null, busy: false }">{{ $t('veh.add') }}</v-btn>
          </div>
          <div v-if="!detail.c.vehicles.length" class="muted">{{ $t('c.empty') }}</div>
          <div v-for="v in detail.c.vehicles" :key="v.id" class="row-line">
            <v-icon icon="mdi-car-outline" size="18" class="muted" />
            <span class="font-weight-medium">{{ v.plate || '–' }}</span><span>{{ veh(v) }}</span><span v-if="v.vin" class="muted">VIN {{ v.vin }}</span>
            <v-spacer /><v-btn v-if="canWrite" icon="mdi-pencil-outline" variant="text" size="small" :aria-label="$t('c.edit')" @click="vDlg = { show: true, row: v, busy: false }" />
          </div>

          <template v-if="app.can('jobs.view')">
            <div class="section-title mt-5">{{ $t('cust.serviceHistory') }}</div>
            <div v-if="!detail.jobs.length" class="muted">{{ $t('c.empty') }}</div>
            <router-link v-for="j in detail.jobs" :key="j.id" :to="`/jobs/${j.id}`" class="row-line link">
              <span class="font-weight-medium">{{ j.number }}</span><span class="muted">{{ dateTime(j.scheduled_at) }}</span>
              <span>{{ j.vehicle ? [j.vehicle.plate, j.vehicle.model].filter(Boolean).join(' ') : '' }}</span><v-spacer /><StatusChip :status="j.status" />
            </router-link>
          </template>
        </v-card-text>
        <v-card-actions class="px-5 pb-4"><v-spacer /><v-btn variant="text" @click="detail.show = false">{{ $t('c.close') }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <FormDialog v-model="vDlg.show" :title="vDlg.row ? $t('c.edit') : $t('veh.add')" :fields="vFields" :initial="vDlg.row || {}" :busy="vDlg.busy" @save="saveVehicle" />
  </div>
</template>

<style scoped>
.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--sp-4); padding: var(--sp-3) var(--sp-4); background: var(--c-bg); border-radius: var(--r-sm); }
.row-line { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); color: inherit; text-decoration: none; }
.row-line.link:hover { color: var(--c-primary); }
</style>
