// ชุดข้อมูลบัญชี (Accountant pack) — อ่านอย่างเดียว ดู docs/ACCOUNTANT_PACK.md
// ทุก sheet ในช่วง from–to ในครั้งเดียว · THB = สตางค์จำนวนเต็ม · LAK = กีบจำนวนเต็ม (ปัดต่อเอกสาร ตามเรตที่บันทึกกับเอกสาร กฎ E7/E13)
// กฎเดียวกับรายงานเดิม: รายได้/ต้นทุนตามวันส่ง หักคืนตามวันคืน (C7) · ค่าใช้จ่าย posted ตาม entry_date · มัดจำริบตาม forfeit_date (D17)
const { sequelize, FinancialAccount, ExchangeRate } = require('../models');
const Decimal = require('decimal.js');
const money = require('../utils/money');
const common = require('./commonService');
const reports = require('./reportService');
const stockSvc = require('./stockService');
const accounts = require('./accountService');
const finance = require('./financeService');

const SELECT = { type: sequelize.QueryTypes.SELECT };
const n = (v) => Number(v || 0);
const nn = (v) => (v === null || v === undefined ? null : Number(v));
const q = (sql, replacements) => sequelize.query(sql, { replacements, ...SELECT });

// ยอดบาท (DECIMAL บาท) → สตางค์ และ → กีบตามเรตเอกสาร (NULL ถ้าไม่มีเรต)
const satang = (expr) => `ROUND((${expr}) * 100)`;
const kip = (expr, doc) => `ROUND((${expr}) * ${doc}.rate_lak)`;

function range(query) {
  const to = query.to ? money.dateOnly(query.to, 'to') : money.today();
  const from = query.from ? money.dateOnly(query.from, 'from') : `${to.slice(0, 4)}-01-01`;
  if (from > to) throw require('../utils/errors').bad('INVALID_DATE', 'from is after to');
  return { from, to };
}

/** ขายต่อใบส่ง (1 แถว = 1 ใบส่ง เพราะส่งหลายครั้งได้เรตต่างวัน) */
async function salesLedger(rep) {
  const rows = await q(`
    SELECT d.id, d.number, d.delivery_date, o.id AS order_id, o.number AS order_no, o.order_date, o.tax_invoice_no,
           c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone, d.rate_lak,
           ${satang("SUM(CASE WHEN di.item_type='product' THEN di.revenue_thb ELSE 0 END)")} AS product_revenue,
           ${satang("SUM(CASE WHEN di.item_type='service' THEN di.revenue_thb ELSE 0 END)")} AS service_revenue,
           ${satang('SUM(di.revenue_thb)')} AS revenue, ${satang('SUM(di.cost_thb)')} AS cost,
           ${kip('SUM(di.revenue_thb)', 'd')} AS revenue_lak, ${kip('SUM(di.cost_thb)', 'd')} AS cost_lak
    FROM deliveries d JOIN delivery_items di ON di.delivery_id = d.id JOIN sales_orders o ON o.id = d.order_id
    LEFT JOIN customers c ON c.id = o.customer_id
    WHERE d.delivery_date BETWEEN :from AND :to GROUP BY d.id ORDER BY d.delivery_date, d.id`, rep);
  return rows.map((r) => ({
    ...r, product_revenue: n(r.product_revenue), service_revenue: n(r.service_revenue), revenue: n(r.revenue), cost: n(r.cost),
    profit: n(r.revenue) - n(r.cost), revenue_lak: nn(r.revenue_lak), cost_lak: nn(r.cost_lak),
  }));
}

/** คืนสินค้าต่อใบคืน */
async function returnsLedger(rep) {
  const rows = await q(`
    SELECT r.id, r.number, r.return_date, o.number AS order_no, c.code AS customer_code, c.name AS customer_name, r.rate_lak,
           ${satang('SUM(CASE WHEN ri.product_id IS NOT NULL THEN ri.amount_thb ELSE 0 END)')} AS product_amount,
           ${satang('SUM(CASE WHEN ri.product_id IS NULL THEN ri.amount_thb ELSE 0 END)')} AS service_amount,
           ${satang('SUM(ri.amount_thb)')} AS amount, ${satang('SUM(ri.cost_thb)')} AS cost, ${satang('r.refund_thb')} AS refund,
           ${kip('SUM(ri.amount_thb)', 'r')} AS amount_lak, ${kip('SUM(ri.cost_thb)', 'r')} AS cost_lak
    FROM sales_returns r JOIN sales_return_items ri ON ri.return_id = r.id JOIN sales_orders o ON o.id = r.order_id
    LEFT JOIN customers c ON c.id = r.customer_id
    WHERE r.return_date BETWEEN :from AND :to GROUP BY r.id ORDER BY r.return_date, r.id`, rep);
  return rows.map((r) => ({
    ...r, product_amount: n(r.product_amount), service_amount: n(r.service_amount), amount: n(r.amount), cost: n(r.cost), refund: n(r.refund),
    amount_lak: nn(r.amount_lak), cost_lak: nn(r.cost_lak),
  }));
}

/** มัดจำที่ริบ (D17) */
async function forfeits(rep) {
  const rows = await q(`
    SELECT f.id, f.forfeit_date, o.number AS order_no, c.name AS customer_name, c.phone AS customer_phone, f.reason, u.full_name AS user_name, f.rate_lak,
           ${satang('f.amount_thb')} AS amount, ${kip('f.amount_thb', 'f')} AS amount_lak
    FROM deposit_forfeits f JOIN sales_orders o ON o.id = f.order_id LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = f.user_id
    WHERE f.forfeit_date BETWEEN :from AND :to ORDER BY f.forfeit_date, f.id`, rep);
  return rows.map((r) => ({ ...r, amount: n(r.amount), amount_lak: nn(r.amount_lak) }));
}

/** รายจ่าย / รายรับอื่น ต่อรายการ (posted) · ยอดกีบ: จ่ายเป็นกีบใช้ยอดจริง ไม่งั้น ยอดบาท × เรตเอกสาร (เหมือน reportService.entrySum) */
async function entries(rep) {
  const rows = await q(`
    SELECT e.id, e.number, e.entry_date, e.kind, c.name AS category, c.name_th AS category_th, c.name_en AS category_en,
           IF(e.method = 'qr', 'transfer', e.method) AS method, e.currency, e.amount, e.exchange_rate, e.rate_lak, e.note, u.full_name AS user_name,
           ${satang('e.amount_thb')} AS amount_thb,
           CASE WHEN e.currency = 'LAK' THEN ROUND(e.amount) ELSE ROUND(e.amount_thb * e.rate_lak) END AS amount_lak
    FROM finance_entries e JOIN finance_categories c ON c.id = e.category_id LEFT JOIN users u ON u.id = e.user_id
    WHERE e.status = 'posted' AND e.entry_date BETWEEN :from AND :to ORDER BY e.entry_date, e.id`, rep);
  return rows.map((r) => ({ ...r, amount: money.dec(r.amount).toFixed(2), amount_thb: n(r.amount_thb), amount_lak: nn(r.amount_lak) }));
}

/** เรตร้าน LAK ณ วันที่ (ฝั่งซื้อไม่มี rate_lak ในเอกสาร — G4) */
async function lakRateFinder() {
  const rows = await ExchangeRate.findAll({ where: { currency: 'LAK' }, order: [['effective_at', 'ASC'], ['id', 'ASC']], raw: true });
  return (date) => {
    const cut = common.rateCutoff(date).getTime();
    let found = null;
    for (const r of rows) { if (new Date(r.effective_at).getTime() <= cut) found = r.rate; else break; }
    return found === null ? null : money.dec(found);
  };
}

/** ซื้อสินค้า: ใบรับ (ตามวันรับ) + ค่านำเข้าแยกประเภท, คืนผู้ขาย, จ่ายผู้ขาย */
async function purchasesLedger(rep) {
  const lakAt = await lakRateFinder();
  const receipts = await q(`
    SELECT g.id, g.number, g.receipt_date, po.number AS po_no, s.code AS supplier_code, s.name AS supplier_name, po.currency, g.exchange_rate,
           g.goods_amount, g.shipping_amount, g.charge_amount, ${satang('g.goods_thb')} AS goods_thb, ${satang('g.shipping_thb')} AS shipping_thb, ${satang('g.charge_thb')} AS charge_thb, ${satang('g.landed_thb')} AS landed_thb
    FROM goods_receipts g JOIN purchase_orders po ON po.id = g.po_id JOIN suppliers s ON s.id = po.supplier_id
    WHERE g.receipt_date BETWEEN :from AND :to ORDER BY g.receipt_date, g.id`, rep);
  const landed = receipts.length ? await q(`
    SELECT receipt_id, type, ${satang('SUM(amount_thb)')} AS amount_thb FROM landed_costs WHERE receipt_id IN (:ids) GROUP BY receipt_id, type`,
  { ids: receipts.map((r) => r.id) }) : [];
  const LANDED = ['freight', 'import_tax', 'handling', 'bank_fee', 'other'];
  const receiptRows = receipts.map((r) => {
    const by = Object.fromEntries(LANDED.map((k) => [k, 0]));
    for (const l of landed.filter((x) => x.receipt_id === r.id)) by[l.type] = n(l.amount_thb);
    const total = n(r.goods_thb) + n(r.landed_thb);
    const rate = lakAt(r.receipt_date);
    return {
      id: r.id, number: r.number, receipt_date: r.receipt_date, po_no: r.po_no, supplier_code: r.supplier_code, supplier_name: r.supplier_name,
      currency: r.currency, exchange_rate: r.exchange_rate, goods_amount: money.dec(r.goods_amount || 0).toFixed(2), shipping_amount: money.dec(r.shipping_amount || 0).toFixed(2),
      charge_amount: money.dec(r.charge_amount || 0).toFixed(2), goods_thb: n(r.goods_thb), shipping_thb: n(r.shipping_thb), charge_thb: n(r.charge_thb), landed: by, landed_thb: n(r.landed_thb), total_thb: total,
      rate_lak: rate ? rate.toString() : null, total_lak: rate ? Number(rate.mul(total).div(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toString()) : null,
    };
  });
  const supplierReturns = (await q(`
    SELECT sr.id, sr.number, sr.return_date, po.number AS po_no, s.name AS supplier_name, po.currency, sr.amount,
           (SELECT ${satang('SUM(i.cost_thb)')} FROM supplier_return_items i WHERE i.return_id = sr.id) AS cost_thb
    FROM supplier_returns sr JOIN purchase_orders po ON po.id = sr.po_id JOIN suppliers s ON s.id = sr.supplier_id
    WHERE sr.return_date BETWEEN :from AND :to ORDER BY sr.return_date, sr.id`, rep))
    .map((r) => ({ ...r, amount: money.dec(r.amount).toFixed(2), cost_thb: n(r.cost_thb) }));
  const payments = (await q(`
    SELECT p.id, p.number, p.type, p.pay_date, po.number AS po_no, s.name AS supplier_name, IF(p.method = 'qr', 'transfer', p.method) AS method,
           p.currency, p.amount, p.exchange_rate, ${satang('p.amount_thb')} AS amount_thb
    FROM supplier_payments p JOIN purchase_orders po ON po.id = p.po_id JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.status = 'posted' AND p.pay_date BETWEEN :from AND :to ORDER BY p.pay_date, p.id`, rep))
    // เงินรับคืนจาก supplier (C47) แสดงเป็นยอดติดลบ ผลรวมแผ่นนี้ = จ่ายสุทธิ
    .map((r) => {
      const sign = r.type === 'refund' ? -1 : 1;
      return { ...r, amount: money.dec(r.amount).mul(sign).toFixed(2), amount_thb: sign * n(r.amount_thb) };
    });
  return { receipts: receiptRows, supplier_returns: supplierReturns, supplier_payments: payments };
}

/**
 * สต็อกตามวันที่ของเอกสาร (G2): stock_movements มีแค่เวลาที่บันทึก จึงใช้วันที่ของเอกสารต้นทางผ่าน ref_type/ref_id
 * มูลค่า = qty × ต้นทุนของล็อต (สตางค์) · ผลรวมทุกการเคลื่อนไหว = มูลค่าล็อตคงเหลือจริง
 */
const MOVE_DATE = `COALESCE(
  CASE m.ref_type
    WHEN 'goods_receipt' THEN (SELECT receipt_date FROM goods_receipts WHERE id = m.ref_id)
    WHEN 'delivery' THEN (SELECT delivery_date FROM deliveries WHERE id = m.ref_id)
    WHEN 'sales_return' THEN (SELECT return_date FROM sales_returns WHERE id = m.ref_id)
    WHEN 'supplier_return' THEN (SELECT return_date FROM supplier_returns WHERE id = m.ref_id)
    WHEN 'stock_adjustment' THEN (SELECT adjust_date FROM stock_adjustments WHERE id = m.ref_id)
    WHEN 'stock_transfer' THEN (SELECT transfer_date FROM stock_transfers WHERE id = m.ref_id)
  END, DATE(m.created_at))`;
// ยอดยกมาจากการนำเข้า Excel (D8) = ใบปรับยอดเลข OPN แยกจากการปรับยอด/เสียหายปกติ
const MOVE_KIND = `CASE
  WHEN m.type IN ('adjust_in','adjust_out','damage') AND m.ref_type = 'stock_adjustment'
       AND (SELECT number FROM stock_adjustments WHERE id = m.ref_id) LIKE 'OPN%' THEN 'opening_import'
  WHEN m.type IN ('adjust_in','adjust_out','damage') THEN 'adjust'
  WHEN m.type IN ('transfer_in','transfer_out') THEN 'transfer'
  WHEN m.type IN ('repair_issue','repair_return','install_issue','install_return') THEN 'repair'
  ELSE m.type END`;

async function stockAtDate(rep) {
  const moves = `SELECT m.product_id, m.qty, m.unit_cost_thb, ${MOVE_DATE} AS doc_date, ${MOVE_KIND} AS kind FROM stock_movements m`;
  const products = await q(`
    SELECT p.id AS product_id, p.sku, p.name, p.unit, c.name AS category_name,
           CAST(SUM(x.qty) AS SIGNED) AS qty, CAST(ROUND(SUM(x.qty * x.unit_cost_thb) * 100) AS SIGNED) AS value_thb
    FROM (${moves}) x JOIN products p ON p.id = x.product_id LEFT JOIN categories c ON c.id = p.category_id
    WHERE x.doc_date <= :to GROUP BY p.id HAVING qty <> 0 OR value_thb <> 0 ORDER BY p.name`, rep);
  const [open] = await q(`SELECT CAST(COALESCE(ROUND(SUM(x.qty * x.unit_cost_thb) * 100), 0) AS SIGNED) AS v, CAST(COALESCE(SUM(x.qty), 0) AS SIGNED) AS qty FROM (${moves}) x WHERE x.doc_date < :from`, rep);
  const kinds = await q(`
    SELECT x.kind, CAST(SUM(x.qty) AS SIGNED) AS qty, CAST(ROUND(SUM(x.qty * x.unit_cost_thb) * 100) AS SIGNED) AS value_thb
    FROM (${moves}) x WHERE x.doc_date BETWEEN :from AND :to GROUP BY x.kind`, rep);
  const KINDS = ['opening_import', 'receipt', 'sale', 'sale_return', 'supplier_return', 'adjust', 'transfer', 'repair']; // repair = อะไหล่ที่ช่างเบิก/ใช้อยู่ งานซ่อมยังไม่ปิดบิล (R-3) หรือใบงานติดตั้งยังไม่ส่งมอบ (C100)
  const movement = KINDS.map((k) => {
    const r = kinds.find((x) => x.kind === k);
    return { kind: k, qty: r ? n(r.qty) : 0, value_thb: r ? n(r.value_thb) : 0 };
  });
  const rows = products.map((r) => ({ ...r, qty: n(r.qty), value_thb: n(r.value_thb) }));
  return {
    as_of: rep.to, opening_qty: n(open.qty), opening_value_thb: n(open.v), movement, rows,
    closing_qty: rows.reduce((a, r) => a + r.qty, 0), closing_value_thb: rows.reduce((a, r) => a + r.value_thb, 0),
  };
}

/** บัญชีเงิน: ยกมา / เข้า / ออก (แยกที่มา) / ยกไป ต่อบัญชี + รายการเดินบัญชี (สกุลของบัญชี ไม่รวมข้ามสกุล) */
async function cashBooks(rep) {
  const prior = await accounts.movementSums({ before: rep.from });
  const list = await FinancialAccount.findAll({ order: [['type', 'ASC'], ['currency', 'ASC'], ['code', 'ASC']] });
  const txns = await q(`
    SELECT ct.id, ct.account_id, ct.txn_date, ct.direction, ct.source, IF(ct.method = 'qr', 'transfer', ct.method) AS method, ct.currency, ct.amount,
           ${satang('ct.amount_thb')} AS amount_thb, ct.ref_type, ct.ref_no, u.full_name AS user_name
    FROM cash_transactions ct JOIN financial_accounts a ON a.id = ct.account_id LEFT JOIN users u ON u.id = ct.user_id
    WHERE ct.voided = 0 AND ct.txn_date BETWEEN :from AND :to AND (a.opening_date IS NULL OR ct.txn_date >= a.opening_date)
    ORDER BY a.type, a.currency, a.code, ct.txn_date, ct.id`, rep);
  const out = []; const rows = [];
  for (const a of list) {
    const mine = txns.filter((x) => x.account_id === a.id);
    const notStarted = !!a.opening_date && rep.to < a.opening_date;
    if (!a.is_active && !mine.length) continue;
    const p = prior.get(a.id);
    // บัญชีเริ่มใช้ระหว่างงวด: ยกมา = ยอดยกมาของบัญชี (ณ ต้นวัน opening_date)
    const opening = notStarted ? money.dec(0) : money.dec(a.opening_balance).add(p ? p.in.minus(p.out) : 0);
    let run = opening;
    const by = new Map();
    for (const x of mine) {
      run = x.direction === 'in' ? run.add(x.amount) : run.minus(x.amount);
      const k = `${x.direction}:${x.source}`;
      by.set(k, (by.get(k) || money.dec(0)).add(x.amount));
      rows.push({ ...x, account_code: a.code, account_name: a.name, amount: money.dec(x.amount).toFixed(2), amount_thb: n(x.amount_thb), balance: run.toFixed(2) });
    }
    const sumDir = (d) => mine.filter((x) => x.direction === d).reduce((s, x) => s.add(x.amount), money.dec(0));
    out.push({
      id: a.id, code: a.code, name: a.name, type: a.type, currency: a.currency, opening_date: a.opening_date, not_started: notStarted,
      opening: opening.toFixed(2), in_amount: sumDir('in').toFixed(2), out_amount: sumDir('out').toFixed(2), closing: run.toFixed(2), count: mine.length,
      by_source: [...by.entries()].map(([k, v]) => ({ direction: k.split(':')[0], source: k.split(':')[1], amount: v.toFixed(2) })),
    });
  }
  const [rounding] = await q(`SELECT ${satang('COALESCE(SUM(rounding_thb), 0)')} AS v FROM payments WHERE status = 'posted' AND pay_date BETWEEN :from AND :to`, rep);
  const summary = await finance.cashSummary(rep);
  return { accounts: out, rows, rounding_thb: n(rounding.v), exchange_fx_thb: summary.exchange_fx_thb };
}

/**
 * ลูกหนี้ / เงินลูกค้าจ่ายล่วงหน้า / เจ้าหนี้ ณ วันสิ้นงวด (G3) — จากเอกสารที่วันที่ ≤ to
 * ต่อบิล: รับรู้ (ส่ง − คืน) + มัดจำริบ − รับเงินสุทธิ (รับ/มัดจำ − คืนเงิน) > 0 = ลูกหนี้ · < 0 = เงินรับล่วงหน้า (หนี้สินของร้าน)
 * ต่อ PO (สกุลของ PO): รับสินค้า (ราคา × จำนวน + ค่าขนส่งผู้ขาย) − คืนผู้ขาย − จ่ายแล้ว · เอกสารที่ถูกยกเลิกไม่นับ
 */
async function balancesAt(rep) {
  const orders = await q(`
    SELECT o.id, o.number, o.order_date, o.status, c.code AS customer_code, c.name AS customer_name, c.phone AS customer_phone,
           SUM(x.recognized) AS recognized, SUM(x.paid) AS paid
    FROM (
      SELECT d.order_id, ROUND(SUM(di.revenue_thb) * 100) AS recognized, 0 AS paid
      FROM deliveries d JOIN delivery_items di ON di.delivery_id = d.id WHERE d.delivery_date <= :to GROUP BY d.order_id
      UNION ALL
      SELECT r.order_id, -ROUND(SUM(ri.amount_thb) * 100), 0 FROM sales_returns r JOIN sales_return_items ri ON ri.return_id = r.id WHERE r.return_date <= :to GROUP BY r.order_id
      UNION ALL
      SELECT f.order_id, ROUND(f.amount_thb * 100), 0 FROM deposit_forfeits f WHERE f.forfeit_date <= :to
      UNION ALL
      SELECT p.order_id, 0, ROUND(SUM(CASE WHEN p.type = 'refund' THEN -p.total_thb ELSE p.total_thb END) * 100)
      FROM payments p WHERE p.status = 'posted' AND p.pay_date <= :to GROUP BY p.order_id
    ) x JOIN sales_orders o ON o.id = x.order_id LEFT JOIN customers c ON c.id = o.customer_id
    GROUP BY o.id HAVING SUM(x.recognized) <> SUM(x.paid) ORDER BY o.order_date, o.id`, rep);
  const bills = orders.map((r) => ({ ...r, recognized: n(r.recognized), paid: n(r.paid), balance: n(r.recognized) - n(r.paid) }));
  const receivables = bills.filter((b) => b.balance > 0);
  const advances = bills.filter((b) => b.balance < 0).map((b) => ({ ...b, balance: -b.balance }));
  const pos = await q(`
    SELECT po.id, po.number, po.order_date, po.currency, s.code AS supplier_code, s.name AS supplier_name,
           COALESCE((SELECT SUM(g.goods_amount + g.shipping_amount + g.charge_amount) FROM goods_receipts g WHERE g.po_id = po.id AND g.receipt_date <= :to), 0) AS received,
           COALESCE((SELECT SUM(sr.amount) FROM supplier_returns sr WHERE sr.po_id = po.id AND sr.return_date <= :to), 0) AS returned,
           COALESCE((SELECT SUM(IF(sp.type = 'refund', -sp.amount, sp.amount)) FROM supplier_payments sp WHERE sp.po_id = po.id AND sp.status = 'posted' AND sp.pay_date <= :to), 0) AS paid
    FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
    WHERE po.status <> 'cancelled' ORDER BY po.order_date, po.id`, rep); // ไม่กรองวันสั่ง: ใบรับลงย้อนก่อนวันสั่งได้ ยอด 0 ถูกตัดทิ้งอยู่แล้ว
  const payables = pos.map((r) => {
    const bal = money.dec(r.received).minus(r.returned).minus(r.paid);
    return { ...r, received: money.dec(r.received).toFixed(2), returned: money.dec(r.returned).toFixed(2), paid: money.dec(r.paid).toFixed(2), balance: bal.toFixed(2) };
  }).filter((r) => money.dec(r.balance).cmp(0) !== 0);
  const payableTotals = {};
  for (const r of payables) payableTotals[r.currency] = money.dec(payableTotals[r.currency] || 0).add(r.balance).toFixed(2);
  return {
    as_of: rep.to, receivables, advances, payables, payable_totals: payableTotals,
    receivable_total: receivables.reduce((a, r) => a + r.balance, 0), advance_total: advances.reduce((a, r) => a + r.balance, 0),
  };
}

/** VAT ขาย (ตามวันบิล — G6) · ภาษีซื้อยังไม่มีในระบบ (G5) */
async function vatLedger(rep) {
  const rows = await q(`
    SELECT o.id, o.number, o.tax_invoice_no, o.order_date, o.status, c.name AS customer_name,
           ${satang('o.total_thb')} AS total, ${satang('o.vat_thb')} AS vat
    FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.status <> 'cancelled' AND o.order_date BETWEEN :from AND :to AND (o.vat_thb > 0 OR o.tax_invoice_no IS NOT NULL)
    ORDER BY o.order_date, o.id`, rep);
  return rows.map((r) => ({ ...r, total: n(r.total), vat: n(r.vat), base: n(r.total) - n(r.vat) }));
}

const sumOf = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
const sumLak = (rows, k) => rows.reduce((a, r) => a + (r[k] === null ? 0 : r[k]), 0);

async function pack(query) {
  const rep = range(query);
  const settings = await common.getSettings();
  const [profit, profitLak] = [await reports.profit(rep), await reports.profit({ ...rep, currency: 'LAK' })];
  const sales = await salesLedger(rep);
  const returns = await returnsLedger(rep);
  const forfeited = await forfeits(rep);
  const entryRows = await entries(rep);
  const purchases = await purchasesLedger(rep);
  const stock = await stockAtDate(rep);
  const cash = await cashBooks(rep);
  const balances = await balancesAt(rep);
  const voids = await reports.voids({ ...rep, limit: 50000 });
  const vat = await vatLedger(rep);

  const expenses = entryRows.filter((e) => e.kind === 'expense');
  const income = entryRows.filter((e) => e.kind === 'income');
  const totals = {
    revenue: sumOf(sales, 'revenue') - sumOf(returns, 'amount'),
    product_revenue: sumOf(sales, 'product_revenue') - sumOf(returns, 'product_amount'),
    service_revenue: sumOf(sales, 'service_revenue') - sumOf(returns, 'service_amount'),
    returns: sumOf(returns, 'amount'),
    cost: sumOf(sales, 'cost') - sumOf(returns, 'cost'),
    other_income: sumOf(income, 'amount_thb'),
    forfeited_deposits: sumOf(forfeited, 'amount'),
    expenses: sumOf(expenses, 'amount_thb'),
  };
  totals.gross_profit = totals.revenue - totals.cost;
  totals.net_profit = totals.gross_profit + totals.other_income + totals.forfeited_deposits - totals.expenses;
  // ของเสียหาย/ปรับยอด (คำถามเจ้าของข้อ 6): แสดงแยก ไม่แก้รายงานกำไรเดิม · ปรับขึ้น (+) ลดขาดทุน
  const adjust = stock.movement.find((m) => m.kind === 'adjust').value_thb;
  totals.stock_adjust_loss = -adjust;
  totals.net_after_stock_loss = totals.net_profit + adjust;

  const lak = {
    revenue: sumLak(sales, 'revenue_lak') - sumLak(returns, 'amount_lak'),
    cost: sumLak(sales, 'cost_lak') - sumLak(returns, 'cost_lak'),
    other_income: sumLak(income, 'amount_lak'),
    forfeited_deposits: sumLak(forfeited, 'amount_lak'),
    expenses: sumLak(expenses, 'amount_lak'),
  };
  lak.gross_profit = lak.revenue - lak.cost;
  lak.net_profit = lak.gross_profit + lak.other_income + lak.forfeited_deposits - lak.expenses;
  const missingLak = [...sales, ...returns, ...forfeited].filter((r) => r.rate_lak === null).length
    + entryRows.filter((e) => e.amount_lak === null).length;

  // ตรวจยอด R1–R9 (docs/ACCOUNTANT_PACK.md หัวข้อ 4)
  const saleMove = stock.movement.find((m) => m.kind === 'sale').value_thb + stock.movement.find((m) => m.kind === 'sale_return').value_thb;
  const stockMoves = stock.movement.reduce((a, m) => a + m.value_thb, 0);
  const checks = [
    { key: 'revenue', pack: totals.revenue, report: profit.revenue },
    { key: 'cost', pack: totals.cost, report: profit.cost },
    { key: 'expenses', pack: totals.expenses, report: profit.expenses },
    { key: 'other_income', pack: totals.other_income, report: profit.other_income },
    { key: 'forfeited', pack: totals.forfeited_deposits, report: profit.forfeited_deposits },
    { key: 'net_profit', pack: totals.net_profit, report: profit.net_profit },
    { key: 'stock_cost', pack: -saleMove, report: profit.cost },
    { key: 'stock_roll', pack: stock.opening_value_thb + stockMoves, report: stock.closing_value_thb },
  ];
  if (rep.to >= money.today()) {
    const now = await stockSvc.balances({});
    checks.push({ key: 'stock_now', pack: stock.closing_value_thb, report: now.reduce((a, r) => a + r.value_thb, 0) });
  }
  const accNow = (await accounts.list({ date: rep.to })).rows;
  for (const a of cash.accounts) {
    const ref = accNow.find((x) => x.id === a.id);
    if (!ref || a.not_started) continue;
    const roll = money.dec(a.opening).add(a.in_amount).minus(a.out_amount);
    checks.push({ key: 'cash', account: a.code, currency: a.currency, pack: roll.toFixed(2), report: money.dec(ref.balance).toFixed(2) });
  }
  if (rep.to >= money.today()) { // เจ้าหนี้ ณ วันนี้ ต้องเท่าหน้าเจ้าหนี้เดิม (ต่อสกุล)
    const now = (await finance.payables()).totals;
    for (const c of new Set([...Object.keys(now), ...Object.keys(balances.payable_totals)])) {
      checks.push({ key: 'payables_now', currency: c, pack: money.dec(balances.payable_totals[c] || 0).toFixed(2), report: money.dec(now[c] || 0).toFixed(2) });
    }
  }
  for (const c of checks) c.ok = String(c.pack) === String(c.report);

  return {
    ...rep, generated_at: new Date().toISOString(),
    shop: { name: settings.shop_name || null, tax_id: settings.shop_tax_id || settings.tax_id || null },
    vat_enabled: settings.vat_enabled, vat_rate: settings.vat_rate,
    summary: { totals, lak, lak_report: { revenue: profitLak.revenue, cost: profitLak.cost, expenses: profitLak.expenses, other_income: profitLak.other_income, forfeited_deposits: profitLak.forfeited_deposits, net_profit: profitLak.net_profit }, missing_lak: missingLak, entries: profit.entries, by_currency: profit.by_currency },
    checks, all_ok: checks.every((c) => c.ok),
    sales, returns, forfeits: forfeited, entries: entryRows, purchases, stock, cash, balances,
    voids: { rows: voids.rows, total: voids.total }, vat,
  };
}

module.exports = { pack, stockAtDate, balancesAt };
