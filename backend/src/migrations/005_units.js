// 2026-11-15: ตารางหน่วยนับ (units) ให้จัดการได้ที่ ຂໍ້ມູນຫຼັກ › ໜ່ວຍ
// เติมจากหน่วยที่ใช้อยู่แล้วในสินค้าและช่องสเปกของหมวด · รันซ้ำได้ ไม่ลบข้อมูล
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '005_units',
  async up(sequelize, t) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('units')) {
      await qi.createTable('units', {
        id: { type: T.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: T.STRING(30), allowNull: false, unique: true },
        is_active: { type: T.BOOLEAN, allowNull: false, defaultValue: true },
        created_at: { type: T.DATE, allowNull: false }, updated_at: { type: T.DATE, allowNull: false },
      });
    }
    const names = new Set();
    if (tables.includes('products')) {
      const [rows] = await sequelize.query("SELECT DISTINCT TRIM(unit) AS u FROM products WHERE unit IS NOT NULL AND TRIM(unit) <> ''", { transaction: t });
      for (const r of rows) names.add(r.u);
    }
    if (tables.includes('categories')) {
      const [rows] = await sequelize.query('SELECT spec_schema FROM categories', { transaction: t });
      for (const r of rows) {
        const schema = typeof r.spec_schema === 'string' ? JSON.parse(r.spec_schema || '[]') : (r.spec_schema || []);
        for (const s of schema) if (s.unit && String(s.unit).trim()) names.add(String(s.unit).trim());
      }
    }
    for (const name of names) {
      await sequelize.query('INSERT IGNORE INTO units (name, is_active, created_at, updated_at) VALUES (?, 1, NOW(), NOW())', { replacements: [name.slice(0, 30)], transaction: t });
    }
  },
};
