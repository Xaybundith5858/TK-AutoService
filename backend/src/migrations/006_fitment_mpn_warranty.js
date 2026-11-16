// 2026-11-16: ข้อมูลสินค้าชุด A — รถที่ใส่ได้ (product_fitments), รหัสผู้ผลิต/รหัส supplier, ประกันสินค้า
// ประกันถูกคัดลอกไปที่ sales_order_items ตอนขาย · รันซ้ำได้ ไม่ลบข้อมูล (เพิ่ม column/ตารางเท่านั้น)
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '006_fitment_mpn_warranty',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    const addCols = async (table, cols) => {
      if (!tables.includes(table)) return;
      const have = await qi.describeTable(table);
      for (const [name, spec] of Object.entries(cols)) if (!have[name]) await qi.addColumn(table, name, spec);
    };
    const warranty = {
      warranty_months: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
      warranty_km: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
      warranty_terms: { type: T.STRING(255), allowNull: true },
    };
    await addCols('products', {
      mpn: { type: T.STRING(80), allowNull: true },
      supplier_sku: { type: T.STRING(80), allowNull: true },
      ...warranty,
    });
    if (tables.includes('products')) {
      const idx = await qi.showIndex('products');
      if (!idx.some((i) => i.name === 'products_mpn')) await qi.addIndex('products', ['mpn'], { name: 'products_mpn' });
    }
    await addCols('sales_order_items', warranty);

    if (!tables.includes('product_fitments')) {
      await qi.createTable('product_fitments', {
        id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
        product_id: { type: T.INTEGER, allowNull: false },
        make: { type: T.STRING(60), allowNull: false },
        model: { type: T.STRING(60), allowNull: true },
        chassis: { type: T.STRING(60), allowNull: true },
        year_from: { type: T.SMALLINT, allowNull: true },
        year_to: { type: T.SMALLINT, allowNull: true },
        engine: { type: T.STRING(60), allowNull: true },
        drive: { type: T.STRING(20), allowNull: true },
        position: { type: T.STRING(40), allowNull: true },
        note: { type: T.STRING(255), allowNull: true },
        created_at: { type: T.DATE, allowNull: false }, updated_at: { type: T.DATE, allowNull: false },
      });
      await qi.addIndex('product_fitments', ['product_id'], { name: 'product_fitments_product_id' });
      await qi.addIndex('product_fitments', ['make', 'model'], { name: 'product_fitments_make_model' });
    }
  },
};
