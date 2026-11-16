<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { syncQuery } from '../utils/routeQuery';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, date, today, rateUnit } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import StatStrip from '../components/StatStrip.vue';
import StatusChip from '../components/StatusChip.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ProductPicker from '../components/ProductPicker.vue';
import D from '../utils/decimal';
import DateField from '../components/DateField.vue';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const canManage = app.can('purchase.manage');
const showMoney = app.can('cost.view');
const status = ref(null);
syncQuery({ status: [status, ['ordered', 'partial', 'received', 'cancelled']] });
const params = computed(() => ({ status: status.value }));
const suppliers = ref([]);

onMounted(async () => {
  try { suppliers.value = (await api.get('/suppliers', { active: 1, limit: 500 })).rows; } catch (e) { app.fail(e); }
});

const headers = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'order_date', title: t('c.date') }, { key: 'supplier', title: t('po.supplier'), sortable: false },
  { key: 'status', title: t('c.status') },
  ...(showMoney ? [{ key: 'total_amount', title: t('c.total'), align: 'end' }, { key: 'payable', title: t('po.payable'), align: 'end', sortable: false }] : []),
]);
const payable = (p) => D.sub(p.received_amount, p.paid_amount);

// ----- สร้าง PO -----
const dlg = ref({ show: false, busy: false });
const f = ref({});
function open() {
  f.value = { supplier_id: null, order_date: today(), expected_date: '', currency: 'THB', exchange_rate: null, is_import: false, shipping_amount: null, note: '', items: [] };
  dlg.value = { show: true, busy: false };
}
watch(() => f.value.supplier_id, (id) => {
  const s = suppliers.value.find((x) => x.id === id);
  if (s) { f.value.currency = s.currency; f.value.is_import = s.currency !== 'THB'; }
});
watch(() => f.value.currency, (c) => { f.value.exchange_rate = c === 'THB' ? null : app.rates[c] || null; });
function addItem(p) {
  if (f.value.items.some((i) => i.product_id === p.id)) return;
  f.value.items.push({ product_id: p.id, sku: p.sku, name: p.name, qty: 1, unit_price: f.value.currency === 'THB' && p.cost_price ? D.fromCents(p.cost_price) : null });
}
// ยอดรวมแสดงผล: คูณด้วยจำนวนเต็มของ "สตางค์" เพื่อไม่ใช้ float
const cents = (v) => { const [i, d = ''] = String(v || '0').split('.'); return BigInt(i || '0') * 100n + BigInt((d + '00').slice(0, 2)); };
const total = computed(() => {
  const c = (f.value.items?.reduce((a, i) => a + cents(i.unit_price) * BigInt(i.qty || 0), 0n) || 0n) + cents(f.value.shipping_amount);
  return `${c / 100n}.${String(c % 100n).padStart(2, '0')}`;
});
const valid = computed(() => f.value.supplier_id && f.value.items?.length && f.value.items.every((i) => i.qty > 0 && i.unit_price !== null) && (f.value.currency === 'THB' || f.value.exchange_rate));
async function save() {
  dlg.value.busy = true;
  try {
    const po = await api.post('/purchase-orders', {
      ...f.value, expected_date: f.value.expected_date || null, shipping_amount: f.value.shipping_amount || 0, exchange_rate: f.value.currency === 'LAK' ? undefined : f.value.exchange_rate,
      items: f.value.items.map((i) => ({ product_id: i.product_id, qty: i.qty, unit_price: i.unit_price })),
    });
    app.ok();
    router.push(`/purchases/${po.id}`);
  } catch (e) { app.fail(e); } finally { dlg.value.busy = false; }
}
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
    <StatStrip :items="stats" :active="status || ''" @pick="pick" />
    <ListTable endpoint="/purchase-orders" :headers="headers" :params="params" clickable @row="(r) => router.push(`/purchases/${r.id}`)">
      <template #filters>
        <v-select
          v-model="status" clearable :label="$t('c.status')" style="max-width: 200px"
          :items="['ordered', 'partial', 'received', 'cancelled'].map((v) => ({ value: v, title: $t(`st.${v}`) }))"
        />
      </template>
      <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
      <template #item.supplier="{ item }">{{ item.supplier?.name }}</template>
      <template #item.status="{ item }"><StatusChip :status="item.status" /></template>
      <template #item.total_amount="{ item }"><span class="num">{{ cur(item.total_amount, item.currency) }}</span></template>
      <template #item.payable="{ item }">
        <span class="num" :class="Number(payable(item)) > 0 ? 'text-warning font-weight-medium' : 'muted'">{{ item.status === 'cancelled' ? '–' : cur(payable(item), item.currency) }}</span>
      </template>
    </ListTable>

    <v-dialog v-model="dlg.show" max-width="900">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('po.new') }}</v-card-title>
        <v-card-text class="px-5">
          <v-row dense>
            <v-col cols="12" sm="6"><v-autocomplete v-model="f.supplier_id" :items="suppliers" item-title="name" item-value="id" :label="$t('po.supplier') + ' *'" /></v-col>
            <v-col cols="6" sm="3"><DateField v-model="f.order_date" :label="$t('c.date')" /></v-col>
            <v-col cols="6" sm="3"><DateField v-model="f.expected_date" :label="$t('po.expected')" /></v-col>
            <v-col cols="6" sm="3"><v-select v-model="f.currency" :items="app.currencies.map((c) => c.code)" :label="$t('c.currency')" /></v-col>
            <v-col v-if="f.currency !== 'THB'" cols="6" sm="3"><MoneyInput v-model="f.exchange_rate" :decimals="4" :label="$t('pay.rate') + ' *'" :suffix="rateUnit(f.currency)" /></v-col>
            <v-col cols="12" sm="3"><v-switch v-model="f.is_import" :label="$t('po.isImport')" /></v-col>
            <v-col cols="12"><ProductPicker @pick="addItem" /></v-col>
          </v-row>
          <v-table class="mt-2">
            <thead><tr><th>{{ $t('c.item') }}</th><th class="num" style="width: 120px">{{ $t('c.qty') }}</th><th class="num" style="width: 200px">{{ $t('po.unitPrice') }} ({{ f.currency }})</th><th style="width: 44px" /></tr></thead>
            <tbody>
              <tr v-if="!f.items?.length"><td colspan="4" class="text-center muted py-6">{{ $t('sale.emptyItems') }}</td></tr>
              <tr v-for="(i, k) in f.items" :key="i.product_id">
                <td><div class="font-weight-medium">{{ i.name }}</div><div class="text-caption muted">{{ i.sku }}</div></td>
                <td><MoneyInput v-model="i.qty" :aria-label="$t('c.qty')" /></td>
                <td><MoneyInput v-model="i.unit_price" :decimals="f.currency === 'LAK' ? 0 : 2" :aria-label="$t('po.unitPrice')" @update:model-value="i.unit_price = $event === null ? null : String($event)" /></td>
                <td><v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="f.items.splice(k, 1)" /></td>
              </tr>
            </tbody>
          </v-table>
          <div class="d-flex justify-end align-center mt-3 ga-3">
            <span class="muted small">{{ $t('po.shippingHint') }}</span>
            <MoneyInput v-model="f.shipping_amount" :decimals="f.currency === 'LAK' ? 0 : 2" :label="$t('po.shipping')" :suffix="f.currency" hide-details style="max-width: 220px" />
          </div>
          <div class="d-flex justify-end mt-3 font-weight-bold"><span class="mr-6">{{ $t('c.grandTotal') }}</span><span class="num">{{ cur(total, f.currency) }}</span></div>
          <v-textarea v-model="f.note" :label="$t('c.note')" class="mt-3" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlg.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="dlg.busy" :disabled="!valid" @click="save">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>
