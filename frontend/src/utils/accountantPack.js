// ชุดข้อมูลบัญชี → แผ่นงาน Excel (ใช้กับ buildXlsx) · ข้อมูลจาก GET /reports/accountant-pack
// เงิน: API ส่ง THB เป็นสตางค์จำนวนเต็ม, LAK เป็นกีบจำนวนเต็ม → ช่อง Excel เป็นตัวเลข (บาท 2 ตำแหน่ง, กีบเต็ม) แปลงผ่านข้อความ ไม่หารด้วย float
// ยอดสกุลต่างประเทศ (amount) API ส่งเป็นข้อความทศนิยม "1234.50"

/** สตางค์ → ตัวเลขบาท (ผ่านข้อความ "5700.50") */
export function baht(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = BigInt(Math.trunc(Number(v)));
  const a = n < 0n ? -n : n;
  return Number(`${n < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`);
}
const kip = (v) => (v === null || v === undefined ? '' : Number(v));
const dec = (v) => (v === null || v === undefined || v === '' ? '' : Number(v));
const d = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');
const dt = (v) => {
  if (!v) return '';
  const iso = new Date(new Date(v).getTime() + 7 * 3600 * 1000).toISOString();
  return `${iso.slice(0, 10).split('-').reverse().join('/')} ${iso.slice(11, 16)}`;
};

/**
 * สร้างทุกแผ่น: [{ key, name, rows, bold }] — key ใช้แสดงรายการแผ่นบนหน้าจอ
 * opts: { t, te, locName, locale, shopName }
 */
export function buildPackSheets(data, { t, te, locName, locale, shopName }) {
  const T = (k) => `${t(k)} (THB)`;
  const L = (k) => `${t(k)} (LAK)`;
  const head = (key) => [
    [shopName || ''], [`${t('ap.title')} — ${t(`ap.s.${key}`)}`],
    [`${d(data.from)} – ${d(data.to)}`, t('ap.reportCur')], [`${t('ap.generated')} ${dt(data.generated_at)}`], [],
  ];
  const sheet = (key, header, body, total, extra = []) => {
    const rows = [...head(key)];
    const bold = [0, 1, rows.length];
    rows.push(header);
    rows.push(...body);
    if (total) { bold.push(rows.length); rows.push(total); }
    for (const block of extra) {
      rows.push([]);
      bold.push(rows.length); rows.push([block.title]);
      if (block.header) { bold.push(rows.length); rows.push(block.header); }
      rows.push(...block.rows);
      if (block.total) { bold.push(rows.length); rows.push(block.total); }
    }
    return { key, name: t(`ap.s.${key}`), rows, bold, count: body.length };
  };
  const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] === null || r[k] === undefined ? 0 : Number(r[k])), 0);
  const method = (m) => (te(`method.${m}`) ? t(`method.${m}`) : m);
  const sheets = [];

  // 1 สรุป
  const s = data.summary; const x = s.totals; const l = s.lak;
  const pl = [
    [t('rep.productRevenue'), baht(x.product_revenue)],
    [t('rep.serviceRevenue'), baht(x.service_revenue)],
    [t('rep.revenue'), baht(x.revenue), kip(l.revenue)],
    [`(${t('ap.returns')})`, baht(x.returns)],
    [t('ap.cost'), baht(-x.cost), kip(-l.cost)],
    [t('rep.grossProfit'), baht(x.gross_profit), kip(l.gross_profit)],
    [t('rep.otherIncome'), baht(x.other_income), kip(l.other_income)],
    [t('rep.forfeited'), baht(x.forfeited_deposits), kip(l.forfeited_deposits)],
    [t('rep.expenses'), baht(-x.expenses), kip(-l.expenses)],
    [t('rep.netProfit'), baht(x.net_profit), kip(l.net_profit)],
    [t('ap.stockLoss'), baht(-x.stock_adjust_loss), '', t('ap.stockLossNote')],
    [t('ap.netAfterLoss'), baht(x.net_after_stock_loss)],
  ];
  const catRows = s.entries.map((e) => [`${e.kind === 'expense' ? t('fin.expense') : t('fin.income')} · ${locName(e, locale)}`, baht(e.kind === 'expense' ? -e.amount_thb : e.amount_thb)]);
  const checkRows = data.checks.map((c) => {
    const label = t(`ap.ck.${c.key}`, { a: c.account || c.currency || '' });
    const money = (v) => (c.key === 'cash' || c.key === 'payables_now' ? dec(v) : baht(v));
    return [label, money(c.pack), money(c.report), c.ok ? t('ap.match') : t('ap.mismatch')];
  });
  const sumSheet = sheet('summary', [t('ap.pl'), 'THB', 'LAK'], pl, null, [
    { title: t('fin.category'), rows: catRows },
    { title: t('ap.checks'), header: [t('ap.check'), t('ap.inPack'), t('ap.inReport'), t('ap.result')], rows: checkRows },
    { title: t('ap.notes'), rows: [[t('ap.lakNote')], [t('ap.note1')], [t('ap.note2')], [t('ap.note3')], [t('ap.note4')], ...(s.missing_lak ? [[t('ap.missingLak', { n: s.missing_lak })]] : [])] },
  ]);
  sumSheet.bold.push(sumSheet.rows.findIndex((r) => r[0] === t('rep.netProfit')));
  sheets.push(sumSheet);

  // 2 ขายต่อใบส่ง
  const sales = data.sales;
  sheets.push(sheet('sales',
    [t('ap.c.date'), t('ap.c.docNo'), t('ap.c.orderNo'), t('ap.c.orderDate'), t('ap.c.customerCode'), t('ap.c.customer'), t('ap.c.phone'),
      T('ap.c.productRevenue'), T('ap.c.serviceRevenue'), T('ap.c.total'), T('ap.c.cost'), T('ap.c.profit'), t('ap.c.taxInvoice'), t('ap.c.rateLak'), L('ap.c.total'), L('ap.c.cost')],
    sales.map((r) => [d(r.delivery_date), r.number, r.order_no, d(r.order_date), r.customer_code || '', r.customer_name || '', r.customer_phone || '',
      baht(r.product_revenue), baht(r.service_revenue), baht(r.revenue), baht(r.cost), baht(r.profit), r.tax_invoice_no || '', dec(r.rate_lak), kip(r.revenue_lak), kip(r.cost_lak)]),
    [t('ap.c.total'), '', '', '', '', '', '', baht(sum(sales, 'product_revenue')), baht(sum(sales, 'service_revenue')), baht(sum(sales, 'revenue')), baht(sum(sales, 'cost')), baht(sum(sales, 'profit')), '', '', sum(sales, 'revenue_lak'), sum(sales, 'cost_lak')]));

  // 3 คืนสินค้า
  const ret = data.returns;
  sheets.push(sheet('returns',
    [t('ap.c.date'), t('ap.c.docNo'), t('ap.c.orderNo'), t('ap.c.customerCode'), t('ap.c.customer'), T('ap.c.productAmount'), T('ap.c.serviceAmount'), T('ap.c.total'), T('ap.c.cost'), T('ap.c.refund'), t('ap.c.rateLak'), L('ap.c.total'), L('ap.c.cost')],
    ret.map((r) => [d(r.return_date), r.number, r.order_no, r.customer_code || '', r.customer_name || '', baht(r.product_amount), baht(r.service_amount), baht(r.amount), baht(r.cost), baht(r.refund), dec(r.rate_lak), kip(r.amount_lak), kip(r.cost_lak)]),
    [t('ap.c.total'), '', '', '', '', baht(sum(ret, 'product_amount')), baht(sum(ret, 'service_amount')), baht(sum(ret, 'amount')), baht(sum(ret, 'cost')), baht(sum(ret, 'refund')), '', sum(ret, 'amount_lak'), sum(ret, 'cost_lak')]));

  // 4 มัดจำที่ริบ
  const ff = data.forfeits;
  sheets.push(sheet('forfeits',
    [t('ap.c.date'), t('ap.c.orderNo'), t('ap.c.customer'), t('ap.c.phone'), T('ap.c.amountBase'), t('ap.c.rateLak'), L('ap.c.amountBase'), t('ap.c.reason'), t('ap.c.by')],
    ff.map((r) => [d(r.forfeit_date), r.order_no, r.customer_name || '', r.customer_phone || '', baht(r.amount), dec(r.rate_lak), kip(r.amount_lak), r.reason || '', r.user_name || '']),
    [t('ap.c.total'), '', '', '', baht(sum(ff, 'amount')), '', sum(ff, 'amount_lak')]));

  // 5 รายจ่าย / รายรับอื่น
  const en = data.entries;
  const catName = (e) => (locale === 'th' && e.category_th) || (locale === 'en' && e.category_en) || e.category;
  const enTotal = (kind) => { const r = en.filter((e) => e.kind === kind); return [kind === 'expense' ? t('fin.expense') : t('fin.income'), '', '', '', '', '', '', '', baht(sum(r, 'amount_thb')), '', sum(r, 'amount_lak')]; };
  const enSheet = sheet('entries',
    [t('ap.c.date'), t('ap.c.docNo'), t('ap.c.kind'), t('ap.c.category'), t('ap.c.method'), t('ap.c.currency'), t('ap.c.amount'), t('ap.c.rate'), T('ap.c.amountBase'), t('ap.c.rateLak'), L('ap.c.amountBase'), t('ap.c.note'), t('ap.c.by')],
    en.map((r) => [d(r.entry_date), r.number, r.kind === 'expense' ? t('fin.expense') : t('fin.income'), catName(r), method(r.method), r.currency, dec(r.amount), dec(r.exchange_rate), baht(r.amount_thb), dec(r.rate_lak), kip(r.amount_lak), r.note || '', r.user_name || '']),
    enTotal('expense'));
  enSheet.bold.push(enSheet.rows.length); enSheet.rows.push(enTotal('income'));
  sheets.push(enSheet);

  // 6 ซื้อสินค้า
  const pu = data.purchases; const rc = pu.receipts;
  const LT = ['freight', 'import_tax', 'handling', 'bank_fee', 'other'];
  sheets.push(sheet('purchases',
    [t('ap.c.date'), t('ap.c.docNo'), t('ap.c.poNo'), t('ap.c.supplier'), t('ap.c.currency'), t('ap.c.rate'), t('ap.c.goodsAmount'), t('ap.c.shippingAmount'), t('ap.c.chargeAmount'),
      T('ap.c.goods'), T('ap.c.shipping'), T('ap.c.charge'), ...LT.map((k) => T(`landed.${k}`)), T('ap.c.landed'), T('ap.c.stockCost'), t('ap.c.rateLak'), L('ap.c.stockCost')],
    rc.map((r) => [d(r.receipt_date), r.number, r.po_no, r.supplier_name, r.currency, dec(r.exchange_rate), dec(r.goods_amount), dec(r.shipping_amount), dec(r.charge_amount),
      baht(r.goods_thb), baht(r.shipping_thb), baht(r.charge_thb), ...LT.map((k) => baht(r.landed[k])), baht(r.landed_thb), baht(r.total_thb), dec(r.rate_lak), kip(r.total_lak)]),
    [t('ap.c.total'), '', '', '', '', '', '', '', '', baht(sum(rc, 'goods_thb')), baht(sum(rc, 'shipping_thb')), baht(sum(rc, 'charge_thb')), ...LT.map((k) => baht(rc.reduce((a, r) => a + r.landed[k], 0))), baht(sum(rc, 'landed_thb')), baht(sum(rc, 'total_thb')), '', sum(rc, 'total_lak')],
    [
      { title: t('ap.c.supplierReturns'), header: [t('ap.c.date'), t('ap.c.docNo'), t('ap.c.poNo'), t('ap.c.supplier'), t('ap.c.currency'), t('ap.c.amount'), T('ap.c.costOut')],
        rows: pu.supplier_returns.map((r) => [d(r.return_date), r.number, r.po_no, r.supplier_name, r.currency, dec(r.amount), baht(r.cost_thb)]),
        total: [t('ap.c.total'), '', '', '', '', '', baht(sum(pu.supplier_returns, 'cost_thb'))] },
      { title: t('ap.c.supplierPayments'), header: [t('ap.c.date'), t('ap.c.docNo'), t('ap.c.poNo'), t('ap.c.supplier'), t('ap.c.method'), t('ap.c.currency'), t('ap.c.amount'), t('ap.c.rate'), T('ap.c.amountBase')],
        rows: pu.supplier_payments.map((r) => [d(r.pay_date), r.number, r.po_no, r.supplier_name, method(r.method), r.currency, dec(r.amount), dec(r.exchange_rate), baht(r.amount_thb)]),
        total: [t('ap.c.total'), '', '', '', '', '', '', '', baht(sum(pu.supplier_payments, 'amount_thb'))] },
    ]));

  // 7 สินค้าคงเหลือ ณ วันสุดท้าย + กระทบยอด
  const st = data.stock;
  const avg = (r) => (r.qty > 0 ? baht(Math.round(r.value_thb / r.qty)) : '');
  sheets.push(sheet('stock',
    [t('ap.c.sku'), t('ap.c.product'), t('ap.c.category'), t('ap.c.unit'), t('ap.c.qty'), T('ap.c.avgCost'), T('ap.c.value')],
    st.rows.map((r) => [r.sku, r.name, r.category_name || '', r.unit || '', r.qty, avg(r), baht(r.value_thb)]),
    [`${t('ap.c.total')} · ${d(st.as_of)}`, '', '', '', st.closing_qty, '', baht(st.closing_value_thb)],
    [{ title: t('ap.stockRoll'), header: [t('ap.c.item'), t('ap.c.qty'), T('ap.c.value')],
      rows: [[t('ap.mv.opening'), st.opening_qty, baht(st.opening_value_thb)], ...st.movement.map((m) => [t(`ap.mv.${m.kind}`), m.qty, baht(m.value_thb)])],
      total: [t('ap.mv.closing'), st.closing_qty, baht(st.closing_value_thb)] }]));

  // 8 บัญชีเงิน (สกุลของบัญชี ไม่รวมข้ามสกุล)
  const ca = data.cash;
  const accType = (a) => t(`acc.${a.type}`);
  sheets.push(sheet('cash',
    [t('ap.c.account'), t('ap.c.accountType'), t('ap.c.currency'), t('ap.c.opening'), t('ap.c.in'), t('ap.c.out'), t('ap.c.closing')],
    ca.accounts.map((a) => [`${a.code} ${a.name}`, accType(a), a.currency, dec(a.opening), dec(a.in_amount), dec(a.out_amount), dec(a.closing)]),
    null,
    [
      { title: t('fin.bySource'), header: [t('ap.c.account'), t('ap.c.currency'), t('ap.c.source'), t('ap.c.in'), t('ap.c.out')],
        rows: ca.accounts.flatMap((a) => a.by_source.map((b) => [a.code, a.currency, te(`src.${b.source}`) ? t(`src.${b.source}`) : b.source, b.direction === 'in' ? dec(b.amount) : '', b.direction === 'out' ? dec(b.amount) : ''])) },
      { title: t('ap.cashExtra'), rows: [[t('pay.rounding'), baht(ca.rounding_thb), 'THB'], [t('ap.exchangeFx'), baht(ca.exchange_fx_thb), 'THB']] },
    ]));

  // 9 รายการเงิน
  const cr = ca.rows;
  sheets.push(sheet('cashRows',
    [t('ap.c.date'), t('ap.c.account'), t('ap.c.source'), t('ap.c.method'), t('ap.c.docNo'), t('ap.c.currency'), t('ap.c.in'), t('ap.c.out'), T('ap.c.amountBase'), t('ap.c.balance'), t('ap.c.by')],
    cr.map((r) => [d(r.txn_date), r.account_code, te(`src.${r.source}`) ? t(`src.${r.source}`) : r.source, method(r.method), r.ref_no || '', r.currency,
      r.direction === 'in' ? dec(r.amount) : '', r.direction === 'out' ? dec(r.amount) : '', baht(r.direction === 'in' ? r.amount_thb : -r.amount_thb), dec(r.balance), r.user_name || ''])));

  // 10 ลูกหนี้ / เงินรับล่วงหน้า / เจ้าหนี้ ณ วันสุดท้าย
  const b = data.balances;
  const billHead = [t('ap.c.orderNo'), t('ap.c.orderDate'), t('ap.c.customerCode'), t('ap.c.customer'), t('ap.c.phone'), T('ap.c.recognized'), T('ap.c.paid'), T('ap.c.balance')];
  const billRow = (r) => [r.number, d(r.order_date), r.customer_code || '', r.customer_name || '', r.customer_phone || '', baht(r.recognized), baht(r.paid), baht(r.balance)];
  const payTotals = Object.entries(b.payable_totals).map(([c, v]) => [`${t('ap.c.total')} ${c}`, '', '', '', c, '', '', '', dec(v)]);
  sheets.push(sheet('balances', [t('ap.s.balances'), d(b.as_of)], [], null, [
    { title: t('ap.receivables'), header: billHead, rows: b.receivables.map(billRow), total: [t('ap.c.total'), '', '', '', '', '', '', baht(b.receivable_total)] },
    { title: t('ap.advances'), header: billHead, rows: b.advances.map(billRow), total: [t('ap.c.total'), '', '', '', '', '', '', baht(b.advance_total)] },
    { title: t('ap.payables'), header: [t('ap.c.poNo'), t('ap.c.date'), t('ap.c.supplier'), '', t('ap.c.currency'), t('ap.c.received'), t('ap.c.returned'), t('ap.c.paid'), t('ap.c.balance')],
      rows: [...b.payables.map((r) => [r.number, d(r.order_date), r.supplier_name, '', r.currency, dec(r.received), dec(r.returned), dec(r.paid), dec(r.balance)]), ...payTotals] },
  ]));
  sheets[sheets.length - 1].count = b.receivables.length + b.advances.length + b.payables.length;

  // 11 รายการยกเลิก
  const vo = data.voids.rows;
  const docType = (e) => (te(`au.e.${e}`) ? t(`au.e.${e}`) : e);
  sheets.push(sheet('voids',
    [t('ap.c.time'), t('ap.c.docType'), t('ap.c.docNo'), T('ap.c.amountBase'), t('ap.c.currency'), t('ap.c.amount'), t('ap.c.reason'), t('ap.c.by')],
    vo.map((r) => [dt(r.created_at), docType(r.entity), r.number || '', baht(r.amount_thb), r.currency || '', dec(r.amount), r.reason || '', r.user_name || ''])));

  // 12 VAT (เมื่อร้านเปิด VAT หรือมีบิลที่มี VAT)
  if (data.vat_enabled || data.vat.length) {
    const v = data.vat;
    const vs = sheet('vat',
      [t('ap.c.taxInvoice'), t('ap.c.orderDate'), t('ap.c.orderNo'), t('ap.c.customer'), T('ap.c.total'), T('ap.c.base'), T('ap.c.vat')],
      v.map((r) => [r.tax_invoice_no || '', d(r.order_date), r.number, r.customer_name || '', baht(r.total), baht(r.base), baht(r.vat)]),
      [t('ap.c.total'), '', '', '', baht(sum(v, 'total')), baht(sum(v, 'base')), baht(sum(v, 'vat'))],
      [{ title: t('ap.noVatPurchase'), rows: [] }]);
    sheets.push(vs);
  }
  return sheets;
}
