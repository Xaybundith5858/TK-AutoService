// แปลงบันทึกการใช้งาน (audit_logs) เป็นประโยคที่พนักงาน/เจ้าของร้านอ่านเข้าใจ — ไม่แสดง JSON หรือคำเทคนิค
// ข้อความอยู่ใน i18n: au.a.* (การกระทำ), au.e.* (เอกสาร/ข้อมูล), au.f.* (ชื่อช่อง)
import { thb } from './format';

const MONEY_SATANG = ['total_thb', 'amount_thb', 'applied', 'fx_diff_thb', 'opening_value_thb', 'forfeited_thb', 'approved_thb', 'declined_thb', 'short_thb', 'deposit_required_thb', 'final_thb', 'paid_thb', 'refund_thb', 'balance_thb'];

export function auditAction(item, t, te) {
  const a = te(`au.a.${item.action}`) ? t(`au.a.${item.action}`) : item.action;
  const e = te(`au.e.${item.entity}`) ? t(`au.e.${item.entity}`) : item.entity;
  return `${a} ${e}`;
}

function val(v, t) {
  if (v === true) return t('au.yes');
  if (v === false) return t('au.no');
  if (v === null || v === undefined || v === '') return '–';
  if (typeof v === 'object') return Array.isArray(v) ? String(v.length) : '…';
  return String(v);
}
const field = (k, t, te) => (te(`au.f.${k}`) ? t(`au.f.${k}`) : null);

export function auditDetail(item, t, te) {
  const d = item.detail;
  if (!d || typeof d !== 'object') return '';
  const out = [];
  const ref = d.number || d.sku || d.code || d.username;
  if (ref) out.push(ref);
  if (d.currency && item.action === 'set_rate') out.push(`${d.currency}: ${d.old ?? '–'} → ${d.new}`);
  if (d.order || d.po) out.push(`${t('au.ref')} ${d.order || d.po}`);
  if (item.entity === 'pickup_deadline') out.push(`${t('au.e.pickup_deadline')}: ${d.from || '–'} → ${d.to || '–'}`);
  else if (item.action === 'repair_status' && d.to) { const st = (x) => (te(`rp.st.${x}`) ? t(`rp.st.${x}`) : x); out.push(`${st(d.from)} → ${st(d.to)}`); }
  else if (item.action === 'note_urgency') out.push(`${d.from ? `${t(`urg.${d.from}`)} → ` : ''}${t(`urg.${d.to}`)}`);
  else if (d.from && d.to) out.push(`${d.from} → ${d.to}`);
  // งานซ่อม W-1…W-3: ชนิดใบตรวจ + ผล, ชั่วโมง, ขอเบิก
  if (item.action.startsWith('check_') && d.kind) out.push([t(`jh.kind.${d.kind}`), d.result ? t(`ck.st.${d.result}`) : ''].filter(Boolean).join(': '));
  if (item.action.startsWith('note_') && d.hours) out.push(`${d.hours} ${t('est.h')}`);
  if (item.action.startsWith('part_request') && d.qty) out.push(`× ${d.qty}`);
  for (const k of MONEY_SATANG) if (typeof d[k] === 'number' && d[k] !== 0) out.push(`${field(k, t, te) || t('au.amount')} ฿${thb(d[k])}`);
  if (d.amount !== undefined && d.currency && item.action !== 'set_rate') out.push(`${t('au.amount')} ${d.amount} ${d.currency}`);
  if ((item.action === 'part_issue' || item.action === 'part_return') && d.description) out.push(`${d.description} × ${d.qty}`);
  if (item.action === 'import') out.push(t('au.import', { c: d.create ?? 0, u: d.update ?? 0 }));
  if (d.password_changed) out.push(t('au.pwChanged'));
  if (d.before && d.after) {
    for (const k of Object.keys(d.after)) {
      const name = field(k, t, te);
      if (!name || JSON.stringify(d.before[k]) === JSON.stringify(d.after[k])) continue;
      out.push(`${name}: ${val(d.before[k], t)} → ${val(d.after[k], t)}`);
    }
  } else if (Array.isArray(d.fields)) {
    const names = d.fields.map((k) => field(k, t, te)).filter(Boolean);
    if (names.length) out.push(`${t('au.changed')}: ${names.join(', ')}${d.fields.length > names.length ? ` +${d.fields.length - names.length}` : ''}`);
  }
  // รถที่สินค้าใส่ได้: เก็บเป็นข้อความอยู่แล้ว (เช่น "Toyota Hilux 2015–2024")
  const fits = d.fitments_after || d.fitments;
  if (Array.isArray(fits)) out.push(`${t('au.f.fitments')}: ${fits.length ? fits.join(', ') : '–'}`);
  if (item.entity === 'cash_count' && d.counted !== undefined) out.push(t('au.countLine', { d: d.date, c: d.counted, s: d.system, x: d.difference, cur: d.currency }));
  if (d.channel && te(`est.ch.${d.channel}`)) out.push(`${t('est.channel')}: ${t(`est.ch.${d.channel}`)}`); // ใบประเมินงานซ่อม (R-2)
  if (d.description && !['part_issue', 'part_return'].includes(item.action)) out.push(d.description);
  if (d.reason) out.push(`${t('c.reason')}: ${te(`ret.reason.${d.reason}`) ? t(`ret.reason.${d.reason}`) : d.reason}`);
  if (d.note) out.push(d.note);
  if (Array.isArray(d.zero_price)) out.push(`${t('zp.free')}: ${d.zero_price.join(', ')}`); // C93
  if (Array.isArray(d.risks)) out.push(d.risks.join(', ')); // C97
  if (d.person) out.push(d.person);
  if (d.unsafe === true) out.push(t('au.stillUnsafe'));
  if (Array.isArray(d.injectors)) out.push(d.injectors.map((x) => { // C95
    const res = ['before', 'after'].filter((p) => x[p]).map((p) => `${t(`inj.${p}`)} ${x[p].after?.result ? t(`inj.r.${x[p].after.result}`) : '–'}`);
    return [t('inj.n', { n: x.position }), x.removed ? t('c.remove') : '', ...res].filter(Boolean).join(' ');
  }).join(', '));
  return out.join(' · ');
}
