// งานซ่อม Phase R-4: ค่าคอมช่าง (กฎ R6 / RQ-3)
// users.commission_bp = % คอมจากค่าแรง เป็น basis point (1,000 = 10%) ค่าตั้งต้น 0 = ไม่คิดคอม
// users.salary_thb = เงินเดือน (ข้อมูลอ้างอิง ระบบไม่จ่ายเงินเดือน)
// job_technicians.share_bp = สัดส่วนของช่างในงาน (รวม 10,000) ว่าง = แบ่งเท่ากัน
// เพิ่มอย่างเดียว รันซ้ำได้ ไม่แตะข้อมูลเดิม
const { DataTypes: T } = require('sequelize');

module.exports = {
  name: '019_technician_commission',
  async up(sequelize) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    const add = async (table, cols) => {
      if (!tables.includes(table)) return;
      const have = await qi.describeTable(table);
      for (const [k, v] of Object.entries(cols)) if (!have[k]) await qi.addColumn(table, k, v);
    };
    await add('users', {
      commission_bp: { type: T.INTEGER, allowNull: false, defaultValue: 0 },
      salary_thb: { type: T.DECIMAL(18, 2), allowNull: true },
    });
    await add('job_technicians', { share_bp: { type: T.INTEGER, allowNull: true } });
  },
};
