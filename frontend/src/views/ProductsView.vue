<script setup>
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, locName } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ProductImport from '../components/ProductImport.vue';
import ProductSets from '../components/ProductSets.vue';
import { buildProductName } from '../utils/productName';

const app = useApp();
const { t, locale } = useI18n();
const canWrite = app.can('products.manage');
const showCost = app.can('cost.view');
const table = ref(null);
const categories = ref([]);
const brands = ref([]);
const suppliers = ref([]);
const categoryId = ref(null);
const params = computed(() => ({ category_id: categoryId.value }));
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

// ----- ฟอร์ม -----
const blank = () => ({
  id: null, sku: '', barcode: '', name: '', category_id: null, brand_id: null, default_supplier_id: null, model: '', unit: '', specs: {}, description: '',
  cost_price: 0, price_retail: 0, price_wholesale: 0, price_dealer: 0, min_stock: 0, is_stocked: true, is_active: true, images: [],
});
const dlg = ref({ show: false, busy: false, tried: false });
const f = ref(blank());
const specFields = computed(() => categories.value.find((c) => c.id === f.value.category_id)?.spec_schema || []);
/** ชื่อมาตรฐานจาก ยี่ห้อ + รุ่น + สเปก (ช่วยให้ทุกคนตั้งชื่อแบบเดียวกัน ค้นหาง่าย) */
function autoName() {
  const cat = categories.value.find((c) => c.id === f.value.category_id);
  const brand = brands.value.find((b) => b.id === f.value.brand_id)?.name;
  const name = buildProductName({ brand, model: f.value.model, specs: f.value.specs, schema: cat?.spec_schema || [] });
  if (name) f.value.name = name;
}
// ราคาตั้งเป็นบาท (D12): กีบคิดจากเรตร้านของวันที่ขาย
// ค่าที่เคยใช้จริง (หน่วย, ค่าสเปกต่อหมวด) ให้เลือกแทนการพิมพ์ใหม่ทุกครั้ง — พิมพ์ค่าใหม่ได้
const valueOpts = ref({ units: [], specs: {} });
async function loadValueOpts() {
  try { valueOpts.value = await api.get('/products/value-options'); } catch (e) { app.fail(e); }
}
const specValues = (s) => valueOpts.value.specs[`${f.value.category_id}:${s.key}`] || [];
const specLabel = (s) => (locale.value === 'th' && s.label_th) || (locale.value === 'en' && s.label_en) || s.label;

async function open(row) {
  if (row) {
    try { const p = await api.get(`/products/${row.id}`); f.value = { ...blank(), ...p, specs: { ...(p.specs || {}) } }; } catch (e) { app.fail(e); return; }
  } else f.value = blank();
  clearPending();
  dlg.value = { show: true, busy: false, tried: false };
  loadValueOpts();
}

async function save() {
  dlg.value.tried = true;
  if (!f.value.sku || !f.value.name) return;
  dlg.value.busy = true;
  try {
    const body = { ...f.value };
    delete body.images; delete body.id;
    // เก็บเฉพาะสเปกของหมวดปัจจุบันที่มีค่า
    body.specs = Object.fromEntries(specFields.value.map((s) => [s.key, f.value.specs[s.key]]).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    if (!showCost) delete body.cost_price;
    const isNew = !f.value.id;
    const saved = isNew ? await api.post('/products', body) : await api.put(`/products/${f.value.id}`, body);
    // สินค้าใหม่: อัปโหลดรูปที่เลือกไว้ต่อทันที (ไฟล์รูปผูกกับรหัสสินค้า จึงต้องได้รหัสก่อน)
    let failed = 0;
    if (isNew) {
      for (const p of pending.value) {
        try { await api.upload(`/products/${saved.id}/images`, p.file); } catch { failed += 1; }
      }
      clearPending();
    }
    if (failed) app.fail(new Error(t('prod.imgFailed', { n: failed })));
    else app.ok();
    dlg.value.show = false;
    table.value.reload();
  } catch (e) { app.fail(e); } finally { dlg.value.busy = false; }
}

const uploading = ref(false);
// รูปของสินค้าใหม่ที่ยังไม่บันทึก: เก็บไฟล์ไว้ก่อน แสดงตัวอย่าง แล้วอัปโหลดหลังบันทึก
const pending = ref([]);
function clearPending() { pending.value.forEach((p) => URL.revokeObjectURL(p.url)); pending.value = []; }
function removePending(k) { URL.revokeObjectURL(pending.value[k].url); pending.value.splice(k, 1); }
const IMG_MAX = 5 * 1024 * 1024;
async function upload(e) {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  const ok = files.filter((x) => x.size <= IMG_MAX);
  if (ok.length < files.length) app.warn(t('prod.imgTooBig'));
  if (!ok.length) return;
  if (!f.value.id) { pending.value.push(...ok.map((file) => ({ file, url: URL.createObjectURL(file) }))); return; }
  uploading.value = true;
  try {
    for (const file of ok) f.value.images.push(await api.upload(`/products/${f.value.id}/images`, file));
    table.value.reload();
  } catch (err) { app.fail(err); } finally { uploading.value = false; }
}
async function removeImage(img) {
  try { await api.del(`/products/${f.value.id}/images/${img.id}`); f.value.images = f.value.images.filter((x) => x.id !== img.id); table.value.reload(); } catch (e) { app.fail(e); }
}
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.products')">
      <template v-if="canWrite">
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

    <ListTable v-show="view === 'products'" ref="table" endpoint="/products" :headers="headers" :params="params" :clickable="canWrite" @row="open">
      <template #filters>
        <v-select v-model="categoryId" :items="categories" :item-title="(c) => locName(c, locale)" item-value="id" clearable :label="$t('prod.category')" style="max-width: 240px" />
      </template>
      <template #item.image="{ item }">
        <img v-if="item.images?.length" :src="item.images[0].path" alt="" class="thumb" loading="lazy">
        <div v-else class="thumb ph"><v-icon icon="mdi-image-outline" size="18" /></div>
      </template>
      <template #item.sku="{ item }"><span style="white-space: nowrap">{{ item.sku }}</span></template>
      <template #item.name="{ item }">
        <div class="font-weight-medium">{{ item.name }} <v-chip v-if="!item.is_active">{{ $t('c.inactive') }}</v-chip></div>
        <div class="small muted">{{ [item.brand?.name, item.model, item.barcode].filter(Boolean).join(' · ') }}</div>
      </template>
      <template #item.category="{ item }">{{ locName(item.category, locale) || '–' }}</template>
      <template #item.stock_qty="{ item }">
        <span class="num" :class="{ 'text-warning font-weight-medium': item.is_stocked && item.stock_qty <= item.min_stock }">{{ item.stock_qty }}</span>
        <div v-if="!item.is_stocked" class="small muted">{{ $t('prod.onDemand') }}</div>
      </template>
      <template #item.cost_price="{ item }"><span class="num muted">{{ thb(item.cost_price) }}</span></template>
      <template #item.price_retail="{ item }">
        <span class="num">{{ thb(item.price_retail) }}</span>
      </template>
      <template #item.price_wholesale="{ item }"><span class="num">{{ item.price_wholesale ? thb(item.price_wholesale) : '–' }}</span></template>
      <template #item.price_dealer="{ item }"><span class="num">{{ item.price_dealer ? thb(item.price_dealer) : '–' }}</span></template>
    </ListTable>

    <v-dialog v-model="dlg.show" max-width="860">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ f.id ? $t('prod.edit') : $t('prod.add') }}</v-card-title>
        <v-card-text class="px-5">
          <div class="group">{{ $t('prod.gBasic') }}</div>
          <v-row dense>
            <v-col cols="12" sm="4"><v-text-field v-model="f.sku" :label="'SKU *'" :error-messages="dlg.tried && !f.sku ? [' '] : []" /></v-col>
            <v-col cols="12" sm="4"><v-text-field v-model="f.barcode" :label="$t('prod.barcode')" /></v-col>
            <v-col cols="12" sm="4"><v-combobox v-model="f.unit" :items="valueOpts.units" :label="$t('prod.unit')" :return-object="false" hide-no-data /></v-col>
            <v-col cols="12" sm="8">
              <v-text-field v-model="f.name" :label="$t('c.name') + ' *'" :error-messages="dlg.tried && !f.name ? [' '] : []">
                <template #append-inner>
                  <v-btn variant="text" size="small" density="comfortable" prepend-icon="mdi-auto-fix" :title="$t('prod.autoNameHint')" @click.stop="autoName">{{ $t('prod.autoName') }}</v-btn>
                </template>
              </v-text-field>
            </v-col>
            <v-col cols="12" sm="4"><v-text-field v-model="f.model" :label="$t('prod.model')" /></v-col>
            <v-col cols="12" sm="4"><v-select v-model="f.category_id" :items="categories" :item-title="(c) => locName(c, locale)" item-value="id" clearable :label="$t('prod.category')" /></v-col>
            <v-col cols="12" sm="4"><v-autocomplete v-model="f.brand_id" :items="brands" item-title="name" item-value="id" clearable :label="$t('prod.brand')" /></v-col>
            <v-col v-if="suppliers.length" cols="12" sm="4"><v-autocomplete v-model="f.default_supplier_id" :items="suppliers" item-title="name" item-value="id" clearable :label="$t('prod.supplier')" /></v-col>
          </v-row>

          <template v-if="specFields.length">
            <div class="group">{{ $t('prod.gSpecs') }}</div>
            <v-row dense>
              <v-col v-for="s in specFields" :key="s.key" cols="12" sm="4"><v-combobox v-model="f.specs[s.key]" :items="specValues(s)" :label="specLabel(s)" :suffix="s.unit" :return-object="false" hide-no-data /></v-col>
            </v-row>
          </template>

          <div class="group">{{ $t('prod.gPrice') }}</div>
          <v-row dense>
            <v-col cols="12" sm="4"><MoneyInput v-model="f.price_retail" satang :label="$t('level.retail')" suffix="THB" /></v-col>
            <v-col cols="12" sm="4"><MoneyInput v-model="f.price_wholesale" satang :label="$t('level.wholesale')" suffix="THB" /></v-col>
            <v-col cols="12" sm="4"><MoneyInput v-model="f.price_dealer" satang :label="$t('level.dealer')" suffix="THB" /></v-col>
            <v-col v-if="showCost" cols="12" sm="4"><MoneyInput v-model="f.cost_price" satang :label="$t('prod.costRef')" suffix="THB" :hint="$t('prod.costHint')" persistent-hint /></v-col>
            <v-col cols="12" sm="4"><MoneyInput v-model="f.min_stock" :label="$t('prod.minStock')" /></v-col>
            <v-col cols="12" sm="4" class="d-flex flex-column">
              <v-switch v-model="f.is_stocked" :label="$t('prod.isStocked')" />
              <v-switch v-model="f.is_active" :label="$t('c.active')" />
            </v-col>
            <v-col cols="12"><v-textarea v-model="f.description" :label="$t('prod.description')" /></v-col>
          </v-row>

          <div class="group">{{ $t('prod.gImages') }}</div>
          <div class="imgs">
            <div v-for="img in f.images" :key="img.id" class="img">
              <img :src="img.path" alt="">
              <v-btn icon="mdi-close" size="x-small" class="del" :aria-label="$t('c.remove')" @click="removeImage(img)" />
            </div>
            <div v-for="(p, k) in pending" :key="p.url" class="img">
              <img :src="p.url" alt="">
              <v-btn icon="mdi-close" size="x-small" class="del" :aria-label="$t('c.remove')" @click="removePending(k)" />
            </div>
            <v-btn tag="label" variant="outlined" class="img add" :loading="uploading">
              <span class="d-flex flex-column align-center ga-1"><v-icon icon="mdi-image-plus-outline" /><small>{{ $t('prod.addImage') }}</small></span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden @change="upload">
            </v-btn>
          </div>
          <div v-if="pending.length" class="small muted mt-1">{{ $t('prod.imgPending', { n: pending.length }) }}</div>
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
.thumb { width: 40px; height: 40px; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--c-border); display: block; }
.thumb.ph { display: grid; place-items: center; color: var(--c-muted); background: var(--c-bg); }
.group { font-size: var(--fs-xs); font-weight: 600; color: var(--c-muted); text-transform: uppercase; letter-spacing: 0.04em; margin: var(--sp-4) 0 var(--sp-2); }
.group:first-child { margin-top: 0; }
.imgs { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.img { position: relative; width: 96px; height: 96px; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.img img { width: 100%; height: 100%; object-fit: cover; }
.img .del { position: absolute; top: 4px; right: 4px; }
.img.add { height: 96px; border-style: dashed; }
</style>
