<script setup>
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { thb } from '../utils/format';
import { formatLaoPhone } from '../utils/laoPhone';
import PageHeader from '../components/PageHeader.vue';
import CrudTable from '../components/CrudTable.vue';
import ListTable from '../components/ListTable.vue';
import VehicleDialog from '../components/VehicleDialog.vue';
import { customerFields, askAddCar } from '../utils/customerFields';
import { syncQuery } from '../utils/routeQuery';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const canWrite = app.can('customers.manage');
const tab = ref('customers');
syncQuery({ tab: [tab, ['customers', 'vehicles']] }); // ลิงก์ตรง /customers?tab=vehicles + รีเฟรชแล้วอยู่แท็บเดิม

const headers = computed(() => [
  { key: 'code', title: t('c.code') }, { key: 'name', title: t('c.name') }, { key: 'phone', title: t('c.phone') },
  { key: 'type', title: t('c.type') }, { key: 'price_level', title: t('cust.priceLevel') },
  ...(app.settings.credit_enabled ? [{ key: 'credit_limit', title: t('cust.creditLimit'), align: 'end' }] : []), { key: 'view', title: '', sortable: false, align: 'end' },
]);
const fields = computed(() => customerFields(t, app));

const vHeaders = computed(() => [
  { key: 'plate', title: t('veh.plate') }, { key: 'brand', title: t('veh.brand') }, { key: 'model', title: t('veh.model') },
  { key: 'year', title: t('veh.year') }, { key: 'color', title: t('veh.color') }, { key: 'customer', title: t('c.customer'), sortable: false },
]);
const vDlg = ref(false);
const crud = ref(null);
const vTable = ref(null);
// เพิ่มลูกค้าใหม่เสร็จ → ถาม "ເພີ່ມລົດໃຫ້ລູກຄ້ານີ້ບໍ?" → ເພີ່ມລົດ = เปิดหน้าต่างเพิ่มรถเต็ม (ผูกลูกค้าคนนี้) · ບໍ່ເທື່ອນີ້ = ปิด (กฎ C67)
let creating = false;
const custBody = (form, row) => { creating = !row; return form; };
const newCar = ref({ show: false, customerId: null });
async function onCustSaved(c) {
  if (!creating) return;
  creating = false;
  if (await askAddCar(app, t, c.name)) newCar.value = { show: true, customerId: c.id };
}
const openCustomer = (id, vehicleId) => router.push({ path: `/customers/${id}`, query: vehicleId ? { vehicle: vehicleId } : {} });
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.customers')" />
    <v-tabs v-model="tab" class="mb-4">
      <v-tab value="customers">{{ $t('nav.customers') }}</v-tab>
      <v-tab value="vehicles">{{ $t('veh.title') }}</v-tab>
    </v-tabs>

    <CrudTable v-if="tab === 'customers'" ref="crud" :open="(r) => openCustomer(r.id)" endpoint="/customers" :headers="headers" :mobile="{ title: 'name', sub: ['code'] }" :fields="fields" :can-write="canWrite" :add-text="$t('cust.add')" :entity="$t('c.customer')" :transform="custBody" @saved="onCustSaved">
      <template #item.phone="{ item }">{{ formatLaoPhone(item.phone) }}</template>
      <template #item.name="{ item }"><router-link :to="`/customers/${item.id}`" class="link font-weight-medium" @click.stop>{{ item.name }}</router-link></template>
      <template #item.type="{ item }">{{ $t(`custType.${item.type}`) }}</template>
      <template #item.price_level="{ item }">{{ $t(`level.${item.price_level}`) }}</template>
      <template #item.credit_limit="{ item }"><span class="num">{{ item.credit_limit ? thb(item.credit_limit) : '–' }}</span></template>
      <template #item.view="{ item }">
        <v-btn v-if="canWrite" icon="mdi-pencil-outline" variant="text" size="small" :aria-label="$t('c.edit')" :title="$t('c.edit')" @click.stop="crud?.edit(item)" />
        <v-icon icon="mdi-chevron-right" class="muted" />
      </template>
    </CrudTable>

    <ListTable v-else ref="vTable" endpoint="/vehicles" :headers="vHeaders" clickable @row="(v) => openCustomer(v.customer_id, v.id)">
      <template #filters>
        <v-btn v-if="canWrite" variant="flat" color="primary" prepend-icon="mdi-plus" class="ml-auto" @click="vDlg = true">{{ $t('veh.add') }}</v-btn>
      </template>
      <template #item.plate="{ item }"><span class="font-weight-medium">{{ item.plate || '–' }}</span></template>
      <template #item.customer="{ item }">{{ item.customer?.name }}<span v-if="item.customer?.phone" class="muted text-caption"> · {{ formatLaoPhone(item.customer.phone) }}</span></template>
    </ListTable>

    <VehicleDialog v-model="vDlg" @saved="vTable?.reload()" />
    <VehicleDialog v-model="newCar.show" :customer-id="newCar.customerId" />
  </div>
</template>

<style scoped>
</style>
