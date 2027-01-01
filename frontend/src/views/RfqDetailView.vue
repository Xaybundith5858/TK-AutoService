<script setup>
// ใบขอราคา (P2, กฎ D47): ส่งให้ supplier → บันทึกใบเสนอราคา → เทียบต่อรายการ → เลือกเอง → สร้าง PO ละ supplier
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, thb, date } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';
import RfqDoc from '../components/RfqDoc.vue';
import { LOCALES } from '../i18n';
import DocShare from '../components/DocShare.vue';
import RfqDialog from '../components/RfqDialog.vue';
import QuoteDialog from '../components/QuoteDialog.vue';

const props = defineProps({ id: { type: [String, Number], required: true } });
const app = useApp();
const router = useRouter();
const { t, locale } = useI18n();
const { smAndDown } = useDisplay();
const canManage = app.can('purchase.manage');
const showMoney = app.can('cost.view');
const canQuote = canManage && showMoney;

const rfq = ref(null);
const loading = ref(false);
const busy = ref(false);
const error = ref('');
const suppliers = ref([]);
const dlg = ref(null);
const qd = ref(null);

async function load() {
  loading.value = true;
  error.value = '';
  try { rfq.value = await api.get(`/rfqs/${props.id}`); } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(async () => {
  await load();
  if (canManage) { try { suppliers.value = (await api.get('/suppliers', { active: 1, limit: 500 })).rows; } catch (e) { app.fail(e); } }
});
async function run(fn, msg) {
  busy.value = true;
  try { const r = await fn(); if (r?.id) rfq.value = r; app.ok(msg); return r; } catch (e) { app.fail(e); return null; } finally { busy.value = false; }
}

const isOpen = computed(() => rfq.value?.status === 'open');
const active = computed(() => (rfq.value?.quotes || []).filter((q) => q.status === 'active'));
const quoteOf = (supplierId) => active.value.find((q) => q.supplier_id === supplierId);
// คอลัมน์เทียบ = supplier ที่ส่งใบเสนอแล้ว เรียงตามลำดับในรายชื่อ RFQ
const columns = computed(() => {
  const order = (rfq.value?.suppliers || []).map((s) => s.supplier_id);
  return [...active.value].sort((a, b) => order.indexOf(a.supplier_id) - order.indexOf(b.supplier_id));
});
const offerOf = (item, quoteId) => item.offers?.find((o) => o.quote_id === quoteId);
const pending = computed(() => (rfq.value?.items || []).filter((i) => i.selected_quote_item_id && !i.po_item_id));
const pendingSuppliers = computed(() => new Set(pending.value.map((i) => i.offers.find((o) => o.quote_item_id === i.selected_quote_item_id)?.supplier_id)).size);
const poOf = (item) => (rfq.value?.purchase_orders || []).find((p) => item.po_item_id && p.id && item.offers.some((o) => o.quote_item_id === item.selected_quote_item_id && o.supplier_id === p.supplier_id));
const missingRates = computed(() => Object.entries(rfq.value?.compare_rates || {}).filter(([, r]) => r == null).map(([c]) => c));

async function pick(item, offer) {
  if (!isOpen.value || item.po_item_id || !canQuote) return;
  const qid = item.selected_quote_item_id === offer.quote_item_id ? null : offer.quote_item_id;
  await run(() => api.put(`/rfqs/${props.id}/selection`, { items: [{ rfq_item_id: item.id, quote_item_id: qid }] }), qid ? t('rfq.picked') : t('rfq.unpicked'));
}
async function createPOs() {
  if (!(await app.confirm(t('rfq.createPoTitle'), t('rfq.createPoConfirm', { n: pendingSuppliers.value })))) return;
  busy.value = true;
  try {
    let out;
    try { out = await api.post(`/rfqs/${props.id}/create-po`, {}); } catch (e) {
      if (e.code !== 'QUOTE_EXPIRED') throw e;
      const names = (e.details?.quotes || []).map((q) => active.value.find((x) => x.id === q.id)?.supplier?.name).filter(Boolean).join(', ');
      if (!(await app.confirm(t('rfq.expiredTitle'), t('rfq.expiredConfirm', { s: names }), true))) return;
      out = await api.post(`/rfqs/${props.id}/create-po`, { confirm_expired: true });
    }
    rfq.value = out.rfq;
    app.ok(t('rfq.poCreated', { n: out.purchase_order_ids.length }));
    if (out.purchase_order_ids.length === 1) router.push(`/purchases/${out.purchase_order_ids[0]}`);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
async function voidQuote(q) {
  if (!(await app.confirm(t('rfq.voidQuote'), q.supplier?.name, true))) return;
  await run(() => api.post(`/rfqs/${props.id}/quotes/${q.id}/void`));
}
async function setStatus(kind) {
  if (!(await app.confirm(t(kind === 'cancel' ? 'rfq.cancel' : 'rfq.close'), rfq.value.number, kind === 'cancel'))) return;
  await run(() => api.post(`/rfqs/${props.id}/${kind}`));
}

// ----- พิมพ์ใบขอราคาต่อ supplier (ไม่มีราคา มีช่องว่างให้เติม) -----
const printFor = ref(null);
// เอกสารที่ส่งให้ supplier (RfqDoc): ภาษาเอกสาร + เงื่อนไขที่ขอให้ระบุ เลือกตอนพิมพ์ จำไว้ในเครื่องนี้ (ไม่เก็บในฐานข้อมูล)
const TERM_KEYS = ['validity', 'payment', 'lead', 'delivery', 'vat', 'shipping'];
const readPref = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const savePref = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ไม่มีที่เก็บ = ใช้ค่าเดิม */ } };
const docLang = ref(readPref('tk_rfq_doc_lang', null) || locale.value || 'lo');
const docTerms = ref(readPref('tk_rfq_doc_terms', TERM_KEYS));
watch(docLang, (v) => savePref('tk_rfq_doc_lang', v));
watch(docTerms, (v) => savePref('tk_rfq_doc_terms', v), { deep: true });
const printSupplier = computed(() => (printFor.value && rfq.value ? rfq.value.suppliers.find((x) => x.supplier_id === printFor.value.id)?.supplier || printFor.value : null));
const doc = computed(() => (printSupplier.value ? { title: t('doc.rfq'), number: [rfq.value.number, printSupplier.value.code].filter(Boolean).join('-') } : null));
const shopInfoMissing = computed(() => !app.settings?.shop_address || !app.settings?.shop_phone);
const doPrint = () => window.print();
const moreActions = computed(() => !!rfq.value && (rfq.value.suppliers.length || (canManage && isOpen.value)));
</script>

<template>
  <div class="page">
    <v-progress-linear v-if="loading && !rfq" indeterminate color="primary" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <template v-if="rfq">
      <PageHeader :title="rfq.number" :back="{ path: '/purchases', query: { tab: 'rfq' } }">
        <template #subtitle>
          <StatusChip :status="rfq.status" /> <span>· {{ date(rfq.rfq_date) }}</span>
          <span v-if="rfq.needed_by">· {{ $t('rfq.neededBy') }} {{ date(rfq.needed_by) }}</span>
          <span>· {{ rfq.user?.full_name }}</span>
        </template>
        <v-menu v-if="moreActions">
          <template #activator="{ props: mp }"><v-btn v-bind="mp" variant="outlined" prepend-icon="mdi-dots-vertical">{{ $t('c.more') }}</v-btn></template>
          <v-list density="comfortable">
            <v-list-item v-for="s in rfq.suppliers" :key="s.id" prepend-icon="mdi-printer-outline" :title="$t('rfq.printFor', { s: s.supplier?.name })" @click="printFor = s.supplier" />
            <template v-if="canManage && isOpen">
              <v-list-item prepend-icon="mdi-pencil-outline" :title="$t('c.edit')" @click="dlg.openEdit(rfq)" />
              <v-divider class="my-1" />
              <v-list-item prepend-icon="mdi-check-circle-outline" :title="$t('rfq.close')" :disabled="busy" @click="setStatus('close')" />
              <v-list-item prepend-icon="mdi-close-circle-outline" base-color="error" :title="$t('rfq.cancel')" :disabled="busy" @click="setStatus('cancel')" />
            </template>
          </v-list>
        </v-menu>
        <v-btn v-if="canQuote && isOpen" :variant="pending.length ? 'outlined' : 'flat'" :color="pending.length ? undefined : 'primary'" prepend-icon="mdi-file-document-edit-outline" @click="qd.open()">{{ $t('rfq.addQuote') }}</v-btn>
        <v-btn v-if="canQuote && isOpen && pending.length" variant="flat" color="primary" prepend-icon="mdi-cart-arrow-right" :loading="busy" @click="createPOs">{{ $t('rfq.createPo', { n: pendingSuppliers }) }}</v-btn>
      </PageHeader>

      <div v-if="rfq.note" class="card card-pad mb-4 small"><span class="muted">{{ $t('c.note') }}:</span> {{ rfq.note }}</div>

      <!-- ผู้ขายที่ถามราคา + สถานะใบเสนอ -->
      <div class="sup-grid mb-4">
        <div v-for="s in rfq.suppliers" :key="s.id" class="card card-pad sup">
          <div class="d-flex align-center ga-2">
            <div class="flex-grow-1 min-w-0">
              <div class="font-weight-bold text-truncate">{{ s.supplier?.name }}</div>
              <div class="small muted">{{ s.supplier?.code }} · {{ s.supplier?.currency }}</div>
            </div>
            <v-btn icon="mdi-printer-outline" variant="text" size="small" :aria-label="$t('rfq.printFor', { s: s.supplier?.name })" @click="printFor = s.supplier" />
          </div>
          <template v-if="quoteOf(s.supplier_id)">
            <div class="mt-2 small">
              <span class="tag tone-success">{{ $t('rfq.received') }}</span>
              <span v-if="quoteOf(s.supplier_id).expired" class="tag tone-warning ml-1">{{ $t('rfq.expired') }}</span>
              <span class="muted"> {{ date(quoteOf(s.supplier_id).quote_date) }}<template v-if="quoteOf(s.supplier_id).quote_ref"> · {{ quoteOf(s.supplier_id).quote_ref }}</template></span>
            </div>
            <div v-if="showMoney" class="mt-1"><span class="num font-weight-bold">{{ cur(quoteOf(s.supplier_id).quote_total, quoteOf(s.supplier_id).currency) }}</span>
              <span v-if="Number(quoteOf(s.supplier_id).shipping_amount)" class="small muted"> ({{ $t('rfq.inclShipping', { a: cur(quoteOf(s.supplier_id).shipping_amount, quoteOf(s.supplier_id).currency) }) }})</span>
            </div>
            <div class="small muted">
              <template v-if="quoteOf(s.supplier_id).valid_until">{{ $t('rfq.validUntil') }} {{ date(quoteOf(s.supplier_id).valid_until) }}</template>
              <template v-if="quoteOf(s.supplier_id).lead_days != null"> · {{ $t('rfq.leadN', { n: quoteOf(s.supplier_id).lead_days }) }}</template>
            </div>
            <div class="d-flex flex-wrap ga-1 mt-2">
              <v-btn v-if="quoteOf(s.supplier_id).attachment_url" :href="quoteOf(s.supplier_id).attachment_url" target="_blank" rel="noopener" size="small" variant="tonal" prepend-icon="mdi-paperclip">{{ $t('rfq.viewFile') }}</v-btn>
              <v-btn v-if="canQuote && isOpen" size="small" variant="text" color="primary" prepend-icon="mdi-pencil-outline" @click="qd.open(s.supplier_id)">{{ $t('rfq.editQuote') }}</v-btn>
              <v-btn v-if="canQuote && isOpen" size="small" variant="text" prepend-icon="mdi-close" @click="voidQuote(quoteOf(s.supplier_id))">{{ $t('rfq.voidQuote') }}</v-btn>
            </div>
          </template>
          <template v-else>
            <div class="mt-2 small muted">{{ $t('rfq.noQuote') }}</div>
            <v-btn v-if="canQuote && isOpen" class="mt-2" size="small" variant="tonal" color="primary" prepend-icon="mdi-plus" @click="qd.open(s.supplier_id)">{{ $t('rfq.addQuote') }}</v-btn>
          </template>
        </div>
      </div>

      <!-- ตารางเทียบราคา -->
      <div class="card mb-4">
        <div class="card-pad pb-0">
          <div class="font-weight-bold">{{ $t('rfq.compare') }}</div>
          <div class="small muted">{{ $t('rfq.compareHint') }}</div>
          <v-alert v-for="c in missingRates" :key="c" type="warning" variant="tonal" density="compact" class="mt-2">{{ $t('rfq.noRate', { c }) }}</v-alert>
          <div v-if="isOpen && columns.length" class="small mt-2">{{ $t('rfq.selectedSum', { n: rfq.items.filter((i) => i.selected_quote_item_id).length, t: rfq.items.length }) }}</div>
        </div>
        <div v-if="!columns.length" class="card-pad muted small">{{ $t('rfq.noQuotesYet') }}</div>

        <!-- จอกว้าง: แถว = สินค้า, คอลัมน์ = supplier -->
        <div v-else-if="!smAndDown" class="cmp-wrap">
          <table class="cmp">
            <thead>
              <tr>
                <th>{{ $t('c.item') }}</th><th class="num">{{ $t('c.qty') }}</th>
                <th v-for="q in columns" :key="q.id">{{ q.supplier?.name }}<div class="small muted font-weight-regular">{{ q.currency }}<template v-if="q.expired"> · <span class="text-warning">{{ $t('rfq.expired') }}</span></template></div></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="i in rfq.items" :key="i.id">
                <td>
                  <div class="font-weight-medium">{{ i.product?.name }}</div>
                  <div class="small muted"><span class="num sku">{{ i.product?.sku }}</span></div>
                  <router-link v-if="i.po_item_id && poOf(i)" :to="`/purchases/${poOf(i).id}`" class="small">{{ $t('rfq.ordered', { po: poOf(i).number }) }}</router-link>
                </td>
                <td class="num">{{ i.qty }} <span class="small muted">{{ i.product?.unit }}</span></td>
                <td v-for="q in columns" :key="q.id" class="cell" :class="{ sel: offerOf(i, q.id) && i.selected_quote_item_id === offerOf(i, q.id).quote_item_id }">
                  <template v-if="offerOf(i, q.id)?.unit_price != null">
                    <div class="num font-weight-bold">{{ showMoney ? cur(offerOf(i, q.id).unit_net, q.currency) : '–' }}</div>
                    <div v-if="showMoney && q.currency !== 'THB' && offerOf(i, q.id).unit_net_thb != null" class="small muted num">≈ {{ thb(offerOf(i, q.id).unit_net_thb) }} ฿</div>
                    <div class="small muted">
                      <template v-if="offerOf(i, q.id).qty !== i.qty">{{ $t('rfq.offersN', { n: offerOf(i, q.id).qty }) }} · </template>
                      <template v-if="offerOf(i, q.id).lead_days != null">{{ $t('rfq.leadN', { n: offerOf(i, q.id).lead_days }) }}</template>
                    </div>
                    <div v-if="showMoney && offerOf(i, q.id).last_price != null" class="small muted">{{ $t('rfq.last') }} {{ cur(offerOf(i, q.id).last_price, offerOf(i, q.id).last_currency) }}</div>
                    <div class="d-flex align-center flex-wrap ga-1 mt-1">
                      <span v-if="offerOf(i, q.id).lowest" class="tag tone-success">{{ $t('rfq.lowest') }}</span>
                      <v-btn
                        v-if="canQuote && isOpen && !i.po_item_id" size="small" :variant="i.selected_quote_item_id === offerOf(i, q.id).quote_item_id ? 'flat' : 'outlined'"
                        :color="i.selected_quote_item_id === offerOf(i, q.id).quote_item_id ? 'secondary' : undefined" :disabled="busy"
                        :prepend-icon="i.selected_quote_item_id === offerOf(i, q.id).quote_item_id ? 'mdi-check' : undefined" @click="pick(i, offerOf(i, q.id))"
                      >{{ i.selected_quote_item_id === offerOf(i, q.id).quote_item_id ? $t('rfq.pickedShort') : $t('rfq.pick') }}</v-btn>
                      <span v-else-if="i.selected_quote_item_id === offerOf(i, q.id).quote_item_id" class="tag"><v-icon icon="mdi-check" size="12" /> {{ $t('rfq.pickedShort') }}</span>
                    </div>
                  </template>
                  <span v-else class="small muted">{{ $t('rfq.notOffered') }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- มือถือ: การ์ดต่อสินค้า ราคาแต่ละ supplier เรียงลงมา -->
        <div v-else class="cmp-cards">
          <div v-for="i in rfq.items" :key="i.id" class="cmp-card">
            <div class="font-weight-medium">{{ i.product?.name }}</div>
            <div class="small muted"><span class="num sku">{{ i.product?.sku }}</span> · {{ $t('c.qty') }} {{ i.qty }} {{ i.product?.unit }}</div>
            <router-link v-if="i.po_item_id && poOf(i)" :to="`/purchases/${poOf(i).id}`" class="small">{{ $t('rfq.ordered', { po: poOf(i).number }) }}</router-link>
            <div v-for="q in columns" :key="q.id" class="offer" :class="{ sel: offerOf(i, q.id) && i.selected_quote_item_id === offerOf(i, q.id).quote_item_id }">
              <div class="flex-grow-1 min-w-0">
                <div class="small font-weight-medium text-truncate">{{ q.supplier?.name }} <span v-if="q.expired" class="text-warning">· {{ $t('rfq.expired') }}</span></div>
                <template v-if="offerOf(i, q.id)?.unit_price != null">
                  <div class="num font-weight-bold">{{ showMoney ? cur(offerOf(i, q.id).unit_net, q.currency) : '–' }}
                    <span v-if="showMoney && q.currency !== 'THB' && offerOf(i, q.id).unit_net_thb != null" class="small muted font-weight-regular">≈ {{ thb(offerOf(i, q.id).unit_net_thb) }} ฿</span>
                  </div>
                  <span v-if="offerOf(i, q.id).lowest" class="tag tone-success">{{ $t('rfq.lowest') }}</span>
                </template>
                <div v-else class="small muted">{{ $t('rfq.notOffered') }}</div>
              </div>
              <v-btn
                v-if="canQuote && isOpen && !i.po_item_id && offerOf(i, q.id)?.unit_price != null" :variant="i.selected_quote_item_id === offerOf(i, q.id).quote_item_id ? 'flat' : 'outlined'"
                :color="i.selected_quote_item_id === offerOf(i, q.id).quote_item_id ? 'secondary' : undefined" :disabled="busy" min-height="40" @click="pick(i, offerOf(i, q.id))"
              >{{ i.selected_quote_item_id === offerOf(i, q.id).quote_item_id ? $t('rfq.pickedShort') : $t('rfq.pick') }}</v-btn>
            </div>
          </div>
        </div>
      </div>

      <!-- PO ที่สร้างจากใบขอราคานี้ -->
      <div v-if="rfq.purchase_orders.length" class="card card-pad">
        <div class="font-weight-bold mb-2">{{ $t('rfq.pos') }}</div>
        <div v-for="p in rfq.purchase_orders" :key="p.id" class="po-row">
          <router-link :to="`/purchases/${p.id}`" class="font-weight-medium nowrap">{{ p.number }}</router-link>
          <StatusChip :status="p.status" />
          <span class="muted small po-sup">{{ p.supplier?.name }} · {{ date(p.order_date) }}</span>
          <span v-if="showMoney" class="num nowrap po-amt">{{ cur(p.total_amount, p.currency) }}</span>
        </div>
      </div>
    </template>

    <RfqDialog v-if="canManage" ref="dlg" :suppliers="suppliers" @saved="(r) => (rfq = r)" />
    <QuoteDialog v-if="canQuote && rfq" ref="qd" :rfq="rfq" :suppliers="suppliers" @saved="(r) => (rfq = r)" />
    <v-dialog :model-value="!!printFor" max-width="900" class="dlg-view" @update:model-value="(v) => !v && (printFor = null)">
      <v-card>
        <v-card-text class="pa-4">
          <div class="doc-opts no-print">
            <span class="small muted">{{ $t('rfqd.lang') }}</span>
            <v-btn-toggle v-model="docLang" mandatory divided variant="outlined" density="comfortable" color="primary" :aria-label="$t('rfqd.lang')">
              <v-btn v-for="l in LOCALES" :key="l.code" :value="l.code">{{ l.name }}</v-btn>
            </v-btn-toggle>
            <v-menu :close-on-content-click="false">
              <template #activator="{ props: tp }"><v-btn v-bind="tp" variant="outlined" prepend-icon="mdi-format-list-checks">{{ $t('rfqd.showTerms') }} ({{ docTerms.length }})</v-btn></template>
              <v-list density="compact" select-strategy="classic" :selected="docTerms" @update:selected="(v) => (docTerms = v)">
                <v-list-item v-for="k in TERM_KEYS" :key="k" :value="k" :title="$t(`rfqd.t.${k}`)">
                  <template #prepend="{ isSelected }"><v-checkbox-btn :model-value="isSelected" tabindex="-1" /></template>
                </v-list-item>
              </v-list>
            </v-menu>
          </div>
          <v-alert v-if="shopInfoMissing" type="warning" variant="tonal" density="compact" class="mb-3 no-print">
            {{ $t('rfqd.noShopInfo') }} <router-link v-if="app.can('settings.manage')" to="/settings" class="link">{{ $t('nav.settings') }}</router-link>
          </v-alert>
          <RfqDoc v-if="printSupplier" :rfq="rfq" :supplier="printSupplier" :locale="docLang" :terms="docTerms" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4 no-print">
          <v-spacer />
          <DocShare v-if="doc" :doc="doc" :phone="printFor?.phone || ''" :to="printFor?.name || ''" />
          <v-btn variant="text" @click="printFor = null">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.doc-opts { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2); margin-bottom: var(--sp-3); }
.sup-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr)); gap: var(--sp-3); }
.min-w-0 { min-width: 0; }
.tag { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.cmp-wrap { overflow-x: auto; }
.cmp { width: 100%; border-collapse: collapse; }
.cmp th, .cmp td { padding: var(--sp-3); border-top: 1px solid var(--c-border); text-align: left; vertical-align: top; }
.cmp th { font-size: 13px; color: var(--c-muted); font-weight: 600; white-space: nowrap; }
.cmp th:first-child, .cmp td:first-child { position: sticky; left: 0; background: var(--c-surface); min-width: 220px; }
.cmp .num { text-align: right; }
.cmp td.cell { min-width: 170px; }
.cmp td.sel, .offer.sel { background: rgba(var(--v-theme-secondary), .12); box-shadow: inset 3px 0 0 rgb(var(--v-theme-secondary)); }
.cmp-cards { padding: var(--sp-2) var(--sp-4) var(--sp-4); }
.cmp-card { padding: var(--sp-3) 0; border-top: 1px solid var(--c-border); }
.po-row { display: flex; align-items: center; flex-wrap: wrap; column-gap: var(--sp-2); row-gap: 2px; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.po-row:first-of-type { border-top: 0; }
.po-sup { flex: 1 1 auto; min-width: 0; }
.po-amt { margin-left: auto; }
.nowrap { white-space: nowrap; }
@media (max-width: 599px) { .po-sup { order: 3; flex-basis: 100%; } }
.offer { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2); margin-top: var(--sp-2); border: 1px solid var(--c-border); border-radius: 8px; }
</style>
