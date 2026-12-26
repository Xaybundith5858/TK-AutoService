<script setup>
// บัญชีเงินสด/ธนาคารแยกสกุล: ยอดคงเหลือต่อบัญชี (สกุลของบัญชี), รวมแยกสกุล, โอน/ฝาก/ถอน/แลกเงิน, รายการเดินบัญชี
// ไม่รวมยอดต่างสกุลเป็นตัวเลขเดียว — มูลค่าเทียบบาทแสดงพร้อมเรตที่ใช้
import { ref, computed, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import D from '../utils/decimal';
import { useApp } from '../stores/app';
import { thb, cur, date, today, monthStart, rateLabel, newRef } from '../utils/format';
import ListTable from './ListTable.vue';
import FormDialog from './FormDialog.vue';
import MoneyInput from './MoneyInput.vue';
import DateField from './DateField.vue';

const app = useApp();
const { t } = useI18n();
const canManage = app.can('finance.manage');
const data = ref(null);
const loading = ref(false);

async function load() {
  loading.value = true;
  try { data.value = await api.get('/finance/accounts'); } catch (e) { app.fail(e); } finally { loading.value = false; }
}
onMounted(load);
const accounts = computed(() => data.value?.rows || []);
const active = computed(() => accounts.value.filter((a) => a.is_active));
const currencies = computed(() => (data.value?.by_currency || []).filter((x) => accounts.value.some((a) => a.currency === x.currency)));
const accLabel = (a) => (a ? `${a.name} (${a.currency})` : '');

// ----- เพิ่ม/แก้บัญชี -----
const accDlg = ref({ show: false, busy: false, edit: null });
const accFields = computed(() => {
  const edit = !!accDlg.value.edit;
  return [
    { key: 'name', label: t('c.name'), required: true },
    { key: 'code', label: t('c.code'), required: true, showIf: () => !edit, hint: 'CASH-THB-2, BCEL-LAK' },
    { key: 'type', label: t('c.type'), type: 'select', required: true, default: 'bank', showIf: () => !edit, options: ['cash', 'bank'].map((v) => ({ value: v, title: t(`acc.${v}`) })) },
    { key: 'currency', label: t('c.currency'), type: 'select', required: true, default: 'THB', showIf: () => !edit, options: app.currencies.map((c) => ({ value: c.code, title: c.code })) },
    { key: 'bank_name', label: t('acc.bankName'), showIf: (f) => (edit ? accDlg.value.edit.type : f.type) === 'bank' },
    { key: 'account_no', label: t('acc.accountNo'), showIf: (f) => (edit ? accDlg.value.edit.type : f.type) === 'bank' },
    { key: 'opening_balance', label: t('acc.opening') },
    { key: 'opening_date', label: t('acc.openingDate'), type: 'date' },
    { key: 'is_default', label: t('acc.default'), type: 'switch' },
    { key: 'is_active', label: t('c.active'), type: 'switch', default: true, showIf: () => edit },
    { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 },
  ];
});
const accCurrency = (f) => accDlg.value.edit?.currency || f.currency || 'THB';
const openAcc = (a = null) => { accDlg.value = { show: true, busy: false, edit: a }; };
const accInitial = computed(() => {
  const a = accDlg.value.edit;
  if (!a) return { opening_balance: null };
  return { ...a, opening_balance: Number(a.opening_balance) ? (a.currency === 'LAK' ? String(Math.trunc(Number(a.opening_balance))) : a.opening_balance) : null };
});
async function saveAcc(form) {
  accDlg.value.busy = true;
  const body = { ...form, opening_balance: form.opening_balance || 0, opening_date: form.opening_date || null };
  try {
    if (accDlg.value.edit) {
      delete body.code; delete body.type; delete body.currency;
      await api.put(`/finance/accounts/${accDlg.value.edit.id}`, body);
    } else await api.post('/finance/accounts', body);
    accDlg.value.show = false; app.ok(); await Promise.all([load(), app.loadAccounts()]);
  } catch (e) { app.fail(e); } finally { accDlg.value.busy = false; }
}

// ----- รูป QR คงที่ของบัญชีธนาคาร (รูปจากธนาคาร ไม่มียอดเงิน) → จอลูกค้าตอนจ่ายโอน -----
const qrDlg = ref({ show: false, acc: null, busy: false });
const qrFile = ref(null);
const openQr = (a) => { qrDlg.value = { show: true, acc: a, busy: false }; };
async function uploadQr(e) {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  qrDlg.value.busy = true;
  try {
    const r = await api.upload(`/finance/accounts/${qrDlg.value.acc.id}/qr`, f);
    qrDlg.value.acc = { ...qrDlg.value.acc, qr_image: r.qr_image };
    app.ok(); await Promise.all([load(), app.loadAccounts()]);
  } catch (err) { app.fail(err); } finally { qrDlg.value.busy = false; }
}
async function removeQr() {
  if (!(await app.confirm(t('acc.qrRemove')))) return;
  qrDlg.value.busy = true;
  try {
    await api.del(`/finance/accounts/${qrDlg.value.acc.id}/qr`);
    qrDlg.value.acc = { ...qrDlg.value.acc, qr_image: null };
    app.ok(); await Promise.all([load(), app.loadAccounts()]);
  } catch (err) { app.fail(err); } finally { qrDlg.value.busy = false; }
}

// ----- โอน / ฝาก / ถอน / แลกเงิน -----
const tf = ref({ show: false });
const tfTable = ref(null);
const openTransfer = (from = null) => {
  tf.value = { show: true, busy: false, ref: newRef(), transfer_date: today(), from_account_id: from?.id || null, to_account_id: null, from_amount: null, to_amount: null, note: '' };
};
const accById = (id) => accounts.value.find((a) => a.id === id);
const tfFrom = computed(() => accById(tf.value.from_account_id));
const tfTo = computed(() => accById(tf.value.to_account_id));
const crossCur = computed(() => tfFrom.value && tfTo.value && tfFrom.value.currency !== tfTo.value.currency);
const tfKind = computed(() => {
  const a = tfFrom.value; const b = tfTo.value;
  if (!a || !b) return null;
  if (a.currency !== b.currency) return 'exchange';
  if (a.type === 'cash' && b.type === 'bank') return 'deposit';
  if (a.type === 'bank' && b.type === 'cash') return 'withdraw';
  return 'move';
});
const rateOf = (c) => (c === 'THB' ? '1' : app.rates[c]);
const thbOf = (amount, c) => (amount && rateOf(c) ? D.toBase(amount, c, rateOf(c)) : null);
const fromThb = computed(() => (tfFrom.value ? thbOf(tf.value.from_amount, tfFrom.value.currency) : null));
const toThb = computed(() => (tfTo.value && crossCur.value ? thbOf(tf.value.to_amount, tfTo.value.currency) : null));
const fxDiff = computed(() => (fromThb.value !== null && toThb.value !== null ? toThb.value - fromThb.value : null));
const overBalance = computed(() => tfFrom.value && tf.value.from_amount && D.cents(String(tf.value.from_amount)) > D.cents(tfFrom.value.balance));
const toOptions = computed(() => active.value.filter((a) => a.id !== tf.value.from_account_id));
watch(() => tf.value.from_account_id, () => { if (tf.value.to_account_id === tf.value.from_account_id) tf.value.to_account_id = null; tf.value.from_amount = null; });
watch(() => tf.value.to_account_id, () => { tf.value.to_amount = null; });
const tfReady = computed(() => tfFrom.value && tfTo.value && tf.value.from_amount && (!crossCur.value || tf.value.to_amount) && !overBalance.value);
async function saveTransfer() {
  if (!tfReady.value) return;
  tf.value.busy = true;
  try {
    await api.post('/finance/transfers', {
      client_ref: tf.value.ref, transfer_date: tf.value.transfer_date, from_account_id: tf.value.from_account_id, to_account_id: tf.value.to_account_id,
      from_amount: String(tf.value.from_amount), to_amount: crossCur.value ? String(tf.value.to_amount) : undefined, note: tf.value.note || null,
    });
    tf.value.show = false; app.ok(); await load(); tfTable.value?.reload();
  } catch (e) { app.fail(e); } finally { tf.value.busy = false; }
}
async function voidTransfer(x) {
  if (!(await app.confirm(t('acc.voidTitle', { n: x.number }), t('acc.voidText'), true))) return;
  try { await api.post(`/finance/transfers/${x.id}/void`, {}); app.ok(); await load(); tfTable.value?.reload(); } catch (e) { app.fail(e); }
}
const tfFromTo = ref({ from: monthStart(), to: today() });
const tfHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'transfer_date', title: t('c.date') }, { key: 'route', title: `${t('acc.from')} → ${t('acc.to')}`, sortable: false },
  { key: 'from_amount', title: t('acc.out'), align: 'end' }, { key: 'to_amount', title: t('acc.in'), align: 'end' },
  { key: 'fx_diff_thb', title: t('acc.exchangeFx'), align: 'end' }, { key: 'note', title: t('c.note') }, { key: 'act', title: '', sortable: false, align: 'end' },
]);

// ----- รายการเดินบัญชี -----
const st = ref({ show: false, account: null, from: monthStart(), to: today(), data: null, loading: false });
async function loadStatement() {
  st.value.loading = true;
  try { st.value.data = await api.get(`/finance/accounts/${st.value.account.id}/statement`, { from: st.value.from, to: st.value.to }); } catch (e) { app.fail(e); } finally { st.value.loading = false; }
}
const openStatement = (a) => { st.value = { show: true, account: a, from: monthStart(), to: today(), data: null, loading: false }; loadStatement(); };
/** ยอดบาทมีเครื่องหมายนำหน้า: +฿10.00 / −฿16.39 */
const signedThb = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}฿${thb(Math.abs(v))}`;
const refText = (r) => (r.source === 'transfer' ? t('src.transfer') : t(`src.${r.source}`));
defineExpose({ openTransfer, openAcc });
</script>

<template>
  <div>
    <!-- รวมแยกสกุล: เงินสด + ธนาคาร ของแต่ละสกุล ไม่บวกข้ามสกุล -->
    <div class="kpis mb-4">
      <div v-for="x in currencies" :key="x.currency" class="card card-pad acc-kpi">
        <div class="acc-head">
          <span class="ic-tile" :class="x.currency === 'THB' ? 'tone-primary' : x.currency === 'LAK' ? 'tone-info' : 'tone-success'"><v-icon icon="mdi-wallet-outline" /></span>
          <b>{{ x.currency }}</b>
          <v-spacer />
          <span v-if="x.currency !== 'THB'" class="small muted">{{ x.rate ? rateLabel(x.currency, x.rate) : $t('pos.noRateShort') }}</span>
        </div>
        <div class="acc-num" :class="{ 'text-error': Number(x.total) < 0 }">{{ cur(x.total, x.currency) }}</div>
        <div class="split small">
          <span :class="{ 'text-error': Number(x.cash) < 0 }"><v-icon icon="mdi-cash" size="15" /> {{ cur(x.cash, x.currency) }}</span>
          <span :class="{ 'text-error': Number(x.bank) < 0 }"><v-icon icon="mdi-bank-outline" size="15" /> {{ cur(x.bank, x.currency) }}</span>
        </div>
        <div class="acc-foot small muted">
          <template v-if="x.currency !== 'THB'">≈ ฿{{ x.value_thb === null ? '–' : thb(x.value_thb) }}</template>
          <template v-else>{{ $t('acc.baseCur') }}</template>
        </div>
      </div>
      <div v-if="data" class="card card-pad acc-kpi">
        <div class="acc-head">
          <span class="ic-tile tone-navy"><v-icon icon="mdi-scale-balance" /></span>
          <b>{{ $t('acc.totalShort') }}</b>
        </div>
        <div class="acc-num" :class="{ 'text-error': data.value_thb < 0 }">฿{{ thb(data.value_thb) }}</div>
        <div v-if="data.missing_rate" class="small text-error">{{ $t('rep.missingRate') }}</div>
        <div class="acc-foot small muted">{{ $t('acc.totalHint') }}</div>
      </div>
    </div>

    <div class="card mb-4">
      <v-table density="comfortable" class="acc-table">
        <thead>
          <tr>
            <th>{{ $t('acc.account') }}</th><th>{{ $t('c.type') }}</th><th>{{ $t('c.currency') }}</th>
            <th class="num">{{ $t('acc.balance') }}</th><th class="num">{{ $t('acc.valueThb') }}</th><th />
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && !accounts.length"><td colspan="6" class="muted text-center py-6">…</td></tr>
          <tr v-for="a in accounts" :key="a.id" :class="{ off: !a.is_active }">
            <td>
              <div class="font-weight-medium">{{ a.name }} <v-icon v-if="a.is_default" icon="mdi-star" size="14" color="primary" :title="$t('acc.default')" /></div>
              <div class="text-caption muted">{{ a.code }}<span v-if="a.bank_name || a.account_no"> · {{ [a.bank_name, a.account_no].filter(Boolean).join(' ') }}</span><span v-if="!a.is_active"> · {{ $t('c.inactive') }}</span><span v-if="a.qr_image"> · <v-icon icon="mdi-qrcode" size="14" /> QR</span></div>
            </td>
            <td><v-icon :icon="a.type === 'cash' ? 'mdi-cash' : 'mdi-bank-outline'" size="18" class="mr-1" />{{ $t(`acc.${a.type}`) }}</td>
            <td>{{ a.currency }}</td>
            <td class="num font-weight-medium" :class="{ 'text-error': Number(a.balance) < 0 }">{{ cur(a.balance, a.currency) }}</td>
            <td class="num muted">{{ a.currency === 'THB' ? '' : a.value_thb === null ? '–' : `≈ ฿${thb(a.value_thb)}` }}</td>
            <td class="text-end text-no-wrap">
              <v-btn icon="mdi-text-box-outline" variant="text" size="small" :title="$t('acc.statement')" :aria-label="$t('acc.statement')" @click="openStatement(a)" />
              <v-btn v-if="canManage && a.is_active" icon="mdi-swap-horizontal" variant="text" size="small" :title="$t('acc.transferShort')" :aria-label="$t('acc.transferShort')" @click="openTransfer(a)" />
              <v-btn v-if="canManage && a.type === 'bank'" icon="mdi-qrcode" variant="text" size="small" :title="$t('acc.qr')" :aria-label="$t('acc.qr')" @click="openQr(a)" />
              <v-btn v-if="canManage" icon="mdi-pencil-outline" variant="text" size="small" :title="$t('c.edit')" :aria-label="$t('c.edit')" @click="openAcc(a)" />
            </td>
          </tr>
        </tbody>
      </v-table>
    </div>

    <div class="d-flex align-center flex-wrap ga-3 mb-2">
      <div class="text-subtitle-2 font-weight-bold">{{ $t('acc.transfers') }}</div>
      <v-spacer />
      <DateField v-model="tfFromTo.from" :label="$t('c.from')" style="max-width: 170px" hide-details />
      <DateField v-model="tfFromTo.to" :label="$t('c.to')" style="max-width: 170px" hide-details />
    </div>
    <ListTable ref="tfTable" endpoint="/finance/transfers" :headers="tfHeaders" :params="tfFromTo" :searchable="false" :empty-text="$t('acc.noTransfers')">
      <template #item.number="{ item }"><span :class="{ 'muted text-decoration-line-through': item.status === 'void' }">{{ item.number }}</span><v-chip v-if="item.status === 'void'" size="x-small" class="ml-1">{{ $t('st.void') }}</v-chip></template>
      <template #item.transfer_date="{ item }">{{ date(item.transfer_date) }}</template>
      <template #item.route="{ item }"><span class="text-no-wrap">{{ item.from_account?.name }}</span> → <span class="text-no-wrap">{{ item.to_account?.name }}</span></template>
      <template #item.from_amount="{ item }"><span class="num text-error">−{{ cur(item.from_amount, item.from_currency) }}</span></template>
      <template #item.to_amount="{ item }"><span class="num text-success">+{{ cur(item.to_amount, item.to_currency) }}</span></template>
      <template #item.fx_diff_thb="{ item }">
        <span v-if="item.from_currency !== item.to_currency" class="num" :class="item.fx_diff_thb < 0 ? 'text-error' : item.fx_diff_thb > 0 ? 'text-success' : 'muted'">{{ signedThb(item.fx_diff_thb) }}</span>
      </template>
      <template #item.act="{ item }">
        <v-btn v-if="canManage && item.status === 'posted'" icon="mdi-cancel" variant="text" size="small" :title="$t('pay.void')" :aria-label="$t('pay.void')" @click="voidTransfer(item)" />
      </template>
    </ListTable>

    <!-- เพิ่ม/แก้บัญชี -->
    <FormDialog v-model="accDlg.show" :title="accDlg.edit ? $t('acc.edit') : $t('acc.add')" :fields="accFields" :initial="accInitial" :busy="accDlg.busy" @save="saveAcc">
      <template #field-opening_balance="{ form }">
        <MoneyInput v-model="form.opening_balance" :decimals="accCurrency(form) === 'LAK' ? 0 : 2" :label="$t('acc.opening')" :suffix="accCurrency(form)" :hint="$t('acc.openingHint')" persistent-hint />
      </template>
      <template #extra>
        <div v-if="accDlg.edit" class="text-caption muted">{{ accDlg.edit.code }} · {{ $t(`acc.${accDlg.edit.type}`) }} · {{ accDlg.edit.currency }} — {{ $t('acc.lockedHint') }}</div>
      </template>
    </FormDialog>

    <!-- รูป QR ของบัญชีธนาคาร -->
    <v-dialog v-model="qrDlg.show" max-width="460" :aria-label="$t('acc.qr')">
      <v-card v-if="qrDlg.acc">
        <v-card-title class="pt-5 px-6">{{ $t('acc.qr') }} · {{ qrDlg.acc.name }}</v-card-title>
        <v-card-text class="px-6">
          <div class="muted small mb-3">{{ [qrDlg.acc.bank_name, qrDlg.acc.account_no, qrDlg.acc.currency].filter(Boolean).join(' · ') }}</div>
          <div class="qr-box">
            <img v-if="qrDlg.acc.qr_image" :src="qrDlg.acc.qr_image" class="qr-img" :alt="$t('acc.qr')" />
            <div v-else class="muted small text-center">{{ $t('acc.qrNone') }}</div>
          </div>
          <div class="small muted mt-3">{{ $t('acc.qrHint') }}</div>
          <input ref="qrFile" type="file" accept="image/png,image/jpeg,image/webp" class="d-none" :aria-label="$t('acc.qrUpload')" @change="uploadQr" />
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-btn v-if="qrDlg.acc.qr_image" variant="text" color="error" prepend-icon="mdi-delete-outline" :disabled="qrDlg.busy" @click="removeQr">{{ $t('c.delete') }}</v-btn>
          <v-spacer />
          <v-btn variant="text" @click="qrDlg.show = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-upload" :loading="qrDlg.busy" @click="qrFile?.click()">{{ qrDlg.acc.qr_image ? $t('acc.qrReplace') : $t('acc.qrUpload') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- โอน / ฝาก / ถอน / แลกเงิน -->
    <v-dialog v-model="tf.show" max-width="640">
      <v-card v-if="tf.show">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('acc.transfer') }}</v-card-title>
        <v-card-text class="px-5">
          <v-row dense>
            <v-col cols="12" sm="6">
              <v-select v-model="tf.from_account_id" :items="active" :item-title="accLabel" item-value="id" :label="$t('acc.from') + ' *'"
                :hint="tfFrom ? $t('acc.available', { v: cur(tfFrom.balance, tfFrom.currency) }) : ''" persistent-hint />
            </v-col>
            <v-col cols="12" sm="6">
              <v-select v-model="tf.to_account_id" :items="toOptions" :item-title="accLabel" item-value="id" :label="$t('acc.to') + ' *'" :disabled="!tfFrom" />
            </v-col>
            <v-col cols="12" sm="6">
              <MoneyInput v-model="tf.from_amount" :decimals="tfFrom?.currency === 'LAK' ? 0 : 2" :label="(crossCur ? $t('acc.fromAmount') : $t('c.amount')) + ' *'" :suffix="tfFrom?.currency || ''"
                :error-messages="overBalance ? [$t('acc.available', { v: cur(tfFrom.balance, tfFrom.currency) })] : []" />
            </v-col>
            <v-col v-if="crossCur" cols="12" sm="6">
              <MoneyInput v-model="tf.to_amount" :decimals="tfTo.currency === 'LAK' ? 0 : 2" :label="$t('acc.toAmount') + ' *'" :suffix="tfTo.currency" />
            </v-col>
            <v-col cols="12" sm="6"><DateField v-model="tf.transfer_date" :label="$t('c.date')" /></v-col>
            <v-col cols="12"><v-text-field v-model="tf.note" :label="$t('c.note')" /></v-col>
          </v-row>
          <div v-if="tfKind" class="preview">
            <div class="font-weight-medium mb-1">{{ $t(`acc.kind_${tfKind}`) }}</div>
            <div v-if="!crossCur" class="muted">{{ $t('acc.sameCurrencyNote') }}</div>
            <template v-else>
              <div class="row"><span class="muted">{{ $t('acc.out') }} · {{ tfFrom.currency !== 'THB' ? rateLabel(tfFrom.currency, rateOf(tfFrom.currency)) : 'THB' }}</span><span class="num">≈ ฿{{ fromThb === null ? '–' : thb(fromThb) }}</span></div>
              <div class="row"><span class="muted">{{ $t('acc.in') }} · {{ tfTo.currency !== 'THB' ? rateLabel(tfTo.currency, rateOf(tfTo.currency)) : 'THB' }}</span><span class="num">≈ ฿{{ toThb === null ? '–' : thb(toThb) }}</span></div>
              <div class="row font-weight-medium"><span>{{ $t('acc.fxResult') }}</span><span class="num" :class="fxDiff < 0 ? 'text-error' : fxDiff > 0 ? 'text-success' : ''">{{ fxDiff === null ? '–' : signedThb(fxDiff) }}</span></div>
            </template>
          </div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer />
          <v-btn variant="text" :disabled="tf.busy" @click="tf.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="tf.busy" :disabled="!tfReady" @click="saveTransfer">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- รายการเดินบัญชี -->
    <v-dialog v-model="st.show" max-width="900" scrollable :persistent="false" class="dlg-view">
      <v-card v-if="st.show">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('acc.statement') }} · {{ st.account.name }} ({{ st.account.currency }})</v-card-title>
        <v-card-text class="px-5">
          <div class="d-flex ga-3 mb-3 flex-wrap">
            <DateField v-model="st.from" :label="$t('c.from')" style="max-width: 170px" hide-details @change="loadStatement" />
            <DateField v-model="st.to" :label="$t('c.to')" style="max-width: 170px" hide-details @change="loadStatement" />
          </div>
          <div v-if="st.data" class="st-sum mb-3">
            <div><div class="kpi-label">{{ $t('acc.opening') }}</div><div class="num">{{ cur(st.data.opening, st.account.currency) }}</div></div>
            <div><div class="kpi-label">{{ $t('acc.in') }}</div><div class="num text-success">+{{ cur(st.data.in_amount, st.account.currency) }}</div></div>
            <div><div class="kpi-label">{{ $t('acc.out') }}</div><div class="num text-error">−{{ cur(st.data.out_amount, st.account.currency) }}</div></div>
            <div><div class="kpi-label">{{ $t('acc.closing') }}</div><div class="num font-weight-bold">{{ cur(st.data.closing, st.account.currency) }}</div></div>
          </div>
          <v-table v-if="st.data" density="compact">
            <thead><tr><th>{{ $t('c.date') }}</th><th>{{ $t('c.type') }}</th><th>{{ $t('c.docNo') }}</th><th>{{ $t('c.by') }}</th><th class="num">{{ $t('acc.in') }}</th><th class="num">{{ $t('acc.out') }}</th><th class="num">{{ $t('acc.balance') }}</th></tr></thead>
            <tbody>
              <tr v-if="!st.data.rows.length"><td colspan="7" class="muted text-center py-4">{{ $t('acc.noRows') }}</td></tr>
              <tr v-for="r in st.data.rows" :key="r.id">
                <td class="text-no-wrap">{{ date(r.txn_date) }}</td>
                <td>{{ refText(r) }}</td>
                <td class="text-no-wrap">{{ r.ref_no }}</td>
                <td class="small">{{ r.user?.full_name }}</td>
                <td class="num text-success">{{ r.direction === 'in' ? cur(r.amount, r.currency) : '' }}</td>
                <td class="num text-error">{{ r.direction === 'out' ? cur(r.amount, r.currency) : '' }}</td>
                <td class="num font-weight-medium">{{ cur(r.balance, r.currency) }}</td>
              </tr>
            </tbody>
          </v-table>
        </v-card-text>
        <v-card-actions class="px-5 pb-4"><v-spacer /><v-btn variant="text" @click="st.show = false">{{ $t('c.close') }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: var(--sp-4); align-items: stretch; }
.acc-kpi { display: flex; flex-direction: column; gap: var(--sp-2); }
.acc-head { display: flex; align-items: center; gap: var(--sp-3); min-height: 36px; }
.acc-num { font-size: 22px; font-weight: 700; line-height: 1.3; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acc-foot { margin-top: auto; padding-top: var(--sp-2); border-top: 1px solid var(--c-border); }
.split { display: flex; flex-wrap: wrap; column-gap: var(--sp-3); color: var(--c-text-2, inherit); margin-top: 2px; }
.split span { white-space: nowrap; }
.acc-table tr.off td { opacity: 0.55; }
.preview { margin-top: var(--sp-3); padding: var(--sp-3); border: 1px solid var(--c-border); border-radius: var(--r-sm, 6px); display: grid; gap: 2px; }
.preview .row { display: flex; justify-content: space-between; gap: var(--sp-3); }
.qr-box { display: grid; place-items: center; min-height: 220px; padding: var(--sp-3); border: 1px dashed var(--c-border); border-radius: var(--r-sm); }
.qr-img { width: 240px; height: 240px; object-fit: contain; background: #fff; border-radius: var(--r-sm); padding: 6px; }
.st-sum { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--sp-3); }
/* ป้ายกับตัวเลขชิดซ้ายในกล่องเดียวกัน (.num ปกติชิดขวา → ป้ายกับตัวเลขไม่ตรงกัน) */
.st-sum > div { padding: var(--sp-2) var(--sp-3); border: 1px solid var(--c-border); border-radius: var(--r-md); min-width: 0; }
.st-sum .num { text-align: left; font-size: var(--fs-md, 15px); margin-top: 2px; }
@media (max-width: 600px) { .st-sum { grid-template-columns: repeat(2, 1fr); } }
</style>
