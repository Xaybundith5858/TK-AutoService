// ใบทดสอบหัวฉีดทีละหัว ก่อน/หลังซ่อม (กฎ C95) · ไม่แตะเงิน/stock · จุดทดสอบ = check_items kind injector (ร้านแก้ได้)
const Decimal = require('decimal.js');
const { Op, tx, JobInjector, JobInjectorTest, CheckItem, User } = require('../models');
const { bad, conflict } = require('../utils/errors');
const money = require('../utils/money');
const common = require('./commonService');

const MAX = 24;
const PHASES = ['before', 'after'];
const RESULTS = ['pass', 'repair', 'replace'];
const FIELDS = { brand: 60, part_no: 60, serial: 80 };

const forJob = (jobId) => JobInjector.findAll({
  where: { job_id: jobId }, order: [['position', 'ASC']],
  include: [{ model: JobInjectorTest, as: 'tests', include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }] }],
});

function reading(v, name) {
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (!s) return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) throw bad('INVALID_NUMBER', `${name} must be 0 or more with up to 2 decimals`, { field: name });
  return new Decimal(s).toNumber();
}

/** ค่าที่วัด: เก็บชื่อ/หน่วย ณ วันทดสอบ แก้ข้อมูลหลักทีหลังไม่กระทบใบเก่า */
function readingsOf(input, old, items, name) {
  if (!Array.isArray(input)) throw bad('INVALID_VALUE', `${name} must be a list`, { field: name });
  const before = new Map((old || []).map((r) => [r.item_id, r]));
  const out = new Map();
  for (const x of input) {
    const id = money.int(x?.item_id, `${name}.item_id`, 1);
    const it = before.get(id) || items.get(id);
    if (!it) throw bad('INVALID_LINE', 'Unknown test point', { field: name });
    const value = reading(x.value, name);
    if (value != null) out.set(id, { item_id: id, name: it.name, name_th: it.name_th || null, name_en: it.name_en || null, unit: it.unit || null, value });
  }
  return [...out.values()];
}

/**
 * บันทึกเฉพาะหัวที่ส่งมา: rows [{ position, brand, part_no, serial, before: { result, readings, note } | null, after: … }]
 * before/after ไม่ส่ง = ไม่แตะ · ว่างทั้งหมด = ลบผลรอบนั้น · remove [position] ลบหัวที่ยังไม่มีผล
 */
function save(jobId, data, user) {
  const flow = require('./repairFlowService');
  return tx(null, async (t) => {
    const job = await flow.lockOpen(jobId, t);
    await flow.assertHandsOn(job, user, t);
    const rows = data.rows ?? [];
    const remove = data.remove ?? [];
    if (!Array.isArray(rows) || !Array.isArray(remove) || rows.length > MAX) throw bad('INVALID_VALUE', 'rows must be a list', { field: 'rows' });
    const items = new Map((await CheckItem.findAll({ where: { kind: 'injector', is_active: true }, transaction: t })).map((x) => [x.id, x]));
    const have = new Map((await JobInjector.findAll({ where: { job_id: job.id }, include: [{ model: JobInjectorTest, as: 'tests' }], transaction: t })).map((x) => [x.position, x]));
    const log = [];
    for (const p of remove) {
      const row = have.get(money.int(p, 'remove', 1, MAX));
      if (!row) continue;
      if (row.tests.length) throw conflict('INJECTOR_TESTED', 'This injector already has a result; clear it first', { position: row.position });
      await row.destroy({ transaction: t });
      have.delete(row.position);
      log.push({ position: row.position, removed: true });
    }
    for (const [i, x] of rows.entries()) {
      const position = money.int(x?.position, `rows[${i}].position`, 1, MAX);
      const patch = {};
      for (const [k, max] of Object.entries(FIELDS)) if (x[k] !== undefined) patch[k] = String(x[k] ?? '').trim().slice(0, max) || null;
      let row = have.get(position);
      if (row) await row.update(patch, { transaction: t });
      else { row = await JobInjector.create({ job_id: job.id, position, ...patch, user_id: user.id }, { transaction: t }); row.tests = []; have.set(position, row); }
      const entry = { position, ...patch };
      for (const phase of PHASES) {
        if (x[phase] === undefined) continue;
        const old = row.tests.find((r) => r.phase === phase);
        const d = x[phase] || {};
        const result = d.result == null || d.result === '' ? null : common.oneOf(d.result, RESULTS, `rows[${i}].${phase}.result`);
        const readings = readingsOf(d.readings ?? [], old?.readings, items, `rows[${i}].${phase}.readings`);
        const note = String(d.note ?? '').trim().slice(0, 255) || null;
        const empty = !result && !readings.length && !note;
        if (empty && !old) continue;
        if (phase === 'after' && !empty && !job.started_at) throw conflict('NOT_STARTED', 'Start the repair before testing after repair');
        const was = old ? { result: old.result, readings: old.readings, note: old.note } : null;
        if (was && JSON.stringify([was.result, was.readings.map((r) => [r.item_id, r.value]), was.note]) === JSON.stringify([result, readings.map((r) => [r.item_id, r.value]), note])) continue;
        if (empty) await old.destroy({ transaction: t });
        else if (old) await old.update({ result, readings, note, user_id: user.id }, { transaction: t });
        else await JobInjectorTest.create({ injector_id: row.id, phase, result, readings, note, user_id: user.id }, { transaction: t });
        entry[phase] = { before: was, after: empty ? null : { result, readings, note } };
      }
      log.push(entry);
    }
    if (log.length) await common.audit(user, 'injector_test', 'job_order', job.id, { injectors: log }, t);
    return job.id;
  });
}

/** ตรวจหัวฉีดไปแล้วหรือยัง (C94: ลูกค้าไม่ซ่อมก็ยังต้องจ่ายค่าตรวจ) */
const tested = async (jobId, t) => {
  const ids = (await JobInjector.findAll({ where: { job_id: jobId }, attributes: ['id'], raw: true, transaction: t })).map((x) => x.id);
  return ids.length > 0 && (await JobInjectorTest.count({ where: { injector_id: { [Op.in]: ids } }, transaction: t })) > 0;
};

module.exports = { forJob, save, tested };
