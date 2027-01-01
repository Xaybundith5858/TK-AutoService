<script setup>
// ฟอร์มสินค้า (สินค้าแม่ → รุ่นย่อย) แบ่ง 6 ส่วน: A ข้อมูล+รูป · B รุ่นย่อย · C ผู้ผลิต+เลขอะไหล่ · D บาร์โค้ด · E supplier · F ราคา+สต็อก
// SKU สร้างอัตโนมัติจากหมวด (TK-{prefix}-000001) แก้ไม่ได้ · ส่วน C–F เป็นของรุ่นย่อยที่เลือกอยู่
import { ref, computed, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, cur, date, locName } from '../utils/format';
import { buildProductName } from '../utils/productName';
import { printLabels, validEan13 } from '../utils/barcode';
import MoneyInput from './MoneyInput.vue';
import FitmentEditor from './FitmentEditor.vue';
import { useFitmentOptions } from '../utils/fitment';

const props = defineProps({
  categories: { type: Array, default: () => [] },
  brands: { type: Array, default: () => [] },
  suppliers: { type: Array, default: () => [] },
});
const emit = defineEmits(['saved']);
const app = useApp();
const { t, locale } = useI18n();
const { smAndDown } = useDisplay();
const showCost = app.can('cost.view');

const show = ref(false);
const busy = ref(false);
const tried = ref(false);
const loading = ref(false);
const f = ref(null);
const cur_ = ref(0); // รุ่นย่อยที่กำลังแก้ (index)
const section = ref('a');
const manufacturers = ref([]);
const valueOpts = ref({ units: [], specs: {} });

const blankVariant = (from = {}) => ({
  id: null, sku: '', variant_name: '', model: from.model || '', unit: from.unit || '', specs: {}, price_retail: 0, price_wholesale: 0, price_dealer: 0, cost_price: 0,
  min_stock: 0, target_stock: null, warranty_months: from.warranty_months || 0, warranty_km: from.warranty_km || 0, warranty_terms: from.warranty_terms || '', is_stocked: from.is_stocked ?? true, is_active: true,
  part_numbers: [], barcodes: [], suppliers: [], fitments: [], images: [], stock_qty: 0,
});
const blank = () => ({ id: null, name: '', name_th: '', name_en: '', _tr: false, category_id: null, brand_id: null, description: '', is_active: true, images: [], variants: [blankVariant()] });

const v = computed(() => f.value?.variants[cur_.value]);
const category = computed(() => props.categories.find((c) => c.id === f.value?.category_id));
const specFields = computed(() => category.value?.spec_schema || []);
const prefix = computed(() => category.value?.sku_prefix || (f.value?.category_id ? null : 'ACC'));
const noPrefix = computed(() => f.value?.category_id && !category.value?.sku_prefix);
const vLabel = (x, k) => x.variant_name || x.model || x.sku || t('pm.variantN', { n: k + 1 });
const specLabel = (s) => (locale.value === 'th' && s.label_th) || (locale.value === 'en' && s.label_en) || s.label;
const specValues = (s) => valueOpts.value.specs[`${f.value.category_id}:${s.key}`] || [];
const supplierById = (id) => props.suppliers.find((s) => s.id === id);

// ----- เปิด / โหลด -----
async function open(row) {
  tried.value = false; cur_.value = 0; section.value = 'a'; clearPending();
  f.value = blank();
  show.value = true;
  loadLists();
  if (!row) return;
  loading.value = true;
  try {
    const mid = row.master_id || row.id;
    const pm = await api.get(`/product-masters/${mid}`);
    f.value = fromApi(pm);
    if (row.master_id && row.id) cur_.value = Math.max(0, f.value.variants.findIndex((x) => x.id === row.id));
  } catch (e) { app.fail(e); show.value = false; } finally { loading.value = false; }
}
function fromApi(pm) {
  return {
    id: pm.id, name: pm.name, name_th: pm.name_th || '', name_en: pm.name_en || '', _tr: !!(pm.name_th || pm.name_en), category_id: pm.category_id, brand_id: pm.brand_id,
    description: pm.description || '', is_active: pm.is_active, images: pm.images || [],
    variants: pm.variants.map((x) => ({
      ...blankVariant(), ...x, specs: { ...(x.specs || {}) }, variant_name: x.variant_name || '', model: x.model || '', unit: x.unit || '', warranty_terms: x.warranty_terms || '',
      part_numbers: (x.part_numbers || []).map((p) => ({ type: p.type, manufacturer: p.manufacturer?.name || '', part_no: p.part_no, is_primary: p.is_primary })),
      barcodes: (x.barcodes || []).map((b) => ({ code: b.code, type: b.type, source: b.source, is_primary: b.is_primary })),
      suppliers: (x.suppliers || []).map((s) => ({
        supplier_id: s.supplier_id, supplier_sku: s.supplier_sku || '', supplier_part_no: s.supplier_part_no || '', purchase_unit: s.purchase_unit || '', conversion_factor: s.conversion_factor || 1,
        moq: s.moq || 0, pack_size: s.pack_size || 0, lead_time_days: s.lead_time_days || 0, is_preferred: s.is_preferred,
        last_purchase_price: s.last_purchase_price, last_purchase_date: s.last_purchase_date, currency_code: s.currency_code,
      })),
      fitments: (x.fitments || []).map(({ id, ...r }) => ({ ...r })), // eslint-disable-line no-unused-vars
    })),
  };
}
async function loadLists() {
  try {
    const [mf, vo] = await Promise.all([api.get('/manufacturers', { limit: 500, active: 1 }), api.get('/products/value-options')]);
    manufacturers.value = mf.rows.map((x) => x.name);
    valueOpts.value = vo;
  } catch (e) { app.fail(e); }
}
defineExpose({ open });

// ----- ชื่อ -----
function autoName() {
  const brand = props.brands.find((b) => b.id === f.value.brand_id)?.name;
  const one = f.value.variants.length === 1 ? f.value.variants[0] : null;
  const name = buildProductName({ brand, model: one ? one.model : f.value.variants[0]?.model, specs: one ? one.specs : {}, schema: one ? specFields.value : [] });
  if (name) f.value.name = name;
}
function autoVariantName(x) {
  const name = buildProductName({ specs: x.specs, schema: specFields.value });
  if (name) x.variant_name = name.slice(0, 100);
}

// ----- รุ่นย่อย -----
function addVariant() {
  f.value.variants.push(blankVariant(v.value));
  cur_.value = f.value.variants.length - 1;
}
function removeVariant(k) {
  f.value.variants.splice(k, 1);
  cur_.value = Math.min(cur_.value, f.value.variants.length - 1);
}
const MAX_CHIPS = 5;
const chipVariants = computed(() => f.value?.variants.map((x, k) => ({ x, k })) || []);
const shownChips = computed(() => {
  const list = chipVariants.value.slice(0, MAX_CHIPS);
  if (cur_.value >= MAX_CHIPS) list[MAX_CHIPS - 1] = chipVariants.value[cur_.value];
  return list;
});
const moreChips = computed(() => chipVariants.value.filter((c) => !shownChips.value.includes(c)));

// ----- เลขอะไหล่ -----
const PART_TYPES = ['MPN', 'OEM', 'AFTERMARKET'];
const addPart = () => v.value.part_numbers.push({ type: 'MPN', manufacturer: props.brands.find((b) => b.id === f.value.brand_id)?.name || '', part_no: '', is_primary: !v.value.part_numbers.length });
const setPrimary = (list, k) => list.forEach((x, i) => { x.is_primary = i === k; });

// ----- บาร์โค้ด -----
const BC_TYPES = ['EAN13', 'UPC', 'CODE128', 'OTHER'];
const addBarcode = () => v.value.barcodes.push({ code: '', type: 'EAN13', source: 'manufacturer', is_primary: !v.value.barcodes.length });
const guessType = (c) => (/^\d{13}$/.test(c) ? 'EAN13' : /^\d{12}$/.test(c) ? 'UPC' : 'CODE128');
const bcError = (b) => (b.type === 'EAN13' && b.code && !validEan13(b.code.trim()) ? [t('pm.eanBad')] : []);
const hasInternal = computed(() => v.value?.barcodes.some((b) => b.source === 'internal'));
const bcBusy = ref(false);
async function makeInternal() {
  bcBusy.value = true;
  try {
    const b = await api.post(`/variants/${v.value.id}/barcodes/internal`);
    if (!v.value.barcodes.some((x) => x.code === b.code)) v.value.barcodes.push({ code: b.code, type: b.type, source: 'internal', is_primary: b.is_primary || !v.value.barcodes.length });
    app.ok(t('pm.internalMade', { code: b.code }));
  } catch (e) { app.fail(e); } finally { bcBusy.value = false; }
}
const labelCopies = ref(1);
function printLabel() {
  const main = v.value.barcodes.find((b) => b.is_primary) || v.value.barcodes[0];
  const ok = printLabels([{ name: v.value.variant_name ? `${f.value.name} ${v.value.variant_name}` : f.value.name, sku: v.value.sku, price: `${thb(v.value.price_retail)} ฿`, code: main?.code, copies: labelCopies.value }], { title: v.value.sku });
  if (!ok) app.warn(t('pm.popupBlocked'));
}

// ----- supplier -----
const addSupplier = () => v.value.suppliers.push({
  supplier_id: null, supplier_sku: '', supplier_part_no: '', purchase_unit: v.value.unit || '', conversion_factor: 1, moq: 0, pack_size: 0, lead_time_days: 0, is_preferred: !v.value.suppliers.length,
});
const supplierItems = (row) => props.suppliers.filter((s) => s.id === row.supplier_id || !v.value.suppliers.some((x) => x.supplier_id === s.id));
const lastPrice = computed(() => {
  const withPrice = (v.value?.suppliers || []).filter((s) => s.last_purchase_price != null && s.last_purchase_date);
  return withPrice.sort((a, b) => String(b.last_purchase_date).localeCompare(String(a.last_purchase_date)))[0] || null;
});

// ----- รูป (ระดับสินค้าแม่) -----
const uploading = ref(false);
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
    for (const file of ok) f.value.images.push(await api.upload(`/product-masters/${f.value.id}/images`, file));
    emit('saved');
  } catch (err) { app.fail(err); } finally { uploading.value = false; }
}
async function removeImage(img) {
  if (!(await app.confirm(t('job.removePhoto'), '', true))) return; // ลบรูปที่บันทึกแล้ว ย้อนไม่ได้ → ถามก่อน
  try { await api.del(`/product-masters/${f.value.id}/images/${img.id}`); f.value.images = f.value.images.filter((x) => x.id !== img.id); emit('saved'); } catch (e) { app.fail(e); }
}
// รูปเดิมที่ผูกกับรุ่นย่อย (ก่อนมีสินค้าแม่) — แสดงและลบได้
async function removeVariantImage(img) {
  if (!(await app.confirm(t('job.removePhoto'), '', true))) return; // ลบรูปที่บันทึกแล้ว ย้อนไม่ได้ → ถามก่อน
  try { await api.del(`/products/${v.value.id}/images/${img.id}`); v.value.images = v.value.images.filter((x) => x.id !== img.id); emit('saved'); } catch (e) { app.fail(e); }
}

// ----- ตรวจ + บันทึก -----
const fitBad = (x) => x.fitments.some((r) => !String(r.make || '').trim()
  || [r.year_from, r.year_to].some((y) => y && !/^\d{4}$/.test(String(y))) || (r.year_from && r.year_to && Number(r.year_from) > Number(r.year_to)));
function problems() {
  const out = [];
  if (!f.value.name.trim()) out.push({ s: 'a', text: t('pm.needName') });
  if (noPrefix.value) out.push({ s: 'a', text: t('err.CATEGORY_NO_PREFIX', { category: locName(category.value, locale.value) }) });
  f.value.variants.forEach((x, k) => {
    const who = f.value.variants.length > 1 ? `${vLabel(x, k)}: ` : '';
    if (x.part_numbers.some((p) => !p.part_no.trim())) out.push({ s: 'c', k, text: who + t('pm.needPartNo') });
    if (x.barcodes.some((b) => !b.code.trim() || bcError(b).length)) out.push({ s: 'd', k, text: who + t('pm.needBarcode') });
    if (props.suppliers.length && x.suppliers.some((s) => !s.supplier_id || !(Number(s.conversion_factor) >= 1))) out.push({ s: 'e', k, text: who + t('pm.needSupplier') });
    if (fitBad(x)) out.push({ s: 'f', k, text: who + t('pm.needFit') });
  });
  return out;
}
const issues = computed(() => (tried.value && f.value ? problems() : []));

function toBody() {
  const x = f.value;
  return {
    name: x.name.trim(), name_th: x._tr ? x.name_th : '', name_en: x._tr ? x.name_en : '', category_id: x.category_id, brand_id: x.brand_id, description: x.description, is_active: x.is_active,
    variants: x.variants.map((r) => {
      const body = {
        ...(r.id ? { id: r.id, sku: r.sku } : {}),
        variant_name: r.variant_name, model: r.model, unit: r.unit,
        specs: Object.fromEntries(specFields.value.map((s) => [s.key, r.specs[s.key]]).filter(([, val]) => val !== undefined && val !== null && val !== '')),
        price_retail: r.price_retail || 0, price_wholesale: r.price_wholesale || 0, price_dealer: r.price_dealer || 0, min_stock: r.min_stock || 0,
        target_stock: r.target_stock === '' || r.target_stock == null ? null : r.target_stock,
        warranty_months: r.warranty_months || 0, warranty_km: r.warranty_km || 0, warranty_terms: r.warranty_terms, is_stocked: r.is_stocked, is_active: r.is_active,
        part_numbers: r.part_numbers.map((p) => ({ type: p.type, manufacturer: (p.manufacturer || '').trim(), part_no: p.part_no.trim(), is_primary: p.is_primary })),
        barcodes: r.barcodes.map((b) => ({ code: b.code.trim(), type: b.type || guessType(b.code.trim()), source: b.source, is_primary: b.is_primary })),
        // ไม่มีสิทธิ์เห็นรายชื่อ supplier → ไม่ส่ง (ไม่แตะ mapping เดิม)
        ...(props.suppliers.length ? { suppliers: r.suppliers.map((s) => ({
          supplier_id: s.supplier_id, supplier_sku: s.supplier_sku, supplier_part_no: s.supplier_part_no, purchase_unit: s.purchase_unit,
          conversion_factor: s.conversion_factor || 1, moq: s.moq || 0, pack_size: s.pack_size || 0, lead_time_days: s.lead_time_days || 0, is_preferred: !!s.is_preferred,
        })) } : {}),
        fitments: r.fitments.map((fx) => ({ ...fx, year_from: fx.year_from || null, year_to: fx.year_to || null })),
      };
      if (showCost) body.cost_price = r.cost_price || 0;
      return body;
    }),
  };
}

async function save(next = false) {
  tried.value = true;
  const p = problems();
  if (p.length) { goto(p[0].s, p[0].k); return; }
  busy.value = true;
  try {
    const isNew = !f.value.id;
    const saved = isNew ? await api.post('/product-masters', toBody()) : await api.put(`/product-masters/${f.value.id}`, toBody());
    let failed = 0;
    if (isNew) {
      for (const img of pending.value) {
        try { await api.upload(`/product-masters/${saved.id}/images`, img.file); } catch { failed += 1; }
      }
      clearPending();
    }
    if (failed) app.fail(new Error(t('prod.imgFailed', { n: failed })));
    else app.ok(isNew ? t('pm.createdSkus', { skus: saved.variants.map((x) => x.sku).join(', ') }) : undefined);
    emit('saved');
    useFitmentOptions({ reload: true });
    if (next && isNew) {
      // บันทึกและเพิ่มอีก: คงหมวด/ยี่ห้อ/หน่วย/ประกัน/supplier เดิม
      const keep = f.value.variants[0];
      f.value = { ...blank(), category_id: f.value.category_id, brand_id: f.value.brand_id };
      f.value.variants[0] = { ...blankVariant(keep), suppliers: keep.suppliers.map((s) => ({ ...s, supplier_sku: '', supplier_part_no: '', last_purchase_price: null, last_purchase_date: null })) };
      tried.value = false; cur_.value = 0;
      goto('a');
    } else if (!isNew) {
      f.value = fromApi(saved);
      show.value = false;
    } else show.value = false;
  } catch (e) {
    app.fail(e);
    // บอกตำแหน่งที่ผิด: field จาก server เช่น variants[1].part_numbers / barcodes[0].code
    const m = /variants\[(\d+)\]/.exec(e.details?.field || '');
    if (m) cur_.value = Number(m[1]);
    if (/barcode/i.test(e.code || '')) goto('d');
    else if (/SUPPLIER/.test(e.code || '')) goto('e');
    else if (e.code === 'CATEGORY_NO_PREFIX') goto('a');
  } finally { busy.value = false; }
}

// ----- นำทางระหว่างส่วน -----
const SECTIONS = computed(() => [
  { key: 'a', icon: 'mdi-information-outline', label: t('pm.sA') }, { key: 'b', icon: 'mdi-shape-outline', label: t('pm.sB') },
  { key: 'c', icon: 'mdi-factory', label: t('pm.sC') }, { key: 'd', icon: 'mdi-barcode', label: t('pm.sD') },
  { key: 'e', icon: 'mdi-truck-outline', label: t('pm.sE') }, { key: 'f', icon: 'mdi-cash', label: t('pm.sF') },
]);
const body = ref(null);
const bodyEl = () => body.value?.$el || body.value;
async function goto(s, k) {
  if (k !== undefined) cur_.value = k;
  section.value = s;
  await nextTick();
  const box = bodyEl();
  const el = box?.querySelector(`[data-section="${s}"]`);
  if (el) box.scrollTo({ top: el.offsetTop - 8, behavior: 'smooth' });
}
function onScroll() {
  const el = bodyEl();
  if (!el) return;
  const secs = [...el.querySelectorAll('[data-section]')];
  const top = el.scrollTop + 90; // เผื่อแถบเลือกรุ่นย่อยที่ติดด้านบน
  let curSec = 'a';
  for (const s of secs) if (s.offsetTop <= top) curSec = s.dataset.section;
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) curSec = secs.at(-1)?.dataset.section || curSec;
  section.value = curSec;
}
const errCount = (s) => issues.value.filter((i) => i.s === s).length;
</script>

<template>
  <v-dialog v-model="show" :fullscreen="smAndDown" max-width="1080" scrollable>
    <v-card v-if="f" class="pmf">
      <div class="pmf-head">
        <div class="pmf-title">
          <div class="text-subtitle-1 font-weight-bold">{{ f.id ? $t('prod.edit') : $t('prod.add') }}</div>
          <div class="text-caption muted">{{ f.id ? f.name : $t('pm.skuAutoHint', { prefix: prefix || '???' }) }}</div>
        </div>
        <v-btn icon="mdi-close" variant="text" :aria-label="$t('c.close')" @click="show = false" />
      </div>
      <v-tabs :model-value="section" density="compact" color="primary" show-arrows class="pmf-nav" @update:model-value="goto">
        <v-tab v-for="s in SECTIONS" :key="s.key" :value="s.key">
          <v-icon :icon="s.icon" size="16" class="mr-1" />{{ s.label }}
          <v-badge v-if="errCount(s.key)" :content="errCount(s.key)" color="error" inline />
        </v-tab>
      </v-tabs>
      <v-progress-linear v-if="loading" indeterminate color="primary" />

      <v-card-text ref="body" class="pmf-body" @scroll.passive="onScroll">
        <!-- A. ข้อมูลสินค้า + รูป -->
        <section data-section="a" class="sec">
          <h3 class="sec-title"><span class="sec-key">A</span>{{ $t('pm.sA') }}</h3>
          <v-row dense>
            <v-col cols="12" md="8">
              <v-text-field v-model="f.name" :label="$t('c.name') + ' *'" :error-messages="tried && !f.name.trim() ? [$t('pm.needName')] : []" maxlength="191">
                <template #append-inner>
                  <v-btn variant="text" size="small" density="comfortable" prepend-icon="mdi-auto-fix" :title="$t('prod.autoNameHint')" @click.stop="autoName">{{ $t('prod.autoName') }}</v-btn>
                </template>
              </v-text-field>
            </v-col>
            <v-col cols="12" md="4" class="d-flex align-center"><v-switch v-model="f._tr" :label="$t('m.addTranslation')" hide-details /></v-col>
            <template v-if="f._tr">
              <v-col cols="12" sm="6"><v-text-field v-model="f.name_th" :label="$t('m.nameTh')" maxlength="191" /></v-col>
              <v-col cols="12" sm="6"><v-text-field v-model="f.name_en" :label="$t('m.nameEn')" maxlength="191" /></v-col>
            </template>
            <v-col cols="12" sm="6">
              <v-select
                v-model="f.category_id" :items="categories" :item-title="(c) => locName(c, locale)" item-value="id" clearable :label="$t('prod.category')"
                :error-messages="noPrefix ? [$t('err.CATEGORY_NO_PREFIX', { category: locName(category, locale) })] : []"
                :hint="prefix ? $t('pm.prefixHint', { prefix }) : ''" persistent-hint
              >
                <template #item="{ props: ip, item }"><v-list-item v-bind="ip" :subtitle="item.raw.sku_prefix ? `TK-${item.raw.sku_prefix}` : $t('m.noPrefix')" /></template>
              </v-select>
            </v-col>
            <v-col cols="12" sm="6"><v-autocomplete v-model="f.brand_id" :items="brands" item-title="name" item-value="id" clearable :label="$t('prod.brand')" /></v-col>
            <v-col cols="12"><v-textarea v-model="f.description" :label="$t('prod.description')" rows="2" auto-grow /></v-col>
          </v-row>
          <div class="sub">{{ $t('prod.gImages') }} <span class="muted">· {{ $t('pm.imagesHint') }}</span></div>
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
          <div v-if="pending.length" class="text-caption muted mt-1">{{ $t('prod.imgPending', { n: pending.length }) }}</div>
          <v-switch v-model="f.is_active" :label="$t('c.active')" hide-details class="mt-2" />
        </section>

        <!-- B. รุ่นย่อย -->
        <section data-section="b" class="sec">
          <div class="d-flex align-center flex-wrap ga-2">
            <h3 class="sec-title mb-0"><span class="sec-key">B</span>{{ $t('pm.sB') }}</h3>
            <v-spacer />
            <v-btn variant="text" color="primary" size="small" prepend-icon="mdi-plus" @click="addVariant">{{ $t('pm.addVariant') }}</v-btn>
          </div>
          <div class="text-caption muted mb-3">{{ $t('pm.variantHint') }}</div>
          <div v-for="(x, k) in f.variants" :key="x.id || `n${k}`" class="vrow" :class="{ on: k === cur_ }" @click="cur_ = k">
            <div class="vrow-head">
              <v-icon :icon="k === cur_ ? 'mdi-radiobox-marked' : 'mdi-radiobox-blank'" :color="k === cur_ ? 'primary' : undefined" size="18" />
              <span class="vsku num">{{ x.sku || (prefix ? `TK-${prefix}-······` : $t('pm.skuPending')) }}</span>
              <v-chip v-if="!x.id" size="x-small" color="primary" variant="tonal">{{ $t('pm.new') }}</v-chip>
              <v-chip v-if="!x.is_active" size="x-small">{{ $t('c.inactive') }}</v-chip>
              <v-spacer />
              <span v-if="x.id" class="text-caption muted">{{ $t('prod.stock') }} <b class="num">{{ x.stock_qty }}</b></span>
              <v-btn v-if="!x.id && f.variants.length > 1" icon="mdi-close" size="x-small" variant="text" :aria-label="$t('c.remove')" @click.stop="removeVariant(k)" />
            </div>
            <v-row dense class="mt-1" @click.stop="cur_ = k">
              <v-col cols="12" sm="5">
                <v-text-field v-model="x.variant_name" :label="$t('pm.variantName')" maxlength="100" :placeholder="$t('pm.variantNamePh')" hide-details="auto">
                  <template v-if="specFields.length" #append-inner>
                    <v-btn icon="mdi-auto-fix" variant="text" size="x-small" :title="$t('pm.autoVariantName')" :aria-label="$t('pm.autoVariantName')" @click.stop="autoVariantName(x)" />
                  </template>
                </v-text-field>
              </v-col>
              <v-col cols="6" sm="4"><v-text-field v-model="x.model" :label="$t('prod.model')" maxlength="100" hide-details="auto" /></v-col>
              <v-col cols="6" sm="3"><v-combobox v-model="x.unit" :items="valueOpts.units" :label="$t('prod.unit')" :return-object="false" hide-no-data hide-details="auto" /></v-col>
              <v-col v-for="s in specFields" :key="s.key" cols="6" sm="3">
                <v-combobox v-model="x.specs[s.key]" :items="specValues(s)" :label="specLabel(s)" :suffix="s.unit" :return-object="false" hide-no-data hide-details="auto" />
              </v-col>
            </v-row>
          </div>
        </section>

        <!-- ตัวเลือกรุ่นย่อยสำหรับส่วน C–F -->
        <div v-if="f.variants.length > 1" class="vpick">
          <span class="text-caption muted mr-1">{{ $t('pm.editingVariant') }}</span>
          <v-chip
            v-for="c in shownChips" :key="c.k" :color="c.k === cur_ ? 'primary' : undefined" :variant="c.k === cur_ ? 'flat' : 'tonal'" size="small" @click="cur_ = c.k"
          >{{ vLabel(c.x, c.k) }}</v-chip>
          <v-menu v-if="moreChips.length">
            <template #activator="{ props: mp }"><v-chip v-bind="mp" size="small" variant="outlined" append-icon="mdi-chevron-down">{{ $t('c.more') }} {{ moreChips.length }}</v-chip></template>
            <v-list density="compact"><v-list-item v-for="c in moreChips" :key="c.k" :title="vLabel(c.x, c.k)" :subtitle="c.x.sku" @click="cur_ = c.k" /></v-list>
          </v-menu>
        </div>

        <!-- C. ผู้ผลิต + เลขอะไหล่ -->
        <section data-section="c" class="sec">
          <div class="d-flex align-center flex-wrap ga-2">
            <h3 class="sec-title mb-0"><span class="sec-key">C</span>{{ $t('pm.sC') }}<span v-if="f.variants.length > 1" class="muted sec-for"> · {{ vLabel(v, cur_) }}</span></h3>
            <v-spacer /><v-btn variant="text" color="primary" size="small" prepend-icon="mdi-plus" @click="addPart">{{ $t('pm.addPart') }}</v-btn>
          </div>
          <div class="text-caption muted mb-2">{{ $t('pm.partHint') }}</div>
          <div v-if="!v.part_numbers.length" class="empty">{{ $t('pm.noParts') }}</div>
          <div v-for="(p, k) in v.part_numbers" :key="k" class="grid parts">
            <v-select v-model="p.type" :items="PART_TYPES.map((x) => ({ value: x, title: $t(`pm.pt.${x}`) }))" :label="$t('c.type')" hide-details />
            <v-combobox v-model="p.manufacturer" :items="manufacturers" :label="$t('pm.manufacturer')" :return-object="false" hide-no-data hide-details />
            <v-text-field v-model="p.part_no" :label="$t('pm.partNo') + ' *'" maxlength="80" class="num" :error-messages="tried && !p.part_no.trim() ? [' '] : []" hide-details="auto" />
            <v-btn :icon="p.is_primary ? 'mdi-star' : 'mdi-star-outline'" :color="p.is_primary ? 'warning' : undefined" variant="text" size="small" :title="$t('pm.primary')" :aria-label="$t('pm.primary')" @click="setPrimary(v.part_numbers, k)" />
            <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="v.part_numbers.splice(k, 1)" />
          </div>
        </section>

        <!-- D. บาร์โค้ด -->
        <section data-section="d" class="sec">
          <div class="d-flex align-center flex-wrap ga-2">
            <h3 class="sec-title mb-0"><span class="sec-key">D</span>{{ $t('pm.sD') }}<span v-if="f.variants.length > 1" class="muted sec-for"> · {{ vLabel(v, cur_) }}</span></h3>
            <v-spacer />
            <v-btn variant="text" size="small" prepend-icon="mdi-barcode-scan" :disabled="!v.id || hasInternal" :loading="bcBusy" :title="!v.id ? $t('pm.saveFirst') : ''" @click="makeInternal">{{ $t('pm.makeInternal') }}</v-btn>
            <v-btn variant="text" color="primary" size="small" prepend-icon="mdi-plus" @click="addBarcode">{{ $t('pm.addBarcode') }}</v-btn>
          </div>
          <div class="text-caption muted mb-2">{{ v.id ? $t('pm.barcodeHint') : $t('pm.saveFirstBarcode') }}</div>
          <div v-if="!v.barcodes.length" class="empty">{{ $t('pm.noBarcodes') }}</div>
          <div v-for="(b, k) in v.barcodes" :key="k" class="grid bcs">
            <v-text-field
              v-model="b.code" :label="$t('prod.barcode') + ' *'" maxlength="50" class="num" :readonly="b.source === 'internal'" hide-details="auto"
              :error-messages="tried && !b.code.trim() ? [' '] : bcError(b)" @update:model-value="b.type = guessType(($event || '').trim())"
            />
            <v-select v-model="b.type" :items="BC_TYPES" :label="$t('c.type')" hide-details :disabled="b.source === 'internal'" />
            <span class="text-caption muted src">{{ b.source === 'internal' ? $t('pm.internal') : $t('pm.fromMaker') }}</span>
            <v-btn :icon="b.is_primary ? 'mdi-star' : 'mdi-star-outline'" :color="b.is_primary ? 'warning' : undefined" variant="text" size="small" :title="$t('pm.primaryScan')" :aria-label="$t('pm.primaryScan')" @click="setPrimary(v.barcodes, k)" />
            <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="v.barcodes.splice(k, 1)" />
          </div>
          <div class="label-row">
            <v-icon icon="mdi-label-outline" size="18" class="muted" />
            <span class="text-body-2">{{ $t('pm.label') }}</span>
            <v-text-field v-model.number="labelCopies" type="number" min="1" max="500" :label="$t('pm.copies')" hide-details density="compact" style="max-width: 110px" />
            <v-btn variant="outlined" size="small" prepend-icon="mdi-printer-outline" :disabled="!v.sku" :title="!v.sku ? $t('pm.saveFirst') : ''" @click="printLabel">{{ $t('pm.printLabel') }}</v-btn>
          </div>
        </section>

        <!-- E. supplier -->
        <section data-section="e" class="sec">
          <div class="d-flex align-center flex-wrap ga-2">
            <h3 class="sec-title mb-0"><span class="sec-key">E</span>{{ $t('pm.sE') }}<span v-if="f.variants.length > 1" class="muted sec-for"> · {{ vLabel(v, cur_) }}</span></h3>
            <v-spacer /><v-btn v-if="suppliers.length" variant="text" color="primary" size="small" prepend-icon="mdi-plus" @click="addSupplier">{{ $t('pm.addSupplier') }}</v-btn>
          </div>
          <div class="text-caption muted mb-2">{{ $t('pm.supplierHint') }}</div>
          <div v-if="!suppliers.length" class="empty">{{ $t('pm.noSupplierPerm') }}</div>
          <div v-else-if="!v.suppliers.length" class="empty">{{ $t('pm.noSuppliers') }}</div>
          <div v-for="(s, k) in (suppliers.length ? v.suppliers : [])" :key="k" class="sup">
            <div class="grid sup1">
              <v-autocomplete
                v-model="s.supplier_id" :items="supplierItems(s)" item-title="name" item-value="id" :label="$t('po.supplier') + ' *'" hide-details="auto"
                :error-messages="tried && !s.supplier_id ? [' '] : []"
              />
              <v-text-field v-model="s.supplier_sku" :label="$t('pm.supplierSku')" maxlength="80" class="num" hide-details />
              <v-text-field v-model="s.supplier_part_no" :label="$t('pm.supplierPartNo')" maxlength="80" class="num" hide-details />
              <v-btn :icon="s.is_preferred ? 'mdi-star' : 'mdi-star-outline'" :color="s.is_preferred ? 'warning' : undefined" variant="text" size="small" :title="$t('pm.preferred')" :aria-label="$t('pm.preferred')" @click="v.suppliers.forEach((x, i) => { x.is_preferred = i === k; })" />
              <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="v.suppliers.splice(k, 1)" />
            </div>
            <div class="grid sup2">
              <v-combobox v-model="s.purchase_unit" :items="valueOpts.units" :label="$t('pm.purchaseUnit')" :return-object="false" hide-no-data hide-details />
              <MoneyInput v-model="s.conversion_factor" :label="$t('pm.conversion')" :suffix="v.unit || ''" hide-details :prefix="s.purchase_unit ? `1 ${s.purchase_unit} =` : ''" />
              <MoneyInput v-model="s.moq" :label="$t('pm.moq')" hide-details />
              <MoneyInput v-model="s.lead_time_days" :label="$t('pm.leadTime')" :suffix="$t('pm.days')" hide-details />
            </div>
            <div v-if="showCost && s.last_purchase_date" class="text-caption muted mt-1">
              {{ $t('pm.lastBought') }}: <b class="num">{{ cur(s.last_purchase_price, s.currency_code || supplierById(s.supplier_id)?.currency) }}</b> · {{ date(s.last_purchase_date) }}
            </div>
          </div>
        </section>

        <!-- F. ราคา + สต็อก -->
        <section data-section="f" class="sec">
          <h3 class="sec-title"><span class="sec-key">F</span>{{ $t('pm.sF') }}<span v-if="f.variants.length > 1" class="muted sec-for"> · {{ vLabel(v, cur_) }}</span>
            <v-spacer />
            <v-btn v-if="app.can('sales.price_override')" variant="text" size="small" color="primary" prepend-icon="mdi-tag-multiple-outline" append-icon="mdi-open-in-new" href="/products/prices" target="_blank" data-testid="pm-price-grid">{{ $t('pm.priceGrid') }}</v-btn>
          </h3>
          <v-row dense>
            <v-col cols="12" sm="4"><MoneyInput v-model="v.price_retail" satang :label="$t('level.retail')" suffix="THB" /></v-col>
            <v-col cols="12" sm="4"><MoneyInput v-model="v.price_wholesale" satang :label="$t('level.wholesale')" suffix="THB" /></v-col>
            <v-col cols="12" sm="4"><MoneyInput v-model="v.price_dealer" satang :label="$t('level.dealer')" suffix="THB" /></v-col>
            <template v-if="showCost">
              <v-col cols="12" sm="4"><MoneyInput v-model="v.cost_price" satang :label="$t('prod.costRef')" suffix="THB" :hint="$t('prod.costHint')" persistent-hint /></v-col>
              <v-col cols="12" sm="4">
                <v-text-field
                  :model-value="lastPrice ? cur(lastPrice.last_purchase_price, lastPrice.currency_code) : '–'" :label="$t('pm.lastPrice')" readonly variant="filled"
                  :hint="lastPrice ? `${supplierById(lastPrice.supplier_id)?.name || ''} · ${date(lastPrice.last_purchase_date)}` : $t('pm.lastPriceNone')" persistent-hint
                />
              </v-col>
            </template>
            <v-col cols="12" sm="4"><MoneyInput v-model="v.min_stock" :label="$t('pm.reorderLevel')" :hint="$t('pm.reorderHint')" persistent-hint /></v-col>
            <v-col cols="12" sm="4"><MoneyInput v-model="v.target_stock" :label="$t('sug.targetStock')" :hint="$t('sug.targetHint')" persistent-hint :disabled="!v.is_stocked" /></v-col>
            <v-col cols="12" sm="6"><v-switch v-model="v.is_stocked" :label="$t('pm.trackStock')" hide-details /></v-col>
            <v-col cols="12" sm="6"><v-switch v-model="v.is_active" :label="$t('pm.variantActive')" hide-details /></v-col>
          </v-row>
          <div class="sub">{{ $t('prod.gWarranty') }}</div>
          <v-row dense>
            <v-col cols="6" sm="3"><MoneyInput v-model="v.warranty_months" :label="$t('prod.wMonths')" :hint="$t('prod.wNone')" persistent-hint /></v-col>
            <v-col cols="6" sm="3"><MoneyInput v-model="v.warranty_km" :label="$t('prod.wKm')" /></v-col>
            <v-col cols="12" sm="6"><v-text-field v-model="v.warranty_terms" :label="$t('prod.wTerms')" maxlength="255" /></v-col>
          </v-row>
          <div class="sub">{{ $t('prod.gFit') }}</div>
          <FitmentEditor v-model="v.fitments" :tried="tried" />
          <template v-if="v.images?.length">
            <div class="sub">{{ $t('pm.variantImages') }}</div>
            <div class="imgs">
              <div v-for="img in v.images" :key="img.id" class="img">
                <img :src="img.path" alt="">
                <v-btn icon="mdi-close" size="x-small" class="del" :aria-label="$t('c.remove')" @click="removeVariantImage(img)" />
              </div>
            </div>
          </template>
        </section>
      </v-card-text>

      <div v-if="issues.length" class="pmf-issues">
        <v-icon icon="mdi-alert-circle-outline" color="error" size="18" />
        <button v-for="(i, k) in issues.slice(0, 3)" :key="k" type="button" class="issue" @click="goto(i.s, i.k)">{{ i.text }}</button>
        <span v-if="issues.length > 3" class="text-caption muted">+{{ issues.length - 3 }}</span>
      </div>
      <v-card-actions class="px-5 pb-4 pt-3 pmf-actions">
        <span class="text-caption muted d-none d-sm-inline">{{ $t('pm.variantCount', { n: f.variants.length }) }}</span>
        <v-spacer /><v-btn variant="text" @click="show = false">{{ $t('c.close') }}</v-btn>
        <v-btn v-if="!f.id" variant="tonal" color="primary" :disabled="busy" @click="save(true)">{{ $t('prod.saveNext') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="busy" @click="save()">{{ $t('c.save') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.pmf { overflow: hidden; }
.pmf-head { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-4) var(--sp-5) var(--sp-2); }
.pmf-title { flex: 1; min-width: 0; }
.pmf-nav { border-bottom: 1px solid var(--c-border); padding: 0 var(--sp-3); flex: 0 0 auto; }
.pmf-body { position: relative; padding: var(--sp-4) var(--sp-5) !important; }
.sec { padding-bottom: var(--sp-5); margin-bottom: var(--sp-5); border-bottom: 1px solid var(--c-border); }
.sec:last-child { border-bottom: 0; margin-bottom: 0; }
.sec-title { font-size: var(--fs-md, 15px); font-weight: 600; display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-2); }
.sec-key { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: var(--r-sm); background: var(--c-primary-soft, rgba(var(--v-theme-primary), .12)); color: rgb(var(--v-theme-primary)); font-size: var(--fs-xs); font-weight: 700; }
.sec-for { font-weight: 400; font-size: var(--fs-sm, 13px); }
.sub { font-size: var(--fs-xs); font-weight: 600; color: var(--c-muted); margin: var(--sp-4) 0 var(--sp-2); }
.empty { border: 1px dashed var(--c-border); border-radius: var(--r-sm); padding: var(--sp-3); color: var(--c-muted); font-size: var(--fs-sm, 13px); text-align: center; }
.grid { display: grid; gap: var(--sp-2); align-items: start; margin-bottom: var(--sp-2); }
.parts { grid-template-columns: 150px 1fr 1fr 36px 36px; }
.bcs { grid-template-columns: 1fr 130px 110px 36px 36px; }
.bcs .src { align-self: center; }
.sup { border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-3); margin-bottom: var(--sp-2); }
.sup1 { grid-template-columns: 1.3fr 1fr 1fr 36px 36px; }
.sup2 { grid-template-columns: repeat(4, 1fr); margin-bottom: 0; }
.vrow { border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3) var(--sp-3); margin-bottom: var(--sp-2); cursor: pointer; transition: border-color .15s; }
.vrow:hover { border-color: rgba(var(--v-theme-primary), .45); }
.vrow.on { border-color: var(--c-steel); background: var(--c-steel-soft); }
.vrow-head { display: flex; align-items: center; gap: var(--sp-2); min-height: 28px; }
.vsku { font-weight: 600; font-size: var(--fs-sm, 13px); }
.vpick { position: sticky; top: calc(-1 * var(--sp-4)); z-index: 2; display: flex; align-items: center; gap: var(--sp-2); overflow: hidden; white-space: nowrap; padding: var(--sp-2) 0; margin: calc(-1 * var(--sp-3)) 0 var(--sp-3); background: rgb(var(--v-theme-surface)); border-bottom: 1px solid var(--c-border); }
.label-row { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; margin-top: var(--sp-3); padding-top: var(--sp-3); border-top: 1px dashed var(--c-border); }
.imgs { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.img { position: relative; width: 88px; height: 88px; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.img img { width: 100%; height: 100%; object-fit: cover; }
.img .del { position: absolute; top: 4px; right: 4px; }
.img.add { height: 88px; border-style: dashed; }
.pmf-issues { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; padding: var(--sp-2) var(--sp-5); border-top: 1px solid var(--c-border); background: rgba(var(--v-theme-error), .06); }
.issue { font-size: var(--fs-xs); color: rgb(var(--v-theme-error)); text-decoration: underline; text-underline-offset: 2px; background: none; border: 0; cursor: pointer; padding: 0; }
.pmf-actions { border-top: 1px solid var(--c-border); }
@media (max-width: 700px) {
  .pmf-body { padding: var(--sp-3) !important; }
  .parts { grid-template-columns: 1fr 1fr 36px 36px; }
  .parts > :nth-child(3) { order: 5; grid-column: 1 / -1; }
  .bcs { grid-template-columns: 1fr 36px 36px; }
  .bcs > :nth-child(2), .bcs .src { display: none; }
  .sup1 { grid-template-columns: 1fr 36px 36px; }
  .sup1 > :nth-child(2), .sup1 > :nth-child(3) { order: 5; grid-column: 1 / -1; }
  .sup2 { grid-template-columns: 1fr 1fr; }
}
</style>
