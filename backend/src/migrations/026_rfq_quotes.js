// 2026-11-30 จัดซื้อ P2 (กฎ D47): ใบขอราคา (RFQ) หลาย supplier + ใบเสนอราคา + เลือกต่อรายการ → สร้าง PO
// ตารางใหม่ (rfqs, rfq_items, rfq_suppliers, supplier_quotes, supplier_quote_items) สร้างโดย sync หลัง migration
// ที่นี่เพิ่มเฉพาะคอลัมน์อ้างอิงในตารางเดิม · รันซ้ำได้ · ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '026_rfq_quotes',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (tables.includes('purchase_orders')) {
      const have = await qi.describeTable('purchase_orders');
      if (!have.rfq_id) await qi.addColumn('purchase_orders', 'rfq_id', { type: T.INTEGER, allowNull: true });
    }
    if (tables.includes('purchase_order_items')) {
      const have = await qi.describeTable('purchase_order_items');
      if (!have.quote_item_id) await qi.addColumn('purchase_order_items', 'quote_item_id', { type: T.INTEGER, allowNull: true });
    }
  },
};
