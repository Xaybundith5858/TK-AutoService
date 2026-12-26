import { nextTick } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import { useApp } from './stores/app';

const CUSTOMER_READ = ['customers.manage', 'sales.view', 'jobs.view', 'finance.view'];

// perms = ต้องมีอย่างน้อยหนึ่งข้อ (ว่าง = ทุกคนที่ล็อกอิน)
const page = (path, name, component, perms = [], props = false) => ({ path, name, component, meta: { perms }, props });

const routes = [
  { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
  {
    path: '/',
    component: () => import('./layouts/AppLayout.vue'),
    children: [
      page('', 'dashboard', () => import('./views/HomeView.vue')),
      page('sell', 'sell', () => import('./views/PosView.vue'), ['sales.manage']),
      page('sell/order', 'sell-order', () => import('./views/SaleFormView.vue'), ['sales.manage'], { mode: 'order' }),
      page('orders', 'orders', () => import('./views/OrdersView.vue'), ['sales.view']),
      page('orders/:id', 'order', () => import('./views/OrderDetailView.vue'), ['sales.view'], true),
      page('quotations', 'quotations', () => import('./views/QuotationsView.vue'), ['sales.view']),
      page('quotations/new', 'quotation-new', () => import('./views/SaleFormView.vue'), ['sales.manage'], { mode: 'quotation' }),
      page('jobs', 'jobs', () => import('./views/JobsView.vue'), ['jobs.view', 'jobs.work']),
      page('jobs/new', 'job-new', () => import('./views/SaleFormView.vue'), ['jobs.manage'], { mode: 'job' }),
      page('jobs/:id', 'job', () => import('./views/JobDetailView.vue'), ['jobs.view', 'jobs.work'], true),
      page('repairs', 'repairs', () => import('./views/RepairsBoardView.vue'), ['jobs.view', 'jobs.work']),
      page('repairs/new', 'repair-new', () => import('./views/RepairIntakeView.vue'), ['jobs.manage']),
      page('repairs/:id', 'repair', () => import('./views/RepairDetailView.vue'), ['jobs.view', 'jobs.work'], true),
      page('customers', 'customers', () => import('./views/CustomersView.vue'), CUSTOMER_READ),
      page('customers/:id', 'customer', () => import('./views/CustomerDetailView.vue'), CUSTOMER_READ, true),
      page('products', 'products', () => import('./views/ProductsView.vue')),
      page('products/prices', 'prices', () => import('./views/PriceGridView.vue'), ['sales.price_override']), // ตั้งราคาขายหลายรายการ (C63)
      page('products/warranty', 'warranty-grid', () => import('./views/WarrantyGridView.vue'), ['products.manage']), // ตั้งประกันหลายรายการ (C69)
      page('stock', 'stock', () => import('./views/StockView.vue'), ['stock.view']),
      page('purchases', 'purchases', () => import('./views/PurchasesView.vue'), ['purchase.view']),
      page('purchases/:id', 'purchase', () => import('./views/PurchaseDetailView.vue'), ['purchase.view'], true),
      page('rfqs/:id', 'rfq', () => import('./views/RfqDetailView.vue'), ['purchase.view'], true),
      page('finance', 'finance', () => import('./views/FinanceView.vue'), ['finance.view']),
      page('accountant-pack', 'accountant-pack', () => import('./views/AccountantPackView.vue'), ['reports.finance']),
      page('reports', 'reports', () => import('./views/ReportsView.vue'), ['reports.sales', 'stock.view', 'purchase.view']),
      page('master', 'master', () => import('./views/MasterView.vue'), ['products.manage', 'suppliers.manage', 'stock.manage', 'finance.manage', 'purchase.view']),
      // ศูนย์ช่วยเหลือ (แทนคู่มือเดิม /manual) — ทุกบทบาทเปิดได้ เนื้อหาใน src/help/
      page('help', 'help', () => import('./views/HelpCenterView.vue')),
      page('help/:id', 'help-article', () => import('./views/HelpCenterView.vue'), [], true),
      { path: 'manual', redirect: '/help' },
      page('settings', 'settings', () => import('./views/SettingsView.vue'), ['settings.manage', 'rates.manage', 'users.manage']),
    ],
  },
  // หน้าเต็มจอ ไม่มีเมนู (ต้องล็อกอิน): ใบเสร็จ 80mm และจอลูกค้า (H3, H4)
  { path: '/receipt/:id', name: 'receipt', component: () => import('./views/ReceiptView.vue'), meta: { perms: ['sales.view'] }, props: true },
  { path: '/customer-display', name: 'customer-display', component: () => import('./views/CustomerDisplayView.vue'), meta: { perms: ['sales.manage'] } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

// เปลี่ยนหน้า = เริ่มบนสุด (เดิมค้างตำแหน่งเลื่อนของหน้าก่อน เช่น กด ຕັ້ງລາຄາຂາຍ ท้ายใบรับ แล้วไปโผล่กลางรายการ)
// ย้อนกลับ = ตำแหน่งเดิม · หน้าเดิมเปลี่ยนแค่ ?tab= / ตัวกรอง = ไม่เลื่อน
// ข้อมูลโหลดทีหลัง: รอให้หน้ายาวพอก่อนเลื่อนกลับ (สูงสุด ~2 วินาที)
const waitTall = (saved) => new Promise((done) => {
  let n = 0;
  const tick = () => (document.documentElement.scrollHeight >= saved.top + innerHeight || n++ > 40 ? done(saved) : setTimeout(tick, 50));
  tick();
});
const scrollBehavior = (to, from, saved) => (saved ? waitTall(saved) : to.path === from.path ? false : { top: 0 });
const router = createRouter({ history: createWebHistory(), routes, scrollBehavior });

router.beforeEach((to) => {
  const app = useApp();
  if (app.offline) return true; // App.vue แสดงหน้า "ລະບົບຍັງບໍ່ພ້ອມ" แทน ไม่เด้งไปหน้าเข้าสู่ระบบ
  if (to.meta.public) return app.user && !app.leaving && to.name === 'login' ? { name: 'dashboard' } : true;
  if (!app.user) return { name: 'login', query: to.fullPath !== '/' ? { next: to.fullPath } : {} };
  const perms = to.meta.perms || [];
  if (perms.length && !app.can(...perms)) return { name: 'dashboard' };
  return true;
});

/**
 * ออกจากระบบ: ไปหน้าเข้าสู่ระบบให้เสร็จก่อน แล้วค่อยล้างผู้ใช้
 * (ล้างก่อน = หน้าที่เปิดอยู่วาดใหม่ตอนไม่มีผู้ใช้ → error กลางทาง แล้วค้างอยู่หน้าเดิม)
 * ฟอร์มที่ยังไม่บันทึกถามก่อน เลือกอยู่ต่อ = ยังล็อกอินอยู่ · expired = token ใช้ไม่ได้แล้ว ออกเลยไม่ถาม
 */
export async function signOut({ expired = false } = {}) {
  const app = useApp();
  if (app.leaving) return;
  app.leaving = expired ? 'expired' : 'ask';
  try {
    if (await router.push({ name: 'login' }) && router.currentRoute.value.name !== 'login') return; // เลือกอยู่ต่อ
    await nextTick();
    app.clear();
  } catch {
    app.clear(); // โหลดหน้าเข้าสู่ระบบไม่ได้ (server ล่ม): ต้องออกจากระบบให้ได้ → เปิดใหม่ทั้งหน้า
    window.location.assign('/login');
  } finally { app.leaving = ''; }
}

export default router;
