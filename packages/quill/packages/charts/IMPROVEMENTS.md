# quill-charts — improvement review

A code-quality review of `@posthog/quill-charts` focused on **simplification**, **architectural smells**, and **performance**.
Each finding names a code location, a category, a severity, the issue, and concrete fix instructions an agent can follow.

This is a _quality_ review, not a bug hunt — a handful of findings are correctness-adjacent and flagged as such (verify before acting).
Line numbers were accurate at the review commit (2026-07-02, pre-`d1fc022`) and drift as the package evolves — re-verify anchors before acting.

**This file is the working knowledge base for the improvement effort.**
It lives untracked in the main checkout on purpose (internal file-level critique; keep it out of the public repo).
When you finish a work session: mark shipped findings with ✅ + the PR number, correct any findings that verification disproved, and rewrite the "Next task" section for the following session.

## Status

- ✅ **Shipped — PR [#67636](https://github.com/PostHog/posthog/pull/67636):** the TimeSeries wrapper dedup (theme B's biggest item). `useTimeSeries` / `useGoalLines` in `charts/utils/use-time-series.ts`, `useTrendLineSeries` in `charts/utils/use-derived-series.ts`, derived-series modules moved from `TimeSeriesLineChart/utils/` to `charts/utils/`, and (after rebasing over the dual-axis PR #67525) multi-axis y-axis resolution folded into `useTimeSeries`. Three sp-swarm suggestions deferred on that PR: `chartSeries` naming, a direct `useTrendLineSeries` test, extracting the shared trend-line loop.
- ✅ **Verify-first correctness batch (2026-07-02, branch `posthog-code/quill-charts-correctness`) — all four findings verified as NOT live bugs; shipped only the safe cleanups they warranted.** Detail per finding in the "Next task" archive below. Code changes: consolidated the duplicated `0.5` dim-opacity constant into one exported `DIM_OPACITY` in `utils/comparison-dimming.ts` (imported by `charts/utils/derived-series.ts`), and documented why `columnSweep` (SlopeChart value labels) drops by position rather than magnitude. No behavior change; existing tests (`comparison-dimming.test.ts`, `derived-series.test.ts` — already pins hex→rgba dimming) stay green. This batch was low-stakes (the "potentially user-visible bugs" evaporated on verification) — take that as a lesson for prioritizing: reach for the perf/architecture themes (D/E/C) for real impact, not the correctness-adjacent Low items.
- ✅ **`theme.ts` churn fix (2026-07-02, branch `posthog-code/quill-charts-theme-churn`) — theme D's highest-leverage item.** `useChartTheme` rebuilt a fresh `ChartTheme` (new `colors` array) on _any_ watched `class`/`theme`/`data-theme` mutation on `<html>`/`<body>`; app chrome toggles those constantly, so every toggle handed each chart a new theme identity → scales/draw/`useColoredSeries` invalidated → full redraw of every chart on the page. Fix: added `sameTheme(prev, next)` and a functional `setTheme` updater that returns `prev` when the vars are unchanged, so React bails out. Real theme switches still repaint. Test (`theme.test.ts`) pins both branches (stable ref on unrelated mutation; new ref on real var change) and was verified to fail without the fix. **This also resolves the `chart-shell.tsx` `useColoredSeries` reallocation (theme D)** — with a stable `theme.colors` reference, `useColoredSeries` no longer reallocates on unrelated mutations. Full charts suite (1511 tests) green.
- Everything else below is not started.

### Verified-not-a-bug outcomes (this batch)

1. **`dimHex` no-op on `var()` colors — NOT a live bug.** Every real consumer resolves to **hex** before the color reaches dimming: the `--data-color-*` tokens are all hex literals (`packages/quill/packages/tokens/src/data-viz.ts`, `frontend/src/styles/base.scss`), so the default palette (`themeFromCssVars` → `getComputedStyle`), trends (`getColorFromToken` → theme presets, hex), and data-viz/SQL (`getSeriesColor` → computed `--data-color-N`, hex) all pass hex. Comparison + trend-line dimming works today. Separately: comparison dimming (`applyComparisonDimming`) is wired only into `TimeSeriesLineChart` (via `use-derived-series`), and trend lines are overlay **line** series — so dimmed colors only ever reach line strokes and DOM swatches, never `d3Color`/bar-highlight. Consolidated the constant; did **not** rewrite the hex path to `color-mix`: it'd churn a working, tested path for inputs no consumer passes, and `color-mix(... var() ...)` still can't render on canvas anyway. **New deeper finding worth a future look:** the `Series.color` type + charts CLAUDE.md document `var(--…)` as supported, but canvas 2D `fillStyle`/`strokeStyle` can't resolve custom properties (no element context) — a raw `var()` series color likely doesn't render at all. Verify empirically; if confirmed, fix by resolving `var()` at the coloring boundary (`useColoredSeries`) and correct the docs.
2. **Legend palette/exclusion — verified correct.** `legendItemsFromSeries` uses the original loop index `i` for the palette fallback (the loop `continue`s past excluded series but `i` keeps counting), matching `useColoredSeries`' original-index assignment — no swatch/canvas desync. In practice the legend receives already-`ResolvedSeries` (colors set), so `s.color || fallback` never hits the fallback; dropping `visibility.excluded` series from the legend is intended (caller-excluded). No test added — the fallback is effectively dead defensive code, so a test would pin non-behavior (fails the `/writing-tests` value gate).
3. **`buildBarValueScale` baseline drift — benign, dismissed.** The only reachable degenerate case for bars is all-zero data (bars pin `min`→0 when `range.min>0` and `max`→0 when `range.max<0`, so `min===max` implies both are 0), and both `buildBarValueScale` (`max = min+1`) and `buildValueScale`'s log fallback bracket it to `[0, 1]` — identical output. The log branches also both route through `niceLogDomain(minPositive, max)` for positive data. It's pure DRY, not correctness; routing bars through `buildValueScale` carries real behavior risk (`.nice()` in the fallback, `padValueRange` interaction, `floatBaseline`). Defer to the cartesian extraction batch.
4. **SlopeChart collision divergence — documented, not unified.** `columnSweep` (value labels) legitimately differs from `nonCollidingKeys` (series/slice labels): value labels sit in a single fixed-x column whose only sensible order is top-to-bottom and carry no cross-label significance score, so magnitude priority would be arbitrary. Added a comment at `columnSweep` explaining the divergence; no behavior change.

## Next task — cartesian extraction batch (theme B/C, Medium)

The verify-first correctness batch is done (all dismissed/documented — see Status). This batch is the structural-dedup work that was on deck: extract the shared helpers that delete the most duplication across `LineChart`/`BarChart`/`ComboChart`. These are refactors — behavior must stay identical, so lean on the existing chart tests plus a targeted unit test per extracted helper.

Do these as one PR (or split if the diff grows past ~400 LOC):

1. **`withPercentConfig(config, isPercent)`** in `core` — the percent-stack `chartConfig` builder is duplicated at `LineChart.tsx:107-116` and `BarChart.tsx:135-144` (identical config spread + `${Math.round(v*100)}%` formatter, differing only in the percent predicate). Extract once; both call it.
2. **`useStackedValueResolvers(stackedData)`** in `core` — the `resolveValue`/`resolvePositionValue`/`resolveBottomValue` memo triple repeats at `LineChart.tsx:243-244`, `BarChart.tsx:346-348`, `ComboChart.tsx:317-319`.
3. **`drawLineSeriesHover(...)`** in `canvas-renderer.ts` — `LineChart.tsx:204-239` and `ComboChart.tsx:297-308` re-implement the hover-point mapper though they share `drawLineSeriesLayer` for the static pass. While here, fold in the LineChart micro-opt: have `closestHoverSeriesKey` return the winning `{ key, y }` so the draw mapper reuses the y-pixel instead of recomputing (`LineChart.tsx:211-236`).
4. **`drawBarHighlightForSeries(ctx, series, bar, radius)`** in `canvas-renderer.ts` — the `barColorAt` → `d3Color(...).darker(BAR_HIGHLIGHT_DARKEN)` → `drawBarHighlight` recipe is copied verbatim at `ComboChart.tsx:291-293` and `draw-bar-chart.ts:221-223`. Combo re-imports `d3Color`/`BAR_HIGHLIGHT_DARKEN`/`barColorAt`/`drawBarHighlight` only to reproduce it. Ideally also route Combo bar-hover through BarChart's `resolveBarHoverItems`/`drawBarHoverItems` so ComboChart's `drawHover` stops computing each hovered bar's geometry twice per frame (`ComboChart.tsx:259-295`).

Re-verify all line-number anchors before editing — they drift. Verify each anchor still matches by reading the file, since these numbers predate this batch's commits.

Session mechanics: work in a branch prefixed `posthog-code/`; verify with `pnpm --dir <repo>/packages/quill/packages/charts exec tsc -p tsconfig.build.json --noEmit` and `pnpm --dir <repo>/frontend exec jest --testPathPattern 'packages/quill/packages/charts'` (the package's own jest invocation doesn't work — tests run under the frontend jest config); format with `npx oxfmt` from the repo root. Invoke `/writing-tests` before adding tests. After shipping, run `/sp-ship` and update this file's Status.

**On deck after this:** the `scales._private` typed side-channel (theme C), the options-object refactor for `buildTooltipContext` / `buildBarValueScale` (theme A), then the hot-path perf batch (theme observer diffing, `measureLabelWidth` cache, `AxisLabels`/`ValueLabels` memoization, hatch-pattern DPR cache).

## Architecture at a glance

The library is well-layered and, overall, in good shape:

- **`core/Chart`** is the base cartesian orchestrator. It owns a dual-canvas setup (a static layer + a hover overlay), computes margins → scales → interaction → draw, and exposes three seams that every chart type plugs into: `createScales`, `drawStatic`, `drawHover`.
- **`core/RadialChart`** is the parallel base for pie/donut, sharing the same `useChartCanvas` / `useChartDraw` / `ChartShell` / tooltip-lifecycle spine with its own interaction hook.
- **Chart types** (`LineChart`, `BarChart`, `ComboChart`, `BoxPlot`, `SlopeChart`, `Sparkline`, `PieChart`) supply the three seams; `TimeSeries*` variants wrap the cartesian charts and add date-axis chrome, goal lines, legends, and derived series.
- **`core/canvas-renderer`** holds the shared low-level canvas primitives (lines, areas, bars, boxes, grid, crosshair, highlights).
- **Overlays** (`AxisLabels`, `AxisTitles`, `ValueLabels`, `ReferenceLine`, `Tooltip`, `TrendLineOverlay`, …) are React components that read layout/scales from context and paint absolutely-positioned DOM/SVG over the canvas.
- **D3** powers scales/shape; the canvas does the drawing; React owns overlays and composition.

The design is sound. The improvements below cluster into a few recurring themes rather than one-off defects.

## Cross-cutting themes (highest leverage)

These patterns repeat across many files. Fixing the pattern once (via a shared helper) resolves a whole class of findings.

### A. Long positional / prop-mirrored signatures that must be edited in lockstep

`buildTooltipContext` takes **14 positional params** (8 optional, several `undefined`-filled at call sites) and is called from two places with the argument list spelled out twice.
`buildBarValueScale` takes **8 positional args** with an `undefined` filler.
`Chart.tsx` destructures ~9 tooltip-config fields only to re-assemble them into `DefaultTooltip` and manually mirror all of them in a memo dep array.
Each of these forces a change to be made in 2–4 synchronized places, and a missed spot silently pins a stale value.

**Fix pattern:** convert to a single options object; pass the whole config sub-object as one memo dependency where it's already referentially stable.

### B. Duplicated "chrome" and wiring across sibling charts

The three `TimeSeries*` wrappers repeat a near-verbatim preamble (tick formatters, legend, value-label allowlist, goal-line reference lines, `valueDomain`) and an identical render tail.
The `trendSeries` memo is byte-for-byte identical in `TimeSeriesBarChart` and `TimeSeriesComboChart`.
The percent-stack `chartConfig` memo is duplicated between `LineChart` and `BarChart`.
The `resolveValue` / `resolvePositionValue` / `resolveBottomValue` memo triple is repeated in all three cartesian charts.

**Fix pattern:** extract shared hooks (`useTimeSeriesChrome`, `useTrendLineSeries`, `useStackedValueResolvers`, `withPercentConfig`) so the wiring lives once.

### C. Type-unsafe `scales._private` smuggling

`LineChart`, `BarChart`, `ComboChart`, `RadialChart`, and `BoxPlot` each stash their real draw context in `ChartScales._private`, brand it with an interface, and re-extract it with an `as` cast in every draw/hover/tooltip/click callback (6+ casts in BarChart alone). This defeats the `ChartScales` contract and forces stub scale functions (`x: () => undefined, y: () => 0`).

**Fix pattern:** add a typed side-channel to `ChartDrawArgs` (or a generic `pack`/`unpack` helper keyed on one symbol) so charts pass a strongly-typed payload instead of casting.

### D. Recomputation on high-frequency events (hover / scroll / class mutations)

Several React overlays do proportional-to-chart-size work on every mousemove or on unrelated DOM mutations: `ValueLabels` re-maps the full label set on each hover; `DefaultTooltip` re-sorts/filters/reduces rows on every scroll-fade `setState`; `useChartTheme` re-reads all CSS vars and returns a new theme object on _any_ class/attr change on `<html>`/`<body>`; `AxisLabels`' common vertical y-tick path is unmemoized while the horizontal path is memoized.

**Fix pattern:** memoize the derived data keyed on its real inputs; memoize/diff before `setState` so unrelated events don't churn chart renders; split hovered-only work into a memoized child.

### E. Unmemoized / duplicated text measurement in the layout path

`measureLabelWidth` sets `ctx.font` and calls `measureText` with no cache, while `truncateToWidth` calls it O(log n) times per label and gutter/margin computation re-measures the same low-cardinality tick strings on every layout pass. `useChartMargins` also rebuilds a throwaway d3 scale + re-measures ticks up to three times per render.

**Fix pattern:** add a `Map`-based cache in `measureLabelWidth` keyed on `font + text`; hoist the duplicate `widestValueLabelWidth` computation.

---

## Findings by subsystem

Severity: **High** = clear, high-value; **Medium** = worth doing; **Low** = cleanup / nice-to-have.

### Core rendering pipeline

#### `core/Chart.tsx`

- **[Performance/Simplification · Medium] `Chart.tsx:231-239` — `composedDrawHover` memo lists `drawHoverRef.current` as a dependency, defeating the `useLatest` ref.**
  The closure already reads `.current` lazily; including it in deps means the memo recomputes on every `drawHover` identity change — exactly what the ref was introduced to absorb — re-running the hover draw effect.
  _Fix:_ remove `drawHoverRef.current` (and `drawHoverRef`) from the dep array.

- **[Architecture · Low] `Chart.tsx:118-152,155-178` — tooltip config is destructured into 9 locals and mirrored in a memo dep array.**
  Adding a tooltip-config field requires edits in three places (destructure, JSX, deps); a missed dep pins a stale formatter.
  _Fix:_ pass `config.tooltip` as one memo dependency and spread the subset into `DefaultTooltip`; dep array becomes `[renderTooltipProp, tooltipConfig]`.

- **[Performance · Low] `Chart.tsx:208` + `hooks/useResolvedYFormatters.ts:15-18` — the y-formatter memo depends on the whole `scales` object but only needs the ticks.**
  Rebuilds the formatter on every resize.
  _Fix:_ depend on the memoized `scales?.yTicks()` result instead of `scales`. Low priority.

#### `core/hooks/useChartCanvas.ts`

- **[Simplification · Medium] `useChartCanvas.ts:109-115` — dep array `[margins.left, margins.right, margins.top, margins.bottom, margins]` is redundant.**
  `useChartMargins` already returns a stable reference keyed on the values.
  _Fix:_ reduce to `[margins]`.

- **[Performance · Low] `useChartCanvas.ts:64-89` — `updateSize` calls `setCanvasState` on every ResizeObserver tick even when the rect is unchanged.**
  Each call creates a new state → new `dimensions` → invalidates scales, the draw pipeline, and every context consumer; canvas resize also clears the bitmap.
  _Fix:_ compare the new rect w/h against `rectRef.current` and skip the state update (and the `sizeCanvas` clear) when unchanged.

#### `core/hooks/useChartDraw.ts` + `useHoverAnimation.ts`

- **[Simplification/Architecture · Low] `useChartDraw.ts:51-86` and `useHoverAnimation.ts:52-135` — both effects hand-roll the same RAF-cancel + `clearAndPrepare` + `ctx.restore` scaffolding.**
  _Fix:_ extract a `useCanvasRafDraw(ctx, dimensions, draw, deps)` wrapper owning the rafRef, cleanup, and clear/restore.

- **[Architecture · Low] `useChartDraw.ts` (whole file) — thin pass-through that forwards ~10 props verbatim to `useHoverAnimation`.**
  _Fix:_ have `Chart.tsx` call a `useStaticDraw` + `useHoverAnimation` pair directly, or share one options type between the two sub-hooks.

- **[Simplification · Low] `useHoverAnimation.ts:92-93,112-113` — the progress formula is duplicated twice per tick.**
  _Fix:_ extract `const progressFrom = (start) => hoverAnimationMs > 0 ? Math.min(1, (now - start)/hoverAnimationMs) : 1`.

#### `core/hooks/useChartMargins.ts`

- **[Performance · Medium] `useChartMargins.ts:70-86` (called at 153, 161, and per-axis at 194) — `widestValueLabelWidth` rebuilds a d3 scale + re-measures every tick up to three times per render.**
  The horizontal case (line 161) duplicates the vertical computation with the same inputs.
  _Fix:_ hoist the horizontal value-label width into one `useMemo`; ensure `measureLabelWidth` caches (see theme E).

- **[Simplification · Low] `useChartMargins.ts:172-202` — `gutterReserves` builds a per-axis bucket map, then also calls `orderedAxisPositions` which re-scans the series.**
  _Fix:_ have `orderedAxisPositions` return the grouped buckets alongside the order so one traversal serves both.

#### `core/canvas-renderer.ts`

- **[Architecture/Performance · Medium] `canvas-renderer.ts:156-191` — `getHatchPattern` cache is keyed only by color, never invalidated, and never DPR-aware.**
  The pattern tile is rasterized at creation-time DPR; a chart re-created at a different `devicePixelRatio` (headless export path) renders the hatch at the wrong density. The map also grows unbounded (one entry per color ever seen).
  _Fix:_ key by `color + DPR`, build the tile at device resolution (scale `size`/`lineWidth` by DPR), and bound the cache (LRU or clear on theme change).

- **[Performance · Low] `canvas-renderer.ts:275` — `getHatchPattern` is fetched inside `drawArea`'s per-segment loop, even for solid segments.**
  _Fix:_ hoist above the loop, guarded by `dashedFrom !== null || dashedTo !== null` (mirroring `drawBars:725`).

- **[Simplification · Low] `canvas-renderer.ts:978-1037` — `composeDrawHoverWithCrosshair` / `composeDrawHoverWithSelection` are always used nested together.**
  _Fix:_ optional — provide one `withHoverChrome(getDrawHover, options)` so `Chart.tsx` doesn't hand-nest two calls.

#### `core/chart-shell.tsx`

- **[Performance · Low] `chart-shell.tsx:77` — `useColoredSeries` reallocates every series object whenever `theme.colors` identity changes**, invalidating scales, the draw pipeline, and layout context (re-rendering all overlays).
  _Fix:_ ensure `useChartTheme` returns a stable `theme.colors` reference when the palette is unchanged (see theme D / `theme.ts`); or key `useColoredSeries` on a joined color string.

#### `core/ChartErrorBoundary.tsx`

- **[Architecture · Low] `ChartErrorBoundary.tsx:31-34` — unconditional `console.error` on every caught error.**
  Spams the host console/breadcrumbs even when the host passes `onError`.
  _Fix:_ only log when no `onError` is provided, or gate behind a dev check; always forward to `onError`.

### Scales & layout

#### `core/scales.ts`

- **[Architecture · Medium] `scales.ts:658-692` — `buildBarValueScale` re-implements the zero-baseline / degenerate / log logic that `buildValueScale` (183-248) is documented to centralize as the "single source of truth."**
  ⚠️ The "drift" is **benign** (verified 2026-07-02): bars pin `min`→0/`max`→0, so the only reachable `min===max` case is all-zero data, which both functions bracket to `[0, 1]`; the log branches both route through `niceLogDomain`. Pure DRY, not correctness — routing bars through `buildValueScale` risks behavior changes (`.nice()` fallback, `padValueRange`, `floatBaseline`). Deferred to the cartesian extraction batch.
  _Fix:_ route `buildBarValueScale` through `buildValueScale` (with `floatBaseline: false`), then apply `padValueRange`. If bars need different degenerate handling, document the divergence explicitly.

- **[Architecture · Medium] `scales.ts:658-692` (call sites 626-635, 644-653) — `buildBarValueScale` takes 8 positional args; one call passes `undefined` in the `stackedSeries` slot to reach later args.**
  _Fix:_ convert to an options object (matching sibling `buildValueScale`). See theme A.

- **[Simplification · Low] `scales.ts:45-73` (`seriesValueRange`) and `92-110` (`extendValueRange`) — identical min/max/minPositive fold body.**
  _Fix:_ extract a shared `accumulate(acc, v)` helper.

- **[Simplification · Low] `scales.ts:394-403` — `buildStackData`'s per-axis bucketing is a hand-inlined copy of `groupVisibleSeriesByAxis` (301-316).**
  _Fix:_ replace with `groupVisibleSeriesByAxis(visibleSeries)`.

- **[Performance · Low] `scales.ts:723` — `Math.max(...ticks.map(Math.abs))` uses the spread pattern the codebase avoids elsewhere.**
  Safe (ticks ≤ 11) but an inconsistent footgun.
  _Fix:_ `ticks.reduce((m, t) => Math.max(m, Math.abs(t)), 1)`.

#### `core/interaction.ts` + `hooks/useChartInteraction.ts`

- **[Architecture · Medium] `interaction.ts:86-112` — `buildTooltipContext` has 14 positional params; called with the list spelled out twice in `useChartInteraction.ts:103` and `201`.**
  A change to the arg list must be edited in both spots and can silently diverge.
  _Fix:_ convert to an options object (theme A) and extract a local `buildCtx(index, hoverPos, resolvers)` helper the mousemove and pinned-rebuild paths both call.

- **[Performance · Low] `interaction.ts:167` — `Math.min(...valuePixels)` / `Math.max(...)` spread on the mousemove hot path.**
  Allocation + spread per move; stack-overflow footgun on hundreds-of-series breakdowns.
  _Fix:_ track min/max inline while building `valuePixels`.

- **[Simplification/Performance · Low] `interaction.ts:202-218` — `buildPointClickData` does `filter` + `indexOf` + `map`, three scans; `indexOf` recovers an index it already had.**
  _Fix:_ single loop recording the first visible series and its index while building `crossSeriesData`.

#### `core/bar-layout.ts`

- **[Performance · Low-Medium] `bar-layout.ts:90-117` calling `computeBarAtIndex` (185-255) — the bulk-draw loop re-derives loop-invariant values (`isGrouped`, `bandwidth()`, per-series `valueScale`) on every index.**
  _Fix:_ hoist invariants once in `computeSeriesBars` and pass them down; keep `computeBarAtIndex` for the hover single-shot path but let it accept pre-resolved invariants. Measure first.

- **[Simplification · Low] `bar-layout.ts:20-54` — `cornersFor` has two near-mirror-image branch trees (cap vs baseline rounding).**
  _Fix:_ factor `roundSide(corners, isHorizontal, isPositive, towardBaseline)` and call once per flag.

#### `core/y-axis-gutters.ts`

- **[Simplification · Low] `y-axis-gutters.ts:46-61` (single-axis) vs `62-89` (multi-axis) — duplicated `Gutter` construction with a _real_ formatter-precedence divergence between the branches.**
  _Fix:_ extract a shared `makeGutter(...)` builder for the common fields; document the intentional formatter-precedence difference at the branch.

#### `utils/text-measure.ts`

- **[Performance · Medium] `text-measure.ts:25-32` — `measureLabelWidth` has no cache, yet `truncateToWidth` calls it O(log n) per label and gutter/margin recompute re-measures the same tick strings each layout.**
  _Fix:_ add a `Map<string, number>` cache keyed on `font + ' ' + text` (tick/label strings are low-cardinality). See theme E.

#### `core/label-collision.ts`

- **[Performance · Low] `label-collision.ts:23-33` — `nonCollidingKeys` is O(n²) (`kept.every` inside a sorted loop).**
  Fine for pie/slope (n ≤ ~20); flagged so the O(n²) stays a conscious choice.
  _Fix:_ only if a high-cardinality caller appears — replace with a sorted-by-x sweep with early break.

#### `core/combo-scales.ts`

- **[Performance · Low] `combo-scales.ts:97-103` — `axisValueSeries` always `.map`s a throwaway series array per axis, even when nothing is stacked.**
  _Fix:_ short-circuit to pass `axisSeries` straight through when `barLayout !== 'stacked'` or no stacked data.

### Cartesian chart types

#### Cross-cutting (LineChart / BarChart / ComboChart)

- **[Architecture · Medium] `_private` stash-and-narrow triplicated** — `LineChart.tsx:36-40,145-162`, `BarChart.tsx:197,299,357`, `BarTooltip.tsx:39`, `draw-bar-chart.ts:108`, `ComboChart.tsx:140,166,248`. Three brand interfaces + 6+ ad-hoc casts. See theme C.
  _Fix:_ generic `packRawScales<T>` / `unpackRawScales<T>` keyed on one symbol.

- **[Simplification/Architecture · Medium] duplicated percent-stack `chartConfig` builder** — `LineChart.tsx:107-116`, `BarChart.tsx:135-144`. Identical config spread + `${Math.round(v*100)}%` formatter, differing only in the percent predicate.
  _Fix:_ shared `withPercentConfig(config, isPercent)` in `core`.

- **[Architecture · Medium] line hover-point logic duplicated** — `LineChart.tsx:204-239` and `ComboChart.tsx:297-308` re-implement the hover mapper despite sharing `drawLineSeriesLayer` for the static pass.
  _Fix:_ extract `drawLineSeriesHover({ ctx, series, xFor, resolveY, index, backgroundColor, dataFor?, closestTo? })` in `canvas-renderer.ts`.

- **[Simplification · Low] `resolveValue`/`resolvePositionValue`/`resolveBottomValue` memo triple repeated** — `LineChart.tsx:243-244`, `BarChart.tsx:346-348`, `ComboChart.tsx:317-319`.
  _Fix:_ `useStackedValueResolvers(stackedData)` hook in `core`.

#### LineChart

- **[Performance · Low] `LineChart.tsx:211-236` — `closestHoverSeriesKey` resolves each series' y-pixel, then `drawLineHoverPoints`'s mapper recomputes x/y for the winner.**
  _Fix:_ have `closestHoverSeriesKey` return the winning `{ key, y }` so the draw mapper reuses it.

#### BarChart

- **[Performance · Medium] `resolve-bar-hover.ts:84-128` — with `roundStackEnds`, `barsAtCursor(...)` is drained twice (highlight items + `hoveredBandPills`), recomputing every bar rect.**
  _Fix:_ compute the band's bars once into a local array and derive both the items loop and stack-pill rects from it.

- **[Performance · Low] `bars-under-cursor.ts:158-201` — `findVisibleStackedSegment` always builds a `candidates` array + reduce every hover, though it only matters for the sparse overlap layout.**
  _Fix:_ gate candidate collection / the reduce behind `candidates.length > 1` (or the overlap-possible condition).

- **[Simplification/Performance · Low] `resolve-clicked-bar-series.ts:56,79` — `crossSeriesData.map(d => d.series)` built inline in both branches.**
  _Fix:_ hoist once above the branch.

- **[Simplification · Low] `BarChart.tsx:203-235` vs `ComboChart.tsx:143-154` — the grouped-vs-band `x` closure is duplicated.**
  _Fix:_ extract `bandXResolver(scales, layout, { isBarSeries? })`.

#### ComboChart

- **[Performance · Medium] `ComboChart.tsx:259-295` — `drawHover` computes each hovered bar's geometry twice per frame** (`resolveBarsAtCursor` → `barsAtCursor` produces hits, then the loop calls `computeBarAtIndex` again per hit).
  _Fix:_ yield `{ series, bar }` from the cursor resolver and highlight directly; ideally route Combo bar-hover through BarChart's `resolveBarHoverItems`/`drawBarHoverItems`.

- **[Architecture · Medium] `ComboChart.tsx:291-293` vs `draw-bar-chart.ts:221-223` — the bar-highlight recipe (`barColorAt` → `d3Color(...).darker(BAR_HIGHLIGHT_DARKEN)` → `drawBarHighlight`) is copied verbatim.**
  Combo re-imports `d3Color`, `BAR_HIGHLIGHT_DARKEN`, `barColorAt`, `drawBarHighlight` only to reproduce it.
  _Fix:_ extract `drawBarHighlightForSeries(ctx, series, bar, radius)` in `canvas-renderer.ts`; both charts call it.

- **[Architecture · Low] `ComboChart.tsx:211-221` vs `LineChart.tsx:188-199` — the unstacked-area fill/bottom defaults (`s.fill?.lowerData`, `!!s.fill`) are repeated across the two `drawLineSeriesLayer` calls.**
  _Fix:_ factor the shared defaults into named constants both sites reference; keep the intentional `zOrder`/stacked-tops differences.

### Time-series charts & statistics

#### The three `TimeSeries*` wrappers

_✅ All three findings in this subsection shipped in PR #67636 (hooks named `useTimeSeries`/`useGoalLines`/`useTrendLineSeries`; multi-axis resolution folded in after the dual-axis rebase)._

- **[Architecture · High] duplicated chrome wiring** — `TimeSeriesLineChart.tsx:122-146`, `TimeSeriesBarChart.tsx:104-124`, `TimeSeriesComboChart.tsx:99-117`. Near-verbatim preamble (tick formatters, legend, value-label allowlist, goal-line reference lines, `valueDomain`) + identical render tail; the three identical "Extend the value axis…" comment blocks are the tell.
  _Fix:_ extract `useTimeSeriesChrome(series, labels, theme, config)` returning the shared derived values, and optionally a `<TimeSeriesChrome>` presentational wrapper for the render tail. See theme B.

- **[Simplification · High] `trendSeries` memo duplicated verbatim** — `TimeSeriesBarChart.tsx:126-137` and `TimeSeriesComboChart.tsx:119-130` (a subset of what `useDerivedSeries` already does for lines).
  _Fix:_ extract `useTrendLineSeries(visibleSeries, trendLines)`; ideally reuse the same construction path as `useDerivedSeries`.

- **[Architecture · Medium] `TimeSeriesBarChart.tsx:26`, `TimeSeriesComboChart.tsx:26` import `buildTrendLineSeries`/`TrendLineConfig` from `../TimeSeriesLineChart/utils/derived-series`.**
  Shared statistics-overlay infra is nested under the Line chart, implying false ownership.
  _Fix:_ move `derived-series.ts` / `use-derived-series.ts` (or at least the trend-line pieces) to `src/charts/utils/`; re-export from the Line chart for back-compat.

#### `TimeSeriesLineChart/utils/use-derived-series.ts`

- **[Simplification · Medium] `use-derived-series.ts:135-178` — a hand-rolled `WeakMap` ref-id registry + monotonic counter generates string signatures purely so inline CI config arrays don't bust the memo.**
  Clever but obscure, untested in isolation, and leaks a growing id space.
  _Fix:_ for MA/TL/CMP (primitive fields) the signatures are fine; for CI, spread the array refs into the dep list or require callers to pass stable refs. If the registry stays, name it, comment it, and unit-test it.

- **[Simplification · Low] `use-derived-series.ts:54-61` — re-derives `hasDerived`/`hasComparisons` that the just-computed signatures already encode.**
  _Fix:_ early-return on `!ciSignature && !maSignature && !tlSignature && !cmpSignature`. Only worth folding in if the file is touched for the item above.

#### `utils/statistics.ts` + `derived-series.ts`

- **[Simplification · Medium] `statistics.ts:48-55` — `movingAverage` computes `start`, then recomputes `actualStart` from `end`, leaving `start` dead.**
  _Fix:_ compute window bounds once with a clear centered-then-clamped formula + a one-line comment; extract a shared `finiteValues`/`finitePairs` helper (also used by `trendLine`).

- **[Simplification · Medium] `derived-series.ts:98-117` (`exponentialTrend`) duplicates `statistics.ts:28-41` (`trendLine`)** — the `fitEnd` clamp + coord-build + regression + map pipeline, just in log-space, and lives in a different file from its sibling.
  _Fix:_ move `exponentialTrend` into `statistics.ts` beside `trendLine`; factor the shared `fitEnd` + finite-coord building into a private helper both call.

#### `utils/use-axis-formatters.ts`

- **[Simplification · Low] `use-axis-formatters.ts:70-79` and `131-135` — the six format fields are enumerated in two parallel lists (the "any set" guard and the memo deps).**
  Adding a format field means editing four lists.
  _Fix:_ define `const Y_FORMAT_FIELDS = [...] as const` and derive both the guard and deps from it.

#### `utils/format.ts`

- **[Architecture · Low] `format.ts:134-155` — `hexToRGB`/`hexToRGBA` are color utilities in a number/currency module; `hexToRGBA` is only used by `comparison-dimming.ts`.**
  _Fix:_ move them beside their consumer (or a dedicated `color.ts`); verify no other importers first.

#### `utils/comparison-dimming.ts` + `derived-series.ts`

- **[Architecture · Low] ✅ partially resolved (2026-07-02).** The two `0.5` constants are consolidated into one exported `DIM_OPACITY` in `comparison-dimming.ts` (imported by `derived-series.ts`). The "no-op on non-hex" concern was **verified benign** — every real consumer passes hex (tokens are hex literals; default palette / `getColorFromToken` / `getSeriesColor` all resolve to hex), so dimming works today. Not rewritten to `color-mix`: churns a working path for inputs nobody passes, and `var()` can't render on canvas regardless. See "Verified-not-a-bug outcomes" in Status for the deeper open question (does a raw `var()` series color render on canvas at all?).

#### `utils/dates.ts`

- **[Performance · Low] `dates.ts:134-145` + tick closures — `buildDayStartIndices` formats every date to `YYYY-MM-DD`, and the tick callback calls `.format(...)` per visible tick.**
  Already memoized one level up, so acceptable.
  _Fix:_ only if profiling shows it hot — compare day boundaries with numeric `year()/month()/date()` triples instead of string formatting.

#### `utils/goal-lines.ts`

- **[Simplification · Low] `goal-lines.ts:13-30,40-41` — `computeSeriesNonZeroMax` returns `0` fallback and the `displayIfCrossed` semantics are unobvious for all-negative series.**
  _Fix:_ add a brief comment on the "goal shows if within/below the data's peak" semantics; confirm all-negative behavior.

### Radial & specialty charts

#### `core/RadialChart.tsx` + `useRadialInteraction.ts`

- **[Simplification · Low] `useRadialInteraction.ts:28,156` — returns `hoverPosition`, but the only consumer (`RadialChart.tsx:107`) ignores it and hardcodes `hoverPosition: null`.**
  Dead API surface.
  _Fix:_ drop `hoverPosition` from the result type (pie `drawHover` only uses `hoverIndex`).

- **[Architecture · Medium] `RadialChart.tsx:95-105`, `PieChart.tsx:269-272`, `BoxPlot.tsx:27-33,224` — `_private.__radialChart` / `.__boxPlot` scales-smuggling with `as` casts and stubbed `x: () => undefined, y: () => 0`.** See theme C.
  _Fix:_ typed side-channel on `ChartDrawArgs`, or a shared `getLayoutFromArgs` extractor.

#### `core/radial-layout.ts`

- **[Performance/Simplification · Low] `radial-layout.ts:72-91` — `sliceAt` recomputes wraparound modular arithmetic on every hit-test; the normalized ranges are pure functions of the layout.**
  _Fix:_ precompute normalized `[start, end]` hit ranges into `PieSlice` at layout-build time. Low priority (small slice counts).

#### `charts/PieChart/*`

- **[Simplification · Low] `PieChart.tsx:179` — `drawHover` annotated `: boolean` instead of the shared `DrawHoverResult`.**
  _Fix:_ annotate with `DrawHoverResult`.

- **[Performance · Low] `PieChart.tsx:170-176`, `278-286` — per-slice options object literals allocated inside the draw loop.**
  _Fix:_ hoist shared options / pass low-level positional args. Low impact (small n).

- **[Simplification · Low] `SliceLabels.tsx:48-50`, `PieTooltip.tsx:16-18` — `formatPercent` copy-pasted; default `toLocaleString` value formatter duplicated across `PieChart`, `SliceLabels`, `PieTooltip`, `slope-data`.**
  _Fix:_ move `formatPercent` + the default value formatter into a shared util.

#### `charts/BoxPlot/BoxPlot.tsx`

- **[Architecture · Medium] `BoxPlot.tsx:125-182` — three separate passes over `series` (`adaptedSeries`, `valueRangeSeries`, `datumsByKey`/`seriesByKey`), each re-implementing the `visibility?.excluded` filter (also duplicated in `drawStatic`/`drawHover`/`seriesKeysAtCursor`).**
  _Fix:_ a single memoized `computeBoxPlotModel(series, labels)` pure helper returning `{ visibleKeys, datumsByKey, seriesByKey, adaptedSeries, valueRangeSeries }`.

- **[Performance · Low — verify] `BoxPlot.tsx:125-139` — `adaptedSeries` depends on `[series, labels.length]` while `Chart` receives full `labels`.**
  Probably safe (medians are positional) but a subtle coupling.
  _Fix:_ depend on `labels` for clarity, or comment why only length matters.

#### `charts/SlopeChart/*`

- **[Simplification/Correctness · Medium] ✅ documented (2026-07-02).** `columnSweep` (`SlopeValueLabels.tsx`) drops by _position_ while sibling `nonCollidingKeys` drops by _magnitude_ — verified this is a legitimate divergence (value labels are a single fixed-x column with no cross-label significance score) and added a comment explaining it rather than unifying.

- **[Simplification · Low] `SlopeChart.tsx:132-165` — one dense 30-line memo mixes five gutter concerns; the `visibleSeries.filter().map(valueFormatter)` pattern repeats three times.**
  _Fix:_ extract a pure `computeSlopeGutters(...)` into `slope-data.ts` and unit-test it.

- **[Performance · Low] `SlopeChart.tsx:133-134,176-195`, `SlopeValueLabels.tsx:70-83`, `slope-legend.ts:19-23` — `slopeStart`/`slopeEnd` recomputed in 4+ places.**
  Negligible for 2-point data; only worth threading a precomputed `[start, end]` if touched.

#### `charts/Sparkline/Sparkline.tsx` + `charts/utils/use-value-labels.ts`

- **[Architecture · Low] `Sparkline.tsx:62-65` — clean adapter; only caller footgun is unstable `labels` identity.** No change required; optionally document.

- **[Simplification · Low] `use-value-labels.ts:30-40` — `JSON.stringify` signature dep with `exhaustive-deps` disabled.**
  Correct but suppresses the lint.
  _Fix:_ recompute the `Set` from the parsed signature so no suppression is needed.

### Overlays, tooltip, legend, MetricCard, theming

#### `overlays/ValueLabels.tsx`

- **[Performance · Medium] `ValueLabels.tsx:470-547` — subscribes to `useChartHover()`, so it re-renders on every mousemove that crosses a band, re-running `visible.map(...)` (fresh style object + `transformFor` per label) though only the hovered label changes.**
  _Fix:_ extract the per-label `<div>` into a `React.memo` child taking `isHovered`, so only labels whose `isHovered` flipped re-render.

- **[Performance · Low] `ValueLabels.tsx:504-518` — `liftableIndices` allocates a `Set` per dataIndex just for cardinality-1 detection.**
  _Fix:_ use a `Map<number, number>` (first x seen) + a disqualified `Set`.

#### `overlays/AxisLabels.tsx`

- **[Performance · Medium] `AxisLabels.tsx:279,343-362` — the common vertical y-tick path runs `scales.yTicks()` + a sort + O(n²) collision pass + per-tick `Math.log10` unmemoized, while the horizontal path is already memoized.**
  _Fix:_ wrap the `yGutters.flatMap(...)` in a `useMemo` keyed on `[yGutters, axisColor]`.

- **[Simplification · Low] `AxisLabels.tsx:196-198` — `NO_POINTER_STYLE = {}` + `titleStyle()` over-engineers a conditional `pointerEvents`.**
  _Fix:_ inline `...(title ? { pointerEvents: 'auto' } : null)`.

#### `overlays/ReferenceLine.tsx`

- **[Architecture/Performance · Low] `ReferenceLine.tsx:94,142,214,263,279,307` — `useChartLayout()` is called two-to-three times down the component chain (axis, then scales/dimensions, then theme).**
  _Fix:_ read `useChartLayout()` once at the top and thread `scales`/`dimensions`/`theme` down as props.

- **[Simplification · Low] `ReferenceLine.tsx:96-100` — `resolveStyle` memo disables `exhaustive-deps` with a hand-maintained dep list for a trivial pure function.**
  _Fix:_ drop the `useMemo` and call `resolveStyle(variant, style)` directly.

#### `overlays/DefaultTooltip.tsx`

- **[Performance · Low-Medium] `DefaultTooltip.tsx:66-77` — `visible`/`rows`/`summable`/`total`/`findClosestSeriesKey` re-derived on every render, including every scroll-fade `setState`.**
  _Fix:_ memoize keyed on `[seriesData, sortedByValue, hideZeroRows, hoverPosition?.y]`.

- **[Architecture · Low] `DefaultTooltip.tsx:95-118` — auto-scroll effect keyed only on `[closestKey]` but reads live layout; won't re-scroll when `rows` changes without `closestKey` changing.**
  _Fix:_ add `rows` (or `rows.length`) to the dep array.

#### `overlays/Tooltip.tsx`

- **[Performance · Low] `Tooltip.tsx:46-64,77-79` — in `cursor` placement, `virtualReference` is recreated every mousemove, re-running the full floating-ui middleware (`flip`/`shift`) per frame.**
  _Fix:_ use floating-ui's `clientPoint` or throttle position updates to rAF. Low priority.

#### `components/Legend/legendItemsFromSeries.ts`

- **[Architecture · Medium — verify correctness] `legendItemsFromSeries.ts:7-15` — palette fallback uses the loop index while `continue`ing past excluded series, so swatch colors can desync from the canvas renderer's assignment; and skipping `visibility.excluded` may drop series the legend intends to show dimmed.**
  _Fix:_ verify against the canvas color assignment and the hidden-series-dimming intent; use a stable per-series index for the palette fallback, and don't skip excluded series if they should stay listed.

#### `components/MetricCard/useAnimatedNumber.ts`

- **[Simplification · Low] `useAnimatedNumber.ts:36` — `valueRef` in the effect dep array is a no-op (stable ref identity) and misleads readers.**
  _Fix:_ remove it; keep `[target, duration]`.

#### `core/theme.ts`

- **[Performance · Low-Medium] `theme.ts:98-110` — the `MutationObserver` fires a full CSS-var re-read (new `ChartTheme` identity → re-renders every chart) on _any_ class/attr change on `<html>`/`<body>`, not just theme switches; also does a redundant eager `reread()` on mount atop the `useState` initializer.**
  _Fix:_ shallow-compare the new theme against the previous and only `setTheme` on real change; drop the redundant mount `reread()`. This also fixes the `useColoredSeries` reallocation in theme D.

#### `overlays/TooltipSurface.tsx` + `internals.tsx`

- **[Architecture · Low] `TooltipSurface.tsx:6-7`, `ReferenceLine.tsx:310-311`, `internals.tsx:95-96` — the tooltip surface (background/color token + fallback + arrow) is re-implemented three ways, with `internals.tsx` using a _different_ token name.**
  _Fix:_ route `ReferenceLineView`'s label bubble and `ChangePillTooltip` through `TooltipSurface` (or a shared `useTooltipSurfaceStyle()`).

---

## Suggested order of work

Grouped so each PR is a coherent, reviewable unit. Do the shared-helper extractions first — they delete the most duplication and unblock the per-file cleanups.

**1. Shared-helper extractions (theme A + B + C) — biggest structural win**

- ✅ `useTimeSeries` (né `useTimeSeriesChrome`) + `useTrendLineSeries`, and move `derived-series.ts` to `charts/utils/` — shipped in PR #67636
- `withPercentConfig`, `useStackedValueResolvers`, `drawLineSeriesHover`, `drawBarHighlightForSeries` (cartesian duplication — Medium)
- typed side-channel replacing `scales._private` casts (theme C — Medium)
- options-object refactor for `buildTooltipContext` and `buildBarValueScale` (theme A — Medium)

**2. Correctness-adjacent — verify before acting**

- `legendItemsFromSeries` palette/exclusion desync (Medium)
- `comparison-dimming` no-op on `var(--…)` colors (Low)
- `buildBarValueScale` baseline drift vs `buildValueScale` (Medium)
- SlopeChart value-label vs series-label collision-priority divergence (Medium)

**3. Performance on high-frequency paths (theme D + E)**

- `measureLabelWidth` cache + hoist `useChartMargins` duplicate measurement (Medium)
- `theme.ts` diff-before-setState + drop eager re-read (Medium)
- `AxisLabels` memoize the vertical y-tick path (Medium)
- `ValueLabels` memoized per-label child (Medium)
- `getHatchPattern` DPR-aware + bounded cache (Medium)
- ComboChart / BarChart double `computeBarAtIndex` per hover frame (Medium)
- `Chart.tsx` `composedDrawHover` dep fix (Medium)

**4. Localized simplifications** — the remaining Low-severity items, batched per file when that file is already being touched above.
