// 2026-11-27 (audit MED-4, กฎ C47): คืนของให้ supplier หลังจ่ายครบ → บันทึก "รับเงินคืนจาก supplier" เข้าบัญชีเงิน
// supplier_payments.type = payment | refund · cash_transactions.source เพิ่ม supplier_refund
// รันซ้ำได้ · เพิ่มคอลัมน์ค่าเริ่มต้น payment + ขยาย ENUM อย่างเดียว ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

const SOURCES = ['sale', 'deposit', 'refund', 'change', 'supplier_payment', 'supplier_refund', 'landed_cost', 'expense', 'income', 'transfer'];

module.exports = {
  name: '023_supplier_refund',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('supplier_payments')) {
      const have = await qi.describeTable('supplier_payments');
      if (!have.type) await qi.addColumn('supplier_payments', 'type', { type: T.ENUM('payment', 'refund'), allowNull: false, defaultValue: 'payment' });
    }
    if (tables.includes('cash_transactions')) {
      const have = await qi.describeTable('cash_transactions');
      if (!String(have.source?.type || '').includes('supplier_refund')) {
        await sequelize.query(`ALTER TABLE cash_transactions MODIFY source ENUM(${SOURCES.map((s) => `'${s}'`).join(',')}) NOT NULL`);
      }
    }
  },
};
