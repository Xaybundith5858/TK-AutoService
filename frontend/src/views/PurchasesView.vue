<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { syncQuery } from '../utils/routeQuery';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, date } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import StatStrip from '../components/StatStrip.vue';
import StatusChip from '../components/StatusChip.vue';
import SmartPoDialog from '../components/SmartPoDialog.vue';
import PurchaseHistory from '../components/PurchaseHistory.vue';
import D from '../utils/decimal';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const canManage = app.can('purchase.manage');
const showMoney = app.can('cost.view');
const status = ref(null);
const view = ref('orders'); // orders | history
syncQuery({ status: [status, ['ordered', 'partial', 'received', 'cancelled']], tab: [view, ['orders', 'history']] });
const params = computed(() => ({ status: status.value }));
const suppliers = ref([]);

onMounted(async () => {
  try { suppliers.value = (await api.get('/suppliers', { active: 1, limit: 500 })).rows; } catch (e) { app.fail(e); }
  // ปุ่ม "สั่งซ้ำ" จากหน้ารายละเอียด PO → ส่งเลข PO มาทาง history.state (ไม่ใส่ในลิงก์ — แก้ลิงก์แล้วหน้าโหลดใหม่ dialog หาย)
  const rid = window.history.state?.reorder;
  const only = window.history.state?.only;
  if (canManage && rid) {
    window.history.replaceState({ ...window.history.state, reorder: undefined, only: undefined }, '');
    spo.value?.openReorder(Number(rid), Array.isArray(only) ? only.map(Number) : null);
  }
});

const headers = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'order_date', title: t('c.date') }, { key: 'supplier', title: t('po.supplier'), sortable: false },
  { key: 'status', title: t('c.status') },
  ...(showMoney ? [{ key: 'total_amount', title: t('c.total'), align: 'end' }, { key: 'payable', title: t('po.payable'), align: 'end', sortable: false }] : []),
]);
const payable = (p) => D.sub(p.received_amount, p.paid_amount);

// ----- สร้าง PO (Smart PO) / สั่งซ้ำ -----
const spo = ref(null);
const categories = ref([]);
async function open() {
  spo.value?.open();
  if (!categories.value.length && app.can('products.manage')) {
    try { categories.value = (await api.get('/categories', { active: 1, limit: 200 })).rows; } catch (e) { app.fail(e); }
  }
}
const reorder = (poId) => spo.value?.openReorder(poId);
const onSaved = (po) => router.push(`/purchases/${po.id}`);
const stats = computed(() => ['ordered', 'partial', 'received', 'cancelled'].map((st, i) => ({
  key: st, label: t(`st.${st}`), icon: ['mdi-file-clock-outline', 'mdi-truck-fast-outline', 'mdi-package-variant-closed-check', 'mdi-close-circle-outline'][i],
  tone: ['info', 'warning', 'success', 'neutral'][i], endpoint: '/purchase-orders', params: { status: st }, filter: { status: st },
})));
function pick(i) { status.value = i?.filter.status || null; }
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.purchases')">
      <v-btn variant="flat" v-if="canManage" color="primary" prepend-icon="mdi-plus" @click="open">{{ $t('po.new') }}</v-btn>
    </PageHeader>
    <v-tabs v-model="view" color="primary" density="compact" class="mb-4">
      <v-tab value="orders">{{ $t('ph.orders') }}</v-tab>
      <v-tab value="history"><v-icon icon="mdi-history" size="16" class="mr-1" />{{ $t('ph.title') }}</v-tab>
    </v-tabs>
    <PurchaseHistory v-if="view === 'history'" :suppliers="suppliers" @reorder="reorder" />
    <template v-else>
    <StatStrip :items="stats" :active="status || ''" @pick="pick" />
    <ListTable endpoint="/purchase-orders" :headers="headers" :params="params" :active="status ? [{ key: 'status', label: `${$t('c.status')}: ${$t(`st.${status}`)}`, clear: () => (status = null) }] : []" clickable @row="(r) => router.push(`/purchases/${r.id}`)">
      <template #filters>
        <v-select
          v-model="status" clearable :label="$t('c.status')" style="max-width: 200px"
          :items="['ordered', 'partial', 'received', 'cancelled'].map((v) => ({ value: v, title: $t(`st.${v}`) }))"
        />
      </template>
      <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
      <template #item.supplier="{ item }">{{ item.supplier?.name }}</template>
      <template #item.status="{ item }"><StatusChip :status="item.status" /><v-chip v-if="Number(item.unpriced_count) && item.status === 'ordered'" size="x-small" color="warning" variant="tonal" class="ml-1">{{ $t('po.unpricedChip', { n: item.unpriced_count }) }}</v-chip></template>
      <template #item.total_amount="{ item }"><span class="num">{{ cur(item.total_amount, item.currency) }}</span></template>
      <template #item.payable="{ item }">
        <span class="num" :class="Number(payable(item)) > 0 ? 'text-warning font-weight-medium' : 'muted'">{{ item.status === 'cancelled' ? '–' : cur(payable(item), item.currency) }}</span>
      </template>
    </ListTable>

    </template>
    <SmartPoDialog ref="spo" :suppliers="suppliers" :categories="categories" @saved="onSaved" />
  </div>
</template>
