// Help Center registry — light, loaded with the app. Article text lives in ./content/*.js and is loaded on demand.
// One source of truth: the same articles feed the in-app Help Center, the (?) button and the PDF manuals (tools/docs/manuals.mjs).
// Adding an article: write it in the right content file, list its id in MODULES below and (optional) map routes in ROUTE_ARTICLES.

export const MODULES = [
  { id: 'start', icon: 'mdi-rocket-launch-outline', title: { lo: 'ເລີ່ມໃຊ້ງານ', th: 'เริ่มใช้งาน', en: 'Getting started' },
    articles: ['getting-started', 'dashboard'] },
  { id: 'sales', icon: 'mdi-cash-register', title: { lo: 'ຂາຍສິນຄ້າ', th: 'ขายสินค้า', en: 'Sales' },
    articles: ['pos-sell', 'pos-payment', 'preorder', 'orders', 'order-detail', 'quotations', 'customers'] },
  { id: 'install', icon: 'mdi-wrench-outline', title: { lo: 'ງານຕິດຕັ້ງ', th: 'งานติดตั้ง', en: 'Installation' },
    articles: ['install-jobs'] },
  { id: 'repair', icon: 'mdi-car-wrench', title: { lo: 'ບໍລິການສ້ອມແປງ', th: 'บริการซ่อม', en: 'Repair service' },
    articles: ['repair-intake', 'repairs-board', 'repair-estimate', 'repair-technician', 'repair-checks', 'repair-close'] },
  { id: 'stock', icon: 'mdi-warehouse', title: { lo: 'ສິນຄ້າ ແລະ ສາງ', th: 'สินค้าและคลัง', en: 'Products & stock' },
    articles: ['products', 'stock', 'purchasing', 'reorder', 'rfq', 'purchase-detail', 'master-data'] },
  { id: 'finance', icon: 'mdi-wallet-outline', title: { lo: 'ການເງິນ ແລະ ລາຍງານ', th: 'การเงินและรายงาน', en: 'Finance & reports' },
    articles: ['finance', 'daily-close', 'reports', 'accountant-pack'] },
  { id: 'system', icon: 'mdi-cog-outline', title: { lo: 'ລະບົບ', th: 'ระบบ', en: 'System' },
    articles: ['settings', 'users-roles', 'hardware', 'backup'] },
];

// route name (+ optional query) → article id. First match wins, so put query-specific entries first.
export const ROUTE_ARTICLES = [
  { route: 'reports', query: { tab: 'dailyClose' }, id: 'daily-close' },
  { route: 'settings', query: { tab: 'users' }, id: 'users-roles' },
  { route: 'settings', query: { tab: 'audit' }, id: 'users-roles' },
  { route: 'dashboard', id: 'dashboard' },
  { route: 'prices', id: 'products' },
  { route: 'sell', id: 'pos-sell' },
  { route: 'sell-order', id: 'preorder' },
  { route: 'orders', id: 'orders' },
  { route: 'order', id: 'order-detail' },
  { route: 'quotations', id: 'quotations' },
  { route: 'quotation-new', id: 'quotations' },
  { route: 'customers', id: 'customers' },
  { route: 'customer', id: 'customers' },
  { route: 'jobs', id: 'install-jobs' },
  { route: 'job-new', id: 'install-jobs' },
  { route: 'job', id: 'install-jobs' },
  { route: 'repairs', id: 'repairs-board' },
  { route: 'repair-new', id: 'repair-intake' },
  { route: 'repair', id: 'repair-estimate' },
  { route: 'products', id: 'products' },
  { route: 'stock', id: 'stock' },
  { route: 'purchases', id: 'purchasing' },
  { route: 'purchase', id: 'purchase-detail' },
  { route: 'rfq', id: 'rfq' },
  { route: 'finance', id: 'finance' },
  { route: 'reports', id: 'reports' },
  { route: 'accountant-pack', id: 'accountant-pack' },
  { route: 'master', id: 'master-data' },
  { route: 'settings', id: 'settings' },
];

// Printed manuals (tools/docs/manuals.mjs): one PDF per manual, Lao; the complete manual also in Thai and English.
export const MANUALS = [
  { id: '01-getting-started', articles: ['getting-started', 'dashboard'] },
  { id: '02-pos-sales', articles: ['pos-sell', 'pos-payment'] },
  { id: '03-orders-preorders', articles: ['preorder', 'orders', 'order-detail'] },
  { id: '04-quotations', articles: ['quotations'] },
  { id: '05-customers-vehicles', articles: ['customers'] },
  { id: '06-products', articles: ['products'] },
  { id: '07-stock', articles: ['stock'] },
  { id: '08-purchasing-suppliers', articles: ['purchasing', 'reorder', 'rfq', 'purchase-detail'] },
  { id: '09-installation-jobs', articles: ['install-jobs'] },
  { id: '10-repair-jobs', articles: ['repair-intake', 'repairs-board', 'repair-estimate', 'repair-technician', 'repair-checks', 'repair-close'] },
  { id: '11-finance', articles: ['finance', 'daily-close'] },
  { id: '12-reports-accountant', articles: ['reports', 'accountant-pack'] },
  { id: '13-settings-users-master', articles: ['settings', 'users-roles', 'master-data'] },
  { id: '14-hardware-receipts', articles: ['hardware'] },
  { id: '15-backup-restore', articles: ['backup'] },
];
export const MANUAL_TITLE = { lo: 'ຄູ່ມືການໃຊ້ງານ', th: 'คู่มือการใช้งาน', en: 'User manual' };
export const PDF_BASE = '/help/pdf';
export const SCREEN_BASE = '/help/screens';

export function articleIdFor(route) {
  if (!route?.name) return null;
  const hit = ROUTE_ARTICLES.find((r) => r.route === route.name
    && (!r.query || Object.entries(r.query).every(([k, v]) => route.query?.[k] === v)));
  return hit?.id || null;
}
export const moduleOf = (id) => MODULES.find((m) => m.articles.includes(id));
export const manualOf = (id) => MANUALS.find((m) => m.articles.includes(id));
export const ORDER = MODULES.flatMap((m) => m.articles);

// localized value: { lo, th, en } → string (Lao is the primary language, English the fallback)
export const L = (v, locale) => (v == null ? '' : typeof v === 'string' ? v : v[locale] ?? v.lo ?? v.en ?? '');

let cache = null;
export async function loadArticles() {
  if (cache) return cache;
  const files = await Promise.all([
    import('./content/start.js'), import('./content/sales.js'), import('./content/install.js'), import('./content/repair.js'),
    import('./content/stock.js'), import('./content/finance.js'), import('./content/system.js'),
  ]);
  cache = Object.fromEntries(files.flatMap((f) => f.default).map((a) => [a.id, a]));
  return cache;
}
