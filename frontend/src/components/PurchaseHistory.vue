<script setup>
// ประวัติการซื้อ: ทุกรายการ PO ที่ไม่ยกเลิก (ชื่อ/รหัสตามที่สั่งตอนนั้น) กรอง supplier / สินค้า / ช่วงวันที่ / คำค้น
// เลือกสินค้า → สรุปราคาซื้อ (ล่าสุด ต่ำสุด สูงสุด) + เส้นแนวโน้มราคา · ปุ่ม "สั่งซ้ำ" สร้าง PO ใหม่จาก PO นั้น
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, date } from '../utils/format';
import ListTable from './ListTable.vue';
import ProductPicker from './ProductPicker.vue';
import DateField from './DateField.vue';
import Spark from './charts/Spark.vue';

const props = defineProps({ suppliers: { type: Array, default: () => [] } });
const emit = defineEmits(['reorder']);
const app = useApp();
const router = useRouter();
const { t } = useI18n();
const showMoney = app.can('cost.view');
const canManage = app.can('purchase.manage');

const supplierId = ref(null);
const product = ref(null);
const from = ref('');
const to = ref('');
const params = computed(() => ({ supplier_id: supplierId.value || undefined, product_id: product.value?.id, from: from.value || undefined, to: to.value || undefined }));

const headers = computed(() => [
  { key: 'order_date', title: t('c.date'), sortable: false }, { key: 'po_number', title: t('c.docNo'), sortable: false },
  { key: 'supplier', title: t('po.supplier'), sortable: false }, { key: 'item', title: t('c.item'), sortable: false },
  { key: 'supplier_code', title: t('spo.supplierCode'), sortable: false }, { key: 'qty', title: t('c.qty'), align: 'end', sortable: false },
  ...(showMoney ? [{ key: 'unit_price', title: t('po.unitPrice'), align: 'end', sortable: false }, { key: 'line_total', title: t('c.total'), align: 'end', sortable: false }] : []),
  ...(canManage ? [{ key: 'actions', title: '', sortable: false, width: 120 }] : []),
]);

// ----- สรุปราคาเมื่อเลือกสินค้า -----
const trend = ref(null);
const toC = (v) => { const [i, d = ''] = String(v ?? '0').split('.'); return BigInt(i || '0') * 100n + BigInt((d + '00').slice(0, 2)); };
watch(params, async (p) => {
  trend.value = null;
  if (!p.product_id || !showMoney) return;
  try {
    // รายการที่ยังไม่มีราคา (D44) ไม่นับในสถิติราคา
    const rows = (await api.get('/purchase-history', { ...p, limit: 200 })).rows.filter((r) => r.unit_price !== null);
    const byCur = new Map();
    for (const r of rows) (byCur.get(r.currency) || byCur.set(r.currency, []).get(r.currency)).push(r);
    // สกุลที่ซื้อบ่อยที่สุด (ราคาคนละสกุลเทียบกันตรง ๆ ไม่ได้)
    const [currency, list] = [...byCur.entries()].sort((a, b) => b[1].length - a[1].length)[0] || [];
    if (!list) { trend.value = { empty: true }; return; }
    const prices = list.map((r) => toC(r.unit_price));
    const min = list[prices.indexOf(prices.reduce((a, b) => (b < a ? b : a)))];
    const max = list[prices.indexOf(prices.reduce((a, b) => (b > a ? b : a)))];
    const qty = list.reduce((a, r) => a + r.qty, 0);
    trend.value = { currency, last: list[0], min, max, times: list.length, qty, spark: [...list].reverse().map((r) => r.unit_price), others: byCur.size - 1 };
  } catch (e) { app.fail(e); }
}, { deep: true });

function clearAll() { supplierId.value = null; product.value = null; from.value = ''; to.value = ''; }
const filtered = computed(() => !!(supplierId.value || product.value || from.value || to.value));
</script>

<template>
  <div>
    <div v-if="product && trend && !trend.empty" class="trend card">
      <div class="trend-name">
        <div class="text-caption muted">{{ $t('ph.priceOf') }}</div>
        <div class="font-weight-medium text-truncate">{{ product.name }}</div>
        <div class="text-caption muted num">{{ product.sku }}</div>
      </div>
      <div class="trend-kpi"><div class="text-caption muted">{{ $t('ph.last') }}</div><div class="num font-weight-bold">{{ cur(trend.last.unit_price, trend.currency) }}</div><div class="text-caption muted">{{ date(trend.last.order_date) }} · {{ trend.last.supplier?.name }}</div></div>
      <div class="trend-kpi"><div class="text-caption muted">{{ $t('ph.min') }}</div><div class="num">{{ cur(trend.min.unit_price, trend.currency) }}</div><div class="text-caption muted">{{ date(trend.min.order_date) }} · {{ trend.min.supplier?.name }}</div></div>
      <div class="trend-kpi"><div class="text-caption muted">{{ $t('ph.max') }}</div><div class="num">{{ cur(trend.max.unit_price, trend.currency) }}</div><div class="text-caption muted">{{ date(trend.max.order_date) }} · {{ trend.max.supplier?.name }}</div></div>
      <div class="trend-kpi"><div class="text-caption muted">{{ $t('ph.bought') }}</div><div class="num">{{ $t('ph.timesQty', { n: trend.times, q: trend.qty }) }}</div></div>
      <div class="trend-spark"><Spark :values="trend.spark" /><div v-if="trend.others" class="text-caption muted">{{ $t('ph.otherCur', { n: trend.others }) }}</div></div>
    </div>

    <ListTable endpoint="/purchase-history" :headers="headers" :mobile="{ title: 'item', sub: ['po_number', 'order_date'] }" :params="params" :empty-text="$t('ph.empty')" clickable @row="(r) => router.push(`/purchases/${r.po_id}`)">
      <template #filters>
        <v-autocomplete v-model="supplierId" :items="suppliers" item-title="name" item-value="id" clearable :label="$t('po.supplier')" style="min-width: 200px; max-width: 240px" />
        <div style="min-width: 240px; max-width: 320px; flex: 1">
          <v-chip v-if="product" closable class="mt-2" @click:close="product = null">{{ product.sku }} · {{ product.name }}</v-chip>
          <ProductPicker v-else :label="$t('ph.product')" @pick="product = $event" />
        </div>
        <DateField v-model="from" :label="$t('c.from')" style="max-width: 160px" />
        <DateField v-model="to" :label="$t('c.to')" style="max-width: 160px" />
        <v-btn v-if="filtered" variant="text" size="small" @click="clearAll">{{ $t('c.clear') }}</v-btn>
      </template>
      <template #item.order_date="{ item }"><span class="nowrap">{{ date(item.order_date) }}</span></template>
      <template #item.po_number="{ item }"><span class="num nowrap">{{ item.po_number }}</span></template>
      <template #item.supplier="{ item }">{{ item.supplier?.name }}</template>
      <template #item.item="{ item }">
        <div class="d-flex align-center ga-2">
          <img v-if="item.image" :src="item.image" alt="" class="thumb" loading="lazy">
          <div v-else class="thumb ph"><v-icon icon="mdi-image-outline" size="16" /></div>
          <div class="min-w-0">
            <div class="font-weight-medium">{{ item.name }}</div>
            <div class="text-caption muted"><span class="num">{{ item.sku }}</span><template v-if="item.mpn"> · {{ item.mpn }}</template>
              <template v-if="item.current_name && item.current_name !== item.name"> · {{ $t('ph.nowNamed', { name: item.current_name }) }}</template></div>
          </div>
        </div>
      </template>
      <template #item.supplier_code="{ item }"><span class="num">{{ item.supplier_code || '–' }}</span></template>
      <template #item.qty="{ item }">
        <span class="num">{{ item.qty }}</span> <span class="text-caption muted">{{ item.purchase_unit }}</span>
        <div v-if="item.conversion_factor > 1" class="text-caption muted">× {{ item.conversion_factor }}</div>
      </template>
      <template #item.unit_price="{ item }">
        <span v-if="item.unit_price === null" class="small text-warning">{{ $t('po.noPriceYet') }}</span><span v-else class="num">{{ cur(item.unit_price, item.currency) }}</span>
        <div v-if="Number(item.discount_amount) || Number(item.tax_amount)" class="text-caption muted">
          <template v-if="Number(item.discount_amount)">− {{ cur(item.discount_amount, item.currency) }}</template>
          <template v-if="Number(item.tax_amount)"> + VAT {{ cur(item.tax_amount, item.currency) }}</template>
        </div>
      </template>
      <template #item.line_total="{ item }"><span class="num font-weight-medium">{{ cur(item.line_total, item.currency) }}</span></template>
      <template #item.actions="{ item }">
        <v-btn variant="text" size="small" color="primary" prepend-icon="mdi-repeat" @click.stop="emit('reorder', item.po_id)">{{ $t('ph.reorder') }}</v-btn>
      </template>
    </ListTable>
  </div>
</template>

<style scoped>
.trend { display: grid; grid-template-columns: minmax(160px, 1.4fr) repeat(4, minmax(110px, 1fr)) 140px; gap: var(--sp-4); align-items: center; padding: var(--sp-3) var(--sp-4); margin-bottom: var(--sp-4); }
.trend-name { min-width: 0; }
.trend-spark { height: 40px; }
.thumb { width: 36px; height: 36px; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--c-border); display: block; flex: 0 0 36px; }
.thumb.ph { display: grid; place-items: center; color: var(--c-muted); background: var(--c-bg); }
.nowrap { white-space: nowrap; }
.min-w-0 { min-width: 0; }
@media (max-width: 1100px) { .trend { grid-template-columns: repeat(2, minmax(0, 1fr)); } .trend-name { grid-column: 1 / -1; } }
</style>
