import {
  ATTRIBUTION_PROTOCOL_VERSION,
  UnitKind,
  UsageKind,
} from "./constants.ts";
import { fixtureId, localReadFixture } from "./fixtures.ts";
import { DiagnosticsScope, LaunchOutcome } from "./links-diagnostics.ts";
import {
  ActiveSource,
  PriceBasis,
  PriceCoverage,
  ReadFamily,
  ReadOrigin,
} from "./read.ts";
import { DiagnosticReason } from "./result.ts";

const local = localReadFixture(ReadFamily.Session, false);
const cached = localReadFixture(ReadFamily.Session, true);
const legacy = {
  ...local,
  origin: ReadOrigin.Cloud,
  activeSource: ActiveSource.Legacy,
  priceBasis: PriceBasis.LegacyEstimate,
  snapshots: [],
  shares: local.shares.map((share) => ({
    ...share,
    activeSource: ActiveSource.Legacy,
  })),
};
const zeroAmount = { exactUsd: "0", bookedMicros: 0, displayedCents: 0 };
const zeroUsage = {
  units: 0,
  unpricedUnits: 0,
  amount: zeroAmount,
  coverage: PriceCoverage.Complete,
};
const zeroBreakdown = {
  priceClasses: [{ priceClass: UnitKind.Input, value: zeroUsage }],
  usageKinds: [{ usageKind: UsageKind.Own, value: zeroUsage }],
};

const twoUnits = {
  units: 2,
  unpricedUnits: 0,
  amount: { exactUsd: "0.02", bookedMicros: 20_000, displayedCents: 2 },
  coverage: PriceCoverage.Complete,
};
const measuredUsage = {
  units: 1,
  unpricedUnits: 0,
  amount: { exactUsd: "0.01", bookedMicros: 10_000, displayedCents: 1 },
  coverage: PriceCoverage.Complete,
};
const jointBreakdown = {
  priceClasses: [
    { priceClass: UnitKind.Input, value: measuredUsage },
    { priceClass: UnitKind.CacheWrite1h, value: measuredUsage },
  ],
  usageKinds: [
    { usageKind: UsageKind.Own, value: measuredUsage },
    { usageKind: UsageKind.Carry, value: measuredUsage },
  ],
};

export const readCompatibilityFixtures = {
  missingDetail: cached,
  joint: {
    ...cached,
    total: twoUnits,
    breakdown: jointBreakdown,
    shares: cached.shares.map((share) => ({
      ...share,
      total: twoUnits,
      breakdown: jointBreakdown,
    })),
  },
  presentZero: {
    ...cached,
    total: zeroUsage,
    breakdown: zeroBreakdown,
    shares: cached.shares.map((share) => ({
      ...share,
      total: zeroUsage,
      breakdown: zeroBreakdown,
    })),
  },
  cloud: { ...cached, origin: ReadOrigin.Cloud },
  legacy,
  mixed: {
    ...cached,
    origin: ReadOrigin.Cloud,
    activeSource: ActiveSource.Mixed,
    priceBasis: PriceBasis.Mixed,
    shares: [
      ...cached.shares,
      ...legacy.shares.map((share) => ({
        ...share,
        payerSessionId: "fixture-legacy-session",
      })),
    ],
    total: {
      ...cached.total,
      units: 2,
      unpricedUnits: 1,
      coverage: PriceCoverage.Partial,
    },
  },
  undated: {
    ...local,
    total: { ...local.total, coverage: PriceCoverage.Undated },
  },
  missingRevision: {
    ...local,
    total: { ...local.total, coverage: PriceCoverage.MissingRevision },
  },
  stale: { ...local, total: { ...local.total, coverage: PriceCoverage.Stale } },
  future: { ...cached, futureApiField: "synthetic-additive" },
} as const;

const unresolved = {
  protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
  outcome: LaunchOutcome.Unresolved,
  claimId: "fixture-claim",
};
export const launchFixtures = {
  missingParent: unresolved,
  foreignParent: { ...unresolved },
  confirmed: {
    ...unresolved,
    outcome: LaunchOutcome.Confirmed,
    parentSessionId: "fixture-parent",
    childSessionId: fixtureId.Session,
    direction: "parentToChild",
  },
} as const;
const diagnostic = {
  reason: DiagnosticReason.UnresolvedBranch,
  count: 1,
  signature: ["usage"],
};
export const diagnosticsFixtures = {
  own: {
    protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
    scope: DiagnosticsScope.OwnSessions,
    sessions: [{ sessionId: fixtureId.Session, counts: [diagnostic] }],
  },
  aggregate: {
    protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
    scope: DiagnosticsScope.Aggregate,
    sessionCount: 2,
    counts: [diagnostic],
  },
} as const;
