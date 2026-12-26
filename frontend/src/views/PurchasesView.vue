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
import RfqDialog from '../components/RfqDialog.vue';
import ReorderSuggestions from '../components/ReorderSuggestions.vue';
import PurchaseDashboard from '../components/PurchaseDashboard.vue';
import D from '../utils/decimal';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const canManage = app.can('purchase.manage');
const showMoney = app.can('cost.view');
const status = ref(null);
const view = ref('orders'); // orders | overview | suggest | rfq | history
const rfqStatus = ref(null);
// สวิตช์ฟังก์ชัน (C64): ภาพรวม/แนะนำสั่งซื้อ = purchase_insights · ใบขอราคา = rfq
const fInsights = app.feat('purchase_insights');
const fRfq = app.feat('rfq');
const VIEWS = ['orders', ...(fInsights ? ['overview', 'suggest'] : []), ...(fRfq ? ['rfq'] : []), 'history'];
syncQuery({ status: [status, ['ordered', 'partial', 'received', 'cancelled']], tab: [view, VIEWS], rs: [rfqStatus, ['open', 'closed', 'cancelled']] });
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

// ----- ใบขอราคา (P2) -----
const rfqDlg = ref(null);
const rfqParams = computed(() => ({ status: rfqStatus.value }));
const rfqHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'rfq_date', title: t('c.date') }, { key: 'status', title: t('c.status') },
  { key: 'item_count', title: t('rfq.colItems'), align: 'end', sortable: false }, { key: 'quotes', title: t('rfq.colQuotes'), align: 'end', sortable: false },
  { key: 'needed_by', title: t('rfq.neededBy') }, { key: 'user', title: t('c.by'), sortable: false },
]);
const onRfqSaved = (r) => router.push(`/rfqs/${r.id}`);

// ----- แนะนำสั่งซื้อ (P3) → PO ต่อ supplier / ใบขอราคา -----
const fromSuggest = (sid, items) => spo.value?.openPrefill(sid, items);
const rfqFromSuggest = (prefill) => rfqDlg.value?.open(prefill);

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
      <v-btn v-if="canManage && view === 'rfq'" variant="flat" color="primary" prepend-icon="mdi-plus" @click="rfqDlg.open()">{{ $t('rfq.new') }}</v-btn>
      <v-btn v-else-if="canManage" variant="flat" color="primary" prepend-icon="mdi-plus" @click="open">{{ $t('po.new') }}</v-btn>
    </PageHeader>
    <v-tabs v-model="view" color="primary" density="compact" class="mb-4">
      <v-tab value="orders">{{ $t('ph.orders') }}</v-tab>
      <v-tab v-if="fInsights" value="overview"><v-icon icon="mdi-view-dashboard-outline" size="16" class="mr-1" />{{ $t('pd.tab') }}</v-tab>
      <v-tab v-if="fInsights" value="suggest"><v-icon icon="mdi-lightbulb-on-outline" size="16" class="mr-1" />{{ $t('sug.tab') }}</v-tab>
      <v-tab v-if="fRfq" value="rfq"><v-icon icon="mdi-file-question-outline" size="16" class="mr-1" />{{ $t('rfq.tab') }}</v-tab>
      <v-tab value="history"><v-icon icon="mdi-history" size="16" class="mr-1" />{{ $t('ph.title') }}</v-tab>
    </v-tabs>
    <PurchaseDashboard v-if="view === 'overview'" />
    <PurchaseHistory v-else-if="view === 'history'" :suppliers="suppliers" @reorder="reorder" />
    <ReorderSuggestions v-else-if="view === 'suggest'" :suppliers="suppliers" :can-rfq="fRfq" @create-po="fromSuggest" @create-rfq="rfqFromSuggest" />
    <template v-else-if="view === 'rfq'">
      <div class="small muted mb-3">{{ $t('rfq.tabHint') }}</div>
      <ListTable endpoint="/rfqs" :headers="rfqHeaders" :params="rfqParams" :active="rfqStatus ? [{ key: 'rs', label: `${$t('c.status')}: ${$t(`st.${rfqStatus}`)}`, clear: () => (rfqStatus = null) }] : []" clickable @row="(r) => router.push(`/rfqs/${r.id}`)">
        <template #filters>
          <v-select v-model="rfqStatus" clearable :label="$t('c.status')" style="max-width: 200px" :items="['open', 'closed', 'cancelled'].map((v) => ({ value: v, title: $t(`st.${v}`) }))" />
        </template>
        <template #item.rfq_date="{ item }">{{ date(item.rfq_date) }}</template>
        <template #item.needed_by="{ item }">{{ item.needed_by ? date(item.needed_by) : '–' }}</template>
        <template #item.status="{ item }"><StatusChip :status="item.status" /></template>
        <template #item.item_count="{ item }"><span class="num">{{ item.item_count }}</span><span v-if="Number(item.ordered_count)" class="small muted"> · {{ $t('rfq.orderedN', { n: item.ordered_count }) }}</span></template>
        <template #item.quotes="{ item }"><span class="num" :class="Number(item.quote_count) ? '' : 'muted'">{{ item.quote_count }} / {{ item.supplier_count }}</span></template>
        <template #item.user="{ item }">{{ item.user?.full_name }}</template>
      </ListTable>
    </template>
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
    <RfqDialog v-if="canManage" ref="rfqDlg" :suppliers="suppliers" @saved="onRfqSaved" />
  </div>
</template>
