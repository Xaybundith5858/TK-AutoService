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

const FMT = { day: '%Y-%m-%d', week: '%x-W%v', month: '%Y-%m', year: '%Y' };

/**
 * รายงานเงินดูได้ 3 สกุล (กฎ E7): THB = สตางค์, LAK = กีบ, USD = เซนต์
 * LAK/USD แปลงด้วยเรตที่บันทึกไว้กับเอกสารแต่ละใบ (rate_lak / rate_usd) ไม่ใช่เรตวันนี้ ตัวเลขย้อนหลังจึงไม่เปลี่ยน
 * money(expr, doc) คืน SQL ของยอดในหน่วยย่อยของสกุลนั้น (ยังไม่ปัด) · ใบที่ไม่มีเรตนับใน missing_rate
 */
const REPORT_CURRENCIES = ['THB', 'LAK', 'USD'];
function reportCurrency(query) {
  const c = String(query.currency || 'THB').toUpperCase();
  if (!REPORT_CURRENCIES.includes(c)) throw bad('INVALID_VALUE', 'currency must be THB, LAK or USD', { field: 'currency' });
  return c;
}
const moneyExpr = (cur, expr, doc) => {
  if (cur === 'LAK') return `(${expr}) * ${doc}.rate_lak`;
  if (cur === 'USD') return `(${expr}) / ${doc}.rate_usd * 100`;
  return `(${expr}) * 100`;
};
const sum = (cur, expr, doc) => `ROUND(SUM(${moneyExpr(cur, expr, doc)}))`;
// ค่าใช้จ่ายที่จ่ายเป็นสกุลเดียวกับรายงาน ใช้ยอดจริง (ค่าแรง 15,000,000 กีบ = 15,000,000 ไม่ผ่านการปัดเป็นบาท)
const entrySum = (cur) => {
  if (cur === 'LAK') return "ROUND(SUM(CASE WHEN e.currency = 'LAK' THEN e.amount ELSE e.amount_thb * e.rate_lak END))";
  if (cur === 'USD') return "ROUND(SUM(CASE WHEN e.currency = 'USD' THEN e.amount * 100 ELSE e.amount_thb / e.rate_usd * 100 END))";
  return 'ROUND(SUM(e.amount_thb * 100))';
};
const missingCol = (cur, doc) => (cur === 'THB' ? '0' : `SUM(${doc}.rate_${cur.toLowerCase()} IS NULL)`);

/** ยอดขายและกำไรขั้นต้นตามช่วงเวลา แยกสินค้า/บริการ */
async function sales(query) {
  const cur = reportCurrency(query);
  const rep = { ...range(query), fmt: (Object.hasOwn(FMT, query.group) && FMT[query.group]) || FMT.day };
  const sold = await sequelize.query(`
    SELECT DATE_FORMAT(d.delivery_date, :fmt) AS period,
           ${sum(cur, "CASE WHEN di.item_type='product' THEN di.revenue_thb ELSE 0 END", 'd')} AS product_revenue,
           ${sum(cur, "CASE WHEN di.item_type='service' THEN di.revenue_thb ELSE 0 END", 'd')} AS service_revenue,
           ${sum(cur, 'di.cost_thb', 'd')} AS cost, COUNT(DISTINCT d.order_id) AS orders, ${missingCol(cur, 'd')} AS missing
    FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id
    WHERE d.delivery_date BETWEEN :from AND :to GROUP BY period`, { replacements: rep, ...SELECT });
  const back = await sequelize.query(`
    SELECT DATE_FORMAT(r.return_date, :fmt) AS period,
           ${sum(cur, 'CASE WHEN ri.product_id IS NOT NULL THEN ri.amount_thb ELSE 0 END', 'r')} AS product_return,
           ${sum(cur, 'CASE WHEN ri.product_id IS NULL THEN ri.amount_thb ELSE 0 END', 'r')} AS service_return,
           ${sum(cur, 'ri.cost_thb', 'r')} AS cost_return, ${missingCol(cur, 'r')} AS missing
    FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id
    WHERE r.return_date BETWEEN :from AND :to GROUP BY period`, { replacements: rep, ...SELECT });
  const map = new Map();
  let missing = 0;
  const row = (p) => map.get(p) || map.set(p, { period: p, orders: 0, product_revenue: 0, service_revenue: 0, returns: 0, cost: 0 }).get(p);
  for (const s of sold) {
    const r = row(s.period);
    r.orders = n(s.orders); r.product_revenue = n(s.product_revenue); r.service_revenue = n(s.service_revenue); r.cost = n(s.cost);
    missing += n(s.missing);
  }
  for (const b of back) {
    const r = row(b.period);
    r.product_revenue -= n(b.product_return); r.service_revenue -= n(b.service_return);
    r.returns = n(b.product_return) + n(b.service_return); r.cost -= n(b.cost_return);
    missing += n(b.missing);
  }
  const rows = [...map.values()].sort((a, b) => a.period.localeCompare(b.period)).map((r) => {
    const revenue = r.product_revenue + r.service_revenue;
    return { ...r, revenue, gross_profit: revenue - r.cost, product_profit: r.product_revenue - r.cost, service_profit: r.service_revenue };
  });
  const total = rows.reduce((a, r) => {
    for (const k of ['orders', 'product_revenue', 'service_revenue', 'returns', 'cost', 'revenue', 'gross_profit', 'product_profit', 'service_profit']) a[k] = (a[k] || 0) + r[k];
    return a;
  }, {});
  return { from: rep.from, to: rep.to, currency: cur, missing_rate: missing, rows, total };
}

/** กำไรสุทธิ = กำไรขั้นต้น + รายรับอื่น − ค่าใช้จ่ายร้าน (ดูเป็น THB / LAK / USD ได้) */
async function profit(query) {
  const cur = reportCurrency(query);
  const rep = range(query);
  const s = await sales({ ...rep, group: 'year', currency: cur });
  const entries = await sequelize.query(`
    SELECT e.kind, c.id AS category_id, c.name, c.name_th, c.name_en, ${entrySum(cur)} AS amount_thb, ${missingCol(cur, 'e')} AS missing
    FROM finance_entries e JOIN finance_categories c ON c.id = e.category_id
    WHERE e.status = 'posted' AND e.entry_date BETWEEN :from AND :to GROUP BY e.kind, c.id ORDER BY e.kind, amount_thb DESC`,
  { replacements: rep, ...SELECT });
  const list = entries.map(({ missing, ...e }) => ({ ...e, amount_thb: n(e.amount_thb) }));
  const expenses = list.filter((e) => e.kind === 'expense').reduce((a, e) => a + e.amount_thb, 0);
  const other_income = list.filter((e) => e.kind === 'income').reduce((a, e) => a + e.amount_thb, 0);
  // ค่าใช้จ่ายตามสกุลที่จ่ายจริง (กฎ E6) เช่น ค่าแรง 15,000,000 LAK
  const paidIn = await sequelize.query(`
    SELECT e.kind, e.currency, SUM(e.amount) AS amount, ROUND(SUM(e.amount_thb) * 100) AS amount_thb
    FROM finance_entries e WHERE e.status = 'posted' AND e.entry_date BETWEEN :from AND :to GROUP BY e.kind, e.currency ORDER BY e.kind, e.currency`,
  { replacements: rep, ...SELECT });
  // มัดจำที่ริบ (D17) = รายได้อื่น ณ วันที่ยกเลิก (เงินเข้าบัญชีตั้งแต่วันรับมัดจำแล้ว)
  const [fx] = await sequelize.query(`
    SELECT COALESCE(${sum(cur, 'f.amount_thb', 'f')}, 0) AS amount, COUNT(*) AS bills, ${missingCol(cur, 'f')} AS missing
    FROM deposit_forfeits f WHERE f.forfeit_date BETWEEN :from AND :to`, { replacements: rep, ...SELECT });
  const forfeited = n(fx.amount);
  const t = s.total;
  // แนวโน้มตามช่วงเวลา (อ่านอย่างเดียว ใช้ SQL ชุดเดียวกับยอดรวม ผลรวมทุกช่อง = ยอดรวม) · ช่วงสั้นเป็นวัน ยาวเป็นเดือน/ปี
  const days = (Date.parse(rep.to) - Date.parse(rep.from)) / 86400000 + 1;
  const tg = Object.hasOwn(FMT, query.group) && query.group !== 'week' ? query.group : days <= 62 ? 'day' : days <= 731 ? 'month' : 'year';
  const tr = { ...rep, fmt: FMT[tg] };
  const sp = await sales({ ...rep, group: tg, currency: cur });
  const ep = await sequelize.query(`
    SELECT DATE_FORMAT(e.entry_date, :fmt) AS period, e.kind, ${entrySum(cur)} AS amount
    FROM finance_entries e WHERE e.status = 'posted' AND e.entry_date BETWEEN :from AND :to GROUP BY period, e.kind`,
  { replacements: tr, ...SELECT });
  const fp = await sequelize.query(`
    SELECT DATE_FORMAT(f.forfeit_date, :fmt) AS period, COALESCE(${sum(cur, 'f.amount_thb', 'f')}, 0) AS amount
    FROM deposit_forfeits f WHERE f.forfeit_date BETWEEN :from AND :to GROUP BY period`, { replacements: tr, ...SELECT });
  const tm = new Map();
  const at = (p) => tm.get(p) || tm.set(p, { period: p, revenue: 0, cost: 0, gross_profit: 0, other_income: 0, expenses: 0 }).get(p);
  for (const r of sp.rows) Object.assign(at(r.period), { revenue: r.revenue, cost: r.cost, gross_profit: r.gross_profit });
  for (const e of ep) at(e.period)[e.kind === 'expense' ? 'expenses' : 'other_income'] += n(e.amount);
  for (const f of fp) at(f.period).other_income += n(f.amount);
  const trend = [...tm.values()].sort((a, b) => a.period.localeCompare(b.period))
    .map((r) => ({ ...r, net_profit: r.gross_profit + r.other_income - r.expenses }));
  return {
    ...rep, currency: cur, missing_rate: s.missing_rate + entries.reduce((a, e) => a + n(e.missing), 0) + n(fx.missing || 0),
    revenue: n(t.revenue), cost: n(t.cost), gross_profit: n(t.gross_profit), product_profit: n(t.product_profit),
    service_profit: n(t.service_profit), other_income, forfeited_deposits: forfeited, forfeited_bills: n(fx.bills),
    expenses, net_profit: n(t.gross_profit) + other_income + forfeited - expenses, entries: list, trend_group: tg, trend,
    by_currency: paidIn.map((r) => ({ ...r, amount: money.dec(r.amount || 0).toFixed(2), amount_thb: n(r.amount_thb) })),
  };
}

/** สินค้าขายดี (จำนวนสุทธิหลังหักคืน) */
async function topProducts(query) {
  const rep = { ...range(query), limit: Math.min(parseInt(query.limit, 10) || 20, 200) };
  const rows = await sequelize.query(`
    SELECT p.id AS product_id, p.sku, p.name, p.unit,
           SUM(x.qty) AS qty, SUM(x.revenue) AS revenue, SUM(x.cost) AS cost
    FROM (
      SELECT di.product_id, di.qty AS qty, di.revenue_thb * 100 AS revenue, di.cost_thb * 100 AS cost
      FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id
      WHERE di.item_type = 'product' AND d.delivery_date BETWEEN :from AND :to
      UNION ALL
      SELECT ri.product_id, -ri.qty, -ri.amount_thb * 100, -ri.cost_thb * 100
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
           SUM(l.qty_remaining) AS qty, ROUND(SUM(l.qty_remaining * l.unit_cost_thb)*100) AS value_thb,
           MIN(l.received_at) AS oldest_lot_at,
           (SELECT MAX(m.created_at) FROM stock_movements m WHERE m.product_id = p.id AND m.type = 'sale') AS last_sold_at
    FROM products p JOIN stock_lots l ON l.product_id = p.id AND l.qty_remaining > 0
    GROUP BY p.id
    HAVING (last_sold_at IS NULL AND oldest_lot_at < DATE_SUB(NOW(), INTERVAL :days DAY))
        OR last_sold_at < DATE_SUB(NOW(), INTERVAL :days DAY)
    ORDER BY value_thb DESC`, { replacements: { days }, ...SELECT });
  return { days, rows: rows.map((r) => ({ ...r, qty: n(r.qty), value_thb: n(r.value_thb) })) };
}

async function stockOnHand(query) {
  const rows = await stock.balances({ ...query, in_stock_only: query.all !== '1' });
  return { total_qty: rows.reduce((a, r) => a + r.qty, 0), total_value_thb: rows.reduce((a, r) => a + r.value_thb, 0), rows };
}
const lowStock = async (query) => ({ rows: await stock.balances({ ...query, low_only: true }) });

/** การสั่งซื้อตามช่วงเวลา แยก supplier และสกุลเงิน */
async function purchases(query) {
  const rep = range(query);
  const rows = await sequelize.query(`
    SELECT s.id AS supplier_id, s.code, s.name, p.currency, COUNT(*) AS orders,
           SUM(p.total_amount) AS total_amount, SUM(p.received_amount) AS received_amount, SUM(p.paid_amount) AS paid_amount,
           SUM(CASE p.currency WHEN 'USD' THEN ROUND(p.total_amount * p.exchange_rate * 100) WHEN 'LAK' THEN ROUND(p.total_amount / p.exchange_rate * 100) ELSE ROUND(p.total_amount * 100) END) AS total_thb
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.status <> 'cancelled' AND p.order_date BETWEEN :from AND :to
    GROUP BY s.id, p.currency ORDER BY total_thb DESC`, { replacements: rep, ...SELECT });
  const landed = await sequelize.query(`
    SELECT lc.type, ROUND(SUM(lc.amount_thb)*100) AS amount_thb FROM landed_costs lc JOIN goods_receipts g ON g.id = lc.receipt_id
    WHERE g.receipt_date BETWEEN :from AND :to GROUP BY lc.type`, { replacements: rep, ...SELECT });
  return {
    ...rep, rows: rows.map((r) => ({ ...r, orders: n(r.orders), total_thb: n(r.total_thb) })),
    landed_costs: landed.map((r) => ({ ...r, amount_thb: n(r.amount_thb) })),
  };
}

/** ผลงานพนักงานขาย (รายได้ที่ส่งแล้ว) และช่าง (งานที่จบ, ค่าบริการหารเท่ากันตามจำนวนช่างในงาน) */
async function staff(query) {
  const rep = range(query);
  const salesRows = await sequelize.query(`
    SELECT u.id AS user_id, u.full_name, u.role, COUNT(DISTINCT o.id) AS orders, ROUND(SUM(di.revenue_thb)*100) AS revenue, ROUND(SUM(di.cost_thb)*100) AS cost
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
    JOIN (SELECT order_id, ROUND(SUM(revenue_thb)*100) AS service_revenue FROM sales_order_items WHERE item_type = 'service' GROUP BY order_id) sv ON sv.order_id = j.order_id
    GROUP BY u.id ORDER BY service_revenue DESC`, { replacements: rep, ...SELECT });
  return {
    ...rep,
    salespersons: salesRows.map((r) => ({ ...r, orders: n(r.orders), revenue: n(r.revenue), profit: n(r.revenue) - n(r.cost), cost: n(r.cost) })),
    technicians: techRows.map((r) => ({ ...r, jobs: n(r.jobs), service_revenue: n(r.service_revenue) })),
  };
}

/**
 * ยอดขายและกำไรแยกตาม หมวด / ยี่ห้อ / ลูกค้า (หลังหักคืน) — ยอดรวมทุกแถวเท่ากับรายงานยอดขายช่วงเดียวกัน
 * หมวด/ยี่ห้อ: บริการทั้งหมดรวมเป็นแถว key = -1 · สินค้าไม่มีหมวด/ยี่ห้อ key = 0 · ลูกค้าทั่วไป (ไม่ระบุ) key = 0
 * margin_bp = กำไร ÷ รายได้ เป็น basis point (2,650 = 26.50%) คำนวณเป็นจำนวนเต็ม
 */
const BREAKDOWN = {
  category: { sold: "CASE WHEN di.item_type = 'service' THEN -1 ELSE COALESCE(p.category_id, 0) END", back: 'CASE WHEN ri.product_id IS NULL THEN -1 ELSE COALESCE(p.category_id, 0) END' },
  brand: { sold: "CASE WHEN di.item_type = 'service' THEN -1 ELSE COALESCE(p.brand_id, 0) END", back: 'CASE WHEN ri.product_id IS NULL THEN -1 ELSE COALESCE(p.brand_id, 0) END' },
  customer: { sold: 'COALESCE(o.customer_id, 0)', back: 'COALESCE(o.customer_id, 0)' },
  // ส่วนงาน (R-4): 1 ขายสินค้า · 2 ติดตั้ง/ตกแต่ง (บิลมีใบงานติดตั้งที่ไม่ยกเลิก) · 3 ซ่อม (บิลของงานซ่อม) — ข้อสมมติ C38
  line: { sold: "CASE WHEN EXISTS (SELECT 1 FROM job_orders jl WHERE jl.order_id = o.id AND jl.job_type = 'repair') THEN 3 WHEN EXISTS (SELECT 1 FROM job_orders jl WHERE jl.order_id = o.id AND jl.job_type = 'install' AND jl.status <> 'cancelled') THEN 2 ELSE 1 END", back: "CASE WHEN EXISTS (SELECT 1 FROM job_orders jl WHERE jl.order_id = o.id AND jl.job_type = 'repair') THEN 3 WHEN EXISTS (SELECT 1 FROM job_orders jl WHERE jl.order_id = o.id AND jl.job_type = 'install' AND jl.status <> 'cancelled') THEN 2 ELSE 1 END" },
};
async function breakdown(query) {
  const by = String(query.by || 'category');
  if (!Object.hasOwn(BREAKDOWN, by)) throw bad('INVALID_VALUE', 'by must be category, brand, customer or line', { field: 'by' });
  const cur = reportCurrency(query);
  const rep = range(query);
  const k = BREAKDOWN[by];
  const sold = await sequelize.query(`
    SELECT ${k.sold} AS k, COUNT(DISTINCT d.order_id) AS orders,
           SUM(CASE WHEN di.item_type = 'product' THEN di.qty ELSE 0 END) AS qty,
           ${sum(cur, 'di.revenue_thb', 'd')} AS revenue, ${sum(cur, 'di.cost_thb', 'd')} AS cost, ${missingCol(cur, 'd')} AS missing
    FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id JOIN sales_orders o ON o.id = d.order_id
    LEFT JOIN products p ON p.id = di.product_id
    WHERE d.delivery_date BETWEEN :from AND :to GROUP BY k`, { replacements: rep, ...SELECT });
  const back = await sequelize.query(`
    SELECT ${k.back} AS k, SUM(CASE WHEN ri.product_id IS NOT NULL THEN ri.qty ELSE 0 END) AS qty,
           ${sum(cur, 'ri.amount_thb', 'r')} AS revenue, ${sum(cur, 'ri.cost_thb', 'r')} AS cost, ${missingCol(cur, 'r')} AS missing
    FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id JOIN sales_orders o ON o.id = r.order_id
    LEFT JOIN products p ON p.id = ri.product_id
    WHERE r.return_date BETWEEN :from AND :to GROUP BY k`, { replacements: rep, ...SELECT });
  const map = new Map();
  let missing = 0;
  const row = (key) => map.get(key) || map.set(key, { key, orders: 0, qty: 0, revenue: 0, returns: 0, cost: 0 }).get(key);
  for (const s of sold) {
    const r = row(n(s.k));
    r.orders = n(s.orders); r.qty += n(s.qty); r.revenue += n(s.revenue); r.cost += n(s.cost); missing += n(s.missing);
  }
  for (const b of back) {
    const r = row(n(b.k));
    r.qty -= n(b.qty); r.revenue -= n(b.revenue); r.returns += n(b.revenue); r.cost -= n(b.cost); missing += n(b.missing);
  }
  const ids = by === 'line' ? [] : [...map.keys()].filter((x) => x > 0);
  let names = new Map();
  if (ids.length) {
    const table = { category: 'categories', brand: 'brands', customer: 'customers' }[by];
    const cols = by === 'category' ? 'id, name, name_th, name_en' : by === 'customer' ? 'id, code, name, phone' : 'id, name';
    const found = await sequelize.query(`SELECT ${cols} FROM ${table} WHERE id IN (:ids)`, { replacements: { ids }, ...SELECT });
    names = new Map(found.map((f) => [f.id, f]));
  }
  const rows = [...map.values()].map((r) => {
    const profit = r.revenue - r.cost;
    return {
      ...r, ...(names.get(r.key) || {}), id: r.key > 0 ? r.key : null, profit,
      margin_bp: r.revenue > 0 ? Math.round((profit * 10000) / r.revenue) : null,
    };
  }).sort((a, b) => b.revenue - a.revenue);
  const total = rows.reduce((a, r) => {
    for (const x of ['orders', 'qty', 'revenue', 'returns', 'cost', 'profit']) a[x] += r[x];
    return a;
  }, { orders: 0, qty: 0, revenue: 0, returns: 0, cost: 0, profit: 0 });
  total.margin_bp = total.revenue > 0 ? Math.round((total.profit * 10000) / total.revenue) : null;
  delete total.orders; // บิลเดียวอยู่ได้หลายหมวด รวมแล้วนับซ้ำ จึงไม่แสดงยอดรวมจำนวนบิล
  return { ...rep, by, currency: cur, missing_rate: missing, rows, total };
}

/**
 * อายุลูกหนี้ ณ วันที่ (as_of): ยอดค้างแยกตามจำนวนวันเกินกำหนด ต่อลูกค้า
 * วันครบกำหนด = due_date ของบิล · บิลที่ไม่มี due_date (ขายสด/ค้างจ่าย) ถือว่าครบกำหนดวันที่ขาย (ข้อสมมติ C15)
 * ช่วง: not_due (ยังไม่ถึง), d1_30, d31_60, d61_90, d90 (เกิน 90 วัน) · ยอดเป็นสตางค์ THB
 */
const AGING_BUCKETS = ['not_due', 'd1_30', 'd31_60', 'd61_90', 'd90'];
async function arAging(query) {
  const as_of = query.as_of ? money.dateOnly(query.as_of, 'as_of') : money.today();
  const { rows } = await finance.receivables();
  const dayMs = 86400000;
  const asOfMs = Date.parse(`${as_of}T00:00:00Z`);
  const bucketOf = (days) => (days <= 0 ? 'not_due' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90');
  const empty = () => Object.fromEntries([...AGING_BUCKETS, 'total'].map((b) => [b, 0]));
  const byCustomer = new Map();
  const total = empty();
  const bills = [];
  for (const r of rows) {
    if (String(r.order_date) > as_of) continue;
    const due = String(r.due_date || r.order_date).slice(0, 10);
    const days = Math.floor((asOfMs - Date.parse(`${due}T00:00:00Z`)) / dayMs);
    const b = bucketOf(days);
    const key = r.customer_id || 0;
    const c = byCustomer.get(key) || byCustomer.set(key, {
      customer_id: r.customer_id || null, code: r.customer_code || null, name: r.customer_name || null, phone: r.customer_phone || null,
      bills: 0, oldest_days: 0, ...empty(),
    }).get(key);
    c[b] += r.balance_thb; c.total += r.balance_thb; c.bills += 1; c.oldest_days = Math.max(c.oldest_days, days);
    total[b] += r.balance_thb; total.total += r.balance_thb;
    bills.push({ id: r.id, number: r.number, customer_id: r.customer_id, order_date: r.order_date, due_date: due, days_overdue: Math.max(days, 0), bucket: b, balance_thb: r.balance_thb });
  }
  return {
    as_of, buckets: AGING_BUCKETS, total,
    rows: [...byCustomer.values()].sort((a, b) => b.total - a.total),
    bills: bills.sort((a, b) => b.days_overdue - a.days_overdue),
  };
}

/**
 * อายุสต็อก: ของที่ยังเหลือ แยกตามอายุล็อต (นับจากวันรับเข้า received_at; โอนคลังคงวันเดิม, ของคืนจากลูกค้านับวันที่คืน)
 * ช่วง: d0_90, d91_180, d181_365, d365 (เกิน 1 ปี) + all · qty / value_thb เป็น object ต่อช่วง (value_thb = สตางค์ ซ่อนทั้ง object เมื่อไม่มีสิทธิ์ดูต้นทุน)
 */
const STOCK_AGE = ['d0_90', 'd91_180', 'd181_365', 'd365'];
async function stockAging(query) {
  const rep = { today: money.today(), category_id: query.category_id || null };
  const rows = await sequelize.query(`
    SELECT p.id AS product_id, p.sku, p.name, p.unit,
           CASE WHEN DATEDIFF(:today, DATE(l.received_at)) <= 90 THEN 'd0_90'
                WHEN DATEDIFF(:today, DATE(l.received_at)) <= 180 THEN 'd91_180'
                WHEN DATEDIFF(:today, DATE(l.received_at)) <= 365 THEN 'd181_365' ELSE 'd365' END AS b,
           SUM(l.qty_remaining) AS qty, ROUND(SUM(l.qty_remaining * l.unit_cost_thb) * 100) AS value,
           MAX(DATEDIFF(:today, DATE(l.received_at))) AS oldest_days,
           GROUP_CONCAT(DISTINCT l.lot_code ORDER BY l.lot_code SEPARATOR ', ') AS lot_codes
    FROM stock_lots l JOIN products p ON p.id = l.product_id
    WHERE l.qty_remaining > 0 ${rep.category_id ? 'AND p.category_id = :category_id' : ''}
    GROUP BY p.id, b`, { replacements: rep, ...SELECT });
  const zero = () => Object.fromEntries([...STOCK_AGE, 'all'].map((b) => [b, 0]));
  const map = new Map();
  const total = { qty: zero(), value_thb: zero() };
  for (const r of rows) {
    const x = map.get(r.product_id) || map.set(r.product_id, {
      product_id: r.product_id, sku: r.sku, name: r.name, unit: r.unit, qty: zero(), value_thb: zero(), oldest_days: 0, lot_codes: [],
    }).get(r.product_id);
    const q = n(r.qty); const v = n(r.value);
    for (const o of [x, total]) { o.qty[r.b] += q; o.qty.all += q; o.value_thb[r.b] += v; o.value_thb.all += v; }
    x.oldest_days = Math.max(x.oldest_days, n(r.oldest_days));
    if (r.lot_codes) for (const c of r.lot_codes.split(', ')) if (!x.lot_codes.includes(c)) x.lot_codes.push(c);
  }
  const list = [...map.values()];
  // ของเก่าค้างนานขึ้นก่อน: เรียงตามมูลค่า (หรือจำนวน) ที่เกิน 180 วัน แล้วตามอายุล็อตเก่าสุด
  const old = (x) => x.value_thb.d181_365 + x.value_thb.d365;
  list.sort((a, b) => old(b) - old(a) || (b.qty.d181_365 + b.qty.d365) - (a.qty.d181_365 + a.qty.d365) || b.oldest_days - a.oldest_days);
  return { as_of: rep.today, buckets: STOCK_AGE, rows: list, total };
}

/**
 * ประวัติราคาซื้อ: ทุกบรรทัดรับสินค้า (ใบรับ) ในช่วงวันที่ ราคาตามสกุลของ PO + ต้นทุนต่อหน่วยหลังรวมค่านำเข้า (บาท)
 * change_bp = ต้นทุนต่อหน่วยเทียบครั้งก่อนของสินค้าเดียวกัน (basis point, 1,000 = +10.00%) ดูจากครั้งก่อนหน้าทั้งหมด ไม่จำกัดช่วง
 */
async function purchasePrices(query) {
  const rep = { ...range(query), product_id: query.product_id ? money.int(query.product_id, 'product_id', 1) : null, q: query.q ? `%${String(query.q).trim()}%` : null };
  const rows = await sequelize.query(`
    SELECT gi.id, g.receipt_date, g.number AS receipt_no, po.id AS po_id, po.number AS po_no, s.id AS supplier_id, s.name AS supplier_name,
           p.id AS product_id, p.sku, p.name, p.unit, gi.qty, po.currency, gi.unit_price, g.exchange_rate, gi.lot_code,
           ROUND(gi.unit_cost_thb * 100) AS unit_cost_thb,
           (SELECT ROUND(gi2.unit_cost_thb * 100) FROM goods_receipt_items gi2 JOIN goods_receipts g2 ON g2.id = gi2.receipt_id
             WHERE gi2.product_id = gi.product_id AND (g2.receipt_date < g.receipt_date OR (g2.receipt_date = g.receipt_date AND gi2.id < gi.id))
             ORDER BY g2.receipt_date DESC, gi2.id DESC LIMIT 1) AS prev_unit_cost_thb
    FROM goods_receipt_items gi JOIN goods_receipts g ON g.id = gi.receipt_id
    JOIN purchase_orders po ON po.id = g.po_id JOIN suppliers s ON s.id = po.supplier_id JOIN products p ON p.id = gi.product_id
    WHERE g.receipt_date BETWEEN :from AND :to
      ${rep.product_id ? 'AND p.id = :product_id' : ''} ${rep.q ? 'AND (p.sku LIKE :q OR p.name LIKE :q OR p.mpn LIKE :q OR s.name LIKE :q)' : ''}
    ORDER BY p.name, g.receipt_date DESC, gi.id DESC LIMIT 1000`, { replacements: rep, ...SELECT });
  return {
    from: rep.from, to: rep.to,
    rows: rows.map((r) => {
      const cost = n(r.unit_cost_thb); const prev = r.prev_unit_cost_thb === null ? null : n(r.prev_unit_cost_thb);
      return { ...r, qty: n(r.qty), unit_cost_thb: cost, prev_unit_cost_thb: prev, change_bp: prev ? Math.round(((cost - prev) * 10000) / prev) : null };
    }),
  };
}

/**
 * สรุปส่วนลด: บิลขาย (ไม่นับบิลยกเลิก) ตามวันที่บิล · ส่วนลดรายการ (discount_thb ของบรรทัด) + ส่วนลดท้ายบิล
 * ยอดก่อนลด = ราคา × จำนวน ของทุกบรรทัด · ขายต่ำกว่าราคาตั้ง (แก้ราคาเอง) ไม่นับเป็นส่วนลด (ข้อสมมติ C23) · สตางค์ THB
 * discount_bp = ส่วนลดรวม ÷ ยอดก่อนลด (basis point)
 */
async function discounts(query) {
  const rep = range(query);
  const bills = await sequelize.query(`
    SELECT o.id, o.number, o.order_date, o.customer_id, c.name AS customer_name, u.full_name AS salesperson,
           ROUND(SUM(i.qty * i.unit_price_thb) * 100) AS gross, ROUND(SUM(i.discount_thb) * 100) AS line_discount,
           ROUND(o.discount_thb * 100) AS bill_discount, ROUND(o.total_thb * 100) AS total
    FROM sales_orders o JOIN sales_order_items i ON i.order_id = o.id
    LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = o.salesperson_id
    WHERE o.status <> 'cancelled' AND o.order_date BETWEEN :from AND :to
    GROUP BY o.id`, { replacements: rep, ...SELECT });
  const rows = bills.map((b) => {
    const r = { ...b, gross: n(b.gross), line_discount: n(b.line_discount), bill_discount: n(b.bill_discount), total: n(b.total) };
    r.discount = r.line_discount + r.bill_discount;
    r.discount_bp = r.gross > 0 ? Math.round((r.discount * 10000) / r.gross) : null;
    return r;
  });
  const total = rows.reduce((a, r) => {
    for (const k of ['gross', 'line_discount', 'bill_discount', 'discount', 'total']) a[k] += r[k];
    a.bills += 1; if (r.discount > 0) a.discounted_bills += 1;
    return a;
  }, { bills: 0, discounted_bills: 0, gross: 0, line_discount: 0, bill_discount: 0, discount: 0, total: 0 });
  total.discount_bp = total.gross > 0 ? Math.round((total.discount * 10000) / total.gross) : null;
  const byStaff = new Map();
  for (const r of rows) {
    const k = r.salesperson || '';
    const x = byStaff.get(k) || byStaff.set(k, { salesperson: r.salesperson, bills: 0, discounted_bills: 0, gross: 0, discount: 0 }).get(k);
    x.bills += 1; x.gross += r.gross; x.discount += r.discount; if (r.discount > 0) x.discounted_bills += 1;
  }
  const by_salesperson = [...byStaff.values()].map((x) => ({ ...x, discount_bp: x.gross > 0 ? Math.round((x.discount * 10000) / x.gross) : null }))
    .sort((a, b) => b.discount - a.discount);
  return { ...rep, total, by_salesperson, rows: rows.filter((r) => r.discount > 0).sort((a, b) => b.discount - a.discount) };
}

/**
 * กำไรต่อบิล: รายได้/ต้นทุนที่รับรู้ในช่วง (ตามวันส่ง หักคืนตามวันคืน เหมือนรายงานยอดขาย กฎ C7) จัดกลุ่มตามบิล
 * ผลรวมทุกบิล = รายงานยอดขายช่วงเดียวกัน · margin_bp = กำไร ÷ รายได้ · สตางค์ THB
 */
async function billProfit(query) {
  const rep = range(query);
  const rows = await sequelize.query(`
    SELECT o.id, o.number, o.order_date, o.status, c.name AS customer_name, u.full_name AS salesperson,
           SUM(x.revenue) AS revenue, SUM(x.cost) AS cost, SUM(x.returns) AS returns
    FROM (
      SELECT d.order_id, ROUND(SUM(di.revenue_thb) * 100) AS revenue, ROUND(SUM(di.cost_thb) * 100) AS cost, 0 AS returns
      FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id WHERE d.delivery_date BETWEEN :from AND :to GROUP BY d.order_id
      UNION ALL
      SELECT r.order_id, -ROUND(SUM(ri.amount_thb) * 100), -ROUND(SUM(ri.cost_thb) * 100), ROUND(SUM(ri.amount_thb) * 100)
      FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id WHERE r.return_date BETWEEN :from AND :to GROUP BY r.order_id
    ) x JOIN sales_orders o ON o.id = x.order_id
    LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = o.salesperson_id
    GROUP BY o.id ORDER BY o.order_date DESC, o.id DESC`, { replacements: rep, ...SELECT });
  const out = rows.map((r) => {
    const revenue = n(r.revenue); const cost = n(r.cost); const profit = revenue - cost;
    return { ...r, revenue, cost, returns: n(r.returns), profit, margin_bp: revenue > 0 ? Math.round((profit * 10000) / revenue) : null };
  });
  const total = out.reduce((a, r) => { a.revenue += r.revenue; a.cost += r.cost; a.profit += r.profit; a.returns += r.returns; return a; }, { revenue: 0, cost: 0, profit: 0, returns: 0 });
  total.margin_bp = total.revenue > 0 ? Math.round((total.profit * 10000) / total.revenue) : null;
  total.bills = out.length; total.loss_bills = out.filter((r) => r.profit < 0).length;
  return { ...rep, total, rows: out };
}

/**
 * อะไหล่ที่ใช้ในงานช่าง: สินค้าในบิลของใบงานที่จบ (completed_at ในช่วง) · จำนวน = ส่งแล้ว − คืน · รายได้/ต้นทุนจากบรรทัดบิล (สตางค์ THB)
 * by_product = สรุปต่อสินค้า · rows = รายการต่อใบงาน
 */
async function jobParts(query) {
  const rep = range(query);
  const rows = await sequelize.query(`
    SELECT j.id AS job_id, j.number AS job_no, j.completed_at, o.id AS order_id, o.number AS order_no,
           c.name AS customer_name, TRIM(CONCAT_WS(' ', v.brand, v.model, v.plate)) AS vehicle,
           p.id AS product_id, p.sku, p.name, p.unit,
           (i.delivered_qty - i.returned_qty) AS qty, ROUND(i.revenue_thb * 100) AS revenue, ROUND(i.cost_thb * 100) AS cost
    FROM job_orders j JOIN sales_orders o ON o.id = j.order_id
    JOIN sales_order_items i ON i.order_id = o.id AND i.item_type = 'product'
    JOIN products p ON p.id = i.product_id
    LEFT JOIN customers c ON c.id = j.customer_id LEFT JOIN vehicles v ON v.id = j.vehicle_id
    WHERE j.status = 'completed' AND DATE(j.completed_at) BETWEEN :from AND :to AND i.delivered_qty > i.returned_qty
    ORDER BY j.completed_at DESC, j.id DESC, i.id`, { replacements: rep, ...SELECT });
  const list = rows.map((r) => ({ ...r, qty: n(r.qty), revenue: n(r.revenue), cost: n(r.cost) }));
  const by = new Map();
  for (const r of list) {
    const x = by.get(r.product_id) || by.set(r.product_id, { product_id: r.product_id, sku: r.sku, name: r.name, unit: r.unit, qty: 0, jobs: new Set(), revenue: 0, cost: 0 }).get(r.product_id);
    x.qty += r.qty; x.jobs.add(r.job_id); x.revenue += r.revenue; x.cost += r.cost;
  }
  const by_product = [...by.values()].map((x) => ({ ...x, jobs: x.jobs.size, profit: x.revenue - x.cost })).sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
  const total = { jobs: new Set(list.map((r) => r.job_id)).size, qty: 0, revenue: 0, cost: 0 };
  for (const r of list) { total.qty += r.qty; total.revenue += r.revenue; total.cost += r.cost; }
  total.profit = total.revenue - total.cost;
  return { ...rep, total, by_product, rows: list };
}

/**
 * รายการที่ถูกยกเลิก: จากบันทึกการใช้งาน (action void / cancel) ในช่วงวันที่ยกเลิก · ใคร เมื่อไร เหตุผล ยอดเงิน
 * ยอดอ่านจากเอกสารต้นทาง: THB = สตางค์ (amount_thb) · เอกสารสกุลอื่น (PO, จ่าย supplier, โอนเงิน) = ยอด + สกุล
 */
const VOID_DOCS = {
  sales_order: "SELECT id, number, ROUND(total_thb * 100) AS amount_thb, NULL AS amount, NULL AS currency FROM sales_orders WHERE id IN (:ids)",
  payment: "SELECT id, number, ROUND(total_thb * 100) AS amount_thb, NULL AS amount, NULL AS currency FROM payments WHERE id IN (:ids)",
  quotation: "SELECT id, number, ROUND(total_thb * 100) AS amount_thb, NULL AS amount, NULL AS currency FROM quotations WHERE id IN (:ids)",
  finance_entry: "SELECT id, number, ROUND(amount_thb * 100) AS amount_thb, amount, currency FROM finance_entries WHERE id IN (:ids)",
  supplier_payment: "SELECT id, number, ROUND(amount_thb * 100) AS amount_thb, amount, currency FROM supplier_payments WHERE id IN (:ids)",
  purchase_order: "SELECT id, number, NULL AS amount_thb, total_amount AS amount, currency FROM purchase_orders WHERE id IN (:ids)",
  account_transfer: "SELECT id, number, ROUND(from_amount_thb * 100) AS amount_thb, from_amount AS amount, from_currency AS currency FROM account_transfers WHERE id IN (:ids)",
  job_order: "SELECT id, number, NULL AS amount_thb, NULL AS amount, NULL AS currency FROM job_orders WHERE id IN (:ids)",
};
async function voids(query) {
  const rep = range(query);
  // ค่าเริ่มต้น 1,000 แถว (หน้ารายงาน) · ชุดข้อมูลบัญชีขอได้ถึง 50,000
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 1000, 1), 50000);
  const logs = await sequelize.query(`
    SELECT a.id, a.action, a.entity, a.entity_id, a.detail, a.created_at, u.full_name AS user_name
    FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.action IN ('void', 'cancel') AND a.created_at BETWEEN :fromTs AND :toTs
    ORDER BY a.created_at DESC, a.id DESC LIMIT :limit`, { replacements: { fromTs: `${rep.from} 00:00:00`, toTs: `${rep.to} 23:59:59`, limit }, ...SELECT });
  const docs = new Map();
  for (const [entity, sql] of Object.entries(VOID_DOCS)) {
    const ids = [...new Set(logs.filter((l) => l.entity === entity && l.entity_id).map((l) => l.entity_id))];
    if (!ids.length) continue;
    for (const d of await sequelize.query(sql, { replacements: { ids }, ...SELECT })) docs.set(`${entity}:${d.id}`, d);
  }
  const rows = logs.map((l) => {
    const detail = typeof l.detail === 'string' ? JSON.parse(l.detail || 'null') : l.detail;
    const d = docs.get(`${l.entity}:${l.entity_id}`) || {};
    return {
      id: l.id, action: l.action, entity: l.entity, entity_id: l.entity_id, created_at: l.created_at, user_name: l.user_name,
      number: d.number || detail?.number || null, reason: detail?.reason || null,
      amount_thb: d.amount_thb === null || d.amount_thb === undefined ? null : n(d.amount_thb), amount: d.amount ?? null, currency: d.currency ?? null,
    };
  });
  const by_type = [...rows.reduce((m, r) => {
    const k = r.entity; const x = m.get(k) || m.set(k, { entity: k, count: 0, amount_thb: 0 }).get(k);
    x.count += 1; x.amount_thb += r.amount_thb || 0; return m;
  }, new Map()).values()].sort((a, b) => b.count - a.count);
  return { ...rep, rows, by_type, total: { count: rows.length, amount_thb: rows.reduce((a, r) => a + (r.amount_thb || 0), 0) } };
}

/**
 * ค่าคอมช่าง (R-4, กฎ R6 / RQ-3) — อ่านอย่างเดียว · ยอดเป็นสตางค์ THB
 * ฐาน = ค่าแรง (รายการบริการ) หลังส่วนลด ที่ส่งมอบในช่วงวันที่ หักค่าแรงที่คืนตามวันที่คืน (เหมือนรายงานยอดขาย C7) · ไม่คิดจากอะไหล่
 * บิลที่มีหลายใบงาน แบ่งฐานเท่ากันต่อใบงาน (C40) · ในใบงานแบ่งตาม share_bp ถ้าตั้งครบ ไม่ตั้ง = เท่ากัน
 * คอม = ฐานรวมของช่าง × commission_bp ÷ 10,000 ปัดครึ่งขึ้นเป็นสตางค์ (ต่อช่าง ไม่ใช่ต่องาน) · ค่าแรงไม่มีช่าง = unassigned
 */
async function commissions(query) {
  const rep = range(query);
  const sold = await sequelize.query(`
    SELECT d.order_id, ROUND(SUM(di.revenue_thb) * 100) AS amount, MAX(d.delivery_date) AS last_date
    FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id
    WHERE di.item_type = 'service' AND d.delivery_date BETWEEN :from AND :to GROUP BY d.order_id`, { replacements: rep, ...SELECT });
  const back = await sequelize.query(`
    SELECT r.order_id, ROUND(SUM(ri.amount_thb) * 100) AS amount, MAX(r.return_date) AS last_date
    FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id
    WHERE ri.product_id IS NULL AND r.return_date BETWEEN :from AND :to GROUP BY r.order_id`, { replacements: rep, ...SELECT });
  const orders = new Map();
  for (const x of sold) orders.set(x.order_id, { labour: n(x.amount), date: x.last_date });
  for (const x of back) {
    const o = orders.get(x.order_id) || { labour: 0, date: x.last_date };
    o.labour -= n(x.amount);
    if (x.last_date > o.date) o.date = x.last_date;
    orders.set(x.order_id, o);
  }
  const ids = [...orders.keys()];
  const crew = ids.length ? await sequelize.query(`
    SELECT j.id AS job_id, j.number, j.job_type, j.order_id, jt.user_id, jt.share_bp, o.number AS order_no
    FROM job_orders j JOIN job_technicians jt ON jt.job_id = j.id JOIN sales_orders o ON o.id = j.order_id
    WHERE j.order_id IN (:ids) AND j.status <> 'cancelled' ORDER BY j.id, jt.user_id`, { replacements: { ids }, ...SELECT }) : [];
  const jobsOf = new Map();
  for (const c of crew) {
    const jobs = jobsOf.get(c.order_id) || new Map();
    const j = jobs.get(c.job_id) || { job_id: c.job_id, number: c.number, job_type: c.job_type, order_no: c.order_no, techs: [] };
    j.techs.push({ user_id: c.user_id, share_bp: c.share_bp == null ? null : n(c.share_bp) });
    jobs.set(c.job_id, j);
    jobsOf.set(c.order_id, jobs);
  }
  // แบ่งยอดติดลบ (คืนมากกว่าส่งในช่วง) ด้วยค่าสัมบูรณ์แล้วใส่เครื่องหมายกลับ เศษสตางค์ไม่หาย
  const split = (total, weights) => money.allocate(Math.abs(total), weights).map((v) => (total < 0 ? -v : v));
  const per = new Map();
  let unassigned = 0;
  let labour = 0;
  for (const [orderId, o] of orders) {
    labour += o.labour;
    const jobs = [...(jobsOf.get(orderId)?.values() || [])];
    if (!jobs.length) { unassigned += o.labour; continue; }
    const jobBase = split(o.labour, jobs.map(() => 1));
    jobs.forEach((j, ji) => {
      const custom = j.techs.every((t) => t.share_bp != null) && j.techs.reduce((a, t) => a + t.share_bp, 0) === 10000;
      const parts = split(jobBase[ji], j.techs.map((t) => (custom ? t.share_bp : 1)));
      j.techs.forEach((t, ti) => {
        const row = per.get(t.user_id) || per.set(t.user_id, { user_id: t.user_id, base: 0, jobs: [] }).get(t.user_id);
        row.base += parts[ti];
        row.jobs.push({
          job_id: j.job_id, number: j.number, job_type: j.job_type, order_no: j.order_no, date: o.date, labour: jobBase[ji],
          share_bp: custom ? t.share_bp : Math.round(10000 / j.techs.length), custom, base: parts[ti],
        });
      });
    });
  }
  const uids = [...per.keys()];
  const users = uids.length ? await sequelize.query('SELECT id, full_name, role, commission_bp FROM users WHERE id IN (:uids)', { replacements: { uids }, ...SELECT }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const rows = [...per.values()].map((r) => {
    const u = byId.get(r.user_id) || {};
    const bp = n(u.commission_bp);
    return { ...r, full_name: u.full_name, role: u.role, commission_bp: bp, commission: money.mulDiv(r.base, bp, 10000), job_count: new Set(r.jobs.map((j) => j.job_id)).size };
  }).sort((a, b) => b.base - a.base);
  return {
    ...rep, labour, unassigned, rows,
    total: { base: rows.reduce((a, r) => a + r.base, 0), commission: rows.reduce((a, r) => a + r.commission, 0) },
  };
}

/**
 * งานซ่อม (R-4) — อ่านอย่างเดียว
 * open: งานที่ยังอยู่ในร้าน แยกตามขั้น (จำนวน, ยอดที่อนุมัติ, กี่วันแล้วของงานเก่าสุด) + รายการงาน
 * claims: บรรทัดเคลมประกัน (ซ่อมซ้ำ) ที่เพิ่มในช่วงวันที่ พร้อมงานเดิมที่ออกประกัน
 * delivered: งานซ่อมที่ส่งรถในช่วง · repeat_bp = งานที่มีเคลม ÷ งานที่ส่งรถ (basis point)
 */
const OPEN_STEPS = ['inspecting', 'awaiting_approval', 'awaiting_parts', 'repairing', 'ready'];
async function repairs(query) {
  const rep = range(query);
  const today = money.today();
  const open = await sequelize.query(`
    SELECT j.id, j.number, j.repair_status, j.created_at, j.promised_at, j.ready_at, c.name AS customer, v.plate,
           COALESCE((SELECT ROUND(SUM(l.line_total_thb) * 100) FROM job_estimate_lines l WHERE l.job_id = j.id AND l.status = 'approved'), 0) AS approved
    FROM job_orders j LEFT JOIN customers c ON c.id = j.customer_id LEFT JOIN vehicles v ON v.id = j.vehicle_id
    WHERE j.job_type = 'repair' AND j.repair_status IN (:steps) ORDER BY j.created_at`, { replacements: { steps: OPEN_STEPS }, ...SELECT });
  // วันในร้าน นับตามวันที่ลาว (+07:00)
  const localDay = (d) => new Date(new Date(d).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  const openRows = open.map((j) => ({ ...j, approved: n(j.approved), days: daysBetween(localDay(j.created_at), today) }));
  const steps = OPEN_STEPS.map((k) => {
    const list = openRows.filter((j) => j.repair_status === k);
    return { status: k, jobs: list.length, approved: list.reduce((a, j) => a + j.approved, 0), oldest_days: list.length ? Math.max(...list.map((j) => j.days)) : null };
  });
  const claims = await sequelize.query(`
    SELECT l.id, l.description, l.line_type, l.status, l.created_at, j.id AS job_id, j.number, j.odometer_in, v.plate, c.name AS customer,
           w.description AS warranty, w.start_date, w.end_date, w.start_km, w.end_km, oj.id AS origin_job_id, oj.number AS origin_number
    FROM job_estimate_lines l JOIN job_orders j ON j.id = l.job_id JOIN warranties w ON w.id = l.warranty_id
    LEFT JOIN job_orders oj ON oj.id = w.job_id LEFT JOIN vehicles v ON v.id = j.vehicle_id LEFT JOIN customers c ON c.id = j.customer_id
    WHERE l.warranty_id IS NOT NULL AND j.status <> 'cancelled' ORDER BY l.created_at`, { ...SELECT });
  const inRange = claims.filter((x) => { const d = localDay(x.created_at); return d >= rep.from && d <= rep.to; });
  const done = await sequelize.query(`
    SELECT j.completed_at FROM job_orders j WHERE j.job_type = 'repair' AND j.repair_status = 'delivered' AND j.completed_at IS NOT NULL`, { ...SELECT });
  const delivered = done.filter((x) => { const d = localDay(x.completed_at); return d >= rep.from && d <= rep.to; }).length;
  const claimJobs = new Set(inRange.map((x) => x.job_id)).size;
  // A / RQ-27: ส่งรถคืนไม่ซ่อมในช่วง นับแยกจากยกเลิก ตามเหตุผล
  const back = await sequelize.query(`
    SELECT j.id, j.number, j.returned_at, j.return_reason, j.return_note, j.odometer_out, v.plate, c.name AS customer, u.full_name AS returned_by
    FROM job_orders j LEFT JOIN customers c ON c.id = j.customer_id LEFT JOIN vehicles v ON v.id = j.vehicle_id LEFT JOIN users u ON u.id = j.returned_by
    WHERE j.job_type = 'repair' AND j.returned_at IS NOT NULL ORDER BY j.returned_at`, { ...SELECT });
  const returnedRows = back.filter((x) => { const d = localDay(x.returned_at); return d >= rep.from && d <= rep.to; });
  const byReason = {};
  for (const x of returnedRows) byReason[x.return_reason] = (byReason[x.return_reason] || 0) + 1;
  return {
    ...rep, steps, open: openRows,
    returned: { total: returnedRows.length, by_reason: byReason, rows: returnedRows },
    claims: inRange.map((x) => ({
      ...x,
      days_after: x.start_date ? daysBetween(x.start_date, localDay(x.created_at)) : null,
      km_after: x.start_km != null && x.odometer_in != null ? n(x.odometer_in) - n(x.start_km) : null,
    })),
    delivered, claim_jobs: claimJobs, repeat_bp: delivered > 0 ? Math.round((claimJobs * 10000) / delivered) : null,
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
    out.receivable_thb = (await finance.receivables()).total_thb;
    out.payable = (await finance.payables()).totals;
    out.deposit_thb = (await finance.deposits()).total_thb;
  }
  if (can('stock.view')) out.low_stock = (await stock.balances({ low_only: true })).length;
  const [jobs] = await sequelize.query(`
    SELECT SUM(j.status = 'scheduled') AS scheduled, SUM(j.status = 'in_progress') AS in_progress,
           SUM(j.status IN ('scheduled','in_progress') AND DATE(j.scheduled_at) = :today) AS today,
           SUM(j.status IN ('scheduled','in_progress') AND j.scheduled_at < :todayStart) AS overdue
    FROM job_orders j ${can('jobs.view') ? '' : 'JOIN job_technicians jt ON jt.job_id = j.id AND jt.user_id = :uid'}
    WHERE j.job_type = 'install'`, // งานซ่อมนับแยก (กระดานงานซ่อม)
  { replacements: { today, todayStart: `${today} 00:00:00`, uid: user.id }, ...SELECT });
  out.jobs = { scheduled: n(jobs.scheduled), in_progress: n(jobs.in_progress), today: n(jobs.today), overdue: n(jobs.overdue) };
  if (can('sales.view')) {
    const [o] = await sequelize.query("SELECT COUNT(*) AS c FROM sales_orders WHERE status IN ('open','partial')", SELECT);
    out.open_orders = n(o.c);
  }
  return out;
}

module.exports = { sales, profit, topProducts, slowMoving, stockOnHand, lowStock, purchases, staff, breakdown, arAging, stockAging, purchasePrices, discounts, billProfit, jobParts, voids, commissions, repairs, dashboard };
