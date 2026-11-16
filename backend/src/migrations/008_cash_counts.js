// 2026-11-16: ปิดยอดประจำวัน — บันทึกยอดเงินที่นับได้จริงต่อบัญชีต่อวัน (กฎ C21)
// เก็บเป็นประวัติ เพิ่มอย่างเดียว (นับซ้ำ = แถวใหม่ ใช้แถวล่าสุด) · ไม่ลง ledger เงิน · รันซ้ำได้ สร้างตารางเท่านั้น
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '008_cash_counts',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('cash_counts')) return;
    await qi.createTable('cash_counts', {
      id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
      count_date: { type: T.DATEONLY, allowNull: false },
      account_id: { type: T.INTEGER, allowNull: false },
      currency: { type: T.ENUM('LAK', 'THB', 'USD'), allowNull: false },
      system_amount: { type: T.DECIMAL(18, 2), allowNull: false },
      counted_amount: { type: T.DECIMAL(18, 2), allowNull: false },
      difference: { type: T.DECIMAL(18, 2), allowNull: false },
      note: { type: T.STRING(255), allowNull: true },
      user_id: { type: T.INTEGER, allowNull: true },
      created_at: { type: T.DATE, allowNull: false },
    });
    await qi.addIndex('cash_counts', ['count_date', 'account_id'], { name: 'cash_counts_date_account' });
  },
};
