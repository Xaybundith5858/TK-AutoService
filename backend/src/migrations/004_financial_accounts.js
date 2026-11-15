// 2026-11-15: บัญชีเงินสด/ธนาคารแยกสกุล + โอน/ฝาก/ถอน/แลกเงิน
// - ตาราง financial_accounts (6 บัญชีตั้งต้น: เงินสด THB/LAK/USD, ธนาคาร THB/LAK/USD)
// - cash_transactions.account_id + เติมค่าแถวเดิมจาก method + currency (cash → ลิ้นชัก, อื่น ๆ → ธนาคาร ของสกุลนั้น)
// - cash_transactions.source เพิ่มค่า 'transfer' · ตาราง account_transfers
// รันซ้ำได้: ทุกขั้นตรวจสภาพก่อนทำ ไม่ลบข้อมูล
const { DataTypes: T } = require('sequelize');

const DEFAULT_ACCOUNTS = [
  { code: 'CASH-THB', name: 'ເງິນສົດ ບາດ', type: 'cash', currency: 'THB' },
  { code: 'CASH-LAK', name: 'ເງິນສົດ ກີບ', type: 'cash', currency: 'LAK' },
  { code: 'CASH-USD', name: 'ເງິນສົດ ໂດລາ', type: 'cash', currency: 'USD' },
  { code: 'BANK-THB', name: 'ທະນາຄານ ບາດ', type: 'bank', currency: 'THB' },
  { code: 'BANK-LAK', name: 'ທະນາຄານ ກີບ', type: 'bank', currency: 'LAK' },
  { code: 'BANK-USD', name: 'ທະນາຄານ ໂດລາ', type: 'bank', currency: 'USD' },
].map((a) => ({ ...a, is_default: true, is_active: true }));

const SOURCES = ['sale', 'deposit', 'refund', 'change', 'supplier_payment', 'landed_cost', 'expense', 'income', 'transfer'];
const CUR = { type: T.ENUM('LAK', 'THB', 'USD'), allowNull: false, defaultValue: 'THB' };
const money = { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 };
const rate = { type: T.DECIMAL(18, 6), allowNull: false, defaultValue: 1 };
const ts = { created_at: { type: T.DATE, allowNull: false }, updated_at: { type: T.DATE, allowNull: false } };

/** เติม account_id ของแถว ledger ที่ยังไม่มี ด้วยบัญชีตั้งต้นของ (ประเภท, สกุล) */
async function backfill(sequelize, t) {
  await sequelize.query(`
    UPDATE cash_transactions ct JOIN financial_accounts a
      ON a.currency = ct.currency AND a.is_default = 1 AND a.type = IF(ct.method = 'cash', 'cash', 'bank')
    SET ct.account_id = a.id WHERE ct.account_id IS NULL`, { transaction: t });
}

module.exports = {
  name: '004_financial_accounts',
  DEFAULT_ACCOUNTS,
  backfill,
  async up(sequelize, t) {
    const qi = sequelize.getQueryInterface();
    const tables = () => qi.showAllTables().then((x) => x.map((r) => (typeof r === 'string' ? r : r.tableName)));
    let all = await tables();

    if (!all.includes('financial_accounts')) {
      await qi.createTable('financial_accounts', {
        id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
        code: { type: T.STRING(20), allowNull: false, unique: true },
        name: { type: T.STRING(100), allowNull: false },
        type: { type: T.ENUM('cash', 'bank'), allowNull: false },
        currency: CUR,
        is_default: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
        is_active: { type: T.BOOLEAN, allowNull: false, defaultValue: true },
        opening_balance: money,
        opening_date: { type: T.DATEONLY, allowNull: true },
        bank_name: { type: T.STRING(100), allowNull: true },
        account_no: { type: T.STRING(50), allowNull: true },
        note: { type: T.STRING(255), allowNull: true },
        user_id: { type: T.INTEGER, allowNull: true },
        ...ts,
      });
    }
    for (const a of DEFAULT_ACCOUNTS) {
      await sequelize.query(
        `INSERT INTO financial_accounts (code, name, type, currency, is_default, is_active, opening_balance, created_at, updated_at)
         SELECT :code, :name, :type, :currency, 1, 1, 0, NOW(), NOW() FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM financial_accounts WHERE code = :code)`,
        { replacements: a, transaction: t });
    }

    if (all.includes('cash_transactions')) {
      const d = await qi.describeTable('cash_transactions');
      if (!d.account_id) {
        await qi.addColumn('cash_transactions', 'account_id', { type: T.INTEGER, allowNull: true });
        await qi.addIndex('cash_transactions', ['account_id', 'txn_date']);
      }
      if (!/'transfer'/.test(d.source.type)) {
        await sequelize.query(`ALTER TABLE cash_transactions MODIFY source ENUM(${SOURCES.map((s) => `'${s}'`).join(',')}) NOT NULL`);
      }
      await backfill(sequelize, t);
    }

    all = await tables();
    if (!all.includes('account_transfers')) {
      await qi.createTable('account_transfers', {
        id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
        number: { type: T.STRING(30), allowNull: false, unique: true },
        transfer_date: { type: T.DATEONLY, allowNull: false },
        from_account_id: { type: T.INTEGER, allowNull: false },
        to_account_id: { type: T.INTEGER, allowNull: false },
        from_currency: CUR, from_amount: money, from_rate: rate, from_amount_thb: money,
        to_currency: CUR, to_amount: money, to_rate: rate, to_amount_thb: money,
        fx_diff_thb: money,
        status: { type: T.ENUM('posted', 'void'), allowNull: false, defaultValue: 'posted' },
        note: { type: T.STRING(255), allowNull: true },
        user_id: { type: T.INTEGER, allowNull: true },
        voided_by: { type: T.INTEGER, allowNull: true },
        void_reason: { type: T.STRING(255), allowNull: true },
        client_ref: { type: T.STRING(40), allowNull: true, unique: true },
        ...ts,
      });
    }
  },
};
