<script setup>
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, locName } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import ProductImport from '../components/ProductImport.vue';
import ProductSets from '../components/ProductSets.vue';
import ProductMasterForm from '../components/ProductMasterForm.vue';
import VehicleFilter from '../components/VehicleFilter.vue';
import { fitParams, fitText, vehicleText } from '../utils/fitment';

const app = useApp();
const { t, locale } = useI18n();
const canWrite = app.can('products.manage');
const showCost = app.can('cost.view');
const canPrice = canWrite && app.can('sales.price_override'); // หน้าตั้งราคาขายหลายรายการ (C63)
const table = ref(null);
const categories = ref([]);
const brands = ref([]);
const suppliers = ref([]);
const categoryId = ref(null);
const vehicle = ref(null); // ค้นตามรถ
const params = computed(() => ({ category_id: categoryId.value, ...fitParams(vehicle.value) }));
// ป้ายตัวกรองที่ใช้อยู่
const active = computed(() => {
  const cat = categories.value.find((c) => c.id === categoryId.value);
  return [
    categoryId.value && { key: 'cat', label: `${t('prod.category')}: ${cat ? locName(cat, locale.value) : categoryId.value}`, clear: () => { categoryId.value = null; } },
    vehicle.value && { key: 'veh', label: vehicleText(vehicle.value), clear: () => { vehicle.value = null; } },
  ].filter(Boolean);
});
const view = ref('products'); // products | sets
const importOpen = ref(false);
const setsRef = ref(null);
async function onImported() {
  table.value?.reload();
  try { brands.value = (await api.get('/brands', { limit: 500 })).rows; } catch (e) { app.fail(e); }
}

onMounted(async () => {
  try {
    categories.value = (await api.get('/categories', { limit: 200 })).rows;
    brands.value = (await api.get('/brands', { limit: 500 })).rows;
    if (app.can('purchase.view', 'suppliers.manage')) suppliers.value = (await api.get('/suppliers', { limit: 500 })).rows;
  } catch (e) { app.fail(e); }
});

const headers = computed(() => [
  { key: 'image', title: '', sortable: false, width: 56 }, { key: 'sku', title: 'SKU' }, { key: 'name', title: t('c.name') },
  { key: 'category', title: t('prod.category'), sortable: false }, { key: 'stock_qty', title: t('prod.stock'), align: 'end' },
  ...(showCost ? [{ key: 'cost_price', title: t('c.cost'), align: 'end' }] : []),
  { key: 'price_retail', title: t('level.retail'), align: 'end' }, { key: 'price_wholesale', title: t('level.wholesale'), align: 'end' },
  { key: 'price_dealer', title: t('level.dealer'), align: 'end' },
]);

// ----- ฟอร์มสินค้า (สินค้าแม่ + รุ่นย่อย ส่วน A–F) -----
const form = ref(null);
const open = (row) => form.value?.open(row);
function onSaved() {
  table.value?.reload();
}
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.products')">
      <template v-if="canWrite">
        <v-btn v-if="canPrice" variant="outlined" prepend-icon="mdi-tag-multiple-outline" :to="{ name: 'prices' }" data-testid="pg-open">{{ $t('pg.title') }}</v-btn>
        <v-btn variant="outlined" prepend-icon="mdi-shield-check-outline" :to="{ name: 'warranty-grid' }" data-testid="wg-open">{{ $t('wg.title') }}</v-btn>
        <v-btn variant="outlined" prepend-icon="mdi-microsoft-excel" @click="importOpen = true">{{ $t('imp.title') }}</v-btn>
        <v-btn v-if="view === 'sets'" variant="flat" color="primary" prepend-icon="mdi-plus" @click="setsRef?.add()">{{ $t('set.add') }}</v-btn>
        <v-btn v-else variant="flat" color="primary" prepend-icon="mdi-plus" @click="open(null)">{{ $t('prod.add') }}</v-btn>
      </template>
    </PageHeader>

    <v-tabs v-model="view" color="primary" density="compact" class="mb-4">
      <v-tab value="products">{{ $t('nav.products') }}</v-tab>
      <v-tab value="sets">{{ $t('pos.sets') }}</v-tab>
    </v-tabs>
    <ProductSets v-if="view === 'sets'" ref="setsRef" :categories="categories" :brands="brands" />
    <ProductImport v-model="importOpen" :categories="categories" @done="onImported" />

    <ListTable v-show="view === 'products'" ref="table" endpoint="/products" :headers="headers" :params="params" :active="active" :mobile="{ end: 'price_retail', sub: ['sku', 'category'] }" :clickable="canWrite" @row="open">
      <template #filters>
        <v-select v-model="categoryId" :items="categories" :item-title="(c) => locName(c, locale)" item-value="id" clearable :label="$t('prod.category')" style="max-width: 240px" />
        <VehicleFilter v-model="vehicle" />
      </template>
      <template #item.image="{ item }">
        <img v-if="item.images?.length" :src="item.images[0].path" alt="" class="thumb" loading="lazy">
        <div v-else class="thumb ph"><v-icon icon="mdi-image-outline" size="18" /></div>
      </template>
      <template #item.sku="{ item }"><span style="white-space: nowrap">{{ item.sku }}</span></template>
      <template #item.name="{ item }">
        <div class="font-weight-medium">{{ item.name }} <v-chip v-if="!item.is_active">{{ $t('c.inactive') }}</v-chip></div>
        <div class="small muted">{{ [item.brand?.name, item.model, item.mpn, item.barcode].filter(Boolean).join(' · ') }}</div>
        <div v-if="item.supplier_sku" class="small muted"><v-icon icon="mdi-truck-outline" size="13" /> {{ item.supplier_sku }}</div>
        <div v-if="item.fitments?.length" class="small muted fit-line" :title="item.fitments.map(fitText).join('\n')">
          <v-icon icon="mdi-car-outline" size="14" /> {{ item.fitments.length > 2 ? $t('fit.count', { n: item.fitments.length }) : item.fitments.map(fitText).join(', ') }}
        </div>
      </template>
      <template #item.category="{ item }">{{ locName(item.category, locale) || '–' }}</template>
      <template #item.stock_qty="{ item }">
        <span class="num" :class="{ 'text-error font-weight-bold': item.is_stocked && item.stock_qty <= 0, 'text-warning font-weight-medium': item.is_stocked && item.stock_qty > 0 && item.stock_qty <= item.min_stock }">{{ item.stock_qty }}</span>
        <v-chip v-if="item.is_stocked && item.stock_qty <= item.min_stock" size="small" label variant="tonal" class="ml-1" :color="item.stock_qty <= 0 ? 'error' : 'warning'">{{ item.stock_qty <= 0 ? $t('stock.out') : $t('stock.low') }}</v-chip>
        <div v-if="!item.is_stocked" class="small muted">{{ $t('prod.onDemand') }}</div>
      </template>
      <template #item.cost_price="{ item }"><span class="num muted">{{ thb(item.cost_price) }}</span></template>
      <template #item.price_retail="{ item }">
        <span class="num">{{ thb(item.price_retail) }}</span>
      </template>
      <template #item.price_wholesale="{ item }"><span class="num">{{ item.price_wholesale ? thb(item.price_wholesale) : '–' }}</span></template>
      <template #item.price_dealer="{ item }"><span class="num">{{ item.price_dealer ? thb(item.price_dealer) : '–' }}</span></template>
    </ListTable>

    <ProductMasterForm ref="form" :categories="categories" :brands="brands" :suppliers="suppliers" @saved="onSaved" />
  </div>
</template>

<style scoped>
.small { font-size: var(--fs-xs); }
.thumb { width: 40px; height: 40px; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--c-border); display: block; }
.thumb.ph { display: grid; place-items: center; color: var(--c-muted); background: var(--c-bg); }
.fit-line { display: flex; align-items: flex-start; gap: 4px; max-width: 360px; overflow-wrap: anywhere; } /* รถที่ใส่ได้เห็นเต็ม (ไม่เกิน 2 คัน ที่เหลือเป็นจำนวน) */
.fit-line .v-icon { margin-top: 2px; flex: none; }
</style>
