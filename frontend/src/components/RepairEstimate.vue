<script setup>
// ใบประเมินราคางานซ่อม (R-2): บรรทัดค่าแรง/อะไหล่/อะไหล่ลูกค้า → ส่ง WhatsApp → บันทึกคำตอบลูกค้า → รายการที่อนุมัติเข้าบิล
// ช่างเห็นรายการแต่ไม่เห็นราคา (server ตัดช่องราคาออก) · ราคาจริงคิดที่ server หน้าจอคำนวณเพื่อแสดงตัวอย่าง
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import MoneyInput from './MoneyInput.vue';
import ProductPicker from './ProductPicker.vue';
import { thb, dateTime, num, locName } from '../utils/format';
import { plateOf, carOf } from '../utils/repair';

const props = defineProps({ job: { type: Object, required: true } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t, locale } = useI18n();

const manage = app.can('jobs.manage');
const showPrice = app.can('sales.view');
const open = computed(() => !['delivered', 'cancelled'].includes(props.job.repair_status));
const lines = computed(() => props.job.estimate_lines || []);
const pending = computed(() => lines.value.filter((l) => l.status === 'pending'));
const rounds = computed(() => {
  const m = new Map();
  for (const l of lines.value) { if (!m.has(l.round)) m.set(l.round, []); m.get(l.round).push(l); }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
});
const sum = (st) => lines.value.filter((l) => l.status === st).reduce((a, l) => a + (l.line_total_thb || 0), 0);
const meta = computed(() => props.job.estimate_meta || {});
const TYPE_ICON = { labor: 'mdi-account-wrench-outline', part: 'mdi-cog-outline', customer_part: 'mdi-hand-heart-outline' };
const STATUS_TONE = { pending: 'warning', approved: 'success', declined: 'neutral' };
const qtyText = (l) => (l.pricing === 'hourly' ? `${l.qty} ${t('est.h')}` : `× ${num(l.qty)}`);
const priceText = (l) => (l.pricing === 'hourly' ? `${l.qty} ${t('est.h')} × ฿${thb(l.unit_price_thb)}` : `${num(l.qty)} × ฿${thb(l.unit_price_thb)}`);

async function run(fn, okMsg) {
  busy.value = true;
  try { emit('changed', await fn()); if (okMsg !== false) app.ok(okMsg); return true; } catch (e) { app.fail(e); return false; } finally { busy.value = false; }
}
const busy = ref(false);

// ----- เพิ่ม/แก้บรรทัด -----
const services = ref([]);
const blank = () => ({ show: false, id: null, line_type: 'labor', service_id: null, product: null, description: '', pricing: 'flat', qty: '1', unit_price_thb: null, discount_thb: null, warranty_days: null, warranty_km: null });
const f = ref(blank());
async function loadServices() {
  if (services.value.length) return;
  try { services.value = (await api.get('/services', { active: 1, limit: 200 })).rows.filter((s) => s.is_active); } catch (e) { app.fail(e); }
}
async function openAdd() { await loadServices(); f.value = { ...blank(), show: true }; }
async function openEdit(l) {
  await loadServices();
  f.value = {
    ...blank(), show: true, id: l.id, line_type: l.line_type, service_id: l.service_id, product: l.product ? { id: l.product_id, name: l.description, sku: l.product.sku } : null,
    description: l.description, pricing: l.pricing, qty: String(l.qty), unit_price_thb: l.unit_price_thb, discount_thb: l.discount_thb || null,
    warranty_days: l.warranty_days, warranty_km: l.warranty_km,
  };
}
const svc = computed(() => services.value.find((s) => s.id === f.value.service_id) || null);
function pickService(id) {
  const s = services.value.find((x) => x.id === id);
  f.value.service_id = id;
  if (!s) return;
  f.value.pricing = s.pricing || 'flat';
  f.value.unit_price_thb = s.pricing === 'hourly' ? (s.hourly_rate_thb || meta.value.hourly_rate_thb || null) : s.price;
  f.value.warranty_days = s.warranty_days || 0;
  f.value.warranty_km = s.warranty_km || 0;
  if (f.value.pricing === 'hourly' && !f.value.qty) f.value.qty = '1';
}
function pickProduct(p) { f.value.product = p; f.value.description = ''; f.value.unit_price_thb = null; }
function setType(v) {
  if (!v) return;
  const keep = f.value.id;
  f.value = { ...blank(), show: true, id: keep, line_type: v };
}
const hourly = computed(() => f.value.line_type === 'labor' && f.value.pricing === 'hourly');
// prefill hourly: สลับเป็นตามชั่วโมงแล้วยังไม่มีอัตรา → ใช้อัตราร้าน (RQ-5)
watch(() => f.value.pricing, (p) => { if (f.value.show && p === 'hourly' && !(f.value.unit_price_thb > 0) && meta.value.hourly_rate_thb > 0) f.value.unit_price_thb = (svc.value?.hourly_rate_thb || meta.value.hourly_rate_thb); });
const qtyOk = computed(() => (hourly.value ? /^\d{1,3}(\.\d{1,2})?$/.test(f.value.qty) && Number(f.value.qty) > 0 : /^\d+$/.test(f.value.qty) && Number(f.value.qty) >= 1));
// ตัวอย่างยอด: ชั่วโมง × อัตรา ปัดเศษสตางค์ครึ่งขึ้น (สูตรเดียวกับ server) ด้วย BigInt
const preview = computed(() => {
  if (f.value.line_type === 'customer_part' || !qtyOk.value || f.value.unit_price_thb == null || f.value.unit_price_thb === '') return null;
  const [i, d = ''] = String(f.value.qty).split('.');
  const q100 = BigInt(i) * 100n + BigInt((d + '00').slice(0, 2));
  const gross = Number((q100 * BigInt(f.value.unit_price_thb) + 50n) / 100n);
  return gross - (Number(f.value.discount_thb) || 0);
});
const canSave = computed(() => {
  const x = f.value;
  if (!qtyOk.value) return false;
  if (x.line_type === 'customer_part') return !!x.description.trim();
  if (x.line_type === 'part') return !!x.product;
  return !!(x.service_id || x.description.trim()) && (!hourly.value || x.unit_price_thb > 0 || meta.value.hourly_rate_thb > 0);
});
function saveLine(again = false) {
  const x = f.value;
  const body = { line_type: x.line_type, description: x.description.trim() || undefined, qty: hourly.value ? x.qty : Number(x.qty) };
  if (x.line_type === 'labor') Object.assign(body, { service_id: x.service_id || null, pricing: x.pricing, warranty_days: x.warranty_days ?? '', warranty_km: x.warranty_km ?? '' });
  if (x.line_type === 'part') body.product_id = x.product.id;
  if (x.line_type !== 'customer_part') Object.assign(body, { unit_price_thb: x.unit_price_thb ?? '', discount_thb: x.discount_thb ?? '' });
  const req = x.id ? api.put(`/jobs/${props.job.id}/estimate-lines/${x.id}`, body) : api.post(`/jobs/${props.job.id}/estimate-lines`, body);
  run(() => req).then((ok) => { if (!ok) return; if (again && !x.id) f.value = { ...blank(), show: true, line_type: x.line_type }; else f.value.show = false; });
}
async function removeLine(l) {
  if (!(await app.confirm(t('est.removeLine'), l.description, true))) return;
  run(() => api.del(`/jobs/${props.job.id}/estimate-lines/${l.id}`));
}

// ----- ส่ง WhatsApp (เปิดแอปของเครื่อง ระบบไม่ส่งเอง) -----
const waPhone = computed(() => {
  let p = String(props.job.customer?.phone || '').replace(/\D/g, '');
  if (!p) return '';
  if (p.startsWith('0')) p = `856${p.slice(1)}`; // เบอร์ลาวขึ้นต้น 0 → รหัสประเทศ 856
  return p;
});
function sendWhatsApp() {
  const shop = app.settings?.shop_name || '';
  const rows = pending.value.map((l, i) => `${i + 1}. ${l.description}${l.line_type === 'customer_part' ? ` (${t('est.type.customer_part')})` : ` — ฿${thb(l.line_total_thb)}`}`);
  const text = [shop, t('est.waGreeting', { no: props.job.number, car: [plateOf(props.job.vehicle), carOf(props.job.vehicle)].filter(Boolean).join(' ') }), '', ...rows, '',
    `${t('c.total')} ฿${thb(sum('pending'))}`, t('est.waAsk')].filter((x, i) => x !== '' || i > 0).join('\n');
  window.open(`https://wa.me/${waPhone.value}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

// ----- บันทึกคำตอบลูกค้า -----
const a = ref({ show: false });
function openAnswer() {
  a.value = { show: true, decision: Object.fromEntries(pending.value.map((l) => [l.id, true])), channel: 'in_store', confirmed: false, file: null, note: '' };
}
const setAll = (v) => { for (const k of Object.keys(a.value.decision)) a.value.decision[k] = v; };
const aApproved = computed(() => pending.value.filter((l) => a.value.decision?.[l.id]).reduce((s, l) => s + (l.line_total_thb || 0), 0));
const aDeclined = computed(() => pending.value.filter((l) => !a.value.decision?.[l.id]).reduce((s, l) => s + (l.line_total_thb || 0), 0));
const limitOn = computed(() => meta.value.extra_auto_approve_thb > 0 && (props.job.approvals || []).length > 0);
const channels = computed(() => ['in_store', 'whatsapp', ...(limitOn.value ? ['within_limit'] : [])]);
const answerOk = computed(() => {
  const x = a.value;
  if (x.channel === 'in_store') return x.confirmed;
  if (x.channel === 'whatsapp') return !!x.file;
  return aApproved.value <= meta.value.extra_auto_approve_thb;
});
function onFile(e) { a.value.file = e.target.files?.[0] || null; }
function saveAnswer() {
  const x = a.value;
  const data = {
    channel: x.channel, customer_confirmed: x.channel === 'in_store' ? x.confirmed : undefined, note: x.note || undefined,
    approved_ids: pending.value.filter((l) => x.decision[l.id]).map((l) => l.id), declined_ids: pending.value.filter((l) => !x.decision[l.id]).map((l) => l.id),
  };
  const url = `/jobs/${props.job.id}/estimate-approvals`;
  run(() => (x.file ? api.upload(url, x.file, { data: JSON.stringify(data) }) : api.post(url, data)), t('est.saved')).then((ok) => { if (ok) a.value.show = false; });
}
</script>

<template>
  <section class="card card-pad">
    <div class="d-flex align-center ga-2 flex-wrap mb-3">
      <div class="section-title mb-0">{{ $t('est.title') }}</div>
      <v-spacer />
      <v-btn v-if="manage && open" variant="text" color="primary" prepend-icon="mdi-plus" @click="openAdd">{{ $t('est.addLine') }}</v-btn>
      <v-btn
        v-if="manage && open && pending.length" variant="outlined" prepend-icon="mdi-whatsapp" :disabled="!waPhone"
        :title="waPhone ? $t('est.waHint') : $t('est.noPhone')" @click="sendWhatsApp"
      >{{ $t('est.whatsapp') }}</v-btn>
      <v-btn v-if="manage && open && pending.length" variant="flat" color="primary" prepend-icon="mdi-check-decagram-outline" @click="openAnswer">{{ $t('est.record') }}</v-btn>
    </div>

    <div v-if="!lines.length" class="empty muted">{{ $t('est.empty') }}</div>
    <template v-else>
      <div v-for="[round, rows] in rounds" :key="round" class="round">
        <div v-if="rounds.length > 1 || round > 1" class="round-title">{{ round === 1 ? $t('est.round1') : $t('est.roundN', { n: round }) }}</div>
        <div v-for="l in rows" :key="l.id" class="line" :class="{ declined: l.status === 'declined' }">
          <span class="ic-tile" :class="l.line_type === 'customer_part' ? 'tone-violet' : l.line_type === 'part' ? 'tone-info' : 'tone-primary'"><v-icon :icon="TYPE_ICON[l.line_type]" /></span>
          <div class="min0">
            <div class="font-weight-medium ell">{{ l.description }}</div>
            <div class="small muted ell">
              {{ $t(`est.type.${l.line_type}`) }}<template v-if="l.product?.sku"> · {{ l.product.sku }}</template>
              · <template v-if="showPrice && l.line_type !== 'customer_part'">{{ priceText(l) }}</template><template v-else>{{ qtyText(l) }}</template>
              <template v-if="l.discount_thb"> − ฿{{ thb(l.discount_thb) }}</template>
              <template v-if="l.warranty_days"> · {{ $t('est.warrantyShort', { d: l.warranty_days }) }}</template><template v-if="l.warranty_km"> / {{ num(l.warranty_km) }} km</template>
            </div>
          </div>
          <span class="chip" :class="`tone-${STATUS_TONE[l.status]}`">{{ $t(`est.status.${l.status}`) }}</span>
          <span v-if="showPrice" class="amt">{{ l.line_type === 'customer_part' ? '–' : `฿${thb(l.line_total_thb)}` }}</span>
          <span class="acts">
            <template v-if="manage && open && l.status === 'pending'">
              <v-btn icon="mdi-pencil-outline" size="small" variant="text" :aria-label="$t('est.editLine')" :title="$t('est.editLine')" @click="openEdit(l)" />
              <v-btn icon="mdi-delete-outline" size="small" variant="text" :aria-label="$t('c.delete')" :title="$t('c.delete')" @click="removeLine(l)" />
            </template>
          </span>
        </div>
      </div>
      <div v-if="showPrice" class="sums">
        <div><span class="muted">{{ $t('est.sumApproved') }}</span><b class="num">฿{{ thb(sum('approved')) }}</b></div>
        <div v-if="pending.length"><span class="muted">{{ $t('est.sumPending') }}</span><b class="num text-warning">฿{{ thb(sum('pending')) }}</b></div>
        <div v-if="sum('declined')"><span class="muted">{{ $t('est.sumDeclined') }}</span><span class="num muted">฿{{ thb(sum('declined')) }}</span></div>
      </div>
      <div v-if="manage && lines.some((l) => l.status !== 'pending')" class="small muted mt-2">{{ $t('est.lockedHint') }}</div>
    </template>

    <template v-if="(job.approvals || []).length">
      <div class="section-title mt-5 mb-2">{{ $t('est.history') }}</div>
      <div v-for="ap in job.approvals" :key="ap.id" class="hist">
        <v-icon :icon="ap.channel === 'whatsapp' ? 'mdi-whatsapp' : ap.channel === 'in_store' ? 'mdi-storefront-outline' : 'mdi-cash-check'" size="18" class="muted" />
        <div class="min0">
          <div><b>{{ $t(`est.ch.${ap.channel}`) }}</b> · {{ dateTime(ap.createdAt || ap.created_at) }} · {{ $t('est.by', { n: ap.user?.full_name || '–' }) }}</div>
          <div class="small muted">
            <template v-if="showPrice">{{ $t('est.answerSum', { a: `฿${thb(ap.approved_thb)}`, b: `฿${thb(ap.declined_thb)}` }) }}</template>
            <template v-if="ap.note"> · {{ ap.note }}</template>
            <a v-if="ap.evidence_path" :href="ap.evidence_path" target="_blank" rel="noopener" class="ml-1">{{ $t('est.viewEvidence') }}</a>
          </div>
        </div>
      </div>
    </template>

    <!-- เพิ่ม/แก้บรรทัด -->
    <v-dialog v-model="f.show" max-width="640" persistent>
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ f.id ? $t('est.editLine') : $t('est.addLine') }}</v-card-title>
        <v-card-text class="px-5">
          <v-btn-toggle :model-value="f.line_type" mandatory divided variant="outlined" color="primary" density="comfortable" class="mb-4 types" :disabled="!!f.id" @update:model-value="setType">
            <v-btn v-for="ty in ['labor', 'part', 'customer_part']" :key="ty" :value="ty" :prepend-icon="TYPE_ICON[ty]">{{ $t(`est.type.${ty}`) }}</v-btn>
          </v-btn-toggle>

          <div class="form">
            <template v-if="f.line_type === 'labor'">
              <v-autocomplete
                :model-value="f.service_id" :items="services" :item-title="(s) => `${s.code} · ${locName(s, locale)}`" item-value="id" clearable class="span2"
                :label="$t('est.service')" :hint="$t('est.serviceOrText')" persistent-hint @update:model-value="pickService"
              />
              <v-text-field v-model="f.description" :label="$t('est.desc') + (f.service_id ? '' : ' *')" maxlength="255" class="span2" />
              <div class="span2">
                <v-btn-toggle v-model="f.pricing" mandatory divided variant="outlined" density="comfortable" color="primary">
                  <v-btn value="flat">{{ $t('est.flat') }}</v-btn><v-btn value="hourly">{{ $t('est.hourly') }}</v-btn>
                </v-btn-toggle>
              </div>
            </template>
            <template v-else-if="f.line_type === 'part'">
              <div class="span2">
                <ProductPicker v-if="!f.product" @pick="pickProduct" />
                <div v-else class="picked">
                  <div class="min0"><div class="font-weight-medium ell">{{ f.product.name }}</div><div class="small muted">{{ f.product.sku }}<template v-if="f.product.stock_qty != null"> · {{ $t('est.inStock', { n: f.product.stock_qty }) }}</template></div></div>
                  <v-btn v-if="!f.id" icon="mdi-close" size="small" variant="text" :aria-label="$t('c.delete')" @click="f.product = null" />
                </div>
              </div>
            </template>
            <template v-else>
              <v-text-field v-model="f.description" :label="`${$t('est.desc')} *`" maxlength="255" class="span2" />
              <div class="alert-soft span2"><v-icon icon="mdi-information-outline" size="16" /> {{ $t('est.custPartHint') }}</div>
            </template>

            <v-text-field
              v-model="f.qty" :label="hourly ? `${$t('est.hours')} *` : `${$t('c.qty')} *`" :inputmode="hourly ? 'decimal' : 'numeric'" :suffix="hourly ? $t('est.h') : ''"
              :error-messages="f.qty !== '' && !qtyOk ? [' '] : []"
            />
            <MoneyInput
              v-if="f.line_type !== 'customer_part'" v-model="f.unit_price_thb" satang suffix="THB" :label="hourly ? $t('est.rate') : $t('est.unitPrice')"
              :hint="f.line_type === 'part' ? $t('est.priceAuto') : hourly && !(f.unit_price_thb > 0) && !(meta.hourly_rate_thb > 0) ? $t('est.rateNotSet') : ''" persistent-hint
            />
            <MoneyInput v-if="f.line_type !== 'customer_part'" v-model="f.discount_thb" satang suffix="THB" :label="$t('c.discount')" />
            <template v-if="f.line_type === 'labor'">
              <MoneyInput v-model="f.warranty_days" :label="$t('est.warrantyDays')" />
              <MoneyInput v-model="f.warranty_km" :label="$t('est.warrantyKm')" suffix="km" />
            </template>
          </div>
          <div v-if="preview != null" class="d-flex justify-space-between mt-3 total"><span class="muted">{{ $t('est.lineTotal') }}</span><b class="num">฿{{ thb(preview) }}</b></div>
          <div v-if="svc && svc.pricing === 'hourly' && !svc.hourly_rate_thb && meta.hourly_rate_thb" class="small muted">{{ $t('m.hourlyRateHint') }}: ฿{{ thb(meta.hourly_rate_thb) }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="f.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn v-if="!f.id" variant="outlined" color="primary" :disabled="!canSave" :loading="busy" @click="saveLine(true)">{{ $t('prod.saveNext') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!canSave" :loading="busy" @click="saveLine(false)">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- คำตอบลูกค้า -->
    <v-dialog v-model="a.show" max-width="640" persistent>
      <v-card v-if="a.show">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('est.answerTitle') }} · {{ job.number }}</v-card-title>
        <v-card-text class="px-5">
          <div class="d-flex align-center mb-2">
            <span class="small muted">{{ $t('est.answerHint') }}</span><v-spacer />
            <v-btn size="small" variant="text" @click="setAll(true)">{{ $t('est.approveAll') }}</v-btn>
            <v-btn size="small" variant="text" @click="setAll(false)">{{ $t('est.declineAll') }}</v-btn>
          </div>
          <div v-for="l in pending" :key="l.id" class="ans">
            <div class="min0"><div class="font-weight-medium ell">{{ l.description }}</div><div class="small muted">{{ $t(`est.type.${l.line_type}`) }} · {{ qtyText(l) }}</div></div>
            <span class="amt">{{ l.line_type === 'customer_part' ? '–' : `฿${thb(l.line_total_thb)}` }}</span>
            <v-btn-toggle v-model="a.decision[l.id]" mandatory divided variant="outlined" density="compact">
              <v-btn :value="true" color="success" size="small">{{ $t('est.status.approved') }}</v-btn>
              <v-btn :value="false" color="error" size="small">{{ $t('est.status.declined') }}</v-btn>
            </v-btn-toggle>
          </div>
          <div class="sums mt-2">
            <div><span class="muted">{{ $t('est.sumApproved') }}</span><b class="num">฿{{ thb(aApproved) }}</b></div>
            <div><span class="muted">{{ $t('est.sumDeclined') }}</span><span class="num muted">฿{{ thb(aDeclined) }}</span></div>
          </div>

          <div class="lbl mt-4">{{ $t('est.channel') }}</div>
          <v-radio-group v-model="a.channel" inline hide-details density="compact" color="primary">
            <v-radio v-for="c in channels" :key="c" :value="c" :label="$t(`est.ch.${c}`)" />
          </v-radio-group>
          <div class="mt-3">
            <v-checkbox v-if="a.channel === 'in_store'" v-model="a.confirmed" :label="$t('est.confirm')" hide-details color="primary" />
            <div v-if="a.channel === 'within_limit'" class="small" :class="answerOk ? 'muted' : 'text-error'">{{ $t('est.limitHint', { a: `฿${thb(meta.extra_auto_approve_thb)}` }) }}</div>
            <div v-if="a.channel !== 'within_limit'" class="d-flex align-center ga-3 mt-2">
              <v-btn tag="label" variant="outlined" size="small" prepend-icon="mdi-paperclip">
                {{ a.channel === 'whatsapp' ? `${$t('est.evidence')} *` : $t('est.evidenceOpt') }}
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onFile">
              </v-btn>
              <span class="small ell" :class="a.file ? '' : 'muted'">{{ a.file ? a.file.name : '' }}</span>
            </div>
          </div>
          <v-text-field v-model="a.note" :label="$t('c.note')" maxlength="255" class="mt-3" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="a.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!answerOk" :loading="busy" @click="saveAnswer">{{ $t('est.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<style scoped>
.empty { border: 1px dashed var(--c-border); border-radius: var(--r-sm); padding: var(--sp-5); text-align: center; font-size: var(--fs-sm); }
.round + .round { margin-top: var(--sp-3); }
.round-title { font-size: var(--fs-xs); font-weight: 600; color: var(--c-muted); padding: var(--sp-1) 0; }
.line { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto 72px; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.line.declined .font-weight-medium { text-decoration: line-through; color: var(--c-muted); }
.amt { font-variant-numeric: tabular-nums; font-weight: 600; text-align: right; white-space: nowrap; min-width: 96px; }
.acts { display: inline-flex; justify-content: flex-end; }
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.sums { display: flex; justify-content: flex-end; gap: var(--sp-5); flex-wrap: wrap; padding-top: var(--sp-3); border-top: 1px solid var(--c-border); font-size: var(--fs-sm); }
.sums > div { display: inline-flex; gap: var(--sp-2); align-items: baseline; }
.num { font-variant-numeric: tabular-nums; }
.hist { display: flex; gap: var(--sp-3); align-items: flex-start; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); font-size: var(--fs-sm); }
.min0 { min-width: 0; } .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2) var(--sp-3); }
.form > * { align-self: start; }
.span2 { grid-column: span 2; }
.types { flex-wrap: wrap; height: auto !important; }
.picked { display: flex; align-items: center; gap: var(--sp-2); border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); }
.alert-soft { display: flex; gap: var(--sp-2); align-items: center; font-size: var(--fs-xs); color: var(--c-muted); background: var(--c-hover); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); }
.total { font-size: var(--fs-md); }
.ans { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.lbl { font-size: var(--fs-xs); color: var(--c-muted); margin-bottom: 4px; }
@media (max-width: 600px) {
  .line { grid-template-columns: auto minmax(0, 1fr) auto; }
  .line .chip { grid-column: 2; justify-self: start; }
  .line .amt { grid-column: 3; grid-row: 1; }
  .line .acts { grid-column: 3; }
  .ans { grid-template-columns: minmax(0, 1fr) auto; }
  .ans .v-btn-group { grid-column: span 2; }
  .form { grid-template-columns: minmax(0, 1fr); } .span2 { grid-column: auto; }
}
</style>
