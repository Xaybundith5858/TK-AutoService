<script setup>
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { lak, date } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import StatusChip from '../components/StatusChip.vue';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const status = ref(null);
const unpaid = ref(false);
const from = ref('');
const to = ref('');
const params = computed(() => ({ status: status.value, unpaid: unpaid.value ? 1 : null, from: from.value, to: to.value }));
const headers = computed(() => [
  { key: 'number', title: t('c.docNo') },
  { key: 'order_date', title: t('c.date') },
  { key: 'customer', title: t('c.customer'), sortable: false },
  { key: 'status', title: t('c.status') },
  { key: 'total_lak', title: t('c.total'), align: 'end' },
  { key: 'balance_lak', title: t('c.balance'), align: 'end' },
]);
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.orders')">
      <v-btn variant="flat" v-if="app.can('sales.manage')" color="primary" prepend-icon="mdi-plus" to="/sell">{{ $t('sale.newOrder') }}</v-btn>
    </PageHeader>
    <ListTable endpoint="/sales-orders" :headers="headers" :params="params" clickable @row="(r) => router.push(`/orders/${r.id}`)">
      <template #filters>
        <v-select
          v-model="status" clearable :label="$t('c.status')" style="max-width: 180px"
          :items="['open', 'partial', 'delivered', 'cancelled'].map((v) => ({ value: v, title: $t(`st.${v}`) }))"
        />
        <v-text-field v-model="from" type="date" :label="$t('c.from')" style="max-width: 160px" />
        <v-text-field v-model="to" type="date" :label="$t('c.to')" style="max-width: 160px" />
        <v-checkbox v-model="unpaid" :label="$t('sale.unpaidOnly')" />
      </template>
      <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
      <template #item.customer="{ item }">{{ item.customer?.name || $t('c.walkIn') }}</template>
      <template #item.status="{ item }"><StatusChip :status="item.status" /></template>
      <template #item.total_lak="{ item }"><span class="num">{{ lak(item.total_lak) }}</span></template>
      <template #item.balance_lak="{ item }">
        <span class="num" :class="item.balance_lak > 0 && item.status !== 'cancelled' ? 'text-warning font-weight-medium' : 'muted'">
          {{ item.status === 'cancelled' ? '–' : lak(item.balance_lak) }}
        </span>
      </template>
    </ListTable>
  </div>
</template>
