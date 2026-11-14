// รายงาน — รายได้/ต้นทุนรับรู้ตามวันที่ส่งสินค้า หักด้วยการคืนสินค้าตามวันที่คืน (กฎ C7)
const { sequelize } = require('../models');
const { bad } = require('../utils/errors');
const money = require('../utils/money');
const stock = require('./stockService');
const finance = require('./financeService');

const SELECT = { type: sequelize.QueryTypes.SELECT };
const n = (v) => Number(v || 0);

function range(query) {
  const to = query.to ? money.dateOnly(query.to, 'to') : money.today();
  const from = query.from ? money.dateOnly(query.from, 'from') : `${to.slice(0, 8)}01`;
  if (from > to) throw bad('INVALID_DATE', 'from is after to');
  return { from, to };
}

const FMT = { day: '%Y-%m-%d', month: '%Y-%m', year: '%Y' };

/** ยอดขายและกำไรขั้นต้นตามช่วงเวลา แยกสินค้า/บริการ */
async function sales(query) {
  const rep = { ...range(query), fmt: FMT[query.group] || FMT.day };
  const sold = await sequelize.query(`
    SELECT DATE_FORMAT(d.delivery_date, :fmt) AS period,
           SUM(CASE WHEN di.item_type='product' THEN di.revenue_lak ELSE 0 END) AS product_revenue,
           SUM(CASE WHEN di.item_type='service' THEN di.revenue_lak ELSE 0 END) AS service_revenue,
           SUM(di.cost_lak) AS cost, COUNT(DISTINCT d.order_id) AS orders
    FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id
    WHERE d.delivery_date BETWEEN :from AND :to GROUP BY period`, { replacements: rep, ...SELECT });
  const back = await sequelize.query(`
    SELECT DATE_FORMAT(r.return_date, :fmt) AS period,
           SUM(CASE WHEN ri.product_id IS NOT NULL THEN ri.amount_lak ELSE 0 END) AS product_return,
           SUM(CASE WHEN ri.product_id IS NULL THEN ri.amount_lak ELSE 0 END) AS service_return,
           SUM(ri.cost_lak) AS cost_return
    FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id
    WHERE r.return_date BETWEEN :from AND :to GROUP BY period`, { replacements: rep, ...SELECT });
  const map = new Map();
  const row = (p) => map.get(p) || map.set(p, { period: p, orders: 0, product_revenue: 0, service_revenue: 0, returns: 0, cost: 0 }).get(p);
  for (const s of sold) {
    const r = row(s.period);
    r.orders = n(s.orders); r.product_revenue = n(s.product_revenue); r.service_revenue = n(s.service_revenue); r.cost = n(s.cost);
  }
  for (const b of back) {
    const r = row(b.period);
    r.product_revenue -= n(b.product_return); r.service_revenue -= n(b.service_return);
    r.returns = n(b.product_return) + n(b.service_return); r.cost -= n(b.cost_return);
  }
  const rows = [...map.values()].sort((a, b) => a.period.localeCompare(b.period)).map((r) => {
    const revenue = r.product_revenue + r.service_revenue;
    return { ...r, revenue, gross_profit: revenue - r.cost, product_profit: r.product_revenue - r.cost, service_profit: r.service_revenue };
  });
  const total = rows.reduce((a, r) => {
    for (const k of ['orders', 'product_revenue', 'service_revenue', 'returns', 'cost', 'revenue', 'gross_profit', 'product_profit', 'service_profit']) a[k] = (a[k] || 0) + r[k];
    return a;
  }, {});
  return { from: rep.from, to: rep.to, rows, total };
}

/** กำไรสุทธิ = กำไรขั้นต้น + รายรับอื่น − ค่าใช้จ่ายร้าน */
async function profit(query) {
  const rep = range(query);
  const s = await sales({ ...rep, group: 'year' });
  const entries = await sequelize.query(`
    SELECT e.kind, c.id AS category_id, c.name, c.name_th, c.name_en, SUM(e.amount_lak) AS amount_lak
    FROM finance_entries e JOIN finance_categories c ON c.id = e.category_id
    WHERE e.status = 'posted' AND e.entry_date BETWEEN :from AND :to GROUP BY e.kind, c.id ORDER BY e.kind, amount_lak DESC`,
  { replacements: rep, ...SELECT });
  const list = entries.map((e) => ({ ...e, amount_lak: n(e.amount_lak) }));
  const expenses = list.filter((e) => e.kind === 'expense').reduce((a, e) => a + e.amount_lak, 0);
  const other_income = list.filter((e) => e.kind === 'income').reduce((a, e) => a + e.amount_lak, 0);
  const t = s.total;
  return {
    ...rep, revenue: n(t.revenue), cost: n(t.cost), gross_profit: n(t.gross_profit), product_profit: n(t.product_profit),
    service_profit: n(t.service_profit), other_income, expenses, net_profit: n(t.gross_profit) + other_income - expenses, entries: list,
  };
}

/** สินค้าขายดี (จำนวนสุทธิหลังหักคืน) */
async function topProducts(query) {
  const rep = { ...range(query), limit: Math.min(parseInt(query.limit, 10) || 20, 200) };
  const rows = await sequelize.query(`
    SELECT p.id AS product_id, p.sku, p.name, p.unit,
           SUM(x.qty) AS qty, SUM(x.revenue) AS revenue, SUM(x.cost) AS cost
    FROM (
      SELECT di.product_id, di.qty AS qty, di.revenue_lak AS revenue, di.cost_lak AS cost
      FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id
      WHERE di.item_type = 'product' AND d.delivery_date BETWEEN :from AND :to
      UNION ALL
      SELECT ri.product_id, -ri.qty, -ri.amount_lak, -ri.cost_lak
      FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id
      WHERE ri.product_id IS NOT NULL AND r.return_date BETWEEN :from AND :to
    ) x JOIN products p ON p.id = x.product_id
    GROUP BY p.id HAVING qty > 0 ORDER BY qty DESC, revenue DESC LIMIT :limit`, { replacements: rep, ...SELECT });
  return { from: rep.from, to: rep.to, rows: rows.map((r) => ({ ...r, qty: n(r.qty), revenue: n(r.revenue), cost: n(r.cost), profit: n(r.revenue) - n(r.cost) })) };
}

/** สินค้าค้าง stock: มีของแต่ไม่มีการขายเกิน :days วัน */
async function slowMoving(query) {
  const days = Math.max(parseInt(query.days, 10) || 90, 1);
  const rows = await sequelize.query(`
    SELECT p.id AS product_id, p.sku, p.name, p.unit,
           SUM(l.qty_remaining) AS qty, SUM(l.qty_remaining * l.unit_cost_lak) AS value_lak,
           MIN(l.received_at) AS oldest_lot_at,
           (SELECT MAX(m.created_at) FROM stock_movements m WHERE m.product_id = p.id AND m.type = 'sale') AS last_sold_at
    FROM products p JOIN stock_lots l ON l.product_id = p.id AND l.qty_remaining > 0
    GROUP BY p.id
    HAVING (last_sold_at IS NULL AND oldest_lot_at < DATE_SUB(NOW(), INTERVAL :days DAY))
        OR last_sold_at < DATE_SUB(NOW(), INTERVAL :days DAY)
    ORDER BY value_lak DESC`, { replacements: { days }, ...SELECT });
  return { days, rows: rows.map((r) => ({ ...r, qty: n(r.qty), value_lak: n(r.value_lak) })) };
}

async function stockOnHand(query) {
  const rows = await stock.balances({ ...query, in_stock_only: query.all !== '1' });
  return { total_qty: rows.reduce((a, r) => a + r.qty, 0), total_value_lak: rows.reduce((a, r) => a + r.value_lak, 0), rows };
}
const lowStock = async (query) => ({ rows: await stock.balances({ ...query, low_only: true }) });

/** การสั่งซื้อตามช่วงเวลา แยก supplier และสกุลเงิน */
async function purchases(query) {
  const rep = range(query);
  const rows = await sequelize.query(`
    SELECT s.id AS supplier_id, s.code, s.name, p.currency, COUNT(*) AS orders,
           SUM(p.total_amount) AS total_amount, SUM(p.received_amount) AS received_amount, SUM(p.paid_amount) AS paid_amount,
           SUM(ROUND(p.total_amount * p.exchange_rate)) AS total_lak
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.status <> 'cancelled' AND p.order_date BETWEEN :from AND :to
    GROUP BY s.id, p.currency ORDER BY total_lak DESC`, { replacements: rep, ...SELECT });
  const landed = await sequelize.query(`
    SELECT lc.type, SUM(lc.amount_lak) AS amount_lak FROM landed_costs lc JOIN goods_receipts g ON g.id = lc.receipt_id
    WHERE g.receipt_date BETWEEN :from AND :to GROUP BY lc.type`, { replacements: rep, ...SELECT });
  return {
    ...rep, rows: rows.map((r) => ({ ...r, orders: n(r.orders), total_lak: n(r.total_lak) })),
    landed_costs: landed.map((r) => ({ ...r, amount_lak: n(r.amount_lak) })),
  };
}

/** ผลงานพนักงานขาย (รายได้ที่ส่งแล้ว) และช่าง (งานที่จบ, ค่าบริการหารเท่ากันตามจำนวนช่างในงาน) */
async function staff(query) {
  const rep = range(query);
  const salesRows = await sequelize.query(`
    SELECT u.id AS user_id, u.full_name, u.role, COUNT(DISTINCT o.id) AS orders, SUM(di.revenue_lak) AS revenue, SUM(di.cost_lak) AS cost
    FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id JOIN sales_orders o ON o.id = d.order_id
    JOIN users u ON u.id = o.salesperson_id
    WHERE d.delivery_date BETWEEN :from AND :to GROUP BY u.id ORDER BY revenue DESC`, { replacements: rep, ...SELECT });
  const techRows = await sequelize.query(`
    SELECT u.id AS user_id, u.full_name, COUNT(*) AS jobs,
           SUM(ROUND(sv.service_revenue / tc.cnt)) AS service_revenue
    FROM job_technicians jt
    JOIN job_orders j ON j.id = jt.job_id AND j.status = 'completed' AND DATE(j.completed_at) BETWEEN :from AND :to
    JOIN users u ON u.id = jt.user_id
    JOIN (SELECT job_id, COUNT(*) AS cnt FROM job_technicians GROUP BY job_id) tc ON tc.job_id = j.id
    JOIN (SELECT order_id, SUM(revenue_lak) AS service_revenue FROM sales_order_items WHERE item_type = 'service' GROUP BY order_id) sv ON sv.order_id = j.order_id
    GROUP BY u.id ORDER BY service_revenue DESC`, { replacements: rep, ...SELECT });
  return {
    ...rep,
    salespersons: salesRows.map((r) => ({ ...r, orders: n(r.orders), revenue: n(r.revenue), profit: n(r.revenue) - n(r.cost), cost: n(r.cost) })),
    technicians: techRows.map((r) => ({ ...r, jobs: n(r.jobs), service_revenue: n(r.service_revenue) })),
  };
}

async function dashboard(user, can) {
  const today = money.today();
  const out = { date: today };
  if (can('reports.sales')) {
    const d = await sales({ from: today, to: today, group: 'day' });
    const m = await sales({ from: `${today.slice(0, 8)}01`, to: today, group: 'month' });
    out.sales_today = n(d.total.revenue); out.orders_today = n(d.total.orders);
    out.sales_month = n(m.total.revenue);
    if (can('cost.view')) { out.profit_today = n(d.total.gross_profit); out.profit_month = n(m.total.gross_profit); }
    const last = new Date(`${today}T00:00:00Z`); last.setUTCDate(last.getUTCDate() - 13);
    out.sales_14d = (await sales({ from: last.toISOString().slice(0, 10), to: today, group: 'day' })).rows.map((r) => ({ period: r.period, revenue: r.revenue }));
  }
  if (can('finance.view')) {
    out.receivable_lak = (await finance.receivables()).total_lak;
    out.payable = (await finance.payables()).totals;
    out.deposit_lak = (await finance.deposits()).total_lak;
  }
  if (can('stock.view')) out.low_stock = (await stock.balances({ low_only: true })).length;
  const [jobs] = await sequelize.query(`
    SELECT SUM(j.status = 'scheduled') AS scheduled, SUM(j.status = 'in_progress') AS in_progress,
           SUM(j.status IN ('scheduled','in_progress') AND DATE(j.scheduled_at) = :today) AS today
    FROM job_orders j ${can('jobs.view') ? '' : 'JOIN job_technicians jt ON jt.job_id = j.id AND jt.user_id = :uid'}`,
  { replacements: { today, uid: user.id }, ...SELECT });
  out.jobs = { scheduled: n(jobs.scheduled), in_progress: n(jobs.in_progress), today: n(jobs.today) };
  if (can('sales.view')) {
    const [o] = await sequelize.query("SELECT COUNT(*) AS c FROM sales_orders WHERE status IN ('open','partial')", SELECT);
    out.open_orders = n(o.c);
  }
  return out;
}

module.exports = { sales, profit, topProducts, slowMoving, stockOnHand, lowStock, purchases, staff, dashboard };
