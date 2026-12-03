# Graph Report - studio  (2026-12-03)

## Corpus Check
- 31 files · ~34,983 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 14 file(s) not represented in the graph (top: .woff2 11, (none) 3)

## Summary
- 374 nodes · 1221 edges · 13 communities (12 shown, 1 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 35 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `671ab0f4`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- supplements.js
- $
- prescription.js
- profile.js
- payments.js
- costsheets.js
- public.payment_requests
- dynamicButton
- counter.js
- logo-loader.js
- Lifora Studio
- vercel.json

## God Nodes (most connected - your core abstractions)
1. `$` - 134 edges
2. `toast()` - 37 edges
3. `dynamicButton()` - 29 edges
4. `init()` - 28 edges
5. `money()` - 22 edges
6. `renderRows()` - 20 edges
7. `downloadBlob()` - 18 edges
8. `counter()` - 16 edges
9. `init()` - 16 edges
10. `renderPaid()` - 15 edges

## Surprising Connections (you probably didn't know these)
- `filter()` --calls--> `$`  [EXTRACTED]
  assets/js/prices.js → assets/js/common.js
- `show()` --calls--> `$`  [EXTRACTED]
  assets/js/checkout.js → assets/js/common.js
- `drawQr()` --calls--> `$`  [EXTRACTED]
  assets/js/checkout.js → assets/js/common.js
- `renderDue()` --calls--> `$`  [EXTRACTED]
  assets/js/checkout.js → assets/js/common.js
- `renderDue()` --calls--> `toast()`  [EXTRACTED]
  assets/js/checkout.js → assets/js/common.js

## Import Cycles
- None detected.

## Communities (13 total, 1 thin omitted)

### Community 0 - "supplements.js"
Cohesion: 0.10
Nodes (58): addCustom(), addFromCatalogue(), autoBottles(), billDoc(), billed(), boot(), bottles(), BUILD (+50 more)

### Community 1 - "$"
Cohesion: 0.12
Nodes (47): $, clearSharedClient(), fontsReady(), frameScheduler(), ICON, imgCache, loaded, prettyDate() (+39 more)

### Community 2 - "prescription.js"
Cohesion: 0.12
Nodes (44): toast(), addRow(), blankRow(), buildPage(), buildPdf(), changed(), ddmmyyyy(), doctors() (+36 more)

### Community 3 - "profile.js"
Cohesion: 0.13
Nodes (43): loadImage(), readSharedClient(), writeSharedClient(), bmi(), C, cmToFtIn(), draw(), drawConditions() (+35 more)

### Community 4 - "payments.js"
Cohesion: 0.10
Nodes (38): buildGate(), reveal(), run(), signedInChip(), withLogoLoader(), checkoutLink(), db(), money() (+30 more)

### Community 5 - "costsheets.js"
Cohesion: 0.12
Nodes (37): canShareFiles(), downloadBlob(), costSheetPage(), ddmmyyyy(), el(), round2(), sheetTotals(), SUPPLIER (+29 more)

### Community 6 - "public.payment_requests"
Cohesion: 0.10
Nodes (19): public.get_checkout(), public.submit_payment_reference(), public.create_payment_request(), public.get_supplement_catalogue(), public.is_studio_admin(), public.is_studio_member(), public.mark_payment_paid(), public.save_supplement_order() (+11 more)

### Community 7 - "dynamicButton"
Cohesion: 0.21
Nodes (17): drawQr(), fetchRequest(), init(), LABELS, params, renderDue(), renderPaid(), setStage() (+9 more)

### Community 8 - "counter.js"
Cohesion: 0.25
Nodes (17): clamp(), counter(), set(), el(), format(), group(), isDigit(), makeDigit() (+9 more)

### Community 9 - "logo-loader.js"
Cohesion: 0.36
Nodes (10): FILL_PATHS, LOGO_VIEW_BOX, TRACE_PATH, logoTraceLoader(), complete(), finish(), setPhase(), showFill() (+2 more)

### Community 10 - "Lifora Studio"
Cohesion: 0.20
Nodes (9): Deploying, Design, Layout, Lifora Studio, Payments, Prescription, Running locally, Sign-in and roles (+1 more)

### Community 11 - "vercel.json"
Cohesion: 0.50
Nodes (3): cleanUrls, headers, redirects

## Knowledge Gaps
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `$` connect `$` to `supplements.js`, `prescription.js`, `profile.js`, `payments.js`, `costsheets.js`, `dynamicButton`?**
  _High betweenness centrality (0.316) - this node is a cross-community bridge._
- **Are the 4 inferred relationships involving `init()` (e.g. with `fit()` and `onPdf()`) actually correct?**
  _`init()` has 4 INFERRED edges - model-reasoned connections that need verification._
- **Should `supplements.js` be split into smaller, more focused modules?**
  _Cohesion score 0.10112994350282486 - nodes in this community are weakly interconnected._
- **Why does `toast()` connect `prescription.js` to `supplements.js`, `$`, `profile.js`, `payments.js`, `costsheets.js`, `dynamicButton`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `$` be split into smaller, more focused modules?**
  _Cohesion score 0.1196808510638298 - nodes in this community are weakly interconnected._
- **Why does `dynamicButton()` connect `dynamicButton` to `supplements.js`, `$`, `prescription.js`, `profile.js`, `payments.js`, `costsheets.js`?**
  _High betweenness centrality (0.029) - this node is a cross-community bridge._
- **Should `prescription.js` be split into smaller, more focused modules?**
  _Cohesion score 0.12173913043478261 - nodes in this community are weakly interconnected._