<script setup>
// หน้างานของช่าง (T-1…T-3 · docs/auto-repair/TECHNICIAN_WORK_DESIGN.md · กฎ C81–C84)
// ทีละขั้น ปุ่มหลักเดียวด้านล่าง: กวด → ລໍຖ້າ → ສ້ອມ (จับเวลา) → ທົດສອບ → QC · ไม่มีราคา · รายละเอียดเต็มอยู่หลังปุ่ม ⓘ
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { num, locName, dateTime } from '../utils/format';
import { plateOf, carOf, tasksOf, hoursOf, runningOn, clock, reasonOf } from '../utils/repair';
import RepairChecks from './RepairChecks.vue';
import FindingDialog from './FindingDialog.vue';
import FindingDetails from './FindingDetails.vue';
import UnsafeBanner from './UnsafeBanner.vue';
import InjectorTests from './InjectorTests.vue';
import PickTiles from './PickTiles.vue';

const props = defineProps({ job: { type: Object, required: true }, systems: { type: Array, default: () => [] }, startBlock: { type: String, default: '' }, uploading: { type: String, default: '' } });
const emit = defineEmits(['changed', 'photo', 'remove-photo', 'full']);
const app = useApp();
const { t, locale } = useI18n();
const j = computed(() => props.job);
const me = app.user.id;
const busy = ref('');
async function run(key, fn, msg = false) {
  if (busy.value) return false;
  busy.value = key;
  try { emit('changed', await fn()); if (msg !== false) app.ok(msg); return true; } catch (e) { app.fail(e); return false; } finally { busy.value = ''; }
}

// นาฬิกา: ใช้เวลา server (นาฬิกามือถือไม่ตรงก็นับถูก)
const now = ref(Date.now());
const skew = ref(0);
watch(() => j.value.server_time, (v) => { if (v) skew.value = new Date(v).getTime() - Date.now(); now.value = Date.now(); }, { immediate: true });
let timer;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 1000); });
onBeforeUnmount(() => clearInterval(timer));
const elapsed = (log) => clock(now.value + skew.value - new Date(log.started_at).getTime());

// ----- งานและขั้น -----
const lines = computed(() => j.value.estimate_lines || []);
const tasks = computed(() => tasksOf(j.value));
const mineOn = (l) => runningOn(j.value, l.id).find((x) => x.user_id === me);
const othersOn = (l) => runningOn(j.value, l.id).filter((x) => x.user_id !== me);
const current = computed(() => tasks.value.find((l) => mineOn(l)) || null);
// ยังไม่เสร็จขึ้นก่อน เสร็จแล้วลงล่าง
const rest = computed(() => tasks.value.filter((l) => l !== current.value).sort((a, b) => !!a.work_done_at - !!b.work_done_at));
const next = computed(() => (current.value ? null : rest.value.find((l) => !l.work_done_at && !othersOn(l).length)));
const left = computed(() => tasks.value.filter((l) => !l.work_done_at).length);
const test = computed(() => j.value.test || { required: false, state: 'none', round: 0 });
// C111 ผลทดสอบล่าสุดไม่ผ่าน → แนบรูปหลักฐานต่อข้อได้ 1 รูป (คนที่ทดสอบหรือผู้จัดการ, ก่อนปิดบิล · server ตรวจ)
const lastTest = computed(() => (j.value.checks || []).filter((c) => c.kind === 'test').at(-1) || null);
const testFails = computed(() => (lastTest.value?.result === 'fail' ? lastTest.value.results.filter((r) => r.status === 'fail') : []));
const canTestPhoto = computed(() => !j.value.closed_at && (lastTest.value?.inspector_id === me || app.can('jobs.approve')));
async function testPhoto(r, e) {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) await run(`tp${r.id}`, () => api.upload(`/job-check-results/${r.id}/photo`, f), t('tw.photoSaved'));
}
const qc = computed(() => j.value.qc || { required: false, state: 'none' });
const repairing = computed(() => j.value.repair_status === 'repairing');
const qcLast = computed(() => (j.value.checks || []).filter((c) => c.kind === 'qc' && c.status === 'done').at(-1) || null);
const fix = computed(() => (qc.value.state === 'fail' && !qcLast.value?.rework_done_at ? (qcLast.value?.results || []).filter((r) => r.status === 'fail') : []));
// ส่งแล้ว รอผู้ตรวจ / ตรวจผ่านแล้ว = ช่างไม่ต้องทำอะไร
const waitingQc = computed(() => qc.value.state === 'draft' || (qc.value.state === 'fail' && !!qcLast.value?.rework_done_at) || (!!j.value.qc_requested_at && qc.value.state !== 'pass' && qc.value.state !== 'fail'));
const finished = computed(() => qc.value.state === 'pass' || (!qc.value.required && !left.value && (!test.value.required || test.value.state === 'pass')));
const testing = ref(false);
const stage = computed(() => {
  if (!j.value.started_at) return lines.value.length ? 'wait' : 'inspect';
  if (waitingQc.value || finished.value) return 'qc';
  return testing.value ? 'test' : 'repair';
});
const STAGES = ['inspect', 'wait', 'repair', 'test', 'qc'];
const at = computed(() => STAGES.indexOf(stage.value));
watch(stage, (s) => { if (s !== 'test') testing.value = false; });
const answered = computed(() => lines.value.some((l) => l.status === 'approved' && !l.is_diagnosis) && !lines.value.some((l) => l.status === 'pending'));
const checkRef = ref(null);
const checks = computed(() => (j.value.checks || []).filter((c) => c.kind === 'inspection'));
const inspected = computed(() => checks.value.some((c) => c.status === 'done') && !checks.value.some((c) => c.status === 'draft'));
const sysNames = computed(() => (j.value.system_ids || []).map((id) => locName(props.systems.find((s) => s.id === id), locale.value)).filter(Boolean));

const move = (to) => run('main', () => api.post(`/jobs/${j.value.id}/repair-status`, { status: to }), t('rp.moved', { n: plateOf(j.value), s: t(`rp.st.${to}`) }));
/** ปุ่มหลักปุ่มเดียวของขั้นนี้ */
const main = computed(() => {
  if (stage.value === 'inspect' || stage.value === 'wait') {
    if (answered.value) return { icon: 'mdi-wrench', label: t('tw.startRepair'), off: !!props.startBlock, why: props.startBlock, go: () => move('repairing') };
    if (stage.value === 'inspect' && app.feat('inspection') && !inspected.value) return { icon: 'mdi-clipboard-check-outline', label: checks.value.length ? t('ck.continue') : t('ck.startIns'), go: () => checkRef.value?.openCheck('inspection') };
    // ร้านไม่ใช้ใบตรวจ: ขั้นตรวจ = แจ้งปัญหาที่พบให้ฝ่ายขาย
    if (reportFirst.value) return { icon: 'mdi-alert-circle-outline', label: t('tw.finding'), why: t('tw.inspectHint'), go: () => findRef.value.open() };
    return null;
  }
  if (stage.value === 'qc') return null;
  if (!repairing.value) return { icon: 'mdi-wrench', label: t('tw.resume'), go: () => move('repairing') };
  if (stage.value === 'test') return testMain.value;
  // ไม่ได้จับเวลาอยู่และยังมีงานเหลือ → ปุ่มหลัก = เริ่มรายการถัดไป (ไม่ปล่อยปุ่มล็อกไว้เฉยๆ)
  if (next.value) return { icon: 'mdi-play', label: t('tw.startN', { d: next.value.description }), why: t('tw.leftN', { n: left.value }), go: () => work(next.value, 'start') };
  const off = left.value > 0;
  if (!test.value.required && qc.value.required) return { icon: 'mdi-send', label: t('tw.sendQc'), off, why: off ? t('tw.leftN', { n: left.value }) : '', go: sendQc };
  return { icon: 'mdi-car-cog', label: t('tw.goTest'), off, why: off ? t('tw.leftN', { n: left.value }) : '', go: openTest };
});
const sendQc = () => run('main', () => (qc.value.state === 'fail' ? api.post(`/job-checks/${qcLast.value.id}/rework-done`) : api.post(`/jobs/${j.value.id}/qc-request`)), t('ck.sentQc'));

// ----- จับเวลา -----
const work = (l, action) => run(`${action}${l.id}`, () => api.post(`/jobs/${j.value.id}/work`, { action, estimate_line_id: l.id }));
// ลืมกดหยุดเกิน 12 ชม. → ใส่ชั่วโมงเอง · เปิดเองได้ทุกรายการ (TD-1)
const forgot = computed(() => (j.value.work_logs || []).find((x) => x.user_id === me && x.needs_hours) || null);
const hr = ref({ show: false });
const QUICK = ['0.5', '1', '1.5', '2', '3', '4'];
const openHours = (id) => { hr.value = { show: true, id, h: '' }; };
const hrOk = computed(() => /^\d{1,2}(\.\d{1,2})?$/.test(hr.value.h || '') && Number(hr.value.h) > 0 && Number(hr.value.h) <= 24);
const nameOf = (id) => lines.value.find((l) => l.id === id)?.description || '';
const saveHours = async () => { if (hrOk.value && await run('hours', () => api.post(`/jobs/${j.value.id}/notes`, { kind: 'hours', estimate_line_id: hr.value.id, hours: hr.value.h }), t('ck.saved'))) hr.value.show = false; };

// ----- อะไหล่: เบิก / ขอเบิก / คืน (server ตัด stock ครั้งเดียว ไม่เกินที่อนุมัติ) -----
const storeMode = computed(() => app.settings?.parts_flow === 'request');
const parts = computed(() => lines.value.filter((l) => l.status === 'approved' && l.line_type !== 'labor').map((l) => {
  const issued = l.issued_qty || 0;
  const asked = (j.value.part_requests || []).filter((r) => r.estimate_line_id === l.id && r.status === 'requested').reduce((a, r) => a + r.qty, 0);
  const stock = j.value.parts_on_hand?.[l.product_id] ?? 0;
  return { ...l, issued, asked, stock, need: l.line_type === 'part' ? Math.max(0, l.qty - issued - asked) : 0 };
}));
const canPart = computed(() => !waitingQc.value && qc.value.state !== 'pass');
const pt = ref({ show: false });
function openPart(l, back = false) { const max = back ? l.issued : storeMode.value ? l.need : Math.min(l.need, l.stock); pt.value = { show: true, line: l, back, max, qty: back ? 1 : max }; }
async function savePart() {
  const { line, back, qty } = pt.value;
  const ask = storeMode.value && !back;
  const ok = await run('part', () => (ask ? api.post(`/jobs/${j.value.id}/part-requests`, { estimate_line_id: line.id, qty }) : api.post(`/jobs/${j.value.id}/part-issues`, { estimate_line_id: line.id, qty: back ? -qty : qty })),
    t(ask ? 'pr.sent' : back ? 'rc.returnedOk' : 'rc.issuedOk', { d: line.description, n: qty }));
  if (ok) pt.value.show = false;
}

// ----- ปัญหาที่พบ -----
const findRef = ref(null);
const findings = computed(() => (j.value.notes || []).filter((n) => n.kind === 'finding' && !n.voided_at).slice().reverse());
const allFind = ref(false);
// แจ้งผิด/ซ้ำ: คนแจ้งลบเองได้จนกว่าฝ่ายขายเอาเข้าใบเสนอราคา (เงื่อนไขเดียวกับ backend voidNote) · ประวัติยังอยู่
const canDrop = (n) => !j.value.closed_at && !(j.value.estimate_lines || []).some((l) => l.id === n.estimate_line_id) && (n.user_id === me || app.can('jobs.approve'));
async function drop(n) {
  if (await app.confirm(t('fd.dropTitle'), n.text, true, { ok: t('c.delete') })) run('drop', () => api.post(`/job-notes/${n.id}/void`), t('fd.dropped'));
}
const reportFirst = computed(() => stage.value === 'inspect' && !app.feat('inspection') && !findings.value.length);
const findState = (n) => { const l = n.estimate_line_id && lines.value.find((x) => x.id === n.estimate_line_id); return l ? { pending: ['warning', 'tw.f.pending'], approved: ['success', 'tw.f.approved'], declined: ['neutral', 'tw.f.declined'] }[l.status] : ['neutral', 'tw.f.sent']; };

// ----- ทดสอบ -----
const reasons = ref([]);
const res = ref({});
const testItems = computed(() => (tasks.value.length ? tasks.value : lines.value.filter((l) => l.status === 'approved' && !l.is_diagnosis)));
async function openTest() {
  res.value = Object.fromEntries(testItems.value.map((l) => [l.id, { status: null, picks: [], text: '' }]));
  testing.value = true; window.scrollTo({ top: 0 });
  if (!reasons.value.length) try { reasons.value = (await api.get('/repair-problems', { active: 1, limit: 500 })).rows.filter((x) => x.kind === 'test_fail' && x.is_active); } catch (e) { app.fail(e); }
}
const noteFor = (r) => reasonOf(r, reasons.value);
const testMain = computed(() => {
  const all = testItems.value.map((l) => res.value[l.id]);
  if (all.some((r) => !r)) return null;
  const open = all.filter((r) => !r.status).length;
  const fails = all.filter((r) => r.status === 'fail');
  const noWhy = fails.some((r) => !noteFor(r));
  const base = { off: open > 0 || noWhy, why: open ? t('tw.testLeft', { n: open }) : noWhy ? t('tw.needReason') : '', go: saveTest };
  if (fails.length) return { ...base, icon: 'mdi-wrench', label: t('tw.backToFix', { n: fails.length }) };
  return { ...base, icon: 'mdi-send', label: qc.value.required || qc.value.state === 'fail' ? t('tw.sendQc') : t('tw.savePass') };
});
async function saveTest() {
  const results = testItems.value.map((l) => ({ estimate_line_id: l.id, status: res.value[l.id].status, note: res.value[l.id].status === 'fail' ? noteFor(res.value[l.id]) : null }));
  const bad = results.some((r) => r.status === 'fail');
  if (await run('main', () => api.post(`/jobs/${j.value.id}/test`, { round: test.value.round + 1, results }), bad ? t('tw.testFailSaved') : qc.value.required ? t('ck.sentQc') : t('ck.saved'))) { testing.value = false; window.scrollTo({ top: 0 }); }
}
const info = computed(() => [
  !['inspect', 'wait'].includes(stage.value) && [t('rp.symptom'), j.value.symptom || '–'],
  [t('rp.checkedIn'), dateTime(j.value.scheduled_at)],
  j.value.promised_at && [t('rp.promisedAt'), dateTime(j.value.promised_at)],
  [t('job.technicians'), (j.value.technicians || []).map((x) => x.user?.full_name).filter(Boolean).join(', ') || '–'],
  j.value.belongings && [t('rp.belongings'), j.value.belongings],
].filter(Boolean));
// รูป: ชุดตามขั้น (ก่อน / ระหว่าง / หลังซ่อม)
const photoKind = computed(() => (!j.value.started_at ? 'before' : stage.value === 'repair' ? 'during' : 'after'));
const canRemovePic = computed(() => !j.value.closed_at && !['completed', 'cancelled'].includes(j.value.status)); // เงื่อนไขเดียวกับ backend removePhoto
const pics = computed(() => (j.value.photos || []).filter((p) => p.kind === photoKind.value));
</script>

<template>
  <div class="tw" data-testid="tech-work">
    <header class="tw-top">
      <v-btn icon="mdi-arrow-left" variant="text" size="44" to="/" :aria-label="$t('c.back')" />
      <div class="min0"><h1 class="plate">{{ plateOf(j) }}</h1><div class="muted sm">{{ carOf(j.vehicle) }}<template v-if="j.odometer_in != null"> · {{ num(j.odometer_in) }} km</template> · <span class="nw">{{ j.number }}</span></div></div>
      <v-btn variant="text" height="44" prepend-icon="mdi-information-outline" data-testid="tw-full" @click="$emit('full')">{{ $t('tw.details') }}</v-btn>
    </header>
    <div class="all">
    <ol class="bar" :aria-label="$t('tw.steps')">
      <li v-for="(s, i) in STAGES" :key="s" :class="{ done: i < at || finished, cur: i === at && !finished }" :aria-current="i === at ? 'step' : undefined"><i /><span>{{ $t(`tw.s.${s}`) }}</span></li>
    </ol>

    <UnsafeBanner :job="j" class="mt-3" />
    <div v-if="j.handover?.required && j.handover.state !== 'needed'" class="sm mt-2" data-testid="tw-handover">{{ $t('hv.title') }}: <b>{{ $t(`hv.st.${j.handover.ack ? 'ready' : j.handover.state}`) }}</b></div>
    </div>
    <div class="cols">
    <div class="col">
    <div v-if="fix.length && stage !== 'qc'" class="card pad bad" data-testid="tw-fix">
      <b class="text-error"><v-icon icon="mdi-shield-alert-outline" size="20" /> {{ $t('tw.qcFail') }}</b>
      <div v-for="r in fix" :key="r.id" class="fx">{{ r.name }}<div class="sm">{{ [r.note, r.action && `${$t('ck.action')}: ${r.action}`, r.assignee?.full_name].filter(Boolean).join(' · ') }}</div></div>
    </div>
    <div v-if="forgot" class="card pad ln">
      <v-icon icon="mdi-timer-alert-outline" class="text-warning" />
      <div class="gr">{{ nameOf(forgot.estimate_line_id) }}<div class="sm muted">{{ $t('tw.forgot') }}</div></div>
      <v-btn variant="tonal" height="44" @click="openHours(forgot.estimate_line_id)">{{ $t('jn.add.hours') }}</v-btn>
    </div>

    <InjectorTests v-if="stage !== 'inspect' && stage !== 'wait'" :job="j" :systems="systems" @changed="$emit('changed', $event)" />

    <!-- ກວດ / ລໍຖ້າລູກຄ້າ -->
    <template v-if="stage === 'inspect' || stage === 'wait'">
      <section class="card pad">
        <h2 class="lb">{{ $t('rp.symptom') }}</h2><div class="pre">{{ j.symptom || '–' }}</div>
        <div v-if="sysNames.length" class="chips"><span v-for="n in sysNames" :key="n" class="chip tone-neutral">{{ n }}</span></div>
      </section>
      <section class="card pad" data-testid="tw-info">
        <h2 class="lb">{{ $t('tw.carInfo') }}</h2>
        <dl class="info"><template v-for="[k, v] in info" :key="k"><dt>{{ k }}</dt><dd class="pre">{{ v }}</dd></template></dl>
      </section>
      <section v-if="stage === 'wait' || inspected || findings.length" class="card pad ln" data-testid="tw-wait">
        <v-icon :icon="answered && !startBlock ? 'mdi-check-circle-outline' : 'mdi-account-clock-outline'" :class="answered && !startBlock ? 'text-success' : 'text-warning'" />
        <div class="gr">{{ answered ? (startBlock || $t('tw.canStart')) : lines.some((l) => l.status === 'pending') ? $t('tw.waitCustomer') : $t('tw.waitQuote') }}</div>
      </section>
      <section v-if="lines.length" class="card pad">
        <h2 class="lb">{{ $t('tw.tasks') }}</h2>
        <div v-for="l in lines" :key="l.id" class="ln item"><div class="gr">{{ l.description }}<span v-if="l.line_type !== 'labor'" class="muted"> × {{ num(l.qty) }}</span></div><span class="chip" :class="`tone-${{ pending: 'warning', approved: 'success', declined: 'neutral' }[l.status]}`">{{ $t(`est.status.${l.status}`) }}</span></div>
      </section>
      <InjectorTests :job="j" :systems="systems" @changed="$emit('changed', $event)" />
      <RepairChecks ref="checkRef" part="inspect" :job="j" @changed="$emit('changed', $event)" />
    </template>

    <!-- ສ້ອມ -->
    <template v-else-if="stage === 'repair'">
      <div v-if="!repairing" class="card pad ln"><v-icon icon="mdi-pause-circle-outline" class="text-warning" /><div class="gr">{{ $t(`rp.st.${j.repair_status}`) }}</div></div>
      <section v-if="current" class="card pad now" data-testid="tw-now">
        <div class="ln"><b class="gr">{{ current.description }}</b><span class="chip tone-success">{{ $t('tw.working') }}</span></div>
        <div class="tm" role="timer">{{ elapsed(mineOn(current)) }}</div>
        <div v-if="hoursOf(j, current.id)" class="sm muted">{{ $t('tw.before', { h: hoursOf(j, current.id) }) }}</div>
        <div v-if="othersOn(current).length" class="sm muted">{{ $t('tw.with') }}: {{ othersOn(current).map((x) => x.user?.full_name).join(', ') }}</div>
        <div class="two"><v-btn variant="tonal" height="52" prepend-icon="mdi-pause" :loading="busy === `pause${current.id}`" @click="work(current, 'pause')">{{ $t('tw.pause') }}</v-btn><v-btn variant="tonal" color="success" height="52" prepend-icon="mdi-check" :loading="busy === `done${current.id}`" @click="work(current, 'done')">{{ $t('tw.done') }}</v-btn></div>
      </section>
      <section v-if="rest.length" class="card pad" data-testid="tw-tasks">
        <div class="ln hd"><h2 class="lb gr">{{ $t('tw.tasks') }}</h2><span class="sm muted">{{ $t('tw.doneOf', { n: tasks.length - left, m: tasks.length }) }}</span></div>
        <div v-for="l in rest" :key="l.id" class="ln item">
          <v-icon :icon="l.work_done_at ? 'mdi-check-circle' : othersOn(l).length ? 'mdi-timer-play-outline' : 'mdi-circle-outline'" :class="l.work_done_at ? 'text-success' : 'muted'" />
          <div class="gr">{{ l.description }}
            <div v-if="othersOn(l).length" class="sm muted">{{ $t('tw.working') }}: {{ othersOn(l).map((x) => x.user?.full_name).join(', ') }}</div>
            <button v-if="hoursOf(j, l.id) || l.work_done_at" type="button" class="hrs sm" @click="openHours(l.id)">{{ hoursOf(j, l.id) ? `${hoursOf(j, l.id)} ${$t('est.h')}` : $t('jn.add.hours') }} <v-icon icon="mdi-plus" size="14" /></button>
          </div>
          <v-btn v-if="repairing" :variant="l.work_done_at ? 'text' : 'tonal'" height="44" :prepend-icon="l.work_done_at ? 'mdi-restore' : 'mdi-play'" :loading="busy === `start${l.id}`" @click="work(l, 'start')">{{ l.work_done_at ? $t('tw.redo') : hoursOf(j, l.id) ? $t('tw.goOn') : $t('tw.start') }}</v-btn>
        </div>
      </section>
    </template>

    <!-- ທົດສອບ -->
    <template v-else-if="stage === 'test'">
      <section v-for="l in testItems" :key="l.id" class="card pad" data-testid="tw-test">
        <b>{{ l.description }}</b>
        <template v-if="res[l.id]">
          <div class="two" role="group" :aria-label="l.description">
            <button type="button" class="pf" :class="{ 'on tone-success': res[l.id].status === 'pass' }" :aria-pressed="res[l.id].status === 'pass'" @click="res[l.id].status = 'pass'"><v-icon icon="mdi-check" />{{ $t('ck.st.pass') }}</button>
            <button type="button" class="pf" :class="{ 'on tone-error': res[l.id].status === 'fail' }" :aria-pressed="res[l.id].status === 'fail'" @click="res[l.id].status = 'fail'"><v-icon icon="mdi-close" />{{ $t('ck.st.fail') }}</button>
          </div>
          <template v-if="res[l.id].status === 'fail'">
            <PickTiles v-model="res[l.id].picks" :items="reasons" :label="$t('tw.needReason')" class="mt-3" />
            <v-text-field v-model="res[l.id].text" :label="$t('urg.otherReason')" maxlength="150" hide-details class="mt-2" />
          </template>
        </template>
      </section>
    </template>

    <!-- ສົ່ງແລ້ວ -->
    <template v-else>
    <section class="card pad sent" data-testid="tw-sent">
      <v-icon :icon="finished ? 'mdi-check-circle-outline' : 'mdi-shield-search'" size="40" :class="finished ? 'text-success' : 'text-info'" />
      <b>{{ finished ? $t(qc.state === 'pass' ? 'tw.qcPass' : 'tw.allDone') : $t('tw.waitQc') }}</b>
      <div class="muted sm">{{ $t('tw.nothingToDo') }}</div>
    </section>
    <section v-if="tasks.length" class="card pad" data-testid="tw-done-list">
      <div class="ln hd"><h2 class="lb gr">{{ $t('tw.tasks') }}</h2><span class="sm muted">{{ $t('tw.doneOf', { n: tasks.length - left, m: tasks.length }) }}</span></div>
      <div v-for="l in tasks" :key="l.id" class="ln item"><v-icon :icon="l.work_done_at ? 'mdi-check-circle' : 'mdi-circle-outline'" :class="l.work_done_at ? 'text-success' : 'muted'" /><div class="gr">{{ l.description }}</div><span v-if="hoursOf(j, l.id)" class="muted nw">{{ hoursOf(j, l.id) }} {{ $t('est.h') }}</span></div>
    </section>
    </template>

    </div>
    <aside class="col">
      <section v-if="stage === 'repair' && parts.length" class="card pad" data-testid="tw-parts">
        <h2 class="lb">{{ $t('tw.parts') }}</h2>
        <div v-for="l in parts" :key="l.id" class="ln item">
          <div class="gr">{{ l.description }}
            <div class="sm muted">{{ l.line_type === 'customer_part' ? $t('est.type.customer_part') : $t('tw.partSub', { a: num(l.qty), s: num(l.stock) }) }}</div>
            <div v-if="l.issued || l.asked" class="chips"><span v-if="l.issued" class="chip" :class="l.issued < l.qty ? 'tone-warning' : 'tone-success'">{{ $t('tw.issued', { n: l.issued }) }}</span><span v-if="l.asked" class="chip tone-warning">{{ $t('tw.asked', { n: l.asked }) }}</span></div>
          </div>
          <v-btn v-if="canPart && l.need && (storeMode || l.stock > 0)" variant="tonal" height="44" @click="openPart(l)">{{ $t(storeMode ? 'tw.ask' : 'tw.take', { n: storeMode ? l.need : Math.min(l.need, l.stock) }) }}</v-btn>
          <span v-else-if="l.need" class="chip tone-error">{{ $t('tw.noStock') }}</span>
          <v-btn v-else-if="canPart && l.issued && !storeMode" variant="text" height="44" @click="openPart(l, true)">{{ $t('tw.giveBack') }}</v-btn>
        </div>
      </section>
    <section v-if="testFails.length && stage !== 'test'" class="card pad" data-testid="tw-test-fails">
      <h2 class="lb">{{ $t('tw.testFailTitle', { n: lastTest.round }) }}</h2>
      <div v-for="r in testFails" :key="r.id" class="item">
        <div class="ln top">
          <div class="gr"><v-icon icon="mdi-close-circle" color="error" size="18" /> {{ r.name }}<div class="small muted">{{ r.note }}</div></div>
          <a v-if="r.photo_path" :href="r.photo_path" target="_blank" rel="noopener" class="tw-thumb"><img :src="r.photo_path" :alt="r.name"></a>
          <v-btn v-else-if="canTestPhoto" tag="label" variant="tonal" height="44" prepend-icon="mdi-camera" :loading="busy === `tp${r.id}`" data-testid="tw-test-photo">
            {{ $t('tw.photo') }}<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" class="vh" @change="testPhoto(r, $event)">
          </v-btn>
        </div>
      </div>
    </section>
    <section v-if="findings.length" class="card pad" data-testid="tw-findings">
      <h2 class="lb">{{ $t('tw.found') }} <span class="muted">({{ findings.length }})</span></h2>
      <div v-for="n in allFind ? findings : findings.slice(0, 3)" :key="n.id" class="item">
        <div class="ln top"><div class="gr">{{ n.text }}</div><span class="chip" :class="`tone-${findState(n)[0]}`">{{ $t(findState(n)[1]) }}</span><v-btn v-if="canDrop(n)" icon="mdi-close" size="40" variant="text" class="drop" :aria-label="`${$t('fd.drop')}: ${n.text}`" :title="$t('fd.drop')" @click="drop(n)" /></div>
        <FindingDetails :note="n" can-change @changed="$emit('changed', $event)" />
      </div>
      <v-btn v-if="findings.length > 3" variant="text" height="44" @click="allFind = !allFind">{{ allFind ? $t('jn.less') : $t('jn.more', { n: findings.length - 3 }) }}</v-btn>
    </section>
    <section class="card pad" :class="{ wide: !pics.length }" data-testid="tw-photos">
      <h2 class="lb">{{ $t({ before: 'rp.photosBefore', during: 'rp.photosDuring', after: 'rp.photosAfter' }[photoKind]) }} <span class="muted">({{ pics.length }})</span></h2>
      <div v-if="pics.length" class="pics">
        <div v-for="(p, i) in pics" :key="p.id" class="pw"><a :href="p.path" target="_blank" rel="noopener"><img class="pic" :src="p.path" :alt="`${$t('fd.photo')} ${i + 1}`" loading="lazy"></a><v-btn v-if="canRemovePic" icon="mdi-close" size="40" variant="flat" class="pw-x" :aria-label="`${$t('c.delete')}: ${$t('fd.photo')} ${i + 1}`" @click="$emit('remove-photo', p)" /></div>
      </div>
      <div v-else class="muted sm">{{ $t('job.noPhoto') }}</div>
    </section>
    <section v-if="stage !== 'inspect' && stage !== 'wait'" class="card pad" data-testid="tw-info">
      <h2 class="lb">{{ $t('tw.carInfo') }}</h2>
      <dl class="info"><template v-for="[k, v] in info" :key="k"><dt>{{ k }}</dt><dd class="pre">{{ v }}</dd></template></dl>
    </section>
    <div v-if="stage !== 'inspect' && hoursOf(j)" class="total"><span class="muted">{{ $t('tw.total') }}</span><b>{{ hoursOf(j) }} {{ $t('est.h') }}</b></div>
    </aside>
    </div>

    <footer v-if="stage !== 'qc'" class="ft">
      <div class="two" :class="{ solo: reportFirst }">
        <v-btn tag="label" variant="tonal" height="48" prepend-icon="mdi-camera" :loading="!!uploading" class="cam">{{ $t('tw.photo') }}<input type="file" accept="image/jpeg,image/png,image/webp" multiple class="vh" data-testid="tw-camera" @change="$emit('photo', photoKind, $event)"></v-btn>
        <v-btn v-if="stage === 'test'" variant="tonal" height="48" prepend-icon="mdi-arrow-left" @click="testing = false">{{ $t('tw.backRepair') }}</v-btn>
        <v-btn v-else-if="!reportFirst" variant="tonal" color="warning" height="48" prepend-icon="mdi-alert-circle-outline" data-testid="tw-finding" @click="findRef.open()">{{ $t('tw.finding') }}</v-btn>
      </div>
      <v-btn v-if="main" block variant="flat" color="primary" height="52" :prepend-icon="main.off ? 'mdi-lock-outline' : main.icon" :disabled="main.off" :loading="busy === 'main' || (!!next && busy === `start${next.id}`)" class="mainb" data-testid="tw-main" @click="main.go()">{{ main.label }}</v-btn>
      <div v-if="main?.why" class="muted sm why">{{ main.why }}</div>
    </footer>

    <FindingDialog ref="findRef" :job="j" @changed="$emit('changed', $event)" />
    <v-dialog v-model="hr.show" max-width="420">
      <v-card>
        <v-card-title class="dt">{{ $t('jn.add.hours') }}<div class="muted sm">{{ nameOf(hr.id) }}</div></v-card-title>
        <v-card-text><div class="picks mb-3"><button v-for="h in QUICK" :key="h" type="button" class="pick" :class="{ on: hr.h === h }" :aria-pressed="hr.h === h" @click="hr.h = h">{{ h }}</button></div>
          <v-text-field v-model="hr.h" :label="$t('rc.actualHours')" :suffix="$t('est.h')" inputmode="decimal" :error="!!hr.h && !hrOk" :hint="$t('jn.hoursHint')" persistent-hint /></v-card-text>
        <v-card-actions class="px-5 pb-4"><v-spacer /><v-btn variant="text" height="44" @click="hr.show = false">{{ $t('c.cancel') }}</v-btn><v-btn variant="flat" color="primary" height="44" :disabled="!hrOk" :loading="busy === 'hours'" @click="saveHours">{{ $t('c.save') }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
    <v-dialog v-model="pt.show" max-width="420">
      <v-card v-if="pt.line" data-testid="tw-part-dlg">
        <v-card-title class="dt">{{ $t(pt.back ? 'tw.giveBack' : storeMode ? 'tw.askT' : 'tw.takeT') }}<div class="muted sm">{{ pt.line.description }}</div></v-card-title>
        <v-card-text class="stp"><v-btn icon="mdi-minus" size="52" variant="tonal" :disabled="pt.qty <= 1" :aria-label="$t('tw.less')" @click="pt.qty -= 1" /><b>{{ pt.qty }}</b><v-btn icon="mdi-plus" size="52" variant="tonal" :disabled="pt.qty >= pt.max" :aria-label="$t('tw.plus')" @click="pt.qty += 1" /></v-card-text>
        <v-card-actions class="px-5 pb-4"><v-spacer /><v-btn variant="text" height="44" @click="pt.show = false">{{ $t('c.cancel') }}</v-btn><v-btn variant="flat" color="primary" height="44" :loading="busy === 'part'" data-testid="tw-part-save" @click="savePart">{{ $t('c.confirm') }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.tw-thumb img { width: 56px; height: 56px; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--c-border); display: block; }
.tw { --pp: var(--sp-4); display: flex; flex-direction: column; gap: var(--sp-3); font-size: var(--fs-md); min-height: calc(100dvh - var(--v-layout-top, 64px) - 2 * var(--pp)); }
.cols, .col { display: flex; flex-direction: column; gap: var(--sp-3); min-width: 0; }
@media (min-width: 961px) { .tw { --pp: var(--sp-6); } }
@media (max-width: 1099px) { .wide { display: none; } }
/* จอกว้าง: เต็มพื้นที่ ซ้าย = งานที่ต้องทำ · ขวา = ปุ่มทำงาน + ข้อมูลรถ (ไม่มีแถบลอยกลางจอ) */
@media (min-width: 1100px) {
  .tw { display: grid; grid-template-columns: minmax(0, 3fr) minmax(340px, 2fr); grid-template-rows: auto auto auto 1fr; gap: var(--sp-4); align-items: start; min-height: 0; }
  .tw-top, .all { grid-column: 1 / -1; }
  .cols { display: contents; }
  .cols > .col:first-child { grid-column: 1; grid-row: 3 / span 2; }
  .cols > aside { grid-column: 2; grid-row: 4; }
  .tw:not(:has(> .ft)) .cols > aside { grid-row: 3 / span 2; }
  .tw .ft { grid-column: 2; grid-row: 3; position: static; margin: 0; padding: var(--sp-4); border: 1px solid var(--c-border); border-radius: var(--r-md); box-shadow: none; }
}
.tw-top { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--sp-2); }
.plate { font-size: var(--fs-lg); font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
.sm { font-size: var(--fs-xs); font-weight: 400; }
.min0, .gr { min-width: 0; overflow-wrap: anywhere; }
.gr { flex: 1; }
.pre { white-space: pre-line; overflow-wrap: anywhere; }
.bar { list-style: none; padding: 0; margin: 0 0 var(--sp-1); display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.bar i { display: block; height: 5px; border-radius: 9px; background: var(--c-surface-3); margin-bottom: 4px; }
.bar span { font-size: 12px; color: var(--c-muted); display: block; text-align: center; }
.bar .done i { background: var(--c-success); }
.bar .cur i { background: var(--c-primary); }
.bar .cur span { color: var(--c-text); font-weight: 700; }
.pad { padding: var(--sp-4); }
.bad { border-color: var(--c-error); }
.fx { margin-top: var(--sp-2); }
.now { border-color: var(--c-success); }
.lb { font-size: var(--fs-md); font-weight: 700; margin-bottom: var(--sp-2); }
.ln { display: flex; align-items: center; gap: var(--sp-3); }
.hd .lb { margin-bottom: 0; }
.item { padding: var(--sp-3) 0; border-top: 1px solid var(--c-border); }
.lb + .item { border-top: 0; padding-top: var(--sp-1); }
.item:last-child { padding-bottom: 0; }
.drop { margin: -8px -8px -8px 0; flex: none; }
.tm { font-size: 36px; font-weight: 700; line-height: 1.3; font-variant-numeric: tabular-nums; }
.two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }
.now .two, .pad > b + .two { margin-top: var(--sp-3); }
.chips { display: flex; flex-wrap: wrap; gap: var(--sp-1); margin-top: var(--sp-2); }
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; flex: none; }
.nw { white-space: nowrap; }
.mainb :deep(.v-btn__content) { min-width: 0; overflow: hidden; text-overflow: ellipsis; display: block; line-height: 1.6; }
.mainb { min-width: 0; }
.hrs { display: block; min-height: 32px; color: var(--c-muted); text-decoration: underline; text-underline-offset: 3px; position: relative; }
.hrs::after { content: ''; position: absolute; inset: -4px -8px; }
.pf { min-height: 52px; border-radius: var(--r-sm); background: var(--c-surface-3); border: 2px solid transparent; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: var(--sp-2); }
.pf.on { border-color: currentColor; }
.pf.on.tone-success { background: var(--c-success-soft); } .pf.on.tone-error { background: var(--c-error-soft); }
.picks { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.pick { min-height: 44px; min-width: 52px; padding: 0 14px; border-radius: var(--r-sm); background: var(--c-surface-3); }
.pick.on { background: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.pf:focus-visible, .pick:focus-visible, .hrs:focus-visible, .cam:focus-within { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.sent { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--sp-2); padding: var(--sp-8) var(--sp-4); }
.pics { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: var(--sp-2); }
.pw { position: relative; }
.pw-x { position: absolute; top: 4px; right: 4px; }
.pic { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--r-sm); display: block; }
.total { display: flex; justify-content: space-between; padding: 0 var(--sp-1); }
.two.solo { grid-template-columns: minmax(0, 1fr); }
.top { align-items: flex-start; }
.info { display: grid; grid-template-columns: minmax(96px, auto) minmax(0, 1fr); gap: var(--sp-2) var(--sp-4); margin: 0; }
.info dt { color: var(--c-muted); }
.info dd { margin: 0; overflow-wrap: anywhere; }
.ft { position: sticky; bottom: 0; z-index: 2; display: grid; gap: var(--sp-2); margin: auto calc(-1 * var(--pp)) calc(-1 * var(--pp)); padding: var(--sp-3) var(--pp) calc(var(--sp-4) + env(safe-area-inset-bottom)); background: var(--c-surface); border-top: 1px solid var(--c-border); box-shadow: var(--shadow-raise); }
.why { text-align: center; }
.dt { white-space: normal; padding: var(--sp-4) var(--sp-5) var(--sp-2); }
.stp { display: flex; align-items: center; justify-content: center; gap: var(--sp-5); }
.stp b { font-size: 36px; min-width: 56px; text-align: center; font-variant-numeric: tabular-nums; }
</style>
