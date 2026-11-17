# Reports — visual audit and plan (2026-11-17)

Owner's request: the Reports page is only numbers and tables. Add charts and better cards so the owner understands it at a glance.
Scope: **screens only**. Calculations, API, permissions and schema stay the same. Charts use data the API already returns. No new dependency (inline SVG, same as the Dashboard).

## Shared components (built)
| Component | Use |
|---|---|
| `components/charts/KpiCard.vue` | Number card: icon tile + label + value + top-right sparkline + share bar (progress) + description |
| `components/charts/BarChart.vue` | Vertical bars by period, stackable (products + services), hover shows values, every day/month in range (no sale = 0) |
| `components/charts/Waterfall.vue` | Waterfall chart for P&L: sales → −cost → gross profit → +other income → −expenses → net profit |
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
