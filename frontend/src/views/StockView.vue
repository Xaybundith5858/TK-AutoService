<script setup>
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { syncQuery } from '../utils/routeQuery';
import { useApp } from '../stores/app';
import { thb, dateTime, date } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ProductPicker from '../components/ProductPicker.vue';
import PartRequestList from '../components/PartRequestList.vue';

const app = useApp();
const { t } = useI18n();
const canManage = app.can('stock.manage');
const showCost = app.can('cost.view');
const tab = ref('balances');
const warehouses = ref([]);
const warehouseId = ref(null);
const lowOnly = ref(false);
// ปุ่มไปแท็บ "ແນະນຳສັ່ງຊື້" (จำนวนหักของจอง/ของกำลังมาแล้ว) — เฉพาะเมื่อเปิดสวิตช์ purchase_insights และดูใบสั่งซื้อได้
const canReorder = app.feat('purchase_insights') && app.can('purchase.view');
const moveType = ref(null);
const moveProduct = ref(null); // OD-1: ดูการเคลื่อนไหวของสินค้าตัวเดียว (API กรอง product_id อยู่แล้ว)
const balTable = ref(null);
// คำขอเบิกงานซ่อม (W-3): แสดงเมื่อเปิดโหมดขอเบิก หรือยังมีคำขอค้าง (ปิดโหมดแล้วคำขอเดิมต้องไม่หาย)
const canIssue = canManage || app.can('jobs.approve');
const requests = ref([]);
const showRequests = computed(() => canIssue && (app.settings?.parts_flow === 'request' || requests.value.length > 0 || tab.value === 'requests'));
async function loadRequests() {
  if (!canIssue) return;
  try { requests.value = (await api.get('/part-requests')).map((r) => ({ ...r, name: r.product?.name, sku: r.product?.sku })); } catch (e) { app.fail(e); }
}
onMounted(loadRequests);
syncQuery({ tab: [tab, ['balances', 'movements', 'docs', ...(canIssue ? ['requests'] : [])]], low: [lowOnly, 'bool'] });

onMounted(async () => {
  try { warehouses.value = (await api.get('/warehouses', { active: 1 })).rows; } catch (e) { app.fail(e); }
});

const balParams = computed(() => ({ warehouse_id: warehouseId.value, low: lowOnly.value ? 1 : null }));
const balHeaders = computed(() => [
  { key: 'sku', title: 'SKU' }, { key: 'name', title: t('c.name') }, { key: 'category_name', title: t('prod.category') },
  { key: 'qty', title: t('stock.onHand'), align: 'end' }, { key: 'min_stock', title: t('prod.minStock'), align: 'end' },
  ...(showCost ? [{ key: 'value_thb', title: t('stock.value'), align: 'end' }] : []),
]);
const moveParams = computed(() => ({ warehouse_id: warehouseId.value, type: moveType.value, product_id: moveProduct.value?.id }));
// ป้ายตัวกรองที่ใช้อยู่ (สินค้าที่เลือกในแท็บเคลื่อนไหวมีป้ายของตัวเองอยู่แล้ว)
const active = computed(() => {
  const wh = warehouses.value.find((w) => w.id === warehouseId.value);
  return [
    warehouseId.value && { key: 'wh', label: `${t('stock.warehouse')}: ${wh?.name || warehouseId.value}`, clear: () => { warehouseId.value = null; } },
    tab.value === 'balances' && lowOnly.value && { key: 'low', label: t('stock.lowOnly'), clear: () => { lowOnly.value = false; } },
    tab.value === 'movements' && moveType.value && { key: 'type', label: `${t('c.type')}: ${t(`move.${moveType.value}`)}`, clear: () => { moveType.value = null; } },
  ].filter(Boolean);
});
const moveHeaders = computed(() => [
  { key: 'created_at', title: t('c.date') }, { key: 'product', title: t('c.item'), sortable: false }, { key: 'type', title: t('c.type') },
  { key: 'qty', title: t('c.qty'), align: 'end' }, ...(showCost ? [{ key: 'unit_cost_thb', title: t('c.cost'), align: 'end' }] : []),
  { key: 'ref_no', title: t('c.docNo') }, { key: 'warehouse', title: t('stock.warehouse'), sortable: false }, { key: 'user', title: t('c.by'), sortable: false },
]);
const MOVE_TYPES = ['receipt', 'sale', 'sale_return', 'supplier_return', 'adjust_in', 'adjust_out', 'damage', 'transfer_in', 'transfer_out', 'repair_issue', 'repair_return'];
const docHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'adjust_date', title: t('c.date') }, { key: 'type', title: t('c.type') },
  { key: 'warehouse', title: t('stock.warehouse'), sortable: false }, { key: 'note', title: t('c.note') }, { key: 'user', title: t('c.by'), sortable: false },
]);

// ----- เอกสารคลัง: ชำรุด / ปรับยอด / ตรวจนับ / โอน -----
const dlg = ref({ show: false, kind: 'damage', warehouse_id: null, to_warehouse_id: null, note: '', lines: [], busy: false });
function openDoc(kind) {
  dlg.value = { show: true, kind, warehouse_id: warehouseId.value || warehouses.value[0]?.id || null, to_warehouse_id: null, note: '', lines: [], busy: false };
}
function addLine(p) {
  if (dlg.value.lines.some((l) => l.product_id === p.id)) return;
  dlg.value.lines.push({ product_id: p.id, sku: p.sku, name: p.name, stock: p.stock_qty, qty: dlg.value.kind === 'count' ? p.stock_qty : 1, sign: 1, reason: '' });
}
const docValid = computed(() => {
  const d = dlg.value;
  if (!d.warehouse_id || !d.lines.length) return false;
  if (d.kind === 'transfer' && (!d.to_warehouse_id || d.to_warehouse_id === d.warehouse_id)) return false;
  return d.lines.every((l) => (d.kind === 'count' ? l.qty !== null && l.qty >= 0 : l.qty > 0));
});
async function saveDoc() {
  const d = dlg.value;
  d.busy = true;
  try {
    if (d.kind === 'transfer') {
      await api.post('/stock/transfers', { from_warehouse_id: d.warehouse_id, to_warehouse_id: d.to_warehouse_id, note: d.note || null, items: d.lines.map((l) => ({ product_id: l.product_id, qty: l.qty })) });
    } else {
      await api.post('/stock/adjustments', {
        type: d.kind, warehouse_id: d.warehouse_id, note: d.note || null,
        items: d.lines.map((l) => (d.kind === 'count'
          ? { product_id: l.product_id, counted_qty: l.qty, reason: l.reason || null }
          : { product_id: l.product_id, qty: d.kind === 'adjust' ? l.qty * l.sign : l.qty, reason: l.reason || null })),
      });
    }
    d.show = false; app.ok();
    balTable.value?.reload();
  } catch (e) { app.fail(e); } finally { d.busy = false; }
}

// ดูเอกสารปรับยอด
const view = ref({ show: false, doc: null });
async function openAdjustment(row) {
  try { view.value = { show: true, doc: await api.get(`/stock/adjustments/${row.id}`) }; } catch (e) { app.fail(e); }
}
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.stock')">
      <v-menu v-if="canManage">
        <template #activator="{ props: mp }"><v-btn variant="flat" v-bind="mp" color="primary" prepend-icon="mdi-plus">{{ $t('stock.newDoc') }}</v-btn></template>
        <v-list density="compact">
          <v-list-item prepend-icon="mdi-clipboard-check-outline" :title="$t('stock.count')" @click="openDoc('count')" />
          <v-list-item prepend-icon="mdi-image-broken-variant" :title="$t('stock.damage')" @click="openDoc('damage')" />
          <v-list-item prepend-icon="mdi-plus-minus-variant" :title="$t('stock.adjust')" @click="openDoc('adjust')" />
          <v-list-item v-if="warehouses.length > 1" prepend-icon="mdi-swap-horizontal" :title="$t('stock.transfer')" @click="openDoc('transfer')" />
        </v-list>
      </v-menu>
    </PageHeader>

    <v-tabs v-model="tab" class="mb-4">
      <v-tab value="balances">{{ $t('stock.balances') }}</v-tab>
      <v-tab value="movements">{{ $t('stock.movements') }}</v-tab>
      <v-tab value="docs">{{ $t('stock.docs') }}</v-tab>
      <v-tab v-if="showRequests" value="requests" data-testid="tab-requests">{{ $t('pr.queue') }}<span v-if="requests.length" class="chip tone-warning ml-2">{{ requests.length }}</span></v-tab>
    </v-tabs>

    <section v-if="tab === 'requests'" class="card card-pad">
      <div class="d-flex align-center mb-2"><span class="muted small">{{ $t('pr.queueHint') }}</span><v-spacer /><v-btn variant="text" icon="mdi-refresh" :aria-label="$t('dsh.refresh')" @click="loadRequests" /></div>
      <div v-if="!requests.length" class="muted text-center pa-6">{{ $t('pr.queueEmpty') }}</div>
      <PartRequestList v-else :rows="requests" :warehouses="warehouses" @changed="loadRequests" />
    </section>

    <ListTable v-else-if="tab === 'balances'" ref="balTable" endpoint="/stock/balances" :headers="balHeaders" :params="balParams" :active="active">
      <template #filters>
        <v-select v-if="warehouses.length > 1" v-model="warehouseId" :items="warehouses" item-title="name" item-value="id" clearable :label="$t('stock.warehouse')" style="max-width: 220px" />
        <v-checkbox v-model="lowOnly" :label="$t('stock.lowOnly')" />
        <v-btn v-if="lowOnly && canReorder" variant="outlined" color="primary" prepend-icon="mdi-cart-arrow-down" :to="{ name: 'purchases', query: { tab: 'suggest' } }" data-testid="stock-reorder">{{ $t('stock.reorder') }}</v-btn>
      </template>
      <template #item.name="{ item }"><span class="font-weight-medium">{{ item.name }}</span><span v-if="!item.is_stocked" class="muted small"> · {{ $t('prod.onDemand') }}</span><div v-if="item.lot_codes" class="muted small">{{ $t('po.lotCode') }}: {{ item.lot_codes }}</div></template>
      <template #item.qty="{ item }">
        <span class="num" :class="{ 'text-error font-weight-bold': item.stock_status === 'out', 'text-warning font-weight-medium': item.stock_status === 'low' }">{{ item.qty }}</span>
        <v-chip v-if="item.stock_status === 'out'" color="error" class="ml-2">{{ $t('stock.out') }}</v-chip>
        <v-chip v-else-if="item.stock_status === 'low'" color="warning" class="ml-2">{{ $t('stock.low') }}</v-chip>
      </template>
      <template #item.min_stock="{ item }"><span class="num muted">{{ item.min_stock }}</span></template>
      <template #item.value_thb="{ item }"><span class="num">{{ thb(item.value_thb) }}</span></template>
    </ListTable>

    <ListTable v-else-if="tab === 'movements'" endpoint="/stock/movements" :headers="moveHeaders" :params="moveParams" :active="active" :searchable="false">
      <template #filters>
        <v-chip v-if="moveProduct" closable size="large" label class="mv-prod" :close-label="$t('c.clear')" @click:close="moveProduct = null"><v-icon start icon="mdi-tag-outline" />{{ moveProduct.sku }} · {{ moveProduct.name }}</v-chip>
        <ProductPicker v-else :label="$t('stock.filterProduct')" class="mv-pick" @pick="(p) => (moveProduct = p)" />
        <v-select v-model="moveType" :items="MOVE_TYPES.map((v) => ({ value: v, title: $t(`move.${v}`) }))" clearable :label="$t('c.type')" style="max-width: 220px" />
        <v-select v-if="warehouses.length > 1" v-model="warehouseId" :items="warehouses" item-title="name" item-value="id" clearable :label="$t('stock.warehouse')" style="max-width: 220px" />
      </template>
      <template #item.created_at="{ item }">{{ dateTime(item.createdAt || item.created_at) }}</template>
      <template #item.product="{ item }"><div class="font-weight-medium">{{ item.product?.name }}</div><div class="small muted">{{ item.product?.sku }}</div></template>
      <template #item.type="{ item }">{{ $t(`move.${item.type}`) }}</template>
      <template #item.qty="{ item }"><span class="num font-weight-medium" :class="item.qty > 0 ? 'text-success' : 'text-error'">{{ item.qty > 0 ? '+' : '' }}{{ item.qty }}</span></template>
      <template #item.unit_cost_thb="{ item }"><span class="num muted">{{ thb(item.unit_cost_thb) }}</span></template>
      <template #item.warehouse="{ item }">{{ item.warehouse?.name }}</template>
      <template #item.user="{ item }">{{ item.user?.full_name }}</template>
    </ListTable>

    <ListTable v-else endpoint="/stock/adjustments" :headers="docHeaders" :searchable="false" clickable @row="openAdjustment">
      <template #item.adjust_date="{ item }">{{ date(item.adjust_date) }}</template>
      <template #item.type="{ item }">{{ $t(`stock.${item.type}`) }}</template>
      <template #item.warehouse="{ item }">{{ item.warehouse?.name }}</template>
      <template #item.user="{ item }">{{ item.user?.full_name }}</template>
    </ListTable>

    <v-dialog v-model="dlg.show" max-width="900">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t(`stock.${dlg.kind}`) }}</v-card-title>
        <v-card-text class="px-5">
          <div class="small muted mb-3">{{ $t(`stock.${dlg.kind}Hint`) }}</div>
          <v-row dense>
            <v-col cols="12" sm="6"><v-select v-model="dlg.warehouse_id" :items="warehouses" item-title="name" item-value="id" :label="dlg.kind === 'transfer' ? $t('stock.fromWarehouse') : $t('stock.warehouse')" /></v-col>
            <v-col v-if="dlg.kind === 'transfer'" cols="12" sm="6"><v-select v-model="dlg.to_warehouse_id" :items="warehouses.filter((w) => w.id !== dlg.warehouse_id)" item-title="name" item-value="id" :label="$t('stock.toWarehouse')" /></v-col>
            <v-col cols="12"><ProductPicker @pick="addLine" /></v-col>
          </v-row>
          <v-table class="mt-2 adj-lines">
            <thead><tr><th>{{ $t('c.item') }}</th><th class="num">{{ $t('stock.onHand') }}</th><th style="width: 200px" class="num">{{ dlg.kind === 'count' ? $t('stock.counted') : $t('c.qty') }}</th><th v-if="dlg.kind !== 'transfer'">{{ $t('c.reason') }}</th><th style="width: 44px" /></tr></thead>
            <tbody>
              <tr v-if="!dlg.lines.length"><td colspan="5" class="text-center muted py-6">{{ $t('sale.emptyItems') }}</td></tr>
              <tr v-for="(l, k) in dlg.lines" :key="l.product_id">
                <td class="al-item"><div class="font-weight-medium">{{ l.name }}</div><div class="small muted">{{ l.sku }}</div></td>
                <td class="num" :data-label="$t('stock.onHand')">{{ l.stock }}</td>
                <td :data-label="dlg.kind === 'count' ? $t('stock.counted') : $t('c.qty')">
                  <div class="d-flex ga-2">
                    <v-btn-toggle v-if="dlg.kind === 'adjust'" v-model="l.sign" mandatory density="compact" variant="outlined" divided>
                      <v-btn :value="1" size="small" :aria-label="$t('stock.increase')">+</v-btn><v-btn :value="-1" size="small" :aria-label="$t('stock.decrease')">−</v-btn>
                    </v-btn-toggle>
                    <MoneyInput v-model="l.qty" :aria-label="$t('c.qty')" />
                  </div>
                  <div v-if="dlg.kind === 'count' && l.qty !== null && l.qty !== l.stock" class="small" :class="l.qty > l.stock ? 'text-success' : 'text-error'">{{ l.qty > l.stock ? '+' : '' }}{{ l.qty - l.stock }}</div>
                </td>
                <td v-if="dlg.kind !== 'transfer'" :data-label="$t('c.reason')"><v-text-field v-model="l.reason" :aria-label="$t('c.reason')" /></td>
                <td class="al-rm"><v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="dlg.lines.splice(k, 1)" /></td>
              </tr>
            </tbody>
          </v-table>
          <v-textarea v-model="dlg.note" :label="$t('c.note')" class="mt-3" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlg.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="dlg.busy" :disabled="!docValid" @click="saveDoc">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="view.show" max-width="640" :persistent="false" class="dlg-view">
      <v-card v-if="view.doc">
        <v-card-title class="pt-4 px-5">
          <div class="text-subtitle-1 font-weight-bold">{{ view.doc.number }} · {{ $t(`stock.${view.doc.type}`) }}</div>
          <div class="text-caption muted">{{ date(view.doc.adjust_date) }} · {{ view.doc.warehouse?.name }} · {{ view.doc.user?.full_name }}</div>
        </v-card-title>
        <v-card-text class="px-5">
          <v-table>
            <thead><tr><th>{{ $t('c.item') }}</th><th class="num">{{ $t('stock.onHand') }}</th><th class="num">{{ $t('stock.change') }}</th><th>{{ $t('c.reason') }}</th></tr></thead>
            <tbody>
              <tr v-for="i in view.doc.items" :key="i.id">
                <td>{{ i.product?.name }}<div class="small muted">{{ i.product?.sku }}</div></td><td class="num">{{ i.system_qty }}</td>
                <td class="num font-weight-medium" :class="i.qty_change > 0 ? 'text-success' : i.qty_change < 0 ? 'text-error' : ''">{{ i.qty_change > 0 ? '+' : '' }}{{ i.qty_change }}</td>
                <td>{{ i.reason }}</td>
              </tr>
            </tbody>
          </v-table>
          <div v-if="view.doc.note" class="mt-3 muted">{{ view.doc.note }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4"><v-spacer /><v-btn variant="text" @click="view.show = false">{{ $t('c.close') }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.mv-pick { max-width: 320px; min-width: 220px; }
.mv-prod { max-width: 340px; }

.small { font-size: var(--fs-xs); }
/* โทรศัพท์: รายการในเอกสารปรับยอดเป็นบล็อกมีป้าย ไม่ต้องเลื่อนตารางข้าง (UX A6) */
@media (max-width: 600px) {
  .adj-lines :deep(table), .adj-lines :deep(tbody) { display: block; }
  .adj-lines :deep(thead) { display: none; }
  .adj-lines :deep(tbody tr) { display: grid; grid-template-columns: 1fr 40px; gap: var(--sp-2) var(--sp-3); padding: var(--sp-3) 0; border-bottom: 1px solid var(--c-border); }
  .adj-lines :deep(.v-table__wrapper > table > tbody > tr > td) { display: block; height: auto !important; padding: 0 !important; border: 0 !important; grid-column: 1 / -1; text-align: left; }
  .adj-lines :deep(.v-table__wrapper > table > tbody > tr > td.num) { display: flex; justify-content: space-between; align-items: baseline; }
  .adj-lines :deep(.v-table__wrapper > table > tbody > tr > td.al-item) { grid-column: 1; }
  .adj-lines :deep(.v-table__wrapper > table > tbody > tr > td.al-rm) { grid-column: 2; grid-row: 1; }
  .adj-lines :deep(td[data-label])::before { content: attr(data-label); display: block; margin-bottom: 2px; font-size: var(--fs-xs); color: var(--c-muted); }
  .adj-lines :deep(td[colspan]) { padding: var(--sp-5) 0 !important; text-align: center; }
}
</style>
