// สร้างไฟล์ Excel (.xlsx) ในเบราว์เซอร์โดยไม่ใช้ไลบรารีเพิ่ม: XML ของ Office Open XML + zip แบบไม่บีบอัด (stored)
// ตัวเลขเก็บเป็นตัวเลขจริง (รวมผลใน Excel ได้) ข้อความลาว/ไทยเป็น UTF-8

const enc = new TextEncoder();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  // ตัดอักขระควบคุมที่ XML ไม่รับ
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); // eslint-disable-line no-control-regex

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/** zip แบบ stored: [{ name, data: Uint8Array }] → Uint8Array */
function zip(files) {
  const parts = []; const central = []; let offset = 0;
  const u16 = (v) => [v & 0xFF, (v >>> 8) & 0xFF];
  const u32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0)];
    const local = new Uint8Array([...u32(0x04034B50), ...common, ...name]);
    parts.push(local, f.data);
    central.push(new Uint8Array([...u32(0x02014B50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name]));
    offset += local.length + size;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array([...u32(0x06054B50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  const out = new Uint8Array(offset + cdSize + end.length);
  let p = 0;
  for (const part of [...parts, ...central, end]) { out.set(part, p); p += part.length; }
  return out;
}

const colName = (i) => { let s = ''; let n = i + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

function sheetXml(rows, bold) {
  const widths = [];
  const body = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => {
    const ref = `${colName(c)}${r + 1}`;
    const len = String(v?.pct ?? v ?? '').length;
    widths[c] = Math.min(Math.max(widths[c] || 8, len + 2), 60);
    if (v === null || v === undefined || v === '') return '';
    if (v && typeof v === 'object' && 'pct' in v) return `<c r="${ref}" s="${bold.has(r) ? 3 : 2}"><v>${v.pct}</v></c>`; // ร้อยละ แสดง 12.3%
    const s = bold.has(r) ? ' s="1"' : '';
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${body}</sheetData></worksheet>`;
}

/**
 * sheets: [{ name, rows: [[cell, …], …], bold: [rowIndex…] }] → Blob ของไฟล์ .xlsx
 * ชื่อแผ่นงาน: ไม่เกิน 31 ตัว ไม่มี : \ / ? * [ ]
 */
export function buildXlsx(sheets) {
  const list = sheets.map((s, i) => ({ ...s, name: String(s.name || `Sheet${i + 1}`).replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || `Sheet${i + 1}` }));
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${list.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Phetsarath OT"/></font><font><b/><sz val="11"/><name val="Phetsarath OT"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf fontId="0"/><xf fontId="1" applyFont="1"/><xf fontId="0" numFmtId="164" applyNumberFormat="1"/><xf fontId="1" numFmtId="164" applyFont="1" applyNumberFormat="1"/></cellXfs></styleSheet>'],
    ...list.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows, new Set(s.bold || []))]),
  ];
  const bytes = zip(files.map(([name, text]) => ({ name, data: enc.encode(text) })));
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** ข้อความในตาราง → ตัวเลข ถ้าเป็นตัวเลขล้วน (ตัดสัญลักษณ์เงิน/คอมมา) · "12.3%" → { pct: 0.123 } · ไม่งั้นคืนข้อความเดิม */
export function cellValue(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  // ยอดที่มีรหัสสกุลต่อท้าย ("16,593,000 LAK", "+0.50 THB") เป็นตัวเลข — สกุลอยู่ในหัวคอลัมน์/คอลัมน์สกุล
  const m = s.replace(/ (LAK|THB|USD)$/, '').replace(/[฿₭$,\s]/g, '').replace(/^[−–]/, '-').replace(/^\+(?=\d)/, '').replace(/^\((.*)\)$/, '-$1');
  // รหัสที่เป็นตัวเลขยาว (บาร์โค้ด) หรือขึ้นต้นด้วย 0 เก็บเป็นข้อความ ไม่ให้ Excel ตัดเลข
  if (/^-?\d+(\.\d+)?%?$/.test(m) && !/^0\d/.test(m.replace('-', '')) && !(/^\d{12,}$/.test(m) && !/[,฿₭$]/.test(s))) {
    const n = Number(m.replace('%', ''));
    return m.endsWith('%') ? { pct: Number((n / 100).toFixed(6)) } : n;
  }
  return s;
}

/** แปลงตาราง HTML (thead + tbody) และแถวรายการแบบ .row ในพื้นที่ที่กำหนด เป็นแถวของ Excel */
export function rowsFromElement(el) {
  const rows = []; const bold = [];
  // กราฟ/ส่วนที่ไม่พิมพ์ (.no-print) ไม่ส่งออก — ข้อมูลเดียวกันอยู่ในตารางแล้ว
  const blocks = [...el.querySelectorAll('table, .x-rows, .kpis, .sb-legend, .section-title, .x-title')].filter((b) => !b.closest('.no-print'));
  for (const b of blocks) {
    if (b.matches('.sb-legend')) { // แถบสัดส่วน: ชื่อ | ค่า | %
      for (const it of b.querySelectorAll('.sb-item')) rows.push([it.querySelector('.sb-name').innerText.trim(), cellValue(it.querySelector('.sb-val').innerText), it.querySelector('.sb-pct').innerText.trim()]);
      rows.push([]);
      continue;
    }
    if (b.matches('.section-title, .x-title')) { if (rows.length) rows.push([]); bold.push(rows.length); rows.push([b.innerText.trim()]); continue; }
    if (b.matches('.kpis')) { // การ์ดสรุป: ชื่อ | ค่า | ค่ากีบ (ถ้ามี)
      for (const c of b.querySelectorAll('.kpi-label')) {
        const card = c.closest('.kpi') || c.parentElement; // KpiCard (.kpi-num/.kpi-sub2) หรือการ์ดแบบเดิม
        const val = card.querySelector('.kpi-value, .kpi-num'); const sub = card.querySelector('.kpi-sub, .kpi-sub2');
        rows.push([c.innerText.trim(), val ? cellValue(val.innerText) : '', ...(sub ? [cellValue(sub.innerText)] : [])]);
      }
      rows.push([]);
      continue;
    }
    if (b.matches('.x-rows')) {
      for (const r of b.querySelectorAll('.row')) rows.push([...r.children].map((c) => cellValue(c.innerText)));
      rows.push([]);
      continue;
    }
    const trs = [...b.querySelectorAll('tr')].map((tr) => [...tr.children].filter((c) => c.matches('th, td')));
    // ค่ากีบบรรทัดล่าง (โหมด THB+LAK) แยกเป็นคอลัมน์ถัดไป — หาคอลัมน์ที่มีค่ากีบก่อน เพื่อให้หัวตารางตรงกัน
    const lakCols = new Set();
    for (const cells of trs) cells.forEach((c, i) => { if (c.querySelector('.lak')) lakCols.add(i); });
    trs.forEach((cells, k) => {
      if (cells.length === 1 && cells[0].colSpan > 1) return; // แถว "ไม่มีข้อมูล"
      const head = cells.every((c) => c.tagName === 'TH') || b.querySelectorAll('tr')[k].closest('thead');
      if (head) bold.push(rows.length);
      const out = [];
      cells.forEach((c, i) => {
        const extra = c.querySelector('.lak');
        // .x-skip = บรรทัดประกอบบนจอ (เช่น ผู้นับ · เวลา) ไม่ส่งออก เพื่อให้ช่องเงินเป็นตัวเลข
        const skip = c.querySelector('.x-skip');
        const main = extra ? [...c.childNodes].filter((x) => x !== extra).map((x) => x.textContent).join('')
          : skip ? [...c.childNodes].filter((x) => !(x.nodeType === 1 && x.matches('.x-skip'))).map((x) => x.textContent).join('') : c.innerText;
        out.push(head ? main.trim() : cellValue(main));
        if (lakCols.has(i)) out.push(head ? `${main.trim()} (LAK)` : (extra ? cellValue(extra.innerText) : ''));
      });
      rows.push(out);
    });
    rows.push([]);
  }
  return { rows, bold };
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
