# Accessibility: what was checked and what still needs a person (UX close-out T6, 2026-11-28)

## 1. What was actually checked
| Type | Tool | Scope | Result |
|---|---|---|---|
| Automated DOM checks | Playwright + in-page checks (`measure` in the sweep script): buttons with no name, fields with no label, contrast below 4.5:1, text under 12px, letter-spacing on Lao, targets < 24px and < 40px on phone, horizontal overflow | 31 screens × 5 sizes (owner) + 6 roles | See the T5/T6 section in `docs/UX_CLOSEOUT.md` |
| Real keyboard | Playwright drives real Edge (Tab / Enter / Esc / arrow keys / Ctrl+K) | 16 scenarios | 16/16 (after fixing 2 issues, below) |
| **axe-core** | **Not used.** There is no axe in the project, and adding a dependency wasn't approved | — | Pending |
| **Real screen reader** | **Not tested.** No NVDA/JAWS/Narrator session was run with a person listening | — | Pending; use the checklist in section 3 |

## 2. Issues found by real keyboard testing and fixed this round
1. The logo link (sidebar / phone top bar) had no focus ring when reached with Tab. Fix: `:focus-visible` outline in `AppLayout.vue`.
2. Closing a dialog (Esc or the cancel button) dropped focus back to the top of the page. A keyboard user had to tab through everything again. Fix: `utils/dialogKeys.js` remembers which element opened the dialog and returns focus to it when the dialog closes. This covers every dialog, including `dlg-view` ones.

### The 16 keyboard scenarios
- Tab ×40 on 9 screens (/, /sell, /orders, /customers, /master, /reports, /repairs, /quotations/new, /settings): focus never drops to body, every stop is visible and has a focus ring.
- Ctrl+K opens search with focus in the input; Esc closes it.
- Add-customer dialog: focus moves inside, Tab ×25 stays inside the dialog; Esc closes it and focus returns to the "Add customer" button.
- 3-step form: Enter on Next / a step button changes the step, and step 2 puts focus in the search box right away.
- Master data: Enter on the left menu switches the section, sets `aria-current`, and the URL becomes `?tab=`.
- Phone master picker: Enter opens the list, arrow keys + Enter pick a section.
- Report tabs: ArrowRight moves along the tabs.

## 3. Manual screen reader checklist (NVDA on Windows, free)
Do this with a real person and record the results here.
- [ ] Log in: the username and password fields read out their labels; a wrong password reads out the error
- [ ] Sidebar: each menu item reads its name; the selected item says it's the current page
- [ ] POS page: the search box reads its label; adding an item announces the cart total change (live region)
- [ ] 3-step form: the step list reads "Steps" and announces "current step"; the error when there are no items is read immediately (`role=alert`)
- [ ] Dialogs: on open, the title is read; on close, focus is back on the button that opened it
- [ ] Data tables: column headers are read with each cell value; icon buttons in rows read their name (e.g. "Delete", "Edit")
- [ ] Notifications at the top centre (success / error) are read without moving focus
- [ ] Reports: KPI cards read a heading + number + unit; charts have a summary text or table
- [ ] Lao: NVDA has no good built-in Lao voice — check what voice the shop's machine has, and test Thai/English as a fallback

## 4. Remaining limits
- No testing on a real phone or tablet (emulation only).
- Contrast on images / charts (SVG) is not covered by the automated check.
