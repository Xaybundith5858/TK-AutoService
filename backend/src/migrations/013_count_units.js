// 2026-11-20: หน่วยนับสินค้าตั้งต้น ຊິ້ນ / ຄູ່ / ຊຸດ (ตารางหน่วยเดิมมีแต่หน่วยสเปก inch, mm, W …)
// รันซ้ำได้ · เพิ่มเฉพาะที่ยังไม่มี · ไม่แก้หน่วยเดิม
const COUNT_UNITS = ['ຊິ້ນ', 'ຄູ່', 'ຊຸດ'];

module.exports = {
  name: '013_count_units',
  COUNT_UNITS,
  async up(sequelize, t) {
    const tables = (await sequelize.getQueryInterface().showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('units')) return;
    for (const name of COUNT_UNITS) {
      await sequelize.query('INSERT IGNORE INTO units (name, is_active, created_at, updated_at) VALUES (?, 1, NOW(), NOW())', { replacements: [name], transaction: t });
    }
  },
};
