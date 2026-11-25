// สิทธิ์ต่อบทบาท — ดู docs/SYSTEM_DESIGN.md หัวข้อ 5
const ALL = [
  'users.manage', 'settings.manage', 'rates.manage',
  'products.manage', 'customers.manage', 'suppliers.manage',
  'purchase.view', 'purchase.manage', 'purchase.receive', 'purchase.pay',
  'stock.view', 'stock.manage',
  'sales.view', 'sales.manage', 'sales.pay', 'sales.approve_credit', 'sales.price_override',
  'jobs.view', 'jobs.manage', 'jobs.work', 'jobs.approve', // jobs.approve: อนุญาตเริ่มซ่อมโดยมัดจำไม่ครบ (RQ-1)
  'finance.view', 'finance.manage',
  'cost.view', 'reports.sales', 'reports.finance',
];

const ROLES = {
  owner: ALL,
  manager: ALL.filter((p) => !['users.manage', 'settings.manage'].includes(p)),
  sales: ['customers.manage', 'sales.view', 'sales.manage', 'sales.pay', 'stock.view', 'jobs.view', 'jobs.manage'],
  warehouse: ['products.manage', 'purchase.view', 'purchase.receive', 'stock.view', 'stock.manage', 'jobs.view'], // jobs.view: เปิดงานซ่อมเพื่อเบิกอะไหล่ (RQ-10) ไม่เห็นราคา
  technician: ['stock.view', 'jobs.work'],
  accountant: [
    'rates.manage', 'sales.view', 'sales.pay', 'purchase.view', 'purchase.pay', 'stock.view', 'jobs.view',
    'finance.view', 'finance.manage', 'cost.view', 'reports.sales', 'reports.finance',
  ],
  // ผู้ตรวจบัญชีภายนอก: ดูได้อย่างเดียว (รายงาน, ชุดข้อมูลบัญชี, ต้นทุน, การเงิน) บันทึก/แก้/ยกเลิกอะไรไม่ได้
  auditor: ['sales.view', 'purchase.view', 'stock.view', 'jobs.view', 'finance.view', 'cost.view', 'reports.sales', 'reports.finance'],
};

const can = (role, perm) => (ROLES[role] || []).includes(perm);

module.exports = { ALL, ROLES, can, ROLE_NAMES: Object.keys(ROLES) };
