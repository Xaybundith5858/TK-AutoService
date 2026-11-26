<script setup>
// ข้อมูลหลัก: หมวดสินค้า (+ช่องสเปก), ยี่ห้อ, บริการ, supplier, คลัง, หมวดรายรับ-รายจ่าย, รายการใบตรวจรถ/QC (R-5 RQ-16)
import { ref, computed, onMounted } from 'vue';
import api from '../api';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { thb, locName } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import CrudTable from '../components/CrudTable.vue';

const app = useApp();
const { t, locale } = useI18n();

// ป้อนชื่อช่องเดียว (ลาว) · ชื่อไทย/อังกฤษไม่บังคับ ซ่อนไว้จนกดเปิด — หน้าจอภาษาอื่นแสดงชื่อลาวแทนถ้าไม่ได้ใส่
const hasTr = (f) => !!f._tr;
const names = () => [
  { key: 'name', label: t('c.name'), required: true, cols: 12 },
  { key: '_tr', label: t('m.addTranslation'), type: 'switch', cols: 12 },
  { key: 'name_th', label: t('m.nameTh'), showIf: hasTr }, { key: 'name_en', label: t('m.nameEn'), showIf: hasTr },
];
const active = () => ({ key: 'is_active', label: t('c.active'), type: 'switch', default: true });
const nameCol = () => ({ key: 'name', title: t('c.name') });
const activeCol = () => ({ key: 'is_active', title: t('c.status') });

// รายการตรวจ: กลุ่มที่มีอยู่จริง (เลือกหรือพิมพ์ใหม่) + ลำดับถัดไป · ระบบงานซ่อมสำหรับ QC เฉพาะระบบ
const systems = ref([]);
const checkRows = ref([]);
const groupsOf = (kind) => [...new Set(checkRows.value.filter((x) => x.kind === kind).map((x) => x.group_name).filter(Boolean))];
const nextSort = computed(() => Object.fromEntries(['inspection', 'qc'].map((k) => [k, Math.max(0, ...checkRows.value.filter((x) => x.kind === k).map((x) => x.sort || 0)) + 10])));
const defs = computed(() => [
  {
    key: 'categories', perm: app.can('products.manage'), endpoint: '/categories', write: app.can('products.manage'),
    headers: [nameCol(), { key: 'sku_prefix', title: t('m.skuPrefix') }, { key: 'specs', title: t('m.specFields'), sortable: false }, activeCol()],
    fields: [...names(), { key: 'sku_prefix', label: t('m.skuPrefix'), hint: t('m.skuPrefixHint'), required: true }, active(), { key: 'spec_schema', label: t('m.specFields'), cols: 12, default: [] }],
    transform: (b) => ({ ...b, sku_prefix: (b.sku_prefix || '').trim().toUpperCase() }),
  },
  {
    key: 'units', perm: app.can('products.manage'), endpoint: '/units', write: app.can('products.manage'),
    headers: [nameCol(), activeCol()], fields: [{ key: 'name', label: t('c.name'), required: true, cols: 12, hint: t('m.unitHint') }, active()],
  },
  {
    key: 'repairSystems', perm: app.can('products.manage'), endpoint: '/repair-systems', write: app.can('products.manage'),
    headers: [nameCol(), activeCol()], fields: [...names(), active()],
  },
  // R-5: รายการใบตรวจรถ / QC — แก้ชื่อภายหลังไม่กระทบใบเก่า (เก็บสแนปช็อต) · ปิดใช้แทนการลบ
  ...['inspection', 'qc'].map((kind) => ({
    key: kind === 'qc' ? 'checkQc' : 'checkInspection', perm: app.can('products.manage', 'settings.manage'), endpoint: '/check-items',
    write: app.can('products.manage', 'settings.manage'), params: { kind }, defaults: { kind, sort: nextSort.value[kind] },
    headers: [{ key: 'sort', title: '#', align: 'end' }, { key: 'group_name', title: t('ck.group') }, nameCol(),
      kind === 'qc' ? { key: 'repair_system_id', title: t('ck.system') } : { key: 'unit', title: t('ck.unit') }, activeCol()],
    fields: [{ key: 'kind', showIf: () => false }, { key: 'group_name', label: t('ck.group'), required: true, cols: 12 }, ...names(),
      kind === 'qc'
        ? { key: 'repair_system_id', label: t('ck.system'), type: 'select', hint: t('ck.systemHint'), options: systems.value.map((x) => ({ value: x.id, title: locName(x, locale.value) })) }
        : { key: 'unit', label: t('ck.unit'), hint: t('ck.unitHint') },
      { key: 'sort', label: t('ck.sort'), type: 'int', default: 0 }, active()],
    transform: (b) => ({ ...b, repair_system_id: b.repair_system_id || null, unit: b.unit || null }),
  })),
  {
    key: 'brands', perm: app.can('products.manage'), endpoint: '/brands', write: app.can('products.manage'),
    headers: [nameCol(), activeCol()], fields: [{ key: 'name', label: t('c.name'), required: true }, active()],
  },
  {
    key: 'manufacturers', perm: app.can('products.manage'), endpoint: '/manufacturers', write: app.can('products.manage'),
    headers: [nameCol(), { key: 'country', title: t('m.country') }, activeCol()],
    fields: [{ key: 'name', label: t('c.name'), required: true, hint: t('m.manufacturerHint') }, { key: 'country', label: t('m.country') }, active()],
  },
  {
    key: 'services', perm: app.can('products.manage'), endpoint: '/services', write: app.can('products.manage'),
    headers: [{ key: 'code', title: t('c.code') }, nameCol(), { key: 'pricing', title: t('m.pricing') }, { key: 'price', title: t('m.servicePrice'), align: 'end' }, { key: 'warranty_days', title: t('m.warrantyDays'), align: 'end' }, activeCol()],
    // R-2 (RQ-2, RQ-5): เหมา/ชั่วโมง · อัตราต่อชั่วโมงว่าง = อัตราร้าน · ประกันวัน/กม. ตั้งต้น 0
    fields: [...names(), { key: 'pricing', label: t('m.pricing'), type: 'select', default: 'flat', options: [{ value: 'flat', title: t('est.flat') }, { value: 'hourly', title: t('est.hourly') }] },
      { key: 'price', label: t('m.servicePrice'), type: 'money', default: 0 }, { key: 'hourly_rate_thb', label: t('m.hourlyRate'), type: 'money', hint: t('m.hourlyRateHint') },
      { key: 'warranty_days', label: t('m.warrantyDays'), type: 'int', default: 0 }, { key: 'warranty_km', label: t('m.warrantyKm'), type: 'int', default: 0, suffix: 'km' },
      // RQ-24: ค่ากวดวิเคราะ (ใบประเมินติ๊กให้เอง ไม่มีประกันงาน)
      { key: 'is_diagnosis', label: t('m.isDiag'), type: 'switch', default: false }, active()],
  },
  {
    key: 'suppliers', perm: app.can('purchase.view', 'suppliers.manage'), endpoint: '/suppliers', write: app.can('suppliers.manage'),
    headers: [{ key: 'code', title: t('c.code') }, nameCol(), { key: 'contact_name', title: t('m.contact') }, { key: 'phone', title: t('c.phone') }, { key: 'country', title: t('m.country') }, { key: 'currency', title: t('c.currency') }, activeCol()],
    fields: [
      { key: 'name', label: t('c.name'), required: true }, { key: 'contact_name', label: t('m.contact') }, { key: 'phone', label: t('c.phone') }, { key: 'email', label: 'Email' },
      { key: 'country', label: t('m.country') }, { key: 'currency', label: t('c.currency'), type: 'select', required: true, default: 'LAK', options: app.currencies.map((c) => ({ value: c.code, title: c.code })) },
      { key: 'address', label: t('c.address'), type: 'textarea', cols: 12 }, { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 }, active(),
    ],
  },
  {
    key: 'warehouses', perm: app.can('stock.manage'), endpoint: '/warehouses', write: app.can('stock.manage'),
    headers: [{ key: 'code', title: t('c.code') }, nameCol(), activeCol()],
    fields: [{ key: 'code', label: t('c.code'), required: true }, { key: 'name', label: t('c.name'), required: true }, active()],
  },
  {
    key: 'financeCategories', perm: app.can('finance.manage'), endpoint: '/finance-categories', write: app.can('finance.manage'),
    headers: [nameCol(), { key: 'kind', title: t('c.type') }, activeCol()],
    fields: [...names(), { key: 'kind', label: t('c.type'), type: 'select', required: true, default: 'expense', options: ['expense', 'income'].map((v) => ({ value: v, title: t(`fin.${v}`) })) }, active()],
  },
].filter((d) => d.perm));
const tab = ref(defs.value[0]?.key);
const def = computed(() => defs.value.find((d) => d.key === tab.value));

const addSpec = (form) => { form.spec_schema = [...(form.spec_schema || []), { key: `spec_${Date.now().toString(36)}`, label: '', label_th: '', label_en: '', unit: '', options: [] }]; };
// หน่วยที่เคยใช้จริงในช่องสเปกของทุกหมวด (เลือกได้ หรือพิมพ์ใหม่)
const specUnits = ref([]);
async function loadChecks() {
  try { checkRows.value = (await api.get('/check-items', { limit: 500 })).rows; } catch (e) { app.fail(e); }
}
onMounted(async () => {
  if (!app.can('products.manage')) return;
  try { specUnits.value = (await api.get('/products/value-options')).spec_units; } catch (e) { app.fail(e); }
  try { systems.value = (await api.get('/repair-systems', { limit: 100 })).rows; } catch (e) { app.fail(e); }
  loadChecks();
});
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.master')" />
    <v-tabs v-model="tab" class="mb-4" show-arrows>
      <v-tab v-for="d in defs" :key="d.key" :value="d.key">{{ $t(`m.${d.key}`) }}</v-tab>
    </v-tabs>

    <CrudTable
      v-if="def" :key="def.key" :endpoint="def.endpoint" :headers="def.headers" :fields="def.fields" :can-write="def.write" :transform="def.transform"
      :params="def.params" :defaults="def.defaults" :width="def.key === 'categories' ? 820 : 640" @saved="def.params?.kind && loadChecks()"
    >
      <template #item.name="{ item }">
        <span class="font-weight-medium">{{ locName(item, locale) }}</span>
        <span v-if="locale !== 'lo' && item.name !== locName(item, locale)" class="muted text-caption"> · {{ item.name }}</span>
        <span v-if="item.is_diagnosis" class="chip-s ml-1">{{ $t('est.diag') }}</span>
      </template>
      <template #item.sku_prefix="{ item }"><span v-if="item.sku_prefix" class="num font-weight-medium">TK-{{ item.sku_prefix }}</span><span v-else class="text-warning text-caption">{{ $t('m.noPrefix') }}</span></template>
      <template #item.specs="{ item }"><span class="muted text-caption">{{ (item.spec_schema || []).map((s) => s.label).join(', ') || '–' }}</span></template>
      <template #item.price="{ item }"><span class="num">{{ item.pricing === 'hourly' ? (item.hourly_rate_thb ? `${thb(item.hourly_rate_thb)} / ${$t('est.h')}` : $t('m.shopRate')) : thb(item.price) }}</span></template>
      <template #item.pricing="{ item }">{{ item.pricing === 'hourly' ? $t('est.hourly') : $t('est.flat') }}</template>
      <template #item.warranty_days="{ item }"><span class="num">{{ item.warranty_days || '–' }}</span></template>
      <template #item.kind="{ item }">{{ $t(`fin.${item.kind}`) }}</template>
      <template #item.sort="{ item }"><span class="num muted">{{ item.sort }}</span></template>
      <template #item.repair_system_id="{ item }"><span v-if="item.system" class="chip-s">{{ locName(item.system, locale) }}</span><span v-else class="muted text-caption">{{ $t('ck.general') }}</span></template>
      <template #item.unit="{ item }">{{ item.unit || '–' }}</template>
      <template #field-group_name="{ form, field }">
        <v-combobox v-model="form.group_name" :items="groupsOf(form.kind)" :label="`${field.label} *`" :return-object="false" hide-no-data :hint="$t('ck.groupHint')" persistent-hint />
      </template>

      <!-- ช่องสเปกของหมวดสินค้า -->
      <template #field-spec_schema="{ form }">
        <div class="d-flex align-center mb-2">
          <div><div class="font-weight-medium">{{ $t('m.specFields') }}</div><div class="text-caption muted">{{ $t('m.specHint') }}</div><div class="text-caption muted">{{ $t('m.specOptionsHint') }}</div></div>
          <v-spacer /><v-btn variant="text" size="small" color="primary" prepend-icon="mdi-plus" @click="addSpec(form)">{{ $t('c.add') }}</v-btn>
        </div>
        <div v-for="(s, k) in form.spec_schema" :key="s.key" class="spec-box">
          <div class="spec" :class="{ tr: hasTr(form) }">
            <v-text-field v-model="s.label" :label="$t('m.specName')" />
            <template v-if="hasTr(form)"><v-text-field v-model="s.label_th" :label="$t('m.nameTh')" /><v-text-field v-model="s.label_en" :label="$t('m.nameEn')" /></template>
            <v-combobox v-model="s.unit" :items="specUnits" :label="$t('m.specUnit')" :return-object="false" hide-no-data clearable />
            <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="form.spec_schema.splice(k, 1)" />
          </div>
          <v-combobox v-model="s.options" :label="$t('m.specOptions')" multiple chips closable-chips hide-no-data :items="[]" />
        </div>
      </template>
    </CrudTable>
  </div>
</template>

<style scoped>
.chip-s { font-size: var(--fs-xs); padding: 2px 8px; border-radius: 999px; background: var(--c-primary-soft); color: var(--c-primary-text); }
.spec-box { border: 1px solid var(--c-border); border-radius: var(--r-sm, 6px); padding: var(--sp-3); margin-bottom: var(--sp-3); }
.spec { display: grid; grid-template-columns: 1fr 160px 36px; gap: var(--sp-2); margin-bottom: var(--sp-2); align-items: start; }
.spec.tr { grid-template-columns: 1fr 1fr 1fr 140px 36px; }
@media (max-width: 700px) { .spec, .spec.tr { grid-template-columns: 1fr 1fr; } }
</style>
