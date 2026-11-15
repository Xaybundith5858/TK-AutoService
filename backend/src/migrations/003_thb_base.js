// 2026-11-15: เปลี่ยนสกุลฐานเป็น THB (กฎ E1–E13)
// - คอลัมน์เงินฐาน *_lak (BIGINT กีบ) → *_thb DECIMAL(18,2) บาท, ราคา/ต้นทุน/วงเงิน/ค่าบริการ → DECIMAL(18,2)
// - ลบราคาบาทรายสินค้าของกฎ D12 (price_currency, fx_*) เพราะทุกสินค้าเป็นบาทแล้ว
// - ตาราง currencies + exchange_rates แบบเก็บประวัติ, payments.client_ref, payment_lines.rate_id, เรตสแนปช็อตของเอกสาร
// ค่ากีบเดิมแปลงเป็นบาทไม่ได้ (ไม่มีเรตที่ถูกต้อง) จึงยอมรันเฉพาะเมื่อยังไม่มีข้อมูลซื้อขาย — ฐานจริง ณ วันที่เขียนมีแต่ข้อมูลตั้งต้น
// รันซ้ำได้: ทุกขั้นตรวจสภาพก่อนทำ
const { DataTypes: T } = require('sequelize');

const BUSINESS_TABLES = [
  'products', 'customers', 'quotations', 'sales_orders', 'payments', 'purchase_orders', 'goods_receipts',
  'supplier_payments', 'stock_lots', 'stock_movements', 'finance_entries', 'cash_transactions',
];
const PLAIN_MONEY = { products: ['cost_price', 'price_retail', 'price_wholesale', 'price_dealer'], services: ['price'], customers: ['credit_limit'] };
const D12_COLUMNS = { products: ['price_currency', 'fx_retail', 'fx_wholesale', 'fx_dealer'], sales_order_items: ['fx_currency', 'fx_unit_price', 'fx_rate'], quotation_items: ['fx_currency', 'fx_unit_price', 'fx_rate'] };
const SNAPSHOT_TABLES = ['deliveries', 'sales_returns', 'finance_entries'];

const CURRENCIES = [
  { code: 'THB', name: 'Thai Baht', decimals: 2, rate_mode: 'base', due_step: '0.01', change_step: '1.00', is_base: true },
  { code: 'LAK', name: 'Lao Kip', decimals: 0, rate_mode: 'per_base', due_step: '1000.00', change_step: '1000.00', is_base: false },
  { code: 'USD', name: 'US Dollar', decimals: 2, rate_mode: 'to_base', due_step: '0.01', change_step: '1.00', is_base: false },
];

async function hasRows(sequelize, table, where = '') {
  const [[r]] = await sequelize.query(`SELECT COUNT(*) AS n FROM \`${table}\` ${where}`);
  return Number(r.n) > 0;
}

module.exports = {
  name: '003_thb_base',
  CURRENCIES,
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName));
    const has = (t) => tables.includes(t);
    const desc = {};
    for (const t of tables) desc[t] = await qi.describeTable(t);

    const lakCols = tables.flatMap((t) => Object.keys(desc[t]).filter((c) => c.endsWith('_lak')).map((c) => [t, c]));
    if (lakCols.length) {
      for (const t of BUSINESS_TABLES) if (has(t) && (await hasRows(sequelize, t))) throw new Error(`003_thb_base: table ${t} has data; LAK amounts cannot be converted to THB automatically`);
      if (has('services') && (await hasRows(sequelize, 'services', 'WHERE price <> 0'))) throw new Error('003_thb_base: services have LAK prices; set them to 0 first');
    }

    // 1) *_lak → *_thb
    for (const [t, c] of lakCols) {
      const to = c.replace(/_lak$/, '_thb');
      if (desc[t][to]) await sequelize.query(`ALTER TABLE \`${t}\` DROP COLUMN \`${c}\``); // ฐานใหม่: model สร้าง _thb แล้ว ส่วน _lak มาจาก migration เก่า
      else await sequelize.query(`ALTER TABLE \`${t}\` CHANGE \`${c}\` \`${to}\` DECIMAL(18,2) NOT NULL DEFAULT 0`);
    }
    // 2) ราคา/ต้นทุน/วงเงิน/ค่าบริการ
    for (const [t, cols] of Object.entries(PLAIN_MONEY)) {
      if (!has(t)) continue;
      for (const c of cols) if (desc[t][c] && /bigint/i.test(desc[t][c].type)) await sequelize.query(`ALTER TABLE \`${t}\` MODIFY \`${c}\` DECIMAL(18,2) NOT NULL DEFAULT 0`);
    }
    // 3) ลบคอลัมน์ของกฎ D12
    for (const [t, cols] of Object.entries(D12_COLUMNS)) {
      if (!has(t)) continue;
      for (const c of cols) if (desc[t][c]) await qi.removeColumn(t, c);
    }
    // 4) สกุลเงิน
    if (!has('currencies')) {
      await qi.createTable('currencies', {
        code: { type: T.CHAR(3), primaryKey: true },
        name: { type: T.STRING(50), allowNull: false },
        decimals: { type: T.TINYINT, allowNull: false, defaultValue: 2 },
        rate_mode: { type: T.ENUM('base', 'per_base', 'to_base'), allowNull: false },
        due_step: { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0.01 },
        change_step: { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 1 },
        is_base: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
        is_active: { type: T.BOOLEAN, allowNull: false, defaultValue: true },
        created_at: { type: T.DATE, allowNull: false }, updated_at: { type: T.DATE, allowNull: false },
      });
    }
    for (const c of CURRENCIES) {
      await sequelize.query(
        `INSERT IGNORE INTO currencies (code, name, decimals, rate_mode, due_step, change_step, is_base, is_active, created_at, updated_at)
         VALUES (:code, :name, :decimals, :rate_mode, :due_step, :change_step, :is_base, 1, NOW(), NOW())`, { replacements: c });
    }
    // 5) ประวัติเรต: ตารางเดิม (1 ค่าต่อวัน เขียนทับได้) → ตารางใหม่แบบเพิ่มอย่างเดียว
    if (has('exchange_rates') && desc.exchange_rates.rate_date) {
      if (await hasRows(sequelize, 'exchange_rates')) throw new Error('003_thb_base: old exchange_rates has data (LAK-based rates); clear it manually after review');
      await qi.dropTable('exchange_rates');
    }
    const fresh = (await qi.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName));
    if (!fresh.includes('exchange_rates')) {
      await qi.createTable('exchange_rates', {
        id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
        currency: { type: T.CHAR(3), allowNull: false, references: { model: 'currencies', key: 'code' } },
        rate: { type: T.DECIMAL(18, 6), allowNull: false },
        prev_rate: { type: T.DECIMAL(18, 6), allowNull: true },
        effective_at: { type: T.DATE, allowNull: false },
        note: { type: T.STRING(255), allowNull: true },
        user_id: { type: T.INTEGER, allowNull: false, references: { model: 'users', key: 'id' } },
        created_at: { type: T.DATE, allowNull: false },
      });
      await qi.addIndex('exchange_rates', ['currency', 'effective_at']);
    }
    // 6) คอลัมน์ใหม่
    const add = async (t, c, spec) => { const d = await qi.describeTable(t); if (!d[c]) await qi.addColumn(t, c, spec); };
    if (has('payments')) await add('payments', 'client_ref', { type: T.STRING(40), allowNull: true, unique: true });
    if (has('payment_lines')) await add('payment_lines', 'rate_id', { type: T.INTEGER, allowNull: true });
    for (const t of SNAPSHOT_TABLES) {
      if (!has(t)) continue;
      await add(t, 'rate_lak', { type: T.DECIMAL(18, 6), allowNull: true });
      await add(t, 'rate_usd', { type: T.DECIMAL(18, 6), allowNull: true });
    }
    // ค่าเริ่มต้นสกุลของ supplier/รายการเงิน เป็น THB
    for (const t of ['suppliers', 'purchase_orders', 'landed_costs', 'supplier_payments', 'payment_lines', 'finance_entries', 'cash_transactions']) {
      if (has(t) && desc[t].currency) await sequelize.query(`ALTER TABLE \`${t}\` MODIFY currency ENUM('LAK','THB','USD') NOT NULL DEFAULT 'THB'`);
    }
  },
};
