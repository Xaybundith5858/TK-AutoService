// System documentation generated from the real code and schema (never hand-copied):
//   node tools/docs/sysdocs.mjs
//   → docs/system-documentation/data-dictionary.md   (information_schema of a *_docs_test DB, compared with the real DB read-only)
//   → docs/system-documentation/api-permissions.md   (backend/src/routes/index.js + config/permissions.js + frontend router)
//   → docs/assets/diagrams/src/erd-*.mmd               (ERD per domain from foreign keys)
//   → docs/assets/diagrams/<name>.svg + .png           (every .mmd in docs/assets/diagrams/src rendered with mermaid in Edge)
// The schema is read with the test credentials from backend/.env.test. Only SELECTs on information_schema are run.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const breq = createRequire(path.join(ROOT, 'backend/package.json'));
const freq = createRequire(path.join(ROOT, 'frontend/package.json'));
const DOCS = path.join(ROOT, 'docs/system-documentation');
const DIA = path.join(ROOT, 'docs/assets/diagrams');
const SRC = path.join(DIA, 'src');
fs.mkdirSync(DOCS, { recursive: true }); fs.mkdirSync(SRC, { recursive: true });
const DOCS_DB = process.env.DOCS_DB || 'tk_autoservice_docs_test';
const REAL_DB = 'tk_autoservice';
const TODAY = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

// ---------- domains (every table must belong to exactly one) ----------
const DOMAINS = [
  ['sales', 'Sales, customers & payments', ['customers', 'vehicles', 'sales_orders', 'sales_order_items', 'payments', 'payment_lines', 'deliveries', 'delivery_items', 'sales_returns', 'sales_return_items', 'installments', 'quotations', 'quotation_items', 'order_contacts', 'deposit_forfeits']],
  ['jobs', 'Installation & repair jobs', ['job_orders', 'job_technicians', 'job_photos', 'job_estimate_lines', 'job_approvals', 'job_part_issues', 'job_checks', 'job_check_results', 'check_items', 'repair_systems', 'deposit_rules', 'warranties', 'services']],
  ['products', 'Products & catalogue', ['products', 'product_masters', 'product_images', 'product_fitments', 'product_sets', 'product_set_items', 'barcodes', 'part_numbers', 'manufacturers', 'brands', 'categories', 'units']],
  ['purchasing', 'Purchasing & suppliers', ['suppliers', 'purchase_orders', 'purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'landed_costs', 'supplier_payments', 'supplier_returns', 'supplier_return_items', 'supplier_imports', 'supplier_variant_settings', 'supplier_product_codes']],
  ['stock', 'Stock (FIFO lots & movements)', ['warehouses', 'stock_lots', 'stock_movements', 'stock_adjustments', 'stock_adjustment_items', 'stock_transfers', 'stock_transfer_items']],
  ['finance', 'Money, accounts & exchange rates', ['financial_accounts', 'cash_transactions', 'account_transfers', 'cash_counts', 'finance_entries', 'finance_categories', 'currencies', 'exchange_rates']],
  ['system', 'Users, audit & settings', ['users', 'audit_logs', 'settings', 'doc_sequences', 'schema_migrations']],
];

// ---------- schema ----------
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'backend/.env.test'), 'utf8').split(/\r?\n/)
  .filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const mysql = breq('mysql2/promise');
const db = await mysql.createConnection({ host: env.DB_HOST || 'localhost', port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD });
const q = async (sql, args) => (await db.query(sql, args))[0];
const count = async (schema) => (await q('SELECT COUNT(DISTINCT table_name) t, COUNT(*) c FROM information_schema.columns WHERE table_schema = ?', [schema]))[0];
const docsCount = await count(DOCS_DB);
const realCount = await count(REAL_DB);
const cols = await q(`SELECT table_name t, column_name c, column_type ty, is_nullable n, column_default d, column_key k, extra x, column_comment cm
  FROM information_schema.columns WHERE table_schema = ? ORDER BY table_name, ordinal_position`, [DOCS_DB]);
const fks = await q(`SELECT table_name t, column_name c, referenced_table_name r, referenced_column_name rc
  FROM information_schema.key_column_usage WHERE table_schema = ? AND referenced_table_name IS NOT NULL`, [DOCS_DB]);
const idx = await q(`SELECT table_name t, index_name i, GROUP_CONCAT(column_name ORDER BY seq_in_index) cs, MIN(non_unique) nu
  FROM information_schema.statistics WHERE table_schema = ? AND index_name <> 'PRIMARY' GROUP BY table_name, index_name`, [DOCS_DB]);
const tcm = Object.fromEntries((await q('SELECT table_name t, table_comment c FROM information_schema.tables WHERE table_schema = ?', [DOCS_DB])).map((x) => [x.t, x.c]));
// structure compare with the real DB (column names + types only, read-only)
const sig = async (schema) => (await q("SELECT CONCAT(table_name,'.',column_name,':',column_type) s FROM information_schema.columns WHERE table_schema = ?", [schema])).map((x) => x.s);
const realSig = new Set(await sig(REAL_DB));
const docsSig = await sig(DOCS_DB);
const diff = [...docsSig.filter((s) => !realSig.has(s)), ...[...realSig].filter((s) => !docsSig.includes(s))];
await db.end();

const tables = [...new Set(cols.map((x) => x.t))];
const domainOf = Object.fromEntries(DOMAINS.flatMap(([id, , ts]) => ts.map((t) => [t, id])));
const unassigned = tables.filter((t) => !domainOf[t]);
if (unassigned.length) throw new Error(`Tables without a domain (add them to DOMAINS): ${unassigned.join(', ')}`);
const fkOf = (t, c) => fks.find((f) => f.t === t && f.c === c);

let md = `# Data dictionary

> Generated by \`node tools/docs/sysdocs.mjs\` on ${TODAY} from \`information_schema\` — do not edit by hand.
> Schema source: \`${DOCS_DB}\` (${docsCount.t} tables, ${docsCount.c} columns) · real DB \`${REAL_DB}\`: ${realCount.t} tables, ${realCount.c} columns · differences in table/column/type: **${diff.length}**${diff.length ? ` (${diff.slice(0, 10).join(', ')})` : ''}.

Money columns are \`DECIMAL(18,2)\` in Thai baht (THB is the base currency); the application works in integer satang (rule E1–E13). Stock quantities change only through \`stock_movements\`; money only through \`cash_transactions\` (rules in \`docs/BUSINESS_RULES.md\`).

ERD per domain: [database.md](database.md).

`;
for (const [id, title, ts] of DOMAINS) {
  md += `## ${title}\n\n`;
  for (const t of ts) {
    md += `### \`${t}\`${tcm[t] ? ` — ${tcm[t]}` : ''}\n\n| Column | Type | Null | Default | Key / reference |\n|---|---|---|---|---|\n`;
    for (const c of cols.filter((x) => x.t === t)) {
      const f = fkOf(t, c.c);
      const key = [c.k === 'PRI' ? 'PK' : c.k === 'UNI' ? 'unique' : '', f ? `→ \`${f.r}.${f.rc}\`` : '', c.x.includes('auto_increment') ? 'auto' : ''].filter(Boolean).join(' ');
      md += `| \`${c.c}\` | ${c.ty} | ${c.n === 'YES' ? 'yes' : ''} | ${c.d == null ? '' : `\`${String(c.d).slice(0, 30)}\``} | ${key}${c.cm ? ` ${c.cm}` : ''} |\n`;
    }
    const ix = idx.filter((x) => x.t === t && !fks.some((f) => f.t === t && f.c === x.cs));
    if (ix.length) md += `\nIndexes: ${ix.map((x) => `${x.nu === 0 ? 'unique ' : ''}\`${x.i}\` (${x.cs})`).join(' · ')}\n`;
    md += '\n';
  }
}
fs.writeFileSync(path.join(DOCS, 'data-dictionary.md'), md);

// ---------- ERD per domain ----------
const typ = (ty) => ty.replace(/\(.*$/, '').replace(/ unsigned/, '').replace(/[^a-z]/g, '') || 'col';
const KEEP = /^(id|status|doc_no|code|name|sku|kind|job_type|currency|total_amount|amount|qty|method)$/;
for (const [id, title, ts] of DOMAINS) {
  const lines = ['erDiagram'];
  const ext = new Set();
  for (const f of fks.filter((x) => ts.includes(x.t))) {
    if (f.r === 'users' && id !== 'system') continue; // every document has a user_id → users; drawn once in "system"
    if (!ts.includes(f.r)) ext.add(f.r);
    lines.push(`  ${f.r} ||--o{ ${f.t} : "${f.c}"`);
  }
  for (const t of ts) {
    const cs = cols.filter((c) => c.t === t && (c.k === 'PRI' || fkOf(t, c.c) || KEEP.test(c.c)));
    lines.push(`  ${t} {`, ...cs.map((c) => `    ${typ(c.ty)} ${c.c}${c.k === 'PRI' ? ' PK' : fkOf(t, c.c) ? ' FK' : ''}`), '  }');
  }
  fs.writeFileSync(path.join(SRC, `erd-${id}.mmd`), `%% ${title} — generated by tools/docs/sysdocs.mjs; tables from other domains appear without columns\n${lines.join('\n')}\n`);
}

// ---------- API + route permissions ----------
const { ROLES, ALL } = breq(path.join(ROOT, 'backend/src/config/permissions.js'));
const routesSrc = fs.readFileSync(path.join(ROOT, 'backend/src/routes/index.js'), 'utf8');
const consts = {};
for (const m of routesSrc.matchAll(/const (\w+) = \[([^\]]*)\];/g)) consts[m[1]] = [...m[2].matchAll(/'([\w.]+)'/g)].map((x) => x[1]);
const permExpr = (s) => {
  const out = [];
  for (const m of s.matchAll(/need(All)?\(([^)]*)\)/g)) {
    const items = m[2].split(',').map((x) => x.trim()).flatMap((x) => (x.startsWith('...') ? consts[x.slice(3)] || [`${x.slice(3)}`] : [x.replace(/'/g, '')]));
    out.push(items.join(m[1] ? ' AND ' : ' or '));
  }
  return out.join(' + ');
};
const api = [];
const authAt = routesSrc.indexOf('r.use(auth)');
for (const m of routesSrc.matchAll(/^r\.(get|post|put|patch|delete)\('([^']+)',(.*)$/gm)) {
  api.push({ method: m[1].toUpperCase(), path: m[2], perm: permExpr(m[3]) || (m.index < authAt ? 'public (rate-limited)' : 'any signed-in user') });
}
for (const m of routesSrc.matchAll(/^crudRoutes\('([^']+)', '\w+', ([^,]+(?:\[[^\]]*\])?), (\[[^\]]*\]|\w+)\);/gm)) {
  const list = (x) => (x.trim() === 'null' ? null : x.trim().startsWith('[') ? [...x.matchAll(/'([\w.]+)'|\.\.\.(\w+)/g)].flatMap((y) => (y[1] ? [y[1]] : consts[y[2]])) : consts[x.trim()]);
  const read = list(m[2]); const write = list(m[3]);
  const rp = read ? read.join(' or ') : 'any signed-in user';
  api.push({ method: 'GET', path: m[1], perm: rp }, { method: 'GET', path: `${m[1]}/:id`, perm: rp },
    { method: 'POST', path: m[1], perm: write.join(' or ') }, { method: 'PUT', path: `${m[1]}/:id`, perm: write.join(' or ') });
}
const routerSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/router.js'), 'utf8');
const rConsts = { ...consts };
for (const m of routerSrc.matchAll(/const (\w+) = \[([^\]]*)\];/g)) rConsts[m[1]] = [...m[2].matchAll(/'([\w.]+)'/g)].map((x) => x[1]);
const screens = [];
for (const m of routerSrc.matchAll(/page\('([^']*)', '([\w-]+)', \(\) => import\('\.\/views\/(\w+)\.vue'\)(?:, (\[[^\]]*\]|\w+))?/g)) {
  const p = m[4] ? (m[4].startsWith('[') ? [...m[4].matchAll(/'([\w.]+)'/g)].map((x) => x[1]) : rConsts[m[4]] || [m[4]]) : [];
  screens.push({ path: `/${m[1]}`, view: m[3], perms: p });
}
for (const m of routerSrc.matchAll(/\{ path: '(\/[\w:-]+)', name: '[\w-]+', component: \(\) => import\('\.\/views\/(\w+)\.vue'\), meta: \{ (?:perms: \[([^\]]*)\]|public: true) \}/g)) {
  screens.push({ path: m[1], view: m[2], perms: m[3] ? [...m[3].matchAll(/'([\w.]+)'/g)].map((x) => x[1]) : ['public'] });
}
const roleNames = Object.keys(ROLES);
const canAny = (role, perms) => perms.length === 0 || perms.includes('public') || perms.some((p) => ROLES[role].includes(p));
let pm = `# Permissions, screens and API

> Generated by \`node tools/docs/sysdocs.mjs\` on ${TODAY} from \`backend/src/config/permissions.js\`, \`backend/src/routes/index.js\` and \`frontend/src/router.js\` — do not edit by hand.

The **backend is the authority**: every API route checks the permission below (\`need\` = any of, \`needAll\` = all of); the screen guard only hides menus. Roles without \`cost.view\` never receive cost/profit fields, and technicians/warehouse never receive purchase prices (\`hideCost\` / \`hidePrices\` in \`backend/src/middleware/index.js\`).

## 1. Role × permission matrix

| Permission | ${roleNames.join(' | ')} |
|---|${roleNames.map(() => ':-:').join('|')}|
${ALL.map((p) => `| \`${p}\` | ${roleNames.map((r) => (ROLES[r].includes(p) ? '●' : '')).join(' | ')} |`).join('\n')}

## 2. Screens (frontend routes)

| Path | View | Needs any of | ${roleNames.join(' | ')} |
|---|---|---|${roleNames.map(() => ':-:').join('|')}|
${screens.map((s) => `| \`${s.path}\` | ${s.view} | ${s.perms.length ? s.perms.map((p) => `\`${p}\``).join(' ') : 'signed in'} | ${roleNames.map((r) => (canAny(r, s.perms) ? '●' : '')).join(' | ')} |`).join('\n')}

Tabs inside a screen are filtered again by permission (e.g. Settings: rates = \`rates.manage\`, shop/repair = \`settings.manage\`, users/audit = \`users.manage\`).

## 3. API routes (${api.length})

| Method | Path | Permission |
|---|---|---|
${api.map((a) => `| ${a.method} | \`${a.path}\` | ${a.perm.replace(/([\w]+\.[\w_]+)/g, '`$1`')} |`).join('\n')}
`;
fs.writeFileSync(path.join(DOCS, 'api-permissions.md'), pm);

// ---------- render every .mmd ----------
const { chromium } = freq('@playwright/test');
const mermaidJs = pathToFileURL(path.join(ROOT, 'tools/docs/node_modules/mermaid/dist/mermaid.min.js')).href;
const host = path.join(ROOT, 'tools/docs/.build/mermaid.html');
fs.mkdirSync(path.dirname(host), { recursive: true });
fs.writeFileSync(host, `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: 'Phetsarath OT'; src: url('${pathToFileURL(path.join(ROOT, 'frontend/src/assets/fonts/PhetsarathOT.ttf')).href}'); }
body { margin: 0; background: #fff; } #out { display: inline-block; padding: 16px; }</style>
<script src="${mermaidJs}"></script><div id="out"></div>`);
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ deviceScaleFactor: 2 });
await page.goto(pathToFileURL(host).href);
await page.evaluate(() => window.mermaid.initialize({
  startOnLoad: false, securityLevel: 'strict', theme: 'base',
  themeVariables: { fontFamily: "'Segoe UI', 'Phetsarath OT', sans-serif", fontSize: '15px', primaryColor: '#fff4ed', primaryBorderColor: '#c4520f', primaryTextColor: '#1d2128', lineColor: '#667085', secondaryColor: '#f2f4f7', tertiaryColor: '#ffffff', clusterBkg: '#f9fafb', clusterBorder: '#d0d5dd' },
  er: { useMaxWidth: false }, flowchart: { useMaxWidth: false, htmlLabels: true, curve: 'basis' }, sequence: { useMaxWidth: false }, state: { useMaxWidth: false },
}));
const rendered = [];
for (const f of fs.readdirSync(SRC).filter((x) => x.endsWith('.mmd')).sort()) {
  const name = f.replace(/\.mmd$/, '');
  const code = fs.readFileSync(path.join(SRC, f), 'utf8');
  const svg = await page.evaluate(async ([n, c]) => (await window.mermaid.render(`m_${n.replace(/\W/g, '_')}`, c)).svg, [name, code]);
  fs.writeFileSync(path.join(DIA, `${name}.svg`), svg);
  await page.evaluate((s) => { document.getElementById('out').innerHTML = s; }, svg);
  await page.locator('#out').screenshot({ path: path.join(DIA, `${name}.png`) });
  rendered.push(name);
}
await browser.close();
console.log(`data-dictionary.md: ${tables.length} tables / ${cols.length} columns (real DB ${realCount.t}/${realCount.c}, diff ${diff.length})`);
console.log(`api-permissions.md: ${api.length} API routes, ${screens.length} screens, ${roleNames.length} roles`);
console.log(`diagrams: ${rendered.join(', ')}`);
