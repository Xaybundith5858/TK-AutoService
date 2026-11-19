// อ่านตารางจากไฟล์ที่ผู้ใช้เลือก: .xlsx (แผ่นแรก) / .csv / ข้อความที่วางจาก Excel — ไม่ใช้ library เพิ่ม
// .xlsx = zip ของ XML: แตก zip เอง แล้วคลายการบีบอัดด้วย DecompressionStream('deflate-raw') ของเบราว์เซอร์

/** ข้อความ (วางจาก Excel = tab, CSV = comma รองรับเครื่องหมายคำพูด) → แถว[][] */
export function parseText(text) {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const first = src.split('\n')[0] || '';
  const sep = first.includes('\t') ? '\t' : ',';
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** zip → Map(ชื่อไฟล์ → Uint8Array) อ่านจาก central directory */
async function unzip(buf) {
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i -= 1) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('NOT_XLSX');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!/^(xl\/sharedStrings\.xml|xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/worksheets\/[^/]+\.xml)$/.test(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = u8.subarray(start, start + size);
    files.set(name, method === 8 ? await inflate(raw) : raw);
  }
  return files;
}

const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

/** .xlsx → แถว[][] ของแผ่นแรก (ค่าที่แสดงเป็นข้อความ, ตัวเลขเป็นตัวเลขดิบ) */
export async function readXlsx(file) {
  if (typeof DecompressionStream === 'undefined') throw new Error('BROWSER_OLD');
  const files = await unzip(await file.arrayBuffer());
  const dec = new TextDecoder();
  const xml = (name) => (files.has(name) ? new DOMParser().parseFromString(dec.decode(files.get(name)), 'application/xml') : null);
  const shared = [...(xml('xl/sharedStrings.xml')?.getElementsByTagName('si') || [])].map((si) => [...si.getElementsByTagName('t')].map((x) => x.textContent).join(''));
  // แผ่นแรกตามลำดับใน workbook
  let sheetPath = [...files.keys()].filter((k) => k.startsWith('xl/worksheets/')).sort()[0];
  const wb = xml('xl/workbook.xml');
  const rels = xml('xl/_rels/workbook.xml.rels');
  const firstSheet = wb?.getElementsByTagName('sheet')[0];
  if (firstSheet && rels) {
    const rid = firstSheet.getAttribute('r:id') || firstSheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const rel = [...rels.getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === rid);
    const target = rel?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const sheet = xml(sheetPath);
  if (!sheet) throw new Error('NOT_XLSX');
  const rows = [];
  for (const r of sheet.getElementsByTagName('row')) {
    const out = [];
    let auto = 0;
    for (const c of r.getElementsByTagName('c')) {
      const ref = c.getAttribute('r');
      const i = ref ? colIndex(ref) : auto;
      auto = i + 1;
      const type = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      let val;
      if (type === 's') val = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
      else val = v;
      out[i] = val;
    }
    rows.push(Array.from(out, (x) => (x === undefined ? '' : String(x))));
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

/** ไฟล์ใด ๆ ที่รองรับ → แถว[][] */
export async function readSheetFile(file) {
  if (/\.xlsx$/i.test(file.name)) return readXlsx(file);
  if (/\.xls$/i.test(file.name)) throw new Error('XLS_OLD');
  return parseText(await file.text());
}

/** sha-256 ของไฟล์ (บันทึกประวัติการนำเข้า) */
export async function fileHash(file) {
  const h = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
