// 2026-11-15: ราคาสินค้าตั้งเป็น THB ได้ (D12), เก็บราคาสกุลเดิมในรายการขาย, เศษไม่ทอนในใบรับเงิน (D14)
// ทุกคอลัมน์เป็นของใหม่ มีค่าเริ่มต้น ไม่แตะข้อมูลเดิม (ช่องทาง qr เดิมยังอ่านได้ ระบบรับเป็น transfer)
const { DataTypes: T } = require('sequelize');

async function addColumn(qi, table, column, spec) {
  const cols = await qi.describeTable(table);
  if (!cols[column]) await qi.addColumn(table, column, spec);
}

module.exports = {
  name: '002_thb_prices_and_change',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    await addColumn(qi, 'products', 'price_currency', { type: T.ENUM('LAK', 'THB'), allowNull: false, defaultValue: 'LAK' });
    for (const c of ['fx_retail', 'fx_wholesale', 'fx_dealer']) await addColumn(qi, 'products', c, { type: T.DECIMAL(18, 2), allowNull: true });
    for (const table of ['sales_order_items', 'quotation_items']) {
      await addColumn(qi, table, 'fx_currency', { type: T.STRING(3), allowNull: true });
      await addColumn(qi, table, 'fx_unit_price', { type: T.DECIMAL(18, 2), allowNull: true });
      await addColumn(qi, table, 'fx_rate', { type: T.DECIMAL(18, 6), allowNull: true });
    }
    await addColumn(qi, 'payments', 'rounding_lak', { type: T.BIGINT, allowNull: false, defaultValue: 0 });
  },
};
