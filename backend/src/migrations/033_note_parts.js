// 2026-12-26 แจ้งปัญหา: อะไหล่ที่ควรใช้ได้หลายรายการ (กฎ C89) · รันซ้ำได้
// job_note_parts = 1 แถวต่ออะไหล่ · ของเดิม (job_notes.product_id/product_qty) คัดลอกมาเป็นรายการแรก คอลัมน์เดิมยังอยู่
const TABLE = `CREATE TABLE IF NOT EXISTS job_note_parts (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, note_id INT NOT NULL, product_id INT NOT NULL, qty INT NOT NULL,
  created_at DATETIME NOT NULL, UNIQUE KEY job_note_parts_note_id_product_id (note_id, product_id), KEY job_note_parts_product_id (product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

module.exports = {
  name: '033_note_parts',
  async up(sequelize) {
    const tables = (await sequelize.getQueryInterface().showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    if (!tables.includes('job_notes')) return;
    await sequelize.query(TABLE);
    await sequelize.query(`INSERT INTO job_note_parts (note_id, product_id, qty, created_at)
      SELECT n.id, n.product_id, COALESCE(n.product_qty, 1), n.created_at FROM job_notes n
      WHERE n.product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM job_note_parts p WHERE p.note_id = n.id)`);
  },
};
