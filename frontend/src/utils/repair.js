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
export const NEEDS = [
  { key: 'pending_quote', tone: 'warning', icon: 'mdi-file-document-edit-outline' },
  { key: 'pending_approval', tone: 'warning', icon: 'mdi-account-clock-outline', hideIn: 'awaiting_approval' },
  { key: 'pending_deposit', tone: 'warning', icon: 'mdi-cash-clock' },
  { key: 'pending_parts', tone: 'info', icon: 'mdi-package-variant', hideIn: 'awaiting_parts' },
  { key: 'qc_pending', tone: 'warning', icon: 'mdi-shield-search', card: false },
  { key: 'qc_failed', tone: 'error', icon: 'mdi-shield-alert-outline', card: false },
  { key: 'ready', tone: 'success', icon: 'mdi-car-key', card: false },
  { key: 'overdue', tone: 'error', icon: 'mdi-alarm', card: false },
];
export const cardNeeds = (j) => NEEDS.filter((x) => x.card !== false && x.hideIn !== j.repair_status && (j.attention || []).includes(x.key));

export const plateOf = (v) => v?.plate || '–';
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
