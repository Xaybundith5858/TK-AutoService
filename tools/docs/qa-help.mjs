// Browser QA of the Help Center against a running docs/test stack (refuses anything but a *_test DB).
//   DOCS_WEB=http://localhost:5183 node tools/docs/qa-help.mjs
// Checks: every mapped page's (?) button opens the right article · F1 · search in 3 languages · prev/next ·
// every PDF link the Help Center can produce returns a PDF · /manual redirect · mobile has no horizontal scroll · console errors.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = createRequire(path.join(ROOT, 'frontend/package.json'))('@playwright/test');
const help = await import(pathToFileURL(path.join(ROOT, 'frontend/src/help/index.js')).href);
const WEB = process.env.DOCS_WEB || 'http://localhost:5183';
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'backend/.env.test'), 'utf8').split(/\r?\n/)
  .filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const health = await (await fetch(`${WEB}/api/health`)).json();
if (!health.test) throw new Error('Refusing: not a test DB');

const results = []; const ok = (name, pass, info = '') => { results.push({ name, pass, info }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${info ? ` — ${info}` : ''}`); };
const browser = await chromium.launch({ channel: 'msedge' });
async function session(user = 'owner', viewport = { width: 1366, height: 800 }, locale = 'lo') {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const res = await page.request.post(`${WEB}/api/auth/login`, { data: { username: user === 'owner' ? env.ADMIN_USERNAME : user, password: user === 'owner' ? env.ADMIN_PASSWORD : env.TEST_PASSWORD } });
  const { token } = await res.json();
  await page.addInitScript(([t, l]) => { localStorage.setItem('tk_token', t); localStorage.setItem('tk_locale', l); localStorage.setItem('tk_theme', 'light'); }, [token, locale]);
  const api = async (u) => (await page.request.get(`${WEB}/api${u}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  return { ctx, page, errors, api };
}

// ---- 1. (?) button on every mapped page ----
{
  const { ctx, page, errors, api } = await session();
  const first = async (u) => ((await api(u)).rows || [])[0]?.id;
  const ids = { order: await first('/sales-orders?limit=1'), customer: await first('/customers?limit=1'), job: await first('/jobs?job_type=install&limit=1'),
    repair: await first('/jobs?job_type=repair&limit=1'), purchase: await first('/purchase-orders?limit=1'), rfq: await first('/rfqs?limit=1') };
  const URL = { dashboard: '/', prices: '/products/prices', rfq: `/rfqs/${ids.rfq}`, sell: '/sell', 'sell-order': '/sell/order', orders: '/orders', order: `/orders/${ids.order}`, quotations: '/quotations', 'quotation-new': '/quotations/new',
    customers: '/customers', customer: `/customers/${ids.customer}`, jobs: '/jobs', 'job-new': '/jobs/new', job: `/jobs/${ids.job}`, repairs: '/repairs', 'repair-new': '/repairs/new',
    repair: `/repairs/${ids.repair}`, products: '/products', stock: '/stock', purchases: '/purchases', purchase: `/purchases/${ids.purchase}`, finance: '/finance', reports: '/reports',
    'accountant-pack': '/accountant-pack', master: '/master', settings: '/settings' };
  for (const r of help.ROUTE_ARTICLES) {
    const url = URL[r.route] + (r.query ? `?${new URLSearchParams(r.query)}` : '');
    await page.goto(WEB + url); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
    await page.locator('[data-help-btn]').click();
    const found = await page.locator(`.help-drawer #ha-${r.id}`).waitFor({ timeout: 5000 }).then(() => true, () => false);
    await page.waitForTimeout(300);
    const box = await page.locator('.help-drawer').boundingBox();
    ok(`(?) ${url} → ${r.id}`, found && box && box.height > 400, box ? `drawer ${Math.round(box.width)}×${Math.round(box.height)}` : 'no drawer');
    await page.keyboard.press('Escape'); await page.waitForTimeout(250);
  }
  // F1 opens the drawer too
  await page.goto(`${WEB}/stock`); await page.waitForLoadState('networkidle'); await page.waitForTimeout(800);
  await page.keyboard.press('F1');
  ok('F1 on /stock opens the stock article', await page.locator('.help-drawer #ha-stock').waitFor({ timeout: 5000 }).then(() => true, () => false));
  // "Open Help Center" from the open drawer
  await page.locator('.help-drawer button', { hasText: 'ເປີດສູນຊ່ວຍເຫຼືອ' }).click();
  await page.waitForTimeout(600);
  ok('drawer → Help Center page', /\/help\/stock$/.test(page.url()), page.url());
  ok('no console errors on app pages', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ---- 2. Help Center: search (3 languages), prev/next, redirect ----
for (const [lc, term, expect] of [['lo', 'ມັດຈຳ', 'preorder'], ['th', 'มัดจำ', 'preorder'], ['en', 'deposit', 'preorder'], ['en', 'backup', 'backup']]) {
  const { ctx, page } = await session('owner', undefined, lc);
  await page.goto(`${WEB}/help`); await page.waitForLoadState('networkidle');
  await page.locator('.help-search input').fill(term); await page.waitForTimeout(400);
  const n = await page.locator('.result').count();
  const titles = await help.loadArticles().then((a) => help.L(a[expect].title, lc));
  const hit = await page.locator('.result', { hasText: titles }).count();
  ok(`search [${lc}] "${term}" finds ${expect}`, hit > 0, `${n} results`);
  await ctx.close();
}
{
  const { ctx, page, errors } = await session();
  await page.goto(`${WEB}/help/pos-sell`); await page.waitForLoadState('networkidle');
  await page.locator('.pager button').last().click(); await page.waitForTimeout(400);
  ok('next from pos-sell → pos-payment', page.url().endsWith('/help/pos-payment'), page.url());
  await page.locator('.pager button').first().click(); await page.waitForTimeout(400);
  ok('previous back → pos-sell', page.url().endsWith('/help/pos-sell'), page.url());
  await page.goto(`${WEB}/manual`); await page.waitForLoadState('networkidle');
  ok('/manual redirects to /help', new URL(page.url()).pathname === '/help', page.url());
  // every article page renders and its images load
  let broken = [];
  for (const id of help.ORDER) {
    await page.goto(`${WEB}/help/${id}`); await page.waitForLoadState('networkidle');
    const bad = await page.evaluate(() => [...document.querySelectorAll('.help-article img')].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
    const has = await page.locator(`#ha-${id}`).count();
    if (!has || bad.length) broken.push(`${id}${bad.length ? ` imgs:${bad.length}` : ' missing'}`);
  }
  ok(`all ${help.ORDER.length} article pages render with images`, broken.length === 0, broken.join(', '));
  ok('no console errors in Help Center', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ---- 3. PDF links ----
{
  const urls = [...help.MANUALS.map((m) => `${help.PDF_BASE}/lo/${m.id}.pdf`), ...['lo', 'th', 'en'].map((lc) => `${help.PDF_BASE}/${lc}/TK-AutoService-Manual-${lc}.pdf`)];
  const bad = [];
  for (const u of urls) {
    const r = await fetch(WEB + u);
    const head = Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString();
    if (r.status !== 200 || head !== '%PDF-') bad.push(`${u} ${r.status}`);
  }
  ok(`${urls.length} PDF links return a PDF`, bad.length === 0, bad.join(', '));
}

// ---- 4. mobile + technician role ----
{
  const { ctx, page } = await session('owner', { width: 390, height: 844 });
  for (const u of ['/help', '/help/repair-estimate']) {
    await page.goto(WEB + u); await page.waitForLoadState('networkidle');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(`mobile ${u} has no horizontal scroll`, over <= 1, `overflow ${over}px`);
  }
  await page.goto(`${WEB}/sell`); await page.waitForLoadState('networkidle');
  await page.locator('[data-help-btn]').click();
  const w = await page.locator('.help-drawer').boundingBox();
  ok('mobile drawer fits the screen', !!w && w.width <= 390 && w.height > 400, w ? `${Math.round(w.width)}px` : 'not found');
  await ctx.close();
}
{
  const { ctx, page } = await session('technician');
  await page.goto(`${WEB}/help`); await page.waitForLoadState('networkidle');
  ok('technician can open the Help Center', (await page.locator('.help-modules').count()) > 0);
  await ctx.close();
}
await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
fs.writeFileSync(path.join(ROOT, 'tools/docs/.build/qa-help.json'), JSON.stringify(results, null, 1));
process.exitCode = failed.length ? 1 : 0;
