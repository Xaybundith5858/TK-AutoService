<script setup>
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { syncQuery } from '../utils/routeQuery';
import { useApp } from '../stores/app';
import { dateTime, rateLabel, rateUnit, thb } from '../utils/format';
import { auditAction, auditDetail } from '../utils/auditText';
import PageHeader from '../components/PageHeader.vue';
import TabsBar from '../components/TabsBar.vue';
import CrudTable from '../components/CrudTable.vue';
import ListTable from '../components/ListTable.vue';
import MoneyInput from '../components/MoneyInput.vue';

const app = useApp();
const { t, te, locale } = useI18n();
const tabs = [
  { key: 'rates', perm: app.can('rates.manage') }, { key: 'shop', perm: app.can('settings.manage') }, { key: 'repair', perm: app.can('settings.manage') }, { key: 'features', perm: app.can('settings.manage') },
  { key: 'users', perm: app.can('users.manage') }, { key: 'audit', perm: app.can('users.manage') },
].filter((x) => x.perm);
const tab = ref(tabs[0]?.key);
syncQuery({ tab: [tab, tabs.map((x) => x.key)] });

// ----- เรต (กฎ E3–E5): admin ตั้งเอง ใช้ทันทีกับรายการใหม่ เก็บประวัติทุกครั้ง (ใคร เมื่อไร เก่า→ใหม่) -----
const RATE_CURS = ['LAK', 'USD'];
const rateForm = ref({ LAK: { rate: null, note: '', busy: false }, USD: { rate: null, note: '', busy: false } });
const history = ref([]);
const histLoading = ref(false);
const histError = ref(null);
const curRows = ref([]);
async function loadRates() {
  histLoading.value = true; histError.value = null;
  try {
    const [h, c] = await Promise.all([api.get('/rates', { limit: 200 }), api.get('/currencies')]);
    history.value = h; curRows.value = c.map((x) => ({ ...x, due_step: String(Number(x.due_step)), change_step: String(Number(x.change_step)) }));
    curOrig.value = JSON.stringify(curRows.value.map(curKey));
  } catch (e) { histError.value = e; } finally { histLoading.value = false; }
}
async function saveRate(c) {
  const f = rateForm.value[c];
  f.busy = true;
  try {
    await api.post('/rates', { currency: c, rate: String(f.rate), note: f.note || null });
    f.rate = null; f.note = '';
    await Promise.all([app.loadMeta(), loadRates()]); app.ok();
  } catch (e) { app.fail(e); } finally { f.busy = false; }
}
// UX A5: ปุ่มบันทึกเดียวทั้งตาราง (เดิมปุ่มต่อแถว 3 ปุ่ม) · กดได้เมื่อมีแถวที่แก้ · ส่งเฉพาะแถวที่เปลี่ยน (API เดิม ทีละแถว)
const curKey = (r) => ({ code: r.code, due_step: String(r.due_step), change_step: String(r.change_step), is_active: !!r.is_active });
const curOrig = ref('[]');
const curChanged = computed(() => { const o = JSON.parse(curOrig.value); return curRows.value.filter((r, i) => JSON.stringify(curKey(r)) !== JSON.stringify(o[i])); });
const curBusy = ref(false);
async function saveCurrencies() {
  curBusy.value = true;
  try {
    for (const row of curChanged.value) await api.put(`/currencies/${row.code}`, { due_step: row.due_step, change_step: row.change_step, is_active: row.is_active });
    await Promise.all([app.loadMeta(), loadRates()]); app.ok();
  } catch (e) { app.fail(e); await loadRates(); } finally { curBusy.value = false; }
}
onMounted(() => { if (tabs.some((x) => x.key === 'rates')) loadRates(); });

// ----- ร้าน -----
const shop = ref({ ...app.settings, busy: false });
// ค่าตั้งอุปกรณ์หน้าร้าน: ตัวเลือกมาจาก backend (config/hardware.js) · PD-1/2/4/5 ยังรอเจ้าของ · PD-3/6/7 ยืนยันแล้ว (D48–D50)
// ข้อความท้ายบิลขาย (C61): ลาวหลัก ไทย/อังกฤษไม่บังคับ (ว่าง = ใช้ข้อความลาว)
const FOOTER_KEYS = ['receipt_footer', 'receipt_footer_th', 'receipt_footer_en'];
const showFooterTr = ref(!!(app.settings?.receipt_footer_th || app.settings?.receipt_footer_en));
const hwKeys = computed(() => Object.keys(app.meta?.hardware || {}));
const hwItems = (k) => (app.meta?.hardware?.[k]?.options || []).map((v) => ({ value: v, title: t(`hw.opt.${k}.${v}`) }));
async function saveShop() {
  shop.value.busy = true;
  try {
    const { shop_name, shop_address, shop_phone, shop_email, shop_tax_id, vat_enabled, vat_rate, credit_enabled, reserve_blocks_sale } = shop.value;
    const hw = Object.fromEntries(hwKeys.value.map((k) => [k, shop.value[k]]));
    const footer = Object.fromEntries(FOOTER_KEYS.map((k) => [k, shop.value[k] || '']));
    const tiers = { price_wholesale_off_pct: shop.value.price_wholesale_off_pct ?? '', price_dealer_off_pct: shop.value.price_dealer_off_pct ?? '' };
    await api.put('/settings', { shop_name, shop_address, shop_phone, shop_email: (shop_email || '').trim(), shop_tax_id, vat_enabled, vat_rate, credit_enabled: !!credit_enabled, reserve_blocks_sale: reserve_blocks_sale !== false, ...hw, ...footer, ...tiers });
    await app.loadMeta(); app.ok();
  } catch (e) { app.fail(e); } finally { shop.value.busy = false; }
}

// ----- สวิตช์ฟังก์ชัน (C64): ปิด = ซ่อนเมนู/ปุ่ม ข้อมูลเดิมไม่หาย -----
const FEATS = ['rfq', 'purchase_insights', 'all_reports', 'accountant_pack', 'commission', 'inspection', 'customer_display'];
const feats = ref({ ...Object.fromEntries(FEATS.map((k) => [k, app.feat(k)])), busy: false });
const featsDirty = computed(() => FEATS.some((k) => feats.value[k] !== app.feat(k)));
async function saveFeatures() {
  feats.value.busy = true;
  try {
    await api.put('/settings', { features: Object.fromEntries(FEATS.map((k) => [k, !!feats.value[k]])) });
    await app.loadMeta(); app.ok();
  } catch (e) { app.fail(e); } finally { feats.value.busy = false; }
}

// ----- งานซ่อม (R-2): อัตราค่าแรงต่อชั่วโมง (RQ-5), วงเงินซ่อมเพิ่ม (RQ-6, 0 = ถามทุกครั้ง), กฎมัดจำ (R4, ไม่มีกฎ = ไม่เก็บ) -----
const repair = ref({ repair_hourly_rate_thb: app.settings?.repair_hourly_rate_thb || 0, repair_extra_auto_approve_thb: app.settings?.repair_extra_auto_approve_thb || 0, busy: false });
async function saveRepair() {
  repair.value.busy = true;
  try {
    const { repair_hourly_rate_thb, repair_extra_auto_approve_thb } = repair.value;
    await api.put('/settings', { repair_hourly_rate_thb: repair_hourly_rate_thb || 0, repair_extra_auto_approve_thb: repair_extra_auto_approve_thb || 0 });
    await app.loadMeta(); app.ok();
  } catch (e) { app.fail(e); } finally { repair.value.busy = false; }
}
// R-5 (RQ-18/19): QC ก่อนปิดบิล ทุกงาน / เฉพาะระบบที่มีรายการ QC / ไม่บังคับ · ช่างในงานตรวจงานตัวเองได้ไหม
const qcSet = ref({ qc_mode: app.settings?.qc_mode || 'all', qc_self_check: !!app.settings?.qc_self_check, parts_flow: app.settings?.parts_flow || 'direct', tech_test_required: app.settings?.tech_test_required !== false, extra_work_manager_approval: !!app.settings?.extra_work_manager_approval, busy: false });
const partsModes = computed(() => ['direct', 'request'].map((v) => ({ value: v, title: t(`set.parts.${v}`) }))); // W-3 (WD-1)
const qcModes = computed(() => ['all', 'systems', 'off'].map((v) => ({ value: v, title: t(`set.qcMode.${v}`) })));
async function saveQc() {
  qcSet.value.busy = true;
  try {
    await api.put('/settings', { qc_mode: qcSet.value.qc_mode, qc_self_check: qcSet.value.qc_self_check, parts_flow: qcSet.value.parts_flow, tech_test_required: qcSet.value.tech_test_required, extra_work_manager_approval: qcSet.value.extra_work_manager_approval });
    await app.loadMeta(); app.ok();
  } catch (e) { app.fail(e); } finally { qcSet.value.busy = false; }
}
const repairSystems = ref([]);
onMounted(async () => { if (tabs.some((x) => x.key === 'repair')) { try { repairSystems.value = (await api.get('/repair-systems', { limit: 100 })).rows; } catch (e) { app.fail(e); } } });
const sysName = (id) => { const r = repairSystems.value.find((x) => x.id === id); return r ? (locale.value === 'th' && r.name_th) || (locale.value === 'en' && r.name_en) || r.name : t('set.depAll'); };
const depHeaders = computed(() => [
  { key: 'repair_system_id', title: t('set.depSystem') }, { key: 'min_total_thb', title: t('set.depMin'), align: 'end' },
  { key: 'percent', title: t('set.depPercent'), align: 'end' }, { key: 'is_active', title: t('c.status') },
]);
const depFields = computed(() => [
  { key: 'repair_system_id', label: t('set.depSystem'), type: 'select', default: 0, options: [{ value: 0, title: t('set.depAll') }, ...repairSystems.value.filter((x) => x.is_active).map((x) => ({ value: x.id, title: sysName(x.id) }))] },
  { key: 'min_total_thb', label: t('set.depMin'), type: 'money', default: 0 },
  { key: 'percent', label: t('set.depPercent'), type: 'int', required: true, suffix: '%' },
  { key: 'is_active', label: t('c.active'), type: 'switch', default: true },
]);

// ----- ผู้ใช้ -----
const roleOptions = computed(() => (app.meta?.roles || []).map((r) => ({ value: r, title: t(`role.${r}`) })));
const userHeaders = computed(() => [
  { key: 'username', title: t('auth.username') }, { key: 'full_name', title: t('c.name') }, { key: 'role', title: t('set.role') },
  { key: 'phone', title: t('c.phone') }, ...(app.feat('commission') ? [{ key: 'commission_bp', title: t('set.commission'), align: 'end' }] : []), { key: 'is_active', title: t('c.status') },
]);
const userFields = computed(() => [
  { key: 'username', label: t('auth.username'), required: true, hint: t('set.usernameHint') }, { key: 'full_name', label: t('c.name'), required: true },
  { key: 'role', label: t('set.role'), type: 'select', required: true, options: roleOptions.value }, { key: 'phone', label: t('c.phone') },
  { key: 'password', label: t('auth.password'), type: 'password', hint: t('set.passwordHint') },
  // ค่าตอบแทนช่าง (R6): % คอมจากค่าแรง (ส่งเป็น basis point: 10% = 1,000) · เงินเดือนเป็นข้อมูลอ้างอิง
  ...(app.feat('commission') ? [{ key: 'commission_bp', label: t('set.commission'), type: 'money', suffix: '%', default: 0, hint: t('set.commissionHint') }] : []),
  { key: 'salary_thb', label: t('set.salary'), type: 'money', hint: t('set.salaryHint') },
  { key: 'is_active', label: t('c.active'), type: 'switch', default: true },
]);
const cleanUser = (body, row) => { const b = { ...body }; if (!b.password) delete b.password; if (row) delete b.username; return b; };

const auditHeaders = computed(() => [
  { key: 'created_at', title: t('c.date') }, { key: 'user', title: t('c.by'), sortable: false },
  { key: 'action', title: t('set.action'), sortable: false }, { key: 'detail', title: t('set.detail'), sortable: false },
]);
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.settings')" />
    <TabsBar v-model="tab" :label="$t('nav.settings')" :items="tabs.map((x) => ({ value: x.key, label: $t(`set.${x.key}`) }))" />

    <template v-if="tab === 'rates'">
      <div class="rate-grid mb-4">
        <div v-for="c in RATE_CURS" :key="c" class="card card-pad">
          <div class="d-flex align-baseline justify-space-between">
            <div class="section-title mb-0">{{ c }}</div>
            <span class="text-caption muted">{{ c === 'LAK' ? $t('set.rateLakHint') : $t('set.rateUsdHint') }}</span>
          </div>
          <div class="now num">{{ app.rates[c] ? rateLabel(c, app.rates[c]) : $t('set.noRateYet') }}</div>
          <div class="text-caption muted mb-3">
            <template v-if="app.rates[c]">{{ $t('set.rateSince', { at: dateTime(app.meta?.rates?.at?.[c]), by: app.meta?.rates?.by?.[c] || '–' }) }}</template>
            <template v-else>{{ $t('set.noRateBlock', { c }) }}</template>
          </div>
          <div class="d-flex ga-2 align-start flex-wrap">
            <MoneyInput v-model="rateForm[c].rate" :decimals="c === 'LAK' ? 2 : 4" :label="$t('set.newRate')" :suffix="rateUnit(c)" class="flex-grow-1" style="min-width: 170px" />
            <v-text-field v-model="rateForm[c].note" :label="$t('c.note')" class="flex-grow-1" style="min-width: 140px" />
            <v-btn variant="flat" color="primary" height="40" :loading="rateForm[c].busy" :disabled="!rateForm[c].rate || Number(rateForm[c].rate) <= 0" @click="saveRate(c)">{{ $t('set.applyRate') }}</v-btn>
          </div>
        </div>
      </div>

      <div class="card mb-4">
        <div class="card-pad pb-0">
          <div class="section-title mb-1">{{ $t('set.currencies') }}</div>
          <div class="text-caption muted">{{ $t('set.stepHint') }}</div>
        </div>
        <v-table density="comfortable">
          <thead><tr><th>{{ $t('c.currency') }}</th><th>{{ $t('set.dueStep') }}</th><th>{{ $t('set.changeStep') }}</th><th>{{ $t('set.accept') }}</th></tr></thead>
          <tbody>
            <tr v-for="r in curRows" :key="r.code">
              <td class="font-weight-medium">{{ r.code }} <span v-if="r.is_base" class="text-caption muted">· {{ $t('set.base') }}</span></td>
              <td class="cur-in" style="max-width: 170px"><MoneyInput v-model="r.due_step" :decimals="r.decimals" :suffix="r.code" density="compact" hide-details :aria-label="`${$t('set.dueStep')} ${r.code}`" /></td>
              <td class="cur-in" style="max-width: 170px"><MoneyInput v-model="r.change_step" :decimals="r.decimals" :suffix="r.code" density="compact" hide-details :aria-label="`${$t('set.changeStep')} ${r.code}`" /></td>
              <td><v-switch v-model="r.is_active" :disabled="r.is_base" :aria-label="`${$t('set.accept')} ${r.code}`" color="primary" density="compact" hide-details inset /></td>
            </tr>
          </tbody>
        </v-table>
        <div class="d-flex align-center ga-3 card-pad pt-3">
          <span v-if="curChanged.length" class="small muted">{{ $t('set.unsaved', { n: curChanged.length }) }}</span>
          <v-spacer />
          <v-btn variant="text" :disabled="!curChanged.length || curBusy" @click="loadRates">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!curChanged.length" :loading="curBusy" @click="saveCurrencies">{{ $t('c.save') }}</v-btn>
        </div>
      </div>

      <div class="card">
        <div class="card-pad pb-0"><div class="section-title mb-0">{{ $t('set.rateHistory') }}</div></div>
        <v-progress-linear v-if="histLoading" indeterminate color="primary" height="2" />
        <div v-if="histError" class="card-pad text-error">{{ histError.message }} <v-btn variant="text" size="small" @click="loadRates">{{ $t('c.retry') }}</v-btn></div>
        <div v-else-if="!history.length && !histLoading" class="card-pad muted">{{ $t('c.empty') }}</div>
        <v-table v-else density="comfortable">
          <thead><tr><th>{{ $t('c.date') }}</th><th>{{ $t('c.currency') }}</th><th class="num">{{ $t('set.oldRate') }}</th><th class="num">{{ $t('set.newRate') }}</th><th>{{ $t('c.by') }}</th><th>{{ $t('c.note') }}</th></tr></thead>
          <tbody>
            <tr v-for="h in history" :key="h.id">
              <td class="text-no-wrap">{{ dateTime(h.effective_at) }}</td>
              <td>{{ h.currency }}</td>
              <td class="num muted">{{ h.prev_rate ? rateLabel(h.currency, h.prev_rate) : '–' }}</td>
              <td class="num font-weight-medium">{{ rateLabel(h.currency, h.rate) }}</td>
              <td>{{ h.user?.full_name || '–' }}</td>
              <td class="muted">{{ h.note || '' }}</td>
            </tr>
          </tbody>
        </v-table>
      </div>
    </template>

    <div v-else-if="tab === 'shop'" class="card card-pad narrow">
      <div class="section-title">{{ $t('set.shopInfo') }}</div>
      <div class="d-flex flex-column ga-3">
        <v-text-field v-model="shop.shop_name" :label="$t('set.shopName')" />
        <v-textarea v-model="shop.shop_address" :label="$t('c.address')" />
        <v-text-field v-model="shop.shop_phone" :label="$t('c.phone')" />
        <v-text-field v-model="shop.shop_email" type="email" :label="$t('c.email')" :hint="$t('set.shopEmailHint')" persistent-hint class="mb-2" />
        <v-text-field v-model="shop.shop_tax_id" :label="$t('doc.taxId')" />
      </div>
      <div class="section-title mt-6">VAT</div>
      <div class="d-flex align-center ga-4 flex-wrap">
        <v-switch v-model="shop.vat_enabled" :label="$t('set.vatEnabled')" />
        <v-text-field v-model.number="shop.vat_rate" type="number" :label="$t('set.vatRate')" suffix="%" style="max-width: 140px" :disabled="!shop.vat_enabled" />
      </div>
      <div class="text-caption muted mt-1">{{ $t('set.vatHint') }}</div>
      <div class="section-title mt-6">{{ $t('set.salesRules') }}</div>
      <v-switch v-model="shop.credit_enabled" :label="$t('set.creditEnabled')" />
      <div class="text-caption muted mt-1">{{ $t('set.creditHint') }}</div>
      <v-switch v-model="shop.reserve_blocks_sale" class="mt-4" :label="$t('set.reserveBlocks')" data-testid="set-reserve-blocks" />
      <div class="text-caption muted mt-1">{{ $t('set.reserveBlocksHint') }}</div>
      <div class="d-flex align-center ga-4 flex-wrap mt-4">
        <v-text-field v-model="shop.price_wholesale_off_pct" type="number" min="0" max="90" step="0.5" suffix="%" :label="$t('set.offW')" style="max-width: 220px" data-testid="set-off-w" />
        <v-text-field v-model="shop.price_dealer_off_pct" type="number" min="0" max="90" step="0.5" suffix="%" :label="$t('set.offD')" style="max-width: 220px" data-testid="set-off-d" />
      </div>
      <div class="text-caption muted mt-1">{{ $t('set.offHint') }} <router-link v-if="app.can('sales.price_override')" :to="{ name: 'prices' }" class="tap-link">{{ $t('pg.title') }}</router-link></div>
      <div class="section-title mt-6">{{ $t('set.footer') }}</div>
      <v-textarea v-model="shop.receipt_footer" :label="$t('set.footerLo')" :hint="$t('set.footerHint')" persistent-hint rows="2" auto-grow counter="300" maxlength="300" data-testid="footer-lo" />
      <v-btn v-if="!showFooterTr" variant="text" size="small" class="mt-1 px-1" prepend-icon="mdi-translate" @click="showFooterTr = true">{{ $t('set.footerTr') }}</v-btn>
      <div v-else class="d-flex flex-column ga-3 mt-3">
        <v-textarea v-model="shop.receipt_footer_th" :label="$t('set.footerTh')" rows="1" auto-grow counter="300" maxlength="300" :placeholder="shop.receipt_footer" persistent-placeholder data-testid="footer-th" />
        <v-textarea v-model="shop.receipt_footer_en" :label="$t('set.footerEn')" rows="1" auto-grow counter="300" maxlength="300" :placeholder="shop.receipt_footer" persistent-placeholder data-testid="footer-en" />
      </div>
      <div class="section-title mt-6">{{ $t('hw.title') }}</div>
      <div class="text-caption muted mb-3">{{ $t('hw.hint') }}</div>
      <div class="hw-grid">
        <div v-for="k in hwKeys" :key="k">
          <v-select v-model="shop[k]" :items="hwItems(k)" :label="$t(`hw.k.${k}`)" :hint="app.meta.hardware[k].pending ? $t('hw.pending', { id: app.meta.hardware[k].pending }) : $t('hw.confirmed', { id: app.meta.hardware[k].confirmed })" persistent-hint />
          <!-- รูป QR ตั้งต่อบัญชีธนาคารที่ การเงิน › บัญชีเงิน — ลิงก์ไปตรงนั้น (ไม่ซ่อนฟีเจอร์) -->
          <router-link v-if="k === 'display_show_account' && app.can('finance.manage')" to="/finance?tab=accounts" class="small tap-link d-inline-flex align-center mt-1 ml-4" data-testid="qr-link"><v-icon icon="mdi-qrcode" size="16" class="mr-1" />{{ $t('hw.qrLink') }}</router-link>
        </div>
      </div>
      <div class="d-flex justify-end mt-4"><v-btn variant="flat" color="primary" :loading="shop.busy" @click="saveShop">{{ $t('c.save') }}</v-btn></div>
    </div>

    <template v-else-if="tab === 'repair'">
      <div class="card card-pad narrow mb-4">
        <div class="section-title">{{ $t('set.repair') }}</div>
        <div class="hw-grid">
          <MoneyInput v-model="repair.repair_hourly_rate_thb" satang suffix="THB" :label="$t('set.hourlyRate')" :hint="$t('set.hourlyHint')" persistent-hint />
          <MoneyInput v-model="repair.repair_extra_auto_approve_thb" satang suffix="THB" :label="$t('set.extraLimit')" :hint="$t('set.extraHint')" persistent-hint />
        </div>
        <div class="d-flex justify-end mt-4"><v-btn variant="flat" color="primary" :loading="repair.busy" @click="saveRepair">{{ $t('c.save') }}</v-btn></div>
      </div>
      <div class="card card-pad narrow mb-4">
        <div class="section-title">{{ $t('set.qc') }}</div>
        <div class="hw-grid">
          <v-select v-model="qcSet.parts_flow" :items="partsModes" :label="$t('set.partsLabel')" :hint="$t(`set.partsHint.${qcSet.parts_flow}`)" persistent-hint data-testid="set-parts-flow" class="span-all" />
          <v-select v-model="qcSet.qc_mode" :items="qcModes" :label="$t('set.qcModeLabel')" :hint="$t(`set.qcModeHint.${qcSet.qc_mode}`)" persistent-hint />
          <v-switch v-model="qcSet.qc_self_check" color="primary" :label="$t('set.qcSelf')" :hint="$t('set.qcSelfHint')" persistent-hint inset />
          <v-switch v-model="qcSet.tech_test_required" color="primary" :label="$t('set.techTest')" :hint="$t('set.techTestHint')" persistent-hint inset data-testid="set-tech-test" />
          <v-switch v-model="qcSet.extra_work_manager_approval" color="primary" :label="$t('set.extraMgr')" :hint="$t('set.extraMgrHint')" persistent-hint inset data-testid="set-extra-mgr" />
        </div>
        <div class="d-flex align-center mt-4 ga-2 flex-wrap">
          <router-link to="/master?tab=checkQc" class="small tap-link">{{ $t('set.qcItemsLink') }}</router-link>
          <v-spacer />
          <v-btn variant="flat" color="primary" :loading="qcSet.busy" @click="saveQc">{{ $t('c.save') }}</v-btn>
        </div>
      </div>
      <div class="section-title">{{ $t('set.depositRules') }}</div>
      <div class="text-caption muted mb-2">{{ $t('set.depositHint') }}</div>
      <CrudTable endpoint="/deposit-rules" :headers="depHeaders" :fields="depFields" can-write :add-text="$t('set.addDepositRule')" width="520">
        <template #item.repair_system_id="{ item }">{{ sysName(item.repair_system_id) }}</template>
        <template #item.min_total_thb="{ item }"><span class="num">{{ thb(item.min_total_thb) }}</span></template>
        <template #item.percent="{ item }"><span class="num">{{ item.percent }}%</span></template>
      </CrudTable>
    </template>

    <div v-else-if="tab === 'features'" class="card card-pad narrow" data-testid="set-features">
      <div class="section-title">{{ $t('set.features') }}</div>
      <div class="small muted mb-3">{{ $t('ft.intro') }}</div>
      <div v-for="k in FEATS" :key="k" class="ft-row">
        <v-switch v-model="feats[k]" color="primary" inset hide-details density="compact" :aria-label="$t(`ft.${k}`)" :data-testid="`ft-${k}`" />
        <div><div class="font-weight-medium">{{ $t(`ft.${k}`) }}</div><div class="small muted">{{ $t(`ft.${k}Hint`) }}</div></div>
      </div>
      <div class="small muted mt-3"><v-icon icon="mdi-information-outline" size="16" /> {{ $t('ft.moneyNote') }}</div>
      <div class="small mt-1"><router-link to="/settings?tab=repair" class="tap-link">{{ $t('ft.qcNote') }}</router-link></div>
      <div class="d-flex justify-end mt-4"><v-btn variant="flat" color="primary" :disabled="!featsDirty" :loading="feats.busy" data-testid="ft-save" @click="saveFeatures">{{ $t('c.save') }}</v-btn></div>
    </div>

    <CrudTable v-else-if="tab === 'users'" endpoint="/users" :headers="userHeaders" :fields="userFields" can-write :add-text="$t('set.addUser')" :transform="cleanUser">
      <template #item.role="{ item }">{{ $t(`role.${item.role}`) }}</template>
      <template #item.commission_bp="{ item }"><span class="num">{{ item.commission_bp ? `${(item.commission_bp / 100).toFixed(2).replace(/\.?0+$/, '')}%` : '–' }}</span></template>
    </CrudTable>

    <ListTable v-else-if="tab === 'audit'" endpoint="/audit-logs" :headers="auditHeaders" :searchable="false">
      <template #item.created_at="{ item }">{{ dateTime(item.createdAt) }}</template>
      <template #item.user="{ item }">{{ item.user?.full_name || '–' }}</template>
      <template #item.action="{ item }"><span class="font-weight-medium">{{ auditAction(item, t, te) }}</span></template>
      <template #item.detail="{ item }"><span class="muted detail" :title="auditDetail(item, t, te)">{{ auditDetail(item, t, te) }}</span></template>
    </ListTable>
  </div>
</template>

<style scoped>
.narrow { max-width: 760px; }
.hw-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--sp-4); }
.rate-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: var(--sp-4); }
.now { font-size: var(--fs-lg); font-weight: 600; margin-top: var(--sp-2); }
.detail { display: inline-block; max-width: 560px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
/* มือถือ: รายละเอียดบันทึกการใช้งานตัดคำ (เดิมบรรทัดยาวดันทั้งหน้ากว้าง 470px) */
/* ตารางสกุลเงิน: ช่องปัดกว้างพอเห็นตัวเลข (เดิมบีบเหลือ ~55px เห็นแค่ "THB") ตารางเลื่อนข้างในกล่อง */
.cur-in { min-width: 130px; }
@media (max-width: 600px) { .detail { display: inline; white-space: normal; overflow-wrap: anywhere; } }
.ft-row { display: flex; align-items: center; gap: var(--sp-3, 12px); padding: var(--sp-2, 8px) 0; border-bottom: 1px solid var(--c-border); }
.ft-row:last-of-type { border-bottom: 0; }
</style>
