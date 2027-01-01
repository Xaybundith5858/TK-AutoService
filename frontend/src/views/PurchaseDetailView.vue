<script setup>
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, cur, date, rateLabel, rateUnit, newRef } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';
import MoneyInput from '../components/MoneyInput.vue';
import AccountSelect from '../components/AccountSelect.vue';
import PrintDoc from '../components/PrintDoc.vue';
import DocLangToggle from '../components/DocLangToggle.vue';
import { useDocLang } from '../utils/docLang';
import DocShare from '../components/DocShare.vue';
import ReceiptLabelsDialog from '../components/ReceiptLabelsDialog.vue';
import SmartPoDialog from '../components/SmartPoDialog.vue';
import D from '../utils/decimal';

const props = defineProps({ id: { type: [String, Number], required: true } });
const app = useApp();
const { t } = useI18n();
const po = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const warehouses = ref([]);
const suppliers = ref([]);
const spo = ref(null); // หน้าต่างแก้ PO / ใส่ราคา (D44)

async function load() {
  loading.value = true; error.value = '';
  try { po.value = await api.get(`/purchase-orders/${props.id}`); } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(async () => {
  await load();
  try { warehouses.value = (await api.get('/warehouses', { active: 1 })).rows; } catch (e) { app.fail(e); }
  if (app.can('purchase.manage')) { try { suppliers.value = (await api.get('/suppliers', { limit: 500 })).rows; } catch (e) { app.fail(e); } }
});

const canManage = app.can('purchase.manage');
const canSeeOrders = app.can('sales.view');
const labels = ref(null); // หน้าต่างพิมพ์ฉลากบาร์โค้ดของใบรับ
// เลือกบางรายการเพื่อสั่งซ้ำ (ไม่เลือก = ทั้งใบ) — สร้าง PO ใหม่เสมอ ใบนี้ไม่ถูกแก้
const sel = ref([]);
const reorderPO = () => router.push({ path: '/purchases', state: { reorder: po.value.id, only: sel.value.length ? [...sel.value] : undefined } });
const router = useRouter();
// ยอดรายการ = สแนปช็อต line_total (หลังส่วนลด + VAT) · PO เก่าที่ไม่มีค่า → ราคา × จำนวน
const lineTotal = (i) => i.line_total ?? D.mulQty(i.unit_price, i.qty);
const itemImage = (i) => i.product?.images?.[0]?.path || null;
/** ล็อตที่คืน: ใบรับ + DOT/ล็อต ของ goods_receipt_item ที่คืนจากมัน */
const lotOf = (ri) => {
  if (!ri.goods_receipt_item_id) return null;
  for (const r of po.value.receipts || []) {
    const gi = r.items.find((x) => x.id === ri.goods_receipt_item_id);
    if (gi) return { gr: r.number, lot: gi.lot_code };
  }
  return null;
};
const showMoney = computed(() => po.value?.total_amount !== undefined);
const open = computed(() => ['ordered', 'partial'].includes(po.value?.status));
// D44: รายการที่ยังไม่มีราคา → รับของไม่ได้ · แก้/ใส่ราคาได้จนกว่าจะรับของหรือจ่ายเงิน (D32)
const unpriced = computed(() => (po.value?.items || []).filter((i) => i.unit_price === null));
const canEdit = computed(() => app.can('purchase.manage') && showMoney.value && po.value?.status === 'ordered' && !Number(po.value?.paid_amount));
const openEdit = () => spo.value?.openEdit(po.value.id);
const payable = computed(() => (showMoney.value ? Number(D.sub(po.value.received_amount, po.value.paid_amount)) : 0));
// ยังจ่ายได้อีก = ยอด PO − มูลค่าที่คืนแล้ว − จ่ายแล้ว (กฎ C48 ตรงกับเพดานฝั่ง server)
const returnedValue = computed(() => (po.value?.returns || []).reduce((a, r) => D.sub(a, D.sub('0', r.amount || 0)), '0'));
// ปิดส่วนที่ค้างแล้ว → จ่ายได้เท่ามูลค่าที่รับจริง (กฎ C55)
const unpaid = computed(() => (showMoney.value ? Number(D.sub(po.value.closed_at ? po.value.received_amount : D.sub(po.value.total_amount, returnedValue.value), po.value.paid_amount)) : 0));
// จ่ายเกินมูลค่าที่รับ (หลังคืนของ) = supplier ต้องคืนเงิน (กฎ C47)
const refundDue = computed(() => (showMoney.value && Number(po.value.received_amount) > 0 ? Math.max(0, -payable.value) : 0));
const methods = computed(() => (app.meta?.methods || []).map((m) => ({ value: m, title: t(`method.${m}`) })));
// ราคาก่อนลด / ส่วนลดรวม (สตางค์จำนวนเต็ม) — แสดงคู่กับยอดหลังลด
const discSum = computed(() => {
  const items = po.value?.items || [];
  const gross = items.reduce((a, i) => a + D.cents(i.unit_price || 0) * i.qty, 0);
  const disc = items.reduce((a, i) => a + D.cents(i.discount_amount || 0), 0);
  return { gross: D.fromCents(gross), disc: D.fromCents(disc), any: disc !== 0 };
});
const LANDED = ['freight', 'import_tax', 'handling', 'bank_fee', 'other'];
const landedTypes = computed(() => LANDED.map((v) => ({ value: v, title: t(`landed.${v}`) })));

async function run(fn, done) {
  busy.value = true;
  try { await fn(); app.ok(); done?.(); await load(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ----- รับสินค้า -----
const rc = ref({ show: false, warehouse_id: null, exchange_rate: null, lines: [], costs: [] });
function openReceive() {
  rc.value = {
    show: true, warehouse_id: warehouses.value[0]?.id || null, exchange_rate: po.value.exchange_rate ? String(Number(po.value.exchange_rate)) : null, costs: [],
    lines: po.value.items.filter((i) => leftOf(i) > 0).map((i) => ({ id: i.id, name: i.name || i.product?.name, sku: i.sku || i.product?.sku, left: leftOf(i), qty: leftOf(i), lot_code: '', unit: i.purchase_unit, factor: i.conversion_factor || 1, stockUnit: i.product?.unit, issue: false, damaged: null, rejected: null, note: '' })),
  };
}
// ค้างรับ = สั่ง − รับแล้ว − ปิดแล้ว (P4)
const leftOf = (i) => i.qty - i.received_qty - (i.closed_qty || 0);
const outstandingQty = computed(() => (po.value?.items || []).reduce((a, i) => a + Math.max(0, leftOf(i)), 0));
const outstandingLines = computed(() => (po.value?.items || []).filter((i) => leftOf(i) > 0).length);
// P4 (D46): ของเสีย/ปฏิเสธ ไม่เข้าสต็อก ต้องบอกเหตุผล · รวมไม่เกินค้างรับ
const nIssue = (l) => (l.issue ? (Number(l.damaged) || 0) + (Number(l.rejected) || 0) : 0);
const lineOver = (l) => (Number(l.qty) || 0) + nIssue(l) > l.left;
const lineNeedsNote = (l) => nIssue(l) > 0 && !l.note.trim();
// ใส่ของเสีย/ปฏิเสธ → ลดจำนวนรับเข้าคลังให้เอง (ไม่ต้องลบในใจ) ไม่ต่ำกว่า 0
const fitGood = (l) => { const over = (Number(l.qty) || 0) + nIssue(l) - l.left; if (over > 0) l.qty = String(Math.max(0, (Number(l.qty) || 0) - over)); };
const rcReady = computed(() => !!rc.value.warehouse_id && rc.value.lines.some((l) => Number(l.qty) > 0 || nIssue(l) > 0) && !rc.value.lines.some((l) => lineOver(l) || lineNeedsNote(l)));
const addCost = (target) => target.push({ type: 'freight', currency: 'LAK', amount: null, method: 'cash', account_id: null });
const cleanCosts = (list) => list.filter((c) => c.amount).map((c) => ({ ...c, amount: String(c.amount) }));
const doReceive = () => run(() => api.post(`/purchase-orders/${props.id}/receive`, {
  warehouse_id: rc.value.warehouse_id, exchange_rate: rc.value.exchange_rate || undefined,
  items: rc.value.lines.filter((l) => Number(l.qty) > 0 || nIssue(l) > 0).map((l) => ({
    po_item_id: l.id, qty: Number(l.qty) || 0, lot_code: l.lot_code.trim() || undefined,
    ...(nIssue(l) > 0 ? { damaged_qty: Number(l.damaged) || 0, rejected_qty: Number(l.rejected) || 0, issue_note: l.note.trim() } : {}),
  })), landed_costs: cleanCosts(rc.value.costs),
}), () => { rc.value.show = false; });

// ----- ไฟล์แนบใบรับ (ใบส่งของ supplier) -----
const fileInput = ref(null);
const fileFor = ref(null);
const pickFile = (r) => { fileFor.value = r; fileInput.value.value = ''; fileInput.value.click(); };
const onFile = (e) => { const f = e.target.files?.[0]; if (f && fileFor.value) run(() => api.upload(`/goods-receipts/${fileFor.value.id}/attachment`, f)); };

// ----- ปิดส่วนที่ค้าง (P4, กฎ C55) -----
const cl = ref({ show: false, note: '' });
const openClose = () => { cl.value = { show: true, note: '' }; };
const doClose = () => run(() => api.post(`/purchase-orders/${props.id}/close-remaining`, { note: cl.value.note.trim() }), () => { cl.value.show = false; });

// ----- ค่าใช้จ่ายนำเข้าเพิ่มทีหลัง -----
const lc = ref({ show: false, receipt: null, costs: [] });
const openLanded = (r) => { lc.value = { show: true, receipt: r, costs: [{ type: 'freight', currency: 'LAK', amount: null, method: 'cash', account_id: null }] }; };
const doLanded = () => run(() => api.post(`/goods-receipts/${lc.value.receipt.id}/landed-costs`, { landed_costs: cleanCosts(lc.value.costs) }), () => { lc.value.show = false; });

// ----- จ่ายเงิน -----
const pay = ref({ show: false, refund: false, amount: null, exchange_rate: null, method: 'transfer', account_id: null, note: '' });
// 1 ครั้งที่เปิดหน้าต่าง = 1 client_ref: กดซ้ำ/เน็ตหลุดแล้วส่งใหม่ server ไม่จ่ายซ้ำ (SEC-04)
const openPay = () => { pay.value = { show: true, ref: newRef(), amount: unpaid.value > 0 ? String(payable.value > 0 ? payable.value : unpaid.value) : null, exchange_rate: po.value.currency === 'THB' ? null : String(Number(app.rates[po.value.currency] || po.value.exchange_rate)), method: 'transfer', account_id: null, note: '' }; };
const openRefund = () => { pay.value = { show: true, ref: newRef(), refund: true, amount: refundDue.value.toFixed(2), exchange_rate: po.value.currency === 'THB' ? null : String(Number(app.rates[po.value.currency] || po.value.exchange_rate)), method: 'transfer', account_id: null, note: '' }; };
const payLimit = computed(() => (pay.value.refund ? refundDue.value : unpaid.value));
// ข้อความใต้ช่องจำนวน (แสดงผลเท่านั้น server ตรวจเพดานเอง C48) — เทียบเป็นหน่วยย่อยจำนวนเต็ม ไม่ใช้ float ลบกัน
const payLeft = computed(() => (Number(pay.value.amount) > 0 ? Math.round(payLimit.value * 100) - Math.round(Number(pay.value.amount) * 100) : null));
const doPay = () => run(() => api.post(`/purchase-orders/${props.id}/${pay.value.refund ? 'refund' : 'pay'}`, { ...pay.value, refund: undefined, ref: undefined, client_ref: pay.value.ref, amount: String(pay.value.amount), exchange_rate: pay.value.exchange_rate || undefined }), () => { pay.value.show = false; });
async function voidPay(p) {
  if (!(await app.confirm(t('pay.voidTitle', { n: p.number }), t('pay.voidText'), true))) return;
  await run(() => api.post(`/supplier-payments/${p.id}/void`));
}

// ----- คืน supplier -----
const rt = ref({ show: false, warehouse_id: null, lines: [], note: '' });
function openReturn() {
  rt.value = {
    show: true, warehouse_id: warehouses.value[0]?.id || null, note: '',
    lines: po.value.items.filter((i) => i.received_qty - i.returned_qty > 0).map((i) => ({ id: i.id, name: i.name || i.product?.name, max: i.received_qty - i.returned_qty, qty: 0, unit: i.purchase_unit })),
  };
}
const doReturn = () => run(() => api.post(`/purchase-orders/${props.id}/return`, {
  warehouse_id: rt.value.warehouse_id, note: rt.value.note || null, items: rt.value.lines.filter((l) => l.qty > 0).map((l) => ({ po_item_id: l.id, qty: l.qty })),
}), () => { rt.value.show = false; });

async function cancelPO() {
  if (!(await app.confirm(t('po.cancelTitle'), po.value.number, true))) return;
  await run(() => api.post(`/purchase-orders/${props.id}/cancel`));
}

// ----- พิมพ์ PO -----
const print = ref(false);
const { docLang, docPick, dt } = useDocLang(); // ภาษาเอกสาร (กฎ D53)
const doc = computed(() => po.value && showMoney.value && (unpriced.value.length ? rfqDoc() : {
  title: dt('doc.purchaseOrder'), number: po.value.number,
  meta: [[dt('c.date'), date(po.value.order_date)], [dt('po.expected'), po.value.expected_date && date(po.value.expected_date)], [dt('c.currency'), po.value.currency], [dt('c.by'), po.value.user?.full_name]],
  party: { label: dt('po.supplier'), name: po.value.supplier?.name, lines: [po.value.supplier?.address, po.value.supplier?.phone, po.value.supplier?.email] },
  columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'code', title: dt('spo.supplierCode') }, { key: 'sku', title: 'SKU' }, { key: 'name', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' }, { key: 'price', title: dt('po.unitPrice'), align: 'r' }, { key: 'disc', title: dt('spo.discount'), align: 'r' }, { key: 'total', title: dt('c.total'), align: 'r' }],
  rows: po.value.items.map((i, k) => ({
    no: k + 1, code: i.supplier_code || '', sku: i.sku || i.product?.sku, name: [i.name || i.product?.name, i.mpn].filter(Boolean).join(' · '),
    qty: `${i.qty} ${i.purchase_unit || ''}`.trim(), price: cur(i.unit_price, po.value.currency),
    disc: [Number(i.discount_amount) ? `−${cur(i.discount_amount, po.value.currency)}` : '', Number(i.tax_amount) ? `VAT ${Number(i.tax_rate)}%` : ''].filter(Boolean).join(' '),
    total: cur(lineTotal(i), po.value.currency),
  })),
  totals: [
    ...(Number(po.value.shipping_amount) ? [[dt('po.shipping'), cur(po.value.shipping_amount, po.value.currency)]] : []),
    ...(Number(po.value.supplier_charge_amount) ? [[dt('po.charge'), cur(po.value.supplier_charge_amount, po.value.currency)]] : []),
    [dt('c.grandTotal'), cur(po.value.total_amount, po.value.currency), true],
  ],
  note: po.value.note || '', signatures: [dt('doc.signBuyer'), dt('doc.signApprover')],
}));
/** ยังมีรายการไม่มีราคา → พิมพ์/ส่งเป็นใบขอราคา: ไม่มีราคาเรา มีช่องว่างให้ supplier เขียนราคา (D44) */
function rfqDoc() {
  const p = po.value;
  return {
    title: dt('doc.rfq'), number: p.number,
    meta: [[dt('c.date'), date(p.order_date)], [dt('po.expected'), p.expected_date && date(p.expected_date)], [dt('c.currency'), p.currency], [dt('c.by'), p.user?.full_name]],
    party: { label: dt('po.supplier'), name: p.supplier?.name, lines: [p.supplier?.address, p.supplier?.phone, p.supplier?.email] },
    columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'code', title: dt('spo.supplierCode') }, { key: 'sku', title: 'SKU' }, { key: 'name', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' }, { key: 'price', title: dt('doc.rfqPrice'), align: 'r' }, { key: 'lead', title: dt('doc.rfqLead'), align: 'r' }],
    rows: p.items.map((i, k) => ({
      no: k + 1, code: i.supplier_code || '', sku: i.sku || i.product?.sku, name: [i.name || i.product?.name, i.mpn].filter(Boolean).join(' · '),
      qty: `${i.qty} ${i.purchase_unit || ''}`.trim(), price: '', lead: '',
    })),
    totals: [],
    note: [dt('doc.rfqAsk'), p.note].filter(Boolean).join(' · '), signatures: [dt('doc.signBuyer')],
  };
}
const doPrint = () => window.print();
// เมนู ⋮ ของหัวหน้า: มีอย่างน้อยหนึ่งรายการจึงแสดง
const canReturn = computed(() => app.can('purchase.manage', 'purchase.receive') && !!po.value?.items.some((i) => i.received_qty - i.returned_qty > 0));
const canClose = computed(() => canManage && po.value?.status === 'partial');
const moreActions = computed(() => !!po.value && (showMoney.value || canEdit.value || (canManage && !sel.value.length) || canReturn.value || canClose.value || (canManage && po.value.status === 'ordered')));
</script>

<template>
  <div class="page">
    <v-progress-linear v-if="loading && !po" indeterminate color="primary" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <template v-if="po">
      <PageHeader :title="po.number" back="/purchases">
        <template #subtitle>
          <StatusChip :status="po.status" /> <span>{{ po.supplier?.name }}</span> <span>· {{ date(po.order_date) }}</span>
          <span v-if="po.is_import">· {{ $t('po.isImport') }}</span>
          <span v-if="po.rfq">· <router-link :to="`/rfqs/${po.rfq.id}`">{{ $t('rfq.fromRfq', { n: po.rfq.number }) }}</router-link></span>
          <v-chip v-if="unpriced.length" size="small" color="warning" variant="tonal" prepend-icon="mdi-tag-off-outline" class="ml-1">{{ $t('po.unpricedChip', { n: unpriced.length }) }}</v-chip>
        </template>
        <!-- ปุ่มรอง + ยกเลิก อยู่ในเมนู ⋮ เหลือปุ่มหลักแดงทึบหนึ่งปุ่ม (UX audit F8 · กฎแดง) -->
        <v-btn v-if="canManage && sel.length" variant="outlined" prepend-icon="mdi-repeat" @click="reorderPO">{{ $t('po.reorderSelected', { n: sel.length }) }}</v-btn>
        <v-menu v-if="moreActions">
          <template #activator="{ props: mp }"><v-btn v-bind="mp" variant="outlined" prepend-icon="mdi-dots-vertical">{{ $t('c.more') }}</v-btn></template>
          <v-list density="comfortable">
            <v-list-item v-if="showMoney" prepend-icon="mdi-printer-outline" :title="$t('c.print')" @click="print = true" />
            <v-list-item v-if="canManage && !sel.length" prepend-icon="mdi-repeat" :title="$t('ph.reorder')" @click="reorderPO" />
            <v-list-item v-if="canReturn" prepend-icon="mdi-keyboard-return" :title="$t('po.returnToSupplier')" @click="openReturn" />
            <v-list-item v-if="canClose" prepend-icon="mdi-package-variant-closed-check" :title="$t('po.closeRemaining')" @click="openClose" />
            <v-divider v-if="canManage && po.status === 'ordered'" class="my-1" />
            <v-list-item v-if="canManage && po.status === 'ordered'" prepend-icon="mdi-close-circle-outline" base-color="error" :disabled="busy" :title="$t('po.cancel')" @click="cancelPO" />
          </v-list>
        </v-menu>
        <v-btn v-if="app.can('purchase.pay') && po.status !== 'cancelled' && unpaid > 0" :variant="open && app.can('purchase.receive') ? 'outlined' : 'flat'" :color="open && app.can('purchase.receive') ? undefined : 'primary'" prepend-icon="mdi-cash" @click="openPay">{{ $t('po.pay') }}</v-btn>
        <v-btn v-if="app.can('purchase.pay') && refundDue > 0" variant="flat" color="primary" prepend-icon="mdi-cash-refund" @click="openRefund">{{ $t('po.refund') }}</v-btn>
        <!-- ปุ่มแก้ราคาเห็นตลอดจนกว่าจะรับของ/จ่ายเงิน (เดิมซ่อนในเมนู ⋮) · ยังไม่มีราคา = ปุ่มหลัก -->
        <v-btn v-if="canEdit" :variant="unpriced.length ? 'flat' : 'outlined'" :color="unpriced.length ? 'primary' : undefined" prepend-icon="mdi-tag-edit-outline" :title="$t('po.editPricesHint')" data-testid="po-edit-prices" @click="openEdit">{{ unpriced.length ? $t('po.enterPrices') : $t('po.editPrices') }}</v-btn>
        <v-btn v-if="app.can('purchase.receive') && open" :variant="unpriced.length ? 'outlined' : 'flat'" :color="unpriced.length ? undefined : 'primary'" :disabled="unpriced.length > 0" prepend-icon="mdi-package-down" @click="openReceive">{{ $t('po.receive') }}</v-btn>
      </PageHeader>

      <v-alert v-if="unpriced.length && open" type="warning" variant="tonal" class="mb-4" icon="mdi-tag-off-outline">
        {{ $t('po.unpricedAlert', { n: unpriced.length }) }}
      </v-alert>
      <v-alert v-if="po.closed_at" type="info" variant="tonal" class="mb-4" icon="mdi-package-variant-closed-check">
        <strong>{{ $t('po.closedInfo') }}</strong> · {{ date(po.closed_at) }} · {{ po.close_note }}
        <span v-if="showMoney"> · {{ $t('po.closedPayHint') }}</span>
      </v-alert>
      <div class="layout">
        <div class="d-flex flex-column ga-4">
          <div class="card">
            <v-table v-stack>
              <thead>
                <tr>
                  <th v-if="canManage" class="pick"><v-checkbox-btn :model-value="sel.length === po.items.length" :indeterminate="sel.length > 0 && sel.length < po.items.length" :aria-label="$t('ph.reorder')" density="compact" @update:model-value="(v) => (sel = v ? po.items.map((i) => i.product_id) : [])" /></th>
                  <th>{{ $t('c.item') }}</th><th>{{ $t('spo.supplierCode') }}</th><th class="num">{{ $t('po.ordered') }}</th><th class="num">{{ $t('po.received') }}</th>
                  <template v-if="showMoney"><th class="num">{{ $t('po.unitPrice') }}</th><th class="num">{{ $t('c.total') }}</th></template>
                </tr>
              </thead>
              <tbody>
                <tr v-for="i in po.items" :key="i.id">
                  <td v-if="canManage" class="pick"><v-checkbox-btn v-model="sel" :value="i.product_id" :aria-label="i.name || i.product?.name" density="compact" /></td>
                  <td>
                    <div class="d-flex align-center ga-2">
                      <img v-if="itemImage(i)" :src="itemImage(i)" alt="" class="thumb" loading="lazy">
                      <div>
                        <div class="font-weight-medium">{{ i.name || i.product?.name }}</div>
                        <div class="small muted"><span class="num">{{ i.sku || i.product?.sku }}</span><template v-if="i.mpn"> · {{ i.mpn }}</template></div>
                        <div v-for="k in i.links || []" :key="k.id" class="small text-info"><v-icon icon="mdi-account-clock-outline" size="13" />
                          {{ $t('sug.forOrder', { n: '' }) }}<router-link v-if="k.order_item?.order && canSeeOrders" :to="`/orders/${k.order_item.order.id}`" class="num">{{ k.order_item.order.number }}</router-link><span v-else class="num">{{ k.order_item?.order?.number }}</span>
                          <template v-if="k.order_item?.order?.customer"> · {{ k.order_item.order.customer.name }}</template> · {{ k.qty }} {{ i.product?.unit || '' }}</div>
                        <div v-if="i.product && i.name && i.product.name !== i.name" class="small muted">{{ $t('ph.nowNamed', { name: i.product.name }) }}</div>
                      </div>
                    </div>
                  </td>
                  <td class="num small">{{ i.supplier_code || '–' }}</td>
                  <td class="num">{{ i.qty }} <span class="small muted">{{ i.purchase_unit }}</span><div v-if="i.conversion_factor > 1" class="small muted">= {{ i.qty * i.conversion_factor }} {{ i.product?.unit }}</div></td>
                  <td class="num" :class="i.received_qty >= i.qty ? 'text-success' : ''">{{ i.received_qty }}<span v-if="i.returned_qty" class="text-warning"> (−{{ i.returned_qty }})</span><div v-if="i.closed_qty" class="small muted">{{ $t('po.closedLine', { n: i.closed_qty }) }}</div></td>
                  <template v-if="showMoney">
                    <td class="num"><span v-if="i.unit_price === null" class="text-warning small font-weight-medium">{{ $t('po.noPriceYet') }}</span><template v-else>{{ cur(i.unit_price, po.currency) }}</template>
                      <div v-if="Number(i.discount_amount)" class="small muted">{{ $t('spo.discount') }} −{{ cur(i.discount_amount, po.currency) }}</div>
                      <div v-if="Number(i.tax_amount)" class="small muted">VAT {{ Number(i.tax_rate) }}% +{{ cur(i.tax_amount, po.currency) }}</div>
                    </td>
                    <td class="num font-weight-medium">{{ i.unit_price === null ? '–' : cur(lineTotal(i), po.currency) }}</td>
                  </template>
                </tr>
              </tbody>
            </v-table>
          </div>

          <div v-for="r in po.receipts" :key="r.id" class="card">
            <div class="card-pad sec-head d-flex align-center flex-wrap ga-2">
              <div><span class="font-weight-bold">{{ $t('po.receipt') }} {{ r.number }}</span> <span class="muted">· {{ date(r.receipt_date) }} · {{ r.warehouse?.name }}</span></div>
              <v-spacer />
              <a v-if="r.attachment_url" :href="r.attachment_url" target="_blank" rel="noopener" class="small attach"><v-icon icon="mdi-paperclip" size="14" /> {{ r.attachment_name || $t('po.attach') }}</a>
              <!-- ใช้บ่อยหลังรับของ: ตั้งราคาขาย, พิมพ์ฉลาก · นาน ๆ ครั้ง (ค่าใช้จ่ายนำเข้า, แนบไฟล์) อยู่ใน ⋮ -->
              <v-btn v-if="app.can('purchase.receive', 'products.manage') && r.items?.length" variant="outlined" size="small" prepend-icon="mdi-barcode" @click="labels.open(r)">{{ $t('lbl.btn') }}</v-btn>
              <v-btn v-if="app.can('products.manage') && app.can('sales.price_override') && r.items?.length" variant="tonal" size="small" color="primary" prepend-icon="mdi-tag-multiple-outline" :to="{ name: 'prices', query: { receipt_id: r.id, receipt_no: r.number } }" data-testid="gr-prices">{{ $t('pg.fromReceipt') }}</v-btn>
              <v-btn v-if="app.can('products.manage') && r.items?.length" variant="tonal" size="small" color="primary" prepend-icon="mdi-shield-check-outline" :to="{ name: 'warranty-grid', query: { receipt_id: r.id, receipt_no: r.number } }" data-testid="gr-warranty">{{ $t('wg.fromReceipt') }}</v-btn>
              <v-menu v-if="canManage || app.can('purchase.receive', 'purchase.manage')" location="bottom end">
                <template #activator="{ props: mp }">
                  <v-btn v-bind="mp" icon="mdi-dots-vertical" variant="text" size="small" :aria-label="$t('c.moreOptions')" :title="$t('c.moreOptions')" data-testid="gr-more" />
                </template>
                <v-list density="compact">
                  <v-list-item v-if="canManage" prepend-icon="mdi-plus" :title="$t('po.addLanded')" @click="openLanded(r)" />
                  <v-list-item v-if="app.can('purchase.receive', 'purchase.manage')" prepend-icon="mdi-paperclip" :title="r.attachment_url ? $t('po.attachReplace') : $t('po.attach')" :subtitle="$t('po.attachHint')" data-testid="gr-attach" @click="pickFile(r)" />
                </v-list>
              </v-menu>
            </div>
            <v-table v-if="r.items?.length" v-stack>
              <thead><tr><th>{{ $t('c.item') }}</th><th class="num">{{ $t('c.qty') }}</th><template v-if="showMoney"><th class="num">{{ $t('po.goodsLak') }}</th><th class="num">{{ $t('po.landedShare') }}</th><th class="num">{{ $t('po.unitCost') }}</th></template></tr></thead>
              <tbody>
                <tr v-for="i in r.items" :key="i.id">
                  <td>{{ i.product?.name }}<div v-if="i.lot_code" class="small muted">{{ $t('po.lotCode') }}: {{ i.lot_code }}</div></td><td class="num">{{ i.qty }}<div v-if="i.conversion_factor > 1" class="small muted">= {{ i.stock_qty }} {{ i.product?.unit }}</div></td>
                  <template v-if="showMoney"><td class="num">{{ thb(i.goods_thb) }}</td><td class="num">{{ thb(i.landed_thb) }}</td><td class="num font-weight-medium">{{ thb(i.unit_cost_thb) }}</td></template>
                </tr>
              </tbody>
            </v-table>
            <div v-if="r.issues?.length" class="card-pad issues">
              <div class="small font-weight-bold text-warning mb-1"><v-icon icon="mdi-alert-outline" size="14" /> {{ $t('po.issues') }}</div>
              <div v-for="x in r.issues" :key="x.id" class="small">
                {{ x.product?.name }} · {{ $t('po.issueLine', { d: x.damaged_qty, r: x.rejected_qty }) }}<span class="muted"> · {{ x.note }}</span>
              </div>
            </div>
            <div v-if="r.landed_costs?.length || Number(r.shipping_amount) || Number(r.charge_amount)" class="card-pad small">
              <span class="muted">{{ $t('po.landed') }}:</span>
              <span v-if="Number(r.shipping_amount)" class="ml-3">{{ $t('po.shipping') }} {{ cur(r.shipping_amount, po.currency) }}</span>
              <span v-if="Number(r.charge_amount)" class="ml-3">{{ $t('po.charge') }} {{ cur(r.charge_amount, po.currency) }}</span>
              <span v-for="c in r.landed_costs" :key="c.id" class="ml-3">{{ $t(`landed.${c.type}`) }} {{ cur(c.amount, c.currency) }}</span>
            </div>
          </div>
        </div>

        <div class="d-flex flex-column ga-4">
          <div v-if="showMoney" class="card card-pad">
            <template v-if="discSum.any">
              <div class="sum-row"><span class="muted">{{ $t('spo.subtotal') }}</span><span class="num">{{ cur(discSum.gross, po.currency) }}</span></div>
              <div class="sum-row"><span class="muted">{{ $t('spo.discount') }}</span><span class="num">− {{ cur(discSum.disc, po.currency) }}</span></div>
            </template>
            <div v-if="Number(po.supplier_charge_amount)" class="sum-row" :title="po.supplier_charge_note || ''"><span class="muted">{{ $t('po.charge') }}</span><span class="num">{{ cur(po.supplier_charge_amount, po.currency) }}</span></div>
            <div v-if="po.supplier_charge_note && Number(po.supplier_charge_amount)" class="small muted">{{ po.supplier_charge_note }}</div>
            <div v-if="Number(po.shipping_amount)" class="sum-row"><span class="muted">{{ $t('po.shipping') }}</span><span class="num">{{ cur(po.shipping_amount, po.currency) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('po.total') }}</span><span class="num">{{ cur(po.total_amount, po.currency) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('po.receivedValue') }}</span><span class="num">{{ cur(po.received_amount, po.currency) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('c.paid') }}</span><span class="num">{{ cur(po.paid_amount, po.currency) }}</span></div>
            <div class="sum-row bal" :class="{ 'text-warning': payable > 0 }"><span>{{ refundDue > 0 ? $t('po.refundDue') : payable < 0 ? $t('po.advance') : $t('po.payable') }}</span><span class="num">{{ cur(Math.abs(payable).toFixed(2), po.currency) }}</span></div>
            <div v-if="po.currency !== 'THB'" class="small muted mt-2">{{ $t('pay.rate') }}: {{ rateLabel(po.currency, po.exchange_rate) }}</div>
          </div>

          <div v-if="po.payments?.length" class="card card-pad">
            <div class="section-title">{{ $t('po.payments') }}</div>
            <div v-for="p in po.payments" :key="p.id" class="pay-row" :class="{ voided: p.status === 'void' }">
              <div><div>{{ p.number }} · {{ date(p.pay_date) }}<span v-if="p.type === 'refund'" class="refund-tag">{{ $t('po.refundTag') }}</span></div><div class="small muted">{{ $t(`method.${p.method}`) }}<span v-if="p.currency !== 'THB'"> · ฿{{ thb(p.amount_thb) }}</span></div></div>
              <v-spacer />
              <span class="num font-weight-medium">{{ p.type === 'refund' ? '− ' : '' }}{{ cur(p.amount, p.currency) }}</span>
              <v-btn v-if="p.status === 'posted' && app.can('purchase.pay')" icon="mdi-cancel" variant="text" size="small" :title="$t('pay.void')" :aria-label="$t('pay.void')" @click="voidPay(p)" />
            </div>
          </div>

          <div v-if="po.returns?.length" class="card card-pad">
            <div class="section-title">{{ $t('po.returns') }}</div>
            <div v-for="r in po.returns" :key="r.id" class="mb-2">
              <div>{{ r.number }} · {{ date(r.return_date) }}</div>
              <div v-for="i in r.items" :key="i.id" class="small muted">
                {{ i.product?.name }} × {{ i.qty }}<template v-if="lotOf(i)"> · {{ $t('ph.fromLot', { gr: lotOf(i).gr, lot: lotOf(i).lot || '–' }) }}</template>
                <template v-if="showMoney && i.amount"> · {{ cur(i.amount, po.currency) }}</template>
              </div>
            </div>
          </div>
          <div v-if="po.note" class="card card-pad"><div class="kpi-label">{{ $t('c.note') }}</div>{{ po.note }}</div>
        </div>
      </div>
    </template>

    <!-- รับสินค้า -->
    <v-dialog v-model="rc.show" max-width="900">
      <v-card v-if="po">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('po.receive') }}</v-card-title>
        <v-card-text class="px-5">
          <v-row dense>
            <v-col cols="12" sm="6"><v-select v-model="rc.warehouse_id" :items="warehouses" item-title="name" item-value="id" :label="$t('stock.warehouse')" /></v-col>
            <v-col v-if="canManage && po.currency !== 'THB'" cols="12" sm="6"><MoneyInput v-model="rc.exchange_rate" :decimals="4" :label="$t('po.rateAtReceipt')" :suffix="rateUnit(po.currency)" /></v-col>
          </v-row>
          <div v-for="l in rc.lines" :key="l.id" class="rc-line">
            <div class="dlg-line">
              <div><div>{{ l.name }}</div><div class="small muted">{{ l.sku }} · {{ $t('po.outstanding', { n: l.left }) }} {{ l.unit }}<template v-if="l.factor > 1"> · {{ $t('ph.inStockUnits', { n: (Number(l.qty) || 0) * l.factor, u: l.stockUnit || '' }) }}</template></div>
                <v-btn variant="text" size="small" density="comfortable" class="px-1 mt-1" :color="l.issue ? 'warning' : undefined" :prepend-icon="l.issue ? 'mdi-chevron-up' : 'mdi-alert-outline'" :aria-expanded="String(l.issue)" @click="l.issue = !l.issue">{{ $t('po.issueToggle') }}</v-btn>
              </div>
              <div class="d-flex ga-2">
                <v-text-field v-model="l.lot_code" :label="$t('po.lotCode')" :placeholder="$t('po.lotHint')" maxlength="40" style="width: 150px" />
                <MoneyInput v-model="l.qty" style="max-width: 120px" :aria-label="$t('po.goodQty')" :label="$t('po.goodQty')" :error-messages="lineOver(l) ? $t('po.overLeft') : ''" />
              </div>
            </div>
            <div v-if="l.issue" class="issue-box">
              <MoneyInput v-model="l.damaged" :label="$t('po.damagedQty')" @update:model-value="fitGood(l)" />
              <MoneyInput v-model="l.rejected" :label="$t('po.rejectedQty')" @update:model-value="fitGood(l)" />
              <v-text-field v-model="l.note" :label="$t('po.issueNote')" maxlength="255" class="issue-note" :error-messages="lineNeedsNote(l) ? $t('err.ISSUE_NOTE_REQUIRED') : ''" />
              <div class="small muted issue-note">{{ $t('po.issueHint') }}</div>
            </div>
          </div>
          <template v-if="canManage">
            <div class="d-flex align-center mt-4 mb-2">
              <div class="section-title mb-0">{{ $t('po.landed') }}</div><v-spacer />
              <v-btn variant="text" size="small" color="primary" prepend-icon="mdi-plus" @click="addCost(rc.costs)">{{ $t('c.add') }}</v-btn>
            </div>
            <div class="small muted mb-2">{{ $t('po.landedHint') }}</div>
            <div v-for="(c, k) in rc.costs" :key="k" class="cost-line">
              <v-select v-model="c.type" :items="landedTypes" :label="$t('c.type')" />
              <v-select v-model="c.currency" :items="app.currencies.map((c) => c.code)" :label="$t('c.currency')" />
              <MoneyInput v-model="c.amount" :decimals="c.currency === 'LAK' ? 0 : 2" :label="$t('c.amount')" />
              <v-select v-model="c.method" :items="methods" :label="$t('pay.method')" />
              <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="rc.costs.splice(k, 1)" />
              <AccountSelect v-model="c.account_id" :method="c.method" :currency="c.currency" class="cost-acct" />
            </div>
          </template>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="rc.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!rcReady" @click="doReceive">{{ $t('po.receive') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ค่าใช้จ่ายนำเข้าเพิ่ม -->
    <v-dialog v-model="lc.show" max-width="900">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('po.addLanded') }} · {{ lc.receipt?.number }}</v-card-title>
        <v-card-text class="px-5">
          <div class="small muted mb-3">{{ $t('po.landedLateHint') }}</div>
          <div v-for="(c, k) in lc.costs" :key="k" class="cost-line">
            <v-select v-model="c.type" :items="landedTypes" :label="$t('c.type')" />
            <v-select v-model="c.currency" :items="app.currencies.map((c) => c.code)" :label="$t('c.currency')" />
            <MoneyInput v-model="c.amount" :decimals="c.currency === 'LAK' ? 0 : 2" :label="$t('c.amount')" />
            <v-select v-model="c.method" :items="methods" :label="$t('pay.method')" />
            <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="lc.costs.splice(k, 1)" />
            <AccountSelect v-model="c.account_id" :method="c.method" :currency="c.currency" class="cost-acct" />
          </div>
          <v-btn variant="text" size="small" color="primary" prepend-icon="mdi-plus" @click="addCost(lc.costs)">{{ $t('c.add') }}</v-btn>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="lc.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!lc.costs.some((c) => c.amount)" @click="doLanded">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- จ่ายเงิน -->
    <v-dialog v-model="pay.show" max-width="460">
      <v-card v-if="po">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ pay.refund ? $t('po.refund') : $t('po.pay') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <v-alert v-if="pay.refund" type="info" variant="tonal" density="compact" class="small">{{ $t('po.refundHint') }}</v-alert>
          <div class="pay-due"><span class="muted">{{ pay.refund ? $t('po.refundDue') : $t('po.unpaid') }}</span><span class="num">{{ cur(payLimit.toFixed(2), po.currency) }}</span></div>
          <MoneyInput v-model="pay.amount" :decimals="po.currency === 'LAK' ? 0 : 2" :label="$t('c.amount')" :suffix="po.currency" />
          <div v-if="payLeft !== null" class="small" :class="payLeft < 0 ? 'text-warning' : 'muted'" aria-live="polite">
            <template v-if="payLeft < 0">{{ $t('po.overUnpaid') }}</template>
            <template v-else-if="payLeft === 0">{{ $t('pay.exact') }}</template>
            <template v-else>{{ $t('pay.remaining') }}: {{ cur((payLeft / 100).toFixed(2), po.currency) }}</template>
          </div>
          <MoneyInput v-if="po.currency !== 'THB'" v-model="pay.exchange_rate" :decimals="4" :label="$t('po.rateAtPay')" :suffix="rateUnit(po.currency)" />
          <v-select v-model="pay.method" :items="methods" :label="$t('pay.method')" />
          <AccountSelect v-model="pay.account_id" :method="pay.method" :currency="po.currency" />
          <v-textarea v-model="pay.note" :label="$t('c.note')" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="pay.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!pay.amount || Number(pay.amount) <= 0 || (pay.refund && Number(pay.amount) > payLimit)" @click="doPay">{{ pay.refund ? $t('po.refundConfirm') : $t('pay.confirm') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- คืน supplier -->
    <v-dialog v-model="rt.show" max-width="640">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('po.returnToSupplier') }}</v-card-title>
        <v-card-text class="px-5">
          <v-select v-model="rt.warehouse_id" :items="warehouses" item-title="name" item-value="id" :label="$t('stock.warehouse')" class="mb-2" />
          <div v-for="l in rt.lines" :key="l.id" class="dlg-line">
            <div><div>{{ l.name }}</div><div class="small muted">{{ $t('sale.canReturn', { n: l.max }) }} {{ l.unit }} · {{ $t('ph.returnLotHint') }}</div></div>
            <MoneyInput v-model="l.qty" style="max-width: 110px" :aria-label="$t('c.qty')" />
          </div>
          <v-textarea v-model="rt.note" :label="$t('c.reason')" class="mt-3" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="rt.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!rt.lines.some((l) => l.qty > 0) || rt.lines.some((l) => l.qty > l.max)" @click="doReturn">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ปิดส่วนที่ค้าง -->
    <v-dialog v-model="cl.show" max-width="520">
      <v-card v-if="po">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('po.closeRemaining') }} · {{ po.number }}</v-card-title>
        <v-card-text class="px-5">
          <p class="mb-3">{{ $t('po.closeText', { n: outstandingLines, q: outstandingQty }) }}</p>
          <v-textarea v-model="cl.note" :label="$t('c.reason')" :placeholder="$t('po.closeReasonHint')" maxlength="255" rows="2" autofocus />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="cl.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="cl.note.trim().length < 3" @click="doClose">{{ $t('po.closeRemaining') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <input ref="fileInput" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden aria-hidden="true" tabindex="-1" @change="onFile">

    <ReceiptLabelsDialog ref="labels" />
    <SmartPoDialog v-if="canManage" ref="spo" :suppliers="suppliers" @saved="load" />
    <v-dialog v-model="print" max-width="900" :persistent="false" class="dlg-view">
      <v-card>
        <v-card-text class="pa-4"><PrintDoc v-if="doc" v-bind="doc" :locale="docLang" /></v-card-text>
        <v-card-actions class="px-5 pb-4 no-print">
          <DocLangToggle :model-value="docLang" @update:model-value="docPick = $event" />
          <v-spacer />
          <DocShare :doc="doc" :phone="po.supplier?.phone || ''" :to="po.supplier?.name || ''" />
          <v-btn variant="text" @click="print = false">{{ $t('c.close') }}</v-btn>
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
.pick { width: 40px; padding-right: 0 !important; }
.thumb { width: 36px; height: 36px; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--c-border); flex: 0 0 36px; }
.sum-row { display: flex; justify-content: space-between; padding: var(--sp-1) 0; }
.sum-row.bal { font-weight: 700; border-top: 1px solid var(--c-border); margin-top: var(--sp-1); padding-top: var(--sp-2); }
.pay-row { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.pay-row.voided { color: var(--c-muted); text-decoration: line-through; }
.refund-tag { margin-left: var(--sp-2); padding: 0 6px; border-radius: 6px; font-size: 12px; background: var(--c-success-soft); color: var(--c-success); }
.dlg-line { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.rc-line .dlg-line { border-bottom: 0; }
.rc-line { border-bottom: 1px solid var(--c-border); }
.issue-box { display: grid; grid-template-columns: 110px 110px minmax(0, 1fr); gap: var(--sp-2); padding: 0 0 var(--sp-3); }
.issue-note { grid-column: 3; }
.issue-box > .small.issue-note { grid-column: 1 / -1; }
@media (max-width: 600px) {
  .issue-box { grid-template-columns: 1fr 1fr; } .issue-note { grid-column: 1 / -1; }
  .rc-line .dlg-line { flex-wrap: wrap; } .rc-line .dlg-line > :last-child { width: 100%; } .rc-line .dlg-line > :last-child > * { flex: 1 1 0; width: auto !important; max-width: none !important; }
}
.issues { border-top: 1px solid var(--c-border); }
.attach { display: inline-flex; align-items: center; gap: 4px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cost-line { display: grid; grid-template-columns: 1.3fr 0.8fr 1.2fr 1fr 36px; gap: var(--sp-2); margin-bottom: var(--sp-2); }
.cost-acct { grid-column: 1 / -1; }
@media (max-width: 600px) { .cost-line { grid-template-columns: 1fr 1fr; } }
.pay-due { display: flex; justify-content: space-between; align-items: baseline; gap: var(--sp-3); padding: var(--sp-3); border-radius: var(--r-sm); background: var(--c-hover); }
.pay-due .num { font-size: var(--fs-lg); font-weight: 700; }
</style>
