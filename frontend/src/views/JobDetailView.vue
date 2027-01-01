<script setup>
// ใบงานติดตั้ง (C98–C107): จองอะไหล่ → ช่างเริ่ม/พัก/ใช้จริง → [QC] → ฝ่ายขายตรวจ+รับเงิน → ส่งมอบ (ประกันเริ่ม)
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, date, dateTime, toLocalInput, fromLocalInput, newRef, locName } from '../utils/format';
import D from '../utils/decimal';
import { payCurrency } from '../utils/changePlan';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';
import DateField from '../components/DateField.vue';
import PaymentLines from '../components/PaymentLines.vue';
import AccountSelect from '../components/AccountSelect.vue';
import MoneyInput from '../components/MoneyInput.vue';
import ProductPicker from '../components/ProductPicker.vue';

const props = defineProps({ id: { type: [String, Number], required: true } });
const app = useApp();
const { t, locale } = useI18n();
const router = useRouter();
const j = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);

async function load() {
  loading.value = true; error.value = '';
  try {
    j.value = await api.get(`/jobs/${props.id}`);
    // งานซ่อมมีหน้าของตัวเอง (ลิงก์ /jobs/:id จากหน้าลูกค้า/ค้นหา/รายงานยังพามาที่นี่)
    if (j.value.job_type === 'repair') { router.replace(`/repairs/${props.id}`); return; }
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(load);

const manage = app.can('jobs.manage');
const approve = app.can('jobs.approve');
const store = app.can('stock.manage');
const seesMoney = app.can('sales.view');
const st = computed(() => j.value?.install_status || 'scheduled');
const assigned = computed(() => !!j.value?.technicians.some((x) => x.user_id === app.user.id));
// งานช่าง (เริ่ม/พัก/ใช้อะไหล่/ติดตั้งเสร็จ) = ช่างในงานหรือผู้จัดการ — ฝ่ายขายทำแทนไม่ได้ (server ตรวจซ้ำ)
const tech = computed(() => approve || (app.can('jobs.work') && assigned.value));
const qcUser = computed(() => approve || (app.can('jobs.work') && !assigned.value));
const editable = computed(() => ['scheduled', 'in_progress', 'paused'].includes(st.value));
const isOpen = computed(() => !['delivered', 'cancelled'].includes(st.value));
const balance = computed(() => (j.value ? j.value.order.total_thb - j.value.order.returned_thb - j.value.order.paid_thb : 0));
const parts = computed(() => j.value?.parts || []);
const partOf = (itemId) => parts.value.find((p) => p.order_item_id === itemId);
const shortCount = computed(() => parts.value.reduce((a, p) => a + p.short, 0));
const draftQc = computed(() => (j.value?.qc_checks || []).find((c) => c.status === 'draft'));
const veh = (v) => (v ? [v.brand, v.model, v.year, v.plate].filter(Boolean).join(' ') : '–');
const photos = (kind) => j.value.photos.filter((p) => p.kind === kind);
const STEPS = ['scheduled', 'in_progress', 'qc', 'ready', 'delivered'];
const steps = computed(() => STEPS.filter((s) => s !== 'qc' || j.value?.qc_required?.length));
const stepIdx = computed(() => (st.value === 'delivered' ? steps.value.length : steps.value.indexOf(st.value === 'paused' ? 'in_progress' : st.value))); // ส่งมอบแล้ว = ทุกขั้นเสร็จ

async function post(path, body = {}, okText) {
  busy.value = true;
  try { j.value = await api.post(`/jobs/${props.id}/${path}`, body); app.ok(okText); return true; } catch (e) { app.fail(e); return false; } finally { busy.value = false; }
}
async function startJob() { await post('start'); }
async function resume() { await post('resume'); }
async function reserveAgain() { await post('reserve'); }

// ---- พักงาน ----
const pz = ref({ show: false, reason: 'waiting_parts', note: '' });
const pzOk = computed(() => pz.value.reason !== 'other' || pz.value.note.trim());
async function doPause() { if (await post('pause', { reason: pz.value.reason, note: pz.value.note.trim() || undefined })) pz.value.show = false; }

// ---- ใช้อะไหล่ระหว่างทำ ----
const us = ref({ show: false, p: null, qty: 0 });
async function doUse() {
  busy.value = true;
  try { j.value = await api.put(`/jobs/${props.id}/install-use`, { order_item_id: us.value.p.order_item_id, used_qty: Number(us.value.qty) }); us.value.show = false; app.ok(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ---- ติดตั้งเสร็จ ----
const fin = ref({ show: false, uses: [] });
function openFinish() {
  fin.value = { show: true, uses: parts.value.filter((p) => p.need > 0).map((p) => ({ order_item_id: p.order_item_id, description: p.description, need: p.need, used: p.used, qty: p.need })) };
}
const noAfterPhoto = computed(() => !!j.value?.after_photo_required && !photos('after').length);
const finLower = (u) => u.qty < u.used && !approve && !store;
async function doFinish() {
  if (await post('complete', { uses: fin.value.uses.map((u) => ({ order_item_id: u.order_item_id, used_qty: Number(u.qty) })) })) fin.value.show = false;
}

// ---- QC ----
const qc = ref({ show: false, rows: [], note: '' });
async function openQc() {
  if (!draftQc.value && !(await post('install-qc'))) return;
  // C109/C110 ตั้งต้น = ยังไม่ตอบ (ไม่ถือว่าผ่านเอง) · ข้อที่ผ่าน/N/A รอบก่อนคัดลอกมา
  qc.value = { show: true, note: '', rows: draftQc.value.results.map((r) => ({ id: r.id, name: r.name, name_th: r.name_th, name_en: r.name_en, group: r.group_name || '', required: r.is_required !== false, copied: !!r.copied, status: r.status || null, note: r.note || '' })) };
}
const QC_ST = [['pass', 'mdi-check', 'success'], ['fail', 'mdi-close', 'error'], ['na', 'mdi-minus', 'neutral']];
const qcGroups = computed(() => { const out = []; for (const r of qc.value.rows) { let g = out.at(-1); if (!g || g.name !== r.group) out.push((g = { name: r.group, rows: [] })); g.rows.push(r); } return out; });
const needWhy = (r) => r.status === 'fail' || (r.status === 'na' && r.required);
const qcLeft = computed(() => qc.value.rows.filter((r) => !r.status && r.required).length);
const qcNoWhy = computed(() => qc.value.rows.filter((r) => needWhy(r) && !r.note.trim()).length);
const qcOk = computed(() => !qcLeft.value && !qcNoWhy.value);
const qcWillFail = computed(() => qc.value.rows.some((r) => r.status === 'fail'));
const qcPick = (r, st) => { r.status = r.status === st ? null : st; };
async function doQc() {
  busy.value = true;
  try {
    const r = await api.post(`/jobs/${props.id}/install-qc/finish`, { results: qc.value.rows.map((x) => ({ id: x.id, status: x.status, note: x.note.trim() || null })), note: qc.value.note || undefined });
    qc.value.show = false; app.ok();
    // QC ไม่ผ่าน → งานกลับไปหาช่างในงาน ช่างผู้ตรวจอาจเปิดงานนี้ไม่ได้แล้ว
    if (r.customer === undefined && r.order === undefined) router.push('/jobs'); else j.value = r;
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ---- ส่งกลับให้ช่างแก้ ----
const sb = ref({ show: false, reason: '' });
async function doSendBack() { if (await post('send-back', { reason: sb.value.reason.trim() })) sb.value.show = false; }

// ---- ผู้จัดการอนุญาตส่งมอบค้างจ่าย ----
const ua = ref({ show: false, reason: '' });
async function doUnpaid() { if (await post('unpaid-approval', { reason: ua.value.reason.trim() })) ua.value.show = false; }
const unpaidOk = computed(() => !!j.value?.unpaid_approved_by && j.value.unpaid_amount_thb != null && balance.value <= j.value.unpaid_amount_thb);

// ---- ส่งมอบ ----
const ho = ref({ show: false, lines: [], ref: '', refund_method: 'cash', refund_account_id: null });
const methods = computed(() => (app.meta?.methods || []).filter((m) => m === 'cash' || m === 'transfer').map((m) => ({ value: m, title: t(`method.${m}`) })));
function openHandover() {
  const due = balance.value;
  ho.value = { show: true, ref: newRef(), lines: due > 0 && !unpaidOk.value ? [{ method: 'cash', currency: 'THB', amount: D.fromCents(due) }] : [], refund_method: 'cash', refund_account_id: null };
}
const hoReceived = computed(() => ho.value.lines.reduce((a, l) => a + (l.amount ? D.toBase(l.amount, l.currency, l.currency === 'THB' ? '1' : app.rates[l.currency]) || 0 : 0), 0));
const hoLeft = computed(() => Math.max(balance.value - hoReceived.value, 0));
const hoOk = computed(() => balance.value <= 0 || hoLeft.value === 0 || (unpaidOk.value && hoLeft.value <= j.value.unpaid_amount_thb));
async function doHandover() {
  const refund = balance.value < 0;
  const lines = ho.value.lines.filter((l) => l.amount);
  const body = {
    client_ref: ho.value.ref,
    payments: balance.value > 0 && lines.length ? lines : undefined, change_currency: balance.value > 0 && lines.length ? payCurrency(lines) : undefined,
    refund_method: refund ? ho.value.refund_method : undefined, refund_account_id: (refund && ho.value.refund_account_id) || undefined,
  };
  busy.value = true;
  try { j.value = await api.post(`/jobs/${props.id}/install-handover`, body); ho.value.show = false; app.ok(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ---- ยกเลิก ----
const cx = ref({ show: false, reason: '', actions: {}, dep: 'refund', keep: null, refund_method: 'cash', refund_account_id: null });
const usedParts = computed(() => parts.value.filter((p) => p.used > 0));
function openCancel() { cx.value = { show: true, reason: '', actions: Object.fromEntries(usedParts.value.map((p) => [p.order_item_id, 'return'])), dep: 'refund', keep: null, refund_method: 'cash', refund_account_id: null }; }
const paid = computed(() => j.value?.order.paid_thb || 0);
const keepCents = computed(() => (cx.value.keep ? D.cents(cx.value.keep) : 0));
const cxNeedsManager = computed(() => usedParts.value.length > 0 || (paid.value > 0 && cx.value.dep !== 'refund'));
const cxOk = computed(() => cx.value.reason.trim() && (!cxNeedsManager.value || approve)
  && (cx.value.dep !== 'part' || (keepCents.value > 0 && keepCents.value < paid.value)));
async function doCancel() {
  const c = cx.value;
  const body = {
    reason: c.reason.trim(), used_parts: usedParts.value.map((p) => ({ order_item_id: p.order_item_id, action: c.actions[p.order_item_id] })),
    deposit_action: paid.value > 0 && c.dep !== 'refund' ? 'forfeit' : undefined, keep_thb: c.dep === 'part' ? keepCents.value : undefined,
    refund_method: paid.value > 0 && c.dep !== 'keep' ? c.refund_method : undefined, refund_account_id: c.refund_account_id || undefined,
  };
  if (await post('cancel', body)) cx.value.show = false;
}

// ---- แก้นัดหมาย / ช่าง ----
const edit = ref({ show: false, scheduled_at: '', technician_ids: [], note: '', technicians: [] });
async function openEdit() {
  try {
    edit.value = { show: true, scheduled_at: toLocalInput(j.value.scheduled_at), technician_ids: j.value.technicians.map((x) => x.user_id), note: j.value.note || '', technicians: await api.get('/staff', { role: 'technician' }) };
  } catch (e) { app.fail(e); }
}
async function saveEdit() {
  busy.value = true;
  try {
    j.value = await api.put(`/jobs/${props.id}`, { scheduled_at: fromLocalInput(edit.value.scheduled_at), technician_ids: edit.value.technician_ids, note: edit.value.note });
    edit.value.show = false; app.ok();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ---- แก้รายการ (ฝ่ายขาย/ผู้จัดการ · หลังเริ่มลด/ลบ/เปลี่ยนราคา = ผู้จัดการ) ----
const ei = ref({ show: false, rows: [], services: [], addService: null, confirmZero: false });
async function openItems() {
  try {
    const services = (await api.get('/services', { active: 1, limit: 200 })).rows.filter((s) => !s.is_diagnosis);
    ei.value = {
      show: true, services, addService: null, confirmZero: false,
      rows: j.value.order.items.map((i) => ({ id: i.id, item_type: i.item_type, product_id: i.product_id, service_id: i.service_id, description: i.description, qty: i.qty, min: (partOf(i.id)?.used || 0) + i.delivered_qty })),
    };
  } catch (e) { app.fail(e); }
}
function addPart(p) { ei.value.rows.push({ item_type: 'product', product_id: p.id, description: p.name, qty: 1, min: 0 }); }
function addSvc(id) {
  const s = ei.value.services.find((x) => x.id === id);
  if (s) ei.value.rows.push({ item_type: 'service', service_id: s.id, description: locName(s, locale.value), qty: 1, min: 0, zero: !s.price });
  ei.value.addService = null;
}
const eiZero = computed(() => ei.value.rows.some((r) => r.zero));
async function saveItems() {
  busy.value = true;
  try {
    j.value = await api.put(`/jobs/${props.id}/install-items`, {
      items: ei.value.rows.map((r) => ({ id: r.id, item_type: r.item_type, product_id: r.product_id || undefined, service_id: r.service_id || undefined, qty: Number(r.qty) })),
      confirm_zero: ei.value.confirmZero || undefined,
    });
    ei.value.show = false; app.ok();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ---- รูป ----
const uploading = ref('');
async function upload(kind, e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  uploading.value = kind;
  try { await api.upload(`/jobs/${props.id}/photos`, file, { kind }); await load(); } catch (err) { app.fail(err); } finally { uploading.value = ''; }
}
async function removePhoto(p) {
  if (!(await app.confirm(t('job.removePhoto'), '', true))) return;
  try { await api.del(`/jobs/${props.id}/photos/${p.id}`); await load(); } catch (e) { app.fail(e); }
}
const canPhoto = computed(() => isOpen.value && (tech.value || manage));

// ---- แก้วันหมดประกัน ----
const wEdit = ref({ show: false, id: null, end_date: '' });
async function saveWarranty() {
  try { await api.put(`/warranties/${wEdit.value.id}`, { end_date: wEdit.value.end_date }); wEdit.value.show = false; app.ok(); await load(); } catch (e) { app.fail(e); }
}
</script>

<template>
  <div class="page">
    <v-progress-linear v-if="loading && !j" indeterminate color="primary" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <template v-if="j">
      <PageHeader :title="j.number" back="/jobs">
        <template #subtitle>
          <StatusChip :status="st" />
          <span v-if="shortCount && editable" class="badge-warn" data-testid="ij-waiting"><v-icon icon="mdi-package-variant-remove" size="14" /> {{ $t('ij.waiting') }}</span>
          <span>{{ $t('job.scheduledAt') }}: {{ dateTime(j.scheduled_at) }}</span>
        </template>
        <v-menu v-if="isOpen && (manage || approve || tech)">
          <template #activator="{ props: mp }"><v-btn v-bind="mp" variant="outlined" prepend-icon="mdi-dots-vertical">{{ $t('c.more') }}</v-btn></template>
          <v-list density="comfortable">
            <v-list-item v-if="manage" prepend-icon="mdi-calendar-edit" :title="$t('c.edit')" @click="openEdit" />
            <v-list-item v-if="manage && editable" prepend-icon="mdi-format-list-bulleted" :title="$t('ij.editItems')" data-testid="ij-edit-items" @click="openItems" />
            <v-list-item v-if="editable && shortCount" prepend-icon="mdi-package-variant-closed-check" :title="$t('ij.reserveAgain')" @click="reserveAgain" />
            <v-list-item v-if="manage && ['qc', 'ready'].includes(st)" prepend-icon="mdi-undo" :title="$t('ij.sendBack')" @click="sb = { show: true, reason: '' }" />
            <v-list-item v-if="approve && st === 'ready' && balance > 0" prepend-icon="mdi-account-check-outline" :title="$t('ij.unpaidApprove')" data-testid="ij-unpaid" @click="ua = { show: true, reason: '' }" />
            <v-list-item v-if="manage" prepend-icon="mdi-close-circle-outline" base-color="error" :disabled="busy" :title="$t('job.cancel')" data-testid="ij-cancel" @click="openCancel" />
          </v-list>
        </v-menu>
        <v-btn v-if="tech && st === 'scheduled'" variant="flat" color="primary" prepend-icon="mdi-play" :loading="busy" :disabled="shortCount > 0" data-testid="ij-start" @click="startJob">{{ $t('ij.start') }}</v-btn>
        <template v-if="tech && st === 'in_progress'">
          <v-btn variant="outlined" prepend-icon="mdi-pause" data-testid="ij-pause" @click="pz = { show: true, reason: 'waiting_parts', note: '' }">{{ $t('ij.pause') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-check" data-testid="ij-finish" @click="openFinish">{{ $t('ij.finish') }}</v-btn>
        </template>
        <v-btn v-if="tech && st === 'paused'" variant="flat" color="primary" prepend-icon="mdi-play" :loading="busy" data-testid="ij-resume" @click="resume">{{ $t('ij.resume') }}</v-btn>
        <v-btn v-if="qcUser && st === 'qc'" variant="flat" color="primary" prepend-icon="mdi-clipboard-check-outline" :loading="busy" data-testid="ij-qc" @click="openQc">{{ $t('ij.qcTitle') }}</v-btn>
        <v-btn v-if="(manage || app.can('sales.manage')) && st === 'ready'" variant="flat" color="primary" prepend-icon="mdi-car-key" data-testid="ij-handover" @click="openHandover">{{ $t('ij.handover') }}</v-btn>
      </PageHeader>

      <!-- ขั้นงาน -->
      <div v-if="st !== 'cancelled'" class="steps card card-pad" :aria-label="$t('ij.steps')">
        <div v-for="(s, i) in steps" :key="s" class="step" :class="{ done: i < stepIdx, now: i === stepIdx }">
          <span class="dot">{{ i < stepIdx ? '✓' : i + 1 }}</span><span class="lbl">{{ $t(`st.${s}`) }}</span>
        </div>
      </div>
      <v-alert v-if="st === 'paused'" type="warning" variant="tonal" density="compact" class="mb-4">
        {{ $t('ij.pausedFor', { r: $t(`ij.pr.${j.pause_reason}`) }) }}<span v-if="j.pause_note"> · {{ j.pause_note }}</span>
      </v-alert>
      <v-alert v-if="shortCount && st === 'scheduled'" type="warning" variant="tonal" density="compact" class="mb-4">{{ $t('ij.waitingHint') }}</v-alert>
      <v-alert v-if="st === 'qc'" type="info" variant="tonal" density="compact" class="mb-4">{{ $t('ij.qcNeed', { s: j.qc_required.join(', ') }) }} · {{ $t('ij.qcWho') }}</v-alert>

      <div class="layout">
        <div class="d-flex flex-column ga-4">
          <div class="card">
            <div class="card-pad section-title mb-0">{{ $t('job.workItems') }}</div>
            <v-table v-stack>
              <thead>
                <tr>
                  <th>{{ $t('c.item') }}</th><th class="num">{{ $t('c.qty') }}</th><th class="num">{{ $t('ij.used') }}</th><th>{{ $t('c.status') }}</th>
                  <th v-if="seesMoney" class="num">{{ $t('c.total') }}</th><th />
                </tr>
              </thead>
              <tbody>
                <tr v-for="i in j.order.items" :key="i.id">
                  <td><div class="font-weight-medium">{{ i.description }}</div><div class="small muted">{{ i.item_type === 'service' ? $t('c.service') : (i.product?.sku || $t('job.part')) }}</div></td>
                  <td class="num">{{ i.qty }}</td>
                  <td class="num">{{ i.item_type === 'product' ? (partOf(i.id)?.used ?? i.delivered_qty) : '–' }}</td>
                  <td>
                    <span v-if="i.item_type !== 'product'" class="muted">–</span>
                    <template v-else-if="partOf(i.id)">
                      <span v-if="partOf(i.id).short" class="badge-warn">{{ $t('ij.short', { n: partOf(i.id).short }) }}</span>
                      <span v-else-if="partOf(i.id).reserved" class="badge-ok">{{ $t('ij.reserved') }} {{ partOf(i.id).reserved }}</span>
                      <span v-if="editable" class="small muted ml-1">{{ $t('ij.onHand') }} {{ partOf(i.id).on_hand }}</span>
                    </template>
                  </td>
                  <td v-if="seesMoney" class="num">{{ thb(i.line_total_thb) }}</td>
                  <td class="text-right">
                    <v-btn
                      v-if="i.item_type === 'product' && partOf(i.id) && ['in_progress', 'paused'].includes(st) && (tech || store)"
                      variant="text" size="small" color="primary" @click="us = { show: true, p: partOf(i.id), qty: partOf(i.id).used }"
                    >{{ $t('ij.setUse') }}</v-btn>
                  </td>
                </tr>
              </tbody>
            </v-table>
            <div v-if="editable" class="card-pad small muted">{{ $t('ij.stockHint') }}</div>
          </div>

          <div class="card card-pad">
            <div class="section-title">{{ $t('job.photos') }}</div>
            <div class="photo-grid">
              <div v-for="kind in ['before', 'after']" :key="kind">
                <div class="d-flex align-center mb-2">
                  <span class="font-weight-medium">{{ $t(`job.${kind}`) }}<span v-if="kind === 'after' && j.after_photo_required" class="text-error"> *</span></span>
                  <v-spacer />
                  <v-btn v-if="canPhoto" tag="label" variant="text" size="small" color="primary" prepend-icon="mdi-camera-plus-outline" :loading="uploading === kind">
                    {{ $t('job.addPhoto') }}
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden @change="upload(kind, $event)">
                  </v-btn>
                </div>
                <div v-if="!photos(kind).length" class="no-photo muted">{{ $t('job.noPhoto') }}</div>
                <div class="thumbs">
                  <div v-for="p in photos(kind)" :key="p.id" class="thumb">
                    <a :href="p.path" target="_blank" rel="noopener"><img :src="p.path" :alt="$t(`job.${kind}`)" loading="lazy"></a>
                    <v-btn v-if="canPhoto" icon="mdi-close" size="x-small" class="del" :aria-label="$t('c.remove')" @click="removePhoto(p)" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div v-if="j.qc_checks?.length" class="card card-pad">
            <div class="section-title">{{ $t('ij.qcTitle') }}</div>
            <div v-for="c in j.qc_checks" :key="c.id" class="qc-round">
              <div class="small muted">{{ $t('ij.qcRound', { n: c.round }) }} · {{ c.inspector?.full_name }} <span v-if="c.done_at">· {{ dateTime(c.done_at) }}</span></div>
              <div v-if="c.result" class="small mb-1" :class="c.result === 'pass' ? 'text-success' : 'text-error'">{{ $t(c.result === 'pass' ? 'ij.qcPassed' : 'ij.qcFailed') }}</div>
              <div v-for="r in c.results" :key="r.id" class="d-flex ga-2 align-center">
                <v-icon :icon="r.status === 'pass' ? 'mdi-check-circle' : r.status === 'fail' ? 'mdi-close-circle' : r.status === 'na' ? 'mdi-minus-circle-outline' : 'mdi-circle-outline'" :color="r.status === 'pass' ? 'success' : r.status === 'fail' ? 'error' : undefined" size="16" />
                <span>{{ locName(r, locale) }}</span><span v-if="r.status === 'na'" class="small muted">· {{ $t('ck.st.na') }}</span><span v-if="r.note" class="small muted">· {{ r.note }}</span>
              </div>
            </div>
          </div>

          <div v-if="j.warranties.length" class="card">
            <div class="card-pad section-title mb-0">{{ $t('job.warranties') }}</div>
            <v-table v-stack>
              <thead><tr><th>{{ $t('c.item') }}</th><th>{{ $t('job.warrantyStart') }}</th><th>{{ $t('job.warrantyEnd') }}</th><th /></tr></thead>
              <tbody>
                <tr v-for="w in j.warranties" :key="w.id">
                  <td>{{ w.description }}</td><td>{{ date(w.start_date) }}</td><td>{{ date(w.end_date) }}</td>
                  <td class="text-right"><v-btn v-if="approve" icon="mdi-pencil-outline" variant="text" size="small" :aria-label="$t('c.edit')" @click="wEdit = { show: true, id: w.id, end_date: w.end_date }" /></td>
                </tr>
              </tbody>
            </v-table>
          </div>
        </div>

        <div class="d-flex flex-column ga-4">
          <div class="card card-pad">
            <dl class="dl">
              <dt>{{ $t('c.customer') }}</dt><dd>{{ j.customer?.name || $t('c.walkIn') }}<span v-if="j.customer?.phone" class="muted"> · {{ j.customer.phone }}</span></dd>
              <dt>{{ $t('c.vehicle') }}</dt><dd>{{ veh(j.vehicle) }}</dd>
              <template v-if="j.vehicle?.vin"><dt>VIN</dt><dd>{{ j.vehicle.vin }}</dd></template>
              <dt>{{ $t('job.technicians') }}</dt><dd>{{ j.technicians.map((x) => x.user?.full_name).join(', ') || '–' }}</dd>
              <template v-if="j.started_at"><dt>{{ $t('job.startedAt') }}</dt><dd>{{ dateTime(j.started_at) }}</dd></template>
              <template v-if="j.completed_at"><dt>{{ $t('job.completedAt') }}</dt><dd>{{ dateTime(j.completed_at) }}</dd></template>
              <template v-if="j.handover_at"><dt>{{ $t('ij.handedAt') }}</dt><dd>{{ dateTime(j.handover_at) }}</dd></template>
              <template v-if="st === 'cancelled' && j.cancel_reason"><dt>{{ $t('ij.cancelledBy') }}</dt><dd>{{ j.cancelled_user?.full_name || '–' }} · {{ j.cancel_reason }}</dd></template>
              <template v-if="j.note"><dt>{{ $t('c.note') }}</dt><dd>{{ j.note }}</dd></template>
            </dl>
          </div>
          <div v-if="seesMoney" class="card card-pad">
            <div class="d-flex align-center mb-2">
              <div class="section-title mb-0">{{ $t('job.billing') }}</div><v-spacer />
              <v-btn variant="text" size="small" color="primary" :to="`/orders/${j.order.id}`">{{ j.order.number }}</v-btn>
            </div>
            <div class="sum-row"><span class="muted">{{ $t('c.grandTotal') }}</span><span class="num">{{ thb(j.order.total_thb) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('c.paid') }}</span><span class="num">{{ thb(j.order.paid_thb) }}</span></div>
            <div class="sum-row font-weight-bold" :class="{ 'text-warning': balance > 0 }"><span>{{ $t('c.balance') }}</span><span class="num">{{ thb(balance) }}</span></div>
            <div v-if="j.unpaid_approved_by" class="small mt-2" :class="unpaidOk ? 'text-success' : 'muted'">
              {{ $t('ij.unpaidOk', { a: thb(j.unpaid_amount_thb), n: j.unpaid_approver?.full_name || '', r: j.unpaid_reason }) }}
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- พักงาน -->
    <v-dialog v-model="pz.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.pauseTitle') }}</v-card-title>
        <v-card-text class="px-5">
          <v-radio-group v-model="pz.reason" hide-details>
            <v-radio v-for="r in (j?.pause_reasons || [])" :key="r" :value="r" :label="$t(`ij.pr.${r}`)" />
          </v-radio-group>
          <v-textarea v-model="pz.note" class="mt-3" rows="2" auto-grow maxlength="255" :label="pz.reason === 'other' ? `${$t('c.note')} *` : $t('c.note')" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="pz.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!pzOk" :loading="busy" data-testid="ij-pause-save" @click="doPause">{{ $t('ij.pause') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- บันทึกใช้อะไหล่ -->
    <v-dialog v-model="us.show" max-width="420">
      <v-card v-if="us.p">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.setUse') }} · {{ us.p.description }}</v-card-title>
        <v-card-text class="px-5">
          <v-text-field v-model.number="us.qty" type="number" min="0" :max="us.p.need" :label="$t('ij.usedQty')" :suffix="`/ ${us.p.need}`" />
          <div v-if="us.qty < us.p.used && !approve && !store" class="small text-warning">{{ $t('ij.lowerHint') }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="us.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="us.qty < 0 || us.qty > us.p.need" @click="doUse">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ติดตั้งเสร็จ -->
    <v-dialog v-model="fin.show" max-width="520">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.finishTitle') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <div v-for="u in fin.uses" :key="u.order_item_id" class="fin-row">
            <div class="min0"><div class="ell font-weight-medium">{{ u.description }}</div><div class="small muted">{{ $t('ij.need') }} {{ u.need }}</div></div>
            <v-text-field v-model.number="u.qty" type="number" min="0" :max="u.need" density="compact" hide-details style="max-width: 110px" :aria-label="$t('ij.usedQty')" />
          </div>
          <div v-if="fin.uses.some(finLower)" class="small text-warning">{{ $t('ij.lowerHint') }}</div>
          <div class="small muted">{{ $t('ij.finishHint') }}</div>
          <v-alert v-if="noAfterPhoto" type="warning" variant="tonal" density="compact">{{ $t('ij.needAfterPhoto') }}</v-alert>
          <div class="small font-weight-medium">{{ j?.qc_required?.length ? $t('ij.finishNextQc') : $t('ij.finishNextReady') }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="fin.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn
            variant="flat" color="primary" :loading="busy" data-testid="ij-finish-save"
            :disabled="noAfterPhoto || fin.uses.some((u) => u.qty < 0 || u.qty > u.need || finLower(u))" @click="doFinish"
          >{{ $t('ij.finish') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- QC -->
    <v-dialog v-model="qc.show" max-width="720" persistent scrollable>
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5 d-flex align-center ga-2 flex-wrap text-wrap">
          <span>{{ $t('ij.qcTitle') }} · {{ j?.number }}</span><v-spacer />
          <span class="small muted">{{ $t('ck.progress', { a: qc.rows.filter((r) => r.status).length, b: qc.rows.length }) }}</span>
        </v-card-title>
        <v-divider />
        <v-card-text class="px-5 py-2">
          <div v-for="g in qcGroups" :key="g.name">
            <div v-if="g.name" class="qc-grp">{{ g.name }}</div>
            <div v-for="r in g.rows" :key="r.id" class="qc-it">
              <div class="min0">
                <div class="font-weight-medium">{{ locName(r, locale) }}<span v-if="!r.required" class="qc-opt">{{ $t('ck.optional') }}</span></div>
                <div v-if="r.copied" class="small muted">{{ $t('ck.copied') }}</div>
              </div>
              <div class="qc-seg" role="group" :aria-label="locName(r, locale)">
                <button
                  v-for="[s, icon, tone] in QC_ST" :key="s" type="button" :class="[`s-${tone}`, { on: r.status === s }]" :aria-pressed="String(r.status === s)"
                  :data-testid="`ij-qc-${s}-${r.id}`" @click="qcPick(r, s)"
                ><v-icon :icon="icon" size="16" class="mr-1" />{{ $t(`ck.st.${s}`) }}</button>
              </div>
              <v-text-field
                v-if="r.status === 'fail' || r.status === 'na' || r.note" v-model="r.note" class="qc-note" density="compact" hide-details maxlength="255"
                :placeholder="r.status === 'fail' ? $t('ck.failWhy') : (needWhy(r) ? $t('ck.naWhy') : $t('c.note'))" :error="needWhy(r) && !r.note.trim()"
              />
            </div>
          </div>
          <v-text-field v-model="qc.note" :label="$t('ck.overallNote')" density="compact" hide-details maxlength="500" class="mt-4" />
        </v-card-text>
        <v-divider />
        <v-card-actions class="px-5 py-3 ga-2 flex-wrap">
          <span v-if="qcLeft" class="small text-warning">{{ $t('ck.qcAnswerAll', { n: qcLeft }) }}</span>
          <span v-else-if="qcNoWhy" class="small text-warning">{{ $t('ij.qcNeedWhy', { n: qcNoWhy }) }}</span>
          <span v-else class="small" :class="qcWillFail ? 'text-error' : 'text-success'">{{ qcWillFail ? $t('ij.qcFailed') : $t('ij.qcWillPass') }}</span>
          <v-spacer /><v-btn variant="text" @click="qc.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!qcOk" :loading="busy" data-testid="ij-qc-save" @click="doQc">{{ $t('ij.qcSave') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ส่งกลับให้ช่างแก้ -->
    <v-dialog v-model="sb.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.sendBack') }}</v-card-title>
        <v-card-text class="px-5"><v-textarea v-model="sb.reason" rows="2" auto-grow maxlength="255" :label="$t('ij.sendBackReason')" /></v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="sb.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!sb.reason.trim()" :loading="busy" @click="doSendBack">{{ $t('ij.sendBack') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ผู้จัดการอนุญาตค้างจ่าย -->
    <v-dialog v-model="ua.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.unpaidApprove') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <div class="font-weight-medium">{{ $t('ij.unpaidAmount', { a: `฿${thb(balance)}` }) }}</div>
          <div class="small muted">{{ $t('ij.unpaidNote') }}</div>
          <v-textarea v-model="ua.reason" rows="2" auto-grow maxlength="255" :label="$t('ij.unpaidReason')" data-testid="ij-unpaid-reason" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="ua.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!ua.reason.trim()" :loading="busy" data-testid="ij-unpaid-save" @click="doUnpaid">{{ $t('ij.unpaidApprove') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ส่งมอบ -->
    <v-dialog v-model="ho.show" max-width="600" persistent>
      <v-card v-if="ho.show && j">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.handoverTitle') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <div>
            <div v-for="i in j.order.items" :key="i.id" class="sum-row"><span class="ell">{{ i.description }} × {{ i.qty }}</span><span class="num">฿{{ thb(i.line_total_thb) }}</span></div>
          </div>
          <div class="cl-sum">
            <div class="sum-row"><span class="muted">{{ $t('c.grandTotal') }} · {{ j.order.number }}</span><span class="num">฿{{ thb(j.order.total_thb - j.order.returned_thb) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('c.paid') }}</span><span class="num">฿{{ thb(j.order.paid_thb) }}</span></div>
            <div class="sum-row font-weight-bold"><span>{{ $t('c.balance') }}</span><span class="num" :class="balance > 0 ? 'text-warning' : 'text-success'">฿{{ thb(Math.abs(balance)) }}</span></div>
          </div>
          <PaymentLines v-if="balance > 0" v-model="ho.lines" :due="balance" />
          <template v-else-if="balance < 0">
            <v-select v-model="ho.refund_method" :items="methods" :label="$t('sale.refundMethod')" hide-details />
            <AccountSelect v-model="ho.refund_account_id" :method="ho.refund_method" currency="THB" />
          </template>
          <v-alert v-if="balance > 0 && hoLeft > 0" :type="unpaidOk ? 'info' : 'warning'" variant="tonal" density="compact" data-testid="ij-ho-left">
            <template v-if="unpaidOk">{{ $t('ij.unpaidOk', { a: thb(j.unpaid_amount_thb), n: j.unpaid_approver?.full_name || '', r: j.unpaid_reason }) }}</template>
            <template v-else>{{ $t('ij.unpaidNeed', { a: `฿${thb(hoLeft)}` }) }}</template>
          </v-alert>
          <div class="small muted">{{ $t('ij.handoverHint') }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="ho.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-car-key" :disabled="!hoOk" :loading="busy" data-testid="ij-handover-save" @click="doHandover">{{ $t('ij.handover') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ยกเลิก -->
    <v-dialog v-model="cx.show" max-width="560">
      <v-card v-if="j">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.cancelTitle') }} · {{ j.number }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <div class="small muted">{{ $t('ij.cancelBill', { n: j.order.number }) }}</div>
          <template v-if="usedParts.length">
            <div class="lbl font-weight-medium">{{ $t('ij.usedParts') }}</div>
            <div v-for="p in usedParts" :key="p.order_item_id">
              <div class="small">{{ p.description }} × {{ p.used }}</div>
              <v-radio-group v-model="cx.actions[p.order_item_id]" inline hide-details density="compact">
                <v-radio value="return" :label="$t('ij.ua.return')" />
                <v-radio value="damage" :label="$t('ij.ua.damage')" />
              </v-radio-group>
            </div>
          </template>
          <template v-if="paid > 0">
            <div class="lbl font-weight-medium">{{ $t('ij.deposit', { a: `฿${thb(paid)}` }) }}</div>
            <v-radio-group v-model="cx.dep" hide-details density="compact">
              <v-radio value="refund" :label="$t('ij.dep.refund')" />
              <v-radio value="keep" :label="$t('ij.dep.keep')" />
              <v-radio value="part" :label="$t('ij.dep.part')" />
            </v-radio-group>
            <MoneyInput v-if="cx.dep === 'part'" v-model="cx.keep" :label="$t('ij.keepAmount')" />
            <template v-if="cx.dep !== 'keep'">
              <v-select v-model="cx.refund_method" :items="methods" :label="$t('sale.refundMethod')" hide-details />
              <AccountSelect v-model="cx.refund_account_id" :method="cx.refund_method" currency="THB" />
            </template>
          </template>
          <v-textarea v-model="cx.reason" rows="2" auto-grow maxlength="255" :label="$t('ij.cancelReason')" data-testid="ij-cancel-reason" />
          <div v-if="cxNeedsManager && !approve" class="small text-warning">{{ $t('ij.managerOnly') }}</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="cx.show = false">{{ $t('c.back') }}</v-btn>
          <v-btn variant="flat" color="error" :disabled="!cxOk" :loading="busy" data-testid="ij-cancel-save" @click="doCancel">{{ $t('job.cancel') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- แก้รายการ -->
    <v-dialog v-model="ei.show" max-width="640">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('ij.editItems') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <div v-if="st !== 'scheduled'" class="small muted">{{ $t('ij.editHint') }}</div>
          <div v-for="(r, k) in ei.rows" :key="r.id || `n${k}`" class="fin-row">
            <div class="min0"><div class="ell font-weight-medium">{{ r.description }}</div><div class="small muted">{{ r.item_type === 'service' ? $t('c.service') : $t('job.part') }}<template v-if="r.min"> · {{ $t('ij.used') }} {{ r.min }}</template></div></div>
            <v-text-field v-model.number="r.qty" type="number" :min="Math.max(r.min, 1)" density="compact" hide-details style="max-width: 100px" :aria-label="$t('c.qty')" />
            <v-btn icon="mdi-delete-outline" variant="text" size="small" :disabled="r.min > 0" :aria-label="$t('c.remove')" @click="ei.rows.splice(k, 1)" />
          </div>
          <v-select v-model="ei.addService" :items="ei.services.map((s) => ({ value: s.id, title: locName(s, locale) }))" :label="$t('ij.addService')" hide-details clearable @update:model-value="addSvc" />
          <ProductPicker :label="$t('ij.addPart')" @pick="addPart" />
          <v-checkbox v-if="eiZero" v-model="ei.confirmZero" :label="$t('zp.tick', { n: ei.rows.filter((r) => r.zero).map((r) => r.description).join(', ') })" hide-details density="compact" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="ei.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!ei.rows.length || ei.rows.some((r) => !(r.qty >= Math.max(r.min, 1))) || (eiZero && !ei.confirmZero)" data-testid="ij-items-save" @click="saveItems">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="edit.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('c.edit') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <DateField v-model="edit.scheduled_at" time :label="$t('job.scheduledAt')" />
          <v-select v-model="edit.technician_ids" :items="edit.technicians" item-title="full_name" item-value="id" multiple chips closable-chips :label="$t('job.technicians')" />
          <v-textarea v-model="edit.note" :label="$t('c.note')" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="edit.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" @click="saveEdit">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="wEdit.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('job.warrantyEnd') }}</v-card-title>
        <v-card-text class="px-5"><DateField v-model="wEdit.end_date" /></v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="wEdit.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" @click="saveWarranty">{{ $t('c.save') }}</v-btn>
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
.cl-sum { border-top: 1px solid var(--c-border); padding-top: var(--sp-2); }
.min0 { min-width: 0; flex: 1; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fin-row { display: flex; align-items: center; gap: var(--sp-3); }
.photo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-6); }
@media (max-width: 700px) { .photo-grid { grid-template-columns: 1fr; } }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: var(--sp-2); }
.thumb { position: relative; aspect-ratio: 4 / 3; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb .del { position: absolute; top: 4px; right: 4px; }
.no-photo { border: 1px dashed var(--c-border); border-radius: var(--r-sm); padding: var(--sp-4); text-align: center; font-size: var(--fs-xs); }
.badge-warn, .badge-ok { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.badge-warn { background: var(--c-warning-soft); color: var(--c-warning); }
.badge-ok { background: var(--c-success-soft); color: var(--c-success); }
.steps { display: flex; gap: var(--sp-2); margin-bottom: var(--sp-4); overflow-x: auto; }
.step { display: flex; align-items: center; gap: var(--sp-2); flex: 1; min-width: 110px; color: var(--c-muted); }
.step.done, .step.now { color: inherit; }
.step.now .lbl { font-weight: 700; }
.step .dot { width: 24px; height: 24px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 12px; border: 1px solid var(--c-border); flex: none; }
.step.now .dot { background: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); border-color: transparent; }
.step.done .dot { background: var(--c-success-soft); color: var(--c-success); border-color: transparent; }
.qc-grp { margin-top: var(--sp-3); font-size: var(--fs-xs); font-weight: 700; color: var(--c-muted); }
.qc-it { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--sp-2); align-items: center; padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.qc-it:last-child { border-bottom: 0; }
.qc-note { grid-column: 1 / -1; }
.qc-opt { display: inline-block; margin-left: 6px; padding: 0 6px; border: 1px solid var(--c-border); border-radius: var(--r-sm); font-size: 12px; font-weight: 400; color: var(--c-muted); }
.qc-seg { display: inline-flex; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.qc-seg button { padding: 0 10px; height: 36px; font: inherit; font-size: var(--fs-xs); color: var(--c-muted); background: var(--c-surface); border: 0; border-right: 1px solid var(--c-border); cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; }
.qc-seg button:last-child { border-right: 0; }
.qc-seg button:hover { background: var(--c-hover); color: var(--c-text); }
.qc-seg button:focus-visible { outline: 2px solid var(--c-primary); outline-offset: -2px; }
.qc-seg button.on { font-weight: 700; }
.qc-seg button.on.s-success { background: var(--c-success-soft); color: var(--c-success); }
.qc-seg button.on.s-error { background: var(--c-error-soft); color: var(--c-error); }
.qc-seg button.on.s-neutral { background: var(--c-hover); color: var(--c-text); }
@media (max-width: 600px) { .qc-it { grid-template-columns: 1fr; } .qc-seg button { height: 40px; padding: 0 14px; } }
.qc-round { padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); }
.qc-round:last-child { border-bottom: 0; }
.lbl { font-size: var(--fs-sm); }
</style>
