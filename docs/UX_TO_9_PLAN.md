# Plan to lift UX scores: every screen ≥ 8.0, then aim for ≥ 9.5 (2026-11-28)

Starting point: project 7.55 · ≥ 8.0 on 5/31 screens · lowest: Stock 6.85, Settings 7.10, Purchases 7.10, Quotations 7.11, Customer page 7.13 (rubric and scores in `UX_FULL_AUDIT.md`)

## Why most screens are stuck at 7
Most screens get 7 in every category for the same reasons. They share central components, so fixing one component lifts many screens:

1. **List pages on phone** (`ListTable`, 10 screens): every field gets the same weight, label : value, 5–6 rows per entry → you see only 1.5 entries per screen, and you can't tell what matters.
2. **Desktop list pages**: the table stretches the full width with no main column, no sign that a row can be clicked (hover / chevron), active filters aren't shown as clearable chips, and there's no skeleton while loading.
3. **Detail pages** (bill, PO, job, repair job, customer page): no summary bar at the top showing status + amount due + the next action. Users have to read the whole page to know what to do next.
4. **Leftover accessibility**: the select-arrow icons (14 spots) and some checkboxes have no name.
5. **Screen-specific gaps**: Dashboard, Settings, Finance, Reports, Master data.

## Phase A: get every screen to ≥ 8.0 (UI only, no change to calculations / API / permissions / schema)
| # | Work | Screens | Lifts |
|---|---|---|---|
| A1 | Phone list cards: title + second line + badge + amount on the right, whole card tappable, chevron | S07 S09 S11 S17 S19 S20 S21 S23 S26 S28 | V L U R T |
| A2 | Desktop lists: bold main column / link, row hover + chevron, sticky header, active-filter chips + "clear all", skeleton, empty state with an action button | same as A1 | V U W S C |
| A3 | Detail-page header: status + amount due + one primary button, other actions under ⋮ (same pattern everywhere) | S08 S13 S16 S18 S22 | L U W F |
| A4 | Dashboard: chart labels, keyboard on cards, dense rows | S02 | U W T A C |
| A5 | Settings / Finance / Reports / Master data: per-screen fixes from a fresh critique | S23 S25 S26 S28 | per screen |
| A6 | Name every icon and checkbox, re-check contrast in both themes | whole system | A |

Measured after each step: sweep at 5 sizes × 7 roles, E2E, keyboard tests, comparison screenshots. Re-scored only with evidence.

## Phase B: aim for ≥ 9.0–9.5 (things I can verify myself)
- Keyboard shortcuts on lists (/ to search, ↑↓ to move, Enter to open), filters remembered per screen
- Wording reviewed on every screen in all 3 languages (plain staff language, consistent)
- Loading speed: every screen < 1 s on a cached reload, no layout shift
- Uniform feedback for success / failure / save / delete on every screen

## Phase C: what 9.5–10 needs and I can't confirm alone (owner / staff must help)
- Real use by staff on 3–5 core tasks (sale, check-in, PO, close of day), timed, with mistakes noted → fix what they hit
- Testing on the real phone / tablet / shop machine
- Screen reader testing (NVDA) against `A11Y_CHECKLIST.md`

**I won't give any screen 9.5+ without Phase C evidence**, because these scores are my own assessment. Without real users they could be too high.

## Limits
- No change to calculations, API, permissions or schema. If a point needs one, I'll explain and ask first.
- Write tests only on throwaway DBs. Don't touch the real DB or the owner's test DB.
- Commit after each phase. Push only when asked.

## Progress (2026-11-28)
- **Phase A done** (A1 phone cards, A2 primary column / hover / chevron / link targets, A3 detail headers, A5 TabsBar + single save, A6 labels + dialog fixes). Skipped: sticky table header, active-filter chips.
- **Phase B partly done**: list shortcuts `/` ↑↓ Enter, filters kept in the URL (Back / ← / refresh keep them), feedback checked on every save path, 3-language dictionary scanned (no mixed script or missing text). Not done: load speed under 1 s and layout shift on `/orders` and `/products` (0.12 / 0.10).
- Score 7.55 → **7.89**, screens ≥ 8.0: 5 → **9/31**. Details in `QA_REPORT.md` section 61.

### Next round to reach ≥ 8.0 everywhere
1. Lists, F at 7: chips for active filters + "clear all" (S07 S11 S17 S19 S21 S23 S26)
2. Detail pages, T at 7: item tables as labelled blocks on phone (S08 S13 S16 S22)
3. Screens untouched this round: POS S05, sale forms S06 S10 S12, check-in S15, help S27, reports S25, receipt S29, customer display S30, Dashboard S02 — fresh critique, then fix

## Progress, round 2 (2026-11-28)
- Done: active-filter chips + "clear all" on 7 lists, detail item tables as phone blocks (`v-stack`), one grouped report picker on phone, POS phone search row + pre-order button visible again
- Score 7.89 → **7.92**, ≥ 8.0: 9 → **15/31** (`QA_REPORT.md` section 62)
- Blocked without the owner: 5 screens held only by accessibility = 7 need an axe-core run (new devDependency, needs approval) or a real screen-reader test
- Still open: sale-form visuals (S06 S10 S12), payment/receive dialogs (S08 S16 S22), Dashboard S02, Reports S25 visuals/speed, Stock speed S20

## Progress, round 3 (2026-11-28)
- Done: sale-form step 1 layout (S06 S10 S12), payment/pay-supplier dialog feedback (S08 S16 S22), named form titles (S17 S26), empty phone sub-fields hidden (S20), desktop table skeleton (CLS ≤ 0.007), repair page one primary button, Dashboard small fixes
- Score 7.92 → **7.97**, ≥ 8.0: 15 → **24/31** (`QA_REPORT.md` section 63)
- Left: 5 screens blocked only by accessibility = 7 (axe-core needs owner approval, or real screen reader) · Dashboard S02 and Reports S25 need a focused redesign pass

## Progress, axe round (2026-11-28)
- axe-core approved and added (devDependency). 690 → 0 violations across 31 screens × 2 widths × 2 themes + 6 dialogs
- Score 7.97 → **7.98**, ≥ 8.0: 24 → **28/31** (`QA_REPORT.md` section 64). Accessibility capped at 8 until a real screen-reader pass (Phase C)
- Left below 8: Dashboard S02, Reports S25, Help S27

## Progress, round 4 (2026-11-30)
- Dashboard phone: 3 rows per card + view-all links (page 5156 → 4332 px). Reports phone: 2-column KPIs, sticky first table column. Help: module jump row
- Score 7.98 → **8.00**, ≥ 8.0: 28 → **30/31** (`QA_REPORT.md` section 65)
- Left below 8: Reports S25 7.8 (visual V 7, loading/empty states S 7) · above 9 needs Phase C (real users, devices, screen reader)

## Progress, round 5 (2026-11-30)
- Reports: long tables show 50 rows + show more (Excel / print keep all rows), loading skeleton, red only for loss
- Score 8.00 → **8.01**, ≥ 8.0: **31/31** (`QA_REPORT.md` section 66). Goal "every screen ≥ 8.0" reached
- Next for ≥ 9: Phase C (real users, real devices, screen reader) — cannot be done by automated checks alone
