# Documentation sync checklist (UX close-out T1, 2026-11-28)

Use this file every time a screen changes. All screenshots come from the running app through Playwright (`tools/docs/screenshots.mjs`). Nothing is drawn by hand.

## 1. How to run it (throwaway DB only)

1. Reset the throwaway DB: `cd backend; $env:DB_NAME='tk_autoservice_docs_test'; node src/scripts/initDb.js --env=.env.test --reset`
2. Start backend 4103 and vite `--mode docs` 5183. The steps are in `docs/README.md` section 4.
3. `node tools/docs/seed-demo.mjs`. **New guard (`tools/docs/guard.mjs`):** before writing, it writes a random value into `tk_autoservice_docs_test` with MySQL, reads it back through `GET /api/users`, then restores the original value. If the value doesn't come back, it refuses. That covers the owner test DB, the real DB, and the backend at 4102 (tested: it refused).
4. `$env:DOCS_WEB='http://localhost:5183'; node tools/docs/screenshots.mjs` (filter: `node tools/docs/screenshots.mjs '^(jobs|master)$'`)
5. `node tools/docs/check-help.mjs` → `node tools/docs/qa-help.mjs` → `node tools/docs/manuals.mjs`
6. Slides: `node tools/docs/deck.mjs`, then `tools/docs/deck-export.ps1` (needs PowerPoint)

## 2. Results this round

| Item | Count | Result |
|---|---|---|
| Help articles checked | 28 (7 files) | `check-help` OK, 50 images referenced |
| Articles edited | 10 | preorder, quotations, customers, install-jobs, master-data, stock, purchase-detail, repair job, reports, finance |
| Screenshots captured | 67 | 57 replaced + 10 new (`*-items`, `*-review`, `mobile-master`, `mobile-orders`, `purchase-more`, `repair-more`) |
| Images new to articles | 10 | sell-order-items/review, quotation-new-review, job-new, job-new-review, mobile-master, purchase-more, repair-more (+ marks on report-sales, master) |
| PDF manuals regenerated | 18 | 15 Lao modules + full manuals lo 80 / th 80 / en 85 pages · `manuals.mjs` checks pages and images in every file |
| PDF check (PyMuPDF) | 18/18 | No near-empty pages (fewer than 120 characters and no image) · images under 600px are only the cover logo (512) and the phone screenshot (390, its real width) · pages from the pre-order and master manuals rendered and inspected visually |
| Help QA (`qa-help`) | 44/44 | Includes phone /help with no horizontal scroll, and the technician role can open it |
| Client deck | 19 slides | PPTX + PDF + 19 PNGs exported again |
| `docs/system-documentation` PDF | — | No screenshots, so not affected by this UI change |

### Text changed to match the new screens
- Pre-order / quotation / install job: 3-step form (customer & vehicle → items → review & save), Back/Next, can't continue without items, saving twice still creates one document.
- Master data: left menu in 4 groups. On a phone, a button picks the section.
- Reports: pick a group first (sales & profit / repairs & staff / products & stock / purchasing & cash).
- PO page and repair job: some commands moved into the ⋮ menu (with images).
- Customer page: buttons "Sell to this customer" and "Check in a car".
- Stock movements: product filter.
- Finance: the receivables tab is hidden when credit sales are off and nothing is owed.

## 3. Still outdated / not done
- 15 images were captured but are not used in any article or slide (spares): dashboard-full, finance-tab2/3, help-center, job-new-items, quotation-new-items, mobile-dashboard, mobile-help, mobile-orders, repair-diagnosis, report-commission/repairs/stock/voids, stock-adjustments. They are already current; they just aren't embedded.
- The help PDFs are generated on the developer machine. The shop machine gets them from `frontend/public/help/pdf/` with the next install package.

## 4. Screen-change checklist (use every time)
- [ ] Did the change touch a screen that has an image in `frontend/src/help/content/*.js`? (search for `src: '<name>'`)
- [ ] Do the `marks` in `screenshots.mjs` still point at elements that exist? (if a selector is missing, the mark doesn't appear)
- [ ] Do the article steps use `[[dict.key]]` so they always show the real button names?
- [ ] Run steps 3–6 above on the throwaway DB only
- [ ] Open 2–3 PDF pages and check that images aren't cut off at page breaks
