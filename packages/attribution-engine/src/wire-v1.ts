import {
  AttributionTier,
  Collection,
  Completeness,
  REQUIRED_COLLECTIONS,
  RecipientKind,
  TimeSource,
  UsageKind,
} from "@repo/api/dist/types/attribution-v1/constants.js";
import type { Recipient } from "@repo/api/dist/types/attribution-v1/primitives.js";
import { attributionProducerResultV1 } from "@repo/api/dist/types/attribution-v1/producer-result.js";
import {
  type AttributionRowV1,
  DiagnosticReason,
  RequestRowKind,
} from "@repo/api/dist/types/attribution-v1/result.js";
import { TimeSource as EngineTimeSource } from "./ledger.ts";
import { TokenKind, type Units } from "./model.ts";
import { recipientKey } from "./recipient.ts";
import type { AttributionSession } from "./session.ts";

type Request = AttributionSession["result"]["rows"][number];
type EngineAllocation = Request["allocations"][number];
type ResultRow = AttributionRowV1;
type Allocation = Extract<
  ResultRow,
  { collection: typeof Collection.Allocations }
>["payload"];
type Price = Omit<Allocation["priceKey"], "unitKind">;
type RequestPayload = Extract<
  ResultRow,
  { collection: typeof Collection.RequestPricing }
>["payload"];
type RequestTime = Extract<
  RequestPayload,
  { kind: typeof RequestRowKind.Request }
>["time"];
type Unnumbered<Row = ResultRow> = Row extends ResultRow
  ? Omit<Row, "ordinal">
  : never;

export function buildAttributionResult(
  derived: AttributionSession,
  input: {
    sessionId: string;
    extentBytes: number;
    inputRevision: number;
    unreadSources?: number;
  }
) {
  const { unreadSources = 0, ...identity } = input;
  const rows: Unnumbered[] = [];
  const missingPricing = derived.result.rows.filter(
    ({ request }) => !request.model || request.fullPromptTokens === undefined
  ).length;
  const incomplete = Object.values(derived.diagnostics).reduce(
    (total, count) => total + count,
    missingPricing + unreadSources
  );
  for (const [index, request] of derived.result.rows.entries()) {
    rows.push(...requestRows(request, index, missingPricing === 0));
  }
  return attributionProducerResultV1.parse({
    manifest: {
      ...identity,
      stamp: derived.release,
      capabilityProfile: [],
      completeness:
        incomplete > 0 ? Completeness.Incomplete : Completeness.Complete,
      reasonCounts:
        incomplete > 0
          ? [{ reason: DiagnosticReason.IncompleteInput, count: incomplete }]
          : [],
      collections:
        missingPricing === 0
          ? [...REQUIRED_COLLECTIONS, Collection.RequestPricing]
          : [...REQUIRED_COLLECTIONS],
    },
    rows: assignOrdinals(rows),
  });
}

function requestRows(
  { request, allocations, rebuildAllocations }: Request,
  index: number,
  includePricing: boolean
): Unnumbered[] {
  const requestRef = JSON.stringify([request.id, request.process]);
  const time = effectiveTime(request);
  const priceKey: Price = {
    model: request.model || unknownModel,
    pricingTier: request.speed ?? request.tier ?? standardPricingTier,
    ...(request.serviceTier && { serviceTier: request.serviceTier }),
  };
  const rows: Unnumbered[] = [];
  if (includePricing && request.fullPromptTokens !== undefined) {
    rows.push(
      pricing({
        kind: RequestRowKind.Request,
        requestRef,
        time,
        priceKey,
        fullPromptTokens: request.fullPromptTokens,
      })
    );
  }
  const date: Allocation["date"] = time.effectiveAt
    ? { day: time.effectiveAt.slice(0, 10) }
    : { day: null, reason: TimeSource.Unknown };
  for (const [unitKind, units] of entries(request.units)) {
    const measured = { date, priceKey: { ...priceKey, unitKind }, units };
    rows.push({ collection: Collection.DailyTotals, payload: measured });
    if (includePricing) {
      rows.push(
        pricing({
          kind: RequestRowKind.Class,
          requestRef,
          priceKey: measured.priceKey,
          units,
        })
      );
    }
  }
  for (const [unitKind, units] of entries(request.rebuild?.units ?? {})) {
    rows.push({
      collection: Collection.Overhead,
      payload: { date, priceKey: { ...priceKey, unitKind }, units },
    });
  }
  const rebuiltByRecipient = new Map(
    rebuildAllocations?.map(({ recipient, units }) => [
      recipientKey(recipient),
      units,
    ])
  );
  for (const allocation of allocations) {
    const rebuilt = rebuiltByRecipient.get(recipientKey(allocation.recipient));
    for (const [unitKind, units] of entries(allocation.units)) {
      const recipient = wireRecipient(allocation.recipient);
      const usageBreakdown = allocation.usageBreakdown;
      const payload = {
        date,
        priceKey: { ...priceKey, unitKind },
        units,
        recipient,
        reason: allocation.reason,
        tier: AttributionTier.Unknown,
        firstAppearanceOrdinal: index,
        ...(usageBreakdown && {
          usageBreakdown: measuredCells(
            usageBreakdown,
            unitKind,
            rebuilt?.[unitKind]
          ),
        }),
      };
      rows.push({ collection: Collection.Allocations, payload });
      if (includePricing) {
        rows.push(
          pricing({
            kind: RequestRowKind.Allocation,
            requestRef,
            allocation: payload,
          })
        );
      }
    }
  }
  return rows;
}

function measuredCells(
  breakdown: NonNullable<EngineAllocation["usageBreakdown"]>,
  unitKind: TokenKind,
  measuredRebuilds: number | undefined
) {
  return Object.values(UsageKind).flatMap((usageKind) => {
    const units = breakdown[usageKind]?.[unitKind];
    return units === undefined
      ? []
      : [
          {
            usageKind,
            units,
            ...(usageKind === UsageKind.Carry &&
              measuredRebuilds !== undefined && { measuredRebuilds }),
          },
        ];
  });
}

function entries(units: Units): [TokenKind, number][] {
  return Object.values(TokenKind).flatMap((kind) => {
    const value = units[kind];
    return value === undefined ? [] : [[kind, value]];
  });
}

function effectiveTime(request: Request["request"]): RequestTime {
  if (request.time && request.timeSource !== EngineTimeSource.Unknown) {
    return {
      effectiveAt: new Date(request.time).toISOString(),
      timeSource: timeSources[request.timeSource],
    };
  }
  return {
    effectiveAt: null,
    timeSource: TimeSource.Unknown,
    reason: TimeSource.Unknown,
  };
}

function wireRecipient(recipient: EngineAllocation["recipient"]): Recipient {
  switch (recipient.kind) {
    case RecipientKind.Branch:
      return recipient.repo
        ? { kind: recipient.kind, id: recipient.id, repo: recipient.repo }
        : { kind: RecipientKind.Unknown };
    case RecipientKind.Issue:
    case RecipientKind.Document:
      return { kind: recipient.kind, id: recipient.id };
    case RecipientKind.Other:
    case RecipientKind.Unknown:
      return { kind: recipient.kind };
    default:
      return { kind: RecipientKind.Unknown };
  }
}

function pricing(payload: RequestPayload): Unnumbered {
  return { collection: Collection.RequestPricing, payload };
}

function assignOrdinals(rows: readonly Unnumbered[]): ResultRow[] {
  const counts = new Map<ResultRow["collection"], number>();
  return rows.map((row) => {
    const ordinal = counts.get(row.collection) ?? 0;
    counts.set(row.collection, ordinal + 1);
    return { ...row, ordinal };
  });
}

const timeSources = {
  [EngineTimeSource.Request]: TimeSource.Request,
  [EngineTimeSource.Earlier]: TimeSource.EarlierRecord,
  [EngineTimeSource.Later]: TimeSource.LaterRecord,
  [EngineTimeSource.Session]: TimeSource.SessionStart,
} as const;
const standardPricingTier = "standard";
const unknownModel = "unknown";
