// สร้างชื่อสินค้ามาตรฐานจาก ยี่ห้อ + รุ่น + สเปก ตามรูปแบบในหมวด (spec_schema[].fmt / glue)
// ตัวอย่างล้อ: AVIRAX AX066 20x9.5 6x139.7 ET0 CB106 CANDY BLACK
export function buildProductName({ brand, model, specs = {}, schema = [] }) {
  let out = [brand, model].filter((v) => v && String(v).trim()).map((v) => String(v).trim()).join(' ');
  for (const s of schema) {
    const v = specs[s.key];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    const fmt = s.fmt === undefined ? '{v}' : s.fmt;
    if (!fmt) continue; // fmt: '' = ไม่ใส่ในชื่อ (เช่น DOT, เลขอะไหล่)
    const part = fmt.replace('{v}', String(v).trim());
    out = s.glue && out ? `${out}${part}` : [out, part].filter(Boolean).join(' ');
  }
  return out.slice(0, 191);
}
