<script setup>
// หน้างานซ่อม: ใบรับรถ, ขั้นตอน (ย้ายได้), ช่าง, รูป, ประวัติรถ (R-1) + ใบประเมิน/คำตอบลูกค้า/มัดจำ (R-2)
// + ปิดงาน/ออกบิล, ส่งรถ/รับเงิน, ใบรับประกันวัน+กม. (R-3 · docs/REPAIR_R3_DESIGN.md)
// + ใบตรวจรถ/QC ก่อนปิดบิล (R-5 · components/RepairChecks.vue)
// + ส่งรถคืนไม่ซ่อม (workflow A/B, RQ-27/28) · ปิดบิลค่าวินิจฉัยอย่างเดียวโดยไม่เริ่มซ่อม (workflow C, RQ-25/26)
import { ref, computed, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import api from '../api';
import { useApp } from '../stores/app';
import { hwConfig } from '../utils/hwConfig';
import PageHeader from '../components/PageHeader.vue';
import DateField from '../components/DateField.vue';
import RepairEstimate from '../components/RepairEstimate.vue';
import RepairNotes from '../components/RepairNotes.vue';
import RepairHistory from '../components/RepairHistory.vue';
import RepairChecks from '../components/RepairChecks.vue';
import RepairPhotos from '../components/RepairPhotos.vue';
import RepairProgress from '../components/RepairProgress.vue';
import TechWork from '../components/TechWork.vue';
import UnsafeBanner from '../components/UnsafeBanner.vue';
import HandoverApproval from '../components/HandoverApproval.vue';
import InjectorTests from '../components/InjectorTests.vue';
import { shrinkPhoto } from '../utils/photo';
import PaymentLines from '../components/PaymentLines.vue';
import AccountSelect from '../components/AccountSelect.vue';
import PrintDoc from '../components/PrintDoc.vue';
import DocLangToggle from '../components/DocLangToggle.vue';
import { useDocLang } from '../utils/docLang';
import DocShare from '../components/DocShare.vue';
import MoneyInput from '../components/MoneyInput.vue';
import D from '../utils/decimal';
import { payCurrency } from '../utils/changePlan';
import { dateTime, date, num, thb, locName, toLocalInput, fromLocalInput, newRef, today } from '../utils/format';
import { STEPS, laneOf, plateOf, carOf, isBackward } from '../utils/repair';

const props = defineProps({ id: { type: String, required: true } });
const app = useApp();
const route = useRoute();
const { t, locale } = useI18n();
const j = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const systems = ref([]);
const history = ref([]);

async function load() {
  error.value = '';
  try {
    j.value = await api.get(`/jobs/${props.id}`);
    if (j.value.vehicle_id) history.value = (await api.get('/jobs', { vehicle_id: j.value.vehicle_id, limit: 8 })).rows.filter((x) => x.id !== j.value.id);
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(async () => {
  load().then(() => {
    // มาจากกระดาน (ลากไป "รอรับ" / "ส่งแล้ว") → เปิดหน้าต่างปิดบิล / ส่งรถ
    // ล้าง ?act ออกจากแถบที่อยู่โดยไม่เปลี่ยน route (router-view ใช้ fullPath เป็น key — เปลี่ยน query = สร้างหน้าใหม่ dialog หาย)
    const act = route.query.act;
    if (act) window.history.replaceState(window.history.state, '', route.path);
    if (act === 'close' && canClose.value) { if (closeBlock.value) app.warn(closeBlock.value); else openClose(); }
    if (act === 'handover' && canHandover.value) openHandover();
    if (act === 'close' && j.value && !canClose.value && !j.value.closed_at) app.warn(t('err.NOT_STARTED'));
  });
  try { systems.value = (await api.get('/repair-systems', { limit: 100 })).rows; } catch (e) { app.fail(e); }
});
watch(() => props.id, load);

const manage = app.can('jobs.manage');
const mine = computed(() => manage || (app.can('jobs.work') && j.value?.technicians.some((x) => x.user_id === app.user.id)));
// หน้างานช่าง (T-1…T-3): ช่างในงานที่ยังเปิดอยู่เห็นหน้าทีละขั้น · ปุ่ม ⓘ = รายละเอียดเต็ม (หน้าเดิม)
const isTech = computed(() => !manage && !app.can('jobs.approve') && mine.value && open.value && !j.value.closed_at && !!j.value.test);
const full = ref(false);
watch(() => props.id, () => { full.value = false; });
const open = computed(() => j.value && !['delivered', 'cancelled'].includes(j.value.repair_status));
const late = computed(() => open.value && j.value.promised_at && j.value.repair_status !== 'ready' && new Date(j.value.promised_at).getTime() < Date.now());
const stepIdx = computed(() => STEPS.indexOf(j.value?.repair_status));
// ผ่านแล้ว = ขั้นก่อนหน้า · ส่งรถแล้ว (ขั้นสุดท้าย รับเงินครบ) = จบงาน นับเป็นผ่านด้วย ไม่ใช่ 'กำลังทำ'
const stepDone = (s, i) => j.value.repair_status !== 'cancelled' && (i < stepIdx.value || (s === 'delivered' && j.value.repair_status === 'delivered'));
const stepIcon = (s) => laneOf(s)?.icon || 'mdi-flag-checkered';
const shortDT = (v) => { const x = dateTime(v); return `${x.slice(0, 5)} ${x.slice(-5)}`; }; // dd/mm hh:mm
/** เวลาใต้ขั้นใน timeline: ระบบเก็บเวลาเฉพาะ รับรถ / เริ่มซ่อม / ซ่อมเสร็จ / ส่งรถ (ขั้นรออนุมัติ/รออะไหล่ไม่มีเวลา) · ยังไม่ถึงขั้นรอรับ + มีนัด = แสดงเวลานัด */
function stepTime(s) {
  const x = j.value;
  const at = { inspecting: x.createdAt, repairing: x.started_at, ready: x.ready_at, delivered: x.repair_status === 'delivered' ? x.completed_at : null }[s];
  if (at) return { text: shortDT(at) };
  if (s === 'ready' && x.promised_at && open.value) return { text: `${t('rp.promisedShort')} ${shortDT(x.promised_at)}`, late: late.value };
  return { text: '' };
}
// ลูกค้าตอบครบและมีงานที่อนุมัติแล้ว → ขั้นถัดไปคือเริ่มซ่อม (ไม่ชวนกด "รอลูกค้าอนุมัติ" ซ้ำ) · อะไหล่ไม่พอยังเลือก "รออะไหล่" ในแถบขั้นตอนได้
const answered = computed(() => {
  const ls = j.value?.estimate_lines || [];
  return (j.value?.approvals || []).length > 0 && ls.some((l) => l.status === 'approved' && !l.is_diagnosis) && !ls.some((l) => l.status === 'pending');
});
// ปุ่มหลักหัวหน้า = งานที่ต้องทำจริงก่อนถึงขั้นซ่อม (C79): ไม่มีรายการ → เพิ่มรายการ · รอลูกค้า → บันทึกคำตอบ · ตอบแล้ว → เริ่มซ่อม
// ช่างไม่มีสิทธิ์สองอย่างแรก → ไม่แสดงปุ่ม (ทำต่อที่การ์ดบันทึกของช่าง)
const estRef = ref(null);
const nextStep = computed(() => {
  if (!mine.value || !open.value || j.value.closed_at || STEPS.indexOf(j.value.repair_status) >= STEPS.indexOf('repairing')) return null;
  if (answered.value) return { icon: laneOf('repairing').icon, label: t('rp.st.repairing'), blocked: !!startBlock.value, run: () => move('repairing') };
  if (!manage) return null;
  if (pendingCount.value) return { icon: 'mdi-check-decagram-outline', label: t('est.record'), run: () => estRef.value?.openAnswer() };
  return canClose.value ? null : { icon: 'mdi-plus', label: t('rp.addEstimate'), run: () => estRef.value?.openAdd() };
});
const sysNames = computed(() => (j.value?.system_ids || []).map((id) => locName(systems.value.find((s) => s.id === id), locale.value)).filter(Boolean));
const FUEL = computed(() => [t('rp.fuel0'), '¼', '½', '¾', t('rp.fuel4')]);
const photos = (kind) => (j.value?.photos || []).filter((p) => p.kind === kind);
// ประกันจากงานอื่นของรถคันนี้ที่ยังไม่หมด ณ เลขไมล์ตอนรับรถ (C37) → เตือน + เลือกเคลมในใบประเมิน
const activeWarranties = computed(() => (j.value?.vehicle_warranties || []).filter((w) => w.active));

async function move(to) {
  busy.value = true;
  try { j.value = { ...j.value, ...(await api.post(`/jobs/${props.id}/repair-status`, { status: to })) }; app.ok(t('rp.moved', { n: plateOf(j.value), s: t(`rp.st.${to}`) })); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
// ยกเลิก: รับมัดจำแล้ว (C31) ต้องเลือกริบ (D17 ต้องมีเหตุผล) หรือคืนเงิน · ยังไม่รับเงิน = ถามยืนยันอย่างเดียว
const paidOnBill = computed(() => (j.value?.order && j.value.order.status !== 'cancelled' ? j.value.order.paid_thb || 0 : 0));
const cx = ref({ show: false });
// C97: รถห้ามขับออกจากร้านไม่ได้จนกว่าผู้จัดการอนุญาตและลูกค้ารับทราบ (server ตรวจซ้ำ) → บอกเหตุผลแล้วพาไปที่การ์ด
const hvRef = ref(null);
function stopLeave() {
  const h = j.value?.handover;
  if (!h?.required || (h.state === 'approved' && h.ack)) return false;
  app.warn(t(`err.${h.state === 'refused' ? 'HANDOVER_REFUSED' : h.state === 'approved' ? 'RISK_ACK_REQUIRED' : 'HANDOVER_APPROVAL_REQUIRED'}`));
  hvRef.value?.$el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  return true;
}
const methods = computed(() => (app.meta?.methods || []).filter((m) => m === 'cash' || m === 'transfer').map((m) => ({ value: m, title: t(`method.${m}`) })));
async function cancel() {
  if (stopLeave()) return;
  if (paidOnBill.value > 0) { cx.value = { show: true, deposit_action: 'forfeit', refund_method: 'cash', refund_account_id: null, reason: '' }; return; }
  if (!(await app.confirm(t('job.cancel'), t('rp.cancelConfirm'), true))) return;
  busy.value = true;
  try { await api.post(`/jobs/${props.id}/cancel`); await load(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
// ----- ส่งรถคืน ไม่ซ่อม (RQ-27/28): ยังไม่มีบิลที่มีรายการอนุมัติ · แยกจากยกเลิก -----
const RETURN_REASONS = ['not_wanted', 'diagnosis_declined', 'repair_declined', 'other'];
const hasBill = computed(() => !!(j.value?.order && j.value.order.status !== 'cancelled'));
const canReturn = computed(() => (manage || app.can('sales.manage')) && open.value && !j.value.closed_at && !hasBill.value && !(j.value.part_issues || []).length);
const rt = ref({ show: false });
function openReturn() {
  if (stopLeave()) return;
  const lines = j.value.estimate_lines || [];
  const declinedDiag = lines.some((l) => l.is_diagnosis && l.status === 'declined');
  const declinedAny = lines.some((l) => l.status === 'declined');
  rt.value = { show: true, reason: declinedDiag ? 'diagnosis_declined' : declinedAny ? 'repair_declined' : 'not_wanted', note: '', odometer_out: '' };
}
const rtOk = computed(() => {
  const x = rt.value;
  if (x.reason === 'other' && !x.note.trim()) return false;
  if (x.odometer_out !== '' && j.value.odometer_in != null && Number(x.odometer_out) < j.value.odometer_in) return false;
  return true;
});
async function doReturn() {
  const x = rt.value;
  busy.value = true;
  try {
    onChanged(await api.post(`/jobs/${props.id}/return`, { reason: x.reason, note: x.note.trim() || null, odometer_out: x.odometer_out === '' ? null : Number(x.odometer_out) }));
    rt.value.show = false; app.ok(t('ret.done', { n: plateOf(j.value) }));
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
const statusKey = computed(() => (j.value?.returned_at ? 'returned' : j.value?.repair_status));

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
  if (!(j.value.approvals || []).length) return t(pendingCount.value ? 'dep.needAnswer' : 'rp.needLines');
  if (!(j.value.estimate_lines || []).some((l) => l.status === 'approved' && !l.is_diagnosis)) return t('err.NO_APPROVED_WORK');
  if (!j.value.technicians.length) return t('err.NO_TECHNICIAN');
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
// ----- ปิดงาน / ออกบิล (R-3) -----
// C (RQ-25/26): งานค่าวินิจฉัยอย่างเดียวที่ปิดผลวินิจฉัยแล้ว ออกบิลได้โดยไม่ต้องเริ่มซ่อม (server ตรวจซ้ำ)
const diagOnlyDone = computed(() => {
  const ap = (j.value?.estimate_lines || []).filter((l) => l.status === 'approved');
  return ap.length > 0 && ap.every((l) => l.is_diagnosis) && (j.value.checks || []).some((c) => c.kind === 'diagnosis' && c.status === 'done');
});
const canClose = computed(() => manage && open.value && (!!j.value?.started_at || diagOnlyDone.value) && !j.value.closed_at);
const canHandover = computed(() => (manage || app.can('sales.manage')) && open.value && !!j.value?.closed_at && j.value.repair_status === 'ready');
const approvedLines = computed(() => (j.value?.estimate_lines || []).filter((l) => l.status === 'approved'));
const pendingCount = computed(() => (j.value?.estimate_lines || []).filter((l) => l.status === 'pending').length);
// เหตุที่ยังปิดบิลไม่ได้: รายการรอลูกค้าตอบ · QC ยังไม่ผ่าน (R-5 Q4/Q5 ตามค่าตั้ง qc_mode — server ตรวจซ้ำ)
const qcBlock = computed(() => {
  const q = j.value?.qc;
  if (!q || !q.required || q.state === 'pass') return '';
  return t(`ck.block.${q.state}`, { n: q.round });
});
const openRequests = computed(() => (j.value?.part_requests || []).filter((r) => r.status === 'requested').length);
const storeMode = computed(() => app.settings?.parts_flow === 'request'); // W-3: คลังรับคืนก่อน ปิดบิลไม่คืนอัตโนมัติ
// ชั่วโมงที่ช่างบันทึกต่อบรรทัด (W-2) = ค่าตั้งต้นของชั่วโมงจริง · รวมเป็นจำนวนเต็ม ×100 กันทศนิยมเพี้ยน
const loggedHours = (lineId) => (j.value?.notes || []).filter((n) => n.kind === 'hours' && !n.voided_at && n.estimate_line_id === lineId).reduce((a, n) => a + Math.round(Number(n.hours) * 100), 0) / 100;
const closeBlock = computed(() => (pendingCount.value ? t('rc.pendingBlock', { n: pendingCount.value }) : openRequests.value ? t('err.PART_REQUEST_OPEN') : qcBlock.value));
const cl = ref({ show: false, rows: {} });
function openClose() {
  cl.value = {
    show: true,
    rows: Object.fromEntries(approvedLines.value.map((l) => [l.id, l.pricing === 'hourly' ? String(loggedHours(l.id) || l.qty) : String(l.issued_qty || 0)])),
  };
}
const hoursOk = (v) => /^\d{1,3}(\.\d{1,2})?$/.test(v || '');
// ฝ่ายขายเบิกอะไหล่ไม่ได้ (RQ-10): จำนวนที่ใช้ตอนปิดบิลไม่เกินที่เบิกแล้ว
const mayIssue = app.can('jobs.approve') || app.can('stock.manage');
const maxUsed = (l) => (mayIssue && !storeMode.value ? l.qty : (l.issued_qty || 0));
const intOk = (v, max) => /^\d+$/.test(v || '') && Number(v) <= max;
// ตัวอย่างยอดต่อบรรทัด (สูตรเดียวกับ server): ชั่วโมงคิด = min(จริง, อนุมัติ) × อัตรา ปัดครึ่งขึ้น · อะไหล่ = ใช้จริง × ราคา
function closeTotal(l) {
  const v = cl.value.rows[l.id];
  if (l.line_type === 'customer_part') return 0;
  if (l.line_type === 'labor' && l.pricing === 'hourly') {
    if (!hoursOk(v)) return null;
    const toQ = (x) => { const [i, d = ''] = String(x).split('.'); return BigInt(i) * 100n + BigInt((d + '00').slice(0, 2)); };
    const q100 = toQ(v) < toQ(l.qty) ? toQ(v) : toQ(l.qty);
    const gross = Number((q100 * BigInt(l.unit_price_thb || 0) + 50n) / 100n);
    return gross - Math.min(l.discount_thb || 0, gross);
  }
  if (l.line_type === 'part') {
    if (!intOk(v, maxUsed(l)) || (storeMode.value && Number(v) !== (l.issued_qty || 0))) return null;
    const gross = Number(v) * (l.unit_price_thb || 0);
    return gross - Math.min(l.discount_thb || 0, gross);
  }
  return l.line_total_thb || 0;
}
const closeValid = computed(() => approvedLines.value.every((l) => closeTotal(l) != null));
const closeFinal = computed(() => approvedLines.value.reduce((a, l) => a + (closeTotal(l) || 0), 0));
const closeDue = computed(() => closeFinal.value - (j.value?.order?.paid_thb || 0));
async function doClose() {
  const lines = approvedLines.value.filter((l) => l.line_type === 'part' || (l.line_type === 'labor' && l.pricing === 'hourly'))
    .map((l) => (l.line_type === 'part' ? { id: l.id, used_qty: Number(cl.value.rows[l.id]) } : { id: l.id, actual_hours: cl.value.rows[l.id] }));
  busy.value = true;
  try { onChanged(await api.post(`/jobs/${props.id}/repair-close`, { lines })); cl.value.show = false; app.ok(t('rc.closed', { n: j.value.order?.number || j.value.number })); } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ----- ส่งรถ + รับเงิน (RQ-14: ต้องจ่ายครบก่อนส่ง · มัดจำเกินบิล = คืนเงิน) -----
const ho = ref({ show: false, lines: [] });
// เลขไมตั้งต้นตอนส่งรถ = เลขล่าสุดที่รู้ (สูงสุดของเลขตอนรับรถกับเลขที่จดไว้ในใบตรวจ/QC) — ไมขึ้นอย่างเดียว พนักงานแก้ได้
const lastOdometer = computed(() => {
  const all = [j.value?.odometer_in, ...(j.value?.checks || []).map((c) => c.odometer)].filter((x) => x != null).map(Number);
  return all.length ? Math.max(...all) : null;
});
function openHandover() {
  if (stopLeave()) return;
  const due = billBalance.value;
  ho.value = {
    show: true, ref: newRef(), odometer_out: lastOdometer.value != null ? String(lastOdometer.value) : '',
    lines: due > 0 ? [{ method: 'cash', currency: 'THB', amount: D.fromCents(due) }] : [], refund_method: 'cash', refund_account_id: null,
  };
}
const hoReceived = computed(() => ho.value.lines.reduce((a, l) => a + (l.amount ? D.toBase(l.amount, l.currency, l.currency === 'THB' ? '1' : app.rates[l.currency]) || 0 : 0), 0));
const odoLow = computed(() => ho.value.odometer_out !== '' && j.value?.odometer_in != null && Number(ho.value.odometer_out) < j.value.odometer_in);
const hoOk = computed(() => !odoLow.value && (billBalance.value <= 0 || hoReceived.value >= billBalance.value));
// ใบรับประกันที่จะออก (ตัวอย่าง — server คำนวณจริงตอนส่งรถ): ค่าแรง = วัน/กม. ของบรรทัด · อะไหล่ = ประกันสินค้าในบิล · เคลมไม่ออกใหม่
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const addMonths = (n) => { const d = new Date(); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return d; };
const warrantyPreview = computed(() => {
  if (!j.value) return [];
  const km0 = ho.value.odometer_out !== '' ? Number(ho.value.odometer_out) : j.value.odometer_in;
  const items = new Map((j.value.order?.items || []).map((x) => [x.id, x]));
  const out = [];
  for (const l of approvedLines.value) {
    if (l.warranty_id) continue;
    let end = null; let km = 0;
    if (l.line_type === 'labor') {
      if (l.pricing === 'hourly' && Number(l.actual_hours) === 0 && l.actual_hours != null) continue;
      if (!(l.warranty_days > 0 || l.warranty_km > 0)) continue;
      km = l.warranty_km; if (l.warranty_days > 0) end = addDays(l.warranty_days);
    } else if (l.line_type === 'part') {
      const it = items.get(l.order_item_id);
      if (!it || !(it.qty > 0) || !(it.warranty_months > 0 || it.warranty_km > 0)) continue;
      km = it.warranty_km; if (it.warranty_months > 0) end = addMonths(it.warranty_months);
    } else continue;
    const endKm = km > 0 && km0 != null ? km0 + km : null;
    if (!end && endKm == null) continue;
    out.push({ id: l.id, description: l.description, covers: l.line_type, end, endKm });
  }
  return out;
});
async function doHandover() {
  const h = ho.value;
  const refund = billBalance.value < 0;
  busy.value = true;
  try {
    onChanged(await api.post(`/jobs/${props.id}/handover`, {
      client_ref: h.ref, odometer_out: h.odometer_out === '' ? undefined : Number(h.odometer_out),
      payments: billBalance.value > 0 ? h.lines.filter((l) => l.amount) : undefined, change_currency: billBalance.value > 0 ? payCurrency(h.lines) : undefined,
      refund_method: refund ? h.refund_method : undefined, refund_account_id: (refund && h.refund_account_id) || undefined,
    }));
    ho.value.show = false; app.ok(t('rc.handedOver', { n: plateOf(j.value) }));
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
async function stepClick(s) {
  if (s === 'ready' && canClose.value) return openClose();
  if (s === 'delivered' && canHandover.value) return openHandover();
  // ขั้นที่ผ่านแล้วกดได้ (ย้ายกลับ) — แตะพลาดง่ายบนมือถือ จึงต้องยืนยันก่อน
  if (isBackward(j.value.repair_status, s)) {
    const ok = await app.confirm(t('rp.backTitle', { n: plateOf(j.value), s: t(`rp.st.${s}`) }), t('rp.backText', { c: t(`rp.st.${j.value.repair_status}`) }), true);
    if (!ok) return;
  }
  return move(s);
}
const stepDisabled = (s) => {
  if (!open.value || busy.value || s === j.value.repair_status) return true;
  if (s === 'ready') return !canClose.value || !!closeBlock.value;
  if (s === 'delivered') return !canHandover.value;
  return !mine.value || !!j.value.closed_at || !!stepWhy(s);
};
// เหตุที่ไปขั้นนั้นยังไม่ได้ (C79 — server ตรวจซ้ำ) · แสดงเป็น title ของขั้น
function stepWhy(s) {
  if (!open.value || j.value.closed_at || s === j.value.repair_status) return '';
  if (s === 'awaiting_approval' && !pendingCount.value) return t('err.NO_PENDING_LINES');
  if (s === 'awaiting_parts' && !approvedLines.value.some((l) => l.line_type !== 'labor')) return t('err.NO_APPROVED_PARTS');
  return s === 'repairing' ? startBlock.value : '';
}
// ----- ใบแจ้งหนี้งานซ่อม A4 (R-3 หัวข้อ 6): รถ, เลขไมล์เข้า/ออก, รายการที่คิดจริง, มัดจำ/รับเงิน, เงื่อนไขประกัน -----
const printDoc = ref(null);
const { docLang, docPick, dt } = useDocLang(); // ภาษาเอกสาร (กฎ D53)
let lastPrint = null; // เปลี่ยนภาษาในหน้าต่างพิมพ์ → สร้างเอกสารใหม่
watch(docLang, () => { if (printDoc.value && lastPrint) lastPrint(); });
const doPrint = () => window.print();
function openInvoice() {
  lastPrint = () => openInvoice();
  const x = j.value;
  const o = x.order || {};
  const items = new Map((o.items || []).map((i) => [i.id, i]));
  const rows = approvedLines.value.map((l, k) => {
    const it = items.get(l.order_item_id);
    let qty = l.line_type === 'customer_part' ? String(l.qty) : it ? String(it.qty) : '0';
    if (l.line_type === 'labor' && l.pricing === 'hourly') qty = `${l.actual_hours ?? l.qty} ${dt('est.h')}`;
    if (l.line_type === 'part') qty = String(l.used_qty ?? it?.qty ?? 0);
    const tag = l.warranty_id ? ` (${dt('rc.claimTag')})` : l.line_type === 'customer_part' ? ` (${dt('est.type.customer_part')})` : '';
    return { no: k + 1, description: `${l.description}${tag}`, qty, total: l.line_type === 'customer_part' ? '–' : thb(it ? it.line_total_thb : 0) };
  });
  const ws = x.repair_status === 'delivered' ? (x.warranties || []).map((w) => ({ description: w.description, end: w.end_date, endKm: w.end_km }))
    : warrantyPreview.value.map((w) => ({ description: w.description, end: w.end ? w.end.toISOString().slice(0, 10) : null, endKm: w.endKm }));
  const terms = ws.map((w) => `• ${w.description}: ${[w.end ? dt('rc.wUntil', { d: date(w.end) }) : '', w.endKm != null ? `${num(w.endKm)} km` : ''].filter(Boolean).join(` ${dt('rc.or')} `)}`);
  const balance = (o.total_thb || 0) - (o.returned_thb || 0) - (o.paid_thb || 0);
  printDoc.value = {
    title: dt('rc.invoice'), number: x.number,
    party: { label: dt('doc.signCustomer'), name: x.customer?.name, lines: [x.customer?.phone, [plateOf(x), carOf(x.vehicle)].filter(Boolean).join(' · ')] },
    meta: [
      [dt('c.date'), date(x.closed_at)], [dt('doc.refOrder'), o.number],
      [dt('rp.odometerIn'), x.odometer_in != null ? `${num(x.odometer_in)} km` : ''], [dt('rc.odometerOut'), x.odometer_out != null ? `${num(x.odometer_out)} km` : ''],
      [dt('job.technicians'), x.technicians.map((y) => y.user?.full_name).filter(Boolean).join(', ')],
    ],
    columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'description', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' }, { key: 'total', title: dt('c.amount'), align: 'r' }],
    rows,
    totals: [[dt('rc.finalTotal'), `฿${thb((o.total_thb || 0) - (o.returned_thb || 0))}`, true], [x.repair_status === 'delivered' ? dt('rc.paidAll') : dt('rc.paid'), thb(o.paid_thb || 0)], ...(balance ? [[balance < 0 ? dt('rc.refundDue') : dt('c.balance'), thb(Math.abs(balance))]] : [])],
    note: [dt('rp.symptom') + ': ' + (x.symptom || ''), ...(terms.length ? [dt('rc.warranties') + ':', ...terms, dt('rc.termsHint')] : [])].join('\n'),
    signatures: [dt('doc.signCustomer'), dt('rc.signShop')],
  };
}
const ownWarranties = computed(() => j.value?.warranties || []);
const wActive = (w) => (!w.end_date || w.end_date >= today());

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
    show: true, techs, loose_items: x.loose_items || '', odometer_in: String(x.odometer_in ?? ''), fuel_level: x.fuel_level, system_ids: [...(x.system_ids || [])], symptom: x.symptom || '',
    belongings: x.belongings || '', promised_at: toLocalInput(x.promised_at), technician_ids: x.technicians.map((y) => y.user_id), note: x.note || '',
  };
}
// สัดส่วนค่าคอมของช่างในงาน (RQ-3): ตั้งต้นแบ่งเท่ากัน ผู้จัดการแก้ได้ · เก็บเป็น basis point (70% = 7,000)
const canShare = computed(() => app.can('jobs.approve') && j.value?.technicians.length > 1 && j.value.repair_status !== 'cancelled');
const shareText = computed(() => {
  const list = j.value?.technicians || [];
  if (list.length < 2) return '';
  const custom = list.every((x) => x.share_bp != null);
  return list.map((x) => `${x.user?.full_name || ''} ${pct(custom ? x.share_bp : Math.round(10000 / list.length))}`).join(' · ');
});
const pct = (bp) => `${(bp / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
const sh = ref({ show: false, rows: [], busy: false });
const shareSum = computed(() => sh.value.rows.reduce((a, r) => a + (Number(r.share_bp) || 0), 0));
function openShares() {
  const list = j.value.technicians;
  const custom = list.every((x) => x.share_bp != null);
  const eq = money10k(list.length);
  sh.value = { show: true, busy: false, rows: list.map((x, i) => ({ user_id: x.user_id, name: x.user?.full_name, share_bp: custom ? x.share_bp : eq[i] })) };
}
/** แบ่ง 10,000 เท่า ๆ กัน เศษให้คนแรก ๆ (รวมได้ 10,000 พอดี) */
function money10k(k) { const b = Math.floor(10000 / k); return Array.from({ length: k }, (_, i) => b + (i < 10000 - b * k ? 1 : 0)); }
async function saveShares(equal = false) {
  sh.value.busy = true;
  try {
    const body = { shares: equal ? [] : sh.value.rows.map((r) => ({ user_id: r.user_id, share_bp: Number(r.share_bp) || 0 })) };
    onChanged(await api.put(`/jobs/${props.id}/technician-shares`, body));
    sh.value.show = false;
    app.ok();
  } catch (e) { app.fail(e); } finally { sh.value.busy = false; }
}

async function saveEdit() {
  const e = edit.value;
  busy.value = true;
  try {
    await api.put(`/jobs/${props.id}`, {
      ...(j.value.vehicle_id ? { odometer_in: e.odometer_in === '' ? null : Number(e.odometer_in), fuel_level: e.fuel_level } : { loose_items: e.loose_items }), system_ids: e.system_ids, symptom: e.symptom,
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
  try { for (const f of files) await api.upload(`/jobs/${props.id}/photos`, await shrinkPhoto(f), { kind }); await load(); } catch (err) { app.fail(err); } finally { uploading.value = ''; }
}
async function removePhoto(p) {
  if (!(await app.confirm(t('job.removePhoto'), '', true))) return;
  try { await api.del(`/jobs/${props.id}/photos/${p.id}`); await load(); } catch (e) { app.fail(e); }
}
</script>

<template>
  <div class="page">
    <div v-if="loading" class="muted">…</div>
    <div v-else-if="error" class="card card-pad"><div class="text-error">{{ error }}</div><v-btn to="/repairs" variant="outlined" prepend-icon="mdi-arrow-left" min-height="40" class="mt-3" data-testid="job-err-back">{{ $t('c.back') }}</v-btn></div>
    <TechWork v-else-if="j && isTech && !full" :job="j" :systems="systems" :start-block="startBlock" :uploading="uploading" @changed="onChanged" @photo="upload" @remove-photo="removePhoto" @full="full = true" />
    <template v-else-if="j">
      <PageHeader :title="`${j.number} · ${plateOf(j)}`" back="/repairs">
        <template #subtitle>
          <span class="chip" :class="`tone-${laneOf(j.repair_status)?.tone || 'neutral'}`">{{ $t(`rp.st.${statusKey}`) }}</span>
          <span>{{ j.customer?.name }}<template v-if="j.customer?.phone"> · {{ j.customer.phone }}</template></span>
          <span v-if="carOf(j.vehicle)">· {{ carOf(j.vehicle) }}</span>
        </template>
        <v-btn v-if="isTech" variant="flat" color="primary" prepend-icon="mdi-wrench" data-testid="tw-back" @click="full = false">{{ $t('tw.backWork') }}</v-btn>
        <!-- แก้ใบรับ / ส่งรถคืนไม่ซ่อม / ยกเลิกงาน → เมนู ⋮ (มือถือแถวเดียว · ปุ่มทำลายไม่วางข้างปุ่มหลัก · UX audit F8) -->
        <v-menu v-if="(manage && open && !j.closed_at) || canReturn">
          <template #activator="{ props: mp }"><v-btn v-bind="mp" variant="outlined" prepend-icon="mdi-dots-vertical">{{ $t('c.more') }}</v-btn></template>
          <v-list density="comfortable">
            <v-list-item v-if="manage && open && !j.closed_at" prepend-icon="mdi-pencil-outline" :title="$t('rp.editIntake')" @click="openEdit" />
            <v-list-item v-if="canReturn" prepend-icon="mdi-car-arrow-left" :disabled="busy" :title="$t('ret.btn')" @click="openReturn" />
            <template v-if="manage && open && !j.closed_at">
              <v-divider class="my-1" />
              <v-list-item prepend-icon="mdi-close-circle-outline" base-color="error" :disabled="busy" :title="$t('job.cancel')" @click="cancel" />
            </template>
          </v-list>
        </v-menu>
        <template v-if="j.order_id && j.closed_at && showPrice">
          <v-btn variant="outlined" prepend-icon="mdi-file-document-outline" @click="openInvoice">{{ $t('rc.invoice') }}</v-btn>
          <v-btn variant="outlined" prepend-icon="mdi-printer-outline" :to="hwConfig(app.settings).a4 ? `/orders/${j.order_id}?print=receipt` : `/receipt/${j.order_id}`" target="_blank">{{ $t('rc.receipt') }}</v-btn>
        </template>
        <v-btn v-if="nextStep && !isTech" variant="flat" color="primary" :prepend-icon="nextStep.icon" :loading="busy" :disabled="nextStep.blocked" data-testid="next-step" @click="nextStep.run()">{{ $t('rp.next', { s: nextStep.label }) }}</v-btn>
        <v-btn v-if="canClose && j.repair_status !== 'ready'" variant="flat" color="primary" prepend-icon="mdi-receipt-text-check-outline" :loading="busy" :disabled="!!closeBlock" :title="closeBlock" @click="openClose">{{ $t('rc.close') }}</v-btn>
        <v-btn v-if="canHandover" variant="flat" color="primary" prepend-icon="mdi-car-key" :loading="busy" @click="openHandover">{{ $t('rc.handover') }}</v-btn>
      </PageHeader>

      <!-- ขั้นตอนแบบ timeline (เจ้าของเลือกแบบ B 2026-12-08): วงกลมไอคอนเดียวกับกระดาน · ผ่านแล้ว = เขียว ✓ · ปัจจุบัน = วงแดง · เวลาเฉพาะขั้นที่ระบบเก็บไว้ -->
      <UnsafeBanner v-if="j.repair_status !== 'cancelled' || j.returned_at" :job="j" class="mb-4" />
      <HandoverApproval ref="hvRef" :job="j" class="mb-4" @changed="onChanged" />
      <div class="timeline mb-4" role="list" data-testid="repair-timeline">
        <button
          v-for="(s, i) in STEPS" :key="s" type="button" role="listitem" class="tl-step"
          :class="{ done: stepDone(s, i), cur: s === j.repair_status && !stepDone(s, i) }"
          :disabled="stepDisabled(s)" :title="stepWhy(s) || undefined" :aria-current="s === j.repair_status ? 'step' : undefined" @click="stepClick(s)"
        >
          <span class="tl-dot"><v-icon :icon="stepDone(s, i) ? 'mdi-check' : stepIcon(s)" size="18" /></span>
          <span class="tl-lb">{{ $t(`rp.st.${s}`) }}</span>
          <span class="tl-tm" :class="{ late: stepTime(s).late }">{{ stepTime(s).text }}</span>
        </button>
      </div>

      <div v-if="startBlock" class="alert tone-warning mb-4">
        <v-icon icon="mdi-lock-outline" />
        <div class="txt">{{ startBlock }}</div>
      </div>

      <div v-if="open && j.started_at && !j.closed_at && closeBlock" class="alert tone-warning mb-4">
        <v-icon icon="mdi-lock-outline" />
        <div class="txt">{{ $t('ck.cannotClose') }} {{ closeBlock }}</div>
      </div>

      <div v-if="open && activeWarranties.length" class="alert tone-warning mb-4">
        <v-icon icon="mdi-shield-alert-outline" />
        <div><b>{{ $t('rp.warrantyAlert') }}</b>
          <div v-for="w in activeWarranties" :key="w.id" class="txt">
            {{ w.description }}<template v-if="w.covers"> ({{ $t(`rc.covers.${w.covers}`) }})</template> ·
            <template v-if="w.end_date">{{ $t('rc.wUntil', { d: date(w.end_date) }) }}</template>
            <template v-if="w.end_km != null"> · {{ num(w.end_km) }} km<template v-if="w.km_left != null"> ({{ $t('rc.kmLeft', { k: num(w.km_left) }) }})</template></template>
            · {{ w.job?.number }}
          </div>
          <div v-if="!j.closed_at && manage" class="small muted mt-1">{{ $t('rc.alertClaim') }}</div>
        </div>
      </div>

      <div v-if="j.returned_at" class="alert tone-neutral mb-4">
        <v-icon icon="mdi-car-arrow-left" />
        <div><b>{{ $t('ret.title') }}</b> · {{ $t(`ret.reason.${j.return_reason}`) }}<template v-if="j.return_note"> — {{ j.return_note }}</template>
          <div class="small muted">{{ dateTime(j.returned_at) }} · {{ $t('est.by', { n: j.returned_user?.full_name || '–' }) }}<template v-if="j.odometer_out != null"> · {{ $t('ret.odoOut') }} {{ num(j.odometer_out) }} km</template></div>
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

          <!-- ลำดับตามงานจริง (C80): รับรถ → ตรวจ/พบอะไร → ราคา → QC → รูปหลังซ่อม (สองอย่างหลังแสดงเมื่อเริ่มซ่อมแล้ว) -->
          <RepairPhotos :job="j" kind="before" :can-add="mine && open" :can-remove="mine && open && !j.closed_at" :loading="uploading === 'before'" @upload="upload('before', $event)" @remove="removePhoto" />

          <RepairChecks part="inspect" :job="j" @changed="onChanged" />

          <InjectorTests :job="j" :systems="systems" @changed="onChanged" />

          <RepairNotes :job="j" @changed="onChanged" />

          <RepairEstimate ref="estRef" :job="j" @changed="onChanged" />

          <RepairProgress :job="j" />

          <RepairPhotos v-if="photos('during').length" :job="j" kind="during" :can-add="mine && open" :can-remove="mine && open && !j.closed_at" :loading="uploading === 'during'" @upload="upload('during', $event)" @remove="removePhoto" />

          <RepairChecks part="qc" :job="j" @changed="onChanged" />

          <RepairPhotos v-if="j.started_at || photos('after').length" :job="j" kind="after" :can-add="mine && open" :can-remove="mine && open && !j.closed_at" :loading="uploading === 'after'" @upload="upload('after', $event)" @remove="removePhoto" />
        </div>

        <aside class="d-flex flex-column ga-4">
          <section v-if="showPrice && j.closed_at && j.order" class="card card-pad">
            <div class="d-flex align-center mb-2">
              <div class="section-title mb-0">{{ $t('rc.finalTotal') }}</div><v-spacer />
              <router-link :to="`/orders/${j.order.id}`" class="small tap-link">{{ $t('dep.bill', { n: j.order.number }) }}</router-link>
            </div>
            <div class="sum-row"><span class="muted">{{ $t('dep.approvedTotal') }}</span><span class="tn">฿{{ thb(dep?.approved_thb) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('rc.finalTotal') }}</span><span class="tn">฿{{ thb(j.order.total_thb - (j.order.returned_thb || 0)) }}</span></div>
            <div class="sum-row"><span class="muted">{{ j.repair_status === 'delivered' ? $t('rc.paidAll') : $t('rc.paid') }}</span><span class="tn">฿{{ thb(j.order.paid_thb) }}</span></div>
            <div v-if="j.repair_status !== 'delivered' || billBalance !== 0" class="sum-row">
              <span class="font-weight-medium">{{ billBalance < 0 ? $t('rc.refundDue') : $t('rc.due') }}</span>
              <b class="tn" :class="billBalance > 0 ? 'text-warning' : 'text-success'">฿{{ thb(Math.abs(billBalance)) }}</b>
            </div>
            <v-btn v-if="canHandover" block variant="flat" color="primary" prepend-icon="mdi-car-key" class="mt-3" @click="openHandover">{{ $t('rc.handover') }}</v-btn>
          </section>

          <section v-if="ownWarranties.length" class="card card-pad">
            <div class="section-title"><v-icon icon="mdi-shield-check-outline" size="18" class="muted" /> {{ $t('rc.warranties') }}</div>
            <div v-for="w in ownWarranties" :key="w.id" class="w-row">
              <div class="min0">
                <div class="font-weight-medium ell">{{ w.description }}</div>
                <div class="small muted">
                  <template v-if="w.covers">{{ $t(`rc.covers.${w.covers}`) }} · </template>
                  <template v-if="w.end_date">{{ $t('rc.wUntil', { d: date(w.end_date) }) }}</template>
                  <template v-if="w.end_km != null"><template v-if="w.end_date"> · </template>{{ num(w.end_km) }} km</template>
                </div>
              </div>
              <span class="chip" :class="wActive(w) ? 'tone-success' : 'tone-neutral'">{{ wActive(w) ? $t('rc.active') : $t('rc.expired') }}</span>
            </div>
          </section>

          <section v-if="showPrice && dep && (j.approvals || []).length && !j.closed_at" class="card card-pad">
            <div class="d-flex align-center mb-2">
              <div class="section-title mb-0">{{ $t('dep.title') }}</div><v-spacer />
              <router-link v-if="j.order" :to="`/orders/${j.order.id}`" class="small tap-link">{{ $t('dep.bill', { n: j.order.number }) }}</router-link>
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
              <template v-if="j.vehicle_id">
                <dt>{{ $t('rp.odometerIn') }}</dt><dd class="tn">{{ j.odometer_in != null ? `${num(j.odometer_in)} km` : '–' }}</dd>
                <dt>{{ $t('rp.fuel') }}</dt><dd>{{ j.fuel_level != null ? FUEL[j.fuel_level] : '–' }}</dd>
              </template>
              <template v-else><dt>{{ $t('ls.what') }}</dt><dd>{{ j.loose_items }}</dd></template>
              <dt>{{ $t('rp.belongings') }}</dt><dd>{{ j.belongings || '–' }}</dd>
              <dt>{{ $t('rp.promisedAt') }}</dt><dd :class="{ 'text-error': late }">{{ j.promised_at ? dateTime(j.promised_at) : '–' }}<span v-if="late"> · {{ $t('rp.promisedLate') }}</span></dd>
              <dt>{{ $t('job.technicians') }}</dt>
              <dd>
                {{ j.technicians.map((x) => x.user?.full_name).join(', ') || $t('rp.noTech') }}
                <a v-if="manage && open && !j.closed_at" href="#" class="ml-2 tap-link" data-testid="assign-tech" @click.prevent="openEdit">{{ $t(j.technicians.length ? 'c.edit' : 'rp.assignTech') }}</a>
                <div v-if="app.feat('commission') && shareText && (canShare || app.can('reports.finance'))" class="small muted">{{ $t('rc.shares') }}: {{ shareText }}<a v-if="canShare" href="#" class="ml-2" @click.prevent="openShares">{{ $t('c.edit') }}</a></div>
              </dd>
              <template v-if="j.started_at"><dt>{{ $t('job.startedAt') }}</dt><dd>{{ dateTime(j.started_at) }}</dd></template>
              <template v-if="j.closed_at"><dt>{{ $t('rc.closedInfo') }}</dt><dd>{{ dateTime(j.closed_at) }}</dd></template>
              <template v-if="j.repair_status === 'delivered'">
                <dt>{{ $t('rc.deliveredInfo') }}</dt><dd>{{ dateTime(j.completed_at) }}</dd>
                <template v-if="j.odometer_out != null"><dt>{{ $t('rc.odometerOut') }}</dt><dd class="tn">{{ num(j.odometer_out) }} km</dd></template>
              </template>
              <template v-if="j.note"><dt>{{ $t('c.note') }}</dt><dd>{{ j.note }}</dd></template>
            </dl>
            <div v-if="open && !j.closed_at" class="small muted mt-3">{{ $t('rp.handbackLater') }}</div>
          </section>

          <section class="card card-pad">
            <div class="section-title"><v-icon icon="mdi-history" size="18" class="muted" /> {{ $t('rp.history') }}</div>
            <div v-if="!history.length" class="small muted">{{ $t('rp.noHistory') }}</div>
            <router-link v-for="h in history" :key="h.id" :to="h.job_type === 'repair' ? `/repairs/${h.id}` : `/jobs/${h.id}`" class="hist">
              <span class="ic-tile" :class="h.job_type === 'repair' ? 'tone-primary' : 'tone-violet'"><v-icon :icon="h.job_type === 'repair' ? 'mdi-car-wrench' : 'mdi-wrench-outline'" /></span>
              <div class="min0">
                <div class="font-weight-medium">{{ h.number }} <span class="small muted">· {{ h.job_type === 'repair' ? $t(`rp.st.${h.returned_at ? 'returned' : h.repair_status}`) : $t(`st.${h.status}`) }}</span></div>
                <div class="small muted ell">{{ date(h.scheduled_at) }}<template v-if="h.odometer_in != null"> · {{ num(h.odometer_in) }} km</template><template v-if="h.symptom"> · {{ h.symptom }}</template></div>
              </div>
            </router-link>
          </section>

          <RepairHistory :job="j" />
        </aside>
      </div>

      <!-- ปิดงาน / ออกบิล -->
      <v-dialog content-class="rd-dlg" v-model="sh.show" max-width="460">
        <v-card :title="$t('rc.sharesTitle')">
          <v-card-text>
            <p class="small muted mb-3">{{ $t('rc.sharesHint') }}</p>
            <div v-for="r in sh.rows" :key="r.user_id" class="d-flex align-center ga-3 mb-2">
              <span class="flex-grow-1">{{ r.name }}</span>
              <MoneyInput v-model="r.share_bp" :decimals="2" satang suffix="%" density="compact" hide-details style="max-width: 140px" />
            </div>
            <div class="d-flex justify-space-between mt-3" :class="shareSum === 10000 ? 'text-success' : 'text-error'">
              <span>{{ $t('c.total') }}</span><span class="num">{{ pct(shareSum) }}</span>
            </div>
          </v-card-text>
          <v-card-actions>
            <v-btn variant="text" :disabled="sh.busy" @click="saveShares(true)">{{ $t('rc.sharesEqual') }}</v-btn>
            <v-spacer />
            <v-btn variant="text" @click="sh.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" :loading="sh.busy" :disabled="shareSum !== 10000" @click="saveShares()">{{ $t('c.save') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog content-class="rd-dlg" v-model="cl.show" max-width="680" persistent>
        <v-card v-if="cl.show">
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('rc.closeTitle') }} · {{ j.number }}</v-card-title>
          <v-card-text class="px-5">
            <div class="small muted mb-3">{{ $t('rc.closeHint') }}</div>
            <div v-for="l in approvedLines" :key="l.id" class="cl-row">
              <div class="min0">
                <div class="font-weight-medium ell">{{ l.description }}</div>
                <div class="small muted">
                  {{ $t(`est.type.${l.line_type}`) }}<template v-if="l.warranty_id"> · {{ $t('rc.claimTag') }}</template>
                  <template v-if="l.line_type === 'labor' && l.pricing === 'hourly'"> · {{ $t('rc.approvedH', { h: l.qty }) }}<template v-if="loggedHours(l.id)"> · {{ $t('jn.total', { h: loggedHours(l.id) }) }}</template></template>
                  <template v-else-if="l.line_type === 'part'"> · {{ $t('rc.usedHint', { i: l.issued_qty || 0, a: l.qty }) }}</template>
                  <template v-else-if="l.line_type !== 'customer_part'"> · × {{ num(l.qty) }}</template>
                </div>
                <div v-if="storeMode && l.line_type === 'part' && Number(cl.rows[l.id]) !== (l.issued_qty || 0)" class="small text-error">{{ $t('err.PARTS_NOT_RETURNED') }}</div>
                <div v-else-if="l.line_type === 'part' && Number(cl.rows[l.id]) > maxUsed(l) && !mayIssue" class="small text-error">{{ $t('err.ISSUE_DENIED') }}</div>
                <template v-if="!storeMode && l.line_type === 'part' && intOk(cl.rows[l.id], l.qty)">
                  <div v-if="Number(cl.rows[l.id]) === 0" class="small text-warning">{{ $t('rc.notUsed') }}<template v-if="l.issued_qty"> · {{ $t('rc.unusedBack', { n: l.issued_qty }) }}</template></div>
                  <div v-else-if="Number(cl.rows[l.id]) < (l.issued_qty || 0)" class="small muted">{{ $t('rc.unusedBack', { n: l.issued_qty - Number(cl.rows[l.id]) }) }}</div>
                  <div v-else-if="Number(cl.rows[l.id]) > (l.issued_qty || 0)" class="small muted">{{ $t('rc.moreIssue', { n: Number(cl.rows[l.id]) - (l.issued_qty || 0) }) }}</div>
                </template>
                <div v-if="l.line_type === 'labor' && l.pricing === 'hourly' && hoursOk(cl.rows[l.id]) && Number(cl.rows[l.id]) > Number(l.qty)" class="small muted">{{ $t('rc.capped') }}</div>
              </div>
              <v-text-field
                v-if="l.line_type === 'labor' && l.pricing === 'hourly'" v-model="cl.rows[l.id]" :label="$t('rc.actualHours')" inputmode="decimal" :suffix="$t('est.h')"
                density="compact" hide-details class="cl-in" :error="!hoursOk(cl.rows[l.id])"
              />
              <v-text-field
                v-else-if="l.line_type === 'part'" v-model="cl.rows[l.id]" :label="$t('rc.used')" inputmode="numeric"
                density="compact" hide-details class="cl-in" :error="!intOk(cl.rows[l.id], maxUsed(l))"
              />
              <span v-else class="cl-in" />
              <span class="amt tn">{{ l.line_type === 'customer_part' ? '–' : closeTotal(l) == null ? '…' : `฿${thb(closeTotal(l))}` }}</span>
            </div>
            <div class="cl-sum">
              <div class="sum-row"><span class="muted">{{ $t('dep.approvedTotal') }}</span><span class="tn">฿{{ thb(dep?.approved_thb) }}</span></div>
              <div class="sum-row"><span class="font-weight-medium">{{ $t('rc.finalTotal') }}</span><b class="tn">฿{{ thb(closeFinal) }}</b></div>
              <div class="sum-row"><span class="muted">{{ $t('rc.paid') }}</span><span class="tn">฿{{ thb(j.order?.paid_thb || 0) }}</span></div>
              <div class="sum-row">
                <span class="font-weight-medium">{{ closeDue < 0 ? $t('rc.refundDue') : $t('rc.due') }}</span>
                <b class="tn" :class="closeDue > 0 ? 'text-warning' : 'text-success'">฿{{ thb(Math.abs(closeDue)) }}</b>
              </div>
            </div>
          </v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="cl.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" :disabled="!closeValid" :loading="busy" @click="doClose">{{ $t('rc.closeBtn') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <!-- ส่งรถ + รับเงิน -->
      <v-dialog content-class="rd-dlg" v-model="ho.show" max-width="600" persistent>
        <v-card v-if="ho.show">
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('rc.handoverTitle') }} · {{ plateOf(j) }}</v-card-title>
          <v-card-text class="px-5 d-flex flex-column ga-3">
            <UnsafeBanner :job="j" />
            <div class="cl-sum mt-0">
              <div class="sum-row"><span class="muted">{{ $t('rc.finalTotal') }} · {{ j.order?.number }}</span><span class="tn">฿{{ thb((j.order?.total_thb || 0) - (j.order?.returned_thb || 0)) }}</span></div>
              <div class="sum-row"><span class="muted">{{ $t('rc.paid') }}</span><span class="tn">฿{{ thb(j.order?.paid_thb || 0) }}</span></div>
              <div class="sum-row">
                <span class="font-weight-medium">{{ billBalance < 0 ? $t('rc.refundDue') : $t('rc.due') }}</span>
                <b class="tn" :class="billBalance > 0 ? 'text-warning' : 'text-success'">฿{{ thb(Math.abs(billBalance)) }}</b>
              </div>
            </div>
            <PaymentLines v-if="billBalance > 0" v-model="ho.lines" :due="billBalance" />
            <div v-else-if="billBalance === 0" class="small text-success"><v-icon icon="mdi-check-circle-outline" size="16" /> {{ $t('rc.nothingDue') }}</div>
            <template v-else>
              <div class="small">{{ $t('rc.refundHint', { a: `฿${thb(-billBalance)}` }) }}</div>
              <v-select v-model="ho.refund_method" :items="methods" :label="$t('sale.refundMethod')" hide-details />
              <AccountSelect v-model="ho.refund_account_id" :method="ho.refund_method" currency="THB" />
            </template>
            <v-text-field
              v-if="j.vehicle_id" v-model="ho.odometer_out" :label="$t('rc.odometerOut')" inputmode="numeric" suffix="km"
              :error-messages="odoLow ? [$t('rc.odoLower', { n: num(j.odometer_in) })] : []"
              @update:model-value="(v) => (ho.odometer_out = String(v || '').replace(/\D/g, '').slice(0, 7))"
            />
            <div>
              <div class="lbl">{{ $t('rc.warrantyPreview') }}</div>
              <div v-if="!warrantyPreview.length" class="small muted">{{ $t('rc.noWarranty') }}</div>
              <div v-for="w in warrantyPreview" :key="w.id" class="w-row">
                <div class="min0"><div class="ell">{{ w.description }}</div><div class="small muted">{{ $t(`rc.covers.${w.covers}`) }}</div></div>
                <span class="small tn text-right">
                  <template v-if="w.end">{{ $t('rc.wUntil', { d: date(w.end) }) }}</template>
                  <template v-if="w.endKm != null"><br v-if="w.end">{{ num(w.endKm) }} km</template>
                </span>
              </div>
            </div>
          </v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="ho.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" prepend-icon="mdi-car-key" :disabled="!hoOk" :loading="busy" @click="doHandover">{{ $t('rc.handoverBtn') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog content-class="rd-dlg" :model-value="!!printDoc" max-width="900" class="dlg-view" @update:model-value="(v) => { if (!v) printDoc = null; }">
        <v-card v-if="printDoc">
          <v-card-text class="pa-4"><PrintDoc v-bind="printDoc" :locale="docLang" /></v-card-text>
          <v-card-actions class="px-5 pb-4 no-print">
            <DocLangToggle :model-value="docLang" @update:model-value="docPick = $event" />
            <v-spacer />
            <DocShare :doc="printDoc" :phone="j.customer?.phone || ''" :to="j.customer?.name || ''" />
            <v-btn variant="text" @click="printDoc = null">{{ $t('c.close') }}</v-btn>
            <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog content-class="rd-dlg" v-model="pay.show" max-width="560" persistent>
        <v-card v-if="pay.show">
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('dep.take') }} · {{ j.order?.number }}</v-card-title>
          <v-card-text class="px-5"><PaymentLines v-model="pay.lines" :due="dep.short_thb" :change-above="billBalance" /></v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="pay.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" :loading="busy" :disabled="!pay.lines.some((l) => l.amount)" @click="doPay">{{ $t('pay.confirm') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog content-class="rd-dlg" v-model="waive.show" max-width="460" persistent>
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

      <v-dialog content-class="rd-dlg" v-model="rt.show" max-width="480" persistent>
        <v-card v-if="rt.show">
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5 text-wrap">{{ $t('ret.title') }} · {{ j.number }} · {{ plateOf(j) }}</v-card-title>
          <v-card-text class="px-5 d-flex flex-column ga-3">
            <UnsafeBanner :job="j" />
            <div class="small muted">{{ $t('ret.hint') }}</div>
            <v-radio-group v-model="rt.reason" hide-details density="compact" :label="`${$t('ret.reasonLabel')} *`">
              <v-radio v-for="x in RETURN_REASONS" :key="x" :value="x" :label="$t(`ret.reason.${x}`)" color="primary" />
            </v-radio-group>
            <v-textarea v-model="rt.note" :label="rt.reason === 'other' ? `${$t('c.note')} *` : $t('c.note')" rows="2" auto-grow maxlength="255" hide-details="auto" />
            <v-text-field
              v-if="j.vehicle_id" v-model="rt.odometer_out" :label="$t('ret.odoOut')" suffix="km" inputmode="numeric" hide-details="auto"
              :hint="j.odometer_in != null ? $t('ret.odoIn', { n: num(j.odometer_in) }) : ''" persistent-hint
              :error-messages="rt.odometer_out !== '' && j.odometer_in != null && Number(rt.odometer_out) < j.odometer_in ? [$t('err.ODOMETER_LOWER', { odometer_in: num(j.odometer_in) })] : []"
              @update:model-value="(v) => (rt.odometer_out = String(v || '').replace(/\D/g, '').slice(0, 7))"
            />
          </v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="rt.show = false">{{ $t('c.back') }}</v-btn>
            <v-btn variant="flat" color="primary" prepend-icon="mdi-car-arrow-left" :loading="busy" :disabled="!rtOk" @click="doReturn">{{ $t('ret.confirm') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog content-class="rd-dlg" v-model="cx.show" max-width="460" persistent>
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

      <v-dialog content-class="rd-dlg" v-model="edit.show" max-width="720" persistent>
        <v-card>
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('rp.editIntake') }}</v-card-title>
          <v-card-text class="px-5">
            <div class="form">
              <v-text-field v-if="!j.vehicle_id" v-model="edit.loose_items" :label="`${$t('ls.what')} *`" maxlength="255" class="span2" />
              <v-text-field v-if="j.vehicle_id" v-model="edit.odometer_in" :label="`${$t('rp.odometerIn')} *`" inputmode="numeric" suffix="km" @update:model-value="(v) => (edit.odometer_in = String(v || '').replace(/\D/g, '').slice(0, 7))" />
              <div v-if="j.vehicle_id">
                <div class="lbl">{{ $t('rp.fuel') }}</div>
                <v-btn-toggle v-model="edit.fuel_level" density="comfortable" variant="outlined" divided color="primary" style="height: 40px">
                  <v-btn v-for="(f, i) in FUEL" :key="i" :value="i" size="small">{{ f }}</v-btn>
                </v-btn-toggle>
              </div>
              <div class="span2">
                <!-- รายการมาจากข้อมูล เพิ่มได้ไม่จำกัด: ช่องเลือกแถวเดียว ไม่ใช่ปุ่มเรียงหลายบรรทัด -->
                <v-select v-model="edit.system_ids" :items="systems.filter((x) => x.is_active || edit.system_ids.includes(x.id)).map((x) => ({ value: x.id, title: locName(x, locale) }))" :label="$t('rp.systems')" multiple hide-details data-testid="edit-systems">
                  <template #selection="{ item, index }"><span v-if="index < 2">{{ index ? ', ' : '' }}{{ item.title }}<template v-if="index === 1 && edit.system_ids.length > 2"> +{{ edit.system_ids.length - 2 }}</template></span></template>
                </v-select>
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
            <v-btn variant="flat" color="primary" :loading="busy" :disabled="(j.vehicle_id ? edit.odometer_in === '' : !edit.loose_items?.trim()) || !edit.symptom?.trim()" @click="saveEdit">{{ $t('c.save') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </template>
  </div>
</template>

<style scoped>
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.timeline { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); padding: var(--sp-4) var(--sp-2) var(--sp-3); border: 1px solid var(--c-border); border-radius: var(--r-md); background: var(--c-surface); }
.tl-step { position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; padding: 0 4px 4px; background: transparent; border: 0; border-radius: var(--r-sm); text-align: center; font-family: inherit; cursor: pointer; color: var(--c-faint); }
.tl-step:disabled { cursor: default; }
/* เส้นเชื่อมไปขั้นถัดไป: จากขอบวงกลมนี้ถึงขอบวงกลมถัดไป · ผ่านแล้ว = เขียว */
.tl-step:not(:last-child)::after { content: ''; position: absolute; top: 17px; left: calc(50% + 22px); right: calc(-50% + 22px); height: 2px; background: var(--c-border-strong); }
.tl-step.done:not(:last-child)::after { background: var(--c-success); }
.tl-dot { width: 36px; height: 36px; flex-shrink: 0; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; border: 2px solid var(--c-border-strong); background: var(--c-surface); color: var(--c-faint); transition: box-shadow .15s; }
.tl-step:not(:disabled):hover .tl-dot { box-shadow: 0 0 0 4px var(--c-hover); color: var(--c-text); }
.tl-step:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 2px; }
.tl-step.done .tl-dot { background: var(--c-success); border-color: var(--c-success); color: var(--c-surface); }
.tl-step.cur .tl-dot { border-color: var(--c-primary); color: var(--c-primary-text); box-shadow: 0 0 0 4px var(--c-primary-soft); }
.tl-lb { font-size: var(--fs-xs); line-height: 1.35; color: var(--c-muted); overflow-wrap: anywhere; }
.tl-step.done .tl-lb { color: var(--c-text); }
.tl-step.cur .tl-lb { color: var(--c-primary-text); font-weight: 700; }
.tl-tm { font-size: var(--fs-xs); color: var(--c-muted); min-height: 1.35em; font-variant-numeric: tabular-nums; }
.tl-tm.late { color: var(--c-error); font-weight: 600; }
.alert { display: flex; gap: var(--sp-3); align-items: flex-start; padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); font-size: var(--fs-sm); }
.alert .txt { color: var(--c-text); }
.grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.symptom { white-space: pre-wrap; font-size: var(--fs-md); }
.info { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-2) var(--sp-4); margin: 0; font-size: var(--fs-sm); }
.info dt { color: var(--c-muted); white-space: nowrap; } .info dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.tn { font-variant-numeric: tabular-nums; }
.sum-row { display: flex; justify-content: space-between; gap: var(--sp-3); font-size: var(--fs-sm); padding: 2px 0; }
.hist { display: flex; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; text-decoration: none; color: inherit; border-top: 1px solid var(--c-border); }
.hist:first-of-type { border-top: 0; }
.min0 { min-width: 0; } .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2) var(--sp-3); }
.form > * { align-self: start; }
.span2 { grid-column: span 2; }
.lbl { font-size: var(--fs-xs); color: var(--c-muted); margin-bottom: 4px; }
.cl-row { display: grid; grid-template-columns: minmax(0, 1fr) 132px 104px; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.amt { text-align: right; font-weight: 600; white-space: nowrap; }
.cl-sum { border-top: 1px solid var(--c-border); margin-top: var(--sp-2); padding-top: var(--sp-2); }
.cl-sum.mt-0 { border-top: 0; margin-top: 0; padding-top: 0; }
.w-row { display: flex; align-items: center; gap: var(--sp-3); justify-content: space-between; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
@media (max-width: 600px) { .cl-row { grid-template-columns: minmax(0, 1fr) 96px; } .cl-row .min0 { grid-column: span 2; } }
@media (max-width: 1100px) { .grid { grid-template-columns: minmax(0, 1fr); } }
/* มือถือ (ช่างใช้หน้านี้ในอู่): แถบขั้นตอน 3×2 อ่านได้ครบ ไม่ตัดคำ, ปุ่มเล็กสูงอย่างน้อย 40px (critique: เดิม 11px + ปุ่ม 28px) */
@media (max-width: 700px) {
  /* มือถือ: timeline 3×2 แถวละ 3 ขั้น (เส้นไม่ลากข้ามแถว) */
  .timeline { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: var(--sp-4); }
  .tl-step:nth-child(3n)::after { display: none; }
  .page :deep(.v-btn--size-small:not(.v-btn--icon)) { height: 40px; }
  .page :deep(.v-btn--size-small.v-btn--icon) { width: 40px; height: 40px; }
}
</style>

<style>
/* หน้าต่างของหน้างานซ่อม (ถูกย้ายไปนอก .page จึงใช้ style ไม่ scoped): มือถือ ปุ่มสูงอย่างน้อย 40px เท่ากับในหน้า */
@media (max-width: 700px) {
  .rd-dlg .v-btn:not(.v-btn--icon) { min-height: 40px; }
  .rd-dlg .v-btn--icon.v-btn--size-small { width: 40px; height: 40px; }
}
</style>
