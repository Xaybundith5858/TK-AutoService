// ช่องฟอร์มลูกค้า ใช้ร่วมกันระหว่างรายการลูกค้า (เพิ่ม) และหน้าลูกค้า (แก้ไข)
// ระดับราคา/วงเงินเครดิต: backend ตรวจสิทธิ์ (SEC-01/05) · หน้าจอแสดงช่องเฉพาะคนที่แก้ได้
/** หลังเพิ่มลูกค้าใหม่: ถามว่าจะเพิ่มรถเลยไหม (กฎ C67) → true = เปิดหน้าต่างเพิ่มรถ */
export function askAddCar(app, t, name) {
  return app.confirm(t('veh.askTitle'), t('veh.askText', { n: name || '' }), false, { ok: t('veh.add'), cancel: t('veh.askLater') });
}

export function customerFields(t, app) {
  const opt = (prefix, list) => list.map((v) => ({ value: v, title: t(`${prefix}.${v}`) }));
  return [
    { key: 'name', label: t('c.name'), required: true }, { key: 'phone', label: t('c.phone'), type: 'phone' },
    { key: 'type', label: t('c.type'), type: 'select', required: true, default: 'general', options: opt('custType', ['general', 'regular', 'dealer', 'garage', 'wholesale']) },
    ...(app.can('sales.price_override') ? [{ key: 'price_level', label: t('cust.priceLevel'), type: 'select', required: true, default: 'retail', options: opt('level', ['retail', 'wholesale', 'dealer']) }] : []),
    ...(app.settings.credit_enabled && app.can('sales.approve_credit') ? [{ key: 'credit_limit', label: t('cust.creditLimit'), type: 'money', default: 0 }, { key: 'credit_days', label: t('cust.creditDays'), type: 'int', default: 0 }] : []),
    { key: 'tax_id', label: t('doc.taxId') }, { key: 'is_active', label: t('c.active'), type: 'switch', default: true },
    { key: 'address', label: t('c.address'), type: 'textarea', cols: 12 }, { key: 'note', label: t('c.note'), type: 'textarea', cols: 12 },
  ];
}
