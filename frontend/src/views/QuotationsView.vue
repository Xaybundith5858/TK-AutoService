<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { syncQuery } from '../utils/routeQuery';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { withZeroConfirm } from '../utils/zeroPrice';
import { useApp } from '../stores/app';
import { thb, date } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import StatStrip from '../components/StatStrip.vue';
import StatusChip from '../components/StatusChip.vue';
import PrintDoc from '../components/PrintDoc.vue';
import DocLangToggle from '../components/DocLangToggle.vue';
import { useDocLang } from '../utils/docLang';
import DocShare from '../components/DocShare.vue';

const canConvert = computed(() => view.value.q?.status === 'open' && app.can('sales.manage'));
const app = useApp();
const router = useRouter();
const route = useRoute();
const { t } = useI18n();
const { smAndDown } = useDisplay();
const table = ref(null);
const view = ref({ show: false, q: null });
const busy = ref(false);
const status = ref(null);
syncQuery({ status: [status, ['open', 'converted', 'cancelled']] });
const params = computed(() => ({ status: status.value }));
const stats = computed(() => ['open', 'converted', 'cancelled'].map((st, i) => ({
  key: st, label: t(`st.${st}`), icon: ['mdi-file-document-edit-outline', 'mdi-file-check-outline', 'mdi-close-circle-outline'][i],
  tone: ['info', 'success', 'neutral'][i], endpoint: '/quotations', params: { status: st }, filter: { status: st },
})));

const headers = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'quote_date', title: t('c.date') },
  { key: 'customer', title: t('c.customer'), sortable: false }, { key: 'valid_until', title: t('sale.validUntil') },
  { key: 'status', title: t('c.status') }, { key: 'total_thb', title: t('c.total'), align: 'end' },
]);

const { docLang, docPick, dt } = useDocLang(); // ภาษาเอกสาร (กฎ D53)
async function open(id) {
  try { view.value = { show: true, q: await api.get(`/quotations/${id}`) }; } catch (e) { app.fail(e); }
}
onMounted(() => { if (route.query.open) open(route.query.open); });

const doc = computed(() => {
  const q = view.value.q;
  if (!q) return null;
  return {
    title: dt('doc.quotation'), number: q.number,
    meta: [[dt('c.date'), date(q.quote_date)], [dt('sale.validUntil'), q.valid_until && date(q.valid_until)], [dt('sale.salesperson'), q.user?.full_name]],
    party: { label: dt('c.customer'), name: q.customer?.name || dt('c.walkIn'), lines: [q.customer?.address, q.customer?.phone, q.vehicle && [q.vehicle.brand, q.vehicle.model, q.vehicle.plate].filter(Boolean).join(' ')] },
    columns: [
      { key: 'no', title: '#', align: 'c' }, { key: 'description', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' },
      { key: 'price', title: dt('c.unitPrice'), align: 'r' }, ...(q.items.some((i) => Number(i.discount_thb)) ? [{ key: 'discount', title: dt('c.discount'), align: 'r' }] : []), { key: 'total', title: dt('c.total'), align: 'r' }, // ส่วนลดท้ายบิลอยู่ในยอดรวม
    ],
    rows: q.items.map((i, k) => ({ no: k + 1, description: i.description, qty: i.qty, price: thb(i.unit_price_thb), discount: i.discount_thb ? thb(i.discount_thb) : '', total: thb(i.line_total_thb) })),
    totals: [
      ...(q.discount_thb ? [[dt('c.subtotal'), thb(q.subtotal_thb)], [dt('c.discount'), `-${thb(q.discount_thb)}`]] : []),
      [dt('c.grandTotal'), `฿${thb(q.total_thb)}`, true],
      ...(q.vat_thb ? [[dt('sale.vatIncluded', { r: app.settings.vat_rate }), thb(q.vat_thb)]] : []),
    ],
    note: q.note || '', signatures: [dt('doc.signCustomer'), dt('doc.signSeller')],
  };
});

async function convert() {
  if (!(await app.confirm(t('sale.convertTitle'), t('sale.convertText')))) return;
  busy.value = true;
  try { const o = await withZeroConfirm(app, t, (z) => api.post(`/quotations/${view.value.q.id}/convert`, z)); if (!o) return; app.ok(); router.push(`/orders/${o.id}`); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
async function cancel() {
  if (!(await app.confirm(t('sale.cancelQuotation'), view.value.q.number, true))) return;
  busy.value = true;
  try { view.value.q = await api.post(`/quotations/${view.value.q.id}/cancel`); app.ok(); table.value.reload(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
const doPrint = () => window.print();
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.quotations')">
      <v-btn variant="flat" v-if="app.can('sales.manage')" color="primary" prepend-icon="mdi-plus" to="/quotations/new">{{ $t('sale.newQuotation') }}</v-btn>
    </PageHeader>
    <StatStrip :items="stats" :active="status || ''" @pick="(i) => (status = i?.filter.status || null)" />
    <ListTable ref="table" endpoint="/quotations" :headers="headers" :params="params" :active="status ? [{ key: 'status', label: `${$t('c.status')}: ${$t(`st.${status}`)}`, clear: () => (status = null) }] : []" clickable @row="(r) => open(r.id)">
      <template #item.quote_date="{ item }">{{ date(item.quote_date) }}</template>
      <template #item.valid_until="{ item }">{{ date(item.valid_until) }}</template>
      <template #item.customer="{ item }">{{ item.customer?.name || $t('c.walkIn') }}</template>
      <template #item.status="{ item }"><StatusChip :status="item.status" /></template>
      <template #item.total_thb="{ item }"><span class="num">{{ thb(item.total_thb) }}</span></template>
    </ListTable>

    <v-dialog v-model="view.show" max-width="900" :fullscreen="smAndDown" scrollable :persistent="false" class="dlg-view">
      <v-card v-if="view.q" class="q-view">
        <v-card-text class="pa-4"><PrintDoc v-bind="doc" :locale="docLang" /></v-card-text>
        <v-card-actions class="px-5 pb-4 no-print q-actions">
          <StatusChip :status="view.q.status" />
          <v-btn v-if="view.q.sales_order_id" variant="text" color="primary" :to="`/orders/${view.q.sales_order_id}`">{{ $t('sale.viewOrder') }}</v-btn>
          <DocLangToggle :model-value="docLang" @update:model-value="docPick = $event" />
          <v-spacer />
          <DocShare :doc="doc" :phone="view.q.customer?.phone || ''" :to="view.q.customer?.name || ''" />
          <v-btn variant="text" @click="view.show = false">{{ $t('c.close') }}</v-btn>
          <v-btn :variant="canConvert ? 'outlined' : 'flat'" :color="canConvert ? undefined : 'primary'" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
          <v-menu v-if="app.can('sales.manage')" location="top end">
            <template #activator="{ props: mp }"><v-btn v-bind="mp" icon="mdi-dots-vertical" variant="text" :aria-label="$t('c.more')" data-testid="quote-more" /></template>
            <v-list density="compact">
              <v-list-item prepend-icon="mdi-content-copy" :to="`/quotations/new?copy=${view.q.id}`" :title="$t('sale.copyQuotation')" data-testid="copy-quote" />
              <v-list-item v-if="view.q.status === 'open'" base-color="error" prepend-icon="mdi-close-circle-outline" :disabled="busy" :title="$t('sale.cancelQuotation')" @click="cancel" />
            </v-list>
          </v-menu>
          <v-btn v-if="canConvert" variant="flat" color="primary" :loading="busy" @click="convert">{{ $t('sale.convert') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
/* ปุ่มในหน้าต่างใบเสนอราคามีหลายปุ่ม → ขึ้นบรรทัดใหม่แทนการบีบ */
.q-view :deep(.v-card-actions) { flex-wrap: wrap; row-gap: var(--sp-2); }
</style>
