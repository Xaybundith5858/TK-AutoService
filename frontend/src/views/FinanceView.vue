<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { syncQuery } from '../utils/routeQuery';
import D from '../utils/decimal';
import { useApp } from '../stores/app';
import { thb, cur, date, today, monthStart, locName, rateLabel, lak, newRef } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import TabsBar from '../components/TabsBar.vue';
import ListTable from '../components/ListTable.vue';
import FormDialog from '../components/FormDialog.vue';
import FinanceAccounts from '../components/FinanceAccounts.vue';
import AccountSelect from '../components/AccountSelect.vue';
import DateField from '../components/DateField.vue';

const app = useApp();
const router = useRouter();
const { t, locale } = useI18n();
const canManage = app.can('finance.manage');
const tab = ref('entries');
const accRef = ref(null);
const from = ref(monthStart());
const to = ref(today());
const range = computed(() => ({ from: from.value, to: to.value }));
syncQuery({ tab: [tab, ['entries', 'accounts', 'cash', 'ar', 'ap', 'deposits']], from, to });

// ----- รายรับ-รายจ่าย -----
const categories = ref([]);
const kind = ref(null);
const entryTable = ref(null);
const entryParams = computed(() => ({ ...range.value, kind: kind.value }));
const entryHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'entry_date', title: t('c.date') }, { key: 'kind', title: t('c.type') },
  { key: 'category', title: t('fin.category'), sortable: false }, { key: 'note', title: t('c.note') }, { key: 'method', title: t('pay.method') },
  { key: 'amount_thb', title: 'THB', align: 'end' }, { key: 'lak_eq', title: 'LAK', align: 'end', sortable: false }, { key: 'act', title: '', sortable: false, align: 'end' },
]);
const lakEq = (e) => {
  if (e.currency === 'LAK') return lak(e.amount);
  const v = e.rate_lak ? D.refundIn(e.amount_thb, 'LAK', e.rate_lak) : null;
  return v === null ? '–' : lak(v);
};
const dlg = ref({ show: false, busy: false, kind: 'expense' });
const entryFields = computed(() => [
  { key: 'category_id', label: t('fin.category'), type: 'select', required: true, options: categories.value.filter((c) => c.kind === dlg.value.kind && c.is_active).map((c) => ({ value: c.id, title: locName(c, locale.value) })) },
  { key: 'entry_date', label: t('c.date'), type: 'date', required: true, default: today() },
  { key: 'currency', label: t('c.currency'), type: 'select', required: true, default: 'LAK', options: app.payable.map((c) => ({ value: c, title: c })), hint: t('fin.currencyHint'), cols: 4 },
  { key: 'amount', label: t('c.amount'), type: 'int', required: true, decimals: 2, cols: 4 },
  { key: 'method', label: t('pay.method'), type: 'select', required: true, default: 'cash', options: (app.meta?.methods || []).map((m) => ({ value: m, title: t(`method.${m}`) })), cols: 4 },
  { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 },
]);
// 1 ครั้งที่เปิดหน้าต่าง = 1 client_ref: กดซ้ำ/เน็ตหลุดแล้วส่งใหม่ server ไม่บันทึกซ้ำ (SEC-04)
async function saveEntry(form) {
  dlg.value.busy = true;
  try { await api.post('/finance/entries', { ...form, client_ref: dlg.value.ref, amount: form.currency === 'LAK' ? Number(form.amount) : String(form.amount) }); dlg.value.show = false; app.ok(); entryTable.value?.reload(); } catch (e) { app.fail(e); } finally { dlg.value.busy = false; }
}
async function voidEntry(e) {
  if (!(await app.confirm(t('pay.voidTitle', { n: e.number }), t('pay.voidText'), true))) return;
  try { await api.post(`/finance/entries/${e.id}/void`); app.ok(); entryTable.value.reload(); } catch (err) { app.fail(err); }
}

// ----- เงินเข้า-ออก -----
const summary = ref(null);
const cashHeaders = computed(() => [
  { key: 'txn_date', title: t('c.date') }, { key: 'source', title: t('c.type') }, { key: 'ref_no', title: t('c.docNo') },
  { key: 'account', title: t('acc.account'), sortable: false }, { key: 'amount', title: t('c.amount'), align: 'end' }, { key: 'amount_thb', title: 'THB', align: 'end' },
]);
async function loadSummary() {
  try { summary.value = await api.get('/finance/cash-summary', range.value); } catch (e) { app.fail(e); }
}

// ----- ลูกหนี้ / เจ้าหนี้ / มัดจำ -----
const ar = ref(null);
const ap = ref(null);
const dep = ref(null);
const arHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'customer_name', title: t('c.customer') }, { key: 'order_date', title: t('c.date') },
  { key: 'due_date', title: t('sale.dueDate') }, { key: 'total_thb', title: t('c.total'), align: 'end' }, { key: 'paid_thb', title: t('c.paid'), align: 'end' },
  { key: 'balance_thb', title: t('c.balance'), align: 'end' },
]);
const apHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'supplier_name', title: t('po.supplier') }, { key: 'order_date', title: t('c.date') },
  { key: 'received_amount', title: t('po.receivedValue'), align: 'end' }, { key: 'paid_amount', title: t('c.paid'), align: 'end' }, { key: 'balance', title: t('po.payable'), align: 'end' },
]);
const depHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'customer_name', title: t('c.customer') }, { key: 'order_date', title: t('c.date') },
  { key: 'total_thb', title: t('c.total'), align: 'end' }, { key: 'paid_thb', title: t('fin.depositHeld'), align: 'end' },
]);

// OD-3: ปิดขายติดหนี้ (D16) และไม่มียอดค้าง → ซ่อนแท็บลูกหนี้ · มียอดค้างเก่า → แสดงต่อจนเก็บครบ
const showAr = ref(!!app.settings.credit_enabled || tab.value === 'ar');
onMounted(async () => {
  if (!app.settings.credit_enabled) {
    try {
      const r = await api.get('/finance/receivables');
      showAr.value = (r.total_thb || 0) > 0;
    } catch { showAr.value = true; } // อ่านไม่ได้ → แสดงไว้ก่อน ดีกว่าซ่อนยอดค้าง
    if (!showAr.value && tab.value === 'ar') tab.value = 'entries';
  }
});
onMounted(async () => {
  try { categories.value = (await api.get('/finance-categories', { limit: 200 })).rows; } catch (e) { app.fail(e); }
});
watch([tab, range], () => { if (tab.value === 'cash') loadSummary(); }, { immediate: true });
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.finance')">
      <template v-if="canManage && tab === 'accounts'">
        <v-btn variant="outlined" prepend-icon="mdi-plus" @click="accRef?.openAcc()">{{ $t('acc.add') }}</v-btn>
        <v-btn variant="flat" color="primary" prepend-icon="mdi-swap-horizontal" @click="accRef?.openTransfer()">{{ $t('acc.transferShort') }}</v-btn>
      </template>
      <template v-if="canManage && tab === 'entries'">
        <v-btn variant="outlined" prepend-icon="mdi-plus" @click="dlg = { show: true, busy: false, kind: 'income', ref: newRef() }">{{ $t('fin.addIncome') }}</v-btn>
        <v-btn variant="flat" color="primary" prepend-icon="mdi-plus" @click="dlg = { show: true, busy: false, kind: 'expense', ref: newRef() }">{{ $t('fin.addExpense') }}</v-btn>
      </template>
    </PageHeader>

    <TabsBar
      v-model="tab" :label="$t('nav.finance')"
      :items="[{ value: 'entries', label: $t('fin.entries') }, { value: 'accounts', label: $t('acc.tab') }, { value: 'cash', label: $t('fin.cash') },
               ...(showAr ? [{ value: 'ar', label: $t('fin.receivables') }] : []), { value: 'ap', label: $t('fin.payables') }, { value: 'deposits', label: $t('fin.deposits') }]"
    />

    <div v-if="['entries', 'cash'].includes(tab)" class="d-flex ga-3 mb-4 flex-wrap">
      <DateField v-model="from" :label="$t('c.from')" style="max-width: 170px" />
      <DateField v-model="to" :label="$t('c.to')" style="max-width: 170px" />
    </div>

    <ListTable v-if="tab === 'entries'" ref="entryTable" endpoint="/finance/entries" :headers="entryHeaders" :params="entryParams" :active="kind ? [{ key: 'kind', label: `${$t('c.type')}: ${$t(`fin.${kind}`)}`, clear: () => (kind = null) }] : []" :searchable="false" :empty-text="$t('fin.noEntries')">
      <template #filters>
        <v-select v-model="kind" clearable :label="$t('c.type')" style="max-width: 200px" :items="['income', 'expense'].map((v) => ({ value: v, title: $t(`fin.${v}`) }))" />
      </template>
      <template #item.entry_date="{ item }">{{ date(item.entry_date) }}</template>
      <template #item.kind="{ item }"><v-chip :color="item.status === 'void' ? undefined : item.kind === 'income' ? 'success' : 'warning'">{{ item.status === 'void' ? $t('st.void') : $t(`fin.${item.kind}`) }}</v-chip></template>
      <template #item.category="{ item }">{{ locName(item.category, locale) }}</template>
      <template #item.method="{ item }">{{ $t(`method.${item.method}`) }}</template>
      <template #item.amount_thb="{ item }">
        <span class="num font-weight-medium" :class="{ 'muted text-decoration-line-through': item.status === 'void' }">{{ thb(item.amount_thb) }}</span>
        <div v-if="item.currency !== 'THB'" class="text-caption muted num">{{ cur(item.amount, item.currency) }}<span class="fx-rate"><span class="fx-sep"> · </span>{{ rateLabel(item.currency, item.exchange_rate) }}</span></div>
      </template>
      <!-- ยอดเทียบกีบ (ใช้ยื่นภาษี/บัญชีรัฐ กฎ E13): รายการกีบใช้ยอดจริง สกุลอื่นใช้เรต ณ วันที่เอกสาร -->
      <template #item.lak_eq="{ item }">
        <span class="num" :class="{ 'muted text-decoration-line-through': item.status === 'void' }">{{ lakEq(item) }}</span>
      </template>
      <template #item.act="{ item }">
        <v-btn v-if="canManage && item.status === 'posted'" icon="mdi-cancel" variant="text" size="small" :title="$t('pay.void')" :aria-label="$t('pay.void')" @click="voidEntry(item)" />
      </template>
    </ListTable>

    <FinanceAccounts v-else-if="tab === 'accounts'" ref="accRef" />

    <template v-else-if="tab === 'cash'">
      <div v-if="summary" class="kpis mb-4">
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.cashIn') }}</div><div class="kpi-value text-success">{{ thb(summary.in_thb) }}</div></div>
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.cashOut') }}</div><div class="kpi-value text-error">{{ thb(summary.out_thb) }}</div></div>
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.net') }}</div><div class="kpi-value">{{ thb(summary.net_thb) }}</div></div>
        <div class="card card-pad">
          <div class="kpi-label mb-1">{{ $t('fin.bySource') }}</div>
          <div v-if="!summary.by_source.length" class="muted">–</div>
          <div v-for="s in summary.by_source" :key="s.direction + s.source" class="d-flex justify-space-between text-caption">
            <span>{{ $t(`src.${s.source}`) }}</span><span class="num" :class="s.direction === 'in' ? 'text-success' : 'text-error'">{{ s.direction === 'in' ? '+' : '−' }}{{ thb(s.amount_thb) }}</span>
          </div>
        </div>
        <div class="card card-pad">
          <div class="kpi-label mb-1">{{ $t('fin.byMethod') }}</div>
          <div v-if="!summary.by_method.length" class="muted">–</div>
          <div v-for="s in summary.by_method" :key="s.method + s.currency" class="d-flex justify-space-between text-caption">
            <span>{{ $t(`method.${s.method}`) }} ({{ s.currency }})</span><span class="num">{{ cur(s.net_amount, s.currency) }}</span>
          </div>
        </div>
      </div>
      <!-- เงินแต่ละสกุลที่ถืออยู่: มูลค่าตอนรับ vs มูลค่าตามเรตวันนี้ = กำไร/ขาดทุนจากอัตราแลกเปลี่ยน (กฎ E8) -->
      <div v-if="summary?.by_currency?.length" class="card card-pad mb-4">
        <div class="d-flex align-center mb-2">
          <div class="kpi-label">{{ $t('fin.byCurrency') }}</div>
          <v-spacer />
          <span class="text-caption muted">{{ $t('fin.fxDiff') }}:</span>
          <span class="num font-weight-medium ml-1" :class="summary.fx_diff_thb < 0 ? 'text-error' : summary.fx_diff_thb > 0 ? 'text-success' : ''">{{ summary.fx_diff_thb > 0 ? '+' : '' }}{{ thb(summary.fx_diff_thb) }}</span>
          <template v-if="summary.exchange_fx_thb">
            <span class="text-caption muted ml-4">{{ $t('acc.exchangeFx') }}:</span>
            <span class="num font-weight-medium ml-1" :class="summary.exchange_fx_thb < 0 ? 'text-error' : 'text-success'">{{ summary.exchange_fx_thb > 0 ? '+' : '' }}{{ thb(summary.exchange_fx_thb) }}</span>
          </template>
        </div>
        <v-table density="compact">
              <thead><tr><th>{{ $t('c.currency') }}</th><th class="num">{{ $t('fin.netHeld') }}</th><th class="num">{{ $t('fin.bookedThb') }}</th><th class="num">{{ $t('fin.rateToday') }}</th><th class="num">{{ $t('fin.valueToday') }}</th><th class="num">{{ $t('fin.fxDiff') }}</th></tr></thead>
            <tbody>
              <tr v-for="x in summary.by_currency" :key="x.currency">
                <td>{{ x.currency }}</td>
                <td class="num">{{ cur(x.net_amount, x.currency) }}</td>
                <td class="num">{{ thb(x.booked_thb) }}</td>
                <td class="num muted">{{ x.currency === 'THB' ? '' : x.rate ? rateLabel(x.currency, x.rate) : $t('pos.noRateShort') }}</td>
                <td class="num">{{ thb(x.value_thb) }}</td>
                <td class="num" :class="x.fx_diff_thb < 0 ? 'text-error' : x.fx_diff_thb > 0 ? 'text-success' : 'muted'">{{ x.fx_diff_thb > 0 ? '+' : '' }}{{ thb(x.fx_diff_thb) }}</td>
              </tr>
            </tbody>
        </v-table>
      </div>
      <ListTable endpoint="/finance/cash" :headers="cashHeaders" :params="range" :searchable="false">
        <template #item.txn_date="{ item }">{{ date(item.txn_date) }}</template>
        <template #item.source="{ item }">{{ $t(`src.${item.source}`) }}</template>
        <template #item.account="{ item }"><v-icon :icon="item.method === 'cash' ? 'mdi-cash' : 'mdi-bank-outline'" size="16" class="mr-1" />{{ item.account?.name || $t(`method.${item.method}`) }}</template>
        <template #item.amount="{ item }"><span class="num">{{ item.currency === 'THB' ? '' : cur(item.amount, item.currency) }}</span></template>
        <template #item.amount_thb="{ item }"><span class="num font-weight-medium" :class="item.direction === 'in' ? 'text-success' : 'text-error'">{{ item.direction === 'in' ? '+' : '−' }}{{ thb(item.amount_thb) }}</span></template>
      </ListTable>
    </template>

    <template v-else-if="tab === 'ar'">
      <div v-if="ar" class="kpis mb-4">
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.receivables') }}</div><div class="kpi-value">{{ thb(ar.total_thb) }}</div></div>
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.overdue') }}</div><div class="kpi-value" :class="{ 'text-error': ar.overdue_thb > 0 }">{{ thb(ar.overdue_thb) }}</div></div>
      </div>
      <ListTable endpoint="/finance/receivables" :headers="arHeaders" clickable :empty-text="$t('fin.noReceivables')" @loaded="ar = $event" @row="(r) => router.push(`/orders/${r.id}`)">
        <template #item.customer_name="{ item }">{{ item.customer_name || $t('c.walkIn') }}</template>
        <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
        <template #item.due_date="{ item }"><span :class="{ 'text-error font-weight-medium': item.overdue }">{{ date(item.due_date) }}</span></template>
        <template #item.total_thb="{ item }"><span class="num">{{ thb(item.total_thb - item.returned_thb) }}</span></template>
        <template #item.paid_thb="{ item }"><span class="num">{{ thb(item.paid_thb) }}</span></template>
        <template #item.balance_thb="{ item }"><span class="num font-weight-medium">{{ thb(item.balance_thb) }}</span></template>
      </ListTable>
    </template>

    <template v-else-if="tab === 'ap'">
      <div v-if="ap" class="kpis mb-4">
        <div v-for="(v, c) in ap.totals" :key="c" class="card card-pad"><div class="kpi-label">{{ $t('fin.payables') }} ({{ c }})</div><div class="kpi-value">{{ cur(v, c) }}</div></div>
      </div>
      <ListTable endpoint="/finance/payables" :headers="apHeaders" clickable :empty-text="$t('fin.noPayables')" @loaded="ap = $event" @row="(r) => router.push(`/purchases/${r.id}`)">
        <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
        <template #item.received_amount="{ item }"><span class="num">{{ cur(item.received_amount, item.currency) }}</span></template>
        <template #item.paid_amount="{ item }"><span class="num">{{ cur(item.paid_amount, item.currency) }}</span></template>
        <template #item.balance="{ item }">
          <span class="num font-weight-medium">{{ cur(item.balance, item.currency) }}</span>
          <v-chip v-if="Number(item.balance) < 0" class="ml-2">{{ $t('po.advance') }}</v-chip>
        </template>
      </ListTable>
    </template>

    <template v-else>
      <div v-if="dep" class="kpis mb-4"><div class="card card-pad"><div class="kpi-label">{{ $t('fin.depositHeld') }}</div><div class="kpi-value">{{ thb(dep.total_thb) }}</div></div></div>
      <ListTable endpoint="/finance/deposits" :headers="depHeaders" clickable :empty-text="$t('fin.noDeposits')" @loaded="dep = $event" @row="(r) => router.push(`/orders/${r.id}`)">
        <template #item.customer_name="{ item }">{{ item.customer_name || $t('c.walkIn') }}</template>
        <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
        <template #item.total_thb="{ item }"><span class="num">{{ thb(item.total_thb) }}</span></template>
        <template #item.paid_thb="{ item }"><span class="num font-weight-medium">{{ thb(item.paid_thb) }}</span></template>
      </ListTable>
    </template>

    <FormDialog v-model="dlg.show" :title="dlg.kind === 'income' ? $t('fin.addIncome') : $t('fin.addExpense')" :fields="entryFields" :busy="dlg.busy" @save="saveEntry">
      <template #extra="{ form }"><AccountSelect v-model="form.account_id" :method="form.method" :currency="form.currency" class="mt-2" /></template>
    </FormDialog>
  </div>
</template>

<style scoped>
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--sp-3); align-items: start; }
/* การ์ดมือถือ: เรตขึ้นบรรทัดใหม่ ไม่เบียดเลขเอกสารจนตัดเป็น "EX-2026-" / "00006" */
@media (max-width: 600px) { .fx-rate { display: block; } .fx-sep { display: none; } }
</style>
