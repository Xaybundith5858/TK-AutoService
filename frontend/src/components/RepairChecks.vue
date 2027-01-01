<script setup>
// งานซ่อม R-5: ใบตรวจรถ (ฟรี ไม่สร้างเงิน) + QC ก่อนปิดบิล — docs/REPAIR_R5_DESIGN.md · กฎ Q1–Q8, RQ-16…RQ-23
// หน้าตรวจแบบ A (เจ้าของเลือก): รายการจัดกลุ่ม 4 ปุ่มต่อข้อ · ข้อที่ไม่กด = ไม่ได้ตรวจ (ไม่ใช่ดี)
// + ผลกวดวิเคราะ (workflow C, RQ-24) · QC ไม่ผ่าน → งานต้องแก้ + ช่างแจ้ง "แก้แล้ว ส่ง QC" (workflow F, RQ-29/30)
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import PrintDoc from './PrintDoc.vue';
import DocLangToggle from './DocLangToggle.vue';
import { useDocLang } from '../utils/docLang';
import DocShare from './DocShare.vue';
import SendMenu from './SendMenu.vue';
import { dateTime, date, num, locName } from '../utils/format';
import { plateOf, carOf } from '../utils/repair';

// part: inspect = ใบตรวจรถ + ผลกวดวิเคราะ (ก่อนใบประเมิน) · qc = ตรวจก่อนปิดบิล (หลังใบประเมิน)
const props = defineProps({ job: { type: Object, required: true }, part: { type: String, required: true } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t, locale } = useI18n();

const INS = ['good', 'watch', 'critical', 'not_checked'];
const QC = ['pass', 'fail', 'na'];
const NA = ['not_requested', 'no_tool', 'cannot_access', 'not_fitted', 'no_time']; // W-2: เหตุผลที่ไม่ได้ตรวจ (ตรงกับ NA_REASONS ใน server)
const naItems = computed(() => NA.map((v) => ({ value: v, title: t(`ck.na.${v}`) })));
const ICON = { pass: 'mdi-check', fail: 'mdi-close', na: 'mdi-minus' }; // C109 สีไม่ใช่ทางเดียวที่บอกผล
const TONE = { good: 'success', watch: 'warning', critical: 'error', not_checked: 'neutral', pass: 'success', fail: 'error', na: 'neutral' };

const j = computed(() => props.job);
const open = computed(() => !['delivered', 'cancelled'].includes(j.value.repair_status));
const manage = app.can('jobs.manage');
const assigned = computed(() => j.value.technicians.some((x) => x.user_id === app.user.id));
const canInspect = computed(() => open.value && (manage || assigned.value));
// RQ-19: ผู้จัดการ/เจ้าของ หรือช่างที่ไม่ได้อยู่ในงาน (ค่าตั้ง qc_self_check เปิด = ช่างในงานตรวจเองได้) — server ตรวจซ้ำ
const canQc = computed(() => open.value && !!j.value.started_at && !j.value.closed_at
  && (app.can('jobs.approve') || (app.can('jobs.work') && (!assigned.value || app.settings?.qc_self_check))));
const qcSelfBlocked = computed(() => open.value && !!j.value.started_at && !j.value.closed_at && !app.can('jobs.approve') && assigned.value && !app.settings?.qc_self_check);

const checks = computed(() => j.value.checks || []);
const byKind = (kind) => checks.value.filter((c) => c.kind === kind);
const insDraft = computed(() => byKind('inspection').find((c) => c.status === 'draft'));
const insDone = computed(() => byKind('inspection').filter((c) => c.status === 'done').at(-1) || null);
const qcList = computed(() => byKind('qc'));
const qcDraft = computed(() => qcList.value.find((c) => c.status === 'draft'));
const qcLast = computed(() => qcList.value.filter((c) => c.status === 'done').at(-1) || null);
const qc = computed(() => j.value.qc || { required: false, state: 'none', round: 0 });

// ----- ผลกวดวิเคราะ (C) -----
const DG = ['watch', 'critical'];
const diagLines = computed(() => (j.value.estimate_lines || []).filter((l) => l.is_diagnosis));
const diagApproved = computed(() => diagLines.value.some((l) => l.status === 'approved'));
const dgList = computed(() => byKind('diagnosis'));
const dgDraft = computed(() => dgList.value.find((c) => c.status === 'draft'));
const dgDone = computed(() => dgList.value.filter((c) => c.status === 'done').at(-1) || null);
const showDiag = computed(() => diagLines.value.length > 0 || dgList.value.length > 0);
const canDiag = computed(() => canInspect.value && diagApproved.value && !j.value.closed_at);
const dg = ref({ show: false, id: null, findings: '', procedure: '', recommendation: '', root_cause: '', minutes: '', rows: [], remove: [] });
const dgCur = computed(() => dgList.value.find((c) => c.id === dg.value.id) || null);
function fillDg(c) {
  dg.value = {
    show: true, id: c.id, findings: c.findings || '', procedure: c.procedure || '', recommendation: c.recommendation || '', root_cause: c.root_cause || '', minutes: c.minutes_spent ? String(c.minutes_spent) : '', remove: [],
    rows: c.results.map((x) => ({ id: x.id, name: x.name, status: x.status || 'watch', note: x.note || '' })),
  };
}
async function openDiag() {
  if (dgDraft.value) return fillDg(dgDraft.value);
  const job = await run(() => api.post(`/jobs/${j.value.id}/checks`, { kind: 'diagnosis' }), false);
  const c = job && (job.checks || []).find((x) => x.kind === 'diagnosis' && x.status === 'draft');
  if (c) fillDg(c);
}
const addDgRow = () => dg.value.rows.push({ id: null, name: '', status: 'watch', note: '' });
function removeDgRow(i) {
  const [row] = dg.value.rows.splice(i, 1);
  if (row.id) dg.value.remove.push(row.id);
}
const dgValid = computed(() => /^\d{0,4}$/.test(dg.value.minutes) && dg.value.minutes !== '0' && dg.value.rows.every((x) => x.name.trim()));
const dgBody = () => ({
  findings: dg.value.findings, procedure: dg.value.procedure, recommendation: dg.value.recommendation, root_cause: dg.value.root_cause, minutes_spent: dg.value.minutes === '' ? null : Number(dg.value.minutes), remove: dg.value.remove,
  results: dg.value.rows.map((x) => ({ ...(x.id ? { id: x.id } : {}), name: x.name.trim(), status: x.status, note: x.note || null })),
});
async function saveDg(done) {
  const job = await run(() => (done ? api.post(`/job-checks/${dg.value.id}/finish`, dgBody()) : api.put(`/job-checks/${dg.value.id}`, dgBody())), done ? t('dg.doneOk') : t('ck.saved'));
  if (!job) return;
  if (done) { dg.value.show = false; return; }
  const c = (job.checks || []).find((x) => x.id === dg.value.id);
  if (c) fillDg(c);
}
const dgRecs = computed(() => (dgDone.value?.results || []).slice().sort((a, b) => (a.status === b.status ? a.sort - b.sort : a.status === 'critical' ? -1 : 1)));

// ----- QC ไม่ผ่าน → งานต้องแก้ (F) -----
const workLines = computed(() => (j.value.estimate_lines || []).filter((l) => l.status === 'approved' && !l.is_diagnosis));
const techs = computed(() => (j.value.technicians || []).map((x) => ({ id: x.user_id, name: x.user?.full_name || '–' })));
const lineName = (id) => (j.value.estimate_lines || []).find((l) => l.id === id)?.description || '';
const qcFails = computed(() => (qcLast.value?.results || []).filter((x) => x.status === 'fail'));
const reworkNamed = computed(() => [...new Set(qcFails.value.map((x) => x.assignee_id).filter(Boolean))]);
// RQ-30: ปุ่มของช่าง = แจ้งเท่านั้น · คนที่ถูกระบุ หรือช่างทุกคนในงานเมื่อไม่ได้ระบุ (server ตรวจซ้ำ)
const canRework = computed(() => open.value && qc.value.state === 'fail' && !qcLast.value?.rework_done_at
  && (app.can('jobs.approve') || (app.can('jobs.work') && (reworkNamed.value.length ? reworkNamed.value.includes(app.user.id) : assigned.value))));
// W-1: ช่างแจ้ง "ซ่อมแล้ว ส่ง QC" → ผู้จัดการได้รับแจ้ง (QC ไม่ผ่านใช้ปุ่ม "แก้แล้ว" เดิม)
const canSendQc = computed(() => open.value && !!j.value.started_at && !j.value.closed_at && !j.value.qc_requested_at && ['none', 'stale'].includes(qc.value.state)
  && qc.value.required && assigned.value && app.can('jobs.work') && !(j.value.test?.required && j.value.test.state !== 'pass')); // ต้องทดสอบผ่านก่อน (C84) → ทำที่หน้างานช่าง
const sendQc = () => run(() => api.post(`/jobs/${j.value.id}/qc-request`), t('ck.sentQc'));
const markFixed = () => run(() => api.post(`/job-checks/${qcLast.value.id}/rework-done`), t('ck.reworkOk'));

const counts = (c) => {
  const o = { good: 0, watch: 0, critical: 0, not_checked: 0, pass: 0, fail: 0, na: 0, open: 0 };
  for (const r of c?.results || []) o[r.status || 'open'] += 1;
  return o;
};
const findings = computed(() => (insDone.value?.results || []).filter((r) => ['critical', 'watch'].includes(r.status))
  .sort((a, b) => (a.status === b.status ? a.sort - b.sort : a.status === 'critical' ? -1 : 1)));
// รายการที่กวดแล้วตามผล (กดกล่องสรุปเพื่อดู) — ข้อที่ "ดี" ก็เก็บไว้ทุกข้อ
const insShow = ref('');
const qcShow = ref(false);
const insOlder = computed(() => byKind('inspection').filter((c) => c.status === 'done' && c.id !== insDone.value?.id).reverse());
const qcOlder = computed(() => qcList.value.filter((c) => c.status === 'done' && c.id !== qcLast.value?.id).reverse());
const grouped = (c, keep) => {
  const out = [];
  for (const r of (c?.results || []).filter(keep).slice().sort((a, b) => a.sort - b.sort)) {
    const name = r.group_name || '';
    let g = out.find((x) => x.name === name);
    if (!g) { g = { name, rows: [] }; out.push(g); }
    g.rows.push(r);
  }
  return out;
};
const insItems = computed(() => (insShow.value ? grouped(insDone.value, (r) => (r.status || 'not_checked') === insShow.value) : []));
const qcItems = computed(() => (qcShow.value ? grouped(qcLast.value, () => true) : []));
const naText = (r) => [r.status === 'not_checked' && r.na_reason ? t(`ck.na.${r.na_reason}`) : '', r.note].filter(Boolean).join(' · ');
const label = (r, loc = locale.value) => `${locName(r, loc)}${r.unit && r.value != null ? ` ${num(r.value)} ${r.unit}` : ''}`;

const busy = ref(false);
async function run(fn, okText) {
  busy.value = true;
  try { const job = await fn(); emit('changed', job); if (okText !== false) app.ok(okText); return job; } catch (e) { app.fail(e); return null; } finally { busy.value = false; }
}

// ----- หน้าต่างตรวจ (ใช้ทั้งใบตรวจรถและ QC) -----
const dlg = ref({ show: false, id: null, kind: 'inspection', rows: {}, odometer: '', note: '', filter: 'all', noteOpen: {} });
const cur = computed(() => checks.value.find((c) => c.id === dlg.value.id) || null);
function fill(c) {
  dlg.value = {
    show: true, id: c.id, kind: c.kind, filter: 'all', noteOpen: {},
    rows: Object.fromEntries(c.results.map((r) => [r.id, {
      status: r.status, value: r.value == null ? '' : String(r.value), note: r.note || '', na_reason: r.na_reason || null,
      estimate_line_id: r.estimate_line_id || null, assignee_id: r.assignee_id || null, action: r.action || '',
    }])),
    odometer: c.odometer != null ? String(c.odometer) : '', note: c.note || '',
  };
}
async function openCheck(kind) {
  const draft = kind === 'qc' ? qcDraft.value : insDraft.value;
  if (draft) return fill(draft);
  const job = await run(() => api.post(`/jobs/${j.value.id}/checks`, { kind }), false);
  const c = job && (job.checks || []).find((x) => x.kind === kind && x.status === 'draft');
  if (c) fill(c);
}
const groups = computed(() => {
  const out = [];
  for (const r of cur.value?.results || []) {
    const s = dlg.value.rows[r.id]?.status;
    if (dlg.value.filter === 'open' && !(s == null || s === 'not_checked')) continue;
    if (dlg.value.filter === 'found' && !['watch', 'critical', 'fail'].includes(s)) continue;
    let g = out.at(-1);
    if (!g || g.name !== (r.group_name || '')) out.push((g = { name: r.group_name || '', rows: [] }));
    g.rows.push(r);
  }
  return out;
});
const dlgCounts = computed(() => {
  const rows = Object.values(dlg.value.rows);
  return {
    all: rows.length,
    open: rows.filter((x) => x.status == null || x.status === 'not_checked').length,
    found: rows.filter((x) => ['watch', 'critical', 'fail'].includes(x.status)).length,
  };
});
const valueOk = (v) => v === '' || /^\d{1,10}(\.\d{1,2})?$/.test(v);
const dlgValid = computed(() => Object.values(dlg.value.rows).every((x) => valueOk(x.value)) && /^\d{0,7}$/.test(dlg.value.odometer));
// C109 ข้อบังคับต้องตอบ · ข้อไม่บังคับเว้นได้ · N/A ของข้อบังคับต้องมีหมายเหตุ (server ตรวจซ้ำ)
const reqOf = (id) => (cur.value?.results || []).find((r) => r.id === Number(id))?.is_required !== false;
const qcUnanswered = computed(() => (dlg.value.kind === 'qc' ? Object.entries(dlg.value.rows).filter(([id, x]) => x.status == null && reqOf(id)).length : 0));
const qcNaNoReason = computed(() => (dlg.value.kind === 'qc' ? Object.entries(dlg.value.rows).filter(([id, x]) => x.status === 'na' && reqOf(id) && !x.note?.trim()).length : 0));
// ข้อที่ไม่ผ่านต้องมีหมายเหตุหรือวิธีแก้ (server ตรวจซ้ำ: QC_REASON_REQUIRED)
const qcNoReason = computed(() => (dlg.value.kind === 'qc' ? Object.values(dlg.value.rows).filter((x) => x.status === 'fail' && !x.note?.trim() && !x.action?.trim()).length : 0));
const naBlank = computed(() => (dlg.value.kind === 'inspection' ? Object.values(dlg.value.rows).filter((x) => (x.status == null || x.status === 'not_checked') && !x.na_reason && !x.note?.trim()).length : 0));
const naAsk = ref({ show: false, reason: null });
const dlgResult = computed(() => (Object.values(dlg.value.rows).some((x) => x.status === 'fail') ? 'fail' : 'pass'));
function body() {
  const d = dlg.value;
  return {
    odometer: d.odometer === '' ? null : Number(d.odometer), note: d.note || null,
    results: (cur.value?.results || []).map((r) => {
      const x = d.rows[r.id];
      const rework = d.kind === 'qc' && x.status === 'fail'
        ? { estimate_line_id: x.estimate_line_id || null, assignee_id: x.assignee_id || null, action: x.action || null } : {};
      return { id: r.id, status: x.status ?? null, value: r.unit ? (x.value === '' ? null : x.value) : undefined, note: x.note || null, ...(d.kind === 'inspection' && x.status === 'not_checked' ? { na_reason: x.na_reason || null } : {}), ...rework };
    }),
  };
}
// กดข้อเดิมซ้ำ = ยกเลิกคำตอบ (ข้อไม่บังคับกลับเป็นไม่ตอบได้)
function setStatus(r, st) { const row = dlg.value.rows[r.id]; row.status = row.status === st && dlg.value.kind === 'qc' ? null : st; }
const saveDraft = () => run(() => api.put(`/job-checks/${dlg.value.id}`, body()), t('ck.saved'));
async function finish() {
  const kind = dlg.value.kind;
  // ข้อที่ไม่ได้ตรวจต้องมีเหตุผล: เลือกครั้งเดียวใช้กับทุกข้อที่เหลือ (server ตรวจซ้ำ: NA_REASON_REQUIRED)
  if (kind === 'inspection' && naBlank.value && !naAsk.value.show) { naAsk.value = { show: true, reason: null }; return; }
  const job = await run(() => api.post(`/job-checks/${dlg.value.id}/finish`, { ...body(), ...(naAsk.value.show ? { na_reason: naAsk.value.reason } : {}) }), false);
  if (!job) return;
  naAsk.value.show = false;
  dlg.value.show = false;
  if (kind === 'qc') { if (job.qc?.state === 'pass') app.ok(t('ck.qcPassed')); else app.warn(t('ck.qcFailed')); } else app.ok(t('ck.insDone'));
}
const uploading = ref(null);
async function photo(r, e) {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  uploading.value = r.id;
  try { emit('changed', await api.upload(`/job-check-results/${r.id}/photo`, f)); } catch (err) { app.fail(err); } finally { uploading.value = null; }
}
const toEstimate = (r) => run(() => api.post(`/job-check-results/${r.id}/estimate`), t('ck.addedToEstimate', { n: locName(r, locale.value) }));
const prevOf = (r) => {
  // QC รอบก่อน: ข้อที่คัดลอกมา (ผ่าน/ไม่เกี่ยว) หรือผลรอบก่อนของข้อเดียวกัน
  const prev = qcList.value.filter((c) => c.status === 'done' && c.round < (cur.value?.round || 0)).at(-1);
  return prev?.results.find((x) => x.item_id && x.item_id === r.item_id) || null;
};

// ----- พิมพ์ A4 + WhatsApp (RQ-23) -----
const printDoc = ref(null);
const { docLang, docPick, dt } = useDocLang(); // ภาษาเอกสาร (กฎ D53)
let lastPrint = null; // เปลี่ยนภาษาในหน้าต่างพิมพ์ → สร้างเอกสารใหม่
watch(docLang, () => { if (printDoc.value && lastPrint) lastPrint(); });
const doPrint = () => window.print();
function openPrintDiag(c) {
  lastPrint = () => openPrintDiag(c);
  printDoc.value = {
    title: dt('dg.title'), number: j.value.number,
    party: { label: dt('doc.signCustomer'), name: j.value.customer?.name, lines: [j.value.customer?.phone, [plateOf(j.value), carOf(j.value.vehicle)].filter(Boolean).join(' · ')] },
    meta: [[dt('c.date'), dateTime(c.done_at || c.updated_at)], [dt('ck.inspector'), c.inspector?.full_name || '']],
    columns: [{ key: 'status', title: dt('ck.result') }, { key: 'item', title: dt('dg.recItem') }, { key: 'note', title: dt('c.note') }],
    rows: c.results.map((r) => ({ status: dt(`ck.st.${r.status}`), item: r.name, note: r.note || '' })),
    note: [`${dt('dg.findings')}: ${c.findings || ''}`, c.root_cause ? `${dt('dg.rootCause')}: ${c.root_cause}` : '', c.procedure ? `${dt('dg.procedure')}: ${c.procedure}` : '', c.recommendation ? `${dt('dg.recommendation')}: ${c.recommendation}` : ''].filter(Boolean).join('\n'),
    signatures: [dt('ck.inspector'), dt('doc.signCustomer')],
  };
}
function sendDiagWhatsApp() {
  const c = dgDone.value;
  const rows = dgRecs.value.map((r) => `• ${t(`ck.st.${r.status}`)}: ${r.name}${r.note ? ` — ${r.note}` : ''}`);
  const text = [app.settings?.shop_name || '', t('dg.waGreeting', { no: j.value.number, car: [plateOf(j.value), carOf(j.value.vehicle)].filter(Boolean).join(' ') }), '',
    `${t('dg.findings')}: ${c.findings || ''}`, ...(c.root_cause ? [`${t('dg.rootCause')}: ${c.root_cause}`] : []), ...(c.recommendation ? [`${t('dg.recommendation')}: ${c.recommendation}`] : []), ...(rows.length ? ['', ...rows] : []), '', t('dg.waEnd')].join('\n');
  window.open(`https://wa.me/${waPhone.value}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
/** เมนู ສົ່ງ / ພິມ ของใบตรวจ/ผลกวดวิเคราะที่เสร็จแล้ว: ดู/พิมพ์ + WhatsApp */
const sendItems = (c, wa) => [
  { icon: 'mdi-printer-outline', title: t('ck.viewPrint'), onClick: () => openPrint(c) },
  { icon: 'mdi-whatsapp', title: t('est.whatsapp'), subtitle: waPhone.value ? '' : t('est.noPhone'), disabled: !waPhone.value, onClick: wa },
];
function openPrint(c) {
  lastPrint = () => openPrint(c);
  if (c.kind === 'diagnosis') return openPrintDiag(c);
  const k = counts(c);
  const isQc = c.kind === 'qc';
  printDoc.value = {
    title: isQc ? dt('ck.qcTitle', { n: c.round }) : dt('ck.insTitle'), number: j.value.number,
    party: { label: dt('doc.signCustomer'), name: j.value.customer?.name, lines: [j.value.customer?.phone, [plateOf(j.value), carOf(j.value.vehicle)].filter(Boolean).join(' · ')] },
    meta: [
      [dt('c.date'), dateTime(c.done_at || c.updated_at)], [dt('ck.inspector'), c.inspector?.full_name || ''],
      [dt('ck.odometer'), c.odometer != null ? `${num(c.odometer)} km` : (j.value.odometer_in != null ? `${num(j.value.odometer_in)} km` : '')],
      [dt('ck.summary'), isQc ? `${dt('ck.st.pass')} ${k.pass} · ${dt('ck.st.fail')} ${k.fail} · ${dt('ck.st.na')} ${k.na}` : INS.map((s) => `${dt(`ck.st.${s}`)} ${k[s]}`).join(' · ')],
    ],
    columns: [{ key: 'group', title: dt('ck.group') }, { key: 'item', title: dt('c.item') }, { key: 'status', title: dt('ck.result') }, { key: 'note', title: dt('c.note') }],
    rows: c.results.map((r) => ({
      group: r.group_name || '', item: label(r, docLang.value), status: r.status ? dt(`ck.st.${r.status}`) : '–',
      note: [r.status === 'not_checked' && r.na_reason ? dt(`ck.na.${r.na_reason}`) : '', r.note, r.status === 'fail' && r.action ? `${dt('ck.action')}: ${r.action}` : '', r.status === 'fail' && r.assignee ? r.assignee.full_name : ''].filter(Boolean).join(' · '),
    })),
    note: [isQc ? (c.result === 'pass' ? dt('ck.qcPassNote') : dt('ck.qcFailNote')) : dt('ck.printFree'), c.note || ''].filter(Boolean).join('\n'),
    signatures: [dt('ck.inspector'), dt('doc.signCustomer')],
  };
}
const waPhone = computed(() => {
  let p = String(j.value.customer?.phone || '').replace(/\D/g, '');
  if (p.startsWith('0')) p = `856${p.slice(1)}`;
  return p;
});
function sendWhatsApp() {
  const c = insDone.value;
  const k = counts(c);
  const rows = findings.value.map((r) => `• ${t(`ck.st.${r.status}`)}: ${label(r)}${r.note ? ` — ${r.note}` : ''}`);
  const goods = (c.results || []).filter((r) => r.status === 'good').sort((a, b) => a.sort - b.sort).map((r) => `✓ ${label(r)}`);
  const text = [app.settings?.shop_name || '', t('ck.waGreeting', { no: j.value.number, car: [plateOf(j.value), carOf(j.value.vehicle)].filter(Boolean).join(' ') }), '',
    INS.map((s) => `${t(`ck.st.${s}`)} ${k[s]}`).join(' · '), ...(rows.length ? ['', ...rows] : ['', t('ck.waNoFinding')]),
    ...(goods.length ? ['', `${t('ck.waGood')}:`, ...goods] : []), '', t('ck.waEnd')].join('\n');
  window.open(`https://wa.me/${waPhone.value}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

const qcText = computed(() => {
  const s = qc.value.state;
  if (s === 'none') return qc.value.required ? t('ck.qcNone') : t('ck.qcOptional');
  return t(`ck.qcState.${s}`, { n: qc.value.round });
});
const qcTone = computed(() => ({ pass: 'success', fail: qcLast.value?.rework_done_at ? 'info' : 'error', stale: 'warning', draft: 'primary', none: qc.value.required ? 'warning' : 'neutral' }[qc.value.state] || 'neutral'));
const showQc = computed(() => !!j.value.started_at || qcList.value.length);
defineExpose({ openCheck }); // ปุ่มหลักหน้างานช่าง
</script>

<template>
  <!-- contents: ส่วนที่ซ่อนอยู่ไม่ทิ้งช่องว่างในคอลัมน์ -->
  <div class="parts">
    <!-- ผลกวดวิเคราะ (เก็บเงิน · workflow C) -->
    <section v-if="part === 'inspect' && showDiag" class="card card-pad">
      <div class="sec-head d-flex align-center ga-2 mb-2 flex-wrap">
        <div class="section-title mb-0"><v-icon icon="mdi-stethoscope" size="18" class="muted" /> {{ $t('dg.title') }}</div>
        <span v-if="dgDraft" class="chip tone-primary">{{ $t('ck.draft') }}</span>
        <span v-else-if="dgDone" class="small muted">{{ $t('ck.doneAt', { d: dateTime(dgDone.done_at), n: dgDone.inspector?.full_name || '–' }) }}</span>
        <span v-else-if="!diagApproved" class="chip tone-warning">{{ $t('dg.waitApproval') }}</span>
        <v-spacer />
        <template v-if="dgDone && !dgDraft">
          <SendMenu size="small" testid="dg-send" :items="sendItems(dgDone, sendDiagWhatsApp)" />
        </template>
        <v-btn v-if="canDiag && dgDraft" variant="flat" color="primary" size="small" prepend-icon="mdi-pencil-outline" :loading="busy" @click="openDiag">{{ $t('ck.continue') }}</v-btn>
        <v-btn v-else-if="canDiag && !dgDone" variant="flat" color="primary" size="small" prepend-icon="mdi-stethoscope" :loading="busy" @click="openDiag">{{ $t('dg.start') }}</v-btn>
      </div>
      <div v-if="!dgDone && !dgDraft" class="small muted">{{ diagApproved ? $t('dg.empty') : $t('dg.needApproval') }}</div>
      <template v-if="dgDone">
        <div class="lbl">{{ $t('dg.findings') }}</div>
        <div class="txt-block">{{ dgDone.findings }}</div>
        <template v-if="dgDone.root_cause"><div class="lbl mt-2">{{ $t('dg.rootCause') }}</div><div class="txt-block">{{ dgDone.root_cause }}</div></template>
        <template v-if="dgDone.procedure"><div class="lbl mt-2">{{ $t('dg.procedure') }}</div><div class="txt-block">{{ dgDone.procedure }}</div></template>
        <template v-if="dgDone.recommendation"><div class="lbl mt-2">{{ $t('dg.recommendation') }}</div><div class="txt-block">{{ dgDone.recommendation }}</div></template>
        <div v-if="dgDone.minutes_spent" class="small muted mt-2"><v-icon icon="mdi-timer-outline" size="14" /> {{ $t('dg.minutesSpent') }}: {{ $t('est.minutesShort', { n: num(dgDone.minutes_spent) }) }}</div>
        <div v-if="dgRecs.length" class="mt-3">
          <div class="lbl">{{ $t('dg.recItems') }}</div>
          <div v-for="r in dgRecs" :key="r.id" class="f-row">
            <span class="chip" :class="`tone-${TONE[r.status]}`">{{ $t(`ck.st.${r.status}`) }}</span>
            <div class="min0 flex-grow-1">
              <div class="font-weight-medium">{{ r.name }}</div>
              <div v-if="r.note" class="small muted">{{ r.note }}</div>
            </div>
            <span v-if="r.estimate_line" class="small text-success nowrap"><v-icon icon="mdi-check" size="14" /> {{ $t('ck.inEstimate') }}</span>
            <v-btn v-else-if="manage && open && !j.closed_at" variant="text" size="small" color="primary" prepend-icon="mdi-plus" :loading="busy" @click="toEstimate(r)">{{ $t('dg.toQuote') }}</v-btn>
          </div>
        </div>
      </template>
    </section>

    <!-- ใบตรวจรถ (ฟรี) -->
    <!-- ใบตรวจรถฟรี: สวิตช์ inspection (C64) ปิด = ซ่อน เว้นงานที่มีใบตรวจอยู่แล้ว -->
    <section v-if="part === 'inspect' && (app.feat('inspection') || insDraft || insDone)" class="card card-pad">
      <div class="sec-head d-flex align-center ga-2 mb-2 flex-wrap">
        <div class="section-title mb-0"><v-icon icon="mdi-clipboard-check-outline" size="18" class="muted" /> {{ $t('ck.insTitle') }}</div>
        <span v-if="insDraft" class="chip tone-primary">{{ $t('ck.draft') }}</span>
        <span v-else-if="insDone" class="small muted">{{ $t('ck.doneAt', { d: dateTime(insDone.done_at), n: insDone.inspector?.full_name || '–' }) }}</span>
        <v-spacer />
        <template v-if="insDone && !insDraft">
          <SendMenu size="small" testid="ins-send" :items="sendItems(insDone, sendWhatsApp)" />
        </template>
        <v-btn v-if="canInspect && insDraft" variant="tonal" color="primary" size="small" prepend-icon="mdi-pencil-outline" :loading="busy" @click="openCheck('inspection')">{{ $t('ck.continue') }}</v-btn>
        <v-btn v-else-if="canInspect && !insDone" variant="tonal" color="primary" size="small" prepend-icon="mdi-clipboard-plus-outline" :loading="busy" @click="openCheck('inspection')">{{ $t('ck.startIns') }}</v-btn>
        <v-btn v-else-if="canInspect && !j.closed_at" variant="text" size="small" prepend-icon="mdi-refresh" :loading="busy" @click="openCheck('inspection')">{{ $t('ck.again') }}</v-btn>
      </div>
      <div v-if="!insDone && !insDraft" class="small muted">{{ $t('ck.insEmpty') }}</div>
      <template v-if="insDone">
        <div class="sum4">
          <button
            v-for="s in INS" :key="s" type="button" class="s4" :class="[`tone-${TONE[s]}`, { on: insShow === s }]"
            :disabled="!counts(insDone)[s]" :aria-pressed="insShow === s" :title="$t('ck.showItems')" @click="insShow = insShow === s ? '' : s"
          ><b class="tn">{{ counts(insDone)[s] }}</b><span>{{ $t(`ck.st.${s}`) }} <v-icon v-if="counts(insDone)[s]" :icon="insShow === s ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="14" /></span></button>
        </div>
        <div v-if="insShow" class="items mt-2">
          <div class="lbl">{{ $t('ck.itemsOf', { s: $t(`ck.st.${insShow}`), n: counts(insDone)[insShow] }) }}</div>
          <div v-for="g in insItems" :key="g.name">
            <div v-if="g.name" class="grp">{{ g.name }}</div>
            <div v-for="r in g.rows" :key="r.id" class="ir">
              <v-icon :icon="insShow === 'good' ? 'mdi-check' : insShow === 'not_checked' ? 'mdi-minus' : 'mdi-alert-circle-outline'" size="16" :class="TONE[insShow] === 'neutral' ? 'muted' : `text-${TONE[insShow]}`" />
              <span class="min0">{{ label(r) }}<span v-if="naText(r)" class="small muted"> — {{ naText(r) }}</span></span>
            </div>
          </div>
        </div>
        <div v-if="findings.length" class="mt-3">
          <div class="lbl">{{ $t('ck.findings') }}</div>
          <div v-for="r in findings" :key="r.id" class="f-row">
            <span class="chip" :class="`tone-${TONE[r.status]}`">{{ $t(`ck.st.${r.status}`) }}</span>
            <div class="min0 flex-grow-1">
              <div class="font-weight-medium">{{ label(r) }}</div>
              <div v-if="r.note" class="small muted">{{ r.note }}</div>
            </div>
            <a v-if="r.photo_path" :href="r.photo_path" target="_blank" rel="noopener" class="small"><v-icon icon="mdi-image-outline" size="16" /></a>
            <span v-if="r.estimate_line" class="small text-success nowrap"><v-icon icon="mdi-check" size="14" /> {{ $t('ck.inEstimate') }}</span>
            <v-btn v-else-if="manage && open && !j.closed_at" variant="text" size="small" color="primary" prepend-icon="mdi-plus" :loading="busy" @click="toEstimate(r)">{{ $t('ck.toEstimate') }}</v-btn>
          </div>
        </div>
        <div v-else class="small text-success mt-3 d-flex align-center ga-1 flex-wrap">
          <v-icon icon="mdi-check-circle-outline" size="16" /> {{ $t('ck.noFinding') }}
          <v-btn v-if="counts(insDone).good && insShow !== 'good'" variant="text" size="small" color="primary" @click="insShow = 'good'">{{ $t('ck.seeChecked', { n: counts(insDone).good }) }}</v-btn>
        </div>
        <v-menu v-if="insOlder.length">
          <template #activator="{ props: mp }">
            <v-btn v-bind="mp" variant="text" size="small" class="mt-2" prepend-icon="mdi-history" append-icon="mdi-chevron-down">{{ $t('ck.olderRounds') }} ({{ insOlder.length }})</v-btn>
          </template>
          <v-list density="compact">
            <v-list-item v-for="c in insOlder" :key="c.id" prepend-icon="mdi-printer-outline" @click="openPrint(c)">
              <v-list-item-title>{{ dateTime(c.done_at) }} · {{ c.inspector?.full_name || '–' }}</v-list-item-title>
              <v-list-item-subtitle>{{ INS.map((s) => `${$t(`ck.st.${s}`)} ${counts(c)[s]}`).join(' · ') }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </v-menu>
      </template>
    </section>

    <!-- QC ก่อนปิดบิล -->
    <section v-if="part === 'qc' && showQc" class="card card-pad">
      <div class="sec-head d-flex align-center ga-2 mb-2 flex-wrap">
        <div class="section-title mb-0"><v-icon icon="mdi-shield-check-outline" size="18" class="muted" /> {{ $t('ck.qc') }}</div>
        <span class="chip" :class="`tone-${qcTone}`">{{ qcText }}</span>
        <v-spacer />
        <v-btn v-if="qcLast" variant="text" size="small" prepend-icon="mdi-printer-outline" @click="openPrint(qcLast)">{{ $t('ck.viewPrint') }}</v-btn>
        <v-btn
          v-if="canQc && qc.state !== 'pass'" variant="flat" color="primary" size="small" prepend-icon="mdi-shield-check-outline" :loading="busy"
          @click="openCheck('qc')"
        >{{ qcDraft ? $t('ck.continue') : $t('ck.startQc', { n: qc.round + 1 }) }}</v-btn>
      </div>
      <div v-if="j.qc_requested_at && !['pass', 'fail'].includes(qc.state) && !j.closed_at" class="small text-info mb-1"><v-icon icon="mdi-send-check-outline" size="16" /> {{ $t('ck.qcRequested', { d: dateTime(j.qc_requested_at) }) }}</div>
      <v-btn v-if="canSendQc" variant="flat" color="primary" prepend-icon="mdi-send-check-outline" min-height="40" class="mb-2" :loading="busy" data-testid="send-qc" @click="sendQc">{{ $t('ck.sendQc') }}</v-btn>
      <div v-if="qcSelfBlocked && qc.state !== 'pass'" class="small muted">{{ $t('ck.qcSelfHint') }}</div>
      <template v-if="qcLast">
        <div class="small muted">
          {{ $t('ck.qcRound', { n: qcLast.round }) }} · {{ $t('ck.st.pass') }} {{ counts(qcLast).pass }} · {{ $t('ck.st.fail') }} {{ counts(qcLast).fail }} · {{ $t('ck.st.na') }} {{ counts(qcLast).na }}
          · {{ qcLast.inspector?.full_name || '–' }} · {{ dateTime(qcLast.done_at) }}
          <v-btn variant="text" size="small" color="primary" :aria-expanded="String(qcShow)" :append-icon="qcShow ? 'mdi-chevron-up' : 'mdi-chevron-down'" @click="qcShow = !qcShow">{{ $t('ck.seeAll', { n: qcLast.results?.length || 0 }) }}</v-btn>
        </div>
        <div v-if="qcShow" class="items mt-2">
          <div v-for="g in qcItems" :key="g.name">
            <div v-if="g.name" class="grp">{{ g.name }}</div>
            <div v-for="r in g.rows" :key="r.id" class="ir">
              <span class="chip sm" :class="`tone-${TONE[r.status || 'na']}`">{{ $t(`ck.st.${r.status || 'na'}`) }}</span>
              <span class="min0">{{ locName(r, locale) }}<span v-if="r.note" class="small muted"> — {{ r.note }}</span></span>
            </div>
          </div>
        </div>
        <v-menu v-if="qcOlder.length">
          <template #activator="{ props: mp }">
            <v-btn v-bind="mp" variant="text" size="small" class="mt-2" prepend-icon="mdi-history" append-icon="mdi-chevron-down">{{ $t('ck.olderRounds') }} ({{ qcOlder.length }})</v-btn>
          </template>
          <v-list density="compact">
            <v-list-item v-for="c in qcOlder" :key="c.id" prepend-icon="mdi-printer-outline" @click="openPrint(c)">
              <v-list-item-title>{{ $t('ck.qcRound', { n: c.round }) }} · {{ dateTime(c.done_at) }}</v-list-item-title>
              <v-list-item-subtitle>{{ $t('ck.st.pass') }} {{ counts(c).pass }} · {{ $t('ck.st.fail') }} {{ counts(c).fail }} · {{ $t('ck.st.na') }} {{ counts(c).na }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </v-menu>
        <div v-if="qc.state === 'fail' && qcFails.length" class="lbl mt-3">{{ $t('ck.reworkTitle') }}</div>
        <div v-for="r in qcFails" :key="r.id" class="f-row">
          <span class="chip tone-error">{{ $t('ck.st.fail') }}</span>
          <div class="min0 flex-grow-1">
            <div class="font-weight-medium">{{ locName(r, locale) }}</div>
            <div v-if="r.note" class="small muted">{{ r.note }}</div>
            <div v-if="r.action || r.estimate_line_id || r.assignee_id" class="small">
              <template v-if="r.action">{{ $t('ck.action') }}: {{ r.action }}</template>
              <template v-if="r.estimate_line_id"><template v-if="r.action"> · </template>{{ lineName(r.estimate_line_id) }}</template>
            </div>
          </div>
          <span class="small nowrap" :class="r.assignee_id === app.user.id ? 'text-primary font-weight-medium' : 'muted'"><v-icon icon="mdi-account-wrench-outline" size="14" /> {{ r.assignee?.full_name || $t('ck.allTechs') }}</span>
        </div>
        <div v-if="qc.state === 'fail'" class="d-flex align-center ga-2 flex-wrap mt-3">
          <span v-if="qcLast.rework_done_at" class="small text-info"><v-icon icon="mdi-check-circle-outline" size="16" /> {{ $t('ck.reworkDone', { n: qcLast.rework_user?.full_name || '–', d: dateTime(qcLast.rework_done_at) }) }}</span>
          <span v-else class="small muted">{{ $t('ck.reworkWait') }}</span>
          <v-spacer />
          <v-btn v-if="canRework" variant="flat" color="primary" size="small" prepend-icon="mdi-send-check-outline" :loading="busy" @click="markFixed">{{ $t('ck.reworkBtn') }}</v-btn>
        </div>
      </template>
      <div v-if="qc.state === 'stale'" class="small text-warning mt-2">{{ $t('ck.staleHint') }}</div>
    </section>

    <!-- เหตุผลของข้อที่ไม่ได้ตรวจ: เลือกครั้งเดียวใช้กับทุกข้อที่เหลือ (WD-3) -->
    <v-dialog v-model="naAsk.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5 text-wrap">{{ $t('ck.naTitle', { n: naBlank }) }}</v-card-title>
        <v-card-text class="px-5">
          <div class="small muted mb-2">{{ $t('ck.naHint') }}</div>
          <v-radio-group v-model="naAsk.reason" hide-details><v-radio v-for="x in naItems" :key="x.value" :value="x.value" :label="x.title" /></v-radio-group>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="naAsk.show = false">{{ $t('ck.naBack') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!naAsk.reason" :loading="busy" @click="finish">{{ $t('ck.finishIns') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- หน้าต่างตรวจ (แบบ A) -->
    <v-dialog v-model="dlg.show" max-width="820" persistent scrollable>
      <v-card v-if="dlg.show && cur">
        <v-card-title class="pt-4 px-5 d-flex align-center ga-2 flex-wrap text-wrap">
          <span class="text-subtitle-1 font-weight-bold">{{ dlg.kind === 'qc' ? $t('ck.qcTitle', { n: cur.round }) : $t('ck.insTitle') }} · {{ j.number }} · {{ plateOf(j) }}</span>
          <v-spacer />
          <span class="small muted">{{ $t('ck.progress', { a: dlgCounts.all - dlgCounts.open, b: dlgCounts.all }) }}</span>
        </v-card-title>
        <div class="px-5 pb-2 d-flex ga-2 flex-wrap align-center">
          <v-btn-toggle v-model="dlg.filter" mandatory density="compact" variant="outlined" divided color="primary">
            <v-btn value="all" size="small">{{ $t('c.all') }} {{ dlgCounts.all }}</v-btn>
            <v-btn value="open" size="small">{{ dlg.kind === 'qc' ? $t('ck.unanswered') : $t('ck.st.not_checked') }} {{ dlgCounts.open }}</v-btn>
            <v-btn value="found" size="small">{{ $t('ck.found') }} {{ dlgCounts.found }}</v-btn>
          </v-btn-toggle>
          <v-spacer />
          <v-text-field
            v-model="dlg.odometer" :label="$t('ck.odometer')" suffix="km" inputmode="numeric" density="compact" hide-details style="max-width: 180px"
            @update:model-value="(v) => (dlg.odometer = String(v || '').replace(/\D/g, '').slice(0, 7))"
          />
        </div>
        <v-divider />
        <v-card-text class="px-5 py-2">
          <div v-if="!groups.length" class="small muted pa-4 text-center">{{ $t('ck.filterEmpty') }}</div>
          <div v-for="g in groups" :key="g.name">
            <div class="grp">{{ g.name }}</div>
            <div v-for="r in g.rows" :key="r.id" class="it">
              <div class="min0">
                <div class="font-weight-medium">{{ locName(r, locale) }}<span v-if="dlg.kind === 'qc' && r.is_required === false" class="chip-opt">{{ $t('ck.optional') }}</span></div>
                <div v-if="dlg.kind === 'qc' && r.copied" class="small muted">{{ $t('ck.copied') }}</div>
                <div v-else-if="dlg.kind === 'qc' && prevOf(r)?.status === 'fail'" class="small text-error">{{ $t('ck.prevFail') }}<template v-if="prevOf(r).note"> — {{ prevOf(r).note }}</template></div>
              </div>
              <div class="seg" role="group" :aria-label="locName(r, locale)">
                <button
                  v-for="s in (dlg.kind === 'qc' ? QC : INS)" :key="s" type="button" :class="[`s-${TONE[s]}`, { on: dlg.rows[r.id].status === s }]"
                  :aria-pressed="String(dlg.rows[r.id].status === s)" @click="setStatus(r, s)"
                ><v-icon v-if="ICON[s]" :icon="ICON[s]" size="16" class="mr-1" />{{ $t(`ck.st.${s}`) }}</button>
              </div>
              <v-text-field
                v-if="r.unit" v-model="dlg.rows[r.id].value" :suffix="r.unit" placeholder="0" inputmode="decimal" density="compact" hide-details class="val"
                :error="!valueOk(dlg.rows[r.id].value)" :aria-label="`${locName(r, locale)} (${r.unit})`"
              />
              <span v-else class="val" />
              <div class="acts">
                <v-btn icon size="small" variant="text" :color="dlg.rows[r.id].note ? 'primary' : undefined" :aria-label="$t('c.note')" @click="dlg.noteOpen[r.id] = !dlg.noteOpen[r.id]"><v-icon icon="mdi-note-text-outline" /></v-btn>
                <v-btn icon size="small" variant="text" tag="label" :color="r.photo_path ? 'primary' : undefined" :loading="uploading === r.id" :title="$t('job.addPhoto')">
                  <v-icon :icon="r.photo_path ? 'mdi-image-check-outline' : 'mdi-camera-outline'" /><span class="vh">{{ $t('job.addPhoto') }}</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden @change="photo(r, $event)">
                </v-btn>
              </div>
              <v-text-field
                v-if="dlg.noteOpen[r.id] || dlg.rows[r.id].note || (dlg.kind === 'qc' && (dlg.rows[r.id].status === 'fail' || (dlg.rows[r.id].status === 'na' && r.is_required !== false)))"
                v-model="dlg.rows[r.id].note" :placeholder="dlg.kind === 'qc' && dlg.rows[r.id].status === 'na' ? $t('ck.naWhy') : (dlg.kind === 'qc' && dlg.rows[r.id].status === 'fail' ? $t('ck.failWhy') : $t('c.note'))"
                density="compact" hide-details maxlength="255" class="note"
                :error="dlg.kind === 'qc' && ['fail', 'na'].includes(dlg.rows[r.id].status) && r.is_required !== false && !dlg.rows[r.id].note?.trim() && !(dlg.rows[r.id].status === 'fail' && dlg.rows[r.id].action?.trim())"
              />
              <v-select
                v-if="dlg.kind === 'inspection' && dlg.rows[r.id].status === 'not_checked'" v-model="dlg.rows[r.id].na_reason" :items="naItems" :label="$t('ck.naReason')"
                density="compact" hide-details clearable class="note"
              />
              <div v-if="dlg.kind === 'qc' && dlg.rows[r.id].status === 'fail'" class="rework">
                <v-select
                  v-model="dlg.rows[r.id].estimate_line_id" :items="workLines" item-title="description" item-value="id" :label="$t('ck.reworkLine')"
                  density="compact" hide-details clearable :no-data-text="$t('c.empty')"
                />
                <v-select
                  v-model="dlg.rows[r.id].assignee_id" :items="techs" item-title="name" item-value="id" :label="$t('ck.reworkTech')" :placeholder="$t('ck.allTechs')"
                  persistent-placeholder density="compact" hide-details clearable
                />
                <v-text-field v-model="dlg.rows[r.id].action" :label="$t('ck.action')" density="compact" hide-details maxlength="255" class="span-all" />
              </div>
            </div>
          </div>
          <v-text-field v-model="dlg.note" :label="$t('ck.overallNote')" density="compact" hide-details maxlength="500" class="mt-4" />
        </v-card-text>
        <v-divider />
        <v-card-actions class="px-5 py-3 ga-2 flex-wrap">
          <span v-if="dlg.kind === 'inspection'" class="small muted">{{ $t('ck.unpressedHint') }}</span>
          <span v-else-if="qcUnanswered" class="small text-warning">{{ $t('ck.qcAnswerAll', { n: qcUnanswered }) }}</span>
          <span v-else-if="qcNoReason" class="small text-warning" data-testid="qc-reason">{{ $t('ck.qcReason', { n: qcNoReason }) }}</span>
          <span v-else-if="qcNaNoReason" class="small text-warning" data-testid="qc-na-reason">{{ $t('ck.qcNaReason', { n: qcNaNoReason }) }}</span>
          <span v-else class="small" :class="dlgResult === 'pass' ? 'text-success' : 'text-error'">{{ dlgResult === 'pass' ? $t('ck.willPass') : $t('ck.willFail') }}</span>
          <v-spacer />
          <v-btn variant="text" @click="dlg.show = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="outlined" :loading="busy" :disabled="!dlgValid" @click="saveDraft">{{ $t('ck.saveDraft') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!dlgValid || qcUnanswered > 0 || qcNoReason > 0 || qcNaNoReason > 0" @click="finish">{{ dlg.kind === 'qc' ? $t('ck.saveQc') : $t('ck.finishIns') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- หน้าต่างผลกวดวิเคราะ -->
    <v-dialog v-model="dg.show" max-width="720" persistent scrollable>
      <v-card v-if="dg.show && dgCur">
        <v-card-title class="pt-4 px-5 text-wrap"><span class="text-subtitle-1 font-weight-bold">{{ $t('dg.title') }} · {{ j.number }} · {{ plateOf(j) }}</span></v-card-title>
        <v-divider />
        <v-card-text class="px-5 py-3 d-flex flex-column ga-3">
          <div v-if="diagLines.length" class="small muted">
            <div v-for="l in diagLines.filter((x) => x.status === 'approved')" :key="l.id">{{ l.description }}<template v-if="l.scope"> — {{ l.scope }}</template></div>
          </div>
          <v-textarea v-model="dg.findings" :label="`${$t('dg.findings')} *`" rows="3" auto-grow maxlength="5000" hide-details="auto" />
          <v-textarea v-model="dg.root_cause" :label="$t('dg.rootCause')" rows="2" auto-grow maxlength="5000" hide-details="auto" />
          <v-text-field
            v-model="dg.minutes" :label="$t('dg.minutesSpent')" :suffix="$t('dg.min')" inputmode="numeric" hide-details style="max-width: 240px"
            @update:model-value="(v) => (dg.minutes = String(v || '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 4))"
          />
          <v-textarea v-model="dg.procedure" :label="$t('dg.procedure')" rows="2" auto-grow maxlength="5000" hide-details="auto" />
          <v-textarea v-model="dg.recommendation" :label="$t('dg.recommendation')" rows="2" auto-grow maxlength="5000" hide-details="auto" />
          <div>
            <div class="d-flex align-center mb-1">
              <div class="lbl mb-0">{{ $t('dg.recItems') }}</div><v-spacer />
              <v-btn variant="text" size="small" color="primary" prepend-icon="mdi-plus" @click="addDgRow">{{ $t('dg.addRec') }}</v-btn>
            </div>
            <div v-if="!dg.rows.length" class="small muted">{{ $t('dg.recHint') }}</div>
            <div v-for="(x, i) in dg.rows" :key="x.id || `n${i}`" class="dg-row">
              <v-text-field v-model="x.name" :placeholder="$t('dg.recItem')" density="compact" hide-details maxlength="150" :error="!x.name.trim()" />
              <div class="seg" role="group">
                <button v-for="st in DG" :key="st" type="button" :class="[`s-${TONE[st]}`, { on: x.status === st }]" @click="x.status = st">{{ $t(`ck.st.${st}`) }}</button>
              </div>
              <v-btn icon="mdi-delete-outline" size="small" variant="text" :aria-label="$t('c.delete')" @click="removeDgRow(i)" />
              <v-text-field v-model="x.note" :placeholder="$t('c.note')" density="compact" hide-details maxlength="255" class="span-all" />
            </div>
          </div>
        </v-card-text>
        <v-divider />
        <v-card-actions class="px-5 py-3 ga-2 flex-wrap">
          <span class="small muted">{{ $t('dg.finishHint') }}</span>
          <v-spacer />
          <v-btn variant="text" @click="dg.show = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="outlined" :loading="busy" :disabled="!dgValid" @click="saveDg(false)">{{ $t('ck.saveDraft') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" :disabled="!dgValid || !dg.findings.trim()" @click="saveDg(true)">{{ $t('dg.finish') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog :model-value="!!printDoc" max-width="900" class="dlg-view" @update:model-value="(v) => { if (!v) printDoc = null; }">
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
  </div>
</template>

<style scoped>
.parts { display: contents; }
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.tn { font-variant-numeric: tabular-nums; }
.min0 { min-width: 0; } .nowrap { white-space: nowrap; }
.lbl { font-size: var(--fs-xs); color: var(--c-muted); margin-bottom: 4px; }
.sum4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-2); }
.s4 { border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); display: flex; flex-direction: column; gap: 2px; font-size: var(--fs-xs); }
.s4 b { font-size: var(--fs-lg); line-height: 1.2; }
button.s4 { font: inherit; font-size: var(--fs-xs); text-align: left; border: 1px solid transparent; cursor: pointer; }
button.s4:hover:not(:disabled) { border-color: var(--c-border); }
button.s4:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 1px; }
button.s4.on { border-color: currentColor; }
button.s4:disabled { cursor: default; }
.items { border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); }
.ir { display: flex; align-items: center; gap: var(--sp-2); padding: 4px 0; font-size: var(--fs-sm); }
.chip.sm { height: 22px; padding: 0 8px; font-size: 12px; }
.f-row { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
/* โทรศัพท์: ชื่อช่างลงบรรทัดใหม่ ให้รายการที่ต้องแก้ได้ความกว้างเต็ม (เดิมเหลือ ~6 ตัวอักษรต่อบรรทัด) */
@media (max-width: 600px) {
  .f-row { flex-wrap: wrap; align-items: flex-start; }
  .f-row > .nowrap { flex: 1 1 100%; padding-inline-start: 0; }
}
.grp { font-size: var(--fs-xs); font-weight: 700; color: var(--c-muted); padding: var(--sp-3) 0 var(--sp-1); }
.it { display: grid; grid-template-columns: minmax(0, 1fr) auto 112px auto; gap: var(--sp-2) var(--sp-3); align-items: center; padding: 6px 0; border-top: 1px solid var(--c-border); }
.it .note { grid-column: 1 / -1; }
.val { width: 112px; }
.acts { display: flex; }
.rework { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); padding: var(--sp-2); border-radius: var(--r-sm); background: var(--c-error-soft); }
.span-all { grid-column: 1 / -1; }
.txt-block { white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--fs-sm); }
.dg-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: var(--sp-2); align-items: center; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.seg { display: inline-flex; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.seg button { padding: 0 10px; height: 32px; font: inherit; font-size: var(--fs-xs); color: var(--c-muted); background: var(--c-surface); border: 0; border-right: 1px solid var(--c-border); cursor: pointer; white-space: nowrap; }
.seg button:last-child { border-right: 0; }
.seg button:hover { background: var(--c-hover); color: var(--c-text); }
.seg button:focus-visible { outline: 2px solid var(--c-primary); outline-offset: -2px; }
.seg button.on { font-weight: 700; }
.chip-opt { display: inline-block; margin-left: 6px; padding: 0 6px; border: 1px solid var(--c-border); border-radius: var(--r-sm); font-size: 12px; font-weight: 400; color: var(--c-muted); vertical-align: 1px; }
.seg button.on.s-success { background: var(--c-success-soft); color: var(--c-success); }
.seg button.on.s-warning { background: var(--c-warning-soft); color: var(--c-warning); }
.seg button.on.s-error { background: var(--c-error-soft); color: var(--c-error); }
.seg button.on.s-neutral { background: var(--c-hover); color: var(--c-text); }
@media (max-width: 760px) {
  .rework { grid-template-columns: minmax(0, 1fr); }
  .dg-row { grid-template-columns: minmax(0, 1fr) auto; }
  .dg-row .seg { grid-column: 1; grid-row: 2; justify-self: start; }
  .it { grid-template-columns: minmax(0, 1fr) auto; }
  .it .seg { grid-column: 1 / -1; justify-self: start; }
  .val { width: 100%; }
}
@media (max-width: 600px) { .sum4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .seg button { height: 40px; padding: 0 14px; } .chip.sm { font-size: 12px; } }
</style>
