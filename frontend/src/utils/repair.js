// งานซ่อม (หมวด J): ขั้นตอนบนกระดาน + ตัวช่วยแสดงผลที่ใช้ร่วมกันระหว่างกระดาน / ใบรับรถ / หน้างาน
// ขั้นตอนที่ย้ายเองได้ต้องตรงกับ REPAIR_MANUAL ใน backend/src/services/jobService.js

/** ช่องบนกระดาน (เรียงตามขั้นตอน) · tone = คลาสสีจาก tokens.css */
export const LANES = [
  { key: 'inspecting', tone: 'neutral', icon: 'mdi-magnify' },
  { key: 'awaiting_approval', tone: 'warning', icon: 'mdi-account-clock-outline' },
  { key: 'awaiting_parts', tone: 'info', icon: 'mdi-package-variant' },
  { key: 'repairing', tone: 'primary', icon: 'mdi-wrench-outline' },
  { key: 'ready', tone: 'success', icon: 'mdi-car-key' },
];
/** ขั้นตอนทั้งหมดในหน้างาน (รวมส่งรถ ซึ่งต้องออกบิลก่อน) */
export const STEPS = [...LANES.map((l) => l.key), 'delivered'];
export const laneOf = (key) => LANES.find((l) => l.key === key);
export const OPEN = LANES.map((l) => l.key);
/** ย้ายกลับไปขั้นก่อนหน้า (แตะพลาดบนแถบขั้นตอน/เมนูการ์ด) → ต้องถามยืนยันก่อน */
export const isBackward = (from, to) => STEPS.indexOf(to) > -1 && STEPS.indexOf(to) < STEPS.indexOf(from);

/** งานรออะไรอยู่ (server คิดให้: repairFlowService.NEEDS) · hideIn = ขั้นบนกระดานที่บอกเรื่องเดียวกันอยู่แล้ว ไม่ติดป้ายซ้ำบนการ์ด */
export const MY_TURN = { key: 'mine', tone: 'primary', icon: 'mdi-hand-pointing-right' }; // ถึงคิวผู้ใช้คนนี้ (my_turn, C90)
export const NEEDS = [
  { key: 'pending_quote', tone: 'warning', icon: 'mdi-file-document-edit-outline' },
  { key: 'pending_approval', tone: 'warning', icon: 'mdi-account-clock-outline', hideIn: 'awaiting_approval' },
  { key: 'pending_deposit', tone: 'warning', icon: 'mdi-cash-clock' },
  { key: 'pending_parts', tone: 'info', icon: 'mdi-package-variant', hideIn: 'awaiting_parts' },
  { key: 'qc_pending', tone: 'warning', icon: 'mdi-shield-search', card: false },
  { key: 'qc_failed', tone: 'error', icon: 'mdi-shield-alert-outline', card: false },
  { key: 'handover_approval', tone: 'error', icon: 'mdi-gavel' },
  { key: 'ready', tone: 'success', icon: 'mdi-car-key', card: false },
  { key: 'overdue', tone: 'error', icon: 'mdi-alarm', card: false },
];
export const cardNeeds = (j) => NEEDS.filter((x) => x.card !== false && x.hideIn !== j.repair_status && (j.attention || []).includes(x.key));

/** ชื่อเรียกงาน: ทะเบียนรถ · รับเฉพาะชิ้นส่วน (C96) = ของที่ลูกค้าถอดมา */
export const plateOf = (j) => j?.vehicle?.plate || j?.loose_items || '–';
export const carOf = (v) => (v ? [v.brand, v.model, v.year].filter(Boolean).join(' ') : '');

/** เวลาที่รถอยู่ในร้านแบบสั้น (นาที / ชม. / วัน) */
export function since(t, from, now = Date.now()) {
  if (!from) return '';
  const min = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60000));
  if (min < 60) return t('rp.agoMin', { n: min });
  if (min < 1440) return t('rp.agoHour', { n: Math.floor(min / 60) });
  return t('rp.agoDay', { n: Math.floor(min / 1440) });
}

/** ตัวอักษรแรกของชื่อช่าง (วงกลมบนการ์ด) */
export const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();

// ----- หน้างานช่าง (T-1…T-3) -----
/** งานซ่อมที่ช่างต้องทำ = ค่าแรงที่อนุมัติ ไม่รวมค่ากวดวิเคราะ (ตรงกับ technicianWorkService.tasksOf) */
export const tasksOf = (j) => (j.estimate_lines || []).filter((l) => l.line_type === 'labor' && l.status === 'approved' && !l.is_diagnosis);
/** ชั่วโมงที่บันทึกแล้วของบรรทัด (ว่าง = ทั้งงาน) · รวมเป็นจำนวนเต็ม ×100 กันทศนิยมเพี้ยน */
export const hoursOf = (j, lineId) => (j.notes || []).filter((n) => n.kind === 'hours' && !n.voided_at && (!lineId || n.estimate_line_id === lineId)).reduce((a, n) => a + Math.round(Number(n.hours) * 100), 0) / 100;
/** ช่างที่กำลังจับเวลารายการนี้ */
export const runningOn = (j, lineId) => (j.work_logs || []).filter((x) => x.estimate_line_id === lineId && !x.ended_at);
/** 5,050 วินาที → 01:24:10 */
export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, '0')).join(':');
}

// ----- ปัญหาที่ช่างแจ้ง (C85–C88) · ค่าตรงกับ backend/src/models URGENCY และ repairFlowService LOCATIONS -----
export const URGENCY = [
  { key: 'normal', tone: 'success', icon: 'mdi-shield-check-outline' },
  { key: 'recommended', tone: 'info', icon: 'mdi-wrench-clock' },
  { key: 'urgent', tone: 'warning', icon: 'mdi-clock-alert-outline' },
  { key: 'critical', tone: 'error', icon: 'mdi-car-off' },
];
export const urgencyOf = (key) => URGENCY.find((u) => u.key === key);
export const ADVICE = ['monitor', 'inspect', 'repair', 'replace'];
export const LOCATIONS = ['front_left', 'front_right', 'rear_left', 'rear_right', 'engine_bay', 'underbody', 'cabin', 'body'];
/** เหตุผลที่แตะเลือก + ที่พิมพ์เอง → ข้อความเดียว */
export const reasonOf = (v, reasons) => [...(v.picks || []).map((id) => reasons.find((r) => r.id === id)?.name), (v.text || '').trim()].filter(Boolean).join(', ').slice(0, 255);
