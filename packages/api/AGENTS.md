# API Contract Package Guidelines

## Scope and Boundaries

- `packages/api` should expose transport contracts and cross-process constants, not database provenance or auth-policy internals.
- Types in `packages/api/src/types/` are shared contract types used by **both** `apps/app` and `apps/api`. Do not put types here that are only used by one side; co-locate those in the relevant app instead.
- **Cache/persistence policy is not a transport contract.** A TTL, a health-state union mirroring a database column, or a retention rule belongs with the owning implementation (e.g. `apps/api/lib/<domain>/`) even when a denial *contract* derived from it is legitimately shared. Keep the cross-surface contract here; keep the policy that produces it there.
- **A response discriminator must not live on a filter-options type.** Putting an envelope selector (`includeTotal`) on the options type makes a legacy hook that promises an array typecheck while the server returns a page envelope, so an ordinary consumer fails on `.map`. Separate filter options from the wire discriminator, or exclude the discriminator from the legacy surface.
- **Do not accept a filter the route cannot honor.** If a shared client type carries dimensions a route has not implemented, the route's query schema rejects them with validation rather than accepting and dropping them; add a route/service test for the rejected unsupported filter.
- **A cap in a shared type must be reconciled with the product invariant it bounds.** Silently stopping at a provider limit (e.g. 25 labels) while the owning product surface has no matching cap means the set never converges. Enforce the cap at the owning boundary or reconcile the full set with bounded pagination, and cover limit+1.
- This package must stay independent of `@repo/database`. All types mirror the Prisma schema shape without importing from it. This ensures the package is safe to use in both client and server contexts.
- `src/types/loop.ts` re-exports from `@closedloop-ai/loops-api` for backwards compatibility — keep the shim; new consumers import `@closedloop-ai/loops-api/<module>` directly.

## Session status vocabulary (IMPORTANT — read before touching any session status code)

Owned here since ISS-5592, in two sibling modules: `src/types/session-status.ts`
(values, folds, normalizers) and `src/types/session-status-display.ts` (labels,
the unknown/stale sentences). The split is so a bundle-sensitive `"use client"`
surface can import a label without pulling in the folds — keep copy out of the
values module. The three-value lifecycle rule itself is in the root `AGENTS.md`
("Session State") because it binds every surface.

Any other state word is legacy or a display word — say so rather than adopting it. Filter facets use the three persisted values.

**Pick the vocabulary by what the value is FOR:**

- **`SESSION_STATUS` / `SessionStatus`** — the LIFECYCLE set, `active` / `inactive` / `error`. The whole set a row may STORE. A value headed for a column is typed `SessionStatus`; a fourth member here is a value a producer can write, so there is no fourth member.
- **`DISPLAYED_SESSION_STATUS`** — what a RENDER speaks. Since ISS-10364 (operator ruling, 2026-09-23/24) this is `SESSION_STATUS` exactly, kept as its own const/type so a render call site still reads as a display derivation. Use it only where a value is derived for presentation, never for a write. Not a filter-facet vocabulary.
  - `waiting`, `unknown`, `stale` are RETIRED as display members: nothing projects, labels, sorts or badges them. Do not reintroduce one.
  - `waiting` survives only as an INCOMING wire value (`LEGACY_WAITING_WIRE_STATUS`): ingest and the reopen arm fold it to `active` keeping the `awaitingInputSince` anchor, and legacy stored rows carrying it fold the same way on read. `session_detail.awaitingInputSince` is still written and read — it just has no display word.
  - `isSessionDisplayStale`/`STALE_SESSION_DISPLAY_THRESHOLD_HOURS` survive only for the desktop collector's `data-revision.ts`.
  - `RETIRED_DISPLAY_FACET_SPELLINGS` holds the three as FACET spellings a bookmark or saved view can still request; both `resolvePersistedStatusFilter` (`apps/api`) and `dedupeSessionStatusFacetValues` (`@repo/app`) read that one constant to refuse them.

`completed` and `abandoned` are RETIRED (ISS-4654) and belong to NEITHER set. **ISS-5592 removed the last of their tolerance**, which WAS a compatibility break and was taken deliberately (Cosimo, 2026-08-14) on two pieces of evidence: no row stores either spelling (`SELECT count(*) FROM artifacts WHERE type='SESSION' AND status IN ('completed','abandoned')` returned 0), and the total ingest fold makes the value unwritable going forward. Do not re-add them to the fold to "restore tolerance" — that decision has been made. For what the fold does with them *now*, read `normalizeSessionStatus`; this file deliberately no longer says, because saying it here is what let the two disagree (ISS-6581). ISS-5592 then removed the last aliases (`running`, `failed`), authorized separately by Cosimo on 2026-08-15 ("there are no records that say `running`") and on DIFFERENT evidence, because the count above does not reach them: it queries the cloud `artifacts` table, while the `running` arm lived in the desktop SQLite store on user machines, which no production query covers. What retired it there is repository history — no commit has ever written the value, and across every historical `INSERT INTO sessions` in all five files that have carried one (the retired PGlite-era module included) not one omits `status`, so the `DEFAULT 'running'` has never fired. Do not cite the artifacts count as evidence for these two.

**The desktop SQLite store reads this module directly.** ISS-5592 step 2 deleted `DESKTOP_SESSION_STATUS` — it had converged on the same three lifecycle values, so it was this value set declared twice, and every migration on the axis had to land in both. There is no longer a second declaration to keep in lockstep. What still holds is the WRITE restriction: the desktop may persist only the three lifecycle values, so `db-constants.ts` imports `SESSION_STATUS` and never `DISPLAYED_SESSION_STATUS` — a display word must never reach SQLite. A desktop row can still STORE a literal `waiting` (migration 0042 collapsed only `completed`/`abandoned`); reads of such a row go through `DISPLAYED_SESSION_STATUS.WAITING` and a raw SQL literal.

**`packages/design-system` keeps its OWN copy and is deliberately NOT in sync** (`components/ui/types.ts`). It is a separate, project-agnostic product and is gated from importing `@repo/api`; Cosimo decided on 2026-08-14 that the two need not agree. Desktop and web DO stay in sync — both read this module. Never resolve that duplication by importing this set into the design system.

**`AgentSessionState` (`src/types/agent-session.ts`) is a DIFFERENT axis — not this enum under another name.** It carries members the status set has no equivalent for (`PendingApproval`, `Blocked`, `InReview`, `Running`). Keep the two axes separate and never alias one to the other.

Relative imports between these two modules carry explicit `.ts` extensions — see "Relative Imports in Emitted Helpers" below. The reason is the package BUILD (`tsc -p tsconfig.build.json`, guarded by `scripts/smoke-dist-imports.mjs`), which rewrites them to `.js` so `dist` is loadable; it is NOT the desktop runtime, which inlines this package from source via the `resolve.alias` in `apps/desktop/electron.vite.config.ts`. The same extension rule binds any Node-ESM consumer that loads a `@repo/api/src/...` path literally rather than through a bundler — `apps/desktop/test/e2e` Playwright specs are the ones that bite, since this package has no `exports` map to supply the extension for them.

Why the vocabulary is shaped this way, which tickets moved it, and the open defects on it (ISS-5592): `docs/session-status-vocabulary.md`.

## Const-Object Enums

Treat nested structured payload values such as `error.result.subcode` as contract values too. When they cross apps, packages, repos, or processes, define them in this package and import the const members everywhere, including fixtures and assertions.

- Const objects like `DocumentType` need `import { DocumentType }`, not `import type` — a runtime value cannot use a type-only import.
- Adding a `DocumentType` value means checking every hand-maintained consumer, not just the const. The route map behind `isNavigableDocument` and `getDocumentRoute` (`packages/app/documents/lib/document-navigation.ts`) is an exhaustive `Record<DocumentType, …>`, so `pnpm typecheck` fails until the new type gets a route or an explicit `null`; other switches over the type are still checked by hand.
- `DocumentStatus` has four synchronized layers. Adding a value means the Prisma schema AND the TypeScript const (`packages/api/src/types/document.ts`), which `packages/database/__tests__/document-status-parity.test.ts` pins to each other under `pnpm typecheck`; the Zod validator and the status dropdown auto-derive from the const, and the exhaustive `Record<DocumentStatus, string>` maps in `status-badge.tsx` and `packages/app/shared/lib/artifact-status-labels.ts` fail `tsc` until they are updated.

## Label maps and sanitizers

This package owns the canonical label maps; these rules bind every surface that renders from them.

- When user-facing labels or reasons already have a canonical map, fallback display code must read from that map instead of duplicating the label string at the call site.
- When fallback display text is intentionally different from a canonical label map entry for the same status, keep the status and label derived by one helper so parallel switches cannot drift.
- When expanding a canonical error/status label map to new UI surfaces, keep badge styling and fallback behavior in the same change. Add a regression test for at least one newly covered or otherwise unmapped code so missing style coverage cannot silently render an unstyled state.
- Redaction and sanitizer helpers must emit redaction markers only when non-empty sensitive content was actually matched. Cover both the redaction path and the no-body/no-marker path when the sanitizer output crosses logs, Slack, API, or artifact boundaries.
- When redaction or sanitizer helpers protect only a derived sink while raw upstream output is still logged, stored, or emitted elsewhere, state that protected sink or boundary near the helper so callers do not mistake copy-paste-safe summaries for complete source-log redaction.

## Zod Validators

When a Zod schema validates an exported API contract type and multiple packages consume that contract, export the schema from the same `packages/api` type module as the type instead of duplicating equivalent schemas in consumers.

## Result Type

Keep `Result` from `@repo/api/src/types/result` as the shared shape for expected service outcomes such as conflicts, rate limits, or invalid state transitions.

## Relative Imports in Emitted Helpers

Some `packages/api/src` helpers are consumed in two modes: Vercel/Turbopack bundles the TypeScript source through `apps/api`, while desktop loads the emitted ESM from `packages/api/dist`. For relative imports from one source file to another, use explicit `.ts` source extensions and rely on `rewriteRelativeImportExtensions` to emit `.js` paths. Do not point source imports at sibling `.js` files that only exist after build, because the Vercel source bundle cannot resolve them; do not use extensionless relative imports for emitted runtime helpers, because Node ESM will not load them from `dist`.

## Helper Functions

Utility functions that operate on shared types belong here (e.g., `getRoutePrefixForType`, `resolveProjectRepoDefaults`, `isDocumentArtifact`, `isActiveGenerationStatus`). These must be pure — no I/O, no `@repo/database` calls.

Session Trace derivation helpers that collapse repeated source records must preserve cumulative user-visible fields. For repeated phase keys, aggregate duration across every iteration and cover loopback/repeated-key cases in behavior tests instead of letting the last source row overwrite prior iterations.

## Notable Modules

- **Order-stable JSON:** `@repo/loops-api/stable-stringify` (not in this package).
- **`constants.ts`**: Package-level numeric constants. Add new cross-cutting numeric constants here rather than inline in consuming files.
- **`src/types/pensero-points-per-dollar-flag.ts`** documents an ACCEPTED desktop/web divergence (ISS-9929) and open ones (ISS-10698); read it before treating any per-dollar divergence as accepted or changing a consumer of its key.
- **`desktop-api-namespace.ts`**: `DESKTOP_API_NAMESPACE_CAPABILITY_KEY`, the compute-target capability key installed Desktops still send; `apps/api` keeps accepting it.

## Forward Compatibility

Exported contract values that are intentionally reserved for future producers or consumers must include concise JSDoc explaining the forward-compatibility intent; otherwise remove unused values until they are consumed.

When replacing or bundling GitHub REST pull-request data with GraphQL data, preserve REST-compatible identities and lifecycle coverage expected by downstream API contracts. In particular, map GraphQL `databaseId` to persisted/validated PR `githubId` fields that are compared with REST `pull_request.id`, and include `MERGED` when a shared query feeds callers that filter for merged pull requests.

## Domain Glossary

Team, Project, Workflow, Document, Artifact, Desktop Gateway, Relay, MCP — see `docs/domain-glossary.md`.
