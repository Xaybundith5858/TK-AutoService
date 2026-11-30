<script setup>
// สร้าง / แก้ใบขอราคา (P2): ผู้ขายที่จะถามราคา (หลายราย) + สินค้า + จำนวน — ยังไม่ใช่การสั่งซื้อ ไม่มีราคา
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { useApp } from '../stores/app';
import DateField from './DateField.vue';
import ProductPicker from './ProductPicker.vue';
import MoneyInput from './MoneyInput.vue';

const props = defineProps({ suppliers: { type: Array, default: () => [] } });
const emit = defineEmits(['saved']);
const app = useApp();
const { t } = useI18n();
const { smAndDown } = useDisplay();

const show = ref(false);
const busy = ref(false);
const tried = ref(false);
const editing = ref(null); // { id, number }
const f = ref({ supplier_ids: [], needed_by: null, note: '' });
const lines = ref([]);

function reset() {
  tried.value = false;
  f.value = { supplier_ids: [], needed_by: null, note: '' };
  lines.value = [];
}
/** เปิดสร้างใหม่ · prefill = { supplier_ids, items: [{ product, qty }] } (เช่น จากหน้าแนะนำสั่งซื้อในอนาคต) */
function open(prefill = {}) {
  reset();
  editing.value = null;
  if (prefill.supplier_ids) f.value.supplier_ids = [...prefill.supplier_ids];
  for (const it of prefill.items || []) lines.value.push({ product_id: it.product.id, sku: it.product.sku, name: it.product.name, unit: it.product.unit, qty: it.qty || 1, note: '' });
  show.value = true;
}
function openEdit(rfq) {
  reset();
  editing.value = { id: rfq.id, number: rfq.number };
  f.value = { supplier_ids: rfq.suppliers.map((s) => s.supplier_id), needed_by: rfq.needed_by, note: rfq.note || '' };
  lines.value = rfq.items.map((i) => ({ product_id: i.product_id, sku: i.product?.sku, name: i.product?.name, unit: i.product?.unit, qty: i.qty, note: i.note || '', ordered: !!i.po_item_id }));
  show.value = true;
}
defineExpose({ open, openEdit });

function add(p) {
  const have = lines.value.find((l) => l.product_id === p.id);
  if (have) { if (!have.ordered) have.qty = Number(have.qty || 0) + 1; return; }
  lines.value.push({ product_id: p.id, sku: p.sku, name: p.name, unit: p.unit, qty: 1, note: '' });
}
const remove = (i) => lines.value.splice(i, 1);
const supplierItems = computed(() => props.suppliers.map((s) => ({ value: s.id, title: s.name, subtitle: `${s.code} · ${s.currency}` })));
const errors = computed(() => [
  !f.value.supplier_ids.length && t('rfq.needSupplier'),
  !lines.value.length && t('rfq.needItem'),
  lines.value.some((l) => !(Number(l.qty) >= 1)) && t('spo.needQty'),
].filter(Boolean));

async function save() {
  tried.value = true;
  if (errors.value.length) return;
  busy.value = true;
  const body = {
    supplier_ids: f.value.supplier_ids, needed_by: f.value.needed_by || null, note: f.value.note || null,
    items: lines.value.map((l) => ({ product_id: l.product_id, qty: Number(l.qty), note: l.note || null })),
  };
  try {
    const rfq = editing.value ? await api.put(`/rfqs/${editing.value.id}`, body) : await api.post('/rfqs', body);
    app.ok();
    show.value = false;
    emit('saved', rfq);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
async function close() {
  if ((lines.value.length || f.value.supplier_ids.length) && !editing.value && !(await app.confirm(t('c.discardTitle'), t('c.discardText')))) return;
  show.value = false;
}
</script>

<template>
  <v-dialog v-model="show" :fullscreen="smAndDown" max-width="880" scrollable persistent @keydown.esc="close">
    <v-card>
      <v-card-title class="pt-4 px-5">{{ editing ? $t('rfq.editTitle', { n: editing.number }) : $t('rfq.new') }}</v-card-title>
      <div class="px-5 small muted">{{ $t('rfq.hint') }}</div>
      <v-card-text class="px-5">
        <v-row dense>
          <v-col cols="12" md="8">
            <v-autocomplete
              v-model="f.supplier_ids" :items="supplierItems" multiple chips closable-chips clear-on-select :label="$t('rfq.suppliers') + ' *'"
              :error-messages="tried && !f.supplier_ids.length ? [$t('rfq.needSupplier')] : []"
            >
              <template #item="{ props: ip, item }"><v-list-item v-bind="ip" :subtitle="item.raw.subtitle" /></template>
            </v-autocomplete>
          </v-col>
          <v-col cols="12" md="4"><DateField v-model="f.needed_by" :label="$t('rfq.neededBy')" /></v-col>
        </v-row>

        <div class="sec-title mt-2 mb-2">{{ $t('rfq.items') }} ({{ lines.length }})</div>
        <ProductPicker @pick="add" />
        <div v-if="!lines.length" class="empty small muted" :class="{ 'text-error': tried }">{{ $t('rfq.needItem') }}</div>
        <div v-for="(l, i) in lines" :key="l.product_id" class="line">
          <div class="line-name">
            <div class="font-weight-medium">{{ l.name }}</div>
            <div class="small muted"><span class="num sku">{{ l.sku }}</span><template v-if="l.ordered"> · {{ $t('rfq.orderedShort') }}</template></div>
          </div>
          <MoneyInput v-model="l.qty" class="line-qty" :label="$t('c.qty')" :suffix="l.unit || ''" density="compact" hide-details :disabled="l.ordered" />
          <v-text-field v-model="l.note" class="line-note" :label="$t('c.note')" density="compact" hide-details maxlength="255" />
          <v-btn icon="mdi-close" variant="text" size="small" :disabled="l.ordered" :aria-label="$t('c.remove')" @click="remove(i)" />
        </div>
        <v-textarea v-model="f.note" class="mt-4" :label="$t('c.note')" rows="2" auto-grow maxlength="2000" />
        <v-alert v-if="tried && errors.length" type="error" variant="tonal" density="compact" class="mt-2">{{ errors.join(' · ') }}</v-alert>
      </v-card-text>
      <v-card-actions class="px-5 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="close">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="busy" @click="save">{{ $t('c.save') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.sec-title { font-weight: 600; }
.empty { padding: var(--sp-4); text-align: center; border: 1px dashed var(--c-border); border-radius: var(--radius-md, 8px); margin-top: var(--sp-2); }
.line { display: grid; grid-template-columns: minmax(0, 1fr) 140px 200px 40px; gap: var(--sp-2); align-items: center; padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.line-name { min-width: 0; }
@media (max-width: 700px) {
  .line { grid-template-columns: minmax(0, 1fr) 40px; }
  .line-name { grid-column: 1; grid-row: 1; }
  .line .v-btn { grid-column: 2; grid-row: 1; }
  .line-qty { grid-column: 1 / -1; }
  .line-note { grid-column: 1 / -1; }
}
</style>
