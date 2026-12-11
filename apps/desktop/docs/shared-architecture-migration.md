# Shared-Architecture Migration Path — Desktop Renderer

**Source:** [FEA-1516](https://app.closedloop.ai/closedloop-ai/features/FEA-1516) · [PLN-848](https://app.closedloop.ai/closedloop-ai/implementation-plans/PLN-848) · [PRD-430 FR6](https://app.closedloop.ai/closedloop-ai/prds/PRD-430) (US-090, AC-090.1)
**Workspace commit at initial categorization:** `2b16f47a6b5f2c3eb52a15a0db58d3607c92a069`
**Doc lifecycle:** Living document. Updated by feature PRs whenever a renderer route adopts (or deliberately defers) shared `@repo/design-system` components.

---

## What this is

A per-route inventory of the desktop renderer's adoption of shared components from `@repo/design-system` (workspace dep), with a sequencing rationale for which routes adopt first vs. later.

The desktop renderer (`apps/desktop/src/renderer/`) and the web app (`apps/app/`) share UI primitives through `@repo/design-system` as a workspace package. This doc identifies which renderer routes have started adoption, which should follow next, and which are deferred until upstream work lands.

There is no longer an automated per-export drift report: the static parity-drift detector (`apps/desktop/scripts/check-design-system-drift.mjs`) was retired ahead of the TypeScript 7 migration (it was a TS-compiler-API consumer, and its one hard signal duplicated `tsc`). This doc is now the source of truth for adoption — track the per-route narrative here.

## Foundations already in place

- `apps/desktop/src/renderer/main.tsx` wraps the app in `DesignSystemProvider` from `@repo/design-system`.
- `apps/desktop/vite.renderer.config.ts` chunks `@repo/design-system` as `vendor-ds`.
- The Turbo task graph (`turbo.json`) declares `desktop#build` / `desktop#test` / `desktop#typecheck` with `dependsOn: ["@repo/design-system#build", ...]` — a change in the design-system invalidates desktop tasks via the standard `--filter=...[origin/main]` pattern.
- Tailwind tokens are wired through the shared package; the renderer's `globals.css` consumes `@repo/design-system/styles/globals.css`.

These foundations mean per-route adoption is a matter of swapping local primitives for shared ones, not standing up new infrastructure.

## Categorization legend

- **early**: Active migration target. Route already consumes one or more design-system components and should keep absorbing primitives as they become useful. New work in this route should default to shared components.
- **deferred**: Route does not currently consume design-system components. Migration is sensible but not yet sequenced — typically because the route is a stub, the feature is pre-product, or the primitives aren't designed for this surface yet. (None today; every lazy-loaded route consumes at least one primitive.)
- **out-of-scope**: Route is desktop-specific and not a meaningful candidate for shared adoption. (None today; included for completeness if a future route emerges.)

## Route inventory

The route IDs match the `NavId` values in `apps/desktop/src/renderer/navigation/route-table.ts`, rendered by the `renderPage` switch in `apps/desktop/src/renderer/App.tsx`. Each page component is a `lazyWithRetry()`-loaded React module; `settings` is the exception, presented as a modal rather than a page. Files referenced are relative to `apps/desktop/src/renderer/`.

| Route ID | Component | Status | Current design-system specifiers | Notes |
|---|---|---|---|---|
| `dashboard` | `components/dashboard/DashboardPage.tsx` (wraps `FirstLaunchDashboard` in `DesktopInsightsProvider`) | early | `button` (in `first-launch-dashboard.tsx`) | Adopt KPI tile primitives as the dashboard fills out. |
| `sessions` | `components/sessions/SessionsView.tsx` | early | via `@repo/app/agents` session list components and hooks | Adoption is at the shared `@repo/app/agents` level. |
| `branches` | `components/branches/branches-view.tsx` | early | `sortable-column-header`; via `@repo/app/branches/components/branches-list-surface-v2` | Adoption is at the shared branches surface. |
| `documents` | `components/documents/documents-view.tsx` | early | `button`, `skeleton`; via `@repo/app/documents/components/index/documents-index-surface` | Adoption is at the shared documents index surface. |
| `agents` | `components/agents/agents-view.tsx` | early | via `@repo/app/agents/components/workspace/agents-list-surface-v2` | Adoption is at the shared agents surface. |
| `issues` | `components/issues/issues-view.tsx` | early | via `@repo/app/issues/components/issues-index-view` | Adoption is at the shared issues index. |
| `insights` | `components/insights/insights-view.tsx` | early | `button`, `card` | |
| `diagnostics` | `components/diagnostics/diagnostics-view.tsx` (renders `diagnostics-legacy-body.tsx`, which hosts `LogsPanel.tsx`) | early | alert, button, card, skeleton, tabs | Logs viewer is intentionally compact; adopt code-block, scroll-area, or empty-state primitives as the surface grows. |
| `help` | `components/help/help-view.tsx` | early | button, tooltip (in `help-on-this-button.tsx`) | Gated on the `docsHelp` Labs flag. |
| `settings` | `settings-v2/desktop-settings-v2-root.tsx` (the modal `DesktopSettingsModalHost` presents) | early | via `@repo/app/settings/v2` (settings shell and panel registry) | ISS-10246 deleted the legacy `SettingsPanel.tsx` this row used to name. |
| `(session-detail)` | `components/sessions/SessionDetailView.tsx` (non-nav route, opened on session click) | early | via `@repo/app/agents/components/detail` | |

## Sequencing rationale

1. **`early` routes proceed via opportunistic adoption.** When a feature PR touches one of these routes, replace any local primitive with the shared counterpart if one exists. No big-bang refactor required.
2. **No routes are currently `deferred`.** Every route in the table above consumes at least one design-system primitive or shared `@repo/app` surface. If a future route is added in a pre-product state (e.g. an `EmptyState`-only stub page), categorize it `deferred` and re-evaluate when acceptance criteria land.
3. **Routes that mount a shared `@repo/app` surface anchor the patterns.** When a new route needs a complex layout, table, or chart, look first at the shared surfaces `sessions`, `branches`, `documents` and `agents` mount.
4. **Composite components > primitives > local UI.** Prefer `composites/*` when one matches the use case, fall back to `primitives/*` when not, and only build a local component when neither exists.

## Updating this doc

This is a living document. When a renderer-route PR adopts a new design-system component:

1. Update the relevant row's "Current design-system specifiers" cell with the new specifier(s).
2. If a route moves from `deferred` to `early` (i.e. it adopts its first shared component), update the Status column and tighten the Notes cell.
3. Re-stamp the **Workspace commit at initial categorization** line at the top **only** if you are doing a full re-baseline; otherwise leave it as the historical anchor and reviewers can `git blame` rows for per-row freshness.

## What this doc deliberately does not cover

- **Coverage- or Storybook-based usage signal** — tracked in [FEA-1568](https://app.closedloop.ai/closedloop-ai/features/FEA-1568). This inventory is built from static `import` statements; it does not record which components are actually rendered at runtime.
- **Cross-surface merge-blocking CI gate** for shared-component changes — tracked in [FEA-1567](https://app.closedloop.ai/closedloop-ai/features/FEA-1567). The Turbo task graph already invalidates `desktop#build`/`#test` on `@repo/design-system` changes via `--filter=...[origin/main]`; this doc is not the place for that mechanic.
- **A componentization policy for the web app (`apps/app/`)** — symmetric work for the web side is not covered here; this doc is desktop-renderer-only.
