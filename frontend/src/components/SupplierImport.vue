<script setup>
// แท็บ "นำเข้าไฟล์ supplier" ใน Smart PO: เลือกไฟล์ .xlsx/.csv หรือวางจาก Excel → จับคู่คอลัมน์ → ตรวจ (ไม่บันทึก) → เลือกสินค้าให้แถวที่ไม่เจอ → ใส่ใบสั่งซื้อ
// ลำดับจับคู่ที่ server: รหัสของ supplier นี้ → ผู้ผลิต+เลขอะไหล่ → แคตตาล็อก → เลือกเอง · นำเข้าไฟล์เดิมซ้ำไม่สร้างสินค้า/รหัสซ้ำ
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, locName } from '../utils/format';
import { readSheetFile, parseText, fileHash } from '../utils/sheetRead';

const props = defineProps({
  supplier: { type: Object, required: true },
  categories: { type: Array, default: () => [] },
});
const emit = defineEmits(['add']);
const app = useApp();
const { t, locale } = useI18n();
const canCreate = app.can('products.manage');
// หน่วยนับของสินค้าที่สร้างใหม่: ตัวเลือกจากหน่วยที่ใช้จริง/ที่ตั้งไว้ (พิมพ์หน่วยใหม่ได้ ระบบบันทึกให้เอง)
const unitItems = ref([]);
onMounted(async () => { if (canCreate) try { unitItems.value = (await api.get('/products/value-options')).units || []; } catch { unitItems.value = []; } });

const FIELDS = ['supplier_sku', 'part_no', 'manufacturer', 'name', 'detail', 'barcode', 'purchase_unit', 'conversion_factor', 'qty', 'unit_price', 'sku'];
const ALIASES = {
  supplier_sku: ['supplier_sku', 'supplier code', 'item code', 'item no', 'code', 'product code', 'article', 'art no', 'sku', 'รหัสสินค้า', 'รหัส', 'ລະຫັດສິນຄ້າ', 'ລະຫັດ'],
  part_no: ['part_no', 'part no', 'part number', 'p/n', 'pn', 'mpn', 'oem', 'oem no', 'เลขอะไหล่', 'ເລກອາໄຫຼ່', 'model'],
  manufacturer: ['manufacturer', 'brand', 'make', 'maker', 'ยี่ห้อ', 'ผู้ผลิต', 'ຍີ່ຫໍ້', 'ຜູ້ຜະລິດ'],
  name: ['name', 'description', 'desc', 'product name', 'item name', 'product', 'item description', 'ชื่อสินค้า', 'รายการ', 'ชื่อ', 'ຊື່ສິນຄ້າ', 'ລາຍການ', 'ຊື່'],
  detail: ['detail', 'details', 'specification', 'specifications', 'specs', 'รายละเอียด', 'ລາຍລະອຽດ'],
  barcode: ['barcode', 'ean', 'upc', 'บาร์โค้ด', 'ບາໂຄດ'],
  purchase_unit: ['unit', 'uom', 'units', 'หน่วย', 'ໜ່ວຍ'],
  conversion_factor: ['conversion_factor', 'conversion', 'pcs/unit', 'pcs per unit', 'per box', 'pack qty', 'ตัวคูณ', 'ຕົວຄູນ'],
  qty: ['qty', 'quantity', "q'ty", 'order qty', 'pcs', 'จำนวน', 'ຈຳນວນ'],
  unit_price: ['unit_price', 'unit price', 'u/price', 'price', 'fob', 'cost', 'ราคาต่อหน่วย', 'ราคา', 'ລາຄາຕໍ່ໜ່ວຍ', 'ລາຄາ'],
  sku: ['tk sku', 'tk_sku', 'our sku'],
};
const norm = (h) => String(h || '').toLowerCase().replace(/[.:]/g, '').replace(/\s+/g, ' ').trim();
/** เดาช่องจากชื่อคอลัมน์: ตรงทั้งคำก่อน · ไม่ตรง → คำย่อยตรงทั้งคำ / ชื่อยาวที่อยู่ในหัวคอลัมน์ (ยาวสุดชนะ เช่น "PRICE/UNIT" = ราคา ไม่ใช่หน่วย) */
function guessField(h) {
  const n = norm(h);
  if (!n) return null;
  for (const f of FIELDS) if (ALIASES[f].includes(n)) return f;
  const words = n.split(/[^a-z0-9฀-໿']+/).filter(Boolean); // คำไทย/ลาวนับเป็นตัวอักษร
  let best = null; let score = 0;
  for (const f of FIELDS) {
    for (const a of ALIASES[f]) {
      const hit = words.includes(a) || (a.length >= 4 && n.includes(a));
      if (hit && a.length > score) { best = f; score = a.length; }
    }
  }
  return best;
}

// ไฟล์ที่มีทั้งช่องชื่อและช่อง Description → Description คือรายละเอียด · มีอย่างเดียว → ใช้เป็นชื่อ (สร้างสินค้าต้องมีชื่อ)
const NAME_HEADS = ['name', 'product name', 'item name', 'ชื่อสินค้า', 'ชื่อ', 'ຊື່ສິນຄ້າ', 'ຊື່'];
const DESC_HEADS = ['description', 'desc', 'item description'];
function guessColumns(heads) {
  const hasName = heads.some((h) => NAME_HEADS.includes(norm(h)));
  const used = new Set();
  const map = heads.map((h) => {
    const g = hasName && DESC_HEADS.includes(norm(h)) ? 'detail' : guessField(h);
    if (!g || used.has(g)) return null;
    used.add(g);
    return g;
  });
  return used.has('detail') && !used.has('name') ? map.map((g) => (g === 'detail' ? 'name' : g)) : map;
}

const step = ref('file'); // file → map → check
const busy = ref(false);
const raw = ref([]); // แถวดิบทั้งไฟล์
const fileName = ref('');
const hash = ref('');
const pasteText = ref('');
const headerRow = ref(0);
const colMap = ref([]); // index คอลัมน์ → field
const result = ref(null);
const choice = ref({}); // row → { mode: 'skip'|'pick'|'create', variant_id, category_id, name }

async function onFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  busy.value = true;
  try {
    raw.value = await readSheetFile(file);
    fileName.value = file.name;
    try { hash.value = await fileHash(file); } catch { hash.value = ''; }
    prepare();
  } catch (err) {
    app.fail(new Error(t(`sim.err.${['XLS_OLD', 'BROWSER_OLD', 'NOT_XLSX'].includes(err.message) ? err.message : 'READ'}`)));
  } finally { busy.value = false; }
}
function usePaste() {
  raw.value = parseText(pasteText.value);
  fileName.value = ''; hash.value = '';
  prepare();
}
/** หาหัวตาราง: แถวใน 15 แถวแรกที่ชื่อคอลัมน์ตรงกับช่องที่รู้จักมากที่สุด (ไฟล์ supplier มักมีหัวกระดาษด้านบน) */
function prepare() {
  if (raw.value.length < 2) { app.warn(t('sim.tooFew')); return; }
  let best = 0; let score = -1;
  raw.value.slice(0, 15).forEach((r, i) => {
    const s = new Set(r.map(guessField).filter(Boolean)).size;
    if (s > score) { score = s; best = i; }
  });
  setHeader(best);
  step.value = 'map';
}
function setHeader(i) {
  headerRow.value = i;
  colMap.value = guessColumns(raw.value[i] || []);
}
const width = computed(() => Math.max(0, ...raw.value.slice(headerRow.value, headerRow.value + 50).map((r) => r.length)));
const headers = computed(() => Array.from({ length: width.value }, (_, i) => raw.value[headerRow.value]?.[i] || `#${i + 1}`));
const bodyRows = computed(() => raw.value.slice(headerRow.value + 1));
const fieldItems = computed(() => [{ value: null, title: t('sim.ignore') }, ...FIELDS.map((f) => ({ value: f, title: t(`sim.f.${f}`) }))]);
const mappedOk = computed(() => colMap.value.some((f) => ['supplier_sku', 'part_no', 'name', 'barcode', 'sku'].includes(f)));

// ตัวเลขจากไฟล์: ตัดคอมมา/สกุลเงิน · Excel เก็บทศนิยมแบบ float (5303.7399999) → ปัดเป็น 2 ตำแหน่งตามที่ผู้ขายเห็นในไฟล์
const cleanNum = (v) => {
  const s = String(v ?? '').replace(/[^\d.-]/g, '');
  if (/^\d+\.0+$/.test(s)) return s.split('.')[0];
  if (/^\d+\.\d{3,}$/.test(s)) return Number(s).toFixed(2);
  return s;
};
const payloadRows = computed(() => bodyRows.value.map((cells) => {
  const r = {};
  colMap.value.forEach((f, i) => {
    if (!f) return;
    const v = String(cells[i] ?? '').trim();
    r[f] = ['qty', 'unit_price', 'conversion_factor'].includes(f) ? cleanNum(v) : v;
  });
  return r;
}));

async function check() {
  busy.value = true;
  try {
    result.value = await api.post(`/suppliers/${props.supplier.id}/import`, { rows: payloadRows.value, dry_run: true, file_name: fileName.value || undefined });
    const c = {};
    for (const r of result.value.rows) if (!r.variant_id) c[r.row] = { mode: r.candidates?.length === 1 ? 'pick' : 'skip', variant_id: r.candidates?.length === 1 ? r.candidates[0].id : null, category_id: null, unit: r.purchase_unit || null, name: r.name || '' };
    choice.value = c;
    step.value = 'check';
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

const rows = computed(() => result.value?.rows || []);
const toAdd = computed(() => rows.value.filter((r) => !r.errors.length && (r.variant_id || ['pick', 'create'].includes(choice.value[r.row]?.mode))).length);
const createBad = computed(() => Object.values(choice.value).some((c) => (c.mode === 'create' && (!c.name?.trim() || !String(c.unit || '').trim())) || (c.mode === 'pick' && !c.variant_id)));

// สร้างใหม่ทั้งหมด: ใช้กับแถวที่ยังไม่พบ ไม่มีข้อมูลผิด มีชื่อ และมีจำนวนหรือราคา (ข้ามแถวหัวกลุ่ม เช่น "SHOCK ABSORBER")
const bulk = ref({ category_id: null, unit: null });
const bulkRows = computed(() => rows.value.filter((r) => !r.variant_id && !r.errors.length && choice.value[r.row] && r.name && (r.qty || r.unit_price)));
const bulkReady = computed(() => bulkRows.value.length && String(bulk.value.unit || '').trim());
function createAll() {
  for (const r of bulkRows.value) {
    const c = choice.value[r.row];
    c.mode = 'create';
    if (bulk.value.category_id) c.category_id = bulk.value.category_id;
    c.unit = String(bulk.value.unit).trim();
    if (!c.name?.trim()) c.name = r.name;
  }
  app.ok(t('sim.bulkDone', { n: bulkRows.value.length }));
}
async function commit() {
  const mappings = Object.entries(choice.value).flatMap(([row, c]) => {
    if (c.mode === 'pick' && c.variant_id) return [{ row: Number(row), variant_id: c.variant_id }];
    if (c.mode === 'create') return [{ row: Number(row), create: { category_id: c.category_id, name: c.name, unit: String(c.unit || '').trim() } }];
    return [];
  });
  if (mappings.some((x) => x.create) && !(await app.confirm(t('sim.createTitle', { n: mappings.filter((x) => x.create).length }), t('sim.createText')))) return;
  busy.value = true;
  try {
    const r = await api.post(`/suppliers/${props.supplier.id}/import`, { rows: payloadRows.value, dry_run: false, mappings, file_name: fileName.value || undefined, file_hash: hash.value || undefined });
    emit('add', r.items);
    app.ok(t('sim.done', { n: r.items.length, mapped: r.summary.mapped, created: r.summary.created }));
    reset();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
function reset() { step.value = 'file'; raw.value = []; result.value = null; choice.value = {}; pasteText.value = ''; bulk.value = { category_id: null, unit: null }; }

const BY = { supplier_code: 'mdi-truck-check-outline', part_number: 'mdi-factory', sku: 'mdi-tag-outline', barcode: 'mdi-barcode', name: 'mdi-format-text', manual: 'mdi-hand-pointing-right' };
const fileText = (r) => [r.supplier_sku, r.part_no || r.supplier_part_no, r.manufacturer].filter(Boolean).join(' · ');
// รายละเอียดหลายบรรทัด → บรรทัดเดียวคั่นด้วย · (ดูครบเมื่อชี้เมาส์ บันทึกตามไฟล์)
const oneLine = (s) => s.replace(/:\s*\n[-•\s]*/g, ': ').replace(/\s*\n[-•\s]*/g, ' · ');
const catItems = computed(() => props.categories.filter((c) => c.sku_prefix && c.is_active !== false).map((c) => ({ value: c.id, title: `${locName(c, locale.value)} · TK-${c.sku_prefix}` })));

function template() {
  const csv = ['supplier_sku,part_no,manufacturer,name,detail,purchase_unit,conversion_factor,qty,unit_price', ',,,,,,1,,'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'supplier-order-template.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}
</script>

<template>
  <div class="sim">
    <!-- 1. เลือกไฟล์ / วาง -->
    <div v-if="step === 'file'" class="sim-file">
      <div class="drop">
        <v-icon icon="mdi-microsoft-excel" size="32" class="muted" />
        <div class="text-body-2">{{ $t('sim.pick', { name: supplier.name }) }}</div>
        <div class="d-flex ga-2 flex-wrap justify-center">
          <v-btn tag="label" variant="flat" color="primary" prepend-icon="mdi-file-upload-outline" :loading="busy">
            {{ $t('sim.chooseFile') }}<input type="file" accept=".xlsx,.csv,.txt" hidden @change="onFile">
          </v-btn>
          <v-btn variant="text" prepend-icon="mdi-download-outline" @click="template">{{ $t('imp.template') }}</v-btn>
        </div>
        <div class="text-caption muted">{{ $t('sim.fileHint') }}</div>
      </div>
      <v-textarea v-model="pasteText" :label="$t('sim.paste')" rows="3" class="mt-3" hide-details />
      <div class="d-flex justify-end mt-2"><v-btn variant="tonal" :disabled="!pasteText.trim()" @click="usePaste">{{ $t('sim.usePaste') }}</v-btn></div>
    </div>

    <!-- 2. จับคู่คอลัมน์ -->
    <div v-else-if="step === 'map'">
      <div class="d-flex align-center ga-2 flex-wrap mb-2">
        <v-chip v-if="fileName" size="small" prepend-icon="mdi-file-excel-outline">{{ fileName }}</v-chip>
        <span class="text-caption muted">{{ $t('sim.rowsFound', { n: bodyRows.length }) }}</span>
        <v-spacer />
        <v-select :model-value="headerRow" :items="raw.slice(0, 15).map((r, i) => ({ value: i, title: `${$t('sim.row')} ${i + 1}: ${r.filter(Boolean).slice(0, 3).join(' | ')}` }))" :label="$t('sim.headerRow')" density="compact" hide-details style="max-width: 320px" @update:model-value="setHeader" />
      </div>
      <div class="text-caption muted mb-2">{{ $t('sim.mapHint') }}</div>
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr><th v-for="(h, i) in headers" :key="i"><div class="text-caption muted head-name">{{ h }}</div>
              <v-select v-model="colMap[i]" :items="fieldItems" density="compact" hide-details variant="outlined" class="map-sel" :class="{ on: colMap[i] }" /></th></tr>
          </thead>
          <tbody><tr v-for="(r, k) in bodyRows.slice(0, 6)" :key="k"><td v-for="(_, i) in headers" :key="i" :class="{ dim: !colMap[i] }">{{ r[i] }}</td></tr></tbody>
        </table>
      </div>
      <div class="d-flex ga-2 mt-3">
        <v-btn variant="text" @click="reset">{{ $t('c.back') }}</v-btn><v-spacer />
        <span v-if="!mappedOk" class="text-caption text-warning align-self-center">{{ $t('sim.needKey') }}</span>
        <v-btn variant="flat" color="primary" :loading="busy" :disabled="!mappedOk" prepend-icon="mdi-magnify-scan" @click="check">{{ $t('sim.check') }}</v-btn>
      </div>
    </div>

    <!-- 3. ผลจับคู่ -->
    <div v-else-if="step === 'check' && result">
      <div class="sum">
        <span><b class="num">{{ result.summary.rows }}</b> {{ $t('sim.sRows') }}</span>
        <span class="ok"><v-icon icon="mdi-check-circle" size="15" /> <b class="num">{{ result.summary.matched }}</b> {{ $t('sim.sMatched') }}</span>
        <span v-if="result.summary.unmatched" class="warn"><v-icon icon="mdi-help-circle" size="15" /> <b class="num">{{ result.summary.unmatched }}</b> {{ $t('sim.sUnmatched') }}</span>
        <span v-if="result.summary.errors" class="err"><v-icon icon="mdi-alert-circle" size="15" /> <b class="num">{{ result.summary.errors }}</b> {{ $t('sim.sErrors') }}</span>
      </div>
      <div v-if="canCreate && bulkRows.length" class="bulk">
        <div class="bulk-txt text-body-2"><v-icon icon="mdi-plus-box-multiple-outline" size="18" /> {{ $t('sim.bulkText', { n: bulkRows.length }) }}</div>
        <v-select v-model="bulk.category_id" :items="catItems" :label="$t('prod.category')" density="compact" hide-details clearable class="bulk-f" />
        <v-combobox v-model="bulk.unit" :items="unitItems" :label="$t('prod.unit') + ' *'" density="compact" hide-details :return-object="false" hide-no-data class="bulk-u" />
        <v-btn variant="tonal" color="primary" :disabled="!bulkReady" @click="createAll">{{ $t('sim.bulkBtn', { n: bulkRows.length }) }}</v-btn>
      </div>
      <div class="res">
        <div v-for="r in rows" :key="r.row" class="res-row" :class="{ bad: r.errors.length, miss: !r.variant_id && !r.errors.length }">
          <span class="text-caption muted num rn">{{ r.row }}</span>
          <div class="src">
            <div class="text-body-2 text-truncate">{{ r.name || fileText(r) || '–' }}</div>
            <div class="text-caption muted text-truncate">{{ r.name ? fileText(r) : '' }}
              <template v-if="r.qty"> · {{ $t('c.qty') }} <b class="num">{{ r.qty }}</b></template>
              <template v-if="r.unit_price"> · <span class="num">{{ cur(r.unit_price, supplier.currency) }}</span></template>
            </div>
            <div v-if="r.detail" class="text-caption muted detail" :title="r.detail">{{ oneLine(r.detail) }}</div>
          </div>
          <div class="dst">
            <template v-if="r.errors.length"><span class="text-caption text-error">{{ $t('sim.rowBad', { f: r.errors.map((e) => e === 'empty' ? $t('sim.empty') : $t(`sim.f.${e}`)).join(', ') }) }}</span></template>
            <div v-else-if="r.variant_id" class="hit">
              <v-icon :icon="BY[r.match_by]" size="16" color="success" />
              <div class="hit-txt">
                <div class="text-body-2 text-truncate">{{ r.variant ? `${r.variant.sku} · ${r.variant.name}` : '' }}</div>
                <div class="text-caption muted">{{ $t(`sim.by.${r.match_by}`) }}</div>
              </div>
            </div>
            <template v-else-if="choice[r.row]">
              <v-btn-toggle v-model="choice[r.row].mode" density="compact" variant="outlined" divided mandatory class="mode">
                <v-btn value="skip" size="small">{{ $t('sim.skip') }}</v-btn>
                <v-btn value="pick" size="small">{{ $t('sim.pickProduct') }}</v-btn>
                <v-btn v-if="canCreate" value="create" size="small">{{ $t('sim.create') }}</v-btn>
              </v-btn-toggle>
              <v-select
                v-if="choice[r.row].mode === 'pick'" v-model="choice[r.row].variant_id" :items="r.candidates" :item-title="(c) => `${c.sku} · ${c.name}`" item-value="id"
                :label="$t('sim.candidates')" :no-data-text="$t('sim.noCandidates')" density="compact" hide-details class="mt-1"
              />
              <div v-if="choice[r.row].mode === 'create'" class="d-flex ga-1 mt-1 flex-wrap">
                <v-text-field v-model="choice[r.row].name" :label="$t('c.name') + ' *'" density="compact" hide-details style="min-width: 180px" />
                <v-select v-model="choice[r.row].category_id" :items="catItems" :label="$t('prod.category')" density="compact" hide-details clearable style="min-width: 160px" />
                <v-combobox v-model="choice[r.row].unit" :items="unitItems" :label="$t('prod.unit') + ' *'" density="compact" hide-details :return-object="false" hide-no-data :error="!String(choice[r.row].unit || '').trim()" style="min-width: 110px; max-width: 140px" />
              </div>
            </template>
          </div>
        </div>
      </div>
      <div class="d-flex ga-2 mt-3 align-center flex-wrap">
        <v-btn variant="text" @click="step = 'map'">{{ $t('c.back') }}</v-btn><v-spacer />
        <span class="text-caption muted">{{ $t('sim.willAdd', { n: toAdd }) }}</span>
        <v-btn variant="flat" color="primary" :loading="busy" :disabled="!toAdd || createBad" prepend-icon="mdi-cart-arrow-down" @click="commit">{{ $t('sim.addToPo') }}</v-btn>
      </div>
    </div>
  </div>
</template>

<style scoped>
.drop { border: 1px dashed var(--c-border); border-radius: var(--r-md, 10px); padding: var(--sp-5); display: flex; flex-direction: column; align-items: center; gap: var(--sp-2); text-align: center; }
.tbl-wrap { overflow: auto; max-height: 300px; border: 1px solid var(--c-border); border-radius: var(--r-sm); }
.tbl { border-collapse: collapse; font-size: var(--fs-xs); width: max-content; min-width: 100%; }
.tbl th, .tbl td { border-bottom: 1px solid var(--c-border); padding: 4px 8px; text-align: left; vertical-align: top; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tbl th { position: sticky; top: 0; background: rgb(var(--v-theme-surface)); z-index: 1; min-width: 150px; }
.tbl td.dim { color: var(--c-muted); opacity: .55; }
.head-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 2px; }
.map-sel.on :deep(.v-field) { border-color: rgb(var(--v-theme-primary)); }
.sum { display: flex; gap: var(--sp-4); flex-wrap: wrap; font-size: var(--fs-sm, 13px); margin-bottom: var(--sp-2); }
.sum .ok { color: rgb(var(--v-theme-success)); } .sum .warn { color: rgb(var(--v-theme-warning)); } .sum .err { color: rgb(var(--v-theme-error)); }
.res { max-height: 340px; overflow: auto; border: 1px solid var(--c-border); border-radius: var(--r-sm); }
.res-row { display: grid; grid-template-columns: 32px minmax(0, 1fr) minmax(0, 1.2fr); gap: var(--sp-2); align-items: center; padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border); }
.res-row:last-child { border-bottom: 0; }
.res-row.miss { background: rgba(var(--v-theme-warning), .05); }
.res-row.bad { background: rgba(var(--v-theme-error), .04); }
.src { min-width: 0; }
.detail { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.dst { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.hit { display: flex; gap: var(--sp-2); align-items: center; width: 100%; min-width: 0; }
.hit-txt { min-width: 0; flex: 1; }
.bulk { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; padding: var(--sp-2) var(--sp-3); margin-bottom: var(--sp-2); border: 1px solid var(--c-border); border-radius: var(--r-sm); background: rgba(var(--v-theme-primary), .04); }
.bulk-txt { flex: 1 1 220px; display: flex; align-items: center; gap: var(--sp-1); }
.bulk-f { flex: 0 1 220px; min-width: 160px; } .bulk-u { flex: 0 1 140px; min-width: 110px; }
.mode :deep(.v-btn) { text-transform: none; letter-spacing: 0; }
@media (max-width: 700px) { .res-row { grid-template-columns: 28px minmax(0, 1fr); } .dst { grid-column: 2; } }
</style>
