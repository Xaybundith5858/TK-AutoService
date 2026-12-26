<script setup>
// แนะนำสั่งซื้อ (P3, กฎ C52–C54): ใกล้หมด/หมด + ของกำลังมา + ลูกค้าสั่งจอง/อะไหล่งานซ่อม → จำนวนแนะนำ (แก้ได้)
// เลือกหลายรายการ → สร้างใบสั่งซื้อ (ทีละ supplier, ผูกบิลสั่งจองให้เอง) หรือ ใบขอราคา · ระบบไม่สั่งเอง ไม่จองสต็อก (D45)
import { ref, computed, watch, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '../api';
import { useApp } from '../stores/app';
import { cur, date } from '../utils/format';
import MoneyInput from './MoneyInput.vue';

const props = defineProps({ suppliers: { type: Array, default: () => [] }, canRfq: { type: Boolean, default: true } });
const emit = defineEmits(['create-po', 'create-rfq']);
const app = useApp();
const { t } = useI18n();
const { smAndDown } = useDisplay();
const showMoney = app.can('cost.view');
const canManage = app.can('purchase.manage');

const rows = ref([]);
const loading = ref(false);
const loaded = ref(false);
const q = ref('');
const supplierId = ref(null);
const picked = ref(new Set());
const open = ref(new Set()); // แถวที่เปิดดูบิลสั่งจอง

async function load() {
  loading.value = true;
  try {
    const d = await api.get('/purchase-suggestions', { q: q.value.trim() || undefined, supplier_id: supplierId.value || undefined });
    rows.value = d.rows.map((r) => ({ ...r, qty: r.suggested, sup: r.supplier_id }));
    picked.value = new Set();
    loaded.value = true;
  } catch (e) { app.fail(e); } finally { loading.value = false; }
}
let timer = null;
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 300); });
watch(supplierId, load);
onMounted(load);
defineExpose({ load });

const supplierItems = computed(() => props.suppliers.map((s) => ({ value: s.id, title: s.name })));
const supName = (id) => props.suppliers.find((s) => s.id === id)?.name || '';
const flip = (set, id) => { const n = new Set(set.value); if (n.has(id)) n.delete(id); else n.add(id); set.value = n; };
const togglePick = (id) => flip(picked, id);
const toggleOpen = (id) => flip(open, id);
const allPicked = computed(() => rows.value.length > 0 && rows.value.every((r) => picked.value.has(r.product_id)));
const togglePickAll = () => { picked.value = allPicked.value ? new Set() : new Set(rows.value.map((r) => r.product_id)); };
const chosen = computed(() => rows.value.filter((r) => picked.value.has(r.product_id) && Number(r.qty) > 0));
const counts = computed(() => ({ total: rows.value.length, customer: rows.value.filter((r) => r.reason === 'customer').length }));

/** ผูกบิลสั่งจองที่ยังไม่มี PO (เรียงตามวันที่บิล) ไม่เกินจำนวนที่จะสั่ง */
function linksOf(r) {
  let left = Number(r.qty) || 0;
  const out = [];
  for (const p of r.preorders) {
    const free = p.outstanding - p.linked;
    const q2 = Math.min(free, left);
    if (q2 > 0) { out.push({ order_item_id: p.order_item_id, qty: q2 }); left -= q2; }
  }
  return out;
}
const groups = computed(() => {
  const m = new Map();
  for (const r of chosen.value) { if (!r.sup) continue; if (!m.has(r.sup)) m.set(r.sup, []); m.get(r.sup).push(r); }
  return [...m.entries()].map(([id, list]) => ({ id, name: supName(id), list }));
});
const noSupplier = computed(() => chosen.value.filter((r) => !r.sup).length);

function createPo(g) {
  emit('create-po', g.id, g.list.map((r) => ({ product_id: r.product_id, qty: Number(r.qty), links: linksOf(r) })));
}
function createRfq() {
  emit('create-rfq', {
    supplier_ids: [...new Set(chosen.value.map((r) => r.sup).filter(Boolean))],
    items: chosen.value.map((r) => ({ product: { id: r.product_id, sku: r.sku, name: r.name, unit: r.unit }, qty: Number(r.qty) })),
  });
}
const REASON = { customer: ['tone-info', 'mdi-account-clock-outline'], out: ['tone-error', 'mdi-close-circle-outline'], low: ['tone-warning', 'mdi-alert-outline'] };
</script>

<template>
  <div>
    <div class="small muted mb-3">{{ $t('sug.hint') }}</div>
    <div class="filters mb-3">
      <v-text-field v-model="q" :label="$t('c.search')" prepend-inner-icon="mdi-magnify" clearable hide-details density="compact" class="f-q" @click:clear="q = ''" />
      <v-autocomplete v-model="supplierId" :items="supplierItems" :label="$t('sug.supplier')" clearable hide-details density="compact" class="f-sup" />
      <div class="small muted f-sum" aria-live="polite">
        <template v-if="loaded">{{ $t('sug.count', { n: counts.total }) }}<template v-if="counts.customer"> · {{ $t('sug.countCustomer', { n: counts.customer }) }}</template></template>
      </div>
    </div>

    <div v-if="loading && !loaded" class="card card-pad"><v-skeleton-loader type="table-row@4" /></div>
    <div v-else-if="!rows.length" class="card card-pad empty">
      <v-icon icon="mdi-check-circle-outline" size="28" class="mb-2" />
      <div class="font-weight-medium">{{ $t('sug.none') }}</div>
      <div class="small muted">{{ $t('sug.noneHint') }}</div>
    </div>

    <!-- desktop -->
    <div v-else-if="!smAndDown" class="card tbl-wrap" :class="{ busy: loading }">
      <table class="sug">
        <thead>
          <tr>
            <th v-if="canManage" class="ck"><v-checkbox-btn :model-value="allPicked" :aria-label="$t('sug.pickAll')" density="compact" @update:model-value="togglePickAll" /></th>
            <th>{{ $t('c.item') }}</th>
            <th class="num">{{ $t('sug.onHand') }}</th>
            <th class="num">{{ $t('sug.incoming') }}</th>
            <th class="num">{{ $t('sug.demand') }}</th>
            <th class="num">{{ $t('sug.minTarget') }}</th>
            <th class="num q-col">{{ $t('sug.qty') }}</th>
            <th>{{ $t('po.supplier') }}</th>
            <th v-if="showMoney" class="num">{{ $t('spo.last') }}</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="r in rows" :key="r.product_id">
            <tr :class="{ on: picked.has(r.product_id) }">
              <td v-if="canManage" class="ck"><v-checkbox-btn :model-value="picked.has(r.product_id)" :aria-label="r.name" density="compact" @update:model-value="togglePick(r.product_id)" /></td>
              <td>
                <div class="font-weight-medium">{{ r.name }}</div>
                <div class="small muted"><span class="num sku">{{ r.sku }}</span>
                  <span class="tag ml-1" :class="REASON[r.reason][0]"><v-icon :icon="REASON[r.reason][1]" size="12" /> {{ $t(`sug.reason.${r.reason}`) }}</span>
                </div>
              </td>
              <td class="num">{{ r.on_hand }}</td>
              <td class="num" :class="{ muted: !r.incoming }">{{ r.incoming }}</td>
              <td class="num">
                <button v-if="r.demand" type="button" class="link-btn num" :aria-expanded="open.has(r.product_id)" @click="toggleOpen(r.product_id)">{{ r.demand }} <v-icon :icon="open.has(r.product_id) ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="14" /></button>
                <span v-else class="muted">0</span>
              </td>
              <td class="num">{{ r.is_stocked ? `${r.min_stock} / ${r.target}` : $t('sug.notStocked') }}</td>
              <td class="num q-col">
                <MoneyInput v-if="canManage" v-model="r.qty" density="compact" hide-details :suffix="r.unit || ''" :aria-label="$t('sug.qty')" />
                <span v-else class="font-weight-bold">{{ r.suggested }}</span>
              </td>
              <td class="sup-col">
                <v-autocomplete v-if="canManage" v-model="r.sup" :items="supplierItems" density="compact" hide-details :placeholder="$t('sug.pickSupplier')" :aria-label="$t('po.supplier')" />
                <span v-else>{{ r.supplier?.name || '–' }}</span>
              </td>
              <td v-if="showMoney" class="num">
                <template v-if="r.last_price != null">{{ cur(r.last_price, r.last_currency) }}<div class="small muted">{{ date(r.last_date) }}</div></template>
                <span v-else class="muted">–</span>
              </td>
            </tr>
            <tr v-if="open.has(r.product_id)" class="sub">
              <td :colspan="(canManage ? 1 : 0) + (showMoney ? 8 : 7)">
                <div v-if="r.repair_qty" class="small">{{ $t('sug.repairParts', { n: r.repair_qty }) }}</div>
                <div v-for="p in r.preorders" :key="p.order_item_id" class="small pre">
                  <router-link :to="`/orders/${p.order_id}`" class="num">{{ p.number }}</router-link>
                  <span>{{ p.customer_name || '–' }} · {{ date(p.order_date) }}</span>
                  <span class="num">{{ $t('sug.outstanding', { n: p.outstanding }) }}</span>
                  <span class="num" :class="p.linked ? 'text-success' : 'muted'">{{ $t('sug.linked', { n: p.linked }) }}</span>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <!-- mobile -->
    <div v-else class="cards" :class="{ busy: loading }">
      <div v-for="r in rows" :key="r.product_id" class="card card-pad m-card" :class="{ on: picked.has(r.product_id) }">
        <div class="d-flex align-start ga-2">
          <v-checkbox-btn v-if="canManage" :model-value="picked.has(r.product_id)" :aria-label="r.name" density="compact" class="flex-grow-0" @update:model-value="togglePick(r.product_id)" />
          <div class="flex-grow-1 min-w-0">
            <div class="font-weight-medium">{{ r.name }}</div>
            <div class="small muted"><span class="num sku">{{ r.sku }}</span></div>
            <span class="tag mt-1" :class="REASON[r.reason][0]"><v-icon :icon="REASON[r.reason][1]" size="12" /> {{ $t(`sug.reason.${r.reason}`) }}</span>
          </div>
        </div>
        <div class="m-stats small mt-2">
          <div><span class="muted">{{ $t('sug.onHand') }}</span><b class="num">{{ r.on_hand }}</b></div>
          <div><span class="muted">{{ $t('sug.incoming') }}</span><b class="num">{{ r.incoming }}</b></div>
          <div><span class="muted">{{ $t('sug.demand') }}</span><b class="num">{{ r.demand }}</b></div>
          <div><span class="muted">{{ $t('sug.minTarget') }}</span><b class="num">{{ r.is_stocked ? `${r.min_stock} / ${r.target}` : '–' }}</b></div>
        </div>
        <div v-for="p in r.preorders" :key="p.order_item_id" class="small mt-1">
          <router-link :to="`/orders/${p.order_id}`" class="num">{{ p.number }}</router-link> · {{ p.customer_name || '–' }} · {{ $t('sug.outstanding', { n: p.outstanding }) }} · <span :class="p.linked ? 'text-success' : 'muted'">{{ $t('sug.linked', { n: p.linked }) }}</span>
        </div>
        <div v-if="r.repair_qty" class="small mt-1">{{ $t('sug.repairParts', { n: r.repair_qty }) }}</div>
        <div v-if="canManage" class="m-edit mt-2">
          <MoneyInput v-model="r.qty" :label="$t('sug.qty')" density="compact" hide-details :suffix="r.unit || ''" />
          <v-autocomplete v-model="r.sup" :items="supplierItems" :label="$t('po.supplier')" density="compact" hide-details />
        </div>
        <div v-else class="small mt-2">{{ $t('sug.qty') }}: <b class="num">{{ r.suggested }}</b> · {{ r.supplier?.name || '–' }}</div>
        <div v-if="showMoney && r.last_price != null" class="small muted mt-1">{{ $t('spo.last') }} {{ cur(r.last_price, r.last_currency) }} · {{ date(r.last_date) }}</div>
      </div>
    </div>

    <div v-if="canManage && chosen.length" class="actbar card">
      <div class="small"><b>{{ $t('sug.picked', { n: chosen.length }) }}</b><span v-if="noSupplier" class="muted"> · {{ $t('sug.noSupplierN', { n: noSupplier }) }}</span></div>
      <v-spacer />
      <v-btn v-if="canRfq" variant="outlined" prepend-icon="mdi-file-question-outline" min-height="40" @click="createRfq">{{ $t('rfq.new') }}</v-btn>
      <v-btn v-if="groups.length === 1" variant="flat" color="primary" prepend-icon="mdi-cart-arrow-right" min-height="40" @click="createPo(groups[0])">{{ $t('sug.createPo', { s: groups[0].name }) }}</v-btn>
      <v-menu v-else-if="groups.length > 1">
        <template #activator="{ props: mp }">
          <v-btn v-bind="mp" variant="flat" color="primary" prepend-icon="mdi-cart-arrow-right" append-icon="mdi-chevron-down" min-height="40">{{ $t('sug.createPoN', { n: groups.length }) }}</v-btn>
        </template>
        <v-list density="compact">
          <v-list-subheader>{{ $t('sug.onePerSupplier') }}</v-list-subheader>
          <v-list-item v-for="g in groups" :key="g.id" :title="g.name" :subtitle="$t('sug.itemsN', { n: g.list.length })" @click="createPo(g)" />
        </v-list>
      </v-menu>
    </div>
  </div>
</template>

<style scoped>
.filters { display: flex; gap: var(--sp-3); align-items: center; flex-wrap: wrap; }
.f-q { flex: 1 1 240px; max-width: 360px; }
.f-sup { flex: 0 1 260px; }
.f-sum { margin-left: auto; }
.empty { text-align: center; padding: var(--sp-6) var(--sp-4); }
.busy { opacity: .6; transition: opacity .15s; }
.tbl-wrap { overflow-x: auto; }
.sug { width: 100%; border-collapse: collapse; }
.sug th { text-align: left; font-weight: 500; font-size: 12px; color: var(--c-muted); padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border); white-space: nowrap; }
.sug td { padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--c-border); vertical-align: middle; }
.sug th.num, .sug td.num { text-align: right; }
.sug tr.on > td:first-child { box-shadow: inset 3px 0 0 rgb(var(--v-theme-secondary)); }
.sug tr.sub > td { background: var(--c-surface-2); padding-left: var(--sp-6); }
.ck { width: 44px; }
.q-col { width: 140px; }
.sup-col { min-width: 200px; }
.pre { display: flex; gap: var(--sp-3); flex-wrap: wrap; padding: 2px 0; }
.link-btn { color: rgb(var(--v-theme-primary)); font: inherit; display: inline-flex; align-items: center; gap: 2px; background: none; border: 0; cursor: pointer; padding: 4px 0; }
.tag { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; padding: 1px 8px; border-radius: 999px; white-space: nowrap; }
.cards { display: grid; gap: var(--sp-3); }
.m-card.on { box-shadow: inset 3px 0 0 rgb(var(--v-theme-secondary)); }
.m-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-2); }
.m-stats > div { display: flex; flex-direction: column; }
.m-stats b { text-align: left; }
.m-edit { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: var(--sp-2); }
.actbar { position: sticky; bottom: var(--sp-3); margin-top: var(--sp-3); padding: var(--sp-3); display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; box-shadow: var(--shadow-lg, 0 8px 24px rgba(0, 0, 0, .25)); z-index: 3; }
@media (max-width: 599px) {
  .f-q, .f-sup { flex-basis: 100%; max-width: none; }
  .f-sum { margin-left: 0; }
  .m-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .actbar .v-btn { flex: 1 1 100%; }
}
</style>
