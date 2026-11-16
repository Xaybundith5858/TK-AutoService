<script setup>
// นำเข้าสินค้า + ยอดยกมา: คัดลอกจาก Excel แล้ววาง (หรือเลือกไฟล์ CSV) → ตรวจ → นำเข้า
// server ตรวจทุกแถวก่อน ผิดแม้แถวเดียวจะไม่บันทึกอะไรเลย
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, num, locName } from '../utils/format';
import { buildProductName } from '../utils/productName';

const props = defineProps({ categories: { type: Array, default: () => [] } });
const show = defineModel({ type: Boolean, default: false });
const emit = defineEmits(['done']);
const app = useApp();
const { t, te, locale } = useI18n();
const canOpening = app.can('stock.manage') && app.can('cost.view');

const BASE = ['sku', 'name', 'category', 'brand', 'model', 'mpn', 'supplier_sku', 'unit', 'barcode', 'price_retail', 'price_wholesale', 'price_dealer', 'min_stock',
  'warranty_months', 'warranty_km', 'fitment', 'opening_qty', 'opening_cost'];
const specKeys = computed(() => [...new Set(props.categories.flatMap((c) => (c.spec_schema || []).map((s) => s.key)))]);
const columns = computed(() => [...BASE.filter((k) => canOpening || !k.startsWith('opening')), ...specKeys.value.map((k) => `spec_${k}`)]);

const raw = ref('');
const updateExisting = ref(false);
const result = ref(null); // ผลตรวจล่าสุด
const checkedFor = ref(''); // ข้อมูลที่ผ่านการตรวจแล้ว
const busy = ref(false);

/** แยกตาราง: วางจาก Excel = tab, ไฟล์ CSV = comma (รองรับเครื่องหมายคำพูด) */
function parse(text) {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const first = src.split('\n')[0] || '';
  const sep = first.includes('\t') ? '\t' : ',';
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const table = computed(() => {
  const rows = parse(raw.value);
  if (rows.length < 2) return { headers: [], body: [], unknown: [] };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const unknown = headers.filter((h) => h && !columns.value.includes(h));
  return { headers, body: rows.slice(1), unknown };
});

const payloadRows = computed(() => table.value.body.map((cells) => {
  const r = { specs: {} };
  table.value.headers.forEach((h, i) => {
    const v = (cells[i] ?? '').trim();
    if (h.startsWith('spec_')) { if (v) r.specs[h.slice(5)] = v; } else if (BASE.includes(h)) r[h] = v;
  });
  // ไม่มีชื่อ → สร้างจากยี่ห้อ + รุ่น + สเปก ตามรูปแบบของหมวด
  if (!r.name && r.category) {
    const cat = props.categories.find((c) => [c.name, c.name_th, c.name_en].filter(Boolean).map((x) => x.toLowerCase()).includes(r.category.toLowerCase()));
    if (cat) r.name = buildProductName({ brand: r.brand, model: r.model, specs: r.specs, schema: cat.spec_schema });
  }
  return r;
}));
const signature = computed(() => JSON.stringify([payloadRows.value, updateExisting.value]));
const ready = computed(() => result.value?.ok && checkedFor.value === signature.value);

function template() {
  const sample = { sku: 'AVX-AX066-2095', category: 'Alloy wheels', brand: 'AVIRAX', model: 'AX066', unit: 'ວົງ', price_retail: '7500', warranty_months: '12',
    fitment: 'Toyota|Hilux Revo|2015-2024; Toyota|Fortuner|2015-',
    opening_qty: '8', opening_cost: '5000', spec_diameter: '20', spec_width: '9.5', spec_pcd: '6x139.7', spec_offset: '0', spec_cb: '106', spec_color: 'CANDY BLACK' };
  const csv = [columns.value.join(','), columns.value.map((c) => sample[c] ?? '').join(',')].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'tk-products-template.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}
async function pickFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) raw.value = await file.text();
  result.value = null;
}

async function run(dry) {
  busy.value = true;
  try {
    const sig = signature.value;
    const r = await api.post('/products/import', { rows: payloadRows.value, update_existing: updateExisting.value, dry_run: dry });
    result.value = r;
    if (dry && r.ok) checkedFor.value = sig;
    if (!dry && r.ok) {
      app.ok(t('imp.done', { n: r.summary.rows }));
      emit('done');
      raw.value = ''; result.value = null; show.value = false;
    }
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
const errText = (e) => `${t('imp.row', { n: e.row + 1 })} · ${e.field} · ${te(`imp.err.${e.code}`) ? t(`imp.err.${e.code}`) : e.code}`;
const catNames = computed(() => props.categories.map((c) => locName(c, locale.value)).join(', '));
</script>

<template>
  <v-dialog v-model="show" max-width="1000" scrollable>
    <v-card>
      <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('imp.title') }}</v-card-title>
      <v-card-text class="px-5">
        <ol class="steps">
          <li>{{ $t('imp.step1') }} <v-btn variant="text" color="primary" size="small" prepend-icon="mdi-download" @click="template">{{ $t('imp.template') }}</v-btn></li>
          <li>{{ $t('imp.step2') }}</li>
          <li>{{ $t('imp.step3') }}</li>
        </ol>
        <div class="small muted mb-2">{{ $t('imp.catHint') }} {{ catNames }}</div>
        <div v-if="!canOpening" class="small text-warning mb-2">{{ $t('imp.noOpening') }}</div>
        <v-textarea v-model="raw" :label="$t('imp.paste')" rows="6" class="mono" :placeholder="columns.join('\t')" @update:model-value="result = null" />
        <div class="d-flex align-center ga-3 flex-wrap">
          <v-btn tag="label" variant="outlined" size="small" prepend-icon="mdi-file-delimited-outline">
            {{ $t('imp.file') }}<input type="file" accept=".csv,.tsv,.txt,text/csv" hidden @change="pickFile">
          </v-btn>
          <v-checkbox v-model="updateExisting" :label="$t('imp.updateExisting')" hide-details density="compact" />
        </div>

        <v-alert v-if="table.unknown.length" type="warning" variant="tonal" density="compact" class="mt-3">{{ $t('imp.unknownCols') }}: {{ table.unknown.join(', ') }}</v-alert>

        <template v-if="table.body.length">
          <div class="section-title mt-4">{{ $t('imp.preview', { n: table.body.length }) }}</div>
          <div class="preview">
            <v-table density="compact">
              <thead><tr><th>#</th><th>SKU</th><th>{{ $t('c.name') }}</th><th>{{ $t('prod.category') }}</th><th class="num">{{ $t('level.retail') }}</th><th v-if="canOpening" class="num">{{ $t('imp.openingQty') }}</th><th v-if="canOpening" class="num">{{ $t('imp.openingCost') }}</th></tr></thead>
              <tbody>
                <tr v-for="(r, k) in payloadRows.slice(0, 100)" :key="k" :class="{ bad: result?.errors?.some((e) => e.row === k + 1) }">
                  <td class="muted">{{ k + 2 }}</td><td>{{ r.sku }}</td><td>{{ r.name }}</td><td>{{ r.category }}</td>
                  <td class="num">{{ r.price_retail }}</td><td v-if="canOpening" class="num">{{ r.opening_qty }}</td><td v-if="canOpening" class="num">{{ r.opening_cost }}</td>
                </tr>
              </tbody>
            </v-table>
          </div>
        </template>

        <v-alert v-if="result && !result.ok" type="error" variant="tonal" density="compact" class="mt-3">
          <div class="font-weight-medium mb-1">{{ $t('imp.hasErrors', { n: result.errors.length }) }}</div>
          <div v-for="(e, k) in result.errors.slice(0, 30)" :key="k" class="small">{{ errText(e) }}</div>
        </v-alert>
        <v-alert v-if="result?.ok" type="success" variant="tonal" density="compact" class="mt-3">
          {{ $t('imp.summary', { c: result.summary.create, u: result.summary.update, q: num(result.summary.opening_qty), v: thb(result.summary.opening_value_thb) }) }}
          <div v-if="result.summary.new_brands.length" class="small">{{ $t('imp.newBrands') }}: {{ result.summary.new_brands.join(', ') }}</div>
        </v-alert>
      </v-card-text>
      <v-card-actions class="px-5 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="show = false">{{ $t('c.close') }}</v-btn>
        <v-btn variant="outlined" :disabled="!table.body.length" :loading="busy && !ready" @click="run(true)">{{ $t('imp.check') }}</v-btn>
        <v-btn variant="flat" color="primary" :disabled="!ready" :loading="busy && ready" @click="run(false)">{{ $t('imp.import') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.steps { padding-left: 20px; margin-bottom: var(--sp-2); }
.steps li { margin-bottom: 2px; }
.small { font-size: var(--fs-xs); }
.mono :deep(textarea) { font-family: ui-monospace, Consolas, monospace; font-size: 12px; white-space: pre; }
.preview { max-height: 280px; overflow: auto; border: 1px solid var(--c-border); border-radius: var(--r-sm); }
tr.bad td { background: var(--c-error-soft); }
</style>
