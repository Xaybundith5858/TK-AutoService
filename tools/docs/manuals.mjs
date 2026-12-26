// PDF user manuals generated from the same help articles the in-app Help Center shows (single source of truth).
//   node tools/docs/manuals.mjs            → frontend/public/help/pdf/lo/<module>.pdf (15) + <lc>/TK-AutoService-Manual-<lc>.pdf (lo/th/en)
// Step 1 (this file): HTML per manual into tools/docs/.build/manuals/ + jobs.json
// Step 2 (pdf_build.py): Edge prints PDF, two-pass TOC page numbers, cover merge, bookmarks, metadata, Lao text check.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fe = (p) => pathToFileURL(path.join(ROOT, 'frontend/src', p)).href;
const fileUrl = (p) => pathToFileURL(path.join(ROOT, p)).href;
const BUILD = path.join(ROOT, 'tools/docs/.build/manuals');
const OUT = path.join(ROOT, 'frontend/public/help/pdf');
const LOCALES = ['lo', 'th', 'en'];

const dict = (await import(fe('i18n/dict.js'))).default;
const help = await import(fe('help/index.js'));
const arts = {};
for (const m of ['start', 'sales', 'install', 'repair', 'stock', 'finance', 'system']) for (const a of (await import(fe(`help/content/${m}.js`))).default) arts[a.id] = a;

const IDX = { lo: 0, th: 1, en: 2 };
// ป้ายที่มีช่องแทนค่า เช่น "ขั้นต่อไป: {s}" → "ขั้นต่อไป: …" (เหมือน HelpArticle.vue)
const t = (k, lc) => (dict[k] ? dict[k][IDX[lc]].replace(/\{mm\}/g, '80').replace(/\{\w+\}/g, '…') : k);
const L = (v, lc) => help.L(v, lc);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rich = (v, lc) => esc(L(v, lc))
  .replace(/\[\[([\w.]+)\]\]/g, (_, k) => `<b class="ui">${esc(t(k, lc))}</b>`)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/`(.+?)`/g, '<code>$1</code>');

const git = (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch { return 'dev'; } })();
const now = new Date(Date.now() + 7 * 3600e3); // Asia/Vientiane (+07:00)
const DATE = `${String(now.getUTCDate()).padStart(2, '0')}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${now.getUTCFullYear()}`;
const VERSION = `1.0 (${git})`;

const W = {
  manual: { lo: 'ຄູ່ມືການໃຊ້ງານ', th: 'คู่มือการใช้งาน', en: 'User manual' },
  full: { lo: 'ຄູ່ມືການໃຊ້ງານ ຄົບທຸກໂມດູນ', th: 'คู่มือการใช้งาน ครบทุกโมดูล', en: 'Complete user manual' },
  toc: { lo: 'ສາລະບານ', th: 'สารบัญ', en: 'Contents' },
  version: { lo: 'ສະບັບ', th: 'ฉบับ', en: 'Version' },
  date: { lo: 'ວັນທີ', th: 'วันที่', en: 'Date' },
  sample: { lo: 'ພາບໜ້າຈໍທັງໝົດໃຊ້ຂໍ້ມູນຕົວຢ່າງ — ບໍ່ແມ່ນຂໍ້ມູນລູກຄ້າຈິງ.', th: 'ภาพหน้าจอทั้งหมดใช้ข้อมูลตัวอย่าง ไม่ใช่ข้อมูลลูกค้าจริง', en: 'All screenshots use sample data — no real customer data.' },
  intro: { lo: 'ແນະນຳ', th: 'บทนำ', en: 'Introduction' },
  introText: { lo: 'ຄູ່ມືນີ້ອະທິບາຍວິທີໃຊ້ໜ້າຈໍຕໍ່ໄປນີ້ ຕາມລຳດັບການເຮັດວຽກຈິງໃນຮ້ານ:', th: 'คู่มือนี้อธิบายวิธีใช้หน้าจอต่อไปนี้ ตามลำดับการทำงานจริงในร้าน:', en: 'This manual explains how to use the following screens, in the order work happens in the shop:' },
  access: { lo: 'ການເຂົ້າໃຊ້', th: 'การเข้าใช้', en: 'Access' },
  accessText: {
    lo: 'ເຂົ້າສູ່ລະບົບດ້ວຍບັນຊີຂອງທ່ານເອງ. ເມນູທີ່ເຫັນຂຶ້ນກັບບົດບາດ — ຖ້າບໍ່ເຫັນເມນູ ໃຫ້ຂໍສິດຈາກເຈົ້າຂອງຮ້ານ. ໃນໂປຣແກຣມ ກົດປຸ່ມ (?) ຫຼື F1 ເພື່ອເປີດຄູ່ມືຂອງໜ້າທີ່ກຳລັງໃຊ້.',
    th: 'เข้าสู่ระบบด้วยบัญชีของคุณเอง เมนูที่เห็นขึ้นกับบทบาท ถ้าไม่เห็นเมนูให้ขอสิทธิ์จากเจ้าของร้าน ในโปรแกรมกดปุ่ม (?) หรือ F1 เพื่อเปิดคู่มือของหน้าที่กำลังใช้',
    en: 'Sign in with your own account. The menus you see depend on your role — if a menu is missing, ask the owner for access. In the app, press (?) or F1 to open the help for the current page.',
  },
  roles: { lo: 'ບົດບາດທີ່ໃຊ້ໄດ້', th: 'บทบาทที่ใช้ได้', en: 'Roles with access' },
  faq: { lo: 'ຄຳຖາມທີ່ພົບເລື້ອຍ ແລະ ຂໍ້ຜິດພາດ', th: 'คำถามที่พบบ่อยและข้อผิดพลาด', en: 'FAQ and common mistakes' },
  noFaq: { lo: 'ບໍ່ມີ', th: 'ไม่มี', en: 'None' },
  when: { lo: 'ໃຊ້ເມື່ອໃດ', th: 'ใช้เมื่อไร', en: 'When to use' },
  who: { lo: 'ໃຜໃຊ້ໄດ້', th: 'ใครใช้ได้', en: 'Who can use it' },
  steps: { lo: 'ຂັ້ນຕອນ', th: 'ขั้นตอน', en: 'Steps' },
  fields: { lo: 'ຊ່ອງຂໍ້ມູນ', th: 'ช่องข้อมูล', en: 'Fields' },
  buttons: { lo: 'ປຸ່ມ', th: 'ปุ่ม', en: 'Buttons' },
  result: { lo: 'ຜົນທີ່ໄດ້', th: 'ผลที่ได้', en: 'Expected result' },
  rules: { lo: 'ກົດຂອງຮ້ານ ແລະ ຂໍ້ຄວນລະວັງ', th: 'กฎของร้านและข้อควรระวัง', en: 'Business rules & warnings' },
  related: { lo: 'ບົດຄວາມທີ່ກ່ຽວຂ້ອງ', th: 'บทความที่เกี่ยวข้อง', en: 'Related articles' },
  name: { lo: 'ຊື່', th: 'ชื่อ', en: 'Name' },
  desc: { lo: 'ຄວາມໝາຍ', th: 'ความหมาย', en: 'Meaning' },
  partial: { lo: 'ບາງສ່ວນ: ຍັງບໍ່ໄດ້ທົດສອບກັບອຸປະກອນຈິງ', th: 'บางส่วน: ยังไม่ได้ทดสอบกับอุปกรณ์จริง', en: 'Partial: not yet tested with real devices' },
};
const w = (k, lc) => W[k][lc];
const moduleTitle = (mid, lc) => {
  const m = help.MODULES.find((x) => x.articles.includes(help.MANUALS.find((y) => y.id === mid).articles[0]));
  return L(m.title, lc);
};
const manualName = (man, lc) => man.articles.map((id) => L(arts[id].title, lc)).join(' · ');

const CSS = (lc) => `
@font-face { font-family: 'Phetsarath OT'; src: url('${fileUrl('frontend/src/assets/fonts/PhetsarathOT.ttf')}') format('truetype'); }
@page { size: A4; margin: 20mm 16mm 18mm 16mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: ${lc === 'th' ? "'Leelawadee UI', 'Phetsarath OT'" : "'Phetsarath OT', 'Leelawadee UI'"}, 'Segoe UI', sans-serif; font-size: 10.5pt; line-height: 1.7; color: #1d2128; }
h1, h2, h3 { line-height: 1.4; margin: 0; font-weight: 700; }
b, strong { font-weight: 700; }
b.ui { color: #9a3f0a; }
code { font-family: Consolas, monospace; font-size: 9pt; background: #f3f4f6; padding: 0 4px; border-radius: 3px; }
.mk { position: absolute; left: 0; font-size: 1px; color: #fff; }
.toc h1 { font-size: 20pt; margin-bottom: 8mm; color: #0f1115; }
.toc ol { list-style: none; margin: 0; padding: 0; }
.toc li { display: flex; align-items: baseline; gap: 6px; padding: 1.6mm 0; border-bottom: 0.3pt solid #e5e7eb; }
.toc li.ch { font-weight: 700; margin-top: 3mm; border-bottom: 0.6pt solid #c4520f; }
.toc li.sub { padding-left: 7mm; }
.toc .tt { flex: 1; }
.toc .pn { width: 12mm; text-align: right; font-variant-numeric: tabular-nums; }
.chapter { break-before: page; }
.chapter > h1 { font-size: 19pt; color: #0f1115; padding-bottom: 3mm; border-bottom: 1.2pt solid #c4520f; margin-bottom: 5mm; }
.intro p { margin: 0 0 3mm; }
.intro ul { margin: 0 0 4mm; padding-left: 6mm; }
.chips { display: flex; flex-wrap: wrap; gap: 2mm; margin: 1mm 0 4mm; }
.chip { border: 0.6pt solid #d0d5dd; border-radius: 10px; padding: 0 3mm; font-size: 9pt; background: #f9fafb; }
.art { break-before: page; position: relative; }
.art > h2 { font-size: 15pt; color: #0f1115; margin-bottom: 2mm; }
.summary { color: #344054; margin: 0 0 3mm; }
.status { display: inline-block; font-size: 8.5pt; background: #fff4e5; color: #8a4b00; border-radius: 4px; padding: 0 2mm; margin-bottom: 2mm; }
.box { border-radius: 6px; padding: 3mm 4mm; margin: 3mm 0; break-inside: avoid; }
.box h3 { font-size: 10.5pt; margin-bottom: 1mm; }
.box.when { background: #f2f4f7; }
.box.rules { background: #fff4ed; border-left: 0; }
.box.rules h3 { color: #9a3f0a; }
.box.result { background: #ecfdf3; }
.box.result h3 { color: #067647; }
.box ul { margin: 0; padding-left: 5mm; }
h3.sec { font-size: 11.5pt; margin: 4mm 0 2mm; color: #0f1115; break-after: avoid; }
.box h3, figure + h3 { break-after: avoid; }
ol.steps { margin: 0; padding-left: 0; list-style: none; counter-reset: s; }
ol.steps li { counter-increment: s; position: relative; padding-left: 9mm; margin-bottom: 2mm; break-inside: avoid; }
ol.steps li::before { content: counter(s); position: absolute; left: 0; top: 0.5mm; width: 6mm; height: 6mm; border-radius: 50%; background: #c4520f; color: #fff; font: 700 9pt/6mm Arial, sans-serif; text-align: center; }
figure { margin: 4mm 0; break-inside: avoid; text-align: center; }
figure img { max-width: 100%; max-height: 150mm; border: 0.5pt solid #d0d5dd; border-radius: 4px; }
figcaption { font-size: 9pt; color: #475467; margin-top: 1.5mm; }
.marks { list-style: none; padding: 0; margin: 1.5mm 0 0; text-align: left; font-size: 9pt; display: grid; grid-template-columns: 1fr 1fr; gap: 1mm 5mm; }
.marks li { display: flex; gap: 2mm; align-items: baseline; }
.marks .n { flex: none; width: 5mm; height: 5mm; border-radius: 50%; background: #e5484d; color: #fff; font: 700 8pt/5mm Arial, sans-serif; text-align: center; }
table { width: 100%; border-collapse: collapse; margin: 1mm 0 3mm; font-size: 9.5pt; break-inside: auto; }
th, td { text-align: left; vertical-align: top; padding: 1.5mm 2mm; border-bottom: 0.4pt solid #e5e7eb; }
th { background: #f2f4f7; font-weight: 700; }
td:first-child { width: 34%; font-weight: 700; }
tr { break-inside: avoid; }
.related { font-size: 9.5pt; color: #475467; }
.faq dl { margin: 0; }
.faq dt { font-weight: 700; margin-top: 3mm; }
.faq dd { margin: 0 0 0 5mm; }
`;

function articleHtml(a, lc) {
  const shots = (a.shots || []).map((s) => `
    <figure><img src="${fileUrl(`frontend/public/help/screens/${s.src}.jpg`)}" alt="${esc(L(s.caption, lc))}">
      <figcaption>${rich(s.caption, lc)}</figcaption>
      ${s.marks?.length ? `<ol class="marks">${s.marks.map((m, i) => `<li><span class="n">${i + 1}</span><span>${rich(m, lc)}</span></li>`).join('')}</ol>` : ''}
    </figure>`).join('');
  const table = (rows, head) => (rows?.length ? `<h3 class="sec">${w(head, lc)}</h3><table><thead><tr><th>${w('name', lc)}</th><th>${w('desc', lc)}</th></tr></thead><tbody>${
    rows.map((x) => `<tr><td>${esc(x.k ? t(x.k, lc) : L(x.name, lc))}</td><td>${rich(x.desc, lc)}</td></tr>`).join('')}</tbody></table>` : '');
  return `
  <section class="art" id="a-${a.id}"><span class="mk">TKMARK_${a.id}_END</span>
    <h2>${esc(L(a.title, lc))}</h2>
    ${a.status === 'partial' ? `<div class="status">${w('partial', lc)}</div>` : ''}
    <p class="summary">${rich(a.summary, lc)}</p>
    ${a.roles?.length ? `<div class="chips"><span>${w('who', lc)}:</span>${a.roles.map((r) => `<span class="chip">${esc(t(`role.${r}`, lc))}</span>`).join('')}</div>` : ''}
    ${a.when ? `<div class="box when"><h3>${w('when', lc)}</h3>${rich(a.when, lc)}</div>` : ''}
    ${a.steps?.length ? `<h3 class="sec">${w('steps', lc)}</h3><ol class="steps">${a.steps.map((s) => `<li>${rich(s, lc)}</li>`).join('')}</ol>` : ''}
    ${shots}
    ${table(a.fields, 'fields')}${table(a.buttons, 'buttons')}
    ${a.rules?.length ? `<div class="box rules"><h3>${w('rules', lc)}</h3><ul>${a.rules.map((r) => `<li>${rich(r, lc)}</li>`).join('')}</ul></div>` : ''}
    ${a.result ? `<div class="box result"><h3>${w('result', lc)}</h3>${rich(a.result, lc)}</div>` : ''}
    ${a.related?.length ? `<p class="related"><b>${w('related', lc)}:</b> ${a.related.filter((r) => arts[r]).map((r) => esc(L(arts[r].title, lc))).join(' · ')}</p>` : ''}
  </section>`;
}

function chapterHtml(man, lc, num) {
  const list = man.articles.map((id) => arts[id]);
  const roles = [...new Set(list.flatMap((a) => a.roles || []))];
  const faq = list.flatMap((a) => (a.mistakes || []).map((m) => ({ a, m })));
  return `
  <section class="chapter intro" id="c-${man.id}"><span class="mk">TKMARK_c-${man.id}_END</span>
    <h1>${num ? `${num}. ` : ''}${esc(moduleTitle(man.id, lc))} — ${esc(manualName(man, lc))}</h1>
    <h3 class="sec">${w('intro', lc)}</h3>
    <p>${w('introText', lc)}</p>
    <ul>${list.map((a) => `<li><b>${esc(L(a.title, lc))}</b> — ${rich(a.summary, lc)}</li>`).join('')}</ul>
    <h3 class="sec">${w('access', lc)}</h3>
    <p>${w('accessText', lc)}</p>
    <div class="chips"><span>${w('roles', lc)}:</span>${roles.map((r) => `<span class="chip">${esc(t(`role.${r}`, lc))}</span>`).join('')}</div>
    <div class="faq"><h3 class="sec">${w('faq', lc)}</h3>
      ${faq.length ? `<dl>${faq.map(({ a, m }) => `<dt>${esc(L(a.title, lc))}</dt><dd>${rich(m, lc)}</dd>`).join('')}</dl>` : `<p>${w('noFaq', lc)}</p>`}
    </div>
  </section>
  ${list.map((a) => articleHtml(a, lc)).join('')}`;
}

function tocHtml(mans, lc, full) {
  const items = mans.flatMap((man, i) => [
    `<li class="ch"><span class="tt">${full ? `${i + 1}. ` : ''}${esc(moduleTitle(man.id, lc))} — ${esc(manualName(man, lc))}</span><span class="pn" data-p="c-${man.id}">000</span></li>`,
    ...man.articles.map((id) => `<li class="sub"><span class="tt">${esc(L(arts[id].title, lc))}</span><span class="pn" data-p="${id}">000</span></li>`),
  ]);
  return `<section class="toc"><h1>${w('toc', lc)}</h1><ol>${items.join('')}</ol></section>`;
}

const page = (lc, title, body) => `<!doctype html><html lang="${lc}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS(lc)}</style></head><body>${body}</body></html>`;

function coverHtml(lc, title, subtitle) {
  return `<!doctype html><html lang="${lc}"><head><meta charset="utf-8"><style>${CSS(lc)}
  @page { margin: 0; }
  .cover { width: 210mm; height: 297mm; background: #0f1115; color: #eef1f5; position: relative; padding: 32mm 22mm; display: flex; flex-direction: column; }
  .cover img { width: 62mm; margin-bottom: 14mm; }
  .cover .brand { font: 700 13pt 'Segoe UI', sans-serif; color: #f07a33; margin-bottom: 4mm; }
  .cover h1 { font-size: 30pt; color: #fff; margin-bottom: 5mm; }
  .cover h2 { font-size: 15pt; color: #c9cfd8; font-weight: 400; margin-bottom: auto; }
  .cover .meta { border-top: 1pt solid #353b45; padding-top: 6mm; font-size: 10.5pt; color: #c9cfd8; display: grid; grid-template-columns: 30mm 1fr; gap: 1.5mm 4mm; }
  .cover .note { margin-top: 6mm; font-size: 9pt; color: #98a2b3; }
  </style></head><body><div class="cover">
    <img src="${fileUrl('frontend/public/brand/logo.webp')}" alt="TK Offroad">
    <div class="brand">TK Auto Service</div>
    <h1>${esc(title)}</h1>
    <h2>${esc(subtitle)}</h2>
    <div class="meta"><span>${w('version', lc)}</span><span>${VERSION}</span><span>${w('date', lc)}</span><span>${DATE}</span></div>
    <div class="note">${w('sample', lc)}</div>
  </div></body></html>`;
}

fs.rmSync(BUILD, { recursive: true, force: true });
const jobs = [];
function addJob(lc, file, title, subtitle, mans, full) {
  const dir = path.join(BUILD, lc); fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, path.basename(file, '.pdf'));
  const body = tocHtml(mans, lc, full) + mans.map((m, i) => chapterHtml(m, lc, full ? i + 1 : 0)).join('');
  fs.writeFileSync(`${base}.body.html`, page(lc, title, body));
  fs.writeFileSync(`${base}.cover.html`, coverHtml(lc, title, subtitle));
  const ids = mans.flatMap((m) => [`c-${m.id}`, ...m.articles]);
  const outline = mans.flatMap((m, i) => [[1, `${full ? `${i + 1}. ` : ''}${moduleTitle(m.id, lc)} — ${manualName(m, lc)}`, `c-${m.id}`], ...m.articles.map((id) => [2, L(arts[id].title, lc), id])]);
  jobs.push({ lc, body: `${base}.body.html`, cover: `${base}.cover.html`, out: path.join(OUT, lc, file), title, ids, outline,
    header: `TK Auto Service · ${title}`, version: `${w('version', lc)} ${VERSION} · ${DATE}` });
}
for (const man of help.MANUALS) addJob('lo', `${man.id}.pdf`, `${w('manual', 'lo')}: ${manualName(man, 'lo')}`, moduleTitle(man.id, 'lo'), [man], false);
for (const lc of LOCALES) addJob(lc, `TK-AutoService-Manual-${lc}.pdf`, w('full', lc), 'Sales · Installation · Repair · Stock · Finance · System', help.MANUALS, true);
fs.writeFileSync(path.join(BUILD, 'jobs.json'), JSON.stringify(jobs, null, 1));
console.log(`HTML for ${jobs.length} PDFs → ${path.relative(ROOT, BUILD)}`);
execFileSync('python', [path.join(ROOT, 'tools/docs/pdf_build.py'), path.join(BUILD, 'jobs.json')], { stdio: 'inherit' });
