<script setup>
// ชุดสินค้า: ปุ่มลัดในหน้าขาย (เช่น โช้คคู่หน้า + คู่หลัง, ล้อ 4 วง)
// ชุดไม่มีราคาของตัวเอง → ราคาชุด = ผลรวมราคาสินค้าในชุด ไม่ต้องดูแลราคาสองที่
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, locName } from '../utils/format';
import ListTable from './ListTable.vue';
import ProductPicker from './ProductPicker.vue';
import MoneyInput from './MoneyInput.vue';

const props = defineProps({ categories: { type: Array, default: () => [] }, brands: { type: Array, default: () => [] } });
const app = useApp();
const { t, locale } = useI18n();
const canWrite = app.can('products.manage');
const table = ref(null);

const headers = computed(() => [
  { key: 'code', title: t('c.code') }, { key: 'name', title: t('c.name') }, { key: 'items', title: t('set.items'), sortable: false },
  { key: 'price', title: t('set.price'), align: 'end', sortable: false }, { key: 'available', title: t('set.available'), align: 'end' },
]);
const sumRetail = (s) => s.items.reduce((a, i) => a + (i.product?.price_retail || 0) * i.qty, 0);

const dlg = ref({ show: false, busy: false, tried: false });
const f = ref({});
function open(row) {
  f.value = row
    ? { id: row.id, name: row.name, category_id: row.category_id, brand_id: row.brand_id, note: row.note || '', is_active: row.is_active,
      items: row.items.map((i) => ({ product_id: i.product_id, qty: i.qty, product: i.product })) }
    : { id: null, name: '', category_id: null, brand_id: null, note: '', is_active: true, items: [] };
  dlg.value = { show: true, busy: false, tried: false };
}
function addItem(p) {
  const ex = f.value.items.find((i) => i.product_id === p.id);
  if (ex) ex.qty += 1; else f.value.items.push({ product_id: p.id, qty: 1, product: p });
  if (!f.value.name) f.value.name = p.name;
  if (!f.value.category_id) f.value.category_id = p.category_id;
  if (!f.value.brand_id) f.value.brand_id = p.brand_id;
}
const preview = computed(() => (f.value.items || []).reduce((a, i) => a + (i.product?.price_retail || 0) * (i.qty || 0), 0));
const valid = computed(() => f.value.name?.trim() && f.value.items?.length && f.value.items.every((i) => i.qty >= 1));
async function save() {
  dlg.value.tried = true;
  if (!valid.value) return;
  dlg.value.busy = true;
  try {
    const body = { name: f.value.name, category_id: f.value.category_id, brand_id: f.value.brand_id, note: f.value.note, is_active: f.value.is_active,
      items: f.value.items.map((i) => ({ product_id: i.product_id, qty: i.qty })) };
    if (f.value.id) await api.put(`/product-sets/${f.value.id}`, body); else await api.post('/product-sets', body);
    app.ok(); dlg.value.show = false; table.value.reload();
  } catch (e) { app.fail(e); } finally { dlg.value.busy = false; }
}
defineExpose({ add: () => open(null) });
</script>

<template>
  <div>
    <div class="small muted mb-3">{{ $t('set.hint') }}</div>
    <ListTable ref="table" endpoint="/product-sets" :headers="headers" :mobile="{ wide: ['items'] }" :clickable="canWrite" :empty-text="$t('set.empty')" @row="open">
      <template #item.name="{ item }">
        <div class="font-weight-medium">{{ item.name }} <v-chip v-if="!item.is_active">{{ $t('c.inactive') }}</v-chip></div>
        <div class="small muted">{{ [locName(item.category, locale), item.brand?.name].filter(Boolean).join(' · ') }}</div>
      </template>
      <template #item.items="{ item }">
        <div v-for="i in item.items" :key="i.id" class="small">{{ i.qty }} × {{ i.product?.name }}</div>
      </template>
      <template #item.price="{ item }"><span class="num">{{ thb(sumRetail(item)) }}</span></template>
      <template #item.available="{ item }"><span class="num" :class="{ 'text-warning': item.available < 1 }">{{ item.available }}</span></template>
    </ListTable>

    <v-dialog v-model="dlg.show" max-width="900">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ f.id ? $t('set.edit') : $t('set.add') }}</v-card-title>
        <v-card-text class="px-5">
          <ProductPicker :label="$t('set.addItem')" @pick="addItem" />
          <v-table density="comfortable" class="mb-4">
            <thead><tr><th>{{ $t('c.item') }}</th><th class="num" style="width: 120px">{{ $t('set.qtyPer') }}</th><th class="num">{{ $t('level.retail') }}</th><th style="width: 44px" /></tr></thead>
            <tbody>
              <tr v-if="!f.items?.length"><td colspan="4" class="text-center muted py-6" :class="{ 'text-error': dlg.tried }">{{ $t('set.needItems') }}</td></tr>
              <tr v-for="(i, k) in f.items" :key="i.product_id">
                <td><div class="font-weight-medium">{{ i.product?.name }}</div><div class="small muted">{{ i.product?.sku }}</div></td>
                <td><MoneyInput v-model="i.qty" :aria-label="$t('set.qtyPer')" hide-details /></td>
                <td class="num">{{ thb((i.product?.price_retail || 0) * (i.qty || 0)) }}</td>
                <td><v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="f.items.splice(k, 1)" /></td>
              </tr>
            </tbody>
          </v-table>
          <v-row dense>
            <v-col cols="12"><v-text-field v-model="f.name" :label="$t('c.name') + ' *'" :error-messages="dlg.tried && !f.name?.trim() ? [' '] : []" /></v-col>
            <v-col cols="12" sm="6"><v-select v-model="f.category_id" :items="categories" :item-title="(c) => locName(c, locale)" item-value="id" clearable :label="$t('prod.category')" /></v-col>
            <v-col cols="12" sm="6"><v-autocomplete v-model="f.brand_id" :items="brands" item-title="name" item-value="id" clearable :label="$t('prod.brand')" /></v-col>
            <v-col cols="12" sm="8"><v-text-field v-model="f.note" :label="$t('c.note')" /></v-col>
            <v-col cols="12" sm="4"><v-switch v-model="f.is_active" :label="$t('c.active')" /></v-col>
          </v-row>
          <div class="d-flex justify-space-between font-weight-bold"><span>{{ $t('set.price') }} ({{ $t('level.retail') }})</span><span class="num">฿{{ thb(preview) }}</span></div>
          <div class="small muted">{{ $t('set.priceHint') }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlg.show = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="dlg.busy" @click="save">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.small { font-size: var(--fs-xs); }
</style>
