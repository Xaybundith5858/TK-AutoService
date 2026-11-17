# Reports — visual audit and plan (2026-11-17)

Owner's request: the Reports page is only numbers and tables. Add charts and better cards so the owner understands it at a glance.
Scope: **screens only**. Calculations, API, permissions and schema stay the same. Charts use data the API already returns. No new dependency (inline SVG, same as the Dashboard).

## Shared components (built)
| Component | Use |
|---|---|
| `components/charts/KpiCard.vue` | Number card: icon tile + label + value + top-right sparkline + share bar (progress) + description |
| `components/charts/BarChart.vue` | Vertical bars by period, stackable (products + services), hover shows values, every day/month in range (no sale = 0) |
| `components/charts/ProfitBreakdown.vue` | P&L: one 100% bar "where the money from sales goes" — cost / shop expenses / net profit, amount + % + "per 100" (replaced the waterfall, whose floating bars could be read as negative profit) |
| `components/charts/TrendChart.vue` | P&L trend: bars = sales, lines = gross / net profit, one axis, 0 line, hover shows expenses too |
| `components/charts/Spark.vue` | Small trend line in a card (no axis, direction only) |

Colors come from tokens only (`--c-navy`, `--c-violet`, `--c-success`, `--c-error`, `--c-warning`), so light and dark themes both work. Charts are hidden when printing (the statement/table prints instead). Percentages are display-only, computed from the server's totals.

## Samples built (owner approved 2026-11-17, "Yes, all tabs")
| Tab | Before | After |
|---|---|---|
| Sales | 4 plain cards + table | Cards with icon, sparkline, % share of sales, margin bar · stacked bar chart products/services by day/month/year · table kept |
| P&L | Statement on the left, empty right side | Statement kept · right: "From sales to net profit" waterfall + 3 ratio cards (gross margin, expenses to sales, net margin) with progress bars |

## Other tabs (done 2026-11-17)
| Tab | Planned visuals (data from the existing API) |
|---|---|
| Top products | Top 10 horizontal bars by sales value (toggle by quantity) beside the table |
| Sales by group | Horizontal bars of each group's share + margin bar per row · cards with progress |
| Staff | Bars per salesperson (sales) and per technician (jobs) |
| Profit per bill | Cards: loss bills as % of bills (progress) · chart of bill count by margin band (<0, 0–10, 10–20, 20–30, >30%) |
| Discount summary | Cards: discount rate, discounted bills / all bills (progress) · bars per salesperson |
| Parts used in jobs | Top 10 parts horizontal bars |
| Stock on hand | Cards with icon · top 10 stock value bars (cost permission only) |
| Out / low stock | Out vs low split into 2 cards with progress (out = red, low = amber) |
| Slow-moving stock | Cards: item count / stuck value |
| Stock age | One stacked bar of the age bands (quantity/value) + cards per band |
| Purchases | Bars per supplier (THB) |
| Purchase price history | Rise/fall badges (table stays the main view) |
| Daily close | Card per currency + money-in vs money-out bar per account |
| Voids | Cards per document type + share bar |
| Unpaid receivables (only when credit is on) | Stacked bar of overdue bands |

Rules: every tab uses `KpiCard` the same way, at most 1 chart per tab, the table always stays (Excel reads from the table), and empty data shows an empty state instead of an empty chart.

## Results (2026-11-17)
- Shared components added: `HBars.vue` (horizontal ranking bars) and `StackBar.vue` (single 100% bar + list of shares)
- All 17 tabs load at 375 / 768 / 1440 in Lao/Thai/English, light and dark: console errors 0, API errors 0, missing translation keys 0, horizontal overflow 0
- Excel: the reader (`utils/xlsx.js`) supports the new card (`.kpi-num`), skips charts (`.no-print`), and writes the shares from `StackBar` as rows
- Printing: charts are hidden; tables and the P&L statement print as before

## P&L redesign (2026-11-17, owner picked option A)
- Order: 4 KPI cards (net sales with product/service split, gross profit + margin, shop expenses + % of sales, net profit + net margin, each with a trend sparkline) → "where the money from sales goes" bar → sales and profit trend → statement + expenses by category + paid-in currencies
- Bar base = total income (sales + other income + kept deposits), so cost + expenses + net profit = 100% exactly. Loss: bar = cost + expenses, red line marks income, the overspent part is striped red, headline "Loss ฿X: spending is more than income", no profit segment
- API: `GET /reports/profit` adds read-only `trend_group` and `trend[]` (per day ≤ 62 days, per month ≤ 2 years, else per year) built from the same SQL as the totals. Existing fields unchanged. Test: trend sums = totals in THB/LAK/USD
- Checked: totals equal the independent SQL check (685,000.00 / 494,133.34 / 30,290.16 / 160,576.50, net margin 23.44%), loss and other-income cases by mocked response (no DB write), lo/th/en × light/dark × 1440/768/375: console errors 0, API errors 0, missing keys 0, overflow 0
- Note: with a multi-month range in LAK/USD, each period is rounded on its own, so the trend sum can differ from the total by 1 kip/cent (chart only; the statement uses the total)
