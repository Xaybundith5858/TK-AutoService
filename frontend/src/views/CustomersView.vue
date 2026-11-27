<script setup>
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { thb } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import CrudTable from '../components/CrudTable.vue';
import ListTable from '../components/ListTable.vue';
import VehicleDialog from '../components/VehicleDialog.vue';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const canWrite = app.can('customers.manage');
const tab = ref('customers');

const opt = (prefix, list) => list.map((v) => ({ value: v, title: t(`${prefix}.${v}`) }));
const headers = computed(() => [
  { key: 'code', title: t('c.code') }, { key: 'name', title: t('c.name') }, { key: 'phone', title: t('c.phone') },
  { key: 'type', title: t('c.type') }, { key: 'price_level', title: t('cust.priceLevel') },
  ...(app.settings.credit_enabled ? [{ key: 'credit_limit', title: t('cust.creditLimit'), align: 'end' }] : []), { key: 'view', title: '', sortable: false, align: 'end' },
]);
const fields = computed(() => [
  { key: 'name', label: t('c.name'), required: true }, { key: 'phone', label: t('c.phone') },
  { key: 'type', label: t('c.type'), type: 'select', required: true, default: 'general', options: opt('custType', ['general', 'regular', 'dealer', 'garage', 'wholesale']) },
  // ระดับราคา/วงเงินเครดิต: backend ตรวจสิทธิ์ (SEC-01/05) · หน้าจอแสดงช่องเฉพาะคนที่แก้ได้
  ...(app.can('sales.price_override') ? [{ key: 'price_level', label: t('cust.priceLevel'), type: 'select', required: true, default: 'retail', options: opt('level', ['retail', 'wholesale', 'dealer']) }] : []),
  ...(app.settings.credit_enabled && app.can('sales.approve_credit') ? [{ key: 'credit_limit', label: t('cust.creditLimit'), type: 'money', default: 0 }, { key: 'credit_days', label: t('cust.creditDays'), type: 'int', default: 0 }] : []),
  { key: 'tax_id', label: t('doc.taxId') }, { key: 'is_active', label: t('c.active'), type: 'switch', default: true },
  { key: 'address', label: t('c.address'), type: 'textarea', cols: 12 }, { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 },
]);

const vHeaders = computed(() => [
  { key: 'plate', title: t('veh.plate') }, { key: 'brand', title: t('veh.brand') }, { key: 'model', title: t('veh.model') },
  { key: 'year', title: t('veh.year') }, { key: 'color', title: t('veh.color') }, { key: 'customer', title: t('c.customer'), sortable: false },
]);
const vDlg = ref(false);
const vTable = ref(null);
const openCustomer = (id, vehicleId) => router.push({ path: `/customers/${id}`, query: vehicleId ? { vehicle: vehicleId } : {} });
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.customers')" />
    <v-tabs v-model="tab" class="mb-4">
      <v-tab value="customers">{{ $t('nav.customers') }}</v-tab>
      <v-tab value="vehicles">{{ $t('veh.title') }}</v-tab>
    </v-tabs>

    <CrudTable v-if="tab === 'customers'" endpoint="/customers" :headers="headers" :fields="fields" :can-write="canWrite" :add-text="$t('cust.add')">
      <template #item.name="{ item }"><router-link :to="`/customers/${item.id}`" class="link font-weight-medium" @click.stop>{{ item.name }}</router-link></template>
      <template #item.type="{ item }">{{ $t(`custType.${item.type}`) }}</template>
      <template #item.price_level="{ item }">{{ $t(`level.${item.price_level}`) }}</template>
      <template #item.credit_limit="{ item }"><span class="num">{{ item.credit_limit ? thb(item.credit_limit) : '–' }}</span></template>
      <template #item.view="{ item }">
        <v-btn variant="text" size="small" color="primary" append-icon="mdi-chevron-right" @click.stop="openCustomer(item.id)">{{ $t('cust.vehiclesHistory') }}</v-btn>
      </template>
    </CrudTable>

    <ListTable v-else ref="vTable" endpoint="/vehicles" :headers="vHeaders" clickable @row="(v) => openCustomer(v.customer_id, v.id)">
      <template #filters>
        <v-btn v-if="canWrite" variant="flat" color="primary" prepend-icon="mdi-plus" class="ml-auto" @click="vDlg = true">{{ $t('veh.add') }}</v-btn>
      </template>
      <template #item.plate="{ item }"><span class="font-weight-medium">{{ item.plate || '–' }}</span></template>
      <template #item.customer="{ item }">{{ item.customer?.name }}<span v-if="item.customer?.phone" class="muted text-caption"> · {{ item.customer.phone }}</span></template>
    </ListTable>

    <VehicleDialog v-model="vDlg" @saved="vTable?.reload()" />
  </div>
</template>

<style scoped>
.link { color: var(--c-primary); text-decoration: none; }
.link:hover { text-decoration: underline; }
</style>
