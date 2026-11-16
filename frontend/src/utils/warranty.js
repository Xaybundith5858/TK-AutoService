// ข้อความประกันสินค้า: "ປະກັນ 24 ເດືອນ / 40,000 km · ຮອດ 16/11/2028"
import { date } from './format';

/** วันหมดประกัน = วันที่เริ่ม + เดือน (วันที่สิ้นเดือนปรับอัตโนมัติ เช่น 31 ม.ค. + 1 เดือน = 28/29 ก.พ.) */
export function warrantyEnd(start, months) {
  if (!start || !months) return null;
  const [y, m, d] = String(start).slice(0, 10).split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m - 1 + months, Math.min(d, last)));
  return end.toISOString().slice(0, 10);
}

export function warrantyText(item, t, start) {
  if (!item?.warranty_months && !item?.warranty_km) return '';
  const parts = [];
  if (item.warranty_months) parts.push(t('w.months', { m: item.warranty_months }));
  if (item.warranty_km) parts.push(`${Number(item.warranty_km).toLocaleString('en-US')} km`);
  let s = `${t('w.label')} ${parts.join(' / ')}`;
  const end = warrantyEnd(start, item.warranty_months);
  if (end) s += ` · ${t('w.until', { d: date(end) })}`;
  return s;
}
