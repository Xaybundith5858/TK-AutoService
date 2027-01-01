// แจ้งเตือนในระบบ (W-1): 1 แถวต่อผู้รับ · บันทึกใน transaction เดียวกับเหตุการณ์ · ข้อความแปลที่หน้าจอจาก type + data
// data ห้ามมีราคาหรือเบอร์ลูกค้า (ช่างและคลังได้รับด้วย)
const { Op, User, Vehicle, Notification } = require('../models');
const { bad } = require('../utils/errors');

/** ผู้รับตามบทบาท · ไม่มีคนบทบาทนั้นในร้าน → ผู้จัดการ → เจ้าของ (ร้านเล็กคนเดียวทำหลายหน้าที่) */
async function usersOf(roles, t) {
  const find = (r) => User.findAll({ where: { role: { [Op.in]: r }, is_active: true }, attributes: ['id'], raw: true, transaction: t });
  const out = new Set();
  for (const role of roles) {
    let rows = [];
    for (const r of [...new Set([role, 'manager', 'owner'])]) {
      rows = await find([r]);
      if (rows.length) break;
    }
    rows.forEach((u) => out.add(u.id));
  }
  return [...out];
}

/** แจ้งงานซ่อม: roles และ/หรือ user_ids · ไม่แจ้งคนที่ทำเอง */
async function notifyJob(job, type, { roles = [], user_ids = [], data = {} }, actor, t) {
  const ids = new Set([...(await usersOf(roles, t)), ...user_ids.filter(Boolean).map(Number)]);
  ids.delete(actor?.id);
  if (!ids.size) return;
  const active = await User.findAll({ where: { id: { [Op.in]: [...ids] }, is_active: true }, attributes: ['id'], raw: true, transaction: t });
  const v = job.vehicle_id ? await Vehicle.findByPk(job.vehicle_id, { attributes: ['plate', 'brand', 'model'], transaction: t }) : null;
  const body = { number: job.number, car: v ? v.plate || [v.brand, v.model].filter(Boolean).join(' ') : job.loose_items || '', ...data };
  await Notification.bulkCreate(active.map((u) => ({ user_id: u.id, type, job_id: job.id, data: body, actor_id: actor?.id || null })), { transaction: t });
}

/** todo = งานซ่อมที่ถึงคิวคนนี้ (เลขที่เมนู ງານສ້ອມ, C90) · unread = เรื่องที่ยังไม่อ่าน (เลขบนกระดิ่ง) */
async function list(user) {
  const [todo, unread, rows] = await Promise.all([
    require('./myTurnService').count(user),
    Notification.count({ where: { user_id: user.id, read_at: null } }),
    Notification.findAll({ where: { user_id: user.id }, order: [['id', 'DESC']], limit: 30, include: [{ model: User, as: 'actor', attributes: ['id', 'full_name'] }] }),
  ]);
  return { todo, unread, rows };
}

/** { all: true } หรือ { ids: [..] } หรือ { job_id } (เปิดหน้างาน = อ่านเรื่องของงานนั้นแล้ว) — เฉพาะของตัวเอง */
async function read(data, user) {
  const where = { user_id: user.id, read_at: null };
  if (data.all !== true) {
    if (data.job_id != null) where.job_id = Number(data.job_id) || 0;
    else if (Array.isArray(data.ids)) where.id = { [Op.in]: data.ids.map(Number).filter(Number.isInteger) };
    else throw bad('INVALID_VALUE', 'ids, job_id or all is required', { field: 'ids' });
  }
  await Notification.update({ read_at: new Date() }, { where });
  return list(user);
}

module.exports = { notifyJob, list, read };
