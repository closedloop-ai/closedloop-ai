/**
 * ISS-5957 — the EXECUTABLE proof that the db-host admission-lane guard bites.
 *
 * The guard itself is the `satisfies Record<keyof <runtime interface>,
 * DbHostAdmissionLane>` on each namespace map in `db-host-op-lane-registry.ts`:
 * add a method to `AgentSessionSyncSource`, to the contract's `dashboard`
 * member, or to the named Branch read facade, and that map stops compiling until
 * someone types a lane for the new op. That is what closes the hole ISS-5941 and
 * ISS-6027 both fell into, where `BOUNDED_READ_OPS` was a hand-written set whose
 * template-literal typing caught a RENAME but never an ADDITION.
 *
 * This file is compiled by `typecheck:type-tests`, so it runs the decision in
 * CI rather than describing it. It pins TWO properties the `satisfies` alone
 * does not:
 *
 * 1. **Mutual exhaustiveness.** `satisfies` rejects a MISSING key, but it says
 *    nothing about the declared set drifting ahead of the interface — a lane
 *    left behind for a method that was deleted is dead policy that reads like
 *    live policy. Each `…LanesAreExhaustive` below fails in BOTH directions.
 * 2. **A second, INDEPENDENT check that survives the `satisfies` being
 *    relaxed.** A compile-time guard rarely dies by deletion; it dies when
 *    someone under pressure relaxes `Record<K, V>` to `Partial<Record<K, V>>` to
 *    make an unrelated build go green. These assertions compare the DECLARED key
 *    set against the interface directly, so they do not depend on the
 *    `satisfies` still being strict. Verified by hand on ISS-5957: with the
 *    `syncSource` map relaxed to `Partial<Record<…>>` — the guard defeated — an
 *    undeclared op still fails `syncSourceLanesAreExhaustive` here.
 *
 * The `@ts-expect-error` blocks below are the counterfactual: each is driven by
 * a SYNTHETIC undeclared heavy op and REQUIRES the check to reject it. If a
 * future refactor makes an undeclared op acceptable, the directive becomes
 * unused and fails the build. A guard nobody has watched fail is not a guard.
 *
 * The op-name unions are re-derived here from the runtime interfaces rather than
 * imported from the registry, on purpose: importing the registry's own aliases
 * would make this test agree with the registry by construction instead of
 * checking it against the source of truth.
 *
 * For the Branch namespace that source of truth is `BranchReadFacadeMethods` —
 * the single composite the CONTRACT also intersects — and not the leaf facade
 * interfaces this file used to re-intersect. See {@link BranchReadOpName}.
 */

import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { BranchReadFacadeMethods } from "../src/main/database/branch-read-facades.js";
import type {
  DeclaredBranchReadOpName,
  DeclaredDashboardOpName,
  DeclaredDiagnosticsOpName,
  DeclaredSyncSourceOpName,
} from "../src/main/database/db-host/db-host-op-lane-registry.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite-contract.js";

type LanesAreExhaustive<Declared extends string, Actual extends string> = [
  Exclude<Actual, Declared>,
  Exclude<Declared, Actual>,
] extends [never, never]
  ? true
  : never;

type SyncSourceOpName = Extract<keyof AgentSessionSyncSource, string>;
type DashboardOpName = Extract<keyof SqliteAgentDatabase["dashboard"], string>;
type DiagnosticsOpName = Extract<
  keyof SqliteAgentDatabase["diagnostics"],
  string
>;

type BranchReadOpName = Extract<keyof BranchReadFacadeMethods, string>;

type UndeclaredHeavyOp = "probeNewHeavyCorpusRead";

export const syncSourceLanesAreExhaustive: LanesAreExhaustive<
  DeclaredSyncSourceOpName,
  SyncSourceOpName
> = true;

export const dashboardLanesAreExhaustive: LanesAreExhaustive<
  DeclaredDashboardOpName,
  DashboardOpName
> = true;

export const diagnosticsLanesAreExhaustive: LanesAreExhaustive<
  DeclaredDiagnosticsOpName,
  DiagnosticsOpName
> = true;

export const branchReadLanesAreExhaustive: LanesAreExhaustive<
  DeclaredBranchReadOpName,
  BranchReadOpName
> = true;

// @ts-expect-error ISS-6758 — the same, for the `diagnostics.*` namespace.
export const undeclaredDiagnosticsOpIsRejected: LanesAreExhaustive<
  DeclaredDiagnosticsOpName,
  DiagnosticsOpName | UndeclaredHeavyOp
> = true;

// @ts-expect-error ISS-5957 — a new `syncSource.*` op with no declared lane MUST
export const undeclaredSyncSourceOpIsRejected: LanesAreExhaustive<
  DeclaredSyncSourceOpName,
  SyncSourceOpName | UndeclaredHeavyOp
> = true;

// @ts-expect-error ISS-5957 — the same, for the `dashboard.*` namespace. This is
export const undeclaredDashboardOpIsRejected: LanesAreExhaustive<
  DeclaredDashboardOpName,
  DashboardOpName | UndeclaredHeavyOp
> = true;

// @ts-expect-error ISS-5957 — the same, for the named Branch read facades.
export const undeclaredBranchReadOpIsRejected: LanesAreExhaustive<
  DeclaredBranchReadOpName,
  BranchReadOpName | UndeclaredHeavyOp
> = true;

// @ts-expect-error ISS-5957 — the OTHER direction: a lane declared for an op the
export const staleDeclaredLaneIsRejected: LanesAreExhaustive<
  DeclaredSyncSourceOpName | UndeclaredHeavyOp,
  SyncSourceOpName
> = true;
