<script setup>
// บันทึก / แก้ใบเสนอราคาของ supplier หนึ่งราย (P2) — ราคาว่าง = ไม่เสนอรายการนี้ · แนบไฟล์ PDF/รูป ได้
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, today } from '../utils/format';
import DateField from './DateField.vue';
import MoneyInput from './MoneyInput.vue';

const props = defineProps({ rfq: { type: Object, required: true }, suppliers: { type: Array, default: () => [] } });
const emit = defineEmits(['saved']);
const app = useApp();
const { t } = useI18n();
const { smAndDown } = useDisplay();

const show = ref(false);
const busy = ref(false);
const tried = ref(false);
const existing = ref(null);
const file = ref(null);
const f = ref({});
const lines = ref([]);
const decimals = computed(() => (f.value.currency === 'LAK' ? 0 : 2));
const str = (v) => (v === null || v === undefined || v === '' ? null : String(v));

/** supplierId → เปิดใบเสนอที่ใช้งานอยู่ของรายนั้น (ถ้ามี) หรือเริ่มใหม่ */
function open(supplierId = null) {
  tried.value = false;
  file.value = null;
  const q = supplierId ? props.rfq.quotes.find((x) => x.supplier_id === supplierId && x.status === 'active') : null;
  existing.value = q || null;
  const sup = props.suppliers.find((s) => s.id === supplierId) || props.rfq.suppliers.find((s) => s.supplier_id === supplierId)?.supplier;
  f.value = q
    ? { supplier_id: q.supplier_id, quote_ref: q.quote_ref || '', quote_date: q.quote_date, valid_until: q.valid_until, currency: q.currency, shipping_amount: q.shipping_amount, lead_days: q.lead_days, note: q.note || '' }
    : { supplier_id: supplierId, quote_ref: '', quote_date: today(), valid_until: null, currency: sup?.currency || 'THB', shipping_amount: null, lead_days: null, note: '' };
  lines.value = props.rfq.items.map((ri) => {
    const it = q?.items.find((x) => x.rfq_item_id === ri.id);
    return {
      rfq_item_id: ri.id, name: ri.product?.name, sku: ri.product?.sku, unit: ri.product?.unit, asked: ri.qty,
      qty: it ? it.qty : ri.qty, unit_price: str(it?.unit_price), discount_amount: it && Number(it.discount_amount) ? str(it.discount_amount) : null,
      tax_rate: it && Number(it.tax_rate) ? str(Number(it.tax_rate)) : null, lead_days: it?.lead_days ?? null,
    };
  });
  show.value = true;
}
defineExpose({ open });

const supplierItems = computed(() => {
  const used = new Set(props.rfq.quotes.filter((q) => q.status === 'active' && q.supplier_id !== existing.value?.supplier_id).map((q) => q.supplier_id));
  return props.suppliers.filter((s) => !used.has(s.id)).map((s) => ({ value: s.id, title: s.name, subtitle: `${s.code} · ${s.currency}` }));
});
function onSupplier(id) {
  const s = props.suppliers.find((x) => x.id === id);
  if (s && !existing.value) f.value.currency = s.currency;
}
const priced = (l) => l.unit_price !== null && l.unit_price !== '';
// เงินแบบ BigInt สตางค์ (ไม่ใช้ float) สูตรเดียวกับ server — แสดงผลเท่านั้น ยอดจริงคิดที่ server
const toC = (v) => {
  const s0 = String(v ?? '').trim();
  if (!s0) return 0n;
  const [i, d = ''] = s0.split('.');
  return BigInt(i || '0') * 100n + BigInt((d + '00').slice(0, 2));
};
const fromC = (c) => `${c < 0n ? '-' : ''}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, '0')}`;
const roundDiv = (n, d) => (n * 2n + d) / (2n * d);
const lineC = (l) => {
  const net = toC(l.unit_price) * BigInt(Number(l.qty) || 0) - toC(l.discount_amount);
  return net + (net > 0n ? roundDiv(net * toC(l.tax_rate), 10000n) : 0n);
};
// VAT % ทุกรายการที่มีราคา (ผู้ขายคิด VAT เท่ากันทั้งใบ) · 0 = ล้างช่อง
const vatPct = ref(null);
const vatBad = computed(() => vatPct.value === null || vatPct.value === '' || !/^\d{1,3}(\.\d{1,2})?$/.test(String(vatPct.value)) || Number(vatPct.value) > 100);
function applyVatPct() {
  if (vatBad.value) return;
  const v = Number(vatPct.value);
  const list = lines.value.filter(priced);
  for (const l of list) l.tax_rate = v ? String(v) : null;
  app.ok(t('spo.vatPctDone', { n: list.length }));
}
const lineTotal = (l) => (priced(l) ? fromC(lineC(l)) : null);
const total = computed(() => fromC(lines.value.reduce((a, l) => (priced(l) ? a + lineC(l) : a), toC(f.value.shipping_amount))));
const errors = computed(() => [
  !f.value.supplier_id && t('rfq.needSupplier'),
  !lines.value.some(priced) && t('rfq.needPrice'),
  lines.value.some((l) => priced(l) && !(Number(l.qty) >= 1)) && t('spo.needQty'),
  lines.value.some((l) => !priced(l) && Number(l.discount_amount)) && t('rfq.discNeedsPrice'),
  f.value.valid_until && f.value.quote_date && f.value.valid_until < f.value.quote_date && t('rfq.validBefore'),
].filter(Boolean));

async function save() {
  tried.value = true;
  if (errors.value.length) return;
  busy.value = true;
  const data = {
    supplier_id: f.value.supplier_id, quote_ref: f.value.quote_ref || null, quote_date: f.value.quote_date, valid_until: f.value.valid_until || null,
    currency: f.value.currency, shipping_amount: str(f.value.shipping_amount), lead_days: f.value.lead_days === '' ? null : f.value.lead_days, note: f.value.note || null,
    items: lines.value.map((l) => ({
      rfq_item_id: l.rfq_item_id, qty: Number(l.qty) || l.asked, unit_price: priced(l) ? String(l.unit_price) : null,
      discount_amount: priced(l) ? str(l.discount_amount) : null, tax_rate: priced(l) ? str(l.tax_rate) : null, lead_days: l.lead_days === '' ? null : l.lead_days,
    })),
  };
  try {
    const url = `/rfqs/${props.rfq.id}/quotes`;
    const rfq = file.value ? await api.upload(url, file.value, { data: JSON.stringify(data) }) : await api.post(url, data);
    app.ok();
    show.value = false;
    emit('saved', rfq);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <v-dialog v-model="show" :fullscreen="smAndDown" max-width="1080" scrollable persistent>
    <v-card>
      <v-card-title class="pt-4 px-5">{{ existing ? $t('rfq.editQuote') : $t('rfq.addQuote') }} <span class="muted small">· {{ rfq.number }}</span></v-card-title>
      <div class="px-5 small muted">{{ $t('rfq.priceHint') }}</div>
      <v-card-text class="px-5">
        <v-row dense>
          <v-col cols="12" md="4">
            <v-autocomplete
              v-model="f.supplier_id" :items="supplierItems" :label="$t('po.supplier') + ' *'" :disabled="!!existing"
              :hint="$t('rfq.otherSupplierHint')" persistent-hint @update:model-value="onSupplier"
            >
              <template #item="{ props: ip, item }"><v-list-item v-bind="ip" :subtitle="item.raw.subtitle" /></template>
            </v-autocomplete>
          </v-col>
          <v-col cols="6" md="2"><v-select v-model="f.currency" :items="['THB', 'LAK', 'USD']" :label="$t('c.currency')" /></v-col>
          <v-col cols="6" md="3"><v-text-field v-model="f.quote_ref" :label="$t('rfq.quoteRef')" maxlength="60" /></v-col>
          <v-col cols="6" md="3"><DateField v-model="f.quote_date" :label="$t('rfq.quoteDate')" /></v-col>
          <v-col cols="6" md="3"><DateField v-model="f.valid_until" :label="$t('rfq.validUntil')" /></v-col>
          <v-col cols="6" md="3"><MoneyInput v-model="f.shipping_amount" :decimals="decimals" :label="$t('po.shipping')" :suffix="f.currency" /></v-col>
          <v-col cols="6" md="2"><MoneyInput v-model="f.lead_days" :label="$t('rfq.leadDays')" /></v-col>
          <v-col cols="12" md="4">
            <v-file-input v-model="file" :label="$t('rfq.attach')" accept="application/pdf,image/jpeg,image/png,image/webp" prepend-icon="" prepend-inner-icon="mdi-paperclip" :hint="existing?.attachment_name ? $t('rfq.fileKept', { f: existing.attachment_name }) : ''" persistent-hint show-size />
          </v-col>
        </v-row>

        <div class="q-table mt-3">
          <div class="q-row q-head small muted">
            <div>{{ $t('c.item') }}</div><div class="num">{{ $t('rfq.offerQty') }}</div><div class="num">{{ $t('po.unitPrice') }}</div>
            <div class="num">{{ $t('spo.discount') }}</div><div class="num">VAT %</div><div class="num">{{ $t('rfq.leadDays') }}</div><div class="num">{{ $t('c.total') }}</div>
          </div>
          <div v-for="l in lines" :key="l.rfq_item_id" class="q-row" :class="{ off: !priced(l) }">
            <div class="q-name">
              <div class="font-weight-medium">{{ l.name }}</div>
              <div class="small muted"><span class="num sku">{{ l.sku }}</span> · {{ $t('rfq.asked', { n: l.asked }) }}</div>
            </div>
            <MoneyInput v-model="l.qty" :label="$t('rfq.offerQty')" density="compact" hide-details :suffix="l.unit || ''" />
            <MoneyInput v-model="l.unit_price" :decimals="decimals" :label="$t('po.unitPrice')" :placeholder="$t('rfq.notOffered')" persistent-placeholder density="compact" hide-details @update:model-value="l.unit_price = $event === null ? null : String($event)" />
            <MoneyInput v-model="l.discount_amount" :decimals="decimals" :label="$t('spo.discount')" density="compact" hide-details :disabled="!priced(l)" @update:model-value="l.discount_amount = $event === null ? null : String($event)" />
            <MoneyInput v-model="l.tax_rate" :decimals="2" label="VAT %" density="compact" hide-details :disabled="!priced(l)" @update:model-value="l.tax_rate = $event === null ? null : String($event)" />
            <MoneyInput v-model="l.lead_days" :label="$t('rfq.leadDays')" density="compact" hide-details />
            <div class="num q-total">{{ priced(l) ? cur(lineTotal(l), f.currency) : $t('rfq.notOffered') }}</div>
          </div>
        </div>
        <div class="q-vat">
          <span class="small">{{ $t('spo.vatPct') }}</span>
          <v-text-field v-model="vatPct" type="number" min="0" max="100" step="0.01" density="compact" hide-details suffix="%" style="max-width: 96px" :aria-label="$t('spo.vatPct')" data-testid="vat-all" @keydown.enter.prevent="applyVatPct" />
          <v-btn size="small" variant="tonal" :disabled="vatBad || !lines.some(priced)" data-testid="vat-all-btn" @click="applyVatPct">{{ $t('spo.discPctBtn') }}</v-btn>
        </div>
        <div class="q-sum"><span class="muted">{{ $t('rfq.total') }}</span> <span class="num font-weight-bold">{{ cur(total, f.currency) }}</span></div>
        <v-text-field v-model="f.note" class="mt-2" :label="$t('c.note')" maxlength="255" />
        <v-alert v-if="tried && errors.length" type="error" variant="tonal" density="compact" class="mt-2">{{ errors.join(' · ') }}</v-alert>
      </v-card-text>
      <v-card-actions class="px-5 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="show = false">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="busy" @click="save">{{ $t('c.save') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.q-row { display: grid; grid-template-columns: minmax(180px, 1fr) 110px 140px 120px 90px 100px 130px; gap: var(--sp-2); align-items: center; padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.q-head { border-bottom-width: 2px; padding-top: 0; }
.q-row.off .q-total { color: var(--c-muted); }
.q-name { min-width: 0; }
.q-vat { display: flex; justify-content: flex-end; align-items: center; gap: var(--sp-2); padding-top: var(--sp-3); }
.q-sum { display: flex; justify-content: flex-end; gap: var(--sp-3); padding: var(--sp-3) 0; }
@media (max-width: 900px) {
  .q-head { display: none; }
  .q-row { grid-template-columns: 1fr 1fr; }
  .q-name, .q-total { grid-column: 1 / -1; }
  .q-total { text-align: right; }
}
</style>
