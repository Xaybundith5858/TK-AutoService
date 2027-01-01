<script setup>
// ใบประเมินราคางานซ่อม (R-2): บรรทัดค่าแรง/อะไหล่/อะไหล่ลูกค้า → ส่ง WhatsApp → บันทึกคำตอบลูกค้า → รายการที่อนุมัติเข้าบิล
// ช่างเห็นรายการแต่ไม่เห็นราคา (server ตัดช่องราคาออก) · ราคาจริงคิดที่ server หน้าจอคำนวณเพื่อแสดงตัวอย่าง
import { ref, computed, watch, nextTick } from 'vue';
import PartRequestList from './PartRequestList.vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { askZero, noPrice } from '../utils/zeroPrice';
import { useApp } from '../stores/app';
import MoneyInput from './MoneyInput.vue';
import ProductPicker from './ProductPicker.vue';
import PrintDoc from './PrintDoc.vue';
import DocLangToggle from './DocLangToggle.vue';
import { useDocLang } from '../utils/docLang';
import DocShare from './DocShare.vue';
import SendMenu from './SendMenu.vue';
import { thb, date, dateTime, num, locName } from '../utils/format';
import { plateOf, carOf } from '../utils/repair';

const props = defineProps({ job: { type: Object, required: true } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t, locale } = useI18n();

const manage = app.can('jobs.manage');
const showPrice = app.can('sales.view');
// ปิดบิลแล้ว (R-3) แก้รายการ/เบิกไม่ได้ — งานเพิ่ม = งานใหม่ (RQ-15)
const open = computed(() => !['delivered', 'cancelled'].includes(props.job.repair_status) && !props.job.closed_at);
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
// ปิดบิลแล้ว: แสดงยอดที่คิดจริงในบิล (ชั่วโมงจริงไม่เกินอนุมัติ / อะไหล่ที่ใช้) แทนยอดประเมิน
const billItem = (l) => (props.job.closed_at && l.order_item_id ? (props.job.order?.items || []).find((x) => x.id === l.order_item_id) : null);
const lineAmt = (l) => (billItem(l) ? billItem(l).line_total_thb : l.line_total_thb);
const billedTotal = computed(() => (props.job.closed_at && props.job.order ? props.job.order.total_thb : null));
const qtyText = (l) => (l.pricing === 'hourly' ? `${l.qty} ${t('est.h')}` : `× ${num(l.qty)}`);
const priceText = (l) => (l.pricing === 'hourly' ? `${l.qty} ${t('est.h')} × ฿${thb(l.unit_price_thb)}` : `${num(l.qty)} × ฿${thb(l.unit_price_thb)}`);

async function run(fn, okMsg) {
  busy.value = true;
  try { emit('changed', await fn()); if (okMsg !== false) app.ok(okMsg); return true; } catch (e) { app.fail(e); return false; } finally { busy.value = false; }
}
const busy = ref(false);

// ----- เบิก/คืนอะไหล่ (R-3 · RQ-8 ตัด stock ตอนเบิก · RQ-10 ช่างที่รับงาน/คลัง/ผู้จัดการ) -----
const canIssue = computed(() => app.can('jobs.approve') || app.can('stock.manage') || (app.can('jobs.work') && (props.job.technicians || []).some((x) => x.user_id === app.user?.id)));
// W-3 โหมดขอเบิก: คลัง/ผู้จัดการหยิบเข้าออกเอง ช่างส่งคำขอ
const storeMode = computed(() => app.settings?.parts_flow === 'request');
const isStore = app.can('jobs.approve') || app.can('stock.manage');
const canTake = computed(() => canIssue.value && (!storeMode.value || isStore));
const canAsk = computed(() => canIssue.value && storeMode.value && !isStore);
const waiting = (l) => (props.job.part_requests || []).filter((r) => r.estimate_line_id === l.id && r.status === 'requested').reduce((a, r) => a + r.qty, 0);
const requestRows = computed(() => (props.job.part_requests || []).map((r) => {
  const l = (props.job.estimate_lines || []).find((x) => x.id === r.estimate_line_id);
  return { ...r, name: l?.description || '–', sku: l?.product?.sku, on_hand: r.status === 'requested' ? props.job.parts_on_hand?.[r.product_id] : null };
}));
const partState = (l) => (l.part_status === 'issued' && (l.issued_qty || 0) < l.qty ? 'partly_issued' : l.part_status); // เบิก 1/2 ไม่ใช่ "เบิกแล้ว"
const PART_TONE = { requested: 'warning', partly_issued: 'warning', issued: 'success', partially_returned: 'info', returned: 'neutral', consumed: 'neutral' };
const issuable = (l) => l.line_type === 'part' && l.status === 'approved';
const onHand = (l) => props.job.parts_on_hand?.[l.product_id];
const warehouses = ref([]);
const jobWarehouse = computed(() => props.job.part_issues?.[0]?.warehouse_id || null);
const iss = ref({ show: false });
async function openIssue(l, dir) {
  if (dir === 1 && !jobWarehouse.value && !warehouses.value.length) {
    try { warehouses.value = (await api.get('/warehouses', { active: 1 })).rows; } catch (e) { app.fail(e); }
  }
  const max = dir > 0 ? l.qty - (l.issued_qty || 0) - waiting(l) : (l.issued_qty || 0);
  iss.value = { show: true, line: l, dir, max, qty: String((dir === -1 ? Math.min(1, max) : Math.min(max, onHand(l) || max)) || ''), warehouse_id: jobWarehouse.value || [...warehouses.value].sort((a, b) => a.id - b.id)[0]?.id || null };
}
const issQtyOk = computed(() => /^\d+$/.test(iss.value.qty || '') && Number(iss.value.qty) >= 1 && Number(iss.value.qty) <= iss.value.max);
function saveIssue() {
  const x = iss.value;
  const n = Number(x.qty);
  if (x.dir === 2) { // ขอเบิก (คลังได้รับแจ้ง)
    run(() => api.post(`/jobs/${props.job.id}/part-requests`, { estimate_line_id: x.line.id, qty: n }), t('pr.sent', { d: x.line.description, n })).then((ok) => { if (ok) iss.value.show = false; });
    return;
  }
  run(() => api.post(`/jobs/${props.job.id}/part-issues`, { estimate_line_id: x.line.id, qty: x.dir * n, warehouse_id: x.dir > 0 ? x.warehouse_id || undefined : undefined }),
    t(x.dir > 0 ? 'rc.issuedOk' : 'rc.returnedOk', { d: x.line.description, n })).then((ok) => { if (ok) iss.value.show = false; });
}

// ----- เลข S/N ต่อชิ้น (C62): อะไหล่หมวดที่เปิด track_serial · ใส่ได้หลังเบิก ไม่เกินจำนวนที่เบิก (ปิดบิลแล้ว = จำนวนที่ใช้) -----
const tracks = (l) => issuable(l) && !!l.product?.category?.track_serial && !!l.order_item_id;
const itemOf = (l) => (props.job.order?.items || []).find((x) => x.id === l.order_item_id);
const snSold = (l) => (itemOf(l)?.serials || []).filter((s) => s.status === 'sold');
const snNeed = (l) => (props.job.closed_at ? (l.used_qty ?? l.issued_qty ?? 0) : (l.issued_qty || 0));
const snLeft = (l) => Math.max(snNeed(l) - snSold(l).length, 0);
const snText = (l) => snSold(l).map((s) => s.serial).join(', ');
// ส่งรถแล้ว server ไม่รับที่หน้างาน (JOB_CLOSED) → แก้ที่หน้าบิล
const canSerial = computed(() => canIssue.value && !['delivered', 'cancelled'].includes(props.job.repair_status));
const sn = ref({ show: false });
const snBox = ref([]);
function openSerials(l) {
  const have = snSold(l).map((s) => s.serial);
  sn.value = { show: true, line: l, list: Array.from({ length: Math.max(snNeed(l), have.length) }, (_, k) => have[k] || '') };
  nextTick(() => { const k = sn.value.list.findIndex((v) => !v); snBox.value[k < 0 ? 0 : k]?.focus(); });
}
function saveSerials() {
  run(() => api.put(`/jobs/${props.job.id}/serials`, { estimate_line_id: sn.value.line.id, serials: sn.value.list })).then((ok) => { if (ok) sn.value.show = false; });
}
// เครื่องยิงบาร์โค้ดส่ง Enter ท้ายเลข → ไปช่องถัดไป · ช่องสุดท้าย = บันทึก
function snEnter(k) {
  if (k < sn.value.list.length - 1) snBox.value[k + 1]?.focus();
  else saveSerials();
}
// คืนอะไหล่จนเหลือน้อยกว่าจำนวนเลข → ต้องลบเลขของชิ้นที่คืนก่อน (server ตอบ SERIALS_OVER)
const issSnBlock = computed(() => {
  const x = iss.value;
  if (!x.show || x.dir > 0 || !tracks(x.line)) return null;
  const n = snSold(x.line).length;
  const m = (x.line.issued_qty || 0) - (Number(x.qty) || 0);
  return n > m ? { n, m: Math.max(m, 0) } : null;
});

// ประวัติเบิก/คืน: server เก็บแถวละล็อต — รวมแถวของการกดครั้งเดียวกัน (บรรทัด+ทิศ+ผู้ทำ+เวลาเดียวกัน) ให้อ่านเป็นรายการเดียว
const issueHistory = computed(() => {
  const out = [];
  for (const p of [...(props.job.part_issues || [])].sort((x, y) => x.id - y.id)) {
    const at = new Date(p.created_at || p.createdAt).getTime();
    const prev = out[out.length - 1];
    if (prev && prev.estimate_line_id === p.estimate_line_id && Math.sign(prev.qty) === Math.sign(p.qty) && prev.user_id === p.user_id && Math.abs(at - prev.at) < 2000) prev.qty += p.qty;
    else out.push({ ...p, at });
  }
  return out.reverse();
});

// ----- เคลมประกัน (RQ-13): เลือกใบประกันที่ยังไม่หมดของรถคันนี้ → ราคา 0 -----
const activeWarranties = computed(() => (props.job.vehicle_warranties || []).filter((w) => w.active));
const warrantyLabel = (w) => [w.description, w.job?.number, w.end_date ? t('rc.wUntil', { d: date(w.end_date) }) : '', w.end_km != null ? `${num(w.end_km)} km` : ''].filter(Boolean).join(' · ');
const claimOf = (l) => (l.warranty_id ? (props.job.vehicle_warranties || []).find((w) => w.id === l.warranty_id) : null);

// ----- เพิ่ม/แก้บรรทัด -----
const services = ref([]);
const blank = () => ({ show: false, id: null, line_type: 'labor', service_id: null, product: null, description: '', pricing: 'flat', qty: '1', unit_price_thb: null, discount_thb: null, warranty_days: null, warranty_km: null, claim: false, warranty_id: null, is_diagnosis: false, scope: '', expected_minutes: '' });
// B/C (RQ-24/25): ค่ากวดวิเคราะ = ค่าแรงที่ติ๊ก · คิดแยก ไม่หักจากค่าซ่อม · ไม่มีประกันงาน
const diagServices = computed(() => services.value.filter((s) => s.is_diagnosis));
const f = ref(blank());
async function loadServices() {
  if (services.value.length) return;
  try { services.value = (await api.get('/services', { active: 1, limit: 200 })).rows.filter((s) => s.is_active); } catch (e) { app.fail(e); }
}
async function openAdd() { await loadServices(); f.value = { ...blank(), show: true }; }
async function openAddDiagnosis() {
  await loadServices();
  f.value = { ...blank(), show: true, is_diagnosis: true };
  if (diagServices.value.length === 1) pickService(diagServices.value[0].id);
}
async function openEdit(l) {
  await loadServices();
  f.value = {
    ...blank(), show: true, id: l.id, line_type: l.line_type, service_id: l.service_id, product: l.product ? { id: l.product_id, name: l.description, sku: l.product.sku } : null,
    description: l.description, pricing: l.pricing, qty: String(l.qty), unit_price_thb: l.unit_price_thb, discount_thb: l.discount_thb || null,
    warranty_days: l.warranty_days, warranty_km: l.warranty_km, claim: !!l.warranty_id, warranty_id: l.warranty_id || null,
    is_diagnosis: !!l.is_diagnosis, scope: l.scope || '', expected_minutes: l.expected_minutes ? String(l.expected_minutes) : '',
  };
}
const svc = computed(() => services.value.find((s) => s.id === f.value.service_id) || null);
function pickService(id) {
  const s = services.value.find((x) => x.id === id);
  f.value.service_id = id;
  if (!s) return;
  f.value.pricing = s.pricing || 'flat';
  f.value.unit_price_thb = s.pricing === 'hourly' ? (s.hourly_rate_thb || meta.value.hourly_rate_thb || null) : s.price;
  f.value.is_diagnosis = !!s.is_diagnosis || (f.value.is_diagnosis && !f.value.id && diagServices.value.length === 0);
  f.value.warranty_days = f.value.is_diagnosis ? 0 : s.warranty_days || 0;
  f.value.warranty_km = f.value.is_diagnosis ? 0 : s.warranty_km || 0;
  if (f.value.pricing === 'hourly' && !f.value.qty) f.value.qty = '1';
}
// ราคาตั้งของลูกค้าคนนี้ (ระดับราคา, ไม่มี = ปลีก) — เหมือน server: ระดับนั้นไม่มีราคาใช้ปลีก · ไม่มีราคาเลย = ว่าง + เตือน
const listPrice = (p) => { const v = p?.['price_' + (props.job.customer?.price_level || 'retail')]; return v > 0 ? v : (p?.price_retail > 0 ? p.price_retail : null); };
function pickProduct(p) { f.value.product = p; f.value.description = ''; f.value.unit_price_thb = listPrice(p); }
function setType(v) {
  if (!v) return;
  const { id, claim, warranty_id } = f.value;
  f.value = { ...blank(), show: true, id, line_type: v, ...(v !== 'customer_part' ? { claim, warranty_id } : {}) };
}
const hourly = computed(() => f.value.line_type === 'labor' && f.value.pricing === 'hourly');
// prefill hourly: สลับเป็นตามชั่วโมงแล้วยังไม่มีอัตรา → ใช้อัตราร้าน (RQ-5)
watch(() => f.value.pricing, (p) => { if (f.value.show && p === 'hourly' && !(f.value.unit_price_thb > 0) && meta.value.hourly_rate_thb > 0) f.value.unit_price_thb = (svc.value?.hourly_rate_thb || meta.value.hourly_rate_thb); });
const qtyOk = computed(() => (hourly.value ? /^\d{1,3}(\.\d{1,2})?$/.test(f.value.qty) && Number(f.value.qty) > 0 : /^\d+$/.test(f.value.qty) && Number(f.value.qty) >= 1));
// ตัวอย่างยอด: ชั่วโมง × อัตรา ปัดเศษสตางค์ครึ่งขึ้น (สูตรเดียวกับ server) ด้วย BigInt
const preview = computed(() => {
  if (f.value.claim && f.value.line_type !== 'customer_part') return 0;
  if (f.value.line_type === 'customer_part' || !qtyOk.value || f.value.unit_price_thb == null || f.value.unit_price_thb === '') return null;
  const [i, d = ''] = String(f.value.qty).split('.');
  const q100 = BigInt(i) * 100n + BigInt((d + '00').slice(0, 2));
  const gross = Number((q100 * BigInt(f.value.unit_price_thb) + 50n) / 100n);
  return gross - (Number(f.value.discount_thb) || 0);
});
const minutesOk = computed(() => f.value.expected_minutes === '' || (/^\d{1,5}$/.test(f.value.expected_minutes) && Number(f.value.expected_minutes) >= 1 && Number(f.value.expected_minutes) <= 10000));
const canSave = computed(() => {
  const x = f.value;
  if (!qtyOk.value || !minutesOk.value) return false;
  if (x.line_type === 'customer_part') return !!x.description.trim();
  if (x.claim && !x.warranty_id) return false;
  if (x.claim) return x.line_type === 'part' ? !!x.product : !!(x.service_id || x.description.trim());
  if (x.line_type === 'part') return !!x.product;
  return !!(x.service_id || x.description.trim()) && (!hourly.value || x.unit_price_thb > 0 || meta.value.hourly_rate_thb > 0);
});
function saveLine(again = false) {
  const x = f.value;
  const body = { line_type: x.line_type, description: x.description.trim() || undefined, qty: hourly.value ? x.qty : Number(x.qty) };
  if (x.line_type === 'labor') {
    Object.assign(body, { service_id: x.service_id || null, pricing: x.pricing, warranty_days: x.is_diagnosis ? 0 : x.warranty_days ?? '', warranty_km: x.is_diagnosis ? 0 : x.warranty_km ?? '' });
    Object.assign(body, { is_diagnosis: !!x.is_diagnosis, scope: x.is_diagnosis ? x.scope.trim() || null : null, expected_minutes: x.is_diagnosis && x.expected_minutes !== '' ? Number(x.expected_minutes) : null });
  }
  if (x.line_type === 'part') body.product_id = x.product.id;
  if (x.line_type !== 'customer_part') {
    if (x.claim) Object.assign(body, { warranty_id: x.warranty_id });
    else Object.assign(body, { warranty_id: '', unit_price_thb: x.unit_price_thb ?? '', discount_thb: x.discount_thb ?? '' });
  }
  const req = x.id ? api.put(`/jobs/${props.job.id}/estimate-lines/${x.id}`, body) : api.post(`/jobs/${props.job.id}/estimate-lines`, body);
  run(() => req).then((ok) => { if (!ok) return; if (again && !x.id) f.value = { ...blank(), show: true, line_type: x.line_type }; else f.value.show = false; });
}
// C113 (OD-2) งานเพิ่มต้องผ่านผู้จัดการก่อนบันทึกคำตอบลูกค้า (ค่าตั้งต้นปิด · server ตรวจซ้ำ MANAGER_APPROVAL_REQUIRED)
const mgrOn = computed(() => !!app.settings?.extra_work_manager_approval);
const mgrWait = (l) => mgrOn.value && l.status === 'pending' && l.round > 1 && !l.manager_approved_at;
const mgrWaiting = computed(() => pending.value.filter(mgrWait));
const canMgr = app.can('jobs.approve');
const mgrApprove = (l) => run(() => api.post(`/jobs/${props.job.id}/estimate-lines/${l.id}/manager-approve`, {}), t('est.mgrDone'));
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
// เมนู ສົ່ງ / ພິມ: ใบเสนอราคา PDF (เห็นราคาเท่านั้น) + ข้อความ WhatsApp
const sendItems = computed(() => [
  ...(showPrice ? [{ icon: 'mdi-file-document-outline', title: t('est.printQuote'), testid: 'est-quote', onClick: () => ifPriced(openQuote) }] : []),
  { icon: 'mdi-whatsapp', title: t('est.whatsapp'), subtitle: waPhone.value ? '' : t('est.noPhone'), disabled: !waPhone.value, testid: 'est-wa', onClick: () => ifPriced(sendWhatsApp) },
]);
// C93: ค่าบริการราคา 0 ต้องยืนยันก่อนพิมพ์/ส่ง/บันทึกคำตอบ (server ตรวจซ้ำตอนบันทึก)
const isFree = (l) => l.line_type === 'labor' && !l.warranty_id && !l.unit_price_thb;
async function ifPriced(go) {
  const free = pending.value.filter(isFree).map((l) => l.description);
  if (!free.length || await askZero(app, t, free)) go();
}
function sendWhatsApp() {
  const shop = app.settings?.shop_name || '';
  const rows = pending.value.map((l, i) => `${i + 1}. ${l.description}${l.is_diagnosis ? ` (${t('est.diag')})` : ''}${l.line_type === 'customer_part' ? ` (${t('est.type.customer_part')})` : ` — ฿${thb(l.line_total_thb)}`}${l.is_diagnosis && l.scope ? `\n   ${t('est.scope')}: ${l.scope}` : ''}`);
  const text = [shop, t('est.waGreeting', { no: props.job.number, car: [plateOf(props.job), carOf(props.job.vehicle)].filter(Boolean).join(' ') }), '', ...rows, '',
    `${t('c.total')} ฿${thb(sum('pending'))}`, t('est.waAsk')].filter((x, i) => x !== '' || i > 0).join('\n');
  window.open(`https://wa.me/${waPhone.value}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

// ----- ใบเสนอราคา A4 (รายการที่รอลูกค้าตอบ) — พิมพ์ / บันทึก PDF ส่งลูกค้า · หน้าจอเท่านั้น ใช้ยอดจาก server -----
const printDoc = ref(null);
const { docLang, docPick, dt } = useDocLang(); // ภาษาเอกสาร (กฎ D53)
let lastPrint = null; // เปลี่ยนภาษาในหน้าต่างพิมพ์ → สร้างเอกสารใหม่
watch(docLang, () => { if (printDoc.value && lastPrint) lastPrint(); });
const doPrint = () => window.print();
const quoteText = computed(() => [app.settings?.shop_name, `${t('doc.quotation')} ${props.job.number} · ${t('c.total')} ฿${thb(sum('pending'))}`, t('est.waAsk')].filter(Boolean).join('\n'));
function openQuote() {
  lastPrint = () => openQuote();
  const x = props.job;
  const rows = pending.value.map((l, k) => {
    const own = l.line_type === 'customer_part';
    const tag = l.is_diagnosis ? ` (${dt('est.diag')})` : own ? ` (${dt('est.type.customer_part')})` : '';
    return {
      no: k + 1, description: `${l.description}${tag}${l.is_diagnosis && l.scope ? `\n${dt('est.scope')}: ${l.scope}` : ''}`,
      qty: l.pricing === 'hourly' ? `${l.qty} ${dt('est.h')}` : num(l.qty),
      price: own ? '–' : thb(l.unit_price_thb), discount: l.discount_thb ? thb(l.discount_thb) : '', total: own ? '–' : thb(l.line_total_thb),
    };
  });
  printDoc.value = {
    title: dt('doc.quotation'), number: x.number,
    party: { label: dt('doc.signCustomer'), name: x.customer?.name, lines: [x.customer?.phone, [plateOf(x), carOf(x.vehicle)].filter(Boolean).join(' · ')] },
    meta: [[dt('c.date'), date(new Date())], [dt('rp.odometerIn'), x.odometer_in != null ? `${num(x.odometer_in)} km` : '']],
    columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'description', title: dt('c.item') }, { key: 'qty', title: dt('c.qty'), align: 'r' },
      { key: 'price', title: dt('est.unitPrice'), align: 'r' }, ...(rows.some((r) => r.discount) ? [{ key: 'discount', title: dt('c.discount'), align: 'r' }] : []), { key: 'total', title: dt('c.amount'), align: 'r' }],
    rows,
    totals: [[dt('c.total'), `฿${thb(sum('pending'))}`, true]],
    note: [`${dt('rp.symptom')}: ${x.symptom || ''}`, dt('est.waAsk')].join('\n'),
    signatures: [dt('doc.signCustomer'), dt('rc.signShop')],
  };
}

// ----- บันทึกคำตอบลูกค้า -----
const a = ref({ show: false });
function openAnswer() {
  if (mgrWaiting.value.length) { app.warn(t('est.mgrFirst', { n: mgrWaiting.value.length })); return; }
  a.value = { show: true, decision: Object.fromEntries(pending.value.map((l) => [l.id, true])), channel: 'in_store', confirmed: false, zeroOk: false, file: null, note: '' };
}
const setAll = (v) => { for (const k of Object.keys(a.value.decision)) a.value.decision[k] = v; };
const aApproved = computed(() => pending.value.filter((l) => a.value.decision?.[l.id]).reduce((s, l) => s + (l.line_total_thb || 0), 0));
const aZero = computed(() => pending.value.filter((l) => a.value.decision?.[l.id] && l.line_type !== 'customer_part' && !l.warranty_id && !l.line_total_thb).length); // ลืมใส่ราคา: เตือน ไม่บล็อก (ทำฟรีได้)
const aDeclined = computed(() => pending.value.filter((l) => !a.value.decision?.[l.id]).reduce((s, l) => s + (l.line_total_thb || 0), 0));
const limitOn = computed(() => meta.value.extra_auto_approve_thb > 0 && (props.job.approvals || []).length > 0);
const channels = computed(() => ['in_store', 'whatsapp', ...(limitOn.value ? ['within_limit'] : [])]);
const aFree = computed(() => pending.value.filter((l) => a.value.decision?.[l.id] && isFree(l)));
const answerOk = computed(() => {
  const x = a.value;
  if (aFree.value.length && !x.zeroOk) return false;
  if (x.channel === 'in_store') return x.confirmed;
  if (x.channel === 'whatsapp') return !!x.file;
  return aApproved.value <= meta.value.extra_auto_approve_thb;
});
function onFile(e) { a.value.file = e.target.files?.[0] || null; }
function saveAnswer() {
  const x = a.value;
  const data = {
    channel: x.channel, customer_confirmed: x.channel === 'in_store' ? x.confirmed : undefined, note: x.note || undefined,
    ...(aFree.value.length ? { confirm_zero: x.zeroOk } : {}),
    approved_ids: pending.value.filter((l) => x.decision[l.id]).map((l) => l.id), declined_ids: pending.value.filter((l) => !x.decision[l.id]).map((l) => l.id),
  };
  const url = `/jobs/${props.job.id}/estimate-approvals`;
  run(() => (x.file ? api.upload(url, x.file, { data: JSON.stringify(data) }) : api.post(url, data)), t('est.saved')).then((ok) => { if (ok) a.value.show = false; });
}
defineExpose({ openAdd, openAnswer }); // ปุ่มหลักหัวหน้างานเรียกหน้าต่างเดียวกัน
</script>

<template>
  <section class="card card-pad">
    <div class="sec-head d-flex align-center ga-2 flex-wrap mb-3">
      <div class="section-title mb-0">{{ $t('est.title') }}</div>
      <v-spacer />
      <!-- ลำดับตามความสำคัญ: เพิ่มรายการ (ค่ากวดวิเคราะอยู่ใน ▾) · ส่ง/พิมพ์รวมเมนูเดียว · ปุ่มหลัก = บันทึกคำตอบลูกค้า -->
      <v-btn-group v-if="manage && open" variant="outlined" divided density="comfortable" class="add-split">
        <v-btn prepend-icon="mdi-plus" data-testid="est-add" @click="openAdd">{{ $t('est.addLine') }}</v-btn>
        <v-menu location="bottom end">
          <template #activator="{ props: mp }">
            <v-btn v-bind="mp" icon="mdi-menu-down" size="small" :aria-label="$t('c.moreOptions')" data-testid="est-add-more" />
          </template>
          <v-list density="compact">
            <v-list-item prepend-icon="mdi-plus" :title="$t('est.addLine')" @click="openAdd" />
            <v-list-item prepend-icon="mdi-stethoscope" :title="$t('est.addDiag')" data-testid="est-add-diag" @click="openAddDiagnosis" />
          </v-list>
        </v-menu>
      </v-btn-group>
      <SendMenu v-if="manage && open && pending.length" testid="est-send" :items="sendItems" />
      <v-btn v-if="manage && open && pending.length" class="sec-main" variant="tonal" color="primary" prepend-icon="mdi-check-decagram-outline" @click="openAnswer">{{ $t('est.record') }}</v-btn>
    </div>

    <div v-if="!lines.length" class="empty muted">{{ $t('est.empty') }}</div>
    <template v-else>
      <div v-for="[round, rows] in rounds" :key="round" class="round">
        <div v-if="rounds.length > 1 || round > 1" class="round-title">{{ round === 1 ? $t('est.round1') : $t('est.roundN', { n: round }) }}</div>
        <div v-for="l in rows" :key="l.id" class="line" :class="{ declined: l.status === 'declined' }">
          <span class="ic-tile" :class="l.line_type === 'customer_part' ? 'tone-violet' : l.line_type === 'part' ? 'tone-info' : 'tone-primary'"><v-icon :icon="TYPE_ICON[l.line_type]" /></span>
          <div class="min0">
            <div class="font-weight-medium wrap">{{ l.description }}</div>
            <div class="small muted wrap meta">
              <span v-if="l.warranty_id" class="claim" :title="claimOf(l) ? warrantyLabel(claimOf(l)) : ''">{{ $t('rc.claimTag') }}<template v-if="claimOf(l)?.job"> {{ claimOf(l).job.number }}</template></span>
              <span v-if="l.is_diagnosis" class="claim diag">{{ $t('est.diag') }}</span>
              <span v-if="mgrWait(l)" class="claim nop" data-testid="mgr-wait">{{ $t('est.mgrWait') }}</span>
              <span v-else-if="mgrOn && l.status === 'pending' && l.manager_approved_at" class="claim">{{ $t('est.mgrOk') }}</span>
              <span v-if="showPrice && isFree(l) && l.status === 'pending'" class="claim nop" data-testid="no-price">{{ $t('zp.none') }}</span>
              {{ $t(`est.type.${l.line_type}`) }}<template v-if="l.product?.sku"> · {{ l.product.sku }}</template>
              · <template v-if="showPrice && l.line_type !== 'customer_part'">{{ priceText(l) }}</template><template v-else>{{ qtyText(l) }}</template>
              <template v-if="l.discount_thb"> − ฿{{ thb(l.discount_thb) }}</template>
              <template v-if="l.warranty_days"> · {{ $t('est.warrantyShort', { d: l.warranty_days }) }}</template><template v-if="l.warranty_km"> / {{ num(l.warranty_km) }} km</template>
            </div>
            <div v-if="l.is_diagnosis && (l.scope || l.expected_minutes)" class="small muted wrap">
              <template v-if="l.scope">{{ $t('est.scope') }}: {{ l.scope }}</template><template v-if="l.scope && l.expected_minutes"> · </template><template v-if="l.expected_minutes">{{ $t('est.minutesShort', { n: num(l.expected_minutes) }) }}</template>
            </div>
            <div v-if="job.closed_at && l.line_type === 'labor' && l.pricing === 'hourly' && l.actual_hours != null" class="issue-row small muted">{{ $t('rc.actualHours') }} {{ l.actual_hours }} {{ $t('est.h') }}</div>
            <div v-if="issuable(l) && job.closed_at" class="issue-row small muted">{{ $t('rc.used') }} {{ l.used_qty ?? l.issued_qty ?? 0 }}/{{ l.qty }}</div>
            <div v-else-if="issuable(l)" class="issue-row">
              <span class="bar" :aria-label="$t('rc.issued', { a: l.issued_qty || 0, b: l.qty })"><span :style="{ width: `${Math.min(100, ((l.issued_qty || 0) / l.qty) * 100)}%` }" :class="{ full: (l.issued_qty || 0) >= l.qty }" /></span>
              <span class="small" :class="(l.issued_qty || 0) >= l.qty ? 'text-success' : 'muted'">{{ $t('rc.issued', { a: l.issued_qty || 0, b: l.qty }) }}</span>
              <span v-if="onHand(l) != null && open" class="small muted">· {{ $t('rc.onHand', { n: num(onHand(l)) }) }}</span>
              <span v-if="l.part_status" class="chip sm" :class="`tone-${PART_TONE[partState(l)]}`" data-testid="part-status">{{ $t(`pr.st.${partState(l)}`) }}</span>
              <v-btn v-if="canAsk && open && (l.issued_qty || 0) + waiting(l) < l.qty" size="small" variant="tonal" color="primary" prepend-icon="mdi-hand-extended-outline" class="ml-1" @click="openIssue(l, 2)">{{ $t('pr.ask') }}</v-btn>
              <template v-if="canTake && open">
                <v-btn v-if="(l.issued_qty || 0) + waiting(l) < l.qty" size="small" variant="tonal" color="primary" prepend-icon="mdi-tray-arrow-up" class="ml-1" @click="openIssue(l, 1)">{{ $t('rc.issue') }}</v-btn>
                <v-btn v-if="l.issued_qty > 0" size="small" variant="text" prepend-icon="mdi-tray-arrow-down" @click="openIssue(l, -1)">{{ $t('rc.return') }}</v-btn>
              </template>            </div>
            <div v-if="tracks(l) && (snNeed(l) || snSold(l).length)" class="sn-row small" data-testid="sn-row">
              <v-icon icon="mdi-barcode" size="14" class="muted" />
              <span v-if="snText(l)" class="num">{{ $t('sn.label') }}: {{ snText(l) }}</span>
              <span v-if="snLeft(l)" class="sn-miss">{{ $t('sn.missing', { n: snLeft(l) }) }}</span>
              <v-btn v-if="canSerial && snNeed(l)" size="x-small" variant="tonal" :color="snLeft(l) ? 'warning' : undefined" class="sn-btn" @click="openSerials(l)">{{ snText(l) ? $t('sn.edit') : $t('sn.add') }}</v-btn>
              <router-link v-else-if="job.repair_status === 'delivered' && job.order_id && showPrice" :to="`/orders/${job.order_id}`" class="muted tap-link">{{ $t('sn.billAfter') }}</router-link>
            </div>
          </div>
          <span class="chip" :class="`tone-${STATUS_TONE[l.status]}`">{{ $t(`est.status.${l.status}`) }}</span>
          <span v-if="showPrice" class="amt">
            {{ l.line_type === 'customer_part' ? '–' : `฿${thb(lineAmt(l))}` }}
            <s v-if="billItem(l) && lineAmt(l) !== l.line_total_thb" class="was">฿{{ thb(l.line_total_thb) }}</s>
          </span>
          <span class="acts">
            <v-btn v-if="canMgr && open && mgrWait(l)" size="small" variant="tonal" color="primary" prepend-icon="mdi-account-check-outline" data-testid="mgr-approve" @click="mgrApprove(l)">{{ $t('est.mgrApprove') }}</v-btn>
            <template v-if="manage && open && l.status === 'pending'">
              <v-btn icon="mdi-pencil-outline" size="small" variant="text" :aria-label="$t('est.editLine')" :title="$t('est.editLine')" @click="openEdit(l)" />
              <v-btn icon="mdi-delete-outline" size="small" variant="text" :aria-label="$t('c.delete')" :title="$t('c.delete')" @click="removeLine(l)" />
            </template>
          </span>
        </div>
      </div>
      <div v-if="showPrice" class="sums">
        <div><span class="muted">{{ $t('est.sumApproved') }}</span><b class="num" :class="{ 'muted font-weight-regular': billedTotal != null }">฿{{ thb(sum('approved')) }}</b></div>
        <div v-if="billedTotal != null"><span class="muted">{{ $t('rc.finalTotal') }}</span><b class="num">฿{{ thb(billedTotal) }}</b></div>
        <div v-if="pending.length"><span class="muted">{{ $t('est.sumPending') }}</span><b class="num text-warning">฿{{ thb(sum('pending')) }}</b></div>
        <div v-if="sum('declined')"><span class="muted">{{ $t('est.sumDeclined') }}</span><span class="num muted">฿{{ thb(sum('declined')) }}</span></div>
      </div>
      <div v-if="job.closed_at" class="small muted mt-2"><v-icon icon="mdi-lock-outline" size="14" /> {{ $t('rc.billClosedHint') }}</div>
      <div v-else-if="manage && lines.some((l) => l.status !== 'pending')" class="small muted mt-2">{{ $t('est.lockedHint') }}</div>
    </template>

    <template v-if="requestRows.length">
      <div class="section-title mt-5 mb-1">{{ $t('pr.title') }}</div>
      <div v-if="canAsk && !job.closed_at" class="small muted">{{ $t('pr.returnHint') }}</div>
      <PartRequestList :rows="requestRows" @changed="(x) => emit('changed', x)" />
    </template>

    <template v-if="(job.part_issues || []).length">
      <div class="section-title mt-5 mb-2">{{ $t('rc.issueHistory') }}</div>
      <div v-for="p in issueHistory" :key="p.id" class="hist">
        <v-icon :icon="p.qty > 0 ? 'mdi-tray-arrow-up' : 'mdi-tray-arrow-down'" size="18" :class="p.qty > 0 ? 'text-primary' : 'muted'" />
        <div class="min0">
          <div><b class="tn">{{ p.qty > 0 ? $t('rc.issue') : $t('rc.return') }} {{ Math.abs(p.qty) }}</b> · {{ lines.find((l) => l.id === p.estimate_line_id)?.description || '–' }}</div>
          <div class="small muted">{{ dateTime(p.created_at || p.createdAt) }} · {{ $t('est.by', { n: p.user?.full_name || '–' }) }}<template v-if="p.warehouse"> · {{ p.warehouse.name }}</template></div>
        </div>
      </div>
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
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ f.id ? $t('est.editLine') : f.is_diagnosis && f.line_type === 'labor' ? $t('est.addDiag') : $t('est.addLine') }}</v-card-title>
        <v-card-text class="px-5">
          <v-btn-toggle :model-value="f.line_type" mandatory divided variant="outlined" color="primary" density="comfortable" class="mb-4 types" :disabled="!!f.id" @update:model-value="setType">
            <v-btn v-for="ty in ['labor', 'part', 'customer_part']" :key="ty" :value="ty" :prepend-icon="TYPE_ICON[ty]">{{ $t(`est.type.${ty}`) }}</v-btn>
          </v-btn-toggle>

          <div v-if="f.line_type !== 'customer_part' && (activeWarranties.length || f.claim)" class="claim-box mb-4">
            <v-switch v-model="f.claim" color="primary" hide-details density="compact" inset :label="$t('rc.claim')" @update:model-value="(v) => { if (!v) f.warranty_id = null; }" />
            <template v-if="f.claim">
              <v-select
                v-model="f.warranty_id" :items="activeWarranties" :item-title="warrantyLabel" item-value="id" :label="`${$t('rc.claimPick')} *`"
                :no-data-text="$t('rc.noActiveWarranty')" class="mt-2" hide-details="auto"
              />
              <div class="small muted mt-2">{{ $t('rc.claimHint') }}</div>
            </template>
          </div>

          <div class="form">
            <template v-if="f.line_type === 'labor'">
              <v-autocomplete
                :model-value="f.service_id" :items="services" :item-title="(s) => `${s.code} · ${locName(s, locale)}${s.is_diagnosis ? ` · ${$t('sv.diag')}` : ''}${showPrice && noPrice(s) ? ` · ${$t('zp.none')}` : ''}`" item-value="id" clearable class="span2"
                :label="$t('est.service')" :hint="$t('est.serviceOrText')" persistent-hint @update:model-value="pickService"
              />
              <v-text-field v-model="f.description" :label="$t('est.desc') + (f.service_id ? '' : ' *')" maxlength="255" class="span2" />
              <div class="span2">
                <v-btn-toggle v-model="f.pricing" mandatory divided variant="outlined" density="comfortable" color="primary">
                  <v-btn value="flat">{{ $t('est.flat') }}</v-btn><v-btn value="hourly">{{ $t('est.hourly') }}</v-btn>
                </v-btn-toggle>
              </div>
              <div v-if="!f.claim" class="span2 claim-box">
                <v-switch v-model="f.is_diagnosis" color="primary" hide-details density="compact" inset :label="$t('est.isDiag')" />
                <template v-if="f.is_diagnosis">
                  <div class="small muted mb-2">{{ $t('est.diagHint') }}</div>
                  <div class="form">
                    <v-textarea v-model="f.scope" :label="$t('est.scope')" rows="2" auto-grow maxlength="500" class="span2" hide-details="auto" />
                    <v-text-field
                      v-model="f.expected_minutes" :label="$t('est.expectedMinutes')" :suffix="$t('est.min')" inputmode="numeric"
                      :error-messages="!minutesOk ? [' '] : []" hide-details="auto"
                    />
                  </div>
                </template>
              </div>
            </template>
            <template v-else-if="f.line_type === 'part'">
              <div class="span2">
                <ProductPicker v-if="!f.product" @pick="pickProduct" />
                <div v-else class="picked">
                  <div class="min0"><div class="font-weight-medium wrap">{{ f.product.name }}</div><div class="small muted">{{ f.product.sku }}<template v-if="f.product.stock_qty != null"> · {{ $t('est.inStock', { n: f.product.stock_qty }) }}</template></div></div>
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
              v-if="f.line_type !== 'customer_part' && !f.claim" v-model="f.unit_price_thb" satang suffix="THB" :label="hourly ? $t('est.rate') : $t('est.unitPrice')"
              :hint="f.line_type === 'part' ? (!f.product ? '' : listPrice(f.product) == null ? $t('est.noListPrice') : $t('est.priceAuto')) : hourly && !(f.unit_price_thb > 0) && !(meta.hourly_rate_thb > 0) ? $t('est.rateNotSet') : ''" persistent-hint
            />
            <MoneyInput v-if="f.line_type !== 'customer_part' && !f.claim" v-model="f.discount_thb" satang suffix="THB" :label="$t('c.discount')" />
            <template v-if="f.line_type === 'labor' && !f.claim && !f.is_diagnosis">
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

    <!-- เบิก / คืนอะไหล่ -->
    <v-dialog v-model="iss.show" max-width="440" persistent>
      <v-card v-if="iss.show">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ iss.dir === 2 ? $t('pr.askTitle') : iss.dir > 0 ? $t('rc.issueTitle') : $t('rc.returnTitle') }}</v-card-title>
        <v-card-text class="px-5">
          <div class="picked mb-4">
            <div class="min0">
              <div class="font-weight-medium wrap">{{ iss.line.description }}</div>
              <div class="small muted">{{ iss.line.product?.sku }} · {{ $t('rc.issued', { a: iss.line.issued_qty || 0, b: iss.line.qty }) }}<template v-if="onHand(iss.line) != null"> · {{ $t('rc.onHand', { n: num(onHand(iss.line)) }) }}</template></div>
            </div>
          </div>
          <v-select
            v-if="iss.dir === 1 && !jobWarehouse && warehouses.length > 1" v-model="iss.warehouse_id" :items="warehouses" item-title="name" item-value="id" :label="$t('rc.warehouse')" class="mb-2"
          />
          <v-text-field
            v-model="iss.qty" :label="`${$t('c.qty')} *`" inputmode="numeric" autofocus
            :hint="iss.dir > 0 ? $t('rc.maxIssue', { n: iss.max, a: iss.line.qty }) : $t('rc.maxReturn', { n: iss.max })" persistent-hint
            :error-messages="iss.qty !== '' && !issQtyOk ? [' '] : []" @keydown.enter="issQtyOk && !busy && !issSnBlock && saveIssue()"
          />
          <div v-if="issSnBlock" class="alert-soft mt-3" data-testid="sn-return-first">
            <v-icon icon="mdi-barcode" size="16" />
            <span class="flex-grow-1">{{ $t('sn.returnFirst', issSnBlock) }}</span>
            <v-btn size="small" variant="tonal" color="warning" @click="iss.show = false; openSerials(iss.line)">{{ $t('sn.edit') }}</v-btn>
          </div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="iss.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!issQtyOk || !!issSnBlock" :loading="busy" @click="saveIssue">{{ iss.dir === 2 ? $t('pr.ask') : iss.dir > 0 ? $t('rc.issue') : $t('rc.return') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- เลข S/N ต่อชิ้น (C62) -->
    <v-dialog v-model="sn.show" max-width="480">
      <v-card v-if="sn.show">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('sn.title') }}</v-card-title>
        <v-card-subtitle class="px-5 wrap">{{ sn.line.description }} · {{ sn.line.product?.sku }}</v-card-subtitle>
        <v-card-text class="px-5">
          <div class="small muted mb-3">{{ $t('sn.hint') }}</div>
          <v-text-field
            v-for="(v, k) in sn.list" :key="k" :ref="(el) => { snBox[k] = el; }" v-model="sn.list[k]" :label="$t('sn.piece', { n: k + 1 })"
            prepend-inner-icon="mdi-barcode-scan" maxlength="80" class="num" :data-testid="`sn-input-${k}`" data-enter-own @keydown.enter.prevent="snEnter(k)"
          />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="sn.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" @click="saveSerials">{{ $t('c.save') }}</v-btn>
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
            <div class="min0"><div class="font-weight-medium wrap">{{ l.description }}</div><div class="small muted">{{ $t(`est.type.${l.line_type}`) }} · {{ qtyText(l) }}</div></div>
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
          <div v-if="aZero" class="alert-soft zero mt-3" role="alert" data-testid="zero-price"><v-icon icon="mdi-alert-outline" size="18" />{{ $t('est.zeroPrice', { n: aZero }) }}</div>
          <v-checkbox v-if="aFree.length" v-model="a.zeroOk" :label="$t('zp.tick', { n: aFree.map((l) => l.description).join(', ') })" hide-details color="primary" data-testid="zero-ok" />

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

    <v-dialog :model-value="!!printDoc" max-width="900" class="dlg-view" @update:model-value="(v) => { if (!v) printDoc = null; }">
      <v-card v-if="printDoc">
        <v-card-text class="pa-4"><PrintDoc v-bind="printDoc" :locale="docLang" /></v-card-text>
        <v-card-actions class="px-5 pb-4 no-print">
          <DocLangToggle :model-value="docLang" @update:model-value="docPick = $event" />
          <v-spacer />
          <DocShare :doc="printDoc" :phone="job.customer?.phone || ''" :to="job.customer?.name || ''" :text="quoteText" />
          <v-btn variant="text" @click="printDoc = null">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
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
.types :deep(.v-btn) { height: 40px; }
.claim.nop { color: var(--c-warning); background: var(--c-warning-soft); }
.alert-soft.zero { color: var(--c-warning); background: var(--c-warning-soft); font-size: var(--fs-sm); }
.picked { display: flex; align-items: center; gap: var(--sp-2); border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); }
.alert-soft { display: flex; gap: var(--sp-2); align-items: center; font-size: var(--fs-xs); color: var(--c-muted); background: var(--c-hover); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); }
.total { font-size: var(--fs-md); }
.ans { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.lbl { font-size: var(--fs-xs); color: var(--c-muted); margin-bottom: 4px; }
.tn { font-variant-numeric: tabular-nums; }
.was { display: block; font-size: var(--fs-xs); font-weight: 400; color: var(--c-muted); }
.issue-row { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; margin-top: 4px; }
.bar { width: 64px; height: 6px; border-radius: 999px; background: var(--c-hover); overflow: hidden; flex: none; }
.bar > span { display: block; height: 100%; background: var(--c-primary); border-radius: 999px; }
.bar > span.full { background: var(--c-success); }
.claim { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; margin-right: 4px; border-radius: 4px; font-size: 12px; font-weight: 600; background: var(--c-primary-soft); color: var(--c-primary-text); }
.claim-box { border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); }
.claim.diag { background: var(--c-info-soft); color: var(--c-info); }
.wrap { white-space: normal; overflow-wrap: anywhere; }
.sn-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin-top: 4px; overflow-wrap: anywhere; }
.sn-miss { color: var(--c-warning); font-weight: 600; }
@media (max-width: 700px) { .sn-btn { min-height: 40px; } } /* ปุ่มมือถือ ≥ 40px */
@media (max-width: 600px) {
  /* มือถือ: ชื่อ+รายละเอียดเต็มความกว้าง (เดิมถูกบีบเหลือ ~150px ตัดชื่อ) · สถานะ | ยอด แถวล่าง · ปุ่มแก้/ลบ ใต้สุด */
  .line { grid-template-columns: auto minmax(0, 1fr) auto; row-gap: var(--sp-2); align-items: start; }
  .line .min0 { grid-column: 2 / -1; }
  .line .meta { white-space: normal; overflow-wrap: anywhere; }
  .line .chip { grid-column: 2; grid-row: 2; justify-self: start; align-self: center; }
  .line .amt { grid-column: 3; grid-row: 2; align-self: center; min-width: 0; }
  .line .acts { grid-column: 2 / -1; grid-row: 3; }
  .line .acts:empty { display: none; }
  .ans { grid-template-columns: minmax(0, 1fr) auto; }
  .ans .v-btn-group { grid-column: span 2; }
  .form { grid-template-columns: minmax(0, 1fr); } .span2 { grid-column: auto; }
}
</style>
