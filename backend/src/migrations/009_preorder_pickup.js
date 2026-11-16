// 2026-11-17: สั่งจอง/มัดจำ (กฎ G) — ริบมัดจำเมื่อลูกค้ายกเลิก (D17), บันทึกการโทรแจ้งรับของ + วันกำหนดรับ (D18)
// รันซ้ำได้: สร้างตาราง/เพิ่ม column เมื่อยังไม่มีเท่านั้น
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '009_preorder_pickup',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('deposit_forfeits')) {
      await qi.createTable('deposit_forfeits', {
        id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
        order_id: { type: T.INTEGER, allowNull: false },
        forfeit_date: { type: T.DATEONLY, allowNull: false },
        amount_thb: { type: T.DECIMAL(18, 2), allowNull: false },
        rate_lak: { type: T.DECIMAL(18, 6), allowNull: true },
        rate_usd: { type: T.DECIMAL(18, 6), allowNull: true },
        reason: { type: T.STRING(255), allowNull: false },
        user_id: { type: T.INTEGER, allowNull: true },
        created_at: { type: T.DATE, allowNull: false },
      });
      await qi.addIndex('deposit_forfeits', ['forfeit_date'], { name: 'deposit_forfeits_date' });
      await qi.addIndex('deposit_forfeits', ['order_id'], { name: 'deposit_forfeits_order', unique: true });
    }
    if (!tables.includes('order_contacts')) {
      await qi.createTable('order_contacts', {
        id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
        order_id: { type: T.INTEGER, allowNull: false },
        note: { type: T.STRING(255), allowNull: true },
        user_id: { type: T.INTEGER, allowNull: true },
        created_at: { type: T.DATE, allowNull: false },
      });
      await qi.addIndex('order_contacts', ['order_id'], { name: 'order_contacts_order' });
    }
    const so = await qi.describeTable('sales_orders');
    if (!so.pickup_deadline) await qi.addColumn('sales_orders', 'pickup_deadline', { type: T.DATEONLY, allowNull: true });
  },
};
