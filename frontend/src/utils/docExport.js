// แปลงเอกสาร A4 บนหน้าจอ (PrintDoc .print-area) เป็นรูป PNG และ PDF ในเบราว์เซอร์ — ไม่ใช้ library เพิ่ม
// วิธี: คัดลอก DOM + style ที่คำนวณแล้ว → SVG foreignObject (ให้เบราว์เซอร์จัดอักษรลาวเอง ตัวสระ/วรรณยุกต์ไม่แตก)
// → canvas → PNG / PDF (รูป JPEG ฝังในหน้า A4, เอกสารยาวแบ่งหลายหน้า)
import fontUrl from '../assets/fonts/PhetsarathOT.ttf?url';

const A4_PX = 794; // ความกว้าง A4 ที่ 96dpi
const cache = new Map();

async function toDataUrl(url) {
  if (!url || url.startsWith('data:')) return url;
  if (cache.has(url)) return cache.get(url);
  const p = fetch(url).then((r) => {
    if (!r.ok) throw new Error(`load ${url}: ${r.status}`);
    return r.blob();
  }).then((b) => new Promise((ok, fail) => {
    const fr = new FileReader();
    fr.onload = () => ok(fr.result);
    fr.onerror = () => fail(fr.error);
    fr.readAsDataURL(b);
  }));
  cache.set(url, p);
  try { return await p; } catch (e) { cache.delete(url); throw e; }
}

// คัดลอก style ที่คำนวณแล้วลงทุก element (style ของ component ที่ scoped จะติดไปด้วย)
function inlineStyles(src, dst) {
  const cs = getComputedStyle(src);
  let css = '';
  for (let i = 0; i < cs.length; i += 1) {
    const k = cs[i];
    css += `${k}:${cs.getPropertyValue(k)};`;
  }
  dst.setAttribute('style', css);
  dst.removeAttribute('class');
  const a = src.children;
  const b = dst.children;
  for (let i = 0; i < a.length; i += 1) inlineStyles(a[i], b[i]);
}

/** วาดเอกสารลง canvas ที่ความกว้าง A4 (scale 2 = คมพอสำหรับมือถือและพิมพ์) */
export async function docToCanvas(el, scale = 2) {
  // จัดหน้าที่ความกว้าง A4 ชั่วคราว เพื่อให้รูปเหมือนกันทุกขนาดจอ แล้วคืนค่าเดิม
  const keep = el.getAttribute('style');
  el.style.width = `${A4_PX}px`;
  el.style.maxWidth = 'none';
  el.style.border = '0';
  el.style.borderRadius = '0';
  el.style.boxSizing = 'border-box'; // padding อยู่ในความกว้าง A4 (ไม่งั้นขอบขวาถูกตัด)
  let clone;
  let w;
  let h;
  let breaks = [];
  try {
    const box = el.getBoundingClientRect();
    w = Math.ceil(box.width);
    h = Math.ceil(box.height);
    clone = el.cloneNode(true);
    inlineStyles(el, clone);
    // margin: 0 auto ถูกคำนวณเป็น px ตามความกว้าง dialog — ต้องรีเซ็ต ไม่งั้นเนื้อหาเลื่อนขวาจนขอบถูกตัด
    clone.style.margin = '0';
    clone.style.width = `${w}px`;
    // จุดตัดหน้าที่ปลอดภัย (ใต้แถวตาราง / บล็อก .keep) วัดตอนกว้าง A4 — PDF ตัดหน้าตรงนี้แทนการตัดกลางแถว
    breaks = [...el.querySelectorAll('tr, .keep')].map((x) => Math.round(x.getBoundingClientRect().bottom - box.top)).filter((y) => y > 0 && y < h).sort((a, b) => a - b);
  } finally {
    if (keep == null) el.removeAttribute('style'); else el.setAttribute('style', keep);
  }
  await Promise.all([...clone.querySelectorAll('img')].map(async (img) => {
    img.setAttribute('src', await toDataUrl(img.getAttribute('src')));
  }));
  const font = await toDataUrl(fontUrl);
  const xhtml = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`
    + `<style>@font-face{font-family:'Phetsarath OT';src:url(${font}) format('truetype');unicode-range:U+0E80-0EFF,U+200B-200D,U+25CC;}</style>`
    + `<foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.decoding = 'sync';
  // data: URL (ไม่ใช่ blob:) — Chrome ถือว่า blob ที่มี foreignObject ทำให้ canvas "tainted" แล้ว export ไม่ได้
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  {
    await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error('render failed')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.breaks = breaks.map((y) => y * scale);
    return canvas;
  }
}

export const canvasToPng = (canvas) => new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('png failed'))), 'image/png'));

/** PDF A4 (595×842 pt, ขอบ 24 pt) จากรูป — เอกสารยาวกว่า 1 หน้าตัดเป็นหลายหน้า */
export async function canvasToPdf(canvas) {
  const PW = 595.28;
  const PH = 841.89;
  const M = 24;
  const iw = PW - M * 2;
  const pxPerPt = canvas.width / iw;
  const sliceH = Math.floor((PH - M * 2) * pxPerPt);
  const pages = [];
  const breaks = canvas.breaks || [];
  for (let y = 0, hpx; y < canvas.height; y += hpx) {
    hpx = Math.min(sliceH, canvas.height - y);
    // ตัดใต้แถวสุดท้ายที่ลงหน้านี้ได้ (ไม่ตัดกลางแถว) — ถ้าจุดนั้นสั้นกว่าครึ่งหน้า ตัดตามความสูงหน้าเหมือนเดิม
    if (y + hpx < canvas.height) {
      const b = breaks.filter((v) => v > y + sliceH / 2 && v <= y + sliceH).pop();
      if (b) hpx = b - y;
    }
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = hpx;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(canvas, 0, y, canvas.width, hpx, 0, 0, canvas.width, hpx);
    const jpg = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92))).arrayBuffer());
    pages.push({ jpg, w: c.width, h: hpx, ptH: hpx / pxPerPt });
  }
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let size = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
  const obj = (n, body) => { offsets[n] = size; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length;
  // 1 catalog, 2 pages, แต่ละหน้า: page, content, image
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
  pages.forEach((p, i) => {
    const pg = 3 + i * 3;
    const draw = `q ${iw.toFixed(2)} 0 0 ${p.ptH.toFixed(2)} ${M} ${(PH - M - p.ptH).toFixed(2)} cm /Im0 Do Q`;
    obj(pg, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${pg + 2} 0 R >> >> /Contents ${pg + 1} 0 R >>`));
    obj(pg + 1, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    obj(pg + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>\nstream\n`);
      push(p.jpg);
      push('\nendstream');
    });
  });
  const total = 3 + n * 3;
  const xref = size;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i += 1) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** ชื่อไฟล์ปลอดภัย: เลขเอกสาร หรือชื่อเอกสาร */
export const fileBase = (doc) => String(doc?.number || doc?.title || 'document').replace(/[\\/:*?"<>|\s]+/g, '-');

/** เบอร์ลาวขึ้นต้น 0 → รหัสประเทศ 856 (เหมือนปุ่ม WhatsApp เดิม) */
export function waPhone(raw) {
  let p = String(raw || '').replace(/\D/g, '');
  if (!p) return '';
  if (p.startsWith('0')) p = `856${p.slice(1)}`;
  return p;
}
