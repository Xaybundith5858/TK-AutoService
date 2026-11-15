<script setup>
import Decimal from '../utils/decimal';
import { ref, computed, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { lak, cur, date, fromLocalInput } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';
import MoneyInput from '../components/MoneyInput.vue';
import PaymentLines from '../components/PaymentLines.vue';
import PrintDoc from '../components/PrintDoc.vue';

const props = defineProps({ id: { type: [String, Number], required: true } });
const app = useApp();
const router = useRouter();
const route = useRoute();
const { t } = useI18n();

const o = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);

async function load() {
  loading.value = true; error.value = '';
  try { o.value = await api.get(`/sales-orders/${props.id}`); } catch (e) { error.value = e.message; } finally { loading.value = false; }
}
onMounted(async () => {
  await load();
  // มาจากหน้า POS: เปิดใบเสร็จของการรับเงินล่าสุดให้พิมพ์ทันที
  if (route.query.print === 'receipt' && o.value) {
    const p = [...(o.value.payments || [])].reverse().find((x) => x.status === 'posted' && x.type === 'payment');
    if (p) printDoc('sale', p);
    // ล้าง ?print ออกจาก URL โดยไม่ navigate (router.replace จะสร้างหน้าใหม่และปิดหน้าพิมพ์)
    window.history.replaceState(window.history.state, '', route.path);
  }
});

const active = computed(() => o.value && o.value.status !== 'cancelled');
const lastPayment = computed(() => [...(o.value?.payments || [])].reverse().find((x) => x.status === 'posted' && x.type === 'payment'));
const canDeliver = computed(() => app.can('sales.manage') && ['open', 'partial'].includes(o.value?.status));
const canPay = computed(() => app.can('sales.pay') && active.value && o.value.balance_lak > 0);
const canReturn = computed(() => app.can('sales.manage') && active.value && o.value.items.some((i) => i.delivered_qty - i.returned_qty > 0));
const canCancel = computed(() => app.can('sales.manage') && o.value?.status === 'open');
const canJob = computed(() => app.can('jobs.manage') && active.value);
const showCost = computed(() => o.value?.items?.[0]?.cost_lak !== undefined);
const methods = computed(() => (app.meta?.methods || []).map((m) => ({ value: m, title: t(`method.${m}`) })));

async function run(fn, done) {
  busy.value = true;
  try { const r = await fn(); app.ok(); done?.(r); await load(); } catch (e) {
    if (e.code === 'CREDIT_LIMIT_EXCEEDED' && app.can('sales.approve_credit')) return e;
    app.fail(e);
  } finally { busy.value = false; }
  return null;
}

// ----- ส่งสินค้า -----
const dlv = ref({ show: false, lines: [], payments: [] });
function openDeliver() {
  dlv.value = {
    show: true, payments: [],
    lines: o.value.items.filter((i) => i.delivered_qty < i.qty).map((i) => ({ id: i.id, description: i.description, left: i.qty - i.delivered_qty, qty: i.qty - i.delivered_qty })),
  };
}
async function doDeliver(approve = false) {
  const body = {
    items: dlv.value.lines.filter((l) => l.qty > 0).map((l) => ({ order_item_id: l.id, qty: l.qty })),
    payments: dlv.value.payments.filter((l) => l.amount), approve_credit: approve,
  };
  const e = await run(() => api.post(`/sales-orders/${props.id}/deliver`, body), () => { dlv.value.show = false; });
  if (e && !approve) {
    const d = e.details || {};
    if (await app.confirm(t('sale.creditOverTitle'), t('sale.creditOverText', { a: lak(d.exposure), b: lak(d.credit_limit) }))) await doDeliver(true);
  } else if (e) app.fail(e);
}

// ----- รับชำระ -----
const pay = ref({ show: false, lines: [] });
const openPay = () => { pay.value = { show: true, lines: [{ method: 'cash', currency: 'LAK', amount: o.value.balance_lak }] }; };
const doPay = () => run(() => api.post(`/sales-orders/${props.id}/pay`, { lines: pay.value.lines.filter((l) => l.amount) }), () => { pay.value.show = false; });

// ----- คืนสินค้า -----
const ret = ref({ show: false, lines: [], refund_method: 'cash', note: '' });
function openReturn() {
  ret.value = {
    show: true, refund_method: 'cash', note: '',
    lines: o.value.items.filter((i) => i.delivered_qty - i.returned_qty > 0)
      .map((i) => ({ id: i.id, description: i.description, isProduct: i.item_type === 'product', max: i.delivered_qty - i.returned_qty, qty: 0, restock: true, unit: Math.round(i.net_total_lak / i.qty) })),
  };
}
const retTotal = computed(() => ret.value.lines.reduce((a, l) => a + (l.qty || 0) * l.unit, 0));
const retRefund = computed(() => Math.max(retTotal.value - (o.value?.balance_lak || 0), 0));
const doReturn = () => run(() => api.post(`/sales-orders/${props.id}/return`, {
  items: ret.value.lines.filter((l) => l.qty > 0).map((l) => ({ order_item_id: l.id, qty: l.qty, restock: l.restock })),
  refund_method: ret.value.refund_method, note: ret.value.note || null,
}), () => { ret.value.show = false; });

// ----- ยกเลิก -----
const cancel = ref({ show: false, refund_method: 'cash', reason: '' });
const doCancel = () => run(() => api.post(`/sales-orders/${props.id}/cancel`, { refund_method: o.value.paid_lak > 0 ? cancel.value.refund_method : undefined, reason: cancel.value.reason }), () => { cancel.value.show = false; });

async function voidPayment(p) {
  if (!(await app.confirm(t('pay.voidTitle', { n: p.number }), t('pay.voidText'), true))) return;
  await run(() => api.post(`/payments/${p.id}/void`));
}

// ----- สร้างใบงาน -----
const job = ref({ show: false, scheduled_at: '', technician_ids: [], technicians: [] });
async function openJob() {
  try { job.value = { show: true, scheduled_at: '', technician_ids: [], technicians: await api.get('/staff', { role: 'technician' }) }; } catch (e) { app.fail(e); }
}
async function doJob() {
  busy.value = true;
  try {
    const r = await api.post('/jobs', { order_id: Number(props.id), scheduled_at: fromLocalInput(job.value.scheduled_at), technician_ids: job.value.technician_ids });
    router.push(`/jobs/${r.id}`);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ----- พิมพ์ -----
const print = ref({ show: false, doc: null });
const party = computed(() => ({
  label: t('c.customer'), name: o.value.customer?.name || t('c.walkIn'),
  lines: [o.value.customer?.address, o.value.customer?.phone, o.value.customer?.tax_id && `${t('doc.taxId')}: ${o.value.customer.tax_id}`,
    o.value.vehicle && [o.value.vehicle.brand, o.value.vehicle.model, o.value.vehicle.plate].filter(Boolean).join(' ')],
}));
const itemCols = () => [
  { key: 'no', title: '#', align: 'c' }, { key: 'description', title: t('c.item') }, { key: 'qty', title: t('c.qty'), align: 'r' },
  { key: 'price', title: t('c.unitPrice'), align: 'r' }, { key: 'discount', title: t('c.discount'), align: 'r' }, { key: 'total', title: t('c.total'), align: 'r' },
];
// รายการที่ตั้งราคาเป็นบาท: แสดงราคาบาทต่อหน่วยไว้ในชื่อ (ราคา LAK = บาท × เรตวันที่ขาย)
const fxNote = (i) => (i.fx_currency ? ` · ${cur(i.fx_unit_price, i.fx_currency)} × ${lak(i.fx_rate)}` : '');
const itemRows = () => o.value.items.map((i, k) => ({ no: k + 1, description: i.description + fxNote(i), qty: i.qty, price: lak(i.unit_price_lak), discount: i.discount_lak ? lak(i.discount_lak) : '', total: lak(i.line_total_lak) }));
const totalRows = () => [
  ...(o.value.discount_lak ? [[t('c.subtotal'), lak(o.value.subtotal_lak)], [t('c.discount'), `-${lak(o.value.discount_lak)}`]] : []),
  [t('c.grandTotal'), `${lak(o.value.total_lak)} LAK`, true],
  ...(o.value.vat_lak ? [[t('sale.vatIncluded', { r: app.settings.vat_rate }), lak(o.value.vat_lak)]] : []),
];
function printDoc(kind, x) {
  const base = { party: party.value, note: o.value.note || '' };
  const meta = [[t('c.date'), date(o.value.order_date)], [t('doc.refOrder'), o.value.number], [t('sale.salesperson'), o.value.salesperson?.full_name]];
  let doc;
  if (kind === 'order' || kind === 'tax') {
    doc = {
      ...base, title: t(kind === 'tax' ? 'doc.taxInvoice' : 'doc.salesOrder'), number: kind === 'tax' ? o.value.tax_invoice_no : o.value.number,
      meta: [[t('c.date'), date(o.value.order_date)], kind === 'tax' ? [t('doc.refOrder'), o.value.number] : [t('sale.term'), t(`term.${o.value.payment_term}`)],
        [t('sale.dueDate'), o.value.due_date && date(o.value.due_date)], [t('sale.salesperson'), o.value.salesperson?.full_name]],
      columns: itemCols(), rows: itemRows(),
      totals: [...totalRows(), [t('c.paid'), lak(o.value.paid_lak)], [t('c.balance'), lak(o.value.balance_lak)]],
      signatures: [t('doc.signCustomer'), t('doc.signSeller')],
    };
  } else if (kind === 'delivery') {
    const byId = Object.fromEntries(o.value.items.map((i) => [i.id, i]));
    doc = {
      ...base, title: t('doc.deliveryNote'), number: x.number, meta: [[t('c.date'), date(x.delivery_date)], [t('doc.refOrder'), o.value.number]],
      columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'description', title: t('c.item') }, { key: 'qty', title: t('c.qty'), align: 'r' }],
      rows: x.items.map((i, k) => ({ no: k + 1, description: byId[i.order_item_id]?.description, qty: i.qty })), totals: [],
      signatures: [t('doc.signReceiver'), t('doc.signSender')],
    };
  } else if (kind === 'sale') {
    // ใบเสร็จขายหน้าร้าน: รายการสินค้า + ยอดรับเงิน/เงินทอน ของการรับเงินครั้งนี้
    const pos = x.lines.filter((l) => Number(l.amount) > 0);
    const outs = x.lines.filter((l) => Number(l.amount) < 0);
    const fx = [...new Map(x.lines.filter((l) => l.currency !== 'LAK').map((l) => [l.currency, l.exchange_rate])).entries()];
    doc = {
      ...base, title: t('doc.receipt'), number: x.number,
      meta: [[t('c.date'), date(x.pay_date)], [t('doc.refOrder'), o.value.number], [t('doc.cashier'), x.user?.full_name]],
      columns: itemCols(), rows: itemRows(),
      totals: [
        ...totalRows(),
        ...fx.map(([c, r]) => [`= ${c} (1 ${c} = ${lak(r)})`, cur(Decimal.fromLakUp(o.value.total_lak, r), c)]),
        ...pos.map((l) => [`${t('pay.received')} · ${t(`method.${l.method}`)}`, l.currency === 'LAK' ? cur(l.amount, 'LAK') : `${cur(l.amount, l.currency)} = ${lak(l.amount_lak)}`]),
        ...outs.map((l) => [t('pay.change'), cur(Math.abs(Number(l.amount)), l.currency)]),
        ...(x.rounding_lak ? [[t('pay.rounding'), lak(x.rounding_lak)]] : []),
        ...(o.value.balance_lak ? [[t('c.balance'), lak(o.value.balance_lak)]] : []),
      ],
      signatures: [t('doc.signCustomer'), t('doc.cashier')],
    };
  } else if (kind === 'payment') {
    doc = {
      ...base, title: t({ deposit: 'doc.depositReceipt', payment: 'doc.receipt', refund: 'doc.refund' }[x.type]), number: x.number,
      meta: [[t('c.date'), date(x.pay_date)], [t('doc.refOrder'), o.value.number], [t('doc.cashier'), x.user?.full_name]],
      columns: [{ key: 'method', title: t('pay.method') }, { key: 'amount', title: t('c.amount'), align: 'r' }, { key: 'rate', title: t('pay.rate'), align: 'r' }, { key: 'lak', title: 'LAK', align: 'r' }],
      rows: x.lines.map((l) => ({
        method: Number(l.amount) < 0 && x.type !== 'refund' ? t('pay.change') : t(`method.${l.method}`), amount: cur(l.amount, l.currency),
        rate: l.currency === 'LAK' ? '' : lak(l.exchange_rate), lak: lak(l.amount_lak),
      })),
      totals: [[t(x.type === 'refund' ? 'doc.refunded' : 'doc.receivedTotal'), `${lak(x.total_lak)} LAK`, true], ...(x.rounding_lak ? [[t('pay.rounding'), lak(x.rounding_lak)]] : []), [t('doc.billTotal'), lak(o.value.total_lak)], [t('c.balance'), lak(o.value.balance_lak)]],
      signatures: [t('doc.signCustomer'), t('doc.cashier')],
    };
  } else {
    const byId = Object.fromEntries(o.value.items.map((i) => [i.id, i]));
    doc = {
      ...base, title: t('doc.returnNote'), number: x.number, meta,
      columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'description', title: t('c.item') }, { key: 'qty', title: t('c.qty'), align: 'r' }, { key: 'total', title: t('c.amount'), align: 'r' }],
      rows: x.items.map((i, k) => ({ no: k + 1, description: byId[i.order_item_id]?.description, qty: i.qty, total: lak(i.amount_lak) })),
      totals: [[t('doc.returnTotal'), `${lak(x.total_lak)} LAK`, true], [t('doc.refunded'), lak(x.refund_lak)]],
      signatures: [t('doc.signCustomer'), t('doc.signSeller')],
    };
  }
  print.value = { show: true, doc };
}
const doPrint = () => window.print();
</script>

<template>
  <div class="page">
    <v-progress-linear v-if="loading && !o" indeterminate color="primary" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <template v-if="o">
      <PageHeader :title="o.number" back="/orders">
        <template #subtitle>
          <StatusChip :status="o.status" /> <span>{{ date(o.order_date) }}</span> <span>· {{ $t(`channel.${o.channel}`) }}</span> <span>· {{ $t(`term.${o.payment_term}`) }}</span>
        </template>
        <v-menu>
          <template #activator="{ props: mp }"><v-btn v-bind="mp" variant="outlined" prepend-icon="mdi-printer-outline">{{ $t('c.print') }}</v-btn></template>
          <v-list density="compact">
            <v-list-item :title="$t('doc.salesOrder')" @click="printDoc('order')" />
            <v-list-item v-if="lastPayment" :title="$t('doc.saleReceipt')" @click="printDoc('sale', lastPayment)" />
            <v-list-item v-if="o.tax_invoice_no" :title="$t('doc.taxInvoice')" @click="printDoc('tax')" />
          </v-list>
        </v-menu>
        <v-btn v-if="canJob" variant="outlined" prepend-icon="mdi-wrench-outline" @click="openJob">{{ $t('job.create') }}</v-btn>
        <v-btn v-if="canReturn" variant="outlined" @click="openReturn">{{ $t('sale.return') }}</v-btn>
        <v-btn v-if="canCancel" variant="outlined" color="error" @click="cancel.show = true">{{ $t('sale.cancelOrder') }}</v-btn>
        <v-btn v-if="canPay" :variant="canDeliver ? 'outlined' : 'flat'" color="primary" prepend-icon="mdi-cash" @click="openPay">{{ $t('pay.title') }}</v-btn>
        <v-btn variant="flat" v-if="canDeliver" color="primary" prepend-icon="mdi-truck-check-outline" @click="openDeliver">{{ $t('sale.deliver') }}</v-btn>
      </PageHeader>

      <div class="layout">
        <div class="d-flex flex-column ga-4">
          <div class="card">
            <v-table>
              <thead>
                <tr>
                  <th>{{ $t('c.item') }}</th><th class="num">{{ $t('c.qty') }}</th><th class="num">{{ $t('sale.delivered') }}</th>
                  <th class="num">{{ $t('c.unitPrice') }}</th><th class="num">{{ $t('c.discount') }}</th><th class="num">{{ $t('c.total') }}</th>
                  <th v-if="showCost" class="num">{{ $t('c.cost') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="i in o.items" :key="i.id">
                  <td><div class="font-weight-medium">{{ i.description }}</div><div class="small muted">{{ i.product?.sku || $t('c.service') }}</div></td>
                  <td class="num">{{ i.qty }}</td>
                  <td class="num">{{ i.delivered_qty }}<span v-if="i.returned_qty" class="text-warning"> (−{{ i.returned_qty }})</span></td>
                  <td class="num">{{ lak(i.unit_price_lak) }}</td>
                  <td class="num">{{ i.discount_lak ? lak(i.discount_lak) : '' }}</td>
                  <td class="num font-weight-medium">{{ lak(i.line_total_lak) }}</td>
                  <td v-if="showCost" class="num muted">{{ lak(i.cost_lak) }}</td>
                </tr>
              </tbody>
            </v-table>
          </div>

          <div v-if="o.payments.length" class="card">
            <div class="card-pad section-title mb-0">{{ $t('pay.history') }}</div>
            <v-table>
              <thead><tr><th>{{ $t('c.docNo') }}</th><th>{{ $t('c.date') }}</th><th>{{ $t('c.type') }}</th><th>{{ $t('pay.method') }}</th><th class="num">LAK</th><th /></tr></thead>
              <tbody>
                <tr v-for="p in o.payments" :key="p.id" :class="{ voided: p.status === 'void' }">
                  <td>{{ p.number }}</td><td>{{ date(p.pay_date) }}</td>
                  <td><StatusChip :status="p.status === 'void' ? 'void' : p.type" /></td>
                  <td class="small">{{ p.lines.filter((l) => Number(l.amount) > 0 || p.type === 'refund').map((l) => `${$t(`method.${l.method}`)} ${cur(Math.abs(l.amount), l.currency)}`).join(', ') }}</td>
                  <td class="num font-weight-medium">{{ p.type === 'refund' ? '−' : '' }}{{ lak(p.total_lak) }}</td>
                  <td class="text-right" style="white-space: nowrap">
                    <v-btn icon="mdi-printer-outline" variant="text" size="small" :aria-label="$t('c.print')" @click="printDoc('payment', p)" />
                    <v-btn v-if="p.status === 'posted' && p.type !== 'refund' && app.can('finance.manage')" icon="mdi-cancel" variant="text" size="small" :aria-label="$t('pay.void')" :title="$t('pay.void')" @click="voidPayment(p)" />
                  </td>
                </tr>
              </tbody>
            </v-table>
          </div>

          <div v-if="o.deliveries.length || o.returns.length" class="card card-pad">
            <div class="section-title">{{ $t('sale.docs') }}</div>
            <div v-for="d in o.deliveries" :key="`d${d.id}`" class="doc-row">
              <v-icon icon="mdi-truck-check-outline" size="18" class="muted" /> <span>{{ $t('doc.deliveryNote') }} {{ d.number }}</span> <span class="muted">{{ date(d.delivery_date) }}</span>
              <v-spacer /><v-btn icon="mdi-printer-outline" variant="text" size="small" :aria-label="$t('c.print')" @click="printDoc('delivery', d)" />
            </div>
            <div v-for="r in o.returns" :key="`r${r.id}`" class="doc-row">
              <v-icon icon="mdi-keyboard-return" size="18" class="muted" /> <span>{{ $t('doc.returnNote') }} {{ r.number }}</span> <span class="muted">{{ date(r.return_date) }} · {{ lak(r.total_lak) }} LAK</span>
              <v-spacer /><v-btn icon="mdi-printer-outline" variant="text" size="small" :aria-label="$t('c.print')" @click="printDoc('return', r)" />
            </div>
          </div>
        </div>

        <div class="d-flex flex-column ga-4">
          <div class="card card-pad">
            <div class="sum-row"><span class="muted">{{ $t('c.subtotal') }}</span><span class="num">{{ lak(o.subtotal_lak) }}</span></div>
            <div v-if="o.discount_lak" class="sum-row"><span class="muted">{{ $t('c.discount') }}</span><span class="num">−{{ lak(o.discount_lak) }}</span></div>
            <div class="sum-row total"><span>{{ $t('c.grandTotal') }}</span><span class="num">{{ lak(o.total_lak) }}</span></div>
            <div v-if="o.vat_lak" class="sum-row small muted"><span>{{ $t('sale.vatIncluded', { r: app.settings.vat_rate }) }}</span><span class="num">{{ lak(o.vat_lak) }}</span></div>
            <div v-if="o.returned_lak" class="sum-row"><span class="muted">{{ $t('sale.returned') }}</span><span class="num">−{{ lak(o.returned_lak) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('c.paid') }}</span><span class="num">{{ lak(o.paid_lak) }}</span></div>
            <div class="sum-row balance" :class="{ due: o.balance_lak > 0 && active }"><span>{{ $t('c.balance') }}</span><span class="num">{{ active ? lak(o.balance_lak) : '–' }}</span></div>
          </div>

          <div class="card card-pad">
            <dl class="dl">
              <dt>{{ $t('c.customer') }}</dt><dd>{{ o.customer?.name || $t('c.walkIn') }}<span v-if="o.customer?.phone" class="muted"> · {{ o.customer.phone }}</span></dd>
              <template v-if="o.vehicle"><dt>{{ $t('c.vehicle') }}</dt><dd>{{ [o.vehicle.brand, o.vehicle.model, o.vehicle.plate].filter(Boolean).join(' ') }}</dd></template>
              <dt>{{ $t('sale.salesperson') }}</dt><dd>{{ o.salesperson?.full_name }}</dd>
              <template v-if="o.due_date"><dt>{{ $t('sale.dueDate') }}</dt><dd>{{ date(o.due_date) }}</dd></template>
              <template v-if="o.tax_invoice_no"><dt>{{ $t('doc.taxInvoice') }}</dt><dd>{{ o.tax_invoice_no }}</dd></template>
              <template v-if="o.note"><dt>{{ $t('c.note') }}</dt><dd>{{ o.note }}</dd></template>
            </dl>
            <div v-for="j in o.jobs" :key="j.id" class="doc-row mt-2">
              <v-icon icon="mdi-wrench-outline" size="18" class="muted" /><router-link :to="`/jobs/${j.id}`">{{ j.number }}</router-link><StatusChip :status="j.status" />
            </div>
          </div>

          <div v-if="o.installments.length" class="card card-pad">
            <div class="section-title">{{ $t('sale.installments') }}</div>
            <div v-for="r in o.installments" :key="r.id" class="sum-row">
              <span>{{ r.seq }}. {{ date(r.due_date) }}</span>
              <span class="num"><span :class="r.paid_lak >= r.amount_lak ? 'text-success' : 'muted'">{{ lak(r.paid_lak) }}</span> / {{ lak(r.amount_lak) }}</span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ส่งสินค้า -->
    <v-dialog v-model="dlv.show" max-width="640">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sale.deliver') }}</v-card-title>
        <v-card-text class="px-5">
          <div v-for="l in dlv.lines" :key="l.id" class="dlg-line">
            <div><div>{{ l.description }}</div><div class="small muted">{{ $t('sale.leftToDeliver', { n: l.left }) }}</div></div>
            <MoneyInput v-model="l.qty" style="max-width: 110px" :aria-label="$t('c.qty')" />
          </div>
          <template v-if="app.can('sales.pay') && o.balance_lak > 0">
            <div class="section-title mt-4">{{ $t('pay.title') }}</div>
            <PaymentLines v-model="dlv.payments" :due="o.balance_lak" />
          </template>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlv.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!dlv.lines.some((l) => l.qty > 0) || dlv.lines.some((l) => l.qty > l.left)" @click="doDeliver(false)">{{ $t('sale.deliver') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- รับชำระ -->
    <v-dialog v-model="pay.show" max-width="560">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ o.status === 'open' ? $t('pay.deposit') : $t('pay.title') }}</v-card-title>
        <v-card-text class="px-5"><PaymentLines v-model="pay.lines" :due="o.balance_lak" /></v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="pay.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!pay.lines.some((l) => l.amount)" @click="doPay">{{ $t('pay.confirm') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- คืนสินค้า -->
    <v-dialog v-model="ret.show" max-width="640">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sale.return') }}</v-card-title>
        <v-card-text class="px-5">
          <div v-for="l in ret.lines" :key="l.id" class="dlg-line">
            <div><div>{{ l.description }}</div><div class="small muted">{{ $t('sale.canReturn', { n: l.max }) }} · {{ lak(l.unit) }} LAK</div></div>
            <v-checkbox v-if="l.isProduct" v-model="l.restock" :label="$t('sale.restock')" />
            <MoneyInput v-model="l.qty" style="max-width: 100px" :aria-label="$t('c.qty')" />
          </div>
          <div class="sum-row mt-3"><span class="muted">{{ $t('doc.returnTotal') }}</span><span class="num">{{ lak(retTotal) }}</span></div>
          <template v-if="retRefund > 0">
            <div class="sum-row font-weight-bold"><span>{{ $t('sale.refundDue') }}</span><span class="num">{{ lak(retRefund) }}</span></div>
            <v-select v-model="ret.refund_method" :items="methods" :label="$t('sale.refundMethod')" class="mt-3" />
          </template>
          <v-textarea v-model="ret.note" :label="$t('c.note')" class="mt-3" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="ret.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!ret.lines.some((l) => l.qty > 0) || ret.lines.some((l) => l.qty > l.max)" @click="doReturn">{{ $t('sale.return') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ยกเลิก -->
    <v-dialog v-model="cancel.show" max-width="460">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sale.cancelOrder') }} {{ o.number }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <v-alert v-if="o.paid_lak > 0" type="warning" variant="tonal" density="compact">{{ $t('sale.cancelRefund', { a: lak(o.paid_lak) }) }}</v-alert>
          <v-select v-if="o.paid_lak > 0" v-model="cancel.refund_method" :items="methods" :label="$t('sale.refundMethod')" />
          <v-textarea v-model="cancel.reason" :label="$t('c.reason')" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="cancel.show = false">{{ $t('c.back') }}</v-btn>
          <v-btn variant="flat" color="error" :loading="busy" @click="doCancel">{{ $t('sale.cancelOrder') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- สร้างใบงาน -->
    <v-dialog v-model="job.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('job.create') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <v-text-field v-model="job.scheduled_at" type="datetime-local" :label="$t('job.scheduledAt')" />
          <v-select v-model="job.technician_ids" :items="job.technicians" item-title="full_name" item-value="id" multiple chips :label="$t('job.technicians')" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="job.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" @click="doJob">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- พิมพ์ -->
    <v-dialog v-model="print.show" max-width="900">
      <v-card>
        <v-card-text class="pa-4"><PrintDoc v-if="print.doc" v-bind="print.doc" /></v-card-text>
        <v-card-actions class="px-5 pb-4 no-print">
          <v-spacer /><v-btn variant="text" @click="print.show = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--sp-4); align-items: start; }
@media (max-width: 1100px) { .layout { grid-template-columns: minmax(0, 1fr); } }
.small { font-size: var(--fs-xs); }
.sum-row { display: flex; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-1) 0; }
.sum-row.total { font-size: var(--fs-md); font-weight: 700; border-top: 1px solid var(--c-border); margin-top: var(--sp-1); padding-top: var(--sp-2); }
.sum-row.balance { font-weight: 700; border-top: 1px solid var(--c-border); margin-top: var(--sp-1); padding-top: var(--sp-2); }
.sum-row.balance.due { color: var(--c-warning); }
.doc-row { display: flex; align-items: center; gap: var(--sp-2); padding: 2px 0; }
.dlg-line { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.dlg-line > div:first-child { flex: 1; }
.voided td { color: var(--c-muted); text-decoration: line-through; }
</style>
