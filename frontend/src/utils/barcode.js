// วาดบาร์โค้ดเป็น SVG (ไม่ใช้ library): EAN-13 / UPC-A และ Code 128-B สำหรับรหัสอื่น
// ใช้พิมพ์ป้ายสินค้า 50×30 มม. (เจ้าของ 2026-11-20)

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''));
const G = R.map((p) => [...p].reverse().join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function ean13Check(d12) {
  const s = [...d12].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
  return String((10 - (s % 10)) % 10);
}
export const validEan13 = (c) => /^\d{13}$/.test(c) && ean13Check(c.slice(0, 12)) === c[12];

/** EAN-13 → สตริงบิต 95 หลัก */
function ean13Bits(code) {
  const d = [...code].map(Number);
  let bits = '101';
  for (let i = 1; i <= 6; i += 1) bits += (PARITY[d[0]][i - 1] === 'L' ? L : G)[d[i]];
  bits += '01010';
  for (let i = 7; i <= 12; i += 1) bits += R[d[i]];
  return `${bits}101`;
}

// Code 128: ความกว้างแท่ง/ช่อง ของค่า 0–106 (103–105 = start A/B/C, 106 = stop)
const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 '
  + '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 '
  + '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
  + '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 '
  + '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 '
  + '114131 311141 411131 211412 211214 211232 2331112').split(' ');

function code128Bits(text) {
  const vals = [104, ...[...text].map((ch) => ch.charCodeAt(0) - 32)];
  const sum = vals.reduce((a, v, i) => a + v * (i || 1), 0);
  vals.push(sum % 103, 106);
  return vals.map((v) => [...C128[v]].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('')).join('');
}

const printable = (s) => /^[\x20-\x7e]+$/.test(s);

/** SVG ของบาร์โค้ด (viewBox เป็นโมดูล — ยืดตามความกว้างที่ใส่) · รหัสที่วาดไม่ได้ → null */
export function barcodeSvg(code, { height = 40 } = {}) {
  let c = String(code || '').trim();
  if (/^\d{12}$/.test(c) && ean13Check(`0${c}`.slice(0, 12)) === c[11]) c = `0${c}`; // UPC-A = EAN-13 ขึ้นต้นด้วย 0
  let bits;
  if (validEan13(c)) bits = ean13Bits(c);
  else if (c && printable(c) && c.length <= 40) bits = code128Bits(c);
  else return null;
  const quiet = 10;
  const w = bits.length + quiet * 2;
  let rects = '';
  for (let i = 0; i < bits.length;) {
    if (bits[i] === '1') {
      let j = i;
      while (bits[j] === '1') j += 1;
      rects += `<rect x="${i + quiet}" y="0" width="${j - i}" height="${height}"/>`;
      i = j;
    } else i += 1;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000">${rects}</svg>`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/**
 * พิมพ์ป้าย 50×30 มม.: ชื่อ, SKU, ราคาขายปลีก, บาร์โค้ด · labels = [{ name, sku, price, code, copies }]
 * เปิดหน้าต่างใหม่แล้วสั่งพิมพ์ (เครื่องพิมพ์ป้ายตั้งขนาดกระดาษ 50×30 มม.)
 */
export function printLabels(labels, { title = 'Labels' } = {}) {
  const pages = labels.flatMap((l) => Array.from({ length: Math.max(1, Math.min(500, Number(l.copies) || 1)) }, () => l)).map((l) => {
    const svg = barcodeSvg(l.code);
    return `<div class="lb"><div class="nm">${esc(l.name)}</div><div class="row"><span>${esc(l.sku)}</span><b>${esc(l.price)}</b></div>`
      + `${svg ? `<div class="bc">${svg}</div><div class="cd">${esc(l.code)}</div>` : ''}</div>`;
  }).join('');
  const w = window.open('', '_blank', 'width=480,height=600');
  if (!w) return false;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: 50mm 30mm; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Phetsarath OT', 'Noto Sans Lao', 'Noto Sans Thai', sans-serif; color: #000; background: #fff; }
.lb { width: 50mm; height: 30mm; padding: 1.5mm 2mm; display: flex; flex-direction: column; overflow: hidden; page-break-after: always; }
.nm { font-size: 7.5pt; line-height: 1.35; max-height: 2.7em; overflow: hidden; font-weight: 600; }
.row { display: flex; justify-content: space-between; align-items: baseline; font-size: 7pt; margin-top: .5mm; }
.row b { font-size: 10pt; }
.bc { flex: 1; min-height: 8mm; margin-top: .8mm; }
.bc svg { width: 100%; height: 100%; display: block; }
.cd { font-size: 6.5pt; text-align: center; letter-spacing: .5px; font-family: monospace; }
@media screen { body { background: #ddd; padding: 8px; } .lb { background: #fff; margin: 0 auto 8px; } }
</style></head><body>${pages}</body></html>`);
  w.document.close();
  // สั่งพิมพ์จากหน้าหลัก (ไม่ใช้ <script> ในหน้าต่าง — CSP ของ backend ที่ร้านบล็อก inline script) · พิมพ์เสร็จ/ยกเลิกแล้วปิดหน้าต่างเอง
  w.addEventListener('afterprint', () => w.close());
  setTimeout(() => { if (!w.closed) { w.focus(); w.print(); } }, 300);
  return true;
}
