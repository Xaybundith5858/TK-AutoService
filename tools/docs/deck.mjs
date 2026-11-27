// Client presentation (editable .pptx, imports into Canva / Google Slides) built from real screenshots.
//   node tools/docs/deck.mjs  → docs/presentations/TK-AutoService-Client.pptx
//   then tools/docs/deck-export.ps1 → .pdf + slides/*.png (needs Microsoft PowerPoint)
// No invented numbers: counts come from the code (roles, tables, articles); money examples are labelled as examples.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const PptxGenJS = require('pptxgenjs');
const JSZip = require('jszip');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = path.join(ROOT, 'frontend/public/help/screens');
const OUTDIR = path.join(ROOT, 'docs/presentations');
const OUT = path.join(OUTDIR, 'TK-AutoService-Client.pptx');
const BUILD = path.join(ROOT, 'tools/docs/.build');
fs.mkdirSync(OUTDIR, { recursive: true }); fs.mkdirSync(BUILD, { recursive: true });
const LOGO = path.join(BUILD, 'logo.png'); // PowerPoint/Canva do not all read WEBP → convert the brand logo once
execFileSync('python', ['-c', `from PIL import Image; Image.open(r'${path.join(ROOT, 'frontend/public/brand/logo.webp')}').save(r'${LOGO}')`]);

const THEME = {
  name: 'TK Offroad', headFontFace: 'Leelawadee UI', bodyFontFace: 'Leelawadee UI', // ships with Windows, has Lao + Thai glyphs
  colors: { dk1: '0F1115', lt1: 'FFFFFF', dk2: '1D2128', lt2: 'F4F5F7', accent1: 'C4520F', accent2: 'F07A33', accent3: '12B76A', accent4: '5B7FAE', accent5: 'F5B14C', accent6: '98A2B3', hlink: 'C4520F', folHlink: '7A3A10' },
};
const H = THEME.colors; // hex-only options (shadows) use these
const pres = new PptxGenJS();
pres.layout = 'LAYOUT_WIDE'; // 13.333 × 7.5 in
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = 'TK Auto Service'; pres.author = 'TK Auto Service'; pres.company = 'TK Design Individual Enterprise';
const C = pres.SchemeColor;
const W = 13.333;

// ---------- layouts ----------
pres.defineSlideMaster({
  title: 'TK Title', background: { color: C.text1 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: 0.8, y: 3.1, w: 7.2, h: 1.2, fontSize: 44, bold: true, color: C.background1, valign: 'bottom', align: 'left', margin: 0 }, text: 'Title' } },
    { placeholder: { options: { name: 'body', type: 'body', x: 0.8, y: 4.45, w: 7.2, h: 1.6, fontSize: 18, color: C.accent6, valign: 'top', align: 'left', margin: 0, lineSpacingMultiple: 1.15 }, text: 'Subtitle' } },
  ],
});
pres.defineSlideMaster({
  title: 'TK Content', background: { color: C.background1 },
  objects: [
    { image: { path: LOGO, x: W - 0.95, y: 0.3, w: 0.55, h: 0.55 } },
    { text: { text: 'TK Auto Service · TK Offroad', options: { x: 0.6, y: 7.0, w: 6, h: 0.3, fontSize: 9, color: C.accent6, margin: 0 } } },
    { placeholder: { options: { name: 'title', type: 'title', x: 0.6, y: 0.35, w: 10.8, h: 0.75, fontSize: 28, bold: true, color: C.text1, valign: 'middle', align: 'left', margin: 0 }, text: 'Title' } },
    { placeholder: { options: { name: 'body', type: 'body', x: 0.6, y: 1.08, w: 10.8, h: 0.45, fontSize: 14, color: C.accent1, valign: 'top', margin: 0 }, text: 'Subtitle' } },
  ],
  slideNumber: { x: W - 1.2, y: 7.0, w: 0.6, h: 0.3, fontSize: 9, color: C.accent6, align: 'right' },
});
pres.defineSlideMaster({
  title: 'TK Dark', background: { color: C.text1 },
  objects: [
    { image: { path: LOGO, x: W - 1.1, y: 0.35, w: 0.7, h: 0.7 } },
    { placeholder: { options: { name: 'title', type: 'title', x: 0.6, y: 0.45, w: 10.8, h: 0.8, fontSize: 30, bold: true, color: C.background1, valign: 'middle', align: 'left', margin: 0 }, text: 'Title' } },
    { placeholder: { options: { name: 'body', type: 'body', x: 0.6, y: 1.25, w: 10.8, h: 0.45, fontSize: 14, color: C.accent2, valign: 'top', margin: 0 }, text: 'Subtitle' } },
  ],
  slideNumber: { x: W - 1.2, y: 7.0, w: 0.6, h: 0.3, fontSize: 9, color: C.accent6, align: 'right' },
});

// ---------- helpers ----------
function jpegSize(file) { // width/height from the SOF marker — keeps screenshots undistorted
  const b = fs.readFileSync(file); let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) { i += 1; continue; }
    const m = b[i + 1]; const len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  throw new Error(`no size in ${file}`);
}
let objN = 0;
const oname = (s) => `${s}-${objN += 1}`;
// Motif: screenshot on a white rounded "screen card" with a soft shadow; image fitted, never stretched.
function shot(slide, name, box, { crop } = {}) {
  const file = path.join(SHOTS, `${name}.jpg`);
  const { w: pw, h: ph } = jpegSize(file);
  const srcH = crop ? Math.min(ph, Math.round(pw * crop)) : ph;
  const pad = 0.08;
  const r = Math.min((box.w - 2 * pad) / pw, (box.h - 2 * pad) / srcH);
  const iw = pw * r; const ih = srcH * r;
  const x = box.x + (box.w - iw) / 2 - pad; const y = box.y + (box.h - ih) / 2 - pad;
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: iw + 2 * pad, h: ih + 2 * pad, rectRadius: 0.08, fill: { color: C.background1 }, line: { color: C.background2, width: 1 },
    shadow: { type: 'outer', color: H.dk1, opacity: 0.18, blur: 10, offset: 3, angle: 90 }, objectName: oname(`frame-${name}`) });
  // crop: the picture keeps its full scaled size and only the top part (iw × ih) is shown
  slide.addImage({ path: file, x: x + pad, y: y + pad, w: iw, h: crop ? ph * r : ih, objectName: oname(`shot-${name}`), altText: `Screenshot: ${name} (sample data)`,
    ...(crop ? { sizing: { type: 'crop', w: iw, h: ih, x: 0, y: 0 } } : {}) });
}
function points(slide, items, box, { dark = false, size = 15 } = {}) {
  const gap = box.h / items.length;
  items.forEach((t, i) => {
    const y = box.y + i * gap;
    slide.addShape(pres.shapes.OVAL, { x: box.x, y: y + 0.04, w: 0.38, h: 0.38, fill: { color: C.accent1 }, line: { color: C.accent1 }, objectName: oname('num') });
    slide.addText(String(i + 1), { x: box.x, y: y + 0.04, w: 0.38, h: 0.38, fontSize: 12, bold: true, color: C.background1, align: 'center', valign: 'middle', margin: 0, isTextBox: true, objectName: oname('num-t') });
    const [head, sub] = Array.isArray(t) ? t : [t];
    slide.addText(sub ? [{ text: head, options: { bold: true, breakLine: true } }, { text: sub, options: { fontSize: size - 3, color: dark ? C.accent6 : C.text2 } }] : head,
      { x: box.x + 0.55, y, w: box.w - 0.55, h: gap - 0.05, fontSize: size, color: dark ? C.background1 : C.text1, valign: 'top', margin: 0, isTextBox: true, objectName: oname('pt') });
  });
}
const note = (slide, text) => slide.addText(text, { x: 0.6, y: 6.62, w: 7.5, h: 0.3, fontSize: 9, italic: true, color: C.accent6, margin: 0, isTextBox: true, objectName: oname('note') });
const SAMPLE = 'ພາບໜ້າຈໍຈາກລະບົບຈິງ ໃຊ້ຂໍ້ມູນຕົວຢ່າງ (ບໍ່ແມ່ນຂໍ້ມູນລູກຄ້າ)';
function content(section, title, sub, notes) {
  const s = pres.addSlide({ masterName: 'TK Content', sectionTitle: section });
  s.addText(title, { placeholder: 'title' });
  s.addText(sub, { placeholder: 'body' });
  if (notes) s.addNotes(notes);
  return s;
}
// screenshot right, numbered points left
function shotSlide(section, title, sub, img, pts, notes, opts = {}) {
  const s = content(section, title, sub, notes);
  points(s, pts, { x: 0.6, y: 1.85, w: 4.3, h: 4.6 });
  shot(s, img, { x: 5.2, y: 1.65, w: 7.55, h: 4.95 }, opts);
  note(s, SAMPLE);
  return s;
}
function card(slide, x, y, w, h, head, body, { dark = false, accent = C.accent1 } = {}) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.1, fill: { color: dark ? C.text2 : C.background2 }, line: { color: dark ? C.text2 : C.background2 }, objectName: oname('card') });
  slide.addShape(pres.shapes.OVAL, { x: x + 0.25, y: y + 0.25, w: 0.22, h: 0.22, fill: { color: accent }, line: { color: accent }, objectName: oname('dot') });
  slide.addText([{ text: head, options: { bold: true, fontSize: 16, color: dark ? C.background1 : C.text1, breakLine: true } }, { text: body, options: { fontSize: 12, color: dark ? C.accent6 : C.text2 } }],
    { x: x + 0.25, y: y + 0.6, w: w - 0.5, h: h - 0.75, valign: 'top', margin: 0, paraSpaceAfter: 4, isTextBox: true, objectName: oname('card-t') });
}

// ---------- slides ----------
pres.addSection({ title: 'ເປີດ' });
let s = pres.addSlide({ masterName: 'TK Title', sectionTitle: 'ເປີດ' });
s.addImage({ path: LOGO, x: 0.75, y: 0.7, w: 2.2, h: 2.2, objectName: 'logo-cover' });
s.addText('TK Auto Service', { placeholder: 'title' });
s.addText('ລະບົບບໍລິຫານຮ້ານອາໄຫຼ່ແຕ່ງລົດ\nງານຕິດຕັ້ງ · ບໍລິການສ້ອມແປງ\nTK Offroad — ນຳສະເໜີລະບົບ', { placeholder: 'body' });
shot(s, 'dashboard', { x: 8.3, y: 1.4, w: 4.7, h: 4.7 });
s.addNotes('เปิด: ระบบเดียวสำหรับร้าน TK Offroad — ขาย ติดตั้ง ซ่อม คลัง การเงิน ภาพทั้งหมดมาจากระบบจริงด้วยข้อมูลตัวอย่าง');

s = content('ເປີດ', 'ລະບົບດຽວ ສຳລັບທຸກວຽກໃນຮ້ານ', 'One system for every job in the shop', 'หกส่วนงานที่ใช้ข้อมูลชุดเดียวกัน — ขายแล้วสต็อกและเงินขยับทันที');
[
  ['ຂາຍໜ້າຮ້ານ (POS)', 'ຍິງບາໂຄດ, ຮັບເງິນ 3 ສະກຸນ, ທອນຫຼາຍສະກຸນ, ສັ່ງຈອງມັດຈຳ'],
  ['ງານຕິດຕັ້ງ', 'ນັດໝາຍ, ມອບຊ່າງ, ຮູບກ່ອນ-ຫຼັງ, ປະກັນອອກເອງ'],
  ['ບໍລິການສ້ອມແປງ', 'ຮັບລົດ, ໃບປະເມີນ, ລູກຄ້າອະນຸມັດ, QC, ສົ່ງລົດ'],
  ['ສິນຄ້າ ແລະ ສາງ', 'SKU, ບາໂຄດ, ລົດທີ່ໃສ່ໄດ້, ລັອດ FIFO, ສັ່ງຊື້'],
  ['ການເງິນ ແລະ ລາຍງານ', 'ບັນຊີແຍກສະກຸນ, ປິດຍອດ, ກຳໄລ, ຊຸດຂໍ້ມູນບັນຊີ'],
  ['ຄວາມປອດໄພ', '7 ບົດບາດ, ຊ່າງບໍ່ເຫັນຕົ້ນທຶນ, ບັນທຶກທຸກການກະທຳ'],
].forEach(([h, b], i) => card(s, 0.6 + (i % 3) * 4.1, 1.85 + Math.floor(i / 3) * 2.45, 3.85, 2.2, h, b, { accent: [C.accent1, C.accent2, C.accent4, C.accent3, C.accent5, C.accent6][i] }));

s = content('ເປີດ', 'ໜຶ່ງມື້ໃນຮ້ານ', 'A day in the shop — every step leaves a record', 'เล่าเป็นวันทำงานจริง ตั้งแต่เปิดร้านจนสำรองข้อมูลตอนกลางคืน');
const day = [['ເປີດຮ້ານ', 'ກວດເລດ ກີບ/ໂດລາ'], ['ຂາຍ', 'POS ຮັບເງິນ ພິມໃບບິນ'], ['ຮັບລົດ', 'ຕິດຕັ້ງ / ສ້ອມ'], ['ຮັບສິນຄ້າ', 'ຈາກ supplier ເຂົ້າລັອດ'], ['ປິດຍອດ', 'ນັບເງິນຈິງ ທຽບລະບົບ'], ['22:00', 'ສຳຮອງອັດຕະໂນມັດ + USB']];
day.forEach(([h, b], i) => {
  const x = 0.6 + i * 2.06;
  s.addShape(pres.shapes.OVAL, { x: x + 0.55, y: 2.3, w: 0.8, h: 0.8, fill: { color: i === 5 ? C.text1 : C.accent1 }, line: { color: i === 5 ? C.text1 : C.accent1 }, objectName: oname('step') });
  s.addText(String(i + 1), { x: x + 0.55, y: 2.3, w: 0.8, h: 0.8, fontSize: 20, bold: true, color: C.background1, align: 'center', valign: 'middle', margin: 0, isTextBox: true, objectName: oname('step-n') });
  if (i < 5) s.addShape(pres.shapes.LINE, { x: x + 1.45, y: 2.7, w: 1.16, h: 0, line: { color: C.accent6, width: 1.5, endArrowType: 'triangle' }, objectName: oname('arrow') });
  s.addText([{ text: h, options: { bold: true, fontSize: 17, breakLine: true } }, { text: b, options: { fontSize: 12, color: C.text2 } }], { x, y: 3.3, w: 1.9, h: 1.3, align: 'center', valign: 'top', margin: 0, isTextBox: true, objectName: oname('step-t') });
});
s.addText('ທຸກເອກະສານທີ່ກະທົບເງິນ ຫຼື ສາງ ບັນທຶກໃນຄັ້ງດຽວ — ຜິດແມ່ນຍົກເລີກພ້ອມເຫດຜົນ ບໍ່ມີການລຶບ', { x: 0.6, y: 5.3, w: 12.1, h: 0.8, fontSize: 16, color: C.accent1, align: 'center', valign: 'middle', margin: 0, fill: { color: C.background2 }, isTextBox: true, objectName: 'day-rule' });

pres.addSection({ title: 'ຂາຍ' });
shotSlide('ຂາຍ', 'ຂາຍໜ້າຮ້ານ ໄວ ແລະ ບໍ່ຜິດ', 'Point of sale', 'pos-cart', [
  ['ຍິງບາໂຄດ ຫຼື ຄົ້ນຫາ', 'ຊື່ · SKU · ຂະໜາດ · ລຸ້ນລົດ'],
  ['ກະຕ່າ ແລະ ລູກຄ້າ', 'ຈຳນວນ, ສ່ວນຫຼຸດ, ລູກຄ້າໃໝ່ໃນໜ້າດຽວ'],
  ['ຮັບເງິນໃນໜ້າດຽວ', 'ເງິນສົດ ຫຼື ໂອນ/QR, ແບ່ງຈ່າຍ'],
  ['ໃບບິນ 80mm', 'ພິມຄັ້ງທີ 2 ຂຶ້ນຄຳວ່າ "ສຳເນົາ"'],
], 'สาธิต: ยิงบาร์โค้ด → ตะกร้า → รับเงิน → พิมพ์ใบเสร็จ สต็อกตัดทันทีแบบ FIFO');

s = content('ຂາຍ', 'ຮັບເງິນ 3 ສະກຸນ ທອນຫຼາຍສະກຸນ', 'THB is the base · LAK and USD at the saved rate', 'ตัวเลขเป็นตัวอย่างที่เรต 620 กีบ/บาท (เรตตัวอย่าง) เรตจริงร้านตั้งเองทุกวัน');
[['ຍອດບິນ', '฿11,000'], ['ເທົ່າກັບ (ເລດ 620)', '6,820,000 ₭'], ['ລູກຄ້າຈ່າຍ', '7,000,000 ₭'], ['ທອນ', '180,000 ₭']].forEach(([l, v], i) => {
  const x = 0.6 + i * 3.1;
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 1.85, w: 2.85, h: 1.75, rectRadius: 0.1, fill: { color: i === 3 ? C.accent1 : C.background2 }, line: { color: i === 3 ? C.accent1 : C.background2 }, objectName: oname('stat') });
  s.addText([{ text: v, options: { fontSize: 30, bold: true, breakLine: true } }, { text: l, options: { fontSize: 13 } }], { x: x + 0.2, y: 1.95, w: 2.45, h: 1.55, color: i === 3 ? C.background1 : C.text1, align: 'center', valign: 'middle', margin: 0, isTextBox: true, objectName: oname('stat-t') });
});
points(s, [
  ['ເລດມີປະຫວັດ ລຶບບໍ່ໄດ້', 'ທຸກແຖວຊຳລະເກັບເລດທີ່ໃຊ້ — ລາຍງານຍ້ອນຫຼັງບໍ່ປ່ຽນ'],
  ['ເສດນ້ອຍກວ່າຂັ້ນທອນ ບໍ່ທອນ', 'ຕັ້ງຂັ້ນທອນ ແລະ ຂັ້ນປັດ ແຍກແຕ່ລະສະກຸນ'],
  ['ກົດຊ້ຳ ບໍ່ເກີດບິນຊ້ຳ', 'ແຕ່ລະການຮັບເງິນມີລະຫັດອ້າງອີງດຽວ'],
], { x: 0.6, y: 4.05, w: 6.2, h: 2.5 });
shot(s, 'settings-rates', { x: 7.1, y: 3.9, w: 5.65, h: 2.75 });
note(s, 'ຕົວເລກຕົວຢ່າງ ເລດ 620 ກີບ/ບາດ');

shotSlide('ຂາຍ', 'ສັ່ງຈອງ ແລະ ມັດຈຳ', 'Pre-orders with deposit', 'order-preorder', [
  ['ສິນຄ້າຍັງບໍ່ມີ ກໍຂາຍໄດ້', 'ຮັບມັດຈຳ ສາງຍັງບໍ່ຫຼຸດ'],
  ['ຂອງມາແລ້ວ ໂທແຈ້ງ', 'ບັນທຶກການໂທ ແລະ ວັນນັດຮັບ'],
  ['ລູກຄ້າຍົກເລີກ', 'ມັດຈຳເປັນລາຍໄດ້ ຫຼື ເລືອກຄືນ'],
  ['ລະບົບບໍ່ຍົກເລີກເອງ', 'ເຈົ້າຂອງຕັດສິນທຸກກໍລະນີ'],
], 'กฎ D16–D19: ร้านไม่ขายติดหนี้ สั่งจองต้องมีเบอร์ลูกค้า');
shotSlide('ຂາຍ', 'ລູກຄ້າ ແລະ ລົດ', 'Customers, vehicles and full history', 'customer-detail', [
  ['ລູກຄ້າໜຶ່ງຄົນ ຫຼາຍຄັນ', 'ທະບຽນ, ຍີ່ຫໍ້, ລຸ້ນ, ປີ'],
  ['ປະຫວັດຕໍ່ຄັນ', 'ຊື້ຫຍັງ, ຕິດຕັ້ງຫຍັງ, ສ້ອມຫຍັງ'],
  ['ປະກັນ', 'ຮູ້ທັນທີວ່າຍັງຢູ່ໃນປະກັນບໍ'],
], 'เปิดประวัติตามรถได้ทันทีเมื่อลูกค้ากลับมา');

pres.addSection({ title: 'ຕິດຕັ້ງ ແລະ ສ້ອມ' });
shotSlide('ຕິດຕັ້ງ ແລະ ສ້ອມ', 'ໃບງານຕິດຕັ້ງ', 'Installation jobs', 'job-detail', [
  ['ນັດ ແລະ ມອບຊ່າງ', 'ຊ່າງເຫັນສະເພາະງານຂອງຕົນ'],
  ['ເລີ່ມ / ສຳເລັດ + ຮູບ', 'ຮູບກ່ອນ ແລະ ຫຼັງຕິດຕັ້ງ'],
  ['ສາງຫຼຸດຕອນສຳເລັດ', 'ປະກັນອອກໃຫ້ອັດຕະໂນມັດ'],
  ['ງານເລີຍກຳນົດ', 'ຂຶ້ນສີເຕືອນໃນລາຍການ'],
], 'งานติดตั้ง: ตัดสต็อกตอนกดเสร็จ ไม่ใช่ตอนสร้างใบงาน');
s = content('ຕິດຕັ້ງ ແລະ ສ້ອມ', 'ບໍລິການສ້ອມແປງ ເຫັນທຸກຄັນໃນກະດານດຽວ', 'Repair board — every vehicle and its status', 'กระดานงานซ่อม 7 สถานะ — รถหนึ่งคันมีงานเปิดได้งานเดียว');
shot(s, 'repairs-board', { x: 0.6, y: 1.65, w: 7.9, h: 4.95 });
['ກຳລັງກວດ', 'ລໍຖ້າອະນຸມັດ', 'ລໍຖ້າອາໄຫຼ່', 'ກຳລັງສ້ອມ', 'ພ້ອມສົ່ງ', 'ສົ່ງແລ້ວ', 'ຍົກເລີກ / ສົ່ງຄືນ'].forEach((t, i) => {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 8.95, y: 1.75 + i * 0.66, w: 3.8, h: 0.52, rectRadius: 0.08, fill: { color: i === 6 ? C.background2 : C.accent1 }, line: { color: i === 6 ? C.background2 : C.accent1 }, objectName: oname('status') });
  s.addText(`${i + 1}. ${t}`, { x: 9.1, y: 1.75 + i * 0.66, w: 3.5, h: 0.52, fontSize: 14, bold: true, color: i === 6 ? C.text2 : C.background1, valign: 'middle', margin: 0, isTextBox: true, objectName: oname('status-t') });
});
note(s, SAMPLE);
shotSlide('ຕິດຕັ້ງ ແລະ ສ້ອມ', 'ໃບປະເມີນ → ລູກຄ້າອະນຸມັດ → QC', 'Estimate, approval, quality check', 'repair-estimate', [
  ['ໃບກວດລົດ 30 ຂໍ້', 'ບໍ່ໄດ້ກວດ ≠ ດີ · ຂໍ້ທີ່ພົບ ເພີ່ມເຂົ້າໃບປະເມີນ'],
  ['ລູກຄ້າອະນຸມັດ', 'ໜ້າຮ້ານ ຫຼື WhatsApp + ໄຟລ໌ ເກັບເປັນຫຼັກຖານ'],
  ['ມັດຈຳຕາມກົດ', 'ບໍ່ຄົບ ຜູ້ຈັດການອະນຸຍາດເທົ່ານັ້ນ'],
  ['QC ກ່ອນປິດບິນ', 'ຊ່າງກວດງານຕົນເອງບໍ່ໄດ້ · ປະກັນເລີ່ມວັນສົ່ງລົດ'],
], 'จุดเด่น: ทุกการอนุมัติมีหลักฐาน ค่าคอมช่างคิดจากค่าแรงจริง', { crop: 0.62 });

pres.addSection({ title: 'ສິນຄ້າ ແລະ ສາງ' });
shotSlide('ສິນຄ້າ ແລະ ສາງ', 'ສິນຄ້າ ແລະ ບາໂຄດ', 'Product master, variants, barcodes, fitment', 'products', [
  ['ສິນຄ້າຫຼັກ → ລຸ້ນຍ່ອຍ', 'SKU ອອກເອງ TK-…-000001'],
  ['ບາໂຄດ + ສະຕິກເກີ 50×30', 'ພິມຈາກໃບຮັບສິນຄ້າ ຕາມຈຳນວນທີ່ຮັບ'],
  ['ລົດທີ່ໃສ່ໄດ້', 'ຄົ້ນຫາຕາມລຸ້ນລົດໃນໜ້າຂາຍ'],
  ['ນຳເຂົ້າຈາກ Excel', 'ລາຍການສິນຄ້າ ແລະ ຍອດຍົກມາ'],
], 'ข้อมูลสินค้าหลักและรุ่นย่อย ค้นตามรถได้');
s = content('ສິນຄ້າ ແລະ ສາງ', 'ສັ່ງຊື້ ແລະ ຕົ້ນທຶນແທ້ (FIFO)', 'Purchasing with landed cost', 'ตัวอย่างต้นทุนล็อตด้วยเรตตัวอย่าง 32.80 บาท/ดอลลาร์');
shot(s, 'purchase-detail', { x: 5.2, y: 1.65, w: 7.55, h: 4.95 });
points(s, [['ໃບສັ່ງຊື້ຫຼາຍສະກຸນ', 'ສ່ວນຫຼຸດ, VAT, ໜ່ວຍຊື້'], ['ຮັບບາງສ່ວນໄດ້', 'ທຸກການຮັບ = ລັອດໃໝ່']], { x: 0.6, y: 1.85, w: 4.3, h: 1.6 });
s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.6, y: 3.65, w: 4.3, h: 2.85, rectRadius: 0.1, fill: { color: C.background2 }, line: { color: C.background2 }, objectName: 'cost-box' });
s.addText([
  { text: 'ຕົວຢ່າງຕົ້ນທຶນລັອດ', options: { bold: true, fontSize: 15, breakLine: true } },
  { text: '40 USD × 32.80 = ฿1,312 / ຊິ້ນ', options: { fontSize: 14, breakLine: true } },
  { text: 'ຄ່າຂົນສົ່ງ ฿1,200 ÷ 10 = ฿120 / ຊິ້ນ', options: { fontSize: 14, breakLine: true } },
  { text: 'ຕົ້ນທຶນແທ້ ฿1,432 / ຊິ້ນ', options: { fontSize: 18, bold: true, color: C.accent1, breakLine: true } },
  { text: 'ຂາຍ: ຕັດລັອດເກົ່າສຸດກ່ອນ', options: { fontSize: 12, color: C.text2 } },
], { x: 0.85, y: 3.8, w: 3.85, h: 2.6, valign: 'top', margin: 0, paraSpaceAfter: 6, isTextBox: true, objectName: 'cost-text' });
note(s, SAMPLE);
shotSlide('ສິນຄ້າ ແລະ ສາງ', 'ສາງສິນຄ້າ ທຸກການເຄື່ອນໄຫວມີທີ່ມາ', 'Stock — balances, movements, adjustments', 'stock-movements', [
  ['ຍອດຄົງເຫຼືອ', 'ໝົດ ≠ ໃກ້ໝົດ ແຍກສີຊັດ'],
  ['ທຸກການເຂົ້າ-ອອກ', 'ຮູ້ວ່າເອກະສານໃດ ໃຜເຮັດ'],
  ['ປັບ / ເສຍຫາຍ / ໂອນສາງ', 'ບໍ່ມີການແກ້ຍອດກົງໆ'],
], 'สต็อกเปลี่ยนผ่าน stock_movements เท่านั้น ตรวจย้อนได้ทุกชิ้น');

pres.addSection({ title: 'ການເງິນ' });
shotSlide('ການເງິນ', 'ບັນຊີເງິນແຍກສະກຸນ', 'Cash and bank accounts per currency', 'finance-tab1', [
  ['ເງິນສົດ / ທະນາຄານ', 'THB · LAK · USD ແຍກບັນຊີ'],
  ['ໂອນ / ຝາກ / ຖອນ / ແລກ', 'ກຳໄລ-ຂາດທຶນອັດຕາແລກປ່ຽນ'],
  ['ຍອດຫ້າມຕິດລົບ', 'ຈ່າຍ ຫຼື ທອນເກີນເງິນທີ່ມີບໍ່ໄດ້'],
], 'ยอดบัญชีคำนวณจาก ledger ไม่มีการแก้ยอดตรง ๆ');
s = content('ການເງິນ', 'ໜ້າຫຼັກ ແລະ ລາຍງານ', 'Dashboard and reports with charts and Excel', 'รายงานกำไร-ขาดทุนแบบเข้าใจง่าย ทุกแท็บส่งออก Excel ได้');
shot(s, 'dashboard', { x: 0.6, y: 1.65, w: 6.05, h: 4.55 });
shot(s, 'report-profit', { x: 6.75, y: 1.65, w: 6.0, h: 4.55 });
s.addText('ຍອດຂາຍ · ກຳໄລ-ຂາດທຶນ · ສິນຄ້າຂາຍດີ · ອາຍຸສາງ · ຄ່າຄອມ · ງານສ້ອມ · ລາຍການຍົກເລີກ — ເບິ່ງເປັນ ບາດ / ກີບ / ໂດລາ', { x: 0.6, y: 6.25, w: 12.1, h: 0.35, fontSize: 13, color: C.text2, align: 'center', margin: 0, isTextBox: true, objectName: 'rep-line' });
s = content('ການເງິນ', 'ປິດຍອດປະຈຳວັນ ແລະ ຊຸດຂໍ້ມູນບັນຊີ', 'Daily close and the accountant pack', 'ปิดยอดทุกวัน ส่งนักบัญชีเป็น Excel ไฟล์เดียวที่ตรวจยอดกับรายงานกำไรแล้ว');
shot(s, 'report-dailyClose', { x: 0.6, y: 1.65, w: 6.05, h: 3.9 });
shot(s, 'accountant-pack', { x: 6.75, y: 1.65, w: 6.0, h: 3.9 });
s.addText([{ text: 'ຍອດຍົກມາ + ເຂົ້າ − ອອກ = ຍອດຍົກໄປ', options: { bold: true, breakLine: true } }, { text: 'ນັບເງິນຈິງ → ລະບົບບອກ ຂາດ / ເກີນ (ບໍ່ແກ້ຍອດບັນຊີ)', options: { fontSize: 12, color: C.text2 } }], { x: 0.6, y: 5.7, w: 6.05, h: 0.9, fontSize: 15, align: 'center', margin: 0, isTextBox: true, objectName: 'dc-t' });
s.addText([{ text: 'Excel ໄຟລ໌ດຽວ ສຳລັບນັກບັນຊີ', options: { bold: true, breakLine: true } }, { text: 'ກວດຍອດກັບລາຍງານກຳໄລໃຫ້ອັດຕະໂນມັດກ່ອນສົ່ງ', options: { fontSize: 12, color: C.text2 } }], { x: 6.75, y: 5.7, w: 6.0, h: 0.9, fontSize: 15, align: 'center', margin: 0, isTextBox: true, objectName: 'ap-t' });

pres.addSection({ title: 'ລະບົບ' });
s = content('ລະບົບ', 'ຄວາມປອດໄພ ແລະ ສິດ', 'Roles, permissions, audit trail and backups', 'สิทธิ์ตรวจที่ backend ทุกคำขอ ไม่ใช่แค่ซ่อนเมนู');
[['ເຈົ້າຂອງ', 'ທຸກຢ່າງ'], ['ຜູ້ຈັດການ', 'ທຸກຢ່າງ ຍົກເວັ້ນຜູ້ໃຊ້/ຕັ້ງຄ່າ'], ['ພະນັກງານຂາຍ', 'ບໍ່ເຫັນຕົ້ນທຶນ'], ['ຄັງສິນຄ້າ', 'ບໍ່ເຫັນລາຄາ'], ['ຊ່າງ', 'ງານຂອງຕົນ ບໍ່ເຫັນລາຄາ'], ['ນັກບັນຊີ', 'ການເງິນ ລາຍງານ'], ['ຜູ້ກວດ', 'ເບິ່ງຢ່າງດຽວ']].forEach(([h, b], i) => {
  const x = 0.6 + (i % 4) * 3.1; const y = 1.8 + Math.floor(i / 4) * 1.3;
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 2.9, h: 1.1, rectRadius: 0.1, fill: { color: C.background2 }, line: { color: C.background2 }, objectName: oname('role') });
  s.addText([{ text: h, options: { bold: true, fontSize: 15, breakLine: true } }, { text: b, options: { fontSize: 11, color: C.text2 } }], { x: x + 0.2, y, w: 2.5, h: 1.1, valign: 'middle', margin: 0, isTextBox: true, objectName: oname('role-t') });
});
points(s, [
  ['ບັນທຶກທຸກການກະທຳ', 'ໃຜ ເຮັດຫຍັງ ເມື່ອໃດ — ລຶບບໍ່ໄດ້'],
  ['ບໍ່ມີການລຶບເອກະສານ', 'ຍົກເລີກພ້ອມເຫດຜົນ ເບິ່ງໄດ້ໃນລາຍງານ'],
  ['ສຳຮອງທຸກຄືນ 22:00', 'ຖານຂໍ້ມູນ + ຮູບ ແລະ ສຳເນົາໄປ USB'],
], { x: 0.6, y: 4.6, w: 12.1, h: 2.0 }, { size: 14 });
shotSlide('ລະບົບ', 'ຄູ່ມືຢູ່ໃນໂປຣແກຣມ', 'Help Center in Lao, Thai and English', 'help-drawer', [
  ['ປຸ່ມ (?) ຫຼື F1 ທຸກໜ້າ', 'ເປີດວິທີໃຊ້ຂອງໜ້າທີ່ກຳລັງໃຊ້'],
  ['28 ບົດຄວາມ 3 ພາສາ', 'ຂັ້ນຕອນ, ຮູບໜ້າຈໍ, ກົດຂອງຮ້ານ'],
  ['ຄູ່ມື PDF', '15 ໂມດູນ + ຄົບຊຸດ ລາວ / ໄທ / English'],
  ['ເອກະສານລະບົບ', 'ສຳລັບຜູ້ດູແລ: ຖານຂໍ້ມູນ, ສິດ, ສຳຮອງ'],
], 'ศูนย์ช่วยเหลือ: พนักงานใหม่เรียนรู้เองได้จากปุ่ม (?)');

pres.addSection({ title: 'ກ້າວຕໍ່ໄປ' });
s = pres.addSlide({ masterName: 'TK Dark', sectionTitle: 'ກ້າວຕໍ່ໄປ' });
s.addText('ກ້າວຕໍ່ໄປ ກ່ອນເລີ່ມໃຊ້ຈິງ', { placeholder: 'title' });
s.addText('Next steps to go live', { placeholder: 'body' });
points(s, [
  ['ຕັ້ງເລດ ກີບ ແລະ ໂດລາ', 'ໜ້າຕັ້ງຄ່າ › ອັດຕາແລກປ່ຽນ'],
  ['ໃສ່ຍອດຍົກມາທຸກບັນຊີເງິນ', 'ເງິນສົດ ແລະ ທະນາຄານ ແຕ່ລະສະກຸນ'],
  ['ກວດລາຄາຂາຍສິນຄ້າ', 'ສິນຄ້າທີ່ລາຄາຍັງເປັນ 0'],
  ['ສ້າງຜູ້ໃຊ້ໃຫ້ພະນັກງານແຕ່ລະຄົນ', 'ບໍ່ໃຊ້ບັນຊີຮ່ວມກັນ'],
  ['ຕິດຕັ້ງເຄື່ອງຮ້ານ + ທົດສອບເຄື່ອງພິມ', 'ຕາມ docs/DEPLOY.md'],
  ['ຝຶກພະນັກງານ', 'ໃຊ້ຄູ່ມື PDF ແລະ ປຸ່ມ (?)'],
], { x: 0.8, y: 2.0, w: 7.6, h: 4.7 }, { dark: true, size: 17 });
s.addImage({ path: LOGO, x: 8.9, y: 2.2, w: 3.6, h: 3.6, objectName: 'logo-closing' });
s.addNotes('ปิด: สิ่งที่เจ้าของต้องทำก่อนเปิดใช้จริง — ทุกข้อทำได้ในหน้าจอ ยกเว้นติดตั้งเครื่องร้าน');

// ---------- write + theme colours ----------
await pres.writeFile({ fileName: OUT });
if (process.env.DECK_RAW) { console.log('raw only'); process.exit(0); }
const zip = await JSZip.loadAsync(fs.readFileSync(OUT));
const themes = Object.keys(zip.files).filter((f) => /^ppt\/theme\/theme\d+\.xml$/.test(f));
for (const f of themes) {
  let xml = await zip.file(f).async('string');
  const slots = Object.entries(THEME.colors).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('');
  xml = xml.replace(/<a:clrScheme name="[^"]*">[\s\S]*?<\/a:clrScheme>/, `<a:clrScheme name="${THEME.name}">${slots}</a:clrScheme>`)
    .replace(/(<a:theme [^>]*name=")[^"]*"/, `$1${THEME.name}"`);
  zip.file(f, xml);
}
// Lao runs → Phetsarath OT (owner's choice). Lao is a complex script, so PowerPoint reads <a:cs>; <a:latin> too so digits/
// Latin letters inside the same run match. English-only runs keep the theme font. Element order inside rPr per the schema:
// … fills/effects …, latin, ea, cs, sym, hlinkClick, hlinkMouseOver, rtl, extLst.
const LAO_FONT = 'Phetsarath OT';
const LAO = /[຀-໿]/;
const fontTags = `<a:latin typeface="${LAO_FONT}"/><a:cs typeface="${LAO_FONT}"/>`;
function laoRun(run) {
  const text = (run.match(/<a:t>([\s\S]*?)<\/a:t>/) || [])[1] || '';
  if (!LAO.test(text)) return run;
  if (!/<a:rPr\b/.test(run)) return run.replace('<a:r>', `<a:r><a:rPr lang="lo-LA">${fontTags}</a:rPr>`);
  return run.replace(/<a:rPr\b([^>]*?)(\/>|>([\s\S]*?)<\/a:rPr>)/, (_, attrs, __, inner = '') => {
    const a = /\blang="/.test(attrs) ? attrs.replace(/\blang="[^"]*"/, 'lang="lo-LA"') : `${attrs} lang="lo-LA"`;
    const body = inner.replace(/<a:(latin|cs)\b[^>]*\/>/g, '');
    const at = body.search(/<a:(sym|hlinkClick|hlinkMouseOver|rtl|extLst)\b/);
    const merged = at < 0 ? body + fontTags : body.slice(0, at) + fontTags + body.slice(at);
    return `<a:rPr${a}>${merged}</a:rPr>`;
  });
}
let laoRuns = 0;
for (const f of Object.keys(zip.files).filter((n) => /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(n))) {
  const xml = await zip.file(f).async('string');
  const out = xml.replace(/<a:r>[\s\S]*?<\/a:r>/g, (r) => { const n = laoRun(r); if (n !== r) laoRuns += 1; return n; });
  if (out !== xml) zip.file(f, out);
}
console.log(`Lao runs set to ${LAO_FONT}: ${laoRuns}`);
// Re-pack with file entries only (folder entries break cloud co-editing). Never zip.remove('ppt/'): in JSZip that
// deletes the whole folder's contents. [Content_Types].xml goes first.
const clean = new JSZip();
const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
for (const n of names) clean.file(n, await zip.file(n).async('nodebuffer'), { createFolders: false });
fs.writeFileSync(OUT, await clean.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`${path.relative(ROOT, OUT)}: ${pres.slides.length} slides`);
