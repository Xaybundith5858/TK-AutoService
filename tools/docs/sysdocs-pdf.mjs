// PDF of docs/system-documentation/*.md (cover, contents with page numbers, header/footer, bookmarks) via pdf_build.py
//   node tools/docs/sysdocs-pdf.mjs  → docs/system-documentation/TK-AutoService-System-Documentation.pdf
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { marked } = createRequire(import.meta.url)('marked');
const DOCS = path.join(ROOT, 'docs/system-documentation');
const BUILD = path.join(ROOT, 'tools/docs/.build/sysdocs');
fs.mkdirSync(BUILD, { recursive: true });
const FILES = ['overview', 'architecture', 'process-flows', 'database', 'data-dictionary', 'security', 'api-permissions', 'operations', 'FEATURE_INVENTORY'];
const git = (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch { return 'dev'; } })();
const now = new Date(Date.now() + 7 * 3600e3);
const DATE = `${String(now.getUTCDate()).padStart(2, '0')}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${now.getUTCFullYear()}`;
const VERSION = `1.0 (${git})`;
const TITLE = 'เอกสารระบบ TK Auto Service';
const fileUrl = (p) => pathToFileURL(p).href;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ids = []; const outline = []; const toc = [];
let body = '';
for (const f of FILES) {
  let md = fs.readFileSync(path.join(DOCS, `${f}.md`), 'utf8');
  // links to other .md files are meaningless on paper: keep the text only
  md = md.replace(/\[([^\]]+)\]\((?!https?:)[^)]*\.md[^)]*\)/g, '$1');
  let html = marked.parse(md);
  html = html.replace(/<img src="([^"]+)"/g, (_, src) => `<img src="${fileUrl(path.resolve(DOCS, src))}"`);
  let n = 0;
  html = html.replace(/<h([12])>(.*?)<\/h\1>/g, (_, lv, inner) => {
    const id = `${f}-${n += 1}`;
    const text = inner.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    if (lv === '2' && f === 'data-dictionary') return `<h2>${inner}</h2>`; // domain headings only in outline below
    ids.push(id); outline.push([Number(lv), text, id]);
    toc.push(`<li class="${lv === '1' ? 'ch' : 'sub'}"><span class="tt">${esc(text)}</span><span class="pn" data-p="${id}">000</span></li>`);
    return `<h${lv} class="h${lv}"><span class="mk">TKMARK_${id}_END</span>${inner}</h${lv}>`;
  });
  body += `<section class="doc">${html}</section>`;
}

const CSS = `
@font-face { font-family: 'Phetsarath OT'; src: url('${fileUrl(path.join(ROOT, 'frontend/src/assets/fonts/PhetsarathOT.ttf'))}'); }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: 'Leelawadee UI', 'Phetsarath OT', 'Segoe UI', sans-serif; font-size: 10pt; line-height: 1.65; color: #1d2128; }
.mk { position: absolute; left: 0; font-size: 1px; color: #fff; }
h1, h2, h3 { position: relative; line-height: 1.4; break-after: avoid; }
.doc { break-before: page; }
.doc h1 { font-size: 18pt; border-bottom: 1.2pt solid #c4520f; padding-bottom: 2mm; margin: 0 0 4mm; }
.doc h2 { font-size: 13pt; margin: 6mm 0 2mm; }
.doc h3 { font-size: 11pt; margin: 4mm 0 1.5mm; }
blockquote { margin: 2mm 0; padding: 2mm 4mm; background: #f2f4f7; border-radius: 4px; color: #344054; }
code { font-family: Consolas, monospace; font-size: 8.5pt; background: #f3f4f6; padding: 0 3px; border-radius: 3px; }
pre { background: #f6f7f9; padding: 3mm; border-radius: 4px; font-size: 8pt; line-height: 1.45; white-space: pre-wrap; break-inside: avoid; }
pre code { background: none; padding: 0; }
table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; font-size: 8.5pt; }
th, td { border-bottom: 0.4pt solid #e5e7eb; padding: 1.2mm 1.6mm; text-align: left; vertical-align: top; word-break: break-word; }
th { background: #f2f4f7; }
tr { break-inside: avoid; }
img { display: block; max-width: 100%; max-height: 225mm; margin: 3mm auto; object-fit: contain; }
.toc h1 { font-size: 20pt; margin: 0 0 6mm; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc li { display: flex; gap: 6px; padding: 1.3mm 0; border-bottom: 0.3pt solid #e5e7eb; }
.toc li.ch { font-weight: 700; margin-top: 2mm; border-bottom-color: #c4520f; }
.toc li.sub { padding-left: 7mm; }
.toc .tt { flex: 1; }
.toc .pn { width: 12mm; text-align: right; }
`;
const bodyPath = path.join(BUILD, 'system.body.html');
fs.writeFileSync(bodyPath, `<!doctype html><html lang="th"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
<section class="toc"><h1>สารบัญ</h1><ol>${toc.join('')}</ol></section>${body}</body></html>`);
const coverPath = path.join(BUILD, 'system.cover.html');
fs.writeFileSync(coverPath, `<!doctype html><html lang="th"><head><meta charset="utf-8"><style>${CSS}
@page { margin: 0; } .cover { width: 210mm; height: 297mm; background: #0f1115; color: #eef1f5; padding: 32mm 22mm; box-sizing: border-box; display: flex; flex-direction: column; }
.cover img { width: 62mm; margin: 0 0 14mm; } .cover .b { color: #f07a33; font: 700 13pt 'Segoe UI'; margin-bottom: 4mm; }
.cover h1 { font-size: 28pt; margin: 0 0 4mm; color: #fff; border: 0; } .cover h2 { font-size: 13pt; font-weight: 400; color: #c9cfd8; margin: 0 0 auto; }
.cover .m { border-top: 1pt solid #353b45; padding-top: 6mm; display: grid; grid-template-columns: 30mm 1fr; gap: 1.5mm 4mm; color: #c9cfd8; }
</style></head><body><div class="cover"><img src="${fileUrl(path.join(ROOT, 'frontend/public/brand/logo.webp'))}" alt="TK Offroad">
<div class="b">TK Auto Service</div><h1>${TITLE}</h1><h2>System documentation for handover · architecture · database · security · operations</h2>
<div class="m"><span>ฉบับ</span><span>${VERSION}</span><span>วันที่</span><span>${DATE}</span><span>ฐานข้อมูล</span><span>72 ตาราง · 872 คอลัมน์ · migration 001–023</span></div></div></body></html>`);
const job = { lc: 'th', body: bodyPath, cover: coverPath, out: path.join(DOCS, 'TK-AutoService-System-Documentation.pdf'), title: TITLE, ids, outline,
  header: `TK Auto Service · ${TITLE}`, version: `ฉบับ ${VERSION} · ${DATE}` };
const jobsPath = path.join(BUILD, 'jobs.json');
fs.writeFileSync(jobsPath, JSON.stringify([job]));
execFileSync('python', [path.join(ROOT, 'tools/docs/pdf_build.py'), jobsPath], { stdio: 'inherit' });
