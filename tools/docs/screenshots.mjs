// Real screenshots of the running app for the Help Center, PDF manuals and the client deck.
// Needs: backend on a throwaway *_docs_test DB (seeded by seed-demo.mjs) + vite in a mode whose API_PORT points at it.
//   DOCS_WEB=http://localhost:5183 node tools/docs/screenshots.mjs [filter]
// Output: frontend/public/help/screens/<name>.jpg (light theme, Lao UI, 1366×800) — numbered marks drawn on top.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'frontend/package.json'));
const { chromium } = require('@playwright/test');
const WEB = process.env.DOCS_WEB || 'http://localhost:5183';
const OUT = path.join(ROOT, 'frontend/public/help/screens');
fs.mkdirSync(OUT, { recursive: true });
const envTest = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'backend/.env.test'), 'utf8')
  .split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;

import { assertDocsDb } from './guard.mjs';
await assertDocsDb(`${WEB}/api`); // ภาพจากฐานทิ้ง *_docs_test เท่านั้น

const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || 'msedge' });
async function session(user, { locale = 'lo', width = 1366, height = 800, scale = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  if (!user) { // signed-out session (login screen)
    await page.addInitScript((l) => { localStorage.removeItem('tk_token'); localStorage.setItem('tk_locale', l); localStorage.setItem('tk_theme', 'light'); }, locale);
    return { ctx, page };
  }
  const password = user === 'owner' ? envTest.ADMIN_PASSWORD : envTest.TEST_PASSWORD;
  const res = await page.request.post(`${WEB}/api/auth/login`, { data: { username: user === 'owner' ? envTest.ADMIN_USERNAME : user, password } });
  const { token } = await res.json();
  await page.addInitScript(([t, l]) => {
    localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); localStorage.setItem('tk_theme', 'light');
  }, [token, locale]);
  return { ctx, page };
}

async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
}

// Numbered marks: [{ at: locator-producing fn | css, n }]
async function mark(page, marks = []) {
  const boxes = [];
  for (const m of marks) {
    const loc = typeof m.at === 'string' ? page.locator(m.at).first() : m.at(page).first();
    const b = await loc.boundingBox().catch(() => null);
    if (!b) { console.warn('  mark not found:', m.n, String(m.at)); continue; }
    boxes.push({ ...b, n: m.n, pos: m.pos || 'tl' });
  }
  await page.evaluate((list) => {
    for (const b of list) {
      const ring = document.createElement('div');
      ring.className = '__docmark';
      Object.assign(ring.style, { position: 'fixed', left: `${b.x - 3}px`, top: `${b.y - 3}px`, width: `${b.width + 6}px`, height: `${b.height + 6}px`,
        border: '2.5px solid #E5484D', borderRadius: '8px', zIndex: 99999, pointerEvents: 'none', boxShadow: '0 0 0 3px rgba(229,72,77,.18)' });
      const dot = document.createElement('div');
      dot.className = '__docmark';
      dot.textContent = b.n;
      const left = b.pos === 'tr' ? b.x + b.width - 8 : b.x - 14;
      Object.assign(dot.style, { position: 'fixed', left: `${Math.max(2, left)}px`, top: `${Math.max(2, b.y - 14)}px`, width: '26px', height: '26px',
        borderRadius: '50%', background: '#E5484D', color: '#fff', font: '700 14px/26px Arial, sans-serif', textAlign: 'center', zIndex: 100000,
        pointerEvents: 'none', boxShadow: '0 1px 4px rgba(0,0,0,.35)' });
      document.body.append(ring, dot);
    }
  }, boxes);
}

async function snap(page, name, marks, opts = {}) {
  await settle(page);
  if (marks?.length) await mark(page, marks);
  const vp = page.viewportSize();
  if (opts.full) { // grow the viewport to the content height so fixed sidebars/app bars stay in the picture
    const h = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll('main, .v-main, .v-main__scroller')].map((e) => e.scrollHeight)));
    await page.setViewportSize({ width: vp.width, height: Math.min(Math.max(h, vp.height), 3200) });
    await page.waitForTimeout(400);
  }
  const shot = await page.screenshot({ ...(opts.pair ? { type: 'png' } : { path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 82 }), clip: opts.clip });
  if (opts.full) await page.setViewportSize(vp);
  await page.evaluate(() => document.querySelectorAll('.__docmark').forEach((e) => e.remove()));
  if (!opts.pair) console.log('  ✓', name);
  return shot;
}
// จอมือถือ 2 ภาพวางคู่กันเป็นไฟล์เดียว (ภาพเดี่ยวแคบเกินไปเมื่อขยายเต็มความกว้างบทความ/PDF)
async function pair(name, shots) {
  const ctx = await browser.newContext({ viewport: { width: 1240, height: 1100 } });
  const page = await ctx.newPage();
  await page.setContent(`<body style="margin:0"><div id="p" style="display:inline-flex;gap:36px;padding:28px 32px;background:#e6e8ec">${shots.map((b) => `<img style="width:570px;border-radius:14px;border:1px solid #c5cad3;display:block" src="data:image/png;base64,${b.toString('base64')}">`).join('')}</div></body>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  await page.locator('#p').screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 82 });
  await ctx.close(); console.log('  ✓', name);
}
const btn = (name) => (p) => p.getByRole('button', { name });
const txt = (t) => (p) => p.getByText(t, { exact: false });
const tab = (name) => (p) => p.getByRole('tab', { name });
const go = async (page, url) => { await page.goto(WEB + url); await settle(page); };
const openMore = async (page) => { await page.locator('.page-header .actions').getByRole('button', { name: /ອື່ນໆ|More/ }).first().click(); await page.waitForTimeout(500); };
// ฟอร์ม 3 ขั้น (สั่งจอง / ใบเสนอราคา / ใบงาน): ขั้น 1 → เพิ่มรายการแรกที่ค้นเจอ → ขั้น 2 → ขั้น 3
async function stepForm(page, url, base) {
  await go(page, url);
  await snap(page, base, [{ at: '.steps', n: 1 }, { at: '.s1', n: 2 }, { at: '.step-nav', n: 3 }]);
  const cust = page.locator('.s1 .v-autocomplete input').first();
  const c0 = jobs.customers.find((c) => c.phone) || jobs.customers[0];
  if (c0) { await cust.click(); await cust.fill(c0.name); await page.waitForTimeout(700); await page.locator('.v-overlay--active .v-list-item').first().click().catch(() => {}); }
  await page.locator('.step-nav .v-btn').last().click(); await page.waitForTimeout(600);
  const q = page.locator('.search-box input'); await q.fill(' '); await q.fill(''); await q.fill('ລ'); await page.waitForTimeout(900);
  if (await page.locator('.result').count()) await page.locator('button.result').first().click();
  await snap(page, `${base}-items`, [{ at: '.search-box', n: 1 }, { at: '.lines-tbl', n: 2 }, { at: '.step-nav', n: 3 }]);
  await page.locator('.step-nav .v-btn').last().click(); await page.waitForTimeout(700);
  await snap(page, `${base}-review`, [{ at: '.rv', n: 1 }, { at: '.sum-row.total', n: 2 }], { full: true });
}
const closeDialogs = (page) => page.keyboard.press('Escape').then(() => page.waitForTimeout(300));

const jobs = await (async () => {
  const { ctx, page } = await session('owner');
  await page.goto(WEB + '/');
  const token = await page.evaluate(() => localStorage.getItem('tk_token'));
  const api = async (u) => (await page.request.get(`${WEB}/api${u}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const repairs = (await api('/jobs?job_type=repair&limit=50')).rows || [];
  const installs = (await api('/jobs?job_type=install&limit=50')).rows || [];
  const orders = (await api('/sales-orders?limit=50')).rows || [];
  const pos = (await api('/purchase-orders?limit=50')).rows || [];
  const customers = (await api('/customers?limit=50')).rows || [];
  await ctx.close();
  return { repairs, installs, orders, pos, customers };
})();
const repairBy = (s) => jobs.repairs.find((j) => j.symptom?.includes(s));

const SHOTS = [
  ['login', null, async (page) => {
    await go(page, '/login');
    await snap(page, 'login', [{ at: 'input[type=text], input[autocomplete=username]', n: 1 }, { at: 'input[type=password]', n: 2 }, { at: btn(/ເຂົ້າສູ່ລະບົບ/), n: 3 }]);
  }],
  ['dashboard', 'owner', async (page) => {
    await go(page, '/');
    await snap(page, 'dashboard', [{ at: '.v-navigation-drawer', n: 1 }, { at: '.presets', n: 2 }, { at: '[data-help-btn]', n: 3, pos: 'tr' }]);
    await snap(page, 'dashboard-full', [], { full: true });
  }],
  ['topbar', 'owner', async (page) => {
    await go(page, '/');
    await snap(page, 'topbar', [{ at: '.gs-trigger', n: 1 }, { at: '[data-help-btn]', n: 2 }, { at: (p) => p.locator('.v-app-bar button').filter({ has: p.locator('.mdi-weather-sunny, .mdi-weather-night') }), n: 3 }, { at: (p) => p.locator('.v-app-bar button').filter({ has: p.locator('.mdi-translate') }), n: 4 }], { clip: { x: 0, y: 0, width: 1366, height: 64 } });
  }],
  ['pos', 'sales', async (page) => {
    await go(page, '/sell');
    await snap(page, 'pos', [{ at: 'input[aria-label]', n: 1 }, { at: '.chips', n: 2 }]);
    const tiles = page.locator('button.tile:not(.set):not(.svc):not(:disabled)');
    await tiles.nth(0).click(); await tiles.nth(2).click(); await tiles.nth(2).click();
    await snap(page, 'pos-cart', [{ at: 'input[aria-label]', n: 1 }, { at: 'button.tile', n: 2 }, { at: '.cart, .cart-panel, aside', n: 3 }, { at: '[role=radiogroup]', n: 4 }]);
  }],
  ['sell-order', 'sales', async (page) => { await stepForm(page, '/sell/order', 'sell-order'); }],
  ['orders', 'owner', async (page) => {
    await go(page, '/orders');
    await snap(page, 'orders', [{ at: 'input', n: 1 }, { at: 'tbody tr', n: 2 }]);
    const pre = jobs.orders.find((o) => o.bill_kind === 'preorder' && o.status === 'open');
    await go(page, `/orders/${pre.id}`);
    await snap(page, 'order-preorder');
    const done = jobs.orders.find((o) => o.bill_kind === 'sale' && o.status === 'delivered');
    await go(page, `/orders/${done.id}`);
    await snap(page, 'order-detail', [{ at: '.page-header .actions', n: 1 }]);
  }],
  ['quotations', 'owner', async (page) => { await go(page, '/quotations'); await snap(page, 'quotations'); await stepForm(page, '/quotations/new', 'quotation-new'); }],
  ['customers', 'owner', async (page) => {
    await go(page, '/customers'); await snap(page, 'customers');
    await go(page, `/customers/${jobs.customers.find((c) => c.name.includes('ສົມສັກ'))?.id || jobs.customers[0].id}`); await snap(page, 'customer-detail');
  }],
  ['products', 'owner', async (page) => {
    await go(page, '/products'); await snap(page, 'products', [{ at: 'input', n: 1 }, { at: '.page-header .actions', n: 2 }]);
    await page.locator('tbody tr').first().click(); await page.waitForTimeout(800);
    await snap(page, 'product-form');
    await closeDialogs(page);
  }],
  ['stock', 'owner', async (page) => {
    await go(page, '/stock'); await snap(page, 'stock', [{ at: '[role=tablist]', n: 1 }, { at: '.page-header .actions', n: 2 }]);
    await page.getByRole('tab').nth(1).click(); await snap(page, 'stock-movements');
    await page.getByRole('tab').nth(2).click(); await snap(page, 'stock-adjustments');
  }],
  ['purchases', 'owner', async (page) => {
    await go(page, '/purchases'); await snap(page, 'purchases', [{ at: '.page-header .actions', n: 1 }, { at: '[role=tablist]', n: 2 }]);
    const part = jobs.pos.find((p) => p.status === 'partial') || jobs.pos[0];
    await go(page, `/purchases/${part.id}`); await snap(page, 'purchase-detail', [{ at: '.page-header .actions', n: 1 }]);
    await openMore(page); await snap(page, 'purchase-more', [{ at: '.v-overlay--active .v-list', n: 1 }]); await closeDialogs(page);
    const full = jobs.pos.find((p) => p.status === 'received');
    if (full) { await go(page, `/purchases/${full.id}`); await snap(page, 'purchase-received', [], { full: true }); }
  }],
  ['jobs', 'owner', async (page) => {
    await go(page, '/jobs'); await snap(page, 'jobs');
    await stepForm(page, '/jobs/new', 'job-new');
    const j = jobs.installs.find((x) => !['done', 'cancelled'].includes(x.status)) || jobs.installs[0]; if (j) { await go(page, `/jobs/${j.id}`); await snap(page, 'job-detail'); }
  }],
  ['repairs', 'owner', async (page) => {
    await go(page, '/repairs'); await snap(page, 'repairs-board', [{ at: '.page-header .actions', n: 1 }]);
    await go(page, '/repairs/new'); await snap(page, 'repair-intake', [], { full: true });
    const A = repairBy('ເບກມີສຽງ'); if (A) { await go(page, `/repairs/${A.id}`); await snap(page, 'repair-inspecting', [], { full: true }); await openMore(page); await snap(page, 'repair-more', [{ at: '.v-overlay--active .v-list', n: 1 }]); await closeDialogs(page); }
    const B = repairBy('ຊ່ວງລ່າງ'); if (B) { await go(page, `/repairs/${B.id}`); await snap(page, 'repair-estimate', [], { full: true }); }
    const C = repairBy('ຜ້າເບກໝົດ'); if (C) { await go(page, `/repairs/${C.id}`); await snap(page, 'repair-repairing', [], { full: true }); }
    const D = repairBy('ຕາມໄລຍະ'); if (D) { await go(page, `/repairs/${D.id}`); await snap(page, 'repair-delivered', [], { full: true }); }
    const E = repairBy('ໄຟໜ້າປັດ'); if (E) { await go(page, `/repairs/${E.id}`); await snap(page, 'repair-diagnosis', [], { full: true }); }
  }],
  ['technician', 'technician', async (page) => {
    const F = repairBy('ໂຊ້ກໜ້າຮົ່ວ'); await go(page, `/repairs/${F.id}`); await snap(page, 'repair-technician');
  }],
  // หน้างานช่างบนมือถือ (C81–C84)
  ['technician-phone', 'technician', async (page) => {
    const P = { pair: true };
    const F = repairBy('ໂຊ້ກໜ້າຮົ່ວ'); const G = repairBy('ພວງມາໄລສັ່ນ');
    await go(page, '/');
    const home = await snap(page, '', [{ at: '[data-testid=tech-todo] .v-btn', n: 1 }], P);
    await go(page, `/repairs/${F.id}`);
    const repair = await snap(page, '', [{ at: '[data-testid=tw-now] .two', n: 2 }, { at: '[data-testid=tw-tasks] .v-btn', n: 3, pos: 'tr' }, { at: '[data-testid=tw-finding]', n: 4, pos: 'tr' }], P);
    await pair('tech-work', [home, repair]);
    await page.getByTestId('tw-finding').click(); await settle(page);
    await page.getByTestId('problem-picks').getByRole('button').first().click();
    await page.getByTestId('finding-dlg').getByRole('button', { name: 'ເຝົ້າເບິ່ງ' }).click();
    const finding = await snap(page, '', [{ at: '[data-testid=problem-picks]', n: 1 }, { at: '[data-testid=finding-send]', n: 2 }], P);
    await go(page, `/repairs/${G.id}`);
    await page.getByTestId('tw-main').click(); await settle(page);
    const cards = page.getByTestId('tw-test');
    await cards.nth(0).locator('.pf').nth(1).click(); await cards.nth(0).locator('.pick').first().click();
    await cards.nth(1).locator('.pf').first().click();
    const test = await snap(page, '', [{ at: '[data-testid=tw-test] .two', n: 3 }, { at: '[data-testid=tw-test] .picks', n: 4 }, { at: '[data-testid=tw-main]', n: 5 }], P);
    await pair('tech-report-test', [finding, test]);
  }, { width: 390, height: 844, scale: 2 }],
  ['finance', 'owner', async (page) => {
    await go(page, '/finance'); await snap(page, 'finance', [{ at: '[role=tablist]', n: 1 }, { at: '.page-header .actions', n: 2 }]);
    const tabs = page.getByRole('tab'); const n = await tabs.count();
    for (let i = 1; i < Math.min(n, 4); i += 1) { await tabs.nth(i).click(); await snap(page, `finance-tab${i}`); }
  }],
  ['reports', 'owner', async (page) => {
    for (const t of ['sales', 'profit', 'stock', 'dailyClose', 'commission', 'repairs', 'voids']) {
      await go(page, `/reports?tab=${t}`); await snap(page, `report-${t}`, t === 'sales' ? [{ at: '.rep-groups', n: 1 }, { at: '[role=tablist]', n: 2 }] : []);
    }
  }],
  ['accountant-pack', 'owner', async (page) => { await go(page, '/accountant-pack'); await snap(page, 'accountant-pack'); }],
  ['master', 'owner', async (page) => { await go(page, '/master'); await snap(page, 'master', [{ at: '.m-nav', n: 1 }, { at: '.page-header ~ * .toolbar, .toolbar', n: 2 }]); await go(page, '/master?tab=repairProblems'); await snap(page, 'master-problems', [{ at: '.m-nav', n: 1 }]); }],
  ['master-mobile', 'owner', async (page) => { await go(page, '/master'); await snap(page, 'mobile-master', [{ at: '.m-pick', n: 1 }]); await go(page, '/orders'); await snap(page, 'mobile-orders'); }, { width: 390, height: 844 }],
  ['settings', 'owner', async (page) => {
    for (const t of ['rates', 'shop', 'repair', 'users', 'audit']) { await go(page, `/settings?tab=${t}`); await snap(page, `settings-${t}`); }
  }],
  ['receipt', 'owner', async (page) => {
    const done = jobs.orders.find((o) => o.bill_kind === 'sale' && o.status === 'delivered');
    await go(page, `/receipt/${done.id}`); await snap(page, 'receipt');
  }],
  ['customer-display', 'sales', async (page) => { await go(page, '/customer-display'); await snap(page, 'customer-display'); }],
  ['help', 'owner', async (page) => {
    await go(page, '/help'); await snap(page, 'help-center', [{ at: '.help-search input', n: 1 }, { at: '.help-modules', n: 2 }]);
    await go(page, '/sell'); await page.locator('[data-help-btn]').click(); await page.waitForTimeout(700);
    await snap(page, 'help-drawer', [{ at: '[data-help-btn]', n: 1 }, { at: '.help-drawer', n: 2 }]);
  }],
  ['mobile', 'owner', async (page) => { await go(page, '/'); await snap(page, 'mobile-dashboard'); await go(page, '/help'); await snap(page, 'mobile-help'); }, { width: 390, height: 844 }],
];

for (const [name, user, fn, size] of SHOTS) {
  if (filter && !filter.test(name)) continue;
  console.log(name);
  const { ctx, page } = await session(user, size || {});
  try { await fn(page); } catch (e) { console.error('  ✗', name, e.message.split('\n')[0]); }
  await ctx.close();
}
await browser.close();
