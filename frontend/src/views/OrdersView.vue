<script setup>
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { syncQuery } from '../utils/routeQuery';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { thb, date, today } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import StatStrip from '../components/StatStrip.vue';
import StatusChip from '../components/StatusChip.vue';
import DateField from '../components/DateField.vue';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const status = ref(null);
const kind = ref(null); // ประเภทบิล ขาย / สั่งจอง / งานซ่อม / งานติดตั้ง (C58)
const KINDS = ['sale', 'preorder', 'repair', 'install'];
const KIND_UI = { sale: ['mdi-cart-outline', 'primary'], preorder: ['mdi-clock-outline', 'warning'], repair: ['mdi-wrench-outline', 'info'], install: ['mdi-car-cog', 'success'] };
const unpaid = ref(false);
const ready = ref(false); // ของพร้อม รอลูกค้ามารับ (C25)
const late = ref(false); // เกินกำหนดรับ (D18)
const from = ref('');
const to = ref('');
syncQuery({ from, to, kind: [kind, KINDS], status: [status, ['open', 'partial', 'delivered', 'cancelled']], ready: [ready, 'bool'], unpaid: [unpaid, 'bool'], late: [late, 'bool'] });
const params = computed(() => ({ kind: kind.value, status: status.value, unpaid: unpaid.value ? 1 : null, ready: ready.value ? 1 : null, pickup_overdue: late.value ? 1 : null, from: from.value, to: to.value }));
const headers = computed(() => [
  { key: 'number', title: t('c.docNo') },
  { key: 'bill_kind', title: t('c.type'), sortable: false },
  { key: 'order_date', title: t('c.date') },
  { key: 'customer', title: t('c.customer'), sortable: false },
  { key: 'status', title: t('c.status') },
  { key: 'total_thb', title: t('c.total'), align: 'end' },
  { key: 'balance_thb', title: t('c.balance'), align: 'end' },
]);
const day = today();
const stats = computed(() => [
  { key: 'today', label: t('ls.billsToday'), icon: 'mdi-calendar-today', tone: 'primary', endpoint: '/sales-orders', params: { from: day, to: day }, filter: { from: day, to: day } },
  { key: 'ready', label: t('sale.readyPickup'), icon: 'mdi-package-variant-closed-check', tone: 'success', endpoint: '/sales-orders', params: { ready: 1 }, filter: { ready: true } },
  { key: 'late', label: t('sale.pickupOverdue'), icon: 'mdi-calendar-alert', tone: 'error', endpoint: '/sales-orders', params: { pickup_overdue: 1 }, filter: { late: true } },
  { key: 'open', label: t('st.open'), icon: 'mdi-progress-clock', tone: 'info', endpoint: '/sales-orders', params: { status: 'open' }, filter: { status: 'open' } },
  { key: 'partial', label: t('st.partial'), icon: 'mdi-truck-outline', tone: 'warning', endpoint: '/sales-orders', params: { status: 'partial' }, filter: { status: 'partial' } },
  { key: 'unpaid', label: t('sale.unpaidOnly'), icon: 'mdi-cash-clock', tone: 'error', endpoint: '/sales-orders', params: { unpaid: 1 }, filter: { unpaid: true } },
]);
const picked = ref('');
function pick(i) {
  picked.value = i?.key || '';
  const f = i?.filter || {};
  kind.value = null; status.value = f.status || null; unpaid.value = !!f.unpaid; ready.value = !!f.ready; late.value = !!f.late; from.value = f.from || ''; to.value = f.to || '';
}
// ป้ายตัวกรองที่ใช้อยู่ (กด × ลบทีละอัน / ล้างทั้งหมด)
const off = (fn) => () => { fn(); picked.value = ''; };
const active = computed(() => [
  kind.value && { key: 'kind', label: `${t('c.type')}: ${t(`bk.${kind.value}`)}`, clear: off(() => { kind.value = null; }) },
  status.value && { key: 'status', label: `${t('c.status')}: ${t(`st.${status.value}`)}`, clear: off(() => { status.value = null; }) },
  from.value && { key: 'from', label: `${t('c.from')} ${date(from.value)}`, clear: off(() => { from.value = ''; }) },
  to.value && { key: 'to', label: `${t('c.to')} ${date(to.value)}`, clear: off(() => { to.value = ''; }) },
  unpaid.value && { key: 'unpaid', label: t('sale.unpaidOnly'), clear: off(() => { unpaid.value = false; }) },
  ready.value && { key: 'ready', label: t('sale.readyPickup'), clear: off(() => { ready.value = false; }) },
  late.value && { key: 'late', label: t('sale.pickupOverdue'), clear: off(() => { late.value = false; }) },
].filter(Boolean));
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.orders')">
      <v-btn variant="flat" v-if="app.can('sales.manage')" color="primary" prepend-icon="mdi-plus" to="/sell/order">{{ $t(app.settings.credit_enabled ? 'sale.newOrder' : 'sale.newPreorder') }}</v-btn>
    </PageHeader>
    <StatStrip :items="stats" :active="picked" @pick="pick" />
    <ListTable endpoint="/sales-orders" :headers="headers" :params="params" :active="active" clickable @row="(r) => router.push(`/orders/${r.id}`)">
      <template #filters>
        <v-select
          v-model="kind" clearable :label="$t('c.type')" style="max-width: 170px" data-testid="kind-filter"
          :items="KINDS.map((v) => ({ value: v, title: $t(`bk.${v}`) }))"
        />
        <v-select
          v-model="status" clearable :label="$t('c.status')" style="max-width: 180px"
          :items="['open', 'partial', 'delivered', 'cancelled'].map((v) => ({ value: v, title: $t(`st.${v}`) }))"
        />
        <DateField v-model="from" :label="$t('c.from')" style="max-width: 160px" />
        <DateField v-model="to" :label="$t('c.to')" style="max-width: 160px" />
        <v-checkbox v-model="unpaid" :label="$t('sale.unpaidOnly')" />
      </template>
      <template #item.bill_kind="{ item }">
        <v-chip v-if="item.bill_kind" size="small" variant="tonal" :color="KIND_UI[item.bill_kind][1]" :prepend-icon="KIND_UI[item.bill_kind][0]" class="bill-kind">{{ $t(`bk.${item.bill_kind}`) }}</v-chip>
      </template>
      <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
      <template #item.customer="{ item }">
        {{ item.customer?.name || $t('c.walkIn') }}
        <div v-if="Number(item.contact_count) || item.pickup_deadline" class="small muted">
          <template v-if="Number(item.contact_count)"><v-icon icon="mdi-phone-outline" size="12" /> {{ item.contact_count }}</template>
          <span v-if="item.pickup_deadline" :class="{ 'text-error': ['open', 'partial'].includes(item.status) && item.pickup_deadline < day }"> · {{ $t('sale.pickupDeadline') }} {{ date(item.pickup_deadline) }}</span>
        </div>
      </template>
      <template #item.status="{ item }"><StatusChip :status="item.status" /></template>
      <template #item.total_thb="{ item }"><span class="num">{{ thb(item.total_thb) }}</span></template>
      <template #item.balance_thb="{ item }">
        <span class="num" :class="item.balance_thb > 0 && item.status !== 'cancelled' ? 'text-warning font-weight-medium' : 'muted'">
          {{ item.status === 'cancelled' ? '–' : thb(item.balance_thb) }}
        </span>
      </template>
    </ListTable>
  </div>
</template>
