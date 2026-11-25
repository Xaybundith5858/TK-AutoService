<script setup>
// หน้างานซ่อม: ใบรับรถ, ขั้นตอน (ย้ายได้), ช่าง, รูป, ประวัติรถ (R-1) + ใบประเมิน/คำตอบลูกค้า/มัดจำ (R-2)
// ออกบิลปิดงาน/ส่งรถ (R-3) ยังไม่อยู่ในหน้านี้
import { ref, computed, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import PageHeader from '../components/PageHeader.vue';
import DateField from '../components/DateField.vue';
import RepairEstimate from '../components/RepairEstimate.vue';
import PaymentLines from '../components/PaymentLines.vue';
import AccountSelect from '../components/AccountSelect.vue';
import D from '../utils/decimal';
import { payCurrency } from '../utils/changePlan';
import { dateTime, date, num, thb, locName, toLocalInput, fromLocalInput, newRef } from '../utils/format';
import { LANES, STEPS, laneOf, plateOf, carOf } from '../utils/repair';

const props = defineProps({ id: { type: String, required: true } });
const app = useApp();
const { t, locale } = useI18n();
const j = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const systems = ref([]);
const history = ref([]);
const warranties = ref([]);

async function load() {
  error.value = '';
  try {
    j.value = await api.get(`/jobs/${props.id}`);
    if (j.value.vehicle_id) {
      [history.value, warranties.value] = await Promise.all([
        api.get('/jobs', { vehicle_id: j.value.vehicle_id, limit: 8 }).then((r) => r.rows.filter((x) => x.id !== j.value.id)),
        app.can('jobs.view') ? api.get('/warranties', { vehicle_id: j.value.vehicle_id, active: '1' }) : Promise.resolve([]),
      ]);
    }
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(async () => {
  load();
  try { systems.value = (await api.get('/repair-systems', { limit: 100 })).rows; } catch (e) { app.fail(e); }
});
watch(() => props.id, load);

const manage = app.can('jobs.manage');
const mine = computed(() => manage || (app.can('jobs.work') && j.value?.technicians.some((x) => x.user_id === app.user.id)));
const open = computed(() => j.value && !['delivered', 'cancelled'].includes(j.value.repair_status));
const late = computed(() => open.value && j.value.promised_at && j.value.repair_status !== 'ready' && new Date(j.value.promised_at).getTime() < Date.now());
const stepIdx = computed(() => STEPS.indexOf(j.value?.repair_status));
const nextLane = computed(() => LANES[LANES.findIndex((l) => l.key === j.value?.repair_status) + 1] || null);
const sysNames = computed(() => (j.value?.system_ids || []).map((id) => locName(systems.value.find((s) => s.id === id), locale.value)).filter(Boolean));
const FUEL = computed(() => [t('rp.fuel0'), '¼', '½', '¾', t('rp.fuel4')]);
const photos = (kind) => (j.value?.photos || []).filter((p) => p.kind === kind);
const ownWarranties = computed(() => warranties.value.filter((w) => w.job_id !== j.value?.id));

async function move(to) {
  busy.value = true;
  try { j.value = { ...j.value, ...(await api.post(`/jobs/${props.id}/repair-status`, { status: to })) }; app.ok(t('rp.moved', { n: plateOf(j.value.vehicle), s: t(`rp.st.${to}`) })); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
// ยกเลิก: รับมัดจำแล้ว (C31) ต้องเลือกริบ (D17 ต้องมีเหตุผล) หรือคืนเงิน · ยังไม่รับเงิน = ถามยืนยันอย่างเดียว
const paidOnBill = computed(() => (j.value?.order && j.value.order.status !== 'cancelled' ? j.value.order.paid_thb || 0 : 0));
const cx = ref({ show: false });
const methods = computed(() => (app.meta?.methods || []).filter((m) => m === 'cash' || m === 'transfer').map((m) => ({ value: m, title: t(`method.${m}`) })));
async function cancel() {
  if (paidOnBill.value > 0) { cx.value = { show: true, deposit_action: 'forfeit', refund_method: 'cash', refund_account_id: null, reason: '' }; return; }
  if (!(await app.confirm(t('job.cancel'), t('rp.cancelConfirm'), true))) return;
  busy.value = true;
  try { await api.post(`/jobs/${props.id}/cancel`); await load(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
async function doCancel() {
  const c = cx.value;
  const forfeit = c.deposit_action === 'forfeit';
  busy.value = true;
  try {
    await api.post(`/jobs/${props.id}/cancel`, {
      deposit_action: forfeit ? 'forfeit' : undefined, refund_method: forfeit ? undefined : c.refund_method,
      refund_account_id: (!forfeit && c.refund_account_id) || undefined, reason: c.reason,
    });
    cx.value.show = false; await load();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ----- ใบประเมิน + มัดจำ (R-2) -----
const showPrice = app.can('sales.view');
const dep = computed(() => j.value?.deposit || null);
const onChanged = (job) => { j.value = { ...j.value, ...job }; };
// เหตุที่ยังเริ่มซ่อมไม่ได้ (server ตรวจซ้ำ: C27 ต้องมีคำตอบลูกค้า · RQ-1 มัดจำครบหรือผู้จัดการอนุญาต)
const startBlock = computed(() => {
  if (!j.value || !open.value || j.value.started_at || j.value.repair_status === 'repairing') return '';
  if (!(j.value.approvals || []).length) return t('dep.needAnswer');
  if (dep.value && dep.value.short_thb > 0 && !dep.value.waived) return t('dep.blocked', { a: `฿${thb(dep.value.short_thb)}` });
  return '';
});
const billBalance = computed(() => (j.value?.order ? j.value.order.total_thb - (j.value.order.returned_thb || 0) - (j.value.order.paid_thb || 0) : 0));
const pay = ref({ show: false, lines: [] });
const openPay = () => { pay.value = { show: true, ref: newRef(), lines: [{ method: 'cash', currency: 'THB', amount: D.fromCents(dep.value.short_thb) }] }; };
async function doPay() {
  busy.value = true;
  try {
    await api.post(`/sales-orders/${j.value.order_id}/pay`, { lines: pay.value.lines.filter((l) => l.amount), change_currency: payCurrency(pay.value.lines), client_ref: pay.value.ref });
    pay.value.show = false; app.ok(); await load();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
const waive = ref({ show: false, reason: '' });
async function doWaive() {
  busy.value = true;
  try { onChanged(await api.post(`/jobs/${props.id}/deposit-waiver`, { reason: waive.value.reason })); waive.value.show = false; app.ok(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ----- แก้ใบรับรถ -----
const edit = ref({ show: false });
async function openEdit() {
  let techs = [];
  try { techs = await api.get('/staff', { role: 'technician' }); } catch (e) { app.fail(e); }
  const x = j.value;
  edit.value = {
    show: true, techs, odometer_in: String(x.odometer_in ?? ''), fuel_level: x.fuel_level, system_ids: [...(x.system_ids || [])], symptom: x.symptom || '',
    belongings: x.belongings || '', promised_at: toLocalInput(x.promised_at), technician_ids: x.technicians.map((y) => y.user_id), note: x.note || '',
  };
}
async function saveEdit() {
  const e = edit.value;
  busy.value = true;
  try {
    await api.put(`/jobs/${props.id}`, {
      odometer_in: e.odometer_in === '' ? null : Number(e.odometer_in), fuel_level: e.fuel_level, system_ids: e.system_ids, symptom: e.symptom,
      belongings: e.belongings, promised_at: fromLocalInput(e.promised_at), technician_ids: e.technician_ids, note: e.note || null,
    });
    edit.value.show = false; app.ok(); await load();
  } catch (err) { app.fail(err); } finally { busy.value = false; }
}

// ----- รูป -----
const uploading = ref('');
async function upload(kind, e) {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  if (!files.length) return;
  uploading.value = kind;
  try { for (const f of files) await api.upload(`/jobs/${props.id}/photos`, f, { kind }); await load(); } catch (err) { app.fail(err); } finally { uploading.value = ''; }
}
async function removePhoto(p) {
  if (!(await app.confirm(t('job.removePhoto'), '', true))) return;
  try { await api.del(`/jobs/${props.id}/photos/${p.id}`); await load(); } catch (e) { app.fail(e); }
}
</script>

<template>
  <div class="page">
    <div v-if="loading" class="muted">…</div>
    <div v-else-if="error" class="card card-pad text-error">{{ error }}</div>
    <template v-else-if="j">
      <PageHeader :title="`${j.number} · ${plateOf(j.vehicle)}`" back="/repairs">
        <template #subtitle>
          <span class="chip" :class="`tone-${laneOf(j.repair_status)?.tone || 'neutral'}`">{{ $t(`rp.st.${j.repair_status}`) }}</span>
          <span>{{ j.customer?.name }}<template v-if="j.customer?.phone"> · {{ j.customer.phone }}</template></span>
          <span v-if="carOf(j.vehicle)">· {{ carOf(j.vehicle) }}</span>
        </template>
        <v-btn v-if="manage && open" variant="outlined" color="error" :disabled="busy" @click="cancel">{{ $t('job.cancel') }}</v-btn>
        <v-btn v-if="manage && open" variant="outlined" prepend-icon="mdi-pencil-outline" @click="openEdit">{{ $t('rp.editIntake') }}</v-btn>
        <v-btn v-if="mine && open && nextLane" variant="flat" color="primary" :prepend-icon="nextLane.icon" :loading="busy" :disabled="nextLane.key === 'repairing' && !!startBlock" @click="move(nextLane.key)">{{ $t('rp.next', { s: $t(`rp.st.${nextLane.key}`) }) }}</v-btn>
      </PageHeader>

      <div class="stepper mb-4" role="list">
        <button
          v-for="(s, i) in STEPS" :key="s" type="button" role="listitem" class="step"
          :class="{ done: j.repair_status !== 'cancelled' && i < stepIdx, cur: s === j.repair_status }"
          :disabled="!mine || !open || s === 'delivered' || s === j.repair_status || busy || (s === 'repairing' && !!startBlock)" :title="s === 'delivered' ? $t('rp.handbackLater') : ''" @click="move(s)"
        >
          <v-icon v-if="j.repair_status !== 'cancelled' && i < stepIdx" icon="mdi-check" size="14" />{{ $t(`rp.st.${s}`) }}
        </button>
      </div>

      <div v-if="startBlock" class="alert tone-warning mb-4">
        <v-icon icon="mdi-lock-outline" />
        <div class="txt">{{ startBlock }}</div>
      </div>

      <div v-if="ownWarranties.length" class="alert tone-warning mb-4">
        <v-icon icon="mdi-shield-alert-outline" />
        <div><b>{{ $t('rp.warrantyAlert') }}</b>
          <div v-for="w in ownWarranties" :key="w.id" class="txt">{{ $t('rp.warrantyLeft', { d: w.description, e: date(w.end_date) }) }} · {{ w.job?.number }}</div>
        </div>
      </div>

      <div class="grid">
        <div class="d-flex flex-column ga-4">
          <section class="card card-pad">
            <div class="section-title">{{ $t('rp.symptom') }}</div>
            <div class="symptom">{{ j.symptom }}</div>
            <div v-if="sysNames.length" class="d-flex ga-2 flex-wrap mt-3">
              <span v-for="n in sysNames" :key="n" class="chip tone-primary">{{ n }}</span>
            </div>
          </section>

          <RepairEstimate :job="j" @changed="onChanged" />

          <section class="card card-pad">
            <div class="section-title">{{ $t('rp.photos') }}</div>
            <div class="ph-cols">
              <div v-for="kind in ['before', 'after']" :key="kind">
                <div class="d-flex align-center mb-2">
                  <span class="font-weight-medium">{{ kind === 'before' ? $t('rp.photosBefore') : $t('rp.photosAfter') }}</span><v-spacer />
                  <v-btn v-if="mine && open" tag="label" variant="text" size="small" color="primary" prepend-icon="mdi-camera-plus-outline" :loading="uploading === kind">
                    {{ $t('job.addPhoto') }}
                    <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden @change="upload(kind, $event)">
                  </v-btn>
                </div>
                <div v-if="!photos(kind).length" class="no-photo muted">{{ $t('job.noPhoto') }}</div>
                <div v-else class="thumbs">
                  <div v-for="p in photos(kind)" :key="p.id" class="thumb">
                    <a :href="p.path" target="_blank" rel="noopener"><img :src="p.path" :alt="kind" loading="lazy"></a>
                    <v-btn v-if="mine && open" icon="mdi-close" size="x-small" variant="flat" class="rm" :aria-label="$t('c.delete')" @click="removePhoto(p)" />
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        <aside class="d-flex flex-column ga-4">
          <section v-if="showPrice && dep && (j.approvals || []).length" class="card card-pad">
            <div class="d-flex align-center mb-2">
              <div class="section-title mb-0">{{ $t('dep.title') }}</div><v-spacer />
              <router-link v-if="j.order" :to="`/orders/${j.order.id}`" class="small">{{ $t('dep.bill', { n: j.order.number }) }}</router-link>
            </div>
            <div class="sum-row"><span class="muted">{{ $t('dep.approvedTotal') }}</span><span class="tn">฿{{ thb(dep.approved_thb) }}</span></div>
            <template v-if="dep.required_thb > 0">
              <div class="sum-row"><span class="muted">{{ $t('dep.required') }}</span><span class="tn">฿{{ thb(dep.required_thb) }}</span></div>
              <div class="sum-row"><span class="muted">{{ $t('dep.paid') }}</span><span class="tn">฿{{ thb(dep.paid_thb) }}</span></div>
              <div class="sum-row"><span class="font-weight-medium">{{ $t('dep.short') }}</span><b class="tn" :class="dep.short_thb > 0 ? 'text-warning' : 'text-success'">฿{{ thb(dep.short_thb) }}</b></div>
              <div v-if="dep.rule" class="small muted mt-1">{{ $t('dep.rule', { p: dep.rule.percent, m: `฿${thb(dep.rule.min_total_thb)}` }) }}</div>
            </template>
            <div v-else class="small muted">{{ $t('dep.none') }}<template v-if="dep.paid_thb"> · {{ $t('dep.paid') }} ฿{{ thb(dep.paid_thb) }}</template></div>
            <div v-if="dep.waived" class="small mt-2"><v-icon icon="mdi-account-check-outline" size="16" class="muted" /> {{ $t('dep.waived', { n: j.waived_by?.full_name || '–', d: dateTime(j.deposit_waived_at) }) }} · {{ j.deposit_waive_reason }}</div>
            <div v-if="open && dep.short_thb > 0" class="d-flex ga-2 flex-wrap mt-3">
              <v-btn v-if="app.can('sales.pay') && j.order_id" variant="flat" color="primary" prepend-icon="mdi-cash" @click="openPay">{{ $t('dep.take') }}</v-btn>
              <v-btn v-if="app.can('jobs.approve') && !dep.waived && !j.started_at" variant="outlined" prepend-icon="mdi-account-check-outline" @click="waive = { show: true, reason: '' }">{{ $t('dep.waive') }}</v-btn>
            </div>
          </section>

          <section class="card card-pad">
            <dl class="info">
              <dt>{{ $t('rp.checkedIn') }}</dt><dd>{{ dateTime(j.scheduled_at) }}</dd>
              <dt>{{ $t('rp.odometerIn') }}</dt><dd class="tn">{{ j.odometer_in != null ? `${num(j.odometer_in)} km` : '–' }}</dd>
              <dt>{{ $t('rp.fuel') }}</dt><dd>{{ j.fuel_level != null ? FUEL[j.fuel_level] : '–' }}</dd>
              <dt>{{ $t('rp.belongings') }}</dt><dd>{{ j.belongings || '–' }}</dd>
              <dt>{{ $t('rp.promisedAt') }}</dt><dd :class="{ 'text-error': late }">{{ j.promised_at ? dateTime(j.promised_at) : '–' }}<span v-if="late"> · {{ $t('rp.promisedLate') }}</span></dd>
              <dt>{{ $t('job.technicians') }}</dt><dd>{{ j.technicians.map((x) => x.user?.full_name).join(', ') || $t('rp.noTech') }}</dd>
              <template v-if="j.started_at"><dt>{{ $t('job.startedAt') }}</dt><dd>{{ dateTime(j.started_at) }}</dd></template>
              <template v-if="j.note"><dt>{{ $t('c.note') }}</dt><dd>{{ j.note }}</dd></template>
            </dl>
            <div v-if="open" class="small muted mt-3">{{ $t('rp.handbackLater') }}</div>
          </section>

          <section class="card card-pad">
            <div class="section-title"><v-icon icon="mdi-history" size="18" class="muted" /> {{ $t('rp.history') }}</div>
            <div v-if="!history.length" class="small muted">{{ $t('rp.noHistory') }}</div>
            <router-link v-for="h in history" :key="h.id" :to="h.job_type === 'repair' ? `/repairs/${h.id}` : `/jobs/${h.id}`" class="hist">
              <span class="ic-tile" :class="h.job_type === 'repair' ? 'tone-primary' : 'tone-violet'"><v-icon :icon="h.job_type === 'repair' ? 'mdi-car-wrench' : 'mdi-wrench-outline'" /></span>
              <div class="min0">
                <div class="font-weight-medium">{{ h.number }} <span class="small muted">· {{ h.job_type === 'repair' ? $t(`rp.st.${h.repair_status}`) : $t(`st.${h.status}`) }}</span></div>
                <div class="small muted ell">{{ date(h.scheduled_at) }}<template v-if="h.odometer_in != null"> · {{ num(h.odometer_in) }} km</template><template v-if="h.symptom"> · {{ h.symptom }}</template></div>
              </div>
            </router-link>
          </section>
        </aside>
      </div>

      <v-dialog v-model="pay.show" max-width="560" persistent>
        <v-card v-if="pay.show">
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('dep.take') }} · {{ j.order?.number }}</v-card-title>
          <v-card-text class="px-5"><PaymentLines v-model="pay.lines" :due="dep.short_thb" :change-above="billBalance" /></v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="pay.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" :loading="busy" :disabled="!pay.lines.some((l) => l.amount)" @click="doPay">{{ $t('pay.confirm') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="waive.show" max-width="460" persistent>
        <v-card>
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('dep.waiveTitle') }}</v-card-title>
          <v-card-text class="px-5">
            <div class="sum-row mb-2"><span class="muted">{{ $t('dep.short') }}</span><b class="tn">฿{{ thb(dep?.short_thb) }}</b></div>
            <v-textarea v-model="waive.reason" :label="`${$t('c.reason')} *`" rows="2" auto-grow maxlength="255" />
            <div class="small muted">{{ $t('dep.waiveHint') }}</div>
          </v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="waive.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" :loading="busy" :disabled="!waive.reason.trim()" @click="doWaive">{{ $t('dep.waive') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="cx.show" max-width="460" persistent>
        <v-card v-if="cx.show">
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('rp.cancelTitle') }} {{ j.number }}</v-card-title>
          <v-card-text class="px-5 d-flex flex-column ga-3">
            <div class="small">{{ $t('rp.cancelDeposit', { a: `฿${thb(paidOnBill)}` }) }}</div>
            <v-radio-group v-model="cx.deposit_action" hide-details density="compact">
              <v-radio value="forfeit" :label="$t('sale.forfeitOpt')" color="primary" />
              <v-radio value="refund" :label="$t('sale.refundOpt')" color="primary" />
            </v-radio-group>
            <template v-if="cx.deposit_action === 'refund'">
              <v-select v-model="cx.refund_method" :items="methods" :label="$t('sale.refundMethod')" />
              <AccountSelect v-model="cx.refund_account_id" :method="cx.refund_method" currency="THB" />
            </template>
            <v-textarea v-model="cx.reason" :label="cx.deposit_action === 'forfeit' ? `${$t('c.reason')} *` : $t('c.reason')" rows="2" auto-grow maxlength="255" />
          </v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="cx.show = false">{{ $t('c.back') }}</v-btn>
            <v-btn variant="flat" color="error" :loading="busy" :disabled="cx.deposit_action === 'forfeit' && !cx.reason.trim()" @click="doCancel">{{ $t('job.cancel') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="edit.show" max-width="720" persistent>
        <v-card>
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('rp.editIntake') }}</v-card-title>
          <v-card-text class="px-5">
            <div class="form">
              <v-text-field v-model="edit.odometer_in" :label="`${$t('rp.odometerIn')} *`" inputmode="numeric" suffix="km" @update:model-value="(v) => (edit.odometer_in = String(v || '').replace(/\D/g, '').slice(0, 7))" />
              <div>
                <div class="lbl">{{ $t('rp.fuel') }}</div>
                <v-btn-toggle v-model="edit.fuel_level" density="comfortable" variant="outlined" divided color="primary" style="height: 40px">
                  <v-btn v-for="(f, i) in FUEL" :key="i" :value="i" size="small">{{ f }}</v-btn>
                </v-btn-toggle>
              </div>
              <div class="span2">
                <div class="lbl">{{ $t('rp.systems') }}</div>
                <v-chip-group v-model="edit.system_ids" multiple filter column color="primary">
                  <v-chip v-for="s in systems.filter((x) => x.is_active || edit.system_ids.includes(x.id))" :key="s.id" :value="s.id" variant="outlined" size="small">{{ locName(s, locale) }}</v-chip>
                </v-chip-group>
              </div>
              <v-textarea v-model="edit.symptom" :label="`${$t('rp.symptom')} *`" rows="3" auto-grow class="span2" maxlength="2000" />
              <v-text-field v-model="edit.belongings" :label="$t('rp.belongings')" maxlength="255" />
              <DateField v-model="edit.promised_at" time :label="$t('rp.promisedAt')" />
              <v-select v-model="edit.technician_ids" :items="edit.techs" item-title="full_name" item-value="id" multiple chips closable-chips :label="$t('job.technicians')" class="span2" />
              <v-text-field v-model="edit.note" :label="$t('c.note')" class="span2" />
            </div>
          </v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="edit.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" :loading="busy" :disabled="edit.odometer_in === '' || !edit.symptom?.trim()" @click="saveEdit">{{ $t('c.save') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </template>
  </div>
</template>

<style scoped>
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.stepper { display: flex; border: 1px solid var(--c-border); border-radius: var(--r-md); overflow: hidden; background: var(--c-surface); }
.step { flex: 1; min-width: 0; padding: 10px 6px; font-size: var(--fs-xs); color: var(--c-faint); background: transparent; border: 0; border-right: 1px solid var(--c-border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: inline-flex; align-items: center; justify-content: center; gap: 4px; cursor: pointer; font-family: inherit; }
.step:last-child { border-right: 0; }
.step:not(:disabled):hover { background: var(--c-hover); color: var(--c-text); }
.step:disabled { cursor: default; }
.step.done { color: var(--c-success); }
.step.cur { background: var(--c-primary-soft); color: var(--c-primary-text); font-weight: 700; }
.alert { display: flex; gap: var(--sp-3); align-items: flex-start; padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); font-size: var(--fs-sm); }
.alert .txt { color: var(--c-text); }
.grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.symptom { white-space: pre-wrap; font-size: var(--fs-md); }
.info { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-2) var(--sp-4); margin: 0; font-size: var(--fs-sm); }
.info dt { color: var(--c-muted); white-space: nowrap; } .info dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.tn { font-variant-numeric: tabular-nums; }
.sum-row { display: flex; justify-content: space-between; gap: var(--sp-3); font-size: var(--fs-sm); padding: 2px 0; }
.ph-cols { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-4); }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: var(--sp-2); }
.thumb { position: relative; aspect-ratio: 4 / 3; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb .rm { position: absolute; top: 4px; right: 4px; }
.no-photo { border: 1px dashed var(--c-border); border-radius: var(--r-sm); padding: var(--sp-4); text-align: center; font-size: var(--fs-xs); }
.hist { display: flex; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; text-decoration: none; color: inherit; border-top: 1px solid var(--c-border); }
.hist:first-of-type { border-top: 0; }
.min0 { min-width: 0; } .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2) var(--sp-3); }
.form > * { align-self: start; }
.span2 { grid-column: span 2; }
.lbl { font-size: var(--fs-xs); color: var(--c-muted); margin-bottom: 4px; }
@media (max-width: 1100px) { .grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 700px) { .ph-cols { grid-template-columns: minmax(0, 1fr); } .step { font-size: 11px; } }
</style>
