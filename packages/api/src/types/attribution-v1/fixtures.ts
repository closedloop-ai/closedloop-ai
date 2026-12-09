import {
  ATTRIBUTION_PROTOCOL_VERSION,
  AttributionTier,
  Collection,
  Completeness,
  REQUIRED_COLLECTIONS,
  RecipientKind,
  TimeSource,
  UnitKind,
  UsageKind,
} from "./constants.ts";
import {
  decodeLosslessResult,
  digestPageLayout,
  digestResult,
  type Sha256,
} from "./lossless-result.ts";
import {
  ActiveSource,
  type AttributionShareResponseV1,
  PriceBasis,
  PriceCoverage,
  ReadFamily,
  ReadOrigin,
} from "./read.ts";
import {
  type AttributionResultV1,
  type AttributionRowV1,
  ReconciliationCause,
  RequestRowKind,
} from "./result.ts";
import { type AttributionPageV1, WorkClass } from "./transport.ts";

export const fixtureId = {
  Session: "fixture-session",
  Sender: "fixture-installation",
  Branch: "refs/heads/topic",
  RepoA: "fixture-org/repo-a",
  RepoB: "fixture-org/repo-b",
  Model: "fixture-model",
} as const;
const isoDay = "2026-12-04";
const instant = "2026-12-04T10:00:00Z";
const fixtureInputPricing = { model: fixtureId.Model, pricingTier: "standard" };
const fixturePriceKey = { ...fixtureInputPricing, unitKind: UnitKind.Input };
const other = { kind: RecipientKind.Other } as const;
const unknown = { kind: RecipientKind.Unknown } as const;
const branchA = {
  kind: RecipientKind.Branch,
  id: fixtureId.Branch,
  repo: fixtureId.RepoA,
} as const;
const branchB = { ...branchA, repo: fixtureId.RepoB } as const;
const paid = {
  date: { day: isoDay },
  priceKey: fixturePriceKey,
  units: 1,
} as const;
const first = {
  ...paid,
  recipient: branchA,
  tier: AttributionTier.T1,
  reason: "fixture_future_allocation",
  firstAppearanceOrdinal: 3,
  usageBreakdown: [
    {
      usageKind: UsageKind.Own,
      units: 1,
      measuredSummary: 0,
      measuredInjected: 0,
      measuredRebuilds: 0,
    },
  ],
};
const second = { ...first, recipient: branchB, firstAppearanceOrdinal: 4 };
const attribution = [
  first,
  second,
  { ...first, recipient: other },
  { ...first, recipient: unknown },
];

export const dailyResultFixture = {
  manifest: {
    sessionId: fixtureId.Session,
    extentBytes: 816,
    inputRevision: 1,
    stamp: { modelVersion: 1, switchSet: "fixture-release" },
    capabilityProfile: [],
    completeness: Completeness.Complete,
    reasonCounts: [],
    collections: [...REQUIRED_COLLECTIONS, Collection.LaunchClaims],
    recordedFolder: { repo: fixtureId.RepoA, path: "/fixture/repo-a" },
  },
  rows: [
    ...attribution.map((payload, ordinal) => ({
      collection: Collection.Allocations,
      ordinal,
      payload,
    })),
    {
      collection: Collection.DailyTotals,
      ordinal: 0,
      payload: { ...paid, units: attribution.length },
    },
    {
      collection: Collection.Overhead,
      ordinal: 0,
      payload: { ...paid, units: 1 },
    },
    {
      collection: Collection.LaunchClaims,
      ordinal: 0,
      payload: {
        claimId: "fixture-claim",
        parentSessionId: "fixture-parent",
        childSessionId: fixtureId.Session,
      },
    },
    {
      collection: Collection.Reconciliation,
      ordinal: 0,
      payload: {
        requestRef: "fixture-reconcile",
        priceKey: fixturePriceKey,
        legacyTotal: 110,
        engineTotal: 100,
        engineOnly: [
          { cause: ReconciliationCause.Advisor, units: 7 },
          { cause: ReconciliationCause.Compaction, units: 3 },
        ],
        legacyOnly: [
          { cause: ReconciliationCause.Inherited, units: 11 },
          { cause: ReconciliationCause.Repeated, units: 9 },
        ],
        matchedChanges: [
          { legacyUnits: 2, engineUnits: 4 },
          { legacyUnits: 5, engineUnits: 3 },
        ],
      },
    },
  ],
} satisfies AttributionResultV1;

export const pricedResultFixture = makePricedFixture();

function makePricedFixture(): AttributionResultV1 {
  const requestRef = "fixture-timed-request";
  const feeRequest = "fixture-fee-only";
  const extras = [
    UnitKind.CacheWrite5m,
    UnitKind.CacheWrite1h,
    UnitKind.WebSearch,
    UnitKind.RequestFee,
  ].map((unitKind) => ({
    ...first,
    priceKey: { ...fixturePriceKey, unitKind },
  }));
  const requestRow = (
    payload: Extract<
      AttributionRowV1,
      { collection: typeof Collection.RequestPricing }
    >["payload"]
  ) =>
    ({ collection: Collection.RequestPricing, ordinal: 0, payload }) as const;
  const fixtureRequestRow = (ref: string, fullPromptTokens: number) =>
    requestRow({
      kind: RequestRowKind.Request,
      requestRef: ref,
      fullPromptTokens,
      time: { effectiveAt: instant, timeSource: TimeSource.Request },
      priceKey: fixtureInputPricing,
    });

  const pricingRows = [
    fixtureRequestRow(requestRef, 4),
    fixtureRequestRow(feeRequest, 0),
    requestRow({
      kind: RequestRowKind.Class,
      requestRef,
      priceKey: fixturePriceKey,
      units: 4,
    }),
    ...extras.map((item) =>
      requestRow({
        kind: RequestRowKind.Class,
        requestRef:
          item.priceKey.unitKind === UnitKind.RequestFee
            ? feeRequest
            : requestRef,
        priceKey: item.priceKey,
        units: item.units,
      })
    ),
    ...[...attribution, ...extras].map((item) =>
      requestRow({
        kind: RequestRowKind.Allocation,
        requestRef:
          item.priceKey.unitKind === UnitKind.RequestFee
            ? feeRequest
            : requestRef,
        allocation: item,
      })
    ),
  ];
  return {
    manifest: {
      ...dailyResultFixture.manifest,
      inputRevision: 2,
      collections: [
        ...dailyResultFixture.manifest.collections,
        Collection.RequestPricing,
      ],
    },
    rows: [
      ...dailyResultFixture.rows,
      ...extras.map(
        (payload, index) =>
          ({
            collection: Collection.Allocations,
            ordinal: attribution.length + index,
            payload,
          }) as const
      ),
      ...extras.map(
        ({ date, priceKey, units }, index) =>
          ({
            collection: Collection.DailyTotals,
            ordinal: index + 1,
            payload: { date, priceKey, units },
          }) as const
      ),
      ...pricingRows.map((row, ordinal) => ({ ...row, ordinal })),
    ],
  };
}

export async function pageResultFixture(
  result: AttributionResultV1,
  rowsPerPage: number,
  sha256: Sha256
): Promise<AttributionPageV1[]> {
  if (!Number.isSafeInteger(rowsPerPage) || rowsPerPage <= 0) {
    throw new RangeError("Expected a positive page size");
  }
  const decoded = decodeLosslessResult(encodeFixture(result));
  const hashes = await digestResult(decoded, sha256);
  const rows = result.rows;
  const byKey = new Map(
    rows.map((row) => [JSON.stringify([row.collection, row.ordinal]), row])
  );
  const fixtureCanonicalRows = decoded.ordered.map((row) => {
    const original = byKey.get(JSON.stringify([row.collection, row.ordinal]));
    if (!original) {
      throw new Error("Missing source row");
    }
    return original;
  });
  const pageCount = Math.max(1, Math.ceil(rows.length / rowsPerPage));
  const ranges = Array.from({ length: pageCount }, (_, index) => {
    const start = index * rowsPerPage;
    return [start, Math.min(start + rowsPerPage, rows.length)] as const;
  });
  const pageLayoutId = await digestPageLayout(ranges, sha256);
  const { sessionId, extentBytes, inputRevision, stamp } = result.manifest;
  return ranges.map(([firstRowOrdinal, end], pageIndex) => ({
    protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
    workClass: WorkClass.Live,
    senderId: fixtureId.Sender,
    generation: 0,
    sessionId,
    extentBytes,
    inputRevision,
    stamp,
    ...hashes,
    pageLayoutId,
    pageIndex,
    pageCount,
    firstRowOrdinal,
    rows: fixtureCanonicalRows.slice(firstRowOrdinal, end),
    ...(pageIndex === 0 ? { manifest: result.manifest } : {}),
  }));
}

export const fixtureBounds = {
  fromInclusive: "2026-12-04T00:00:00Z",
  toExclusive: "2026-12-05T00:00:00Z",
};
const unpriced = {
  units: 1,
  unpricedUnits: 1,
  amount: null,
  coverage: PriceCoverage.Unavailable,
};
const zero = {
  units: 0,
  unpricedUnits: 0,
  amount: null,
  coverage: PriceCoverage.Unavailable,
};
const dollar = { exactUsd: "0.01", bookedMicros: 10_000, displayedCents: 1 };

export function localReadFixture(
  family: typeof ReadFamily.Session | typeof ReadFamily.BranchLocal,
  cached: boolean
): AttributionShareResponseV1 {
  const total = cached
    ? {
        ...unpriced,
        unpricedUnits: 0,
        amount: dollar,
        coverage: PriceCoverage.Complete,
      }
    : unpriced;
  const priceBasis = cached ? PriceBasis.Api : PriceBasis.Unpriced;
  return {
    protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
    origin: cached ? ReadOrigin.CachedCloud : ReadOrigin.Local,
    scope: {
      recipientFamily: family,
      ...fixtureBounds,
      ids: [
        family === ReadFamily.Session ? fixtureId.Session : fixtureId.Branch,
      ],
    },
    activeSource: ActiveSource.Engine,
    priceBasis,
    priceRevision: cached ? "fixture-catalog" : null,
    snapshots: [
      {
        payerSessionId: fixtureId.Session,
        generation: 0,
        acceptedGeneration: 1,
        resultDigest: "a".repeat(64),
        priceBasis,
        priceRevision: cached ? "fixture-catalog" : null,
        scopeKey: family,
        ...fixtureBounds,
      },
    ],
    total,
    other: zero,
    pricedUnknown: null,
    unfamiliarRecipient: zero,
    unknownUnits: 0,
    recordedEventGap: null,
    shares: [
      {
        payerSessionId: fixtureId.Session,
        activeSource: ActiveSource.Engine,
        recipient: branchA,
        total,
      },
    ],
  };
}

export function encodeFixture(value: unknown): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(value));
}

export const undatedResultFixture: AttributionResultV1 = {
  manifest: pricedResultFixture.manifest,
  rows: pricedResultFixture.rows.map((row) => {
    const date = { day: null, reason: TimeSource.Unknown } as const;
    if (
      row.collection === Collection.DailyTotals ||
      row.collection === Collection.Overhead
    ) {
      return { ...row, payload: { ...row.payload, date } };
    }
    if (row.collection === Collection.Allocations) {
      return { ...row, payload: { ...row.payload, date } };
    }
    if (
      row.collection === Collection.RequestPricing &&
      row.payload.kind === RequestRowKind.Request
    ) {
      return {
        ...row,
        payload: {
          ...row.payload,
          time: {
            effectiveAt: null,
            timeSource: TimeSource.Unknown,
            reason: TimeSource.Unknown,
          },
        },
      };
    }
    if (
      row.collection === Collection.RequestPricing &&
      row.payload.kind === RequestRowKind.Allocation
    ) {
      return {
        ...row,
        payload: {
          ...row.payload,
          allocation: { ...row.payload.allocation, date },
        },
      };
    }
    return row;
  }),
};
