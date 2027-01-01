// "ถึงคิวใคร" (กฎ C90): งานซ่อมที่คนนี้ต้องลงมือตอนนี้ → เลขที่เมนู ງານສ້ອມ, ตัวกรองบนกระดาน, หน้าแรกช่าง ใช้ชุดเดียวกัน
// คิดจากสถานะจริงของงาน เลขลดเมื่อทำเสร็จ ไม่ใช่เมื่ออ่านแจ้งเตือน · ไม่เก็บสถานะซ้ำ ไม่มียอดเงิน
const { Op, JobOrder, JobTechnician, JobEstimateLine, JobPartRequest, User } = require('../models');
const { can } = require('../config/permissions');

const ids = (rows) => rows.map((r) => r.id);
const waitsQuote = (n) => ['pending_quote', 'pending_approval', 'pending_deposit'].some((k) => n.includes(k));

/** ช่างทำครบแล้ว ร้านไม่บังคับ QC → เหลือปิดบิล */
async function repairedNoQc(jobs) {
  const out = new Set();
  if (!jobs.length) return out;
  const lines = await JobEstimateLine.findAll({ where: { job_id: { [Op.in]: ids(jobs) }, line_type: 'labor', status: 'approved', is_diagnosis: false }, attributes: ['job_id', 'work_done_at'], raw: true });
  const { testState } = require('./technicianWorkService');
  for (const j of jobs) {
    const mine = lines.filter((l) => l.job_id === j.id);
    if (mine.some((l) => !l.work_done_at)) continue;
    const s = await testState(j);
    if (s.required ? s.state === 'pass' : mine.length > 0) out.add(j.id);
  }
  return out;
}

/** rows ต้องมี attention + can_start แล้ว (jobService.list / count) → Set ของ job.id ที่ถึงคิวผู้ใช้คนนี้ */
async function turns(rows, qc, need, user, runningJobId) {
  const out = new Set();
  const jobs = rows.filter((r) => r.job_type === 'repair' && !['delivered', 'cancelled'].includes(r.repair_status));
  const boss = can(user.role, 'jobs.approve');
  const front = can(user.role, 'jobs.manage') && !boss;
  const store = can(user.role, 'stock.manage') && !boss;
  const works = can(user.role, 'jobs.work');
  if (!jobs.length || !(boss || front || store || works)) return out;
  const where = { job_id: { [Op.in]: ids(jobs) } };
  // ร้านไม่มีฝ่ายขาย/คลัง → ผู้จัดการทำแทน (หลักเดียวกับผู้รับแจ้งเตือน)
  const has = async (role) => (await User.count({ where: { role, is_active: true } })) > 0;
  const [team, asked, sales, warehouse, repaired] = await Promise.all([
    JobTechnician.findAll({ where, attributes: ['job_id', 'user_id'], raw: true }),
    JobPartRequest.findAll({ where: { ...where, status: 'requested' }, attributes: ['job_id'], raw: true }),
    boss ? has('sales') : true, boss ? has('warehouse') : true,
    repairedNoQc(jobs.filter((j) => j.started_at && !j.closed_at && !qc.has(j.id))),
  ]);
  const teamed = new Set(team.map((x) => x.job_id));
  const own = new Set(team.filter((x) => x.user_id === user.id).map((x) => x.job_id));
  const requested = new Set(asked.map((x) => x.job_id));
  for (const j of jobs) {
    const n = need.get(j.id) || [];
    const q = qc.get(j.id);
    const toClose = !j.closed_at && (q === 'pass' || repaired.has(j.id));
    const noTech = !j.closed_at && !teamed.has(j.id);
    const hands = works && own.has(j.id) && !j.closed_at && (
      j.id === runningJobId || q === 'fail'
      || (j.repair_status === 'repairing' && !j.qc_requested_at && !toClose && !['draft', 'fixed'].includes(q))
      || !!j.get('can_start')
      || (j.repair_status === 'inspecting' && !waitsQuote(n)));
    const decide = n.includes('handover_approval'); // C97: รถห้ามขับ รอผู้จัดการ — หน้าร้านยังทำอะไรไม่ได้
    const counter = noTech || waitsQuote(n) || (n.includes('ready') && !decide) || toClose;
    const check = noTech || n.includes('pending_quote') || n.includes('pending_deposit') || n.includes('qc_pending') || decide;
    if (hands || (front && counter) || (boss && (check || (!sales && counter))) || ((store || (boss && !warehouse)) && requested.has(j.id))) out.add(j.id);
  }
  return out;
}

/** จำนวนงานที่ถึงคิวผู้ใช้คนนี้ (มากับแจ้งเตือนทุก 30 วินาที) */
async function count(user) {
  if (!can(user.role, 'jobs.view') && !can(user.role, 'jobs.work')) return 0;
  const where = { job_type: 'repair', repair_status: { [Op.notIn]: ['delivered', 'cancelled'] } };
  if (!can(user.role, 'jobs.view')) where.id = { [Op.in]: (await JobTechnician.findAll({ where: { user_id: user.id }, attributes: ['job_id'], raw: true })).map((x) => x.job_id) };
  const rows = await JobOrder.findAll({ where });
  return (await mark(rows, user)).size;
}

/** ใส่ attention / can_start / my_turn / my_running ให้ทุกแถว */
async function mark(rows, user, states) {
  const work = require('./technicianWorkService');
  const qc = states || await require('./checkService').boardStates(rows);
  const need = await require('./repairFlowService').attention(rows, qc);
  for (const r of rows) if (need.has(r.id)) r.setDataValue('attention', need.get(r.id));
  const works = can(user.role, 'jobs.work');
  if (works) await work.markReady(rows); // ลูกค้าตอบแล้ว เริ่มซ่อมได้
  const run = works ? await work.runningOf(user.id) : null;
  if (run) for (const r of rows) if (r.id === run.job_id) r.setDataValue('my_running', { ...run, server_time: new Date() });
  const mine = await turns(rows, qc, need, user, run?.job_id);
  for (const r of rows) if (need.has(r.id)) r.setDataValue('my_turn', mine.has(r.id));
  return mine;
}

module.exports = { mark, count };
