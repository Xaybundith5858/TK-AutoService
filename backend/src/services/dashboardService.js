// Dashboard ผู้บริหาร: ตัวเลขทุกตัวมาจากข้อมูลจริง ส่งเฉพาะส่วนที่ผู้ใช้มีสิทธิ์ (ส่วนที่ไม่มีสิทธิ์ไม่มี key ใน response)
// - ยอดขาย/กำไร: ตามวันส่งของ หักคืนตามวันคืน (กฎ C7) จาก reportService.sales · LAK แปลงด้วยเรตของเอกสารแต่ละใบ (กฎ E7)
// - เงินที่รับ: จาก payment_lines ยอดจริงแยกสกุล + ยอดเทียบบาทที่บันทึกตอนรับ (ไม่แปลงใหม่ ไม่บวกข้ามสกุล)
// - ทุกยอดเงินบาทเป็นสตางค์จำนวนเต็ม (กฎ E1)
const { sequelize } = require('../models');
const { bad } = require('../utils/errors');
const money = require('../utils/money');
const reports = require('./reportService');
const finance = require('./financeService');
const accounts = require('./accountService');
const stock = require('./stockService');

const SELECT = { type: sequelize.QueryTypes.SELECT };
const n = (v) => Number(v || 0);
const DAY = 86400000;
const addDays = (d, k) => new Date(Date.parse(`${d}T00:00:00Z`) + k * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY) + 1;

function period(query) {
  const to = query.to ? money.dateOnly(query.to, 'to') : money.today();
  const from = query.from ? money.dateOnly(query.from, 'from') : `${to.slice(0, 8)}01`;
  if (from > to) throw bad('INVALID_DATE', 'from is after to');
  const days = daysBetween(from, to);
  if (days > 732) throw bad('INVALID_DATE', 'range must be 2 years or less');
  const prevTo = addDays(from, -1);
  const group = ['day', 'week', 'month'].includes(query.group) ? query.group : (days <= 62 ? 'day' : days <= 190 ? 'week' : 'month');
  return { from, to, days, prev_from: addDays(prevTo, -(days - 1)), prev_to: prevTo, group };
}

/** เงินที่รับ/คืน ตามช่องทางและสกุล (ยอดจริง + ยอดเทียบบาทที่บันทึกตอนรับ) — เงินทอนเป็นบรรทัดติดลบ ยอดจึงเป็นเงินที่เข้าลิ้นชัก/บัญชีจริง */
async function paymentsBy(from, to) {
  const rows = await sequelize.query(`
    SELECT CASE WHEN p.type = 'refund' THEN 'refund' ELSE 'received' END AS kind, IF(l.method = 'qr', 'transfer', l.method) AS method, l.currency,
           SUM(l.amount) AS amount, ROUND(SUM(l.amount_thb) * 100) AS amount_thb, COUNT(DISTINCT p.id) AS docs
    FROM payment_lines l JOIN payments p ON p.id = l.payment_id
    WHERE p.status = 'posted' AND p.pay_date BETWEEN :from AND :to
    GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, { replacements: { from, to }, ...SELECT });
  const list = rows.map((r) => ({ kind: r.kind, method: r.method, currency: r.currency, amount: money.dec(r.amount || 0).toFixed(2), amount_thb: n(r.amount_thb) }));
  const received = list.filter((r) => r.kind === 'received');
  const refunds = list.filter((r) => r.kind === 'refund');
  const [cnt] = await sequelize.query(`SELECT COUNT(*) AS c FROM payments WHERE status = 'posted' AND type <> 'refund' AND pay_date BETWEEN :from AND :to`, { replacements: { from, to }, ...SELECT });
  const sumBy = (arr, key) => {
    const m = new Map();
    for (const r of arr) {
      const x = m.get(r[key]) || { [key]: r[key], amount_thb: 0, ...(key === 'currency' ? { amount: money.dec(0) } : {}) };
      x.amount_thb += r.amount_thb;
      if (key === 'currency') x.amount = x.amount.add(r.amount);
      m.set(r[key], x);
    }
    return [...m.values()].map((x) => (x.amount ? { ...x, amount: x.amount.toFixed(2) } : x));
  };
  return {
    total_thb: received.reduce((a, r) => a + r.amount_thb, 0), count: n(cnt.c),
    by_method: sumBy(received, 'method'), by_currency: sumBy(received, 'currency'), lines: received,
    refunds_thb: -refunds.reduce((a, r) => a + r.amount_thb, 0), refunds: refunds.map((r) => ({ ...r, amount: money.dec(r.amount).neg().toFixed(2), amount_thb: -r.amount_thb })),
  };
}

/** หมวดสินค้าขายดี (สุทธิหลังหักคืน) + บริการรวมเป็นหนึ่งแถว */
async function topCategories(from, to, withCost) {
  const rows = await sequelize.query(`
    SELECT x.category_id, c.name, c.name_th, c.name_en, SUM(x.qty) AS qty, SUM(x.revenue) AS revenue, SUM(x.cost) AS cost
    FROM (
      SELECT p.category_id, di.qty, di.revenue_thb * 100 AS revenue, di.cost_thb * 100 AS cost
      FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id JOIN products p ON p.id = di.product_id
      WHERE di.item_type = 'product' AND d.delivery_date BETWEEN :from AND :to
      UNION ALL
      SELECT p.category_id, -ri.qty, -ri.amount_thb * 100, -ri.cost_thb * 100
      FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id JOIN products p ON p.id = ri.product_id
      WHERE r.return_date BETWEEN :from AND :to
    ) x LEFT JOIN categories c ON c.id = x.category_id
    GROUP BY x.category_id HAVING revenue > 0 ORDER BY revenue DESC LIMIT 6`, { replacements: { from, to }, ...SELECT });
  return rows.map((r) => ({
    category_id: r.category_id, name: r.name, name_th: r.name_th, name_en: r.name_en, qty: n(r.qty), revenue: Math.round(n(r.revenue)),
    ...(withCost ? { gross_profit: Math.round(n(r.revenue) - n(r.cost)) } : {}),
  }));
}

async function recent(can) {
  const out = {};
  if (can('sales.view')) {
    out.orders = (await sequelize.query(`
      SELECT o.id, o.number, o.order_date, o.status, o.payment_term, o.total_thb * 100 AS total_thb, o.paid_thb * 100 AS paid_thb, o.returned_thb * 100 AS returned_thb,
             c.name AS customer_name, o.created_at
      FROM sales_orders o LEFT JOIN customers c ON c.id = o.customer_id ORDER BY o.id DESC LIMIT 8`, SELECT))
      .map((r) => ({ ...r, total_thb: Math.round(n(r.total_thb)), paid_thb: Math.round(n(r.paid_thb)), returned_thb: Math.round(n(r.returned_thb)) }));
    out.returns = (await sequelize.query(`
      SELECT r.id, r.number, r.return_date, r.total_thb * 100 AS total_thb, r.refund_thb * 100 AS refund_thb, o.id AS order_id, o.number AS order_number, r.created_at
      FROM sales_returns r JOIN sales_orders o ON o.id = r.order_id ORDER BY r.id DESC LIMIT 5`, SELECT))
      .map((r) => ({ ...r, total_thb: Math.round(n(r.total_thb)), refund_thb: Math.round(n(r.refund_thb)) }));
  }
  if (can('sales.view', 'finance.view')) {
    const pays = await sequelize.query(`
      SELECT p.id, p.number, p.type, p.pay_date, p.status, p.total_thb * 100 AS total_thb, o.id AS order_id, o.number AS order_number, c.name AS customer_name, p.created_at
      FROM payments p JOIN sales_orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = p.customer_id ORDER BY p.id DESC LIMIT 8`, SELECT);
    const ids = pays.map((p) => p.id);
    const lines = ids.length ? await sequelize.query(
      'SELECT payment_id, method, currency, amount FROM payment_lines WHERE payment_id IN (:ids) AND amount > 0 ORDER BY id', { replacements: { ids }, ...SELECT },
    ) : [];
    out.payments = pays.map((p) => ({
      ...p, total_thb: Math.round(n(p.total_thb)),
      lines: lines.filter((l) => l.payment_id === p.id).map((l) => ({ method: l.method, currency: l.currency, amount: money.dec(l.amount).toFixed(2) })),
    }));
  }
  if (can('stock.view')) {
    out.stock = await sequelize.query(`
      SELECT m.id, m.type, m.qty, m.ref_type, m.ref_id, m.ref_no, m.created_at, p.id AS product_id, p.sku, p.name AS product_name, p.unit
      FROM stock_movements m JOIN products p ON p.id = m.product_id
      WHERE m.type <> 'sale' ORDER BY m.id DESC LIMIT 8`, SELECT);
  }
  return out;
}

/**
 * งานซ่อมบน Dashboard (ข้อ 11, เจ้าของอนุมัติ 2026-11-28) — อ่านอย่างเดียว
 * steps: รถในร้านแยกตามขั้น (นับเหมือนกระดาน) · overdue: เลยเวลานัดส่งและยังไม่เสร็จ
 * ready_unpaid: ปิดบิลแล้ว รอรับรถ ยอดค้าง > 0 (เฉพาะคนดูยอดขายได้)
 * revenue: รายได้ส่วนงานซ่อม = รายงานแยกส่วนงาน (by=line, key 3) ช่วงเดียวกัน + ช่วงก่อน (เฉพาะคนดูรายงานขายได้)
 */
const REPAIR_STEPS = ['inspecting', 'awaiting_approval', 'awaiting_parts', 'repairing', 'ready'];
async function repairBlock(r, can) {
  const jobs = await sequelize.query(`
    SELECT j.repair_status, j.promised_at FROM job_orders j
    WHERE j.job_type = 'repair' AND j.repair_status IN (:steps)`, { replacements: { steps: REPAIR_STEPS }, ...SELECT });
  const now = Date.now();
  const out = {
    in_shop: jobs.length,
    steps: REPAIR_STEPS.map((k) => ({ status: k, jobs: jobs.filter((j) => j.repair_status === k).length })),
    overdue: jobs.filter((j) => j.repair_status !== 'ready' && j.promised_at && new Date(j.promised_at).getTime() < now).length,
  };
  Object.assign(out, await require('./repairFlowService').dashboard(can('jobs.approve'))); // W-1: counts (รออะไรอยู่) + exceptions ของผู้จัดการ
  if (can('sales.view')) {
    const rows = await sequelize.query(`
      SELECT ROUND((o.total_thb - o.returned_thb - o.paid_thb) * 100) AS due
      FROM job_orders j JOIN sales_orders o ON o.id = j.order_id
      WHERE j.job_type = 'repair' AND j.repair_status = 'ready' AND j.closed_at IS NOT NULL AND o.status <> 'cancelled'`, SELECT);
    const owing = rows.map((x) => n(x.due)).filter((x) => x > 0);
    out.ready_unpaid = { jobs: owing.length, due_thb: owing.reduce((a, x) => a + x, 0) };
  }
  if (can('reports.sales')) {
    const withCost = can('cost.view');
    const [cur, prev] = await Promise.all([
      reports.breakdown({ from: r.from, to: r.to, by: 'line' }),
      reports.breakdown({ from: r.prev_from, to: r.prev_to, by: 'line' }),
    ]);
    const pick = (b) => {
      const x = b.rows.find((row) => row.key === 3) || { revenue: 0, profit: 0, orders: 0 };
      return { revenue: x.revenue, orders: x.orders, ...(withCost ? { gross_profit: x.profit } : {}) };
    };
    out.revenue = { ...pick(cur), prev: pick(prev) };
  }
  return out;
}

async function summary(query, user, canOne) {
  const can = (...perms) => perms.some((p) => canOne(p)); // req.can ตรวจทีละสิทธิ์
  const r = period(query);
  const out = { ...r, today: money.today() };

  if (can('reports.sales')) {
    const withCost = can('cost.view');
    const [cur, prev, lak, trend, prevTrend, top] = await Promise.all([
      reports.sales({ from: r.from, to: r.to, group: 'year' }),
      reports.sales({ from: r.prev_from, to: r.prev_to, group: 'year' }),
      reports.sales({ from: r.from, to: r.to, group: 'year', currency: 'LAK' }),
      reports.sales({ from: r.from, to: r.to, group: r.group }),
      reports.sales({ from: r.prev_from, to: r.prev_to, group: r.group }),
      reports.topProducts({ from: r.from, to: r.to, limit: 6 }),
    ]);
    const pack = (s) => {
      const revenue = n(s.total.revenue); const orders = n(s.total.orders);
      return { revenue, orders, avg: orders ? Math.round(revenue / orders) : 0, ...(withCost ? { gross_profit: n(s.total.gross_profit) } : {}) };
    };
    out.sales = {
      ...pack(cur), prev: pack(prev),
      product_revenue: n(cur.total.product_revenue), service_revenue: n(cur.total.service_revenue), returns: n(cur.total.returns),
      lak: { revenue: n(lak.total.revenue), ...(withCost ? { gross_profit: n(lak.total.gross_profit) } : {}), missing_rate: lak.missing_rate },
    };
    const row = (x) => ({ period: x.period, revenue: x.revenue, orders: x.orders, ...(withCost ? { gross_profit: x.gross_profit } : {}) });
    out.trend = { group: r.group, rows: trend.rows.map(row), prev: prevTrend.rows.map(row) };
    out.top_products = top.rows.map((p) => ({ product_id: p.product_id, sku: p.sku, name: p.name, unit: p.unit, qty: p.qty, revenue: p.revenue, ...(withCost ? { gross_profit: p.profit } : {}) }));
    out.top_categories = await topCategories(r.from, r.to, withCost);
    out.service_revenue = n(cur.total.service_revenue);
  }

  if (can('reports.sales', 'finance.view')) {
    const [cur, prev] = await Promise.all([paymentsBy(r.from, r.to), paymentsBy(r.prev_from, r.prev_to)]);
    out.payments = { ...cur, prev: { total_thb: prev.total_thb, count: prev.count } };
  }

  if (can('finance.view')) {
    const rec = await finance.receivables();
    const debtors = new Map();
    for (const x of rec.rows) {
      const k = x.customer_id || 0;
      const d = debtors.get(k) || { customer_id: x.customer_id, name: x.customer_name || null, balance_thb: 0, overdue_thb: 0, orders: 0 };
      d.balance_thb += x.balance_thb; d.overdue_thb += x.overdue ? x.balance_thb : 0; d.orders += 1;
      debtors.set(k, d);
    }
    out.receivables = {
      total_thb: rec.total_thb, overdue_thb: rec.overdue_thb, orders: rec.rows.length,
      top: [...debtors.values()].sort((a, b) => b.balance_thb - a.balance_thb).slice(0, 5),
    };
    out.payables = (await finance.payables()).totals; // ยอดค้างจ่าย supplier ตามสกุลของ PO (ยอดจริง ไม่แปลง)
    const acc = await accounts.list({});
    out.cash = { date: acc.date, by_currency: acc.by_currency, value_thb: acc.value_thb, missing_rate: acc.missing_rate };
  }

  if (can('stock.view')) {
    const low = await stock.balances({ low_only: true });
    out.low_stock = {
      count: low.length,
      out: low.filter((x) => x.stock_status === 'out').length,
      // หมดก่อน แล้วใกล้หมดเรียงตามส่วนที่ขาดจากจุดแจ้งเตือน
      rows: low.sort((a, b) => (a.stock_status === 'out' ? 0 : 1) - (b.stock_status === 'out' ? 0 : 1) || (a.qty - a.min_stock) - (b.qty - b.min_stock)).slice(0, 8)
        .map((x) => ({ product_id: x.product_id, sku: x.sku, name: x.name, unit: x.unit, qty: x.qty, min_stock: x.min_stock, stock_status: x.stock_status })),
    };
  }

  if (can('jobs.view')) out.repairs = await repairBlock(r, can);

  out.recent = await recent(can);
  return out;
}

module.exports = { summary, period };
