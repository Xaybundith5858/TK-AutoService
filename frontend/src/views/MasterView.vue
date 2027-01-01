<script setup>
// ข้อมูลหลัก: หมวดสินค้า (+ช่องสเปก), ยี่ห้อ, บริการ, supplier, คลัง, หมวดรายรับ-รายจ่าย, รายการใบตรวจรถ/QC (R-5 RQ-16)
import { ref, computed, onMounted } from 'vue';
import { useDisplay } from 'vuetify';
import { syncQuery } from '../utils/routeQuery';
import api from '../api';
import { noPrice } from '../utils/zeroPrice';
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
const nextSort = computed(() => Object.fromEntries(['inspection', 'qc', 'injector'].map((k) => [k, Math.max(0, ...checkRows.value.filter((x) => x.kind === k).map((x) => x.sort || 0)) + 10])));
const defs = computed(() => [
  {
    key: 'categories', perm: app.can('products.manage'), endpoint: '/categories', write: app.can('products.manage'),
    headers: [nameCol(), { key: 'sku_prefix', title: t('m.skuPrefix') }, { key: 'specs', title: t('m.specFields'), sortable: false }, activeCol()],
    fields: [...names(), { key: 'sku_prefix', label: t('m.skuPrefix'), hint: t('m.skuPrefixHint'), required: true }, active(), { key: 'track_serial', label: t('sn.track'), hint: t('sn.trackHint'), type: 'switch', default: false, cols: 12 }, { key: 'spec_schema', label: t('m.specFields'), cols: 12, default: [] }],
    transform: (b) => ({ ...b, sku_prefix: (b.sku_prefix || '').trim().toUpperCase() }),
  },
  {
    key: 'units', perm: app.can('products.manage'), endpoint: '/units', write: app.can('products.manage'),
    headers: [nameCol(), activeCol()], fields: [{ key: 'name', label: t('c.name'), required: true, cols: 12, hint: t('m.unitHint') }, active()],
  },
  {
    key: 'repairSystems', perm: app.can('products.manage'), endpoint: '/repair-systems', write: app.can('products.manage'),
    headers: [{ key: 'sort', title: '#', align: 'end' }, nameCol(), activeCol()],
    fields: [...names(), { key: 'sort', label: t('ck.sort'), type: 'int', default: 0, hint: t('m.sysSortHint') }, { key: 'injector_test', label: t('inj.useFor'), hint: t('inj.useForHint'), type: 'switch', default: false, cols: 12 }, active()],
  },
  // C95: จุดทดสอบหัวฉีด (Idle, Pilot, Full load …) ใช้ในใบทดสอบทีละหัว
  {
    key: 'checkInjector', perm: app.can('products.manage', 'settings.manage'), endpoint: '/check-items', write: app.can('products.manage', 'settings.manage'), params: { kind: 'injector' }, defaults: { kind: 'injector', sort: nextSort.value.injector },
    headers: [{ key: 'sort', title: '#', align: 'end' }, nameCol(), { key: 'unit', title: t('ck.unit') }, activeCol()],
    fields: [{ key: 'kind', showIf: () => false }, ...names(), { key: 'unit', label: t('ck.unit'), hint: t('inj.unitHint') }, { key: 'sort', label: t('ck.sort'), type: 'int', default: 0 }, active()],
    transform: (b) => ({ ...b, unit: b.unit || null }),
  },
  // R-5: รายการใบตรวจรถ / QC — แก้ชื่อภายหลังไม่กระทบใบเก่า (เก็บสแนปช็อต) · ปิดใช้แทนการลบ
  ...['inspection', 'qc'].map((kind) => ({
    key: kind === 'qc' ? 'checkQc' : 'checkInspection', perm: app.can('products.manage', 'settings.manage'), endpoint: '/check-items',
    write: app.can('products.manage', 'settings.manage'), params: { kind }, defaults: { kind, sort: nextSort.value[kind] },
    headers: [{ key: 'sort', title: '#', align: 'end' }, { key: 'group_name', title: t('ck.group') }, nameCol(),
      kind === 'qc' ? { key: 'repair_system_id', title: t('ck.system') } : { key: 'unit', title: t('ck.unit') }, ...(kind === 'qc' ? [{ key: 'is_required', title: t('ck.requiredCol') }] : []), activeCol()],
    fields: [{ key: 'kind', showIf: () => false }, { key: 'group_name', label: t('ck.group'), required: true, cols: 12 }, ...names(),
      kind === 'qc'
        ? { key: 'repair_system_id', label: t('ck.system'), type: 'select', hint: t('ck.systemHint'), options: systems.value.map((x) => ({ value: x.id, title: locName(x, locale.value) })) }
        : { key: 'unit', label: t('ck.unit'), hint: t('ck.unitHint') },
      { key: 'sort', label: t('ck.sort'), type: 'int', default: 0 },
      // C109 ข้อบังคับ (ค่าตั้งต้นบังคับ) · แก้แล้วใช้กับใบ QC ใหม่เท่านั้น
      ...(kind === 'qc' ? [{ key: 'is_required', label: t('ck.requiredLabel'), hint: t('ck.requiredHint'), type: 'switch', default: true, cols: 12 }] : []), active()],
    transform: (b) => ({ ...b, repair_system_id: b.repair_system_id || null, unit: b.unit || null }),
  })),
  // T-2/T-3: รายการที่ช่างแตะเลือกในหน้างาน (ปัญหาต่อระบบ · เหตุผลที่ทดสอบไม่ผ่าน)
  ...['problem', 'test_fail', 'unsafe'].map((kind) => ({
    key: { problem: 'repairProblems', test_fail: 'testFails', unsafe: 'unsafeReasons' }[kind], perm: app.can('products.manage', 'settings.manage'), endpoint: '/repair-problems',
    write: app.can('products.manage', 'settings.manage'), params: { kind }, defaults: { kind },
    headers: [...(kind === 'problem' ? [{ key: 'repair_system_id', title: t('ck.system') }] : []), nameCol(), { key: 'sort', title: t('ck.sort'), align: 'end' }, activeCol()],
    fields: [{ key: 'kind', showIf: () => false }, ...(kind === 'problem' ? [{ key: 'repair_system_id', label: t('ck.system'), type: 'select', required: true, cols: 12, options: systems.value.filter((x) => x.is_active).map((x) => ({ value: x.id, title: locName(x, locale.value) })) }] : []),
      ...names(), { key: 'sort', label: t('ck.sort'), type: 'int', default: 0 }, active()],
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
    headers: [{ key: 'code', title: t('c.code') }, nameCol(), { key: 'is_diagnosis', title: t('sv.type') }, { key: 'repair_system_id', title: t('ck.system') }, { key: 'pricing', title: t('m.pricing') }, { key: 'price', title: t('m.servicePrice'), align: 'end' }, { key: 'warranty_days', title: t('sv.warranty'), align: 'end' }, activeCol()],
    // R-2 (RQ-2, RQ-5): เหมา/ชั่วโมง · อัตราต่อชั่วโมงว่าง = อัตราร้าน · ประกันวัน/กม. ตั้งต้น 0
    // C94: ประเภทบริการเลือกตั้งแต่แรก ไม่ใช่สวิตช์ท้ายฟอร์ม
    fields: [...names(), { key: 'is_diagnosis', label: t('sv.type'), type: 'select', required: true, default: false, cols: 12, hint: t('sv.typeHint'), options: [{ value: false, title: t('sv.work') }, { value: true, title: t('sv.diag') }] },
      { key: 'pricing', label: t('m.pricing'), type: 'select', default: 'flat', options: [{ value: 'flat', title: t('est.flat') }, { value: 'hourly', title: t('est.hourly') }] },
      { key: 'price', label: t('m.servicePrice'), type: 'money', default: 0, hint: t('zp.hint') }, { key: 'hourly_rate_thb', label: t('m.hourlyRate'), type: 'money', hint: t('m.hourlyRateHint') },
      // ค่ากวดวิเคราะไม่มีประกันงาน (RQ-24)
      { key: 'warranty_days', label: t('m.warrantyDays'), type: 'int', default: 0, showIf: (x) => !x.is_diagnosis }, { key: 'warranty_km', label: t('m.warrantyKm'), type: 'int', default: 0, suffix: 'km', showIf: (x) => !x.is_diagnosis },
      // C102 ใบงานติดตั้ง: QC / รูปหลังติดตั้ง ต่อบริการ (ค่าตั้งต้นปิด = แบบเดิม)
      // C110 ประเภทงาน → ข้อ QC ของประเภทนี้ในใบงานติดตั้ง
      { key: 'repair_system_id', label: t('ck.system'), type: 'select', hint: t('sv.systemHint'), cols: 12, showIf: (x) => !x.is_diagnosis, options: [{ value: 0, title: t('sv.noSystem') }, ...systems.value.filter((x) => x.is_active).map((x) => ({ value: x.id, title: locName(x, locale.value) }))] },
      { key: 'qc_required', label: t('sv.qcRequired'), hint: t('sv.qcRequiredHint'), type: 'switch', default: false, cols: 12, showIf: (x) => !x.is_diagnosis },
      { key: 'after_photo_required', label: t('sv.afterPhoto'), type: 'switch', default: false, cols: 12, showIf: (x) => !x.is_diagnosis }, active()],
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
syncQuery({ tab: [tab, defs.value.map((d) => d.key)] }); // ลิงก์ตรงไปหมวดได้ เช่น /master?tab=checkQc
// UX close-out T4: 11 หมวด → 4 กลุ่ม · จอกว้างเป็นเมนูด้านซ้าย เห็นครบทุกหมวด ไม่ต้องเลื่อนข้าง · จอแคบเป็นปุ่มเลือกหมวด (เมนูแบ่งกลุ่ม)
const GROUPS = [
  { key: 'products', label: 'nav.products', icon: 'mdi-tag-outline', items: ['categories', 'units', 'brands', 'manufacturers'] },
  { key: 'repair', label: 'm.grpRepair', icon: 'mdi-car-wrench', items: ['repairSystems', 'checkInspection', 'checkQc', 'checkInjector', 'repairProblems', 'testFails', 'unsafeReasons', 'services'] },
  { key: 'buy', label: 'm.grpBuy', icon: 'mdi-truck-outline', items: ['suppliers', 'warehouses'] },
  { key: 'money', label: 'nav.finance', icon: 'mdi-wallet-outline', items: ['financeCategories'] },
];
const groups = computed(() => GROUPS.map((g) => ({ ...g, defs: defs.value.filter((d) => g.items.includes(d.key)) })).filter((g) => g.defs.length));
const groupOfTab = computed(() => groups.value.find((g) => g.items.includes(tab.value)));
const { mdAndUp } = useDisplay();
const pickOpen = ref(false);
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
    <div class="m-layout">
      <!-- จอกว้าง: เมนูหมวดด้านซ้าย แบ่งกลุ่ม -->
      <nav v-if="mdAndUp" class="m-nav card" :aria-label="$t('m.sections')">
        <template v-for="g in groups" :key="g.key">
          <div class="m-grp"><v-icon :icon="g.icon" size="16" /> {{ $t(g.label) }}</div>
          <button
            v-for="d in g.defs" :key="d.key" type="button" class="m-item" :class="{ on: tab === d.key }"
            :aria-current="tab === d.key ? 'page' : undefined" @click="tab = d.key"
          >{{ $t(`m.${d.key}`) }}</button>
        </template>
      </nav>

      <div class="min-w-0">
        <!-- จอแคบ: ปุ่มบอกหมวดที่อยู่ + เมนูเลือกหมวดแบ่งกลุ่ม -->
        <v-menu v-if="!mdAndUp" v-model="pickOpen" location="bottom start">
          <template #activator="{ props: mp }">
            <button v-bind="mp" type="button" class="m-pick card mb-4">
              <span class="vh">{{ $t('m.sections') }}:</span>
              <span class="min-w-0">
                <span class="small muted d-block">{{ groupOfTab ? $t(groupOfTab.label) : '' }}</span>
                <span class="font-weight-bold">{{ $t(`m.${tab}`) }}</span>
              </span>
              <span class="small muted ml-auto" aria-hidden="true">{{ defs.findIndex((d) => d.key === tab) + 1 }} / {{ defs.length }}</span>
              <v-icon icon="mdi-chevron-down" />
            </button>
          </template>
          <v-list density="comfortable" min-width="260">
            <template v-for="g in groups" :key="g.key">
              <v-list-subheader>{{ $t(g.label) }}</v-list-subheader>
              <v-list-item v-for="d in g.defs" :key="d.key" :active="tab === d.key" :title="$t(`m.${d.key}`)" @click="tab = d.key" />
            </template>
          </v-list>
        </v-menu>

    <CrudTable
      v-if="def" :key="def.key" :entity="$t(`m.${def.key}`)" :endpoint="def.endpoint" :headers="def.headers" :fields="def.fields" :can-write="def.write" :transform="def.transform"
      :params="def.params" :defaults="def.defaults" :width="def.key === 'categories' ? 820 : 640" @saved="def.params?.kind && loadChecks()"
    >
      <template #item.name="{ item }">
        <span class="font-weight-medium">{{ locName(item, locale) }}</span>
        <span v-if="locale !== 'lo' && item.name !== locName(item, locale)" class="muted text-caption"> · {{ item.name }}</span>
      </template>
      <template #item.sku_prefix="{ item }"><span v-if="item.sku_prefix" class="num font-weight-medium">TK-{{ item.sku_prefix }}</span><span v-else class="text-warning text-caption">{{ $t('m.noPrefix') }}</span></template>
      <template #item.specs="{ item }"><span class="muted text-caption">{{ (item.spec_schema || []).map((s) => s.label).join(', ') || '–' }}</span><v-chip v-if="item.track_serial" size="x-small" variant="tonal" class="ml-2" prepend-icon="mdi-barcode">{{ $t('sn.label') }}</v-chip></template>
      <template #item.is_diagnosis="{ item }"><span class="chip-s" :class="{ diag: item.is_diagnosis }"><v-icon :icon="item.is_diagnosis ? 'mdi-stethoscope' : 'mdi-wrench-outline'" size="14" /> {{ $t(item.is_diagnosis ? 'sv.diag' : 'sv.work') }}</span><span v-if="item.qc_required" class="chip-s ml-1">QC</span></template>
      <template #item.price="{ item }"><span v-if="noPrice(item)" class="text-warning text-caption">{{ $t('zp.none') }}</span><span v-else class="num">{{ item.pricing === 'hourly' ? (item.hourly_rate_thb ? `${thb(item.hourly_rate_thb)} / ${$t('est.h')}` : $t('m.shopRate')) : thb(item.price) }}</span></template>
      <template #item.pricing="{ item }">{{ item.pricing === 'hourly' ? $t('est.hourly') : $t('est.flat') }}</template>
      <template #item.warranty_days="{ item }"><span class="num">{{ item.is_diagnosis ? '–' : [item.warranty_days && $t('sv.days', { n: item.warranty_days }), item.warranty_km && `${item.warranty_km.toLocaleString('en-US')} km`].filter(Boolean).join(' / ') || $t('sv.noWarranty') }}</span></template>
      <template #item.kind="{ item }">{{ $t(`fin.${item.kind}`) }}</template>
      <template #item.sort="{ item }"><span class="num muted">{{ item.sort }}</span></template>
      <template #item.is_required="{ item }"><span v-if="item.is_required === false" class="chip-s">{{ $t('ck.optional') }}</span><span v-else class="muted text-caption">{{ $t('ck.requiredShort') }}</span></template>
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
    </div>
  </div>
</template>

<style scoped>
.m-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
@media (min-width: 960px) { .m-layout { grid-template-columns: 220px minmax(0, 1fr); } }
.m-nav { position: sticky; top: 76px; display: flex; flex-direction: column; padding: var(--sp-2); }
.m-grp { display: flex; align-items: center; gap: 6px; padding: var(--sp-3) var(--sp-2) var(--sp-1); font-size: var(--fs-xs); font-weight: 700; color: var(--c-muted); }
.m-grp:first-child { padding-top: var(--sp-1); }
.m-item { text-align: left; min-height: 38px; padding: 0 var(--sp-3); border-radius: var(--r-sm); color: var(--c-text); }
.m-item:hover:not(.on) { background: var(--c-hover); }
.m-item.on { background: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.m-item:focus-visible, .m-pick:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
.m-pick { display: flex; align-items: center; gap: var(--sp-3); width: 100%; min-height: 56px; padding: var(--sp-2) var(--sp-4); text-align: left; }
.chip-s { white-space: nowrap; }
.chip-s.diag { background: var(--c-info-soft); color: var(--c-info); }
.chip-s { font-size: var(--fs-xs); padding: 2px 8px; border-radius: 999px; background: var(--c-steel-soft); color: var(--c-text); }
.spec-box { border: 1px solid var(--c-border); border-radius: var(--r-sm, 6px); padding: var(--sp-3); margin-bottom: var(--sp-3); }
.spec { display: grid; grid-template-columns: 1fr 160px 36px; gap: var(--sp-2); margin-bottom: var(--sp-2); align-items: start; }
.spec.tr { grid-template-columns: 1fr 1fr 1fr 140px 36px; }
@media (max-width: 700px) { .spec, .spec.tr { grid-template-columns: 1fr 1fr; } }
</style>
