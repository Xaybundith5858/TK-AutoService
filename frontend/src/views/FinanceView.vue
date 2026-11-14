<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { lak, cur, date, today, monthStart, locName } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import FormDialog from '../components/FormDialog.vue';

const app = useApp();
const router = useRouter();
const { t, locale } = useI18n();
const canManage = app.can('finance.manage');
const tab = ref('entries');
const from = ref(monthStart());
const to = ref(today());
const range = computed(() => ({ from: from.value, to: to.value }));

// ----- รายรับ-รายจ่าย -----
const categories = ref([]);
const kind = ref(null);
const entryTable = ref(null);
const entryParams = computed(() => ({ ...range.value, kind: kind.value }));
const entryHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'entry_date', title: t('c.date') }, { key: 'kind', title: t('c.type') },
  { key: 'category', title: t('fin.category'), sortable: false }, { key: 'note', title: t('c.note') }, { key: 'method', title: t('pay.method') },
  { key: 'amount_lak', title: 'LAK', align: 'end' }, { key: 'act', title: '', sortable: false, align: 'end' },
]);
const dlg = ref({ show: false, busy: false, kind: 'expense' });
const entryFields = computed(() => [
  { key: 'category_id', label: t('fin.category'), type: 'select', required: true, options: categories.value.filter((c) => c.kind === dlg.value.kind && c.is_active).map((c) => ({ value: c.id, title: locName(c, locale.value) })) },
  { key: 'entry_date', label: t('c.date'), type: 'date', required: true, default: today() },
  { key: 'currency', label: t('c.currency'), type: 'select', required: true, default: 'LAK', options: (app.meta?.currencies || []).filter((c) => c === 'LAK' || app.rates[c]).map((c) => ({ value: c, title: c })) },
  { key: 'amount', label: t('c.amount'), type: 'int', required: true, decimals: 2 },
  { key: 'method', label: t('pay.method'), type: 'select', required: true, default: 'cash', options: (app.meta?.methods || []).map((m) => ({ value: m, title: t(`method.${m}`) })) },
  { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 },
]);
async function saveEntry(form) {
  dlg.value.busy = true;
  try { await api.post('/finance/entries', { ...form, amount: form.currency === 'LAK' ? Number(form.amount) : String(form.amount) }); dlg.value.show = false; app.ok(); entryTable.value?.reload(); } catch (e) { app.fail(e); } finally { dlg.value.busy = false; }
}
async function voidEntry(e) {
  if (!(await app.confirm(t('pay.voidTitle', { n: e.number }), t('pay.voidText'), true))) return;
  try { await api.post(`/finance/entries/${e.id}/void`); app.ok(); entryTable.value.reload(); } catch (err) { app.fail(err); }
}

// ----- เงินเข้า-ออก -----
const summary = ref(null);
const cashHeaders = computed(() => [
  { key: 'txn_date', title: t('c.date') }, { key: 'source', title: t('c.type') }, { key: 'ref_no', title: t('c.docNo') },
  { key: 'method', title: t('pay.method') }, { key: 'amount', title: t('c.amount'), align: 'end' }, { key: 'amount_lak', title: 'LAK', align: 'end' },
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
  { key: 'due_date', title: t('sale.dueDate') }, { key: 'total_lak', title: t('c.total'), align: 'end' }, { key: 'paid_lak', title: t('c.paid'), align: 'end' },
  { key: 'balance_lak', title: t('c.balance'), align: 'end' },
]);
const apHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'supplier_name', title: t('po.supplier') }, { key: 'order_date', title: t('c.date') },
  { key: 'received_amount', title: t('po.receivedValue'), align: 'end' }, { key: 'paid_amount', title: t('c.paid'), align: 'end' }, { key: 'balance', title: t('po.payable'), align: 'end' },
]);
const depHeaders = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'customer_name', title: t('c.customer') }, { key: 'order_date', title: t('c.date') },
  { key: 'total_lak', title: t('c.total'), align: 'end' }, { key: 'paid_lak', title: t('fin.depositHeld'), align: 'end' },
]);

onMounted(async () => {
  try { categories.value = (await api.get('/finance-categories', { limit: 200 })).rows; } catch (e) { app.fail(e); }
});
watch([tab, range], () => { if (tab.value === 'cash') loadSummary(); }, { immediate: true });
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.finance')">
      <template v-if="canManage && tab === 'entries'">
        <v-btn variant="outlined" prepend-icon="mdi-plus" @click="dlg = { show: true, busy: false, kind: 'income' }">{{ $t('fin.addIncome') }}</v-btn>
        <v-btn variant="flat" color="primary" prepend-icon="mdi-plus" @click="dlg = { show: true, busy: false, kind: 'expense' }">{{ $t('fin.addExpense') }}</v-btn>
      </template>
    </PageHeader>

    <v-tabs v-model="tab" class="mb-4" show-arrows>
      <v-tab value="entries">{{ $t('fin.entries') }}</v-tab>
      <v-tab value="cash">{{ $t('fin.cash') }}</v-tab>
      <v-tab value="ar">{{ $t('fin.receivables') }}</v-tab>
      <v-tab value="ap">{{ $t('fin.payables') }}</v-tab>
      <v-tab value="deposits">{{ $t('fin.deposits') }}</v-tab>
    </v-tabs>

    <div v-if="['entries', 'cash'].includes(tab)" class="d-flex ga-3 mb-4 flex-wrap">
      <v-text-field v-model="from" type="date" :label="$t('c.from')" style="max-width: 170px" />
      <v-text-field v-model="to" type="date" :label="$t('c.to')" style="max-width: 170px" />
    </div>

    <ListTable v-if="tab === 'entries'" ref="entryTable" endpoint="/finance/entries" :headers="entryHeaders" :params="entryParams" :searchable="false" :empty-text="$t('fin.noEntries')">
      <template #filters>
        <v-select v-model="kind" clearable :label="$t('c.type')" style="max-width: 200px" :items="['income', 'expense'].map((v) => ({ value: v, title: $t(`fin.${v}`) }))" />
      </template>
      <template #item.entry_date="{ item }">{{ date(item.entry_date) }}</template>
      <template #item.kind="{ item }"><v-chip :color="item.status === 'void' ? undefined : item.kind === 'income' ? 'success' : 'warning'">{{ item.status === 'void' ? $t('st.void') : $t(`fin.${item.kind}`) }}</v-chip></template>
      <template #item.category="{ item }">{{ locName(item.category, locale) }}</template>
      <template #item.method="{ item }">{{ $t(`method.${item.method}`) }}</template>
      <template #item.amount_lak="{ item }">
        <span class="num font-weight-medium" :class="{ 'muted text-decoration-line-through': item.status === 'void' }">{{ lak(item.amount_lak) }}</span>
        <div v-if="item.currency !== 'LAK'" class="text-caption muted num">{{ cur(item.amount, item.currency) }}</div>
      </template>
      <template #item.act="{ item }">
        <v-btn v-if="canManage && item.status === 'posted'" icon="mdi-cancel" variant="text" size="small" :title="$t('pay.void')" :aria-label="$t('pay.void')" @click="voidEntry(item)" />
      </template>
    </ListTable>

    <template v-else-if="tab === 'cash'">
      <div v-if="summary" class="kpis mb-4">
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.cashIn') }}</div><div class="kpi-value text-success">{{ lak(summary.in_lak) }}</div></div>
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.cashOut') }}</div><div class="kpi-value text-error">{{ lak(summary.out_lak) }}</div></div>
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.net') }}</div><div class="kpi-value">{{ lak(summary.net_lak) }}</div></div>
        <div class="card card-pad">
          <div class="kpi-label mb-1">{{ $t('fin.bySource') }}</div>
          <div v-if="!summary.by_source.length" class="muted">–</div>
          <div v-for="s in summary.by_source" :key="s.direction + s.source" class="d-flex justify-space-between text-caption">
            <span>{{ $t(`src.${s.source}`) }}</span><span class="num" :class="s.direction === 'in' ? 'text-success' : 'text-error'">{{ s.direction === 'in' ? '+' : '−' }}{{ lak(s.amount_lak) }}</span>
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
      <ListTable endpoint="/finance/cash" :headers="cashHeaders" :params="range" :searchable="false">
        <template #item.txn_date="{ item }">{{ date(item.txn_date) }}</template>
        <template #item.source="{ item }">{{ $t(`src.${item.source}`) }}</template>
        <template #item.method="{ item }">{{ $t(`method.${item.method}`) }}</template>
        <template #item.amount="{ item }"><span class="num">{{ item.currency === 'LAK' ? '' : cur(item.amount, item.currency) }}</span></template>
        <template #item.amount_lak="{ item }"><span class="num font-weight-medium" :class="item.direction === 'in' ? 'text-success' : 'text-error'">{{ item.direction === 'in' ? '+' : '−' }}{{ lak(item.amount_lak) }}</span></template>
      </ListTable>
    </template>

    <template v-else-if="tab === 'ar'">
      <div v-if="ar" class="kpis mb-4">
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.receivables') }}</div><div class="kpi-value">{{ lak(ar.total_lak) }}</div></div>
        <div class="card card-pad"><div class="kpi-label">{{ $t('fin.overdue') }}</div><div class="kpi-value" :class="{ 'text-error': ar.overdue_lak > 0 }">{{ lak(ar.overdue_lak) }}</div></div>
      </div>
      <ListTable endpoint="/finance/receivables" :headers="arHeaders" clickable :empty-text="$t('fin.noReceivables')" @loaded="ar = $event" @row="(r) => router.push(`/orders/${r.id}`)">
        <template #item.customer_name="{ item }">{{ item.customer_name || $t('c.walkIn') }}</template>
        <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
        <template #item.due_date="{ item }"><span :class="{ 'text-error font-weight-medium': item.overdue }">{{ date(item.due_date) }}</span></template>
        <template #item.total_lak="{ item }"><span class="num">{{ lak(item.total_lak - item.returned_lak) }}</span></template>
        <template #item.paid_lak="{ item }"><span class="num">{{ lak(item.paid_lak) }}</span></template>
        <template #item.balance_lak="{ item }"><span class="num font-weight-medium">{{ lak(item.balance_lak) }}</span></template>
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
      <div v-if="dep" class="kpis mb-4"><div class="card card-pad"><div class="kpi-label">{{ $t('fin.depositHeld') }}</div><div class="kpi-value">{{ lak(dep.total_lak) }}</div></div></div>
      <ListTable endpoint="/finance/deposits" :headers="depHeaders" clickable :empty-text="$t('fin.noDeposits')" @loaded="dep = $event" @row="(r) => router.push(`/orders/${r.id}`)">
        <template #item.customer_name="{ item }">{{ item.customer_name || $t('c.walkIn') }}</template>
        <template #item.order_date="{ item }">{{ date(item.order_date) }}</template>
        <template #item.total_lak="{ item }"><span class="num">{{ lak(item.total_lak) }}</span></template>
        <template #item.paid_lak="{ item }"><span class="num font-weight-medium">{{ lak(item.paid_lak) }}</span></template>
      </ListTable>
    </template>

    <FormDialog v-model="dlg.show" :title="dlg.kind === 'income' ? $t('fin.addIncome') : $t('fin.addExpense')" :fields="entryFields" :busy="dlg.busy" @save="saveEntry" />
  </div>
</template>

<style scoped>
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--sp-3); align-items: start; }
</style>
