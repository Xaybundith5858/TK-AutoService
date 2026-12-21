<script setup>
import D from '../utils/decimal';
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { hwConfig } from '../utils/hwConfig';
import { thb, cur, date, dateTime, today, fromLocalInput, rateLabel, newRef } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';
import MoneyInput from '../components/MoneyInput.vue';
import PaymentLines from '../components/PaymentLines.vue';
import { payCurrency } from '../utils/changePlan';
import AccountSelect from '../components/AccountSelect.vue';
import PrintDoc from '../components/PrintDoc.vue';
import DocLangToggle from '../components/DocLangToggle.vue';
import { useDocLang, footerText } from '../utils/docLang';
import { usePrintWindow } from '../utils/printWindow';
import DocShare from '../components/DocShare.vue';
import DateField from '../components/DateField.vue';
import { warrantyText } from '../utils/warranty';

const props = defineProps({ id: { type: [String, Number], required: true } });
const app = useApp();
const router = useRouter();
const route = useRoute();
const { t, locale } = useI18n();

const o = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);

async function load() {
  loading.value = true; error.value = '';
  try { o.value = await api.get(`/sales-orders/${props.id}`); } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
const printWin = usePrintWindow();
const printOnly = ref(false);
onBeforeUnmount(() => document.documentElement.classList.remove('print-only'));
onMounted(async () => {
  await load();
  // มาจากหน้า POS: เปิดใบเสร็จของการรับเงินล่าสุดให้พิมพ์ทันที · หน้าต่างนี้มีไว้พิมพ์ → พิมพ์เสร็จหรือกดปิดแล้วปิดตัวเอง
  if (route.query.print === 'receipt' && o.value) {
    printWin.enable();
    const p = [...(o.value.payments || [])].reverse().find((x) => x.status === 'posted' && x.type === 'payment');
    if (p) {
      // หน้าต่างนี้มีไว้พิมพ์: แสดงเฉพาะเอกสาร ไม่มีเมนู/แถบบน/หน้าบิลด้านหลัง
      printOnly.value = true;
      document.documentElement.classList.add('print-only');
      printDoc('sale', p);
    }
    // ล้าง ?print ออกจาก URL โดยไม่ navigate (router.replace จะสร้างหน้าใหม่และปิดหน้าพิมพ์)
    window.history.replaceState(window.history.state, '', route.path);
  }
});

const active = computed(() => o.value && o.value.status !== 'cancelled');
// P3: ใบสั่งซื้อที่ร้านสั่งจาก supplier ให้บรรทัดนี้ (ไม่มีราคา)
const canSeePo = app.can('purchase.view');
const poLinksOf = (i) => (o.value?.po_links || []).filter((k) => k.order_item_id === i.id);
const can80 = app.can('sales.manage', 'sales.pay');
/** ใบเสร็จ 80mm (H3) — พิมพ์ซ้ำจากหน้านี้ระบบนับครั้งและพิมพ์คำว่า "ສຳເນົາ" */
function print80() {
  if (!window.open(`/receipt/${o.value.id}?auto=1`, `receipt-${o.value.id}`, 'popup,width=420,height=760')) app.warn(t('cd.blocked'));
}
const lastPayment = computed(() => [...(o.value?.payments || [])].reverse().find((x) => x.status === 'posted' && x.type === 'payment'));
// บิลงานซ่อม: ส่งมอบ/ยกเลิกทำที่หน้างานซ่อมเท่านั้น (backend ตอบ REPAIR_BILL) · คืนสินค้าได้หลังส่งรถแล้ว
const repairJob = computed(() => (o.value?.jobs || []).find((j) => j.job_type === 'repair'));
const repairOpen = computed(() => !!repairJob.value && !['delivered', 'cancelled'].includes(repairJob.value.repair_status));
const canDeliver = computed(() => app.can('sales.manage') && !repairJob.value && ['open', 'partial'].includes(o.value?.status));
const canPay = computed(() => app.can('sales.pay') && active.value && o.value.balance_thb > 0);
const canReturn = computed(() => app.can('sales.manage') && active.value && !repairOpen.value && o.value.items.some((i) => i.delivered_qty - i.returned_qty > 0));
const canCancel = computed(() => app.can('sales.manage') && !repairJob.value && o.value?.status === 'open');
const canJob = computed(() => app.can('jobs.manage') && active.value);
const showCost = computed(() => o.value?.items?.[0]?.cost_thb !== undefined);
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
// โอน/QR ที่ยังไม่ติ๊ก "ได้รับแล้ว" ห้ามกดยืนยัน (เหมือนหน้าขาย POS)
const hasUnconfirmed = (lines) => (lines || []).some((l) => l.method !== 'cash' && l.amount && !l.received);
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
    payments: dlv.value.payments.filter((l) => l.amount), change_currency: payCurrency(dlv.value.payments), approve_credit: approve,
  };
  const e = await run(() => api.post(`/sales-orders/${props.id}/deliver`, body), () => { dlv.value.show = false; });
  if (e && !approve) {
    const d = e.details || {};
    if (await app.confirm(t('sale.creditOverTitle'), t('sale.creditOverText', { a: thb(d.exposure), b: thb(d.credit_limit) }))) await doDeliver(true);
  } else if (e) app.fail(e);
}

// ----- รับชำระ -----
const pay = ref({ show: false, lines: [] });
// 1 ครั้งที่เปิดหน้าต่าง = 1 client_ref กดซ้ำ/เน็ตหลุดแล้วส่งใหม่ server ไม่บันทึกซ้ำ (กฎ E9)
const openPay = () => { pay.value = { show: true, ref: newRef(), pct: o.value.status === 'open' ? 100 : null, lines: [{ method: 'cash', currency: 'THB', amount: D.fromCents(o.value.balance_thb) }] }; };
// บิลสั่งจอง: เลือกรับมัดจำเป็น % ของยอดบิล (ไม่เกินยอดค้าง) หรือพิมพ์ยอดเอง — ไม่ต้องรับเต็ม (D55)
const DEPOSIT_PCTS = [20, 30, 50, 100];
const depositFor = (p) => Math.min(o.value.balance_thb, p >= 100 ? o.value.balance_thb : Math.ceil((o.value.total_thb * p) / 100 / 100) * 100);
function pickPayPct(p) {
  pay.value.pct = p;
  const amount = D.fromCents(depositFor(p));
  const ls = pay.value.lines;
  if (!ls.length) pay.value.lines = [{ method: 'cash', currency: 'THB', amount }];
  else if (ls.length === 1 && ls[0].currency === 'THB') pay.value.lines = [{ ...ls[0], amount }];
}
const doPay = () => run(() => api.post(`/sales-orders/${props.id}/pay`, { lines: pay.value.lines.filter((l) => l.amount), change_currency: payCurrency(pay.value.lines), client_ref: pay.value.ref }), () => { pay.value.show = false; });
// คืนเงินเป็นสกุลที่ลูกค้าจ่ายมา (ค่าเริ่มต้น) หรือเลือกสกุลอื่น (กฎ E10)
// สกุลที่จะคืนจริง (ว่าง = สกุลล่าสุดที่ลูกค้าจ่าย เหมือน server) และยอดโดยประมาณตามเรตวันนี้
const lastPaidCur = computed(() => {
  const ls = (o.value?.payments || []).filter((p) => p.status !== 'void' && p.type !== 'refund').flatMap((p) => p.lines || []).filter((l) => Number(l.amount) > 0);
  return ls.length ? ls[ls.length - 1].currency : 'THB';
});
const refundPreview = (satang, sel) => {
  const c = sel || lastPaidCur.value;
  const v = D.refundIn(satang, c, c === 'THB' ? '1' : app.rates[c]);
  return v === null ? t('pos.noRateFor', { c }) : `${cur(v, c)}${c === 'THB' ? '' : ` · ${rateLabel(c, app.rates[c])}`}`;
};
const refundCurrencies = computed(() => [{ title: t('sale.refundAsPaid'), value: null }, ...app.payable.map((c) => ({ title: c, value: c }))]);

// ----- คืนสินค้า -----
const ret = ref({ show: false, lines: [], refund_method: 'cash', refund_currency: null, refund_account_id: null, note: '' });
function openReturn() {
  ret.value = {
    show: true, refund_method: 'cash', refund_currency: null, refund_account_id: null, note: '',
    lines: o.value.items.filter((i) => i.delivered_qty - i.returned_qty > 0)
      .map((i) => ({
        id: i.id, description: i.description, isProduct: i.item_type === 'product', max: i.delivered_qty - i.returned_qty, qty: 0, restock: true, unit: Math.round(i.net_total_thb / i.qty),
        sold: soldSerials(i), picked: [],
      })),
  };
}
// คืนของที่มีเลข S/N: ต้องเลือกเลขที่กลับมาอย่างน้อยเท่าส่วนที่เกินจำนวนที่ยังอยู่กับลูกค้า (server ตอบ SERIALS_REQUIRED)
const snNeed = (l) => (l.sold.length ? Math.max(l.sold.length - (l.max - (l.qty || 0)), 0) : 0);
const snBad = (l) => l.qty > 0 && l.sold.length > 0 && (l.picked.length < snNeed(l) || l.picked.length > l.qty);
const retTotal = computed(() => ret.value.lines.reduce((a, l) => a + (l.qty || 0) * l.unit, 0));
const retRefund = computed(() => Math.max(retTotal.value - (o.value?.balance_thb || 0), 0));
const doReturn = () => run(() => api.post(`/sales-orders/${props.id}/return`, {
  items: ret.value.lines.filter((l) => l.qty > 0).map((l) => ({ order_item_id: l.id, qty: l.qty, restock: l.restock, ...(l.picked.length ? { serials: l.picked } : {}) })),
  refund_method: ret.value.refund_method, refund_currency: ret.value.refund_currency || undefined, refund_account_id: ret.value.refund_account_id || undefined, note: ret.value.note || null,
}), () => { ret.value.show = false; });

// ----- เลข S/N ต่อชิ้น (C62): หมวดที่เปิด track_serial · ใส่หลังส่งของ ไม่บังคับตอนขาย -----
const soldSerials = (i) => (i.serials || []).filter((s) => s.status === 'sold');
const snLeft = (i) => Math.max((i.serial_need || 0) - (i.serial_count || 0), 0);
const canSerial = computed(() => app.can('sales.manage') && active.value);
const sn = ref({ show: false, item: null, list: [] });
const snBox = ref([]);
function openSerials(i) {
  const have = soldSerials(i).map((s) => s.serial);
  sn.value = { show: true, item: i, list: Array.from({ length: Math.max(i.serial_need, have.length) }, (_, k) => have[k] || '') };
  nextTick(() => { const k = sn.value.list.findIndex((v) => !v); snBox.value[k < 0 ? 0 : k]?.focus(); });
}
const saveSerials = () => run(() => api.put(`/sales-order-items/${sn.value.item.id}/serials`, { serials: sn.value.list }), () => { sn.value.show = false; });
// เครื่องยิงบาร์โค้ดส่ง Enter ท้ายเลข → ไปช่องถัดไป · ช่องสุดท้าย = บันทึก
function snEnter(k) {
  if (k < sn.value.list.length - 1) snBox.value[k + 1]?.focus();
  else saveSerials();
}
const snText = (i) => soldSerials(i).map((s) => s.serial).join(', ');

// ----- ยกเลิก -----
// ยกเลิก: รับเงินแล้วเลือก ริบมัดจำ (ค่าเริ่มต้น กฎ D17 — ลูกค้ายกเลิกเอง ร้านไม่คืน) หรือ คืนเงิน
const cancel = ref({ show: false, deposit_action: 'forfeit', refund_method: 'cash', refund_currency: null, refund_account_id: null, reason: '' });
const openCancel = () => { cancel.value = { show: true, deposit_action: 'forfeit', refund_method: 'cash', refund_currency: null, refund_account_id: null, reason: '' }; };
const forfeiting = computed(() => o.value?.paid_thb > 0 && cancel.value.deposit_action === 'forfeit');
const refunding = computed(() => o.value?.paid_thb > 0 && cancel.value.deposit_action === 'refund');
const doCancel = () => run(() => api.post(`/sales-orders/${props.id}/cancel`, {
  deposit_action: forfeiting.value ? 'forfeit' : undefined,
  refund_method: refunding.value ? cancel.value.refund_method : undefined,
  refund_currency: (refunding.value && cancel.value.refund_currency) || undefined,
  refund_account_id: (refunding.value && cancel.value.refund_account_id) || undefined,
  reason: cancel.value.reason,
}), () => { cancel.value.show = false; });

// ----- แจ้งลูกค้ามารับ (D18): บันทึกการโทร + วันกำหนดรับ -----
const canFollow = computed(() => app.can('sales.manage') && ['open', 'partial'].includes(o.value?.status) && o.value?.items?.some((i) => i.item_type === 'product' && i.qty > i.delivered_qty));
const pickupLate = computed(() => !!o.value?.pickup_deadline && ['open', 'partial'].includes(o.value.status) && o.value.pickup_deadline < today());
const call = ref({ show: false, note: '' });
const saveCall = () => run(() => api.post(`/sales-orders/${props.id}/contacts`, { note: call.value.note || null }), () => { call.value.show = false; });
const dl = ref({ edit: false, date: '' });
const saveDeadline = (v) => run(() => api.put(`/sales-orders/${props.id}/pickup-deadline`, { date: v || null }), () => { dl.value.edit = false; });

// ยกเลิกรายการรับเงิน: บิลที่ส่งของแล้วต้องใส่เหตุผล (กฎ C46) เพราะยอดจะกลับเป็นค้างจ่าย
const vp = ref({ show: false, p: null, reason: '' });
const voidNeedsReason = computed(() => ['partial', 'delivered'].includes(o.value?.status));
const voidPayment = (p) => { vp.value = { show: true, p, reason: '' }; };
const doVoidPayment = () => run(() => api.post(`/payments/${vp.value.p.id}/void`, { reason: vp.value.reason.trim() || null }), () => { vp.value.show = false; });

// ----- สร้างใบงาน -----
const job = ref({ show: false, scheduled_at: '', technician_ids: [], technicians: [] });
async function openJob() {
  try { job.value = { show: true, scheduled_at: '', technician_ids: [], technicians: await api.get('/staff', { role: 'technician' }) }; } catch (e) { app.fail(e); }
}
async function doJob() {
  busy.value = true;
  try {
    const r = await api.post('/jobs', { order_id: Number(props.id), scheduled_at: fromLocalInput(job.value.scheduled_at), technician_ids: job.value.technician_ids });
    app.ok();
    router.push(`/jobs/${r.id}`);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ----- พิมพ์ -----
const print = ref({ show: false, doc: null, args: null });
const { docLang, docPick, dt } = useDocLang(); // กฎ D53
watch(docLang, () => { if (print.value.show && print.value.args) printDoc(...print.value.args); });
watch(() => print.value.show, (v) => { if (!v) printWin.close(); });
const party = computed(() => ({
  label: dt('c.customer'), name: o.value.customer?.name || dt('c.walkIn'),
  lines: [o.value.customer?.address, o.value.customer?.phone, o.value.customer?.tax_id && `${dt('doc.taxId')}: ${o.value.customer.tax_id}`,
    o.value.vehicle && [o.value.vehicle.brand, o.value.vehicle.model, o.value.vehicle.plate].filter(Boolean).join(' ')],
}));
const itemCols = () => [
  { key: 'no', title: '#', align: 'c' }, { key: 'description', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' },
  { key: 'price', title: dt('c.unitPrice'), align: 'r' },
  // คอลัมน์ส่วนลดเฉพาะเมื่อมีส่วนลดต่อรายการ (ส่วนลดท้ายบิลอยู่ในยอดรวมด้านล่างแล้ว)
  ...(o.value.items.some((i) => Number(i.discount_thb)) ? [{ key: 'discount', title: dt('c.discount'), align: 'r' }] : []), { key: 'total', title: dt('c.total'), align: 'r' },
];
/** ประกันเริ่มนับวันส่งมอบครั้งแรก (ยังไม่ส่ง = วันที่ขาย) */
const warrantyStart = computed(() => (o.value?.deliveries || []).map((d) => d.delivery_date).sort()[0] || o.value?.order_date);
const wText = (i) => warrantyText(i, t, warrantyStart.value); // หน้าจอ
const wDoc = (i) => warrantyText(i, dt, warrantyStart.value); // เอกสาร (ภาษาเอกสาร)
const snDoc = (i) => (snText(i) ? `S/N: ${snText(i)}` : ''); // เลข S/N ใต้ชื่อสินค้าในเอกสาร (ใช้เคลมประกัน)
const itemRows = () => o.value.items.map((i, k) => ({ no: k + 1, description: [i.description, snDoc(i), wDoc(i)].filter(Boolean).join('\n'), qty: i.qty, price: thb(i.unit_price_thb), discount: i.discount_thb ? thb(i.discount_thb) : '', total: thb(i.line_total_thb) }));
const totalRows = () => [
  ...(o.value.discount_thb ? [[dt('c.subtotal'), thb(o.value.subtotal_thb)], [dt('c.discount'), `-${thb(o.value.discount_thb)}`]] : []),
  [dt('c.grandTotal'), `฿${thb(o.value.total_thb)}`, true],
  ...(o.value.vat_thb ? [[dt('sale.vatIncluded', { r: app.settings.vat_rate }), thb(o.value.vat_thb)]] : []),
];
function printDoc(kind, x) {
  const base = { party: party.value, note: o.value.note || '' };
  const meta = [[dt('c.date'), date(o.value.order_date)], [dt('doc.refOrder'), o.value.number], [dt('sale.salesperson'), o.value.salesperson?.full_name]];
  let doc;
  if (kind === 'order' || kind === 'tax') {
    doc = {
      ...base, title: dt(kind === 'tax' ? 'doc.taxInvoice' : 'doc.salesOrder'), number: kind === 'tax' ? o.value.tax_invoice_no : o.value.number,
      meta: [[dt('c.date'), date(o.value.order_date)], kind === 'tax' ? [dt('doc.refOrder'), o.value.number] : [dt('sale.term'), dt(`term.${o.value.payment_term}`)],
        [dt('sale.dueDate'), o.value.due_date && date(o.value.due_date)], [dt('sale.salesperson'), o.value.salesperson?.full_name]],
      columns: itemCols(), rows: itemRows(),
      totals: [...totalRows(), [dt('c.paid'), thb(o.value.paid_thb)], [dt('c.balance'), thb(o.value.balance_thb)]],
      signatures: [dt('doc.signCustomer'), dt('doc.signSeller')],
    };
  } else if (kind === 'delivery') {
    const byId = Object.fromEntries(o.value.items.map((i) => [i.id, i]));
    doc = {
      ...base, title: dt('doc.deliveryNote'), number: x.number, meta: [[dt('c.date'), date(x.delivery_date)], [dt('doc.refOrder'), o.value.number]],
      columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'description', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' }],
      rows: x.items.map((i, k) => ({ no: k + 1, description: [byId[i.order_item_id]?.description, byId[i.order_item_id] && snDoc(byId[i.order_item_id])].filter(Boolean).join('\n'), qty: i.qty })), totals: [],
      signatures: [dt('doc.signReceiver'), dt('doc.signSender')],
    };
  } else if (kind === 'sale') {
    // ใบเสร็จขายหน้าร้าน: รายการสินค้า + ยอดรับเงิน/เงินทอน ของการรับเงินครั้งนี้
    const pos = x.lines.filter((l) => Number(l.amount) > 0);
    const outs = x.lines.filter((l) => Number(l.amount) < 0);
    const fx = [...new Map(x.lines.filter((l) => l.currency !== 'THB').map((l) => [l.currency, l.exchange_rate])).entries()];
    doc = {
      ...base, title: dt('doc.receipt'), number: x.number,
      meta: [[dt('c.date'), date(x.pay_date)], [dt('doc.refOrder'), o.value.number], [dt('doc.cashier'), x.user?.full_name]],
      columns: itemCols(), rows: itemRows(),
      totals: [
        ...totalRows(),
        ...fx.map(([c, r]) => [`= ${c} (${rateLabel(c, r)})`, cur(D.dueIn(o.value.total_thb, c, r, app.stepOf(c)), c)]),
        ...pos.map((l) => [`${dt('pay.received')} · ${dt(`method.${l.method}`)}`, l.currency === 'THB' ? cur(l.amount, 'THB') : `${cur(l.amount, l.currency)} = ฿${thb(l.amount_thb)}`]),
        ...outs.map((l) => [dt('pay.change'), cur(String(l.amount).replace('-', ''), l.currency)]),
        ...(x.rounding_thb ? [[dt('pay.rounding'), thb(x.rounding_thb)]] : []),
        ...(o.value.balance_thb ? [[dt('c.balance'), thb(o.value.balance_thb)]] : []),
      ],
      signatures: [dt('doc.signCustomer'), dt('doc.cashier')],
    };
  } else if (kind === 'payment') {
    doc = {
      ...base, title: dt({ deposit: 'doc.depositReceipt', payment: 'doc.receipt', refund: 'doc.refund' }[x.type]), number: x.number,
      meta: [[dt('c.date'), date(x.pay_date)], [dt('doc.refOrder'), o.value.number], [dt('doc.cashier'), x.user?.full_name]],
      columns: [{ key: 'method', title: dt('pay.method') }, { key: 'amount', title: dt('c.amount'), align: 'r' }, { key: 'rate', title: dt('pay.rate'), align: 'r' }, { key: 'base', title: 'THB', align: 'r' }],
      rows: x.lines.map((l) => ({
        method: Number(l.amount) < 0 && x.type !== 'refund' ? dt('pay.change') : dt(`method.${l.method}`), amount: cur(l.amount, l.currency),
        rate: l.currency === 'THB' ? '' : rateLabel(l.currency, l.exchange_rate), base: thb(l.amount_thb),
      })),
      totals: [[dt(x.type === 'refund' ? 'doc.refunded' : 'doc.receivedTotal'), `฿${thb(x.total_thb)}`, true], ...(x.rounding_thb ? [[dt('pay.rounding'), thb(x.rounding_thb)]] : []), [dt('doc.billTotal'), thb(o.value.total_thb)], [dt('c.balance'), thb(o.value.balance_thb)]],
      signatures: [dt('doc.signCustomer'), dt('doc.cashier')],
    };
  } else {
    const byId = Object.fromEntries(o.value.items.map((i) => [i.id, i]));
    doc = {
      ...base, title: dt('doc.returnNote'), number: x.number, meta,
      columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'description', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' }, { key: 'total', title: dt('c.amount'), align: 'r' }],
      rows: x.items.map((i, k) => ({ no: k + 1, description: byId[i.order_item_id]?.description, qty: i.qty, total: thb(i.amount_thb) })),
      totals: [[dt('doc.returnTotal'), `฿${thb(x.total_thb)}`, true], [dt('doc.refunded'), thb(x.refund_thb)]],
      signatures: [dt('doc.signCustomer'), dt('doc.signSeller')],
    };
  }
  // ข้อความท้ายบิล (C61): เฉพาะเอกสารขาย/รับเงินที่ให้ลูกค้า — ไม่ใส่ใบส่งของ ใบคืนสินค้า ใบคืนเงิน
  const withFooter = ['order', 'tax', 'sale'].includes(kind) || (kind === 'payment' && x.type !== 'refund');
  print.value = { show: true, doc: { ...doc, locale: docLang.value, footer: withFooter ? footerText(app.settings, docLang.value) : '' }, args: [kind, x] };
}
const doPrint = () => window.print();
</script>

<template>
  <div class="page">
    <v-progress-linear v-if="loading && !o" indeterminate color="primary" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <template v-if="o && !printOnly">
      <PageHeader :title="o.number" back="/orders">
        <template #subtitle>
          <StatusChip :status="o.status" /> <span>{{ date(o.order_date) }}</span> <span>· {{ $t(`channel.${o.channel}`) }}</span> <span>· {{ $t(`term.${o.payment_term}`) }}</span>
        </template>
        <!-- UX A3: ปุ่มหลักหนึ่งปุ่ม (ส่งของ หรือ รับเงิน) · ที่เหลือ (พิมพ์, เปิดใบงาน, คืน, ยกเลิก) อยู่ในเมนู ⋮ -->
        <v-menu>
          <template #activator="{ props: mp }"><v-btn v-bind="mp" variant="outlined" prepend-icon="mdi-dots-vertical">{{ $t('c.more') }}</v-btn></template>
          <v-list density="comfortable" min-width="240">
            <v-list-subheader>{{ $t('c.print') }}</v-list-subheader>
            <v-list-item prepend-icon="mdi-printer-outline" :title="$t('doc.salesOrder')" @click="printDoc('order')" />
            <v-list-item v-if="lastPayment" prepend-icon="mdi-printer-outline" :title="$t('doc.saleReceipt')" @click="printDoc('sale', lastPayment)" />
            <v-list-item v-if="active && lastPayment && can80 && !hwConfig(app.settings).a4" prepend-icon="mdi-receipt-text-outline" :title="$t('rc.printBtn', { mm: hwConfig(app.settings).paperMm })" :subtitle="o.receipt_prints ? $t('rc.printed', { n: o.receipt_prints }) : ''" @click="print80" />
            <v-list-item v-if="o.tax_invoice_no" prepend-icon="mdi-printer-outline" :title="$t('doc.taxInvoice')" @click="printDoc('tax')" />
            <template v-if="canJob || canReturn">
              <v-divider class="my-1" />
              <v-list-item v-if="canJob" prepend-icon="mdi-wrench-outline" :title="$t('job.create')" @click="openJob" />
              <v-list-item v-if="canReturn" prepend-icon="mdi-keyboard-return" :title="$t('sale.return')" @click="openReturn" />
            </template>
            <template v-if="canCancel">
              <v-divider class="my-1" />
              <v-list-item prepend-icon="mdi-close-circle-outline" base-color="error" :title="$t('sale.cancelOrder')" @click="openCancel" />
            </template>
          </v-list>
        </v-menu>
        <v-btn v-if="canPay" :variant="canDeliver ? 'outlined' : 'flat'" :color="canDeliver ? undefined : 'primary'" prepend-icon="mdi-cash" @click="openPay">{{ $t('pay.title') }}</v-btn>
        <v-btn variant="flat" v-if="canDeliver" color="primary" prepend-icon="mdi-truck-check-outline" @click="openDeliver">{{ $t('sale.deliver') }}</v-btn>
      </PageHeader>

      <div class="layout">
        <div class="d-flex flex-column ga-4">
          <div class="card">
            <div class="card-head"><v-icon icon="mdi-format-list-bulleted" size="18" class="muted" />{{ $t('c.items_title') }}<span class="muted small ml-1">({{ o.items.length }})</span></div>
            <v-alert v-if="active && o.serials_missing" type="warning" variant="tonal" density="compact" class="mx-4 mb-2" icon="mdi-barcode" data-testid="sn-missing">{{ $t('sn.missingBill', { n: o.serials_missing }) }}</v-alert>
            <v-table class="items-tbl">
              <thead>
                <tr>
                  <th>{{ $t('c.item') }}</th><th class="num">{{ $t('c.qty') }}</th><th class="num">{{ $t('sale.delivered') }}</th>
                  <th class="num">{{ $t('c.unitPrice') }}</th><th class="num">{{ $t('c.discount') }}</th><th class="num">{{ $t('c.total') }}</th>
                  <th v-if="showCost" class="num">{{ $t('c.cost') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="i in o.items" :key="i.id">
                  <td><div class="font-weight-medium">{{ i.description }}</div><div class="small muted">{{ i.product?.sku || $t('c.service') }}</div><div v-if="wText(i)" class="small warranty"><v-icon icon="mdi-shield-check-outline" size="14" /> {{ wText(i) }}</div>
                    <div v-if="i.track_serial && (i.serial_need || i.serials?.length)" class="sn-row small" data-testid="sn-row">
                      <v-icon icon="mdi-barcode" size="14" class="muted" />
                      <span v-if="snText(i)" class="num">{{ $t('sn.label') }}: {{ snText(i) }}</span>
                      <span v-for="s in (i.serials || []).filter((x) => x.status === 'returned')" :key="s.id" class="num muted sn-ret">{{ s.serial }} ({{ $t('sn.returned') }})</span>
                      <span v-if="snLeft(i)" class="sn-miss">{{ $t('sn.missing', { n: snLeft(i) }) }}</span>
                      <v-btn v-if="canSerial && i.serial_need" size="x-small" variant="tonal" :color="snLeft(i) ? 'warning' : undefined" class="sn-btn" @click="openSerials(i)">{{ snText(i) ? $t('sn.edit') : $t('sn.add') }}</v-btn>
                    </div>
                    <div v-for="k in poLinksOf(i)" :key="k.po_id + '-' + k.qty" class="small text-info po-link"><v-icon icon="mdi-truck-delivery-outline" size="14" /> {{ $t('sug.poLinks') }}:
                      <router-link v-if="canSeePo" :to="`/purchases/${k.po_id}`" class="num">{{ k.number }}</router-link><span v-else class="num">{{ k.number }}</span>
                      · {{ k.qty }} {{ i.product?.unit || '' }} · {{ $t('sug.poReceived', { r: k.received_stock, o: k.ordered_stock }) }}</div>
                    <!-- มือถือ: ซ่อนคอลัมน์ตัวเลข แล้วสรุปเป็นบรรทัดเดียวใต้ชื่อ (ไม่ต้องเลื่อนตารางข้าง) -->
                    <div class="ph-only small muted num-l">{{ i.qty }} × {{ thb(i.unit_price_thb) }}<template v-if="i.discount_thb"> · {{ $t('c.discount') }} {{ thb(i.discount_thb) }}</template> · {{ $t('sale.delivered') }} {{ i.delivered_qty }}<template v-if="i.returned_qty"> (−{{ i.returned_qty }})</template><template v-if="showCost"> · {{ $t('c.cost') }} {{ thb(i.cost_thb) }}</template></div>
                  </td>
                  <td class="num">{{ i.qty }}</td>
                  <td class="num">{{ i.delivered_qty }}<span v-if="i.returned_qty" class="text-warning"> (−{{ i.returned_qty }})</span></td>
                  <td class="num">{{ thb(i.unit_price_thb) }}</td>
                  <td class="num">{{ i.discount_thb ? thb(i.discount_thb) : '' }}</td>
                  <td class="num font-weight-medium">{{ thb(i.line_total_thb) }}</td>
                  <td v-if="showCost" class="num muted">{{ thb(i.cost_thb) }}</td>
                </tr>
              </tbody>
            </v-table>
          </div>

          <div v-if="o.payments.length" class="card">
            <div class="card-head"><v-icon icon="mdi-cash-multiple" size="18" class="muted" />{{ $t('pay.history') }}</div>
            <v-table class="pay-tbl">
              <thead><tr><th>{{ $t('c.docNo') }}</th><th>{{ $t('c.date') }}</th><th>{{ $t('c.type') }}</th><th>{{ $t('pay.method') }}</th><th class="num">THB</th><th /></tr></thead>
              <tbody>
                <tr v-for="p in o.payments" :key="p.id" :class="{ voided: p.status === 'void' }">
                  <td>{{ p.number }}<span class="ph-only small muted"> · {{ date(p.pay_date) }}</span></td><td>{{ date(p.pay_date) }}</td>
                  <td><StatusChip :status="p.status === 'void' ? 'void' : p.type" /></td>
                  <td class="small">{{ p.lines.filter((l) => Number(l.amount) > 0 || p.type === 'refund').map((l) => `${$t(`method.${l.method}`)} ${cur(Math.abs(l.amount), l.currency)}`).join(', ') }}</td>
                  <td class="num font-weight-medium">{{ p.type === 'refund' ? '−' : '' }}{{ thb(p.total_thb) }}</td>
                  <td class="text-right" style="white-space: nowrap">
                    <v-btn icon="mdi-printer-outline" variant="text" size="small" :aria-label="$t('c.print')" @click="printDoc('payment', p)" />
                    <v-btn v-if="p.status === 'posted' && o.status !== 'cancelled' && p.type !== 'refund' && app.can('finance.manage')" icon="mdi-cancel" variant="text" size="small" :aria-label="$t('pay.void')" :title="$t('pay.void')" @click="voidPayment(p)" />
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
              <v-icon icon="mdi-keyboard-return" size="18" class="muted" /> <span>{{ $t('doc.returnNote') }} {{ r.number }}</span> <span class="muted">{{ date(r.return_date) }} · ฿{{ thb(r.total_thb) }}</span>
              <v-spacer /><v-btn icon="mdi-printer-outline" variant="text" size="small" :aria-label="$t('c.print')" @click="printDoc('return', r)" />
            </div>
          </div>
        </div>

        <div class="d-flex flex-column ga-4">
          <div class="card card-pad bal-card">
            <div class="balance-box" :class="{ due: o.balance_thb > 0 && active, done: active && o.balance_thb <= 0 }">
              <div class="small">{{ $t('c.balance') }}</div>
              <div class="bal-num num">{{ active ? `฿${thb(o.balance_thb)}` : '–' }}</div>
            </div>
            <div class="sum-row"><span class="muted">{{ $t('c.subtotal') }}</span><span class="num">{{ thb(o.subtotal_thb) }}</span></div>
            <div v-if="o.discount_thb" class="sum-row"><span class="muted">{{ $t('c.discount') }}</span><span class="num">−{{ thb(o.discount_thb) }}</span></div>
            <div class="sum-row total"><span>{{ $t('c.grandTotal') }}</span><span class="num">{{ thb(o.total_thb) }}</span></div>
            <div v-if="o.vat_thb" class="sum-row small muted"><span>{{ $t('sale.vatIncluded', { r: app.settings.vat_rate }) }}</span><span class="num">{{ thb(o.vat_thb) }}</span></div>
            <div v-if="o.returned_thb" class="sum-row"><span class="muted">{{ $t('sale.returned') }}</span><span class="num">−{{ thb(o.returned_thb) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('c.paid') }}</span><span class="num">{{ thb(o.paid_thb) }}</span></div>
            <div class="sum-row balance" :class="{ due: o.balance_thb > 0 && active }"><span>{{ $t('c.balance') }}</span><span class="num">{{ active ? thb(o.balance_thb) : '–' }}</span></div>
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
              <v-icon icon="mdi-wrench-outline" size="18" class="muted" /><router-link :to="`/jobs/${j.id}`" class="tap-link">{{ j.number }}</router-link><StatusChip :status="j.status" />
            </div>
          </div>

          <div v-if="o.installments.length" class="card card-pad">
            <div class="section-title">{{ $t('sale.installments') }}</div>
            <div v-for="r in o.installments" :key="r.id" class="sum-row">
              <span>{{ r.seq }}. {{ date(r.due_date) }}</span>
              <span class="num"><span :class="r.paid_thb >= r.amount_thb ? 'text-success' : 'muted'">{{ thb(r.paid_thb) }}</span> / {{ thb(r.amount_thb) }}</span>
            </div>
          </div>

          <div v-if="o.forfeit" class="card card-pad">
            <div class="section-title">{{ $t('sale.forfeited') }}</div>
            <div class="sum-row"><span class="muted">{{ $t('c.amount') }}</span><span class="num font-weight-bold">฿{{ thb(o.forfeit.amount_thb) }}</span></div>
            <div class="small muted">{{ date(o.forfeit.forfeit_date) }} · {{ o.forfeit.user?.full_name }}</div>
            <div class="small mt-1">{{ $t('c.reason') }}: {{ o.forfeit.reason }}</div>
          </div>

          <div v-if="canFollow || o.contacts.length || o.pickup_deadline" class="card card-pad">
            <div class="d-flex align-center mb-2">
              <div class="section-title mb-0">{{ $t('sale.pickup') }}</div>
              <v-spacer />
              <v-btn v-if="canFollow" size="small" variant="tonal" color="primary" prepend-icon="mdi-phone-outline" @click="call = { show: true, note: '' }">{{ $t('sale.logCall') }}</v-btn>
            </div>
            <div v-if="canFollow || o.pickup_deadline" class="sum-row align-center">
              <span class="muted">{{ $t('sale.pickupDeadline') }}</span>
              <span v-if="!dl.edit" class="d-flex align-center ga-1">
                <span :class="{ 'text-error font-weight-bold': pickupLate }">{{ o.pickup_deadline ? date(o.pickup_deadline) : $t('sale.noDeadline') }}</span>
                <v-btn v-if="canFollow" size="x-small" variant="text" icon="mdi-pencil-outline" :aria-label="$t('sale.pickupDeadline')" @click="dl = { edit: true, date: o.pickup_deadline || '' }" />
              </span>
            </div>
            <div v-if="dl.edit" class="d-flex flex-column ga-2 mt-1">
              <DateField v-model="dl.date" :label="$t('sale.pickupDeadline')" />
              <div class="small muted">{{ $t('sale.deadlineHint') }}</div>
              <div class="d-flex ga-2 justify-end">
                <v-btn v-if="o.pickup_deadline" size="small" variant="text" :disabled="busy" @click="saveDeadline(null)">{{ $t('c.clear') }}</v-btn>
                <v-btn size="small" variant="text" @click="dl.edit = false">{{ $t('c.cancel') }}</v-btn>
                <v-btn size="small" variant="flat" color="primary" :loading="busy" :disabled="!dl.date" @click="saveDeadline(dl.date)">{{ $t('c.save') }}</v-btn>
              </div>
            </div>
            <v-alert v-if="pickupLate" type="error" variant="tonal" density="compact" class="mt-2">{{ $t('sale.pickupOverdueHint') }}</v-alert>
            <div class="small mt-3 mb-1 font-weight-medium">{{ o.contacts.length ? $t('sale.calls', { n: o.contacts.length }) : $t('sale.noCalls') }}</div>
            <div v-for="c in o.contacts" :key="c.id" class="call-row">
              <v-icon icon="mdi-phone-outline" size="14" class="muted" />
              <div><div class="small">{{ c.note || '–' }}</div><div class="small muted">{{ dateTime(c.created_at || c.createdAt) }} · {{ c.user?.full_name }}</div></div>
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
          <template v-if="app.can('sales.pay') && o.balance_thb > 0">
            <div class="section-title mt-4">{{ $t('pay.title') }}</div>
            <PaymentLines v-model="dlv.payments" :due="o.balance_thb" />
          </template>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlv.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!dlv.lines.some((l) => l.qty > 0) || dlv.lines.some((l) => l.qty > l.left) || hasUnconfirmed(dlv.payments)" @click="doDeliver(false)">{{ $t('sale.deliver') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- รับชำระ -->
    <v-dialog v-model="pay.show" max-width="640">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ o.status === 'open' ? $t('pay.deposit') : $t('pay.title') }}</v-card-title>
        <v-card-text class="px-5">
          <template v-if="o.status === 'open'">
            <div class="d-flex align-center flex-wrap ga-2 mb-1">
              <span class="small muted">{{ $t('pay.depositPct') }}</span>
              <v-chip v-for="p in DEPOSIT_PCTS" :key="p" :variant="pay.pct === p ? 'flat' : 'outlined'" :color="pay.pct === p ? 'primary' : undefined" :data-testid="`pay-dep-${p}`" @click="pickPayPct(p)">{{ p }}%</v-chip>
            </div>
            <div class="small muted mb-3">{{ $t('pay.depositAny') }}</div>
          </template>
          <PaymentLines v-model="pay.lines" :due="o.balance_thb" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="pay.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!pay.lines.some((l) => l.amount) || hasUnconfirmed(pay.lines)" @click="doPay">{{ $t('pay.confirm') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- เลข S/N ต่อชิ้น (C62) -->
    <v-dialog v-model="sn.show" max-width="480">
      <v-card v-if="sn.item">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sn.title') }}</v-card-title>
        <v-card-subtitle class="px-5">{{ sn.item.description }} · {{ sn.item.product?.sku }}</v-card-subtitle>
        <v-card-text class="px-5">
          <div class="small muted mb-3">{{ $t('sn.hint') }}</div>
          <v-text-field
            v-for="(v, k) in sn.list" :key="k" :ref="(el) => { snBox[k] = el; }" v-model="sn.list[k]" :label="$t('sn.piece', { n: k + 1 })"
            prepend-inner-icon="mdi-barcode-scan" maxlength="80" class="num" :data-testid="`sn-input-${k}`" data-enter-own @keydown.enter.prevent="snEnter(k)"
          />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="sn.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" @click="saveSerials">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- คืนสินค้า -->
    <v-dialog v-model="ret.show" max-width="640">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sale.return') }}</v-card-title>
        <v-card-text class="px-5">
          <div v-for="l in ret.lines" :key="l.id" class="dlg-line">
            <div><div>{{ l.description }}</div><div class="small muted">{{ $t('sale.canReturn', { n: l.max }) }} · ฿{{ thb(l.unit) }}</div></div>
            <v-checkbox v-if="l.isProduct" v-model="l.restock" :label="$t('sale.restock')" />
            <MoneyInput v-model="l.qty" style="max-width: 100px" :aria-label="$t('c.qty')" />
          </div>
          <div v-for="l in ret.lines.filter((x) => x.qty > 0 && x.sold.length)" :key="`sn${l.id}`" class="sn-pick" data-testid="sn-pick">
            <div class="small font-weight-medium" :class="{ 'text-error': snBad(l) }">{{ l.description }} — {{ $t('sn.returnPick', { n: snNeed(l) || l.qty }) }}</div>
            <v-chip-group v-model="l.picked" multiple column>
              <v-chip v-for="s in l.sold" :key="s.id" :value="s.id" filter variant="outlined" size="small" class="num">{{ s.serial }}</v-chip>
            </v-chip-group>
          </div>
          <div class="sum-row mt-3"><span class="muted">{{ $t('doc.returnTotal') }}</span><span class="num">{{ thb(retTotal) }}</span></div>
          <template v-if="retRefund > 0">
            <div class="sum-row font-weight-bold"><span>{{ $t('sale.refundDue') }}</span><span class="num">฿{{ thb(retRefund) }}</span></div>
            <div class="sum-row small muted"><span>{{ $t('sale.refundAs') }}</span><span class="num">{{ refundPreview(retRefund, ret.refund_currency) }}</span></div>
            <div class="d-flex ga-3 mt-3">
              <v-select v-model="ret.refund_method" :items="methods" :label="$t('sale.refundMethod')" />
              <v-select v-model="ret.refund_currency" :items="refundCurrencies" :label="$t('sale.refundCurrency')" />
            </div>
            <AccountSelect v-model="ret.refund_account_id" :method="ret.refund_method" :currency="ret.refund_currency || lastPaidCur" />
          </template>
          <v-textarea v-model="ret.note" :label="$t('c.note')" class="mt-3" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="ret.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!ret.lines.some((l) => l.qty > 0) || ret.lines.some((l) => l.qty > l.max || snBad(l))" @click="doReturn">{{ $t('sale.return') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- บันทึกการโทรแจ้งลูกค้า -->
    <v-dialog v-model="call.show" max-width="460">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sale.logCall') }} · {{ o.number }}</v-card-title>
        <v-card-text class="px-5">
          <div class="small muted mb-3">{{ o.customer?.name || $t('c.walkIn') }}<span v-if="o.customer?.phone"> · {{ o.customer.phone }}</span></div>
          <v-text-field v-model="call.note" :label="$t('c.note')" :placeholder="$t('sale.callNote')" persistent-placeholder maxlength="255" autofocus @keydown.enter="saveCall" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="call.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" @click="saveCall">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ยกเลิก -->
    <v-dialog v-model="cancel.show" max-width="460">
      <v-card v-if="o">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sale.cancelOrder') }} {{ o.number }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <template v-if="o.paid_thb > 0">
            <div class="font-weight-medium">{{ $t('sale.depositAction', { a: thb(o.paid_thb) }) }}</div>
            <v-radio-group v-model="cancel.deposit_action" hide-details density="compact" class="mt-n2">
              <v-radio value="forfeit" :label="$t('sale.forfeitOpt')" color="primary" />
              <v-radio value="refund" :label="$t('sale.refundOpt')" color="primary" />
            </v-radio-group>
            <v-alert v-if="forfeiting" type="info" variant="tonal" density="compact">{{ $t('sale.forfeitHint') }}</v-alert>
            <template v-else>
              <v-alert type="warning" variant="tonal" density="compact">{{ $t('sale.cancelRefund', { a: thb(o.paid_thb) }) }}<div class="small mt-1">{{ $t('sale.refundAs') }}: {{ refundPreview(o.paid_thb, cancel.refund_currency) }}</div></v-alert>
              <div class="d-flex ga-3">
                <v-select v-model="cancel.refund_method" :items="methods" :label="$t('sale.refundMethod')" />
                <v-select v-model="cancel.refund_currency" :items="refundCurrencies" :label="$t('sale.refundCurrency')" />
              </div>
              <AccountSelect v-model="cancel.refund_account_id" :method="cancel.refund_method" :currency="cancel.refund_currency || lastPaidCur" />
            </template>
          </template>
          <v-textarea v-model="cancel.reason" :label="forfeiting ? `${$t('c.reason')} *` : $t('c.reason')" :error-messages="forfeiting && !cancel.reason.trim() ? [' '] : []" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="cancel.show = false">{{ $t('c.back') }}</v-btn>
          <v-btn variant="flat" color="error" :loading="busy" :disabled="forfeiting && !cancel.reason.trim()" @click="doCancel">{{ $t('sale.cancelOrder') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ยกเลิกรายการรับเงิน -->
    <v-dialog v-model="vp.show" max-width="460">
      <v-card v-if="o && vp.p">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('pay.voidTitle', { n: vp.p.number }) }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <v-alert type="warning" variant="tonal" density="compact">{{ $t('pay.voidText') }}<div v-if="voidNeedsReason" class="small mt-1">{{ $t('pay.voidDelivered', { a: thb(vp.p.total_thb) }) }}</div></v-alert>
          <v-textarea v-model="vp.reason" :label="voidNeedsReason ? `${$t('c.reason')} *` : $t('c.reason')" maxlength="255" rows="2" autofocus
            :error-messages="voidNeedsReason && !vp.reason.trim() ? [' '] : []" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="vp.show = false">{{ $t('c.back') }}</v-btn>
          <v-btn variant="flat" color="error" :loading="busy" :disabled="voidNeedsReason && !vp.reason.trim()" @click="doVoidPayment">{{ $t('pay.void') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- สร้างใบงาน -->
    <v-dialog v-model="job.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('job.create') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <DateField v-model="job.scheduled_at" time :label="$t('job.scheduledAt')" />
          <v-select v-model="job.technician_ids" :items="job.technicians" item-title="full_name" item-value="id" multiple chips :label="$t('job.technicians')" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="job.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" @click="doJob">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- พิมพ์ -->
    <v-dialog v-model="print.show" max-width="900" :persistent="false" class="dlg-view">
      <v-card>
        <v-card-text class="pa-4"><PrintDoc v-if="print.doc" v-bind="print.doc" /></v-card-text>
        <v-card-actions class="px-5 pb-4 no-print">
          <DocLangToggle :model-value="docLang" @update:model-value="docPick = $event" />
          <v-spacer />
          <DocShare :doc="print.doc" :phone="o.customer?.phone || ''" :to="o.customer?.name || ''" />
          <v-btn variant="text" @click="print.show = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--sp-4); align-items: start; }
/* จอแคบ: คอลัมน์เดียว แต่ยอดค้างขึ้นก่อนรายการ (critique: เดิมต้องเลื่อนลง ~750px ถึงเห็นยอด) */
@media (max-width: 1100px) {
  .layout { grid-template-columns: minmax(0, 1fr); }
  .layout > div { display: contents !important; } /* ชนะ .d-flex ของ Vuetify */
  .bal-card { order: -1; }
}
.ph-only { display: none; }
@media (max-width: 600px) {
  .ph-only { display: block; }
  span.ph-only { display: inline; }
  .items-tbl thead, .pay-tbl thead { display: none; }
  .items-tbl tr, .pay-tbl tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--sp-3); align-items: center; padding: var(--sp-2) var(--sp-4); border-bottom: 1px solid var(--c-border); }
  .items-tbl.v-table > .v-table__wrapper > table > tbody > tr > td, .pay-tbl.v-table > .v-table__wrapper > table > tbody > tr > td { border: 0 !important; height: auto !important; padding: 0 !important; }
  .items-tbl td:nth-child(n + 2):not(:nth-child(6)) { display: none; }
  .items-tbl td:nth-child(6) { align-self: start; }
  .pay-tbl tr { grid-template-areas: 'no amt' 'me me' 'ty act'; }
  .pay-tbl td:nth-child(1) { grid-area: no; }
  .pay-tbl td:nth-child(2) { display: none; }
  .pay-tbl td:nth-child(3) { grid-area: ty; }
  .pay-tbl td:nth-child(4) { grid-area: me; }
  .pay-tbl td:nth-child(5) { grid-area: amt; }
  .pay-tbl td:nth-child(6) { grid-area: act; }
  .num-l { white-space: normal; }
}
.small { font-size: var(--fs-xs); }
.warranty { color: var(--c-success, inherit); display: flex; align-items: center; gap: 4px; }
.sn-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin-top: 2px; overflow-wrap: anywhere; }
.sn-miss { color: var(--c-warning); font-weight: 600; }
.sn-ret { text-decoration: line-through; }
@media (max-width: 700px) { .sn-btn { min-height: 40px; } } /* ปุ่มมือถือ ≥ 40px */
.sn-pick { margin-top: var(--sp-3); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--c-border); border-radius: var(--r-sm); }
.sum-row { display: flex; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-1) 0; }
.sum-row.total { font-size: var(--fs-md); font-weight: 700; border-top: 1px solid var(--c-border); margin-top: var(--sp-1); padding-top: var(--sp-2); }
.sum-row.balance { font-weight: 700; border-top: 1px solid var(--c-border); margin-top: var(--sp-1); padding-top: var(--sp-2); }
.sum-row.balance.due { color: var(--c-warning); }
.call-row { display: flex; gap: var(--sp-2); align-items: flex-start; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.call-row .v-icon { margin-top: 3px; }
.card-head { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-4) var(--sp-4) var(--sp-2); font-size: 15px; font-weight: 700; }
.balance-box { padding: var(--sp-3) var(--sp-4); margin-bottom: var(--sp-3); border-radius: var(--r-sm); background: var(--c-surface-2); color: var(--c-muted); }
.balance-box.due { background: var(--c-warning-soft); color: var(--c-warning); }
.balance-box.done { background: var(--c-success-soft); color: var(--c-success); }
.bal-num { font-size: 26px; font-weight: 700; line-height: 1.25; }
.doc-row { display: flex; align-items: center; gap: var(--sp-2); padding: 2px 0; }
.dlg-line { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.dlg-line > div:first-child { flex: 1; }
/* หน้าต่างคืนสินค้าบนมือถือ: ชื่อเต็มแถว แล้ว [รับเข้า stock] … [จำนวน] แถวล่าง (เดิมชื่อถูกบีบ 3 บรรทัด) */
@media (max-width: 600px) { .dlg-line:has(.v-checkbox) { flex-wrap: wrap; } .dlg-line:has(.v-checkbox) > div:first-child { flex-basis: 100%; } .dlg-line:has(.v-checkbox) > :last-child { margin-left: auto; } }
.voided td { color: var(--c-muted); text-decoration: line-through; }
</style>
