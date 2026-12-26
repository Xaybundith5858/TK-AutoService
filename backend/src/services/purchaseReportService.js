'use strict';
/**
 * Dashboard + รายงานจัดซื้อ (P5) — อ่านอย่างเดียว ไม่เขียนข้อมูล
 * เงิน: ยอดสกุลเอกสารเป็นสตริงทศนิยม (เหมือน PO) · ≈ THB เป็นสตางค์จำนวนเต็ม แปลงด้วยเรตที่บันทึกใน PO/ใบรับ/การจ่าย
 *   USD = บาทต่อ 1 ดอลลาร์ (×), LAK = กีบต่อ 1 บาท (÷) — กฎ E1–E13
 * withMoney = false (ไม่มีสิทธิ์ดูต้นทุน) → ไม่ส่งตัวเลขเงินเลย เหลือจำนวน/วันที่
 */
const { sequelize } = require('../models');
const { bad } = require('../utils/errors');
const money = require('../utils/money');

const SELECT = { type: sequelize.QueryTypes.SELECT };
const n = (v) => Number(v || 0);
const OPEN = "p.status IN ('ordered', 'partial')";
// แปลงยอดสกุลเอกสาร → สตางค์ THB (ปัดต่อแถว)
const THB = (amt, c = 'p.currency', r = 'p.exchange_rate') => `ROUND(CASE ${c} WHEN 'USD' THEN (${amt}) * ${r} * 100 WHEN 'LAK' THEN (${amt}) / NULLIF(${r}, 0) * 100 ELSE (${amt}) * 100 END)`;
// มูลค่าที่ยังค้างรับของบรรทัด (หลังส่วนลด + VAT) · ไม่มีราคา = NULL
const LEFT_VALUE = '(COALESCE(i.line_total, i.unit_price * i.qty) * (i.qty - i.received_qty - i.closed_qty) / i.qty)';

function range(query, days) {
  const to = query.to ? money.dateOnly(query.to, 'to') : money.today();
  let from;
  if (query.from) from = money.dateOnly(query.from, 'from');
  else if (days) { const d = new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - days); from = d.toISOString().slice(0, 10); } else from = `${to.slice(0, 8)}01`;
  if (from > to) throw bad('INVALID_DATE', 'from is after to');
  return { from, to };
}
const optId = (v, f) => (v ? money.int(v, f, 1) : null);
const like = (q) => (q ? `%${String(q).trim().slice(0, 100)}%` : null);

/** PO ค้างรับ ระดับบรรทัด: ค้าง = สั่ง − รับ − ปิด · เลยกำหนด = วันที่คาดว่าได้รับ < วันนี้ */
async function poOutstanding(query, withMoney) {
  const rep = { today: money.today(), sid: optId(query.supplier_id, 'supplier_id'), q: like(query.q) };
  const rows = await sequelize.query(`
    SELECT i.id, p.id AS po_id, p.number AS po_no, p.order_date, p.expected_date, p.status, p.currency, s.id AS supplier_id, s.name AS supplier_name,
           COALESCE(i.sku, pr.sku) AS sku, COALESCE(i.name, pr.name) AS name, i.purchase_unit, i.qty, i.received_qty, i.closed_qty,
           (i.qty - i.received_qty - i.closed_qty) AS left_qty, (i.unit_price IS NULL) AS unpriced,
           DATEDIFF(:today, p.order_date) AS days_open, CASE WHEN p.expected_date IS NULL THEN NULL ELSE DATEDIFF(:today, p.expected_date) END AS days_late
           ${withMoney ? `, ROUND(${LEFT_VALUE}, 2) AS left_amount, ${THB(LEFT_VALUE)} AS left_thb` : ''}
    FROM purchase_order_items i JOIN purchase_orders p ON p.id = i.po_id JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN products pr ON pr.id = i.product_id
    WHERE ${OPEN} AND i.qty > i.received_qty + i.closed_qty
      ${rep.sid ? 'AND s.id = :sid' : ''} ${rep.q ? 'AND (p.number LIKE :q OR s.name LIKE :q OR i.name LIKE :q OR i.sku LIKE :q OR pr.name LIKE :q OR pr.sku LIKE :q)' : ''}
    ORDER BY (p.expected_date IS NULL), p.expected_date, p.id, i.id LIMIT 2000`, { replacements: rep, ...SELECT });
  const out = rows.map((r) => ({
    ...r, qty: n(r.qty), received_qty: n(r.received_qty), closed_qty: n(r.closed_qty), left_qty: n(r.left_qty), unpriced: !!n(r.unpriced),
    days_open: n(r.days_open), days_late: r.days_late === null ? null : n(r.days_late), overdue: r.days_late !== null && n(r.days_late) > 0,
    ...(withMoney ? { left_thb: r.left_thb === null ? null : n(r.left_thb) } : {}),
  }));
  const pos = new Set(out.map((r) => r.po_id));
  const late = new Set(out.filter((r) => r.overdue).map((r) => r.po_id));
  const total = {
    lines: out.length, pos: pos.size, left_qty: out.reduce((a, r) => a + r.left_qty, 0), overdue_pos: late.size,
    overdue_lines: out.filter((r) => r.overdue).length, unpriced_lines: out.filter((r) => r.unpriced).length,
    ...(withMoney ? { left_thb: out.reduce((a, r) => a + (r.left_thb || 0), 0) } : {}),
  };
  return { as_of: rep.today, rows: out, total };
}

/** ใบรับสินค้าในช่วงวันที่: จำนวน, มูลค่าสินค้า + ค่าใช้จ่ายที่กระจาย (THB), ของเสีย/ปฏิเสธ (P4), ไฟล์แนบ */
async function goodsReceipts(query, withMoney) {
  const rep = { ...range(query), sid: optId(query.supplier_id, 'supplier_id') };
  const rows = await sequelize.query(`
    SELECT g.id, g.number, g.receipt_date, p.id AS po_id, p.number AS po_no, p.currency, s.id AS supplier_id, s.name AS supplier_name,
           w.name AS warehouse_name, u.full_name AS user_name, (g.attachment_url IS NOT NULL) AS has_file, g.attachment_url,
           COALESCE(gi.line_count, 0) AS line_count, COALESCE(gi.qty, 0) AS qty, COALESCE(iss.damaged, 0) AS damaged, COALESCE(iss.rejected, 0) AS rejected
           ${withMoney ? ', COALESCE(gi.goods, 0) AS goods_thb, COALESCE(gi.landed, 0) AS landed_thb' : ''}
    FROM goods_receipts g JOIN purchase_orders p ON p.id = g.po_id JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN warehouses w ON w.id = g.warehouse_id LEFT JOIN users u ON u.id = g.user_id
    LEFT JOIN (SELECT receipt_id, COUNT(*) AS line_count, SUM(qty) AS qty, ROUND(SUM(goods_thb) * 100) AS goods, ROUND(SUM(landed_thb) * 100) AS landed FROM goods_receipt_items GROUP BY receipt_id) gi ON gi.receipt_id = g.id
    LEFT JOIN (SELECT receipt_id, SUM(damaged_qty) AS damaged, SUM(rejected_qty) AS rejected FROM goods_receipt_issues GROUP BY receipt_id) iss ON iss.receipt_id = g.id
    WHERE g.receipt_date BETWEEN :from AND :to ${rep.sid ? 'AND s.id = :sid' : ''}
    ORDER BY g.receipt_date DESC, g.id DESC LIMIT 2000`, { replacements: rep, ...SELECT });
  const issues = await sequelize.query(`
    SELECT x.id, g.id AS receipt_id, g.number AS receipt_no, g.receipt_date, p.id AS po_id, p.number AS po_no, s.name AS supplier_name,
           pr.sku, pr.name, x.damaged_qty, x.rejected_qty, x.note
    FROM goods_receipt_issues x JOIN goods_receipts g ON g.id = x.receipt_id JOIN purchase_orders p ON p.id = g.po_id
    JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN products pr ON pr.id = x.product_id
    WHERE g.receipt_date BETWEEN :from AND :to ${rep.sid ? 'AND s.id = :sid' : ''}
    ORDER BY g.receipt_date DESC, x.id DESC LIMIT 1000`, { replacements: rep, ...SELECT });
  const out = rows.map((r) => ({
    ...r, line_count: n(r.line_count), qty: n(r.qty), damaged: n(r.damaged), rejected: n(r.rejected), has_file: !!n(r.has_file),
    ...(withMoney ? { goods_thb: n(r.goods_thb), landed_thb: n(r.landed_thb) } : {}),
  }));
  const total = {
    receipts: out.length, qty: out.reduce((a, r) => a + r.qty, 0), damaged: out.reduce((a, r) => a + r.damaged, 0), rejected: out.reduce((a, r) => a + r.rejected, 0),
    with_issues: out.filter((r) => r.damaged + r.rejected > 0).length, without_file: out.filter((r) => !r.has_file).length,
    ...(withMoney ? { goods_thb: out.reduce((a, r) => a + r.goods_thb, 0), landed_thb: out.reduce((a, r) => a + r.landed_thb, 0) } : {}),
  };
  return { from: rep.from, to: rep.to, rows: out, issues: issues.map((x) => ({ ...x, damaged_qty: n(x.damaged_qty), rejected_qty: n(x.rejected_qty) })), total };
}

/** จ่าย supplier + รับเงินคืน ในช่วงวันที่ (ไม่นับที่ยกเลิก — แสดงจำนวนที่ยกเลิกแยก) */
async function supplierPayments(query) {
  const rep = { ...range(query), sid: optId(query.supplier_id, 'supplier_id') };
  const rows = await sequelize.query(`
    SELECT sp.id, sp.number, sp.pay_date, sp.type, sp.method, sp.currency, sp.amount, ROUND(sp.amount_thb * 100) AS amount_thb, sp.note,
           s.id AS supplier_id, s.name AS supplier_name, p.id AS po_id, p.number AS po_no, u.full_name AS user_name
    FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id LEFT JOIN purchase_orders p ON p.id = sp.po_id LEFT JOIN users u ON u.id = sp.user_id
    WHERE sp.status = 'posted' AND sp.pay_date BETWEEN :from AND :to ${rep.sid ? 'AND s.id = :sid' : ''}
    ORDER BY sp.pay_date DESC, sp.id DESC LIMIT 2000`, { replacements: rep, ...SELECT });
  const [voided] = await sequelize.query(`SELECT COUNT(*) AS c FROM supplier_payments WHERE status = 'void' AND pay_date BETWEEN :from AND :to ${rep.sid ? 'AND supplier_id = :sid' : ''}`, { replacements: rep, ...SELECT });
  const out = rows.map((r) => ({ ...r, amount_thb: n(r.amount_thb) }));
  // ต่อสกุล: สตริงทศนิยม รวมด้วย Decimal (ไม่ใช้ float)
  const byCur = new Map();
  for (const r of out) {
    const x = byCur.get(r.currency) || byCur.set(r.currency, { currency: r.currency, paid: money.dec(0), refunded: money.dec(0), count: 0 }).get(r.currency);
    if (r.type === 'refund') x.refunded = x.refunded.add(r.amount); else x.paid = x.paid.add(r.amount);
    x.count += 1;
  }
  const paidThb = out.filter((r) => r.type !== 'refund').reduce((a, r) => a + r.amount_thb, 0);
  const refundThb = out.filter((r) => r.type === 'refund').reduce((a, r) => a + r.amount_thb, 0);
  return {
    from: rep.from, to: rep.to, rows: out,
    by_currency: [...byCur.values()].map((x) => ({ currency: x.currency, count: x.count, paid: x.paid.toFixed(2), refunded: x.refunded.toFixed(2), net: x.paid.minus(x.refunded).toFixed(2) })),
    total: { count: out.length, paid_thb: paidThb, refunded_thb: refundThb, net_thb: paidThb - refundThb, voided: n(voided.c) },
  };
}

/**
 * เจ้าหนี้ supplier ณ วันนี้ ต่อ PO: ยอดคงเหลือ = มูลค่าที่รับ (หักคืนแล้ว) − จ่ายแล้ว — สูตรเดียวกับหน้า PO
 * > 0 ค้างจ่าย · < 0 และ PO ยังเปิด = จ่ายล่วงหน้า · < 0 และรับแล้ว/ปิด = supplier ต้องคืนเงิน (C47)
 */
async function payables(query) {
  const rep = { today: money.today(), sid: optId(query.supplier_id, 'supplier_id') };
  const pos = await sequelize.query(`
    SELECT p.id AS po_id, p.number AS po_no, p.order_date, p.status, p.currency, p.total_amount, p.received_amount, p.paid_amount,
           (p.received_amount - p.paid_amount) AS balance, ${THB('(p.received_amount - p.paid_amount)')} AS balance_thb,
           s.id AS supplier_id, s.code AS supplier_code, s.name AS supplier_name,
           (SELECT MIN(g.receipt_date) FROM goods_receipts g WHERE g.po_id = p.id) AS first_receipt
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.status <> 'cancelled' AND p.received_amount <> p.paid_amount ${rep.sid ? 'AND s.id = :sid' : ''}
    ORDER BY s.name, p.order_date, p.id`, { replacements: rep, ...SELECT });
  const kindOf = (r) => (Number(r.balance) > 0 ? 'payable' : ['ordered', 'partial'].includes(r.status) ? 'prepaid' : 'refund_due');
  const list = pos.map((r) => {
    const days = r.first_receipt ? Math.round((Date.parse(`${rep.today}T00:00:00Z`) - Date.parse(`${String(r.first_receipt).slice(0, 10)}T00:00:00Z`)) / 86400000) : null;
    return { ...r, balance_thb: n(r.balance_thb), kind: kindOf(r), days_since_receipt: days };
  });
  const map = new Map();
  for (const r of list) {
    const k = `${r.supplier_id}|${r.currency}`;
    const x = map.get(k) || map.set(k, { supplier_id: r.supplier_id, supplier_code: r.supplier_code, supplier_name: r.supplier_name, currency: r.currency, pos: 0,
      payable: money.dec(0), prepaid: money.dec(0), refund_due: money.dec(0), payable_thb: 0, prepaid_thb: 0, refund_due_thb: 0, oldest_days: null }).get(k);
    x.pos += 1;
    const abs = money.dec(r.balance).abs();
    x[r.kind] = x[r.kind].add(abs);
    x[`${r.kind}_thb`] += Math.abs(r.balance_thb);
    if (r.kind === 'payable' && r.days_since_receipt !== null) x.oldest_days = Math.max(x.oldest_days ?? 0, r.days_since_receipt);
  }
  const rows = [...map.values()].map((x) => ({ ...x, payable: x.payable.toFixed(2), prepaid: x.prepaid.toFixed(2), refund_due: x.refund_due.toFixed(2) }))
    .sort((a, b) => b.payable_thb - a.payable_thb || a.supplier_name.localeCompare(b.supplier_name));
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  return {
    as_of: rep.today, rows, pos: list,
    total: { suppliers: new Set(rows.filter((r) => r.payable_thb > 0).map((r) => r.supplier_id)).size, payable_thb: sum('payable_thb'), prepaid_thb: sum('prepaid_thb'), refund_due_thb: sum('refund_due_thb') },
  };
}

/**
 * เทียบราคาซื้อระหว่าง supplier ต่อสินค้า จากใบรับจริงในช่วงวันที่ (ค่าเริ่มต้นย้อนหลัง 365 วัน)
 * ต้นทุนต่อหน่วย stock (THB สตางค์) รวมค่าใช้จ่ายที่กระจายแล้ว · ล่าสุด / ต่ำสุด / เฉลี่ยถ่วงจำนวน · ป้ายถูกสุดดูจากราคาล่าสุด (ไม่เลือกให้ D47)
 * multi = 1 (ค่าเริ่มต้น) แสดงเฉพาะสินค้าที่ซื้อจาก ≥ 2 supplier
 */
async function supplierCompare(query) {
  const rep = { ...range(query, 365), q: like(query.q) };
  const multi = query.multi !== '0';
  const withQuotes = query.quotes !== '0';
  const rows = await sequelize.query(`
    SELECT gi.product_id, pr.sku, pr.name, pr.unit, s.id AS supplier_id, s.name AS supplier_name,
           COUNT(*) AS receipts, SUM(gi.stock_qty) AS qty, MAX(g.receipt_date) AS last_date,
           ROUND(MIN(gi.unit_cost_thb) * 100) AS min_cost, ROUND(SUM(gi.unit_cost_thb * gi.stock_qty) / NULLIF(SUM(gi.stock_qty), 0) * 100) AS avg_cost,
           (SELECT ROUND(gi2.unit_cost_thb * 100) FROM goods_receipt_items gi2 JOIN goods_receipts g2 ON g2.id = gi2.receipt_id JOIN purchase_orders p2 ON p2.id = g2.po_id
             WHERE gi2.product_id = gi.product_id AND p2.supplier_id = s.id AND g2.receipt_date BETWEEN :from AND :to
             ORDER BY g2.receipt_date DESC, gi2.id DESC LIMIT 1) AS last_cost
    FROM goods_receipt_items gi JOIN goods_receipts g ON g.id = gi.receipt_id JOIN purchase_orders p ON p.id = g.po_id
    JOIN suppliers s ON s.id = p.supplier_id JOIN products pr ON pr.id = gi.product_id
    WHERE g.receipt_date BETWEEN :from AND :to ${rep.q ? 'AND (pr.sku LIKE :q OR pr.name LIKE :q OR pr.mpn LIKE :q OR s.name LIKE :q)' : ''}
    GROUP BY gi.product_id, s.id ORDER BY pr.name, last_cost LIMIT 3000`, { replacements: rep, ...SELECT });
  const byProduct = new Map();
  for (const r of rows) {
    const x = byProduct.get(r.product_id) || byProduct.set(r.product_id, { product_id: r.product_id, sku: r.sku, name: r.name, unit: r.unit, suppliers: [] }).get(r.product_id);
    x.suppliers.push({ supplier_id: r.supplier_id, supplier_name: r.supplier_name, receipts: n(r.receipts), qty: n(r.qty), last_date: r.last_date, last_cost: n(r.last_cost), min_cost: n(r.min_cost), avg_cost: n(r.avg_cost) });
  }
  // C57: ใบเสนอราคาที่ยังไม่ได้ซื้อ (ใบใช้งาน, วันที่ใบเสนออยู่ในช่วง, บรรทัดมีราคา, ยังไม่อยู่ใน PO ที่ไม่ยกเลิก) — ล่าสุดต่อสินค้า+supplier
  // ต่อหน่วย stock = ยอดบรรทัดหลังส่วนลด+VAT ÷ จำนวน ÷ ตัวคูณหน่วยซื้อของ supplier · ไม่รวมค่าขนส่ง · ≈ บาทด้วยเรตร้านวันนี้ (C50) · ไม่ใช้ตัดสินป้าย "ຖືກສຸດ"
  const quotes = withQuotes ? await sequelize.query(`
    SELECT qi.id, qi.product_id, pr.sku, pr.name, pr.unit, s.id AS supplier_id, s.name AS supplier_name, q.id AS quote_id, q.rfq_id, r.number AS rfq_no,
           q.quote_date, q.valid_until, q.currency, COALESCE(st.conversion_factor, 1) AS factor,
           (qi.unit_price * qi.qty - qi.discount_amount) * (1 + qi.tax_rate / 100) / qi.qty AS unit_net
    FROM supplier_quote_items qi JOIN supplier_quotes q ON q.id = qi.quote_id JOIN rfqs r ON r.id = q.rfq_id
    JOIN suppliers s ON s.id = q.supplier_id JOIN products pr ON pr.id = qi.product_id
    LEFT JOIN supplier_variant_settings st ON st.supplier_id = q.supplier_id AND st.variant_id = qi.product_id
    WHERE q.status = 'active' AND r.status <> 'cancelled' AND qi.unit_price IS NOT NULL AND q.quote_date BETWEEN :from AND :to
      AND NOT EXISTS (SELECT 1 FROM purchase_order_items pi JOIN purchase_orders po ON po.id = pi.po_id WHERE pi.quote_item_id = qi.id AND po.status <> 'cancelled')
      ${rep.q ? 'AND (pr.sku LIKE :q OR pr.name LIKE :q OR pr.mpn LIKE :q OR s.name LIKE :q)' : ''}
    ORDER BY q.quote_date DESC, qi.id DESC LIMIT 3000`, { replacements: rep, ...SELECT }) : [];
  const rates = { THB: '1' };
  for (const c of new Set(quotes.map((x) => x.currency))) {
    if (rates[c] !== undefined) continue;
    try { rates[c] = await require('./commonService').shopRate(c, money.today()); } catch { rates[c] = null; }
  }
  const today = money.today();
  const seenQ = new Set();
  for (const x of quotes) {
    const key = `${x.product_id}-${x.supplier_id}`;
    if (seenQ.has(key)) continue; // ล่าสุดเท่านั้น
    seenQ.add(key);
    const p = byProduct.get(x.product_id) || byProduct.set(x.product_id, { product_id: x.product_id, sku: x.sku, name: x.name, unit: x.unit, suppliers: [] }).get(x.product_id);
    const perStock = money.dec(x.unit_net).div(n(x.factor) || 1);
    (p.quotes ||= []).push({
      quote_id: x.quote_id, rfq_id: x.rfq_id, rfq_no: x.rfq_no, supplier_id: x.supplier_id, supplier_name: x.supplier_name,
      quote_date: x.quote_date, valid_until: x.valid_until, expired: !!(x.valid_until && x.valid_until < today), currency: x.currency,
      unit_net: perStock.toDecimalPlaces(2, 4).toFixed(2), unit_cost: rates[x.currency] == null ? null : money.toBase(perStock, x.currency, rates[x.currency]),
    });
  }
  const sources = (p) => new Set([...p.suppliers.map((s) => s.supplier_id), ...(p.quotes || []).map((q) => q.supplier_id)]).size;
  const products = [...byProduct.values()].filter((p) => !multi || sources(p) > 1).map((p) => {
    const costs = p.suppliers.map((s) => s.last_cost);
    const low = costs.length ? Math.min(...costs) : null;
    const high = costs.length ? Math.max(...costs) : null;
    const vs = (c) => (low > 0 && c != null ? Math.round(((c - low) * 10000) / low) : null);
    return {
      ...p, low_cost: low, spread_bp: low > 0 ? Math.round(((high - low) * 10000) / low) : null,
      suppliers: p.suppliers.sort((a, b) => a.last_cost - b.last_cost).map((s) => ({ ...s, lowest: s.last_cost === low, diff_bp: vs(s.last_cost) })),
      quotes: (p.quotes || []).sort((a, b) => (a.unit_cost ?? Infinity) - (b.unit_cost ?? Infinity)).map((q) => ({ ...q, diff_bp: vs(q.unit_cost) })),
    };
  });
  return {
    from: rep.from, to: rep.to, multi, quotes: withQuotes, products,
    total: { products: products.length, compared: products.filter((p) => sources(p) > 1).length, quotes: products.reduce((a, p) => a + p.quotes.length, 0) },
  };
}

/** Dashboard จัดซื้อ (หน้าใบสั่งซื้อ แท็บภาพรวม) */
async function dashboard(can) {
  const withMoney = can('cost.view');
  const today = money.today();
  const monthFrom = `${today.slice(0, 8)}01`;
  const soon = new Date(`${today}T00:00:00Z`); soon.setUTCDate(soon.getUTCDate() + 7);
  const rep = { today, monthFrom, soon: soon.toISOString().slice(0, 10) };
  const [open] = await sequelize.query(`
    SELECT COUNT(*) AS pos, SUM(p.expected_date < :today) AS overdue, SUM(p.expected_date BETWEEN :today AND :soon) AS due_soon,
           SUM(EXISTS (SELECT 1 FROM purchase_order_items i WHERE i.po_id = p.id AND i.unit_price IS NULL)) AS unpriced, SUM(p.status = 'partial') AS partial
    FROM purchase_orders p WHERE ${OPEN}`, { replacements: rep, ...SELECT });
  const [rfq] = await sequelize.query("SELECT COUNT(*) AS c FROM rfqs WHERE status = 'open'", SELECT);
  const [month] = await sequelize.query(`
    SELECT COUNT(DISTINCT g.id) AS receipts, (SELECT COALESCE(SUM(damaged_qty + rejected_qty), 0) FROM goods_receipt_issues x JOIN goods_receipts g2 ON g2.id = x.receipt_id WHERE g2.receipt_date BETWEEN :monthFrom AND :today) AS issue_qty
    FROM goods_receipts g WHERE g.receipt_date BETWEEN :monthFrom AND :today`, { replacements: rep, ...SELECT });
  const sug = await require('./purchaseSuggestService').suggestions({});
  const overdue = await sequelize.query(`
    SELECT p.id AS po_id, p.number AS po_no, p.expected_date, p.status, s.name AS supplier_name, DATEDIFF(:today, p.expected_date) AS days_late,
           SUM(i.qty - i.received_qty - i.closed_qty) AS left_qty
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id JOIN purchase_order_items i ON i.po_id = p.id
    WHERE ${OPEN} AND p.expected_date < :today GROUP BY p.id ORDER BY p.expected_date, p.id LIMIT 8`, { replacements: rep, ...SELECT });
  const issues = await sequelize.query(`
    SELECT x.id, g.receipt_date, g.number AS receipt_no, p.id AS po_id, s.name AS supplier_name, pr.name, x.damaged_qty, x.rejected_qty, x.note
    FROM goods_receipt_issues x JOIN goods_receipts g ON g.id = x.receipt_id JOIN purchase_orders p ON p.id = g.po_id
    JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN products pr ON pr.id = x.product_id
    ORDER BY g.receipt_date DESC, x.id DESC LIMIT 5`, SELECT);
  const out = {
    date: today,
    open: { pos: n(open.pos), partial: n(open.partial), overdue: n(open.overdue), due_soon: n(open.due_soon), unpriced: n(open.unpriced) },
    rfq_open: n(rfq.c), suggestions: sug.rows.length, suggestions_customer: sug.rows.filter((r) => r.reason === 'customer').length,
    month: { from: monthFrom, receipts: n(month.receipts), issue_qty: n(month.issue_qty) },
    overdue: overdue.map((r) => ({ ...r, days_late: n(r.days_late), left_qty: n(r.left_qty) })),
    issues: issues.map((x) => ({ ...x, damaged_qty: n(x.damaged_qty), rejected_qty: n(x.rejected_qty) })),
  };
  if (withMoney) {
    const outst = await poOutstanding({}, true);
    const pay = await payables({});
    const [m] = await sequelize.query(`
      SELECT (SELECT ROUND(COALESCE(SUM(gi.goods_thb + gi.landed_thb), 0) * 100) FROM goods_receipt_items gi JOIN goods_receipts g ON g.id = gi.receipt_id WHERE g.receipt_date BETWEEN :monthFrom AND :today) AS received_thb,
             (SELECT ROUND(COALESCE(SUM(CASE type WHEN 'refund' THEN -amount_thb ELSE amount_thb END), 0) * 100) FROM supplier_payments WHERE status = 'posted' AND pay_date BETWEEN :monthFrom AND :today) AS paid_thb`, { replacements: rep, ...SELECT });
    const trendFrom = new Date(`${monthFrom}T00:00:00Z`); trendFrom.setUTCMonth(trendFrom.getUTCMonth() - 5);
    const trend = await sequelize.query(`
      SELECT DATE_FORMAT(g.receipt_date, '%Y-%m') AS period, ROUND(SUM(gi.goods_thb + gi.landed_thb) * 100) AS received_thb
      FROM goods_receipt_items gi JOIN goods_receipts g ON g.id = gi.receipt_id
      WHERE g.receipt_date BETWEEN :from AND :today GROUP BY period ORDER BY period`, { replacements: { ...rep, from: trendFrom.toISOString().slice(0, 10) }, ...SELECT });
    const months = [];
    for (let k = 5; k >= 0; k -= 1) { const d = new Date(`${monthFrom}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - k); months.push(d.toISOString().slice(0, 7)); }
    out.money = {
      outstanding_thb: outst.total.left_thb, payable_thb: pay.total.payable_thb, prepaid_thb: pay.total.prepaid_thb, refund_due_thb: pay.total.refund_due_thb,
      month_received_thb: n(m.received_thb), month_paid_thb: n(m.paid_thb),
      trend: months.map((p) => ({ period: p, received_thb: n(trend.find((x) => x.period === p)?.received_thb) })),
      top_payables: pay.rows.filter((r) => r.payable_thb > 0).slice(0, 5).map((r) => ({ supplier_id: r.supplier_id, supplier_name: r.supplier_name, currency: r.currency, payable: r.payable, payable_thb: r.payable_thb, oldest_days: r.oldest_days })),
    };
  }
  return out;
}

module.exports = { poOutstanding, goodsReceipts, supplierPayments, payables, supplierCompare, dashboard };
