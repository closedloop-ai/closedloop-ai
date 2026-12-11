import {
  AttributionRelationshipKind,
  UsageTokenCategory,
} from "@repo/api/src/types/attribution-evidence";
import {
  TokenSourceIdentityAvailability,
  tokenSourceIdentitySchema,
} from "@repo/api/src/types/token-cost-provenance";
import { z } from "zod";
import {
  type QualifyingOperation,
  type UsageObservation,
  UsageOperationClass,
} from "../allocation/allocation-contract";
import { requestKeyFor } from "../harness/request-key";
import { claudeTranscriptEntryUuidScheme } from "../harness/usage-dedup";
import { qualifiesForAllocationRecipient } from "./classify-operation";

export type AllocationUsageEvent = {
  externalEventId: string;
  agentExternalId: string | null;
  model: string;
  inputTokens: bigint;
  outputTokens: bigint;
  cacheReadTokens: bigint;
  cacheWriteTokens: bigint;
  sourceIdentity: unknown;
  eventCreatedAt: Date;
};

export type AllocationEvidence = {
  targetArtifactId: string | null;
  relationshipKind: string;
  agentId: string | null;
  invokedAt: Date | null;
  effectiveAt: Date | null;
  receiptId: string | null;
  anchors: unknown;
};

export const ALLOCATION_CATEGORY_COUNTS = [
  [UsageTokenCategory.Input, "inputTokens"],
  [UsageTokenCategory.Output, "outputTokens"],
  [UsageTokenCategory.CacheRead, "cacheReadTokens"],
  [UsageTokenCategory.CacheWrite, "cacheWriteTokens"],
] as const;

export function usageObservations<T extends AllocationUsageEvent>(
  events: readonly T[],
  priceKeyOf: (event: T) => string = (event) => event.model
): UsageObservation[] {
  return events.flatMap((event) => {
    const source = sourceKeyFor(event);
    const requestKeys = requestKeysFor(event.sourceIdentity);
    return ALLOCATION_CATEGORY_COUNTS.flatMap(([category, field]) =>
      event[field] > 0n
        ? [
            {
              sourceKey: `${source}#${category}`,
              agentId: event.agentExternalId,
              priceKey: priceKeyOf(event),
              category,
              tokens: Number(event[field]),
              atMs: event.eventCreatedAt.getTime(),
              requestKeys,
            },
          ]
        : []
    );
  });
}

function sourceKeyFor(event: AllocationUsageEvent): string {
  return (
    availableSourceKey(event.sourceIdentity) ?? `event:${event.externalEventId}`
  );
}

function requestKeysFor(sourceIdentity: unknown): string[] {
  const identity = tokenSourceIdentitySchema.safeParse(sourceIdentity).data;
  if (identity?.availability !== TokenSourceIdentityAvailability.Available) {
    return [];
  }
  return identity.sourceRecordIds.map((id) =>
    requestKeyFor(identity.scheme, id)
  );
}

function availableSourceKey(sourceIdentity: unknown): string | null {
  const identity = tokenSourceIdentitySchema.safeParse(sourceIdentity);
  return identity.success &&
    identity.data.availability === TokenSourceIdentityAvailability.Available
    ? `${identity.data.scheme}:${identity.data.sourceRecordIds.join("\u0001")}`
    : null;
}

export function recipientsAndOperations(
  evidence: readonly AllocationEvidence[]
): {
  recipients: string[];
  operations: QualifyingOperation[];
} {
  const recipients = new Set<string>();
  const operations: QualifyingOperation[] = [];
  for (const row of evidence) {
    const operationClass = operationClassFor(row.relationshipKind);
    if (!(row.targetArtifactId && operationClass)) {
      continue;
    }
    recipients.add(row.targetArtifactId);
    const operation = {
      recipientKey: row.targetArtifactId,
      operationClass,
      agentId: row.agentId,
      atMs: (row.effectiveAt ?? row.invokedAt)?.getTime() ?? null,
    };
    const joined =
      operationClass === UsageOperationClass.Implementation
        ? implementationRequestKeys(row.anchors)
        : undefined;
    if (joined) {
      operations.push(
        ...joined.map((requestKey) => ({ ...operation, requestKey }))
      );
    } else {
      operations.push({ ...operation, ...receiptedRequest(row) });
    }
  }
  return { recipients: [...recipients], operations };
}

function operationClassFor(kind: string): UsageOperationClass | null {
  if (!(isRelationshipKind(kind) && qualifiesForAllocationRecipient(kind))) {
    return null;
  }
  return kind === AttributionRelationshipKind.Implementation
    ? UsageOperationClass.Implementation
    : UsageOperationClass.Plan;
}

const relationshipKinds = new Set<string>(
  Object.values(AttributionRelationshipKind)
);

export function isRelationshipKind(
  kind: string
): kind is AttributionRelationshipKind {
  return relationshipKinds.has(kind);
}

const requestAnchorSchema = z.object({ requestKey: z.string().min(1) }).loose();

function requestKeyOf(anchors: unknown): string | null {
  return requestAnchorSchema.safeParse(anchors).data?.requestKey ?? null;
}

function receiptedRequest(row: AllocationEvidence): {
  requestKey: string | null;
  candidateRequestKeys?: string[];
  requestUnresolved?: boolean;
} {
  const requestKey = row.receiptId ? requestKeyOf(row.anchors) : null;
  if (
    row.receiptId &&
    requestKey === null &&
    isRequestUnresolved(row.anchors)
  ) {
    return { requestKey, requestUnresolved: true };
  }
  const candidates =
    row.receiptId && requestKey === null
      ? candidateRequestKeysOf(row.anchors)
      : [];
  return candidates.length > 0
    ? { requestKey, candidateRequestKeys: candidates }
    : { requestKey };
}

const unresolvedAnchorSchema = z
  .object({ requestUnresolved: z.literal(true) })
  .loose();

function isRequestUnresolved(anchors: unknown): boolean {
  return unresolvedAnchorSchema.safeParse(anchors).success;
}

const candidateAnchorSchema = z
  .object({ candidateRequestKeys: z.array(z.string().min(1)) })
  .loose();

function candidateRequestKeysOf(anchors: unknown): string[] {
  return (
    candidateAnchorSchema.safeParse(anchors).data?.candidateRequestKeys ?? []
  );
}

export function claimRequestAnchors(claim: {
  requestKey?: string;
  candidateRequestKeys?: readonly string[];
  requestUnresolved?: true;
}): {
  requestKey?: string;
  candidateRequestKeys?: string[];
  requestUnresolved?: true;
} {
  if (claim.requestKey) {
    return { requestKey: claim.requestKey };
  }
  if (claim.requestUnresolved) {
    return { requestUnresolved: true };
  }
  return claim.candidateRequestKeys?.length
    ? { candidateRequestKeys: [...claim.candidateRequestKeys] }
    : {};
}

const implementationRequestsSchema = z
  .object({ requestKeys: z.array(z.string().min(1)) })
  .loose();

function implementationRequestKeys(anchors: unknown): string[] | undefined {
  return implementationRequestsSchema.safeParse(anchors).data?.requestKeys;
}

const repositoryOutputSchema = z
  .object({ repositoryOutput: z.object({ headRef: z.string() }) })
  .loose();

export function branchRecipientsByName(
  evidence: readonly AllocationEvidence[]
): Map<string, string> {
  const byName = new Map<string, Set<string>>();
  for (const row of evidence) {
    const headRef = repositoryOutputSchema.safeParse(row.anchors).data
      ?.repositoryOutput.headRef;
    if (
      row.relationshipKind === AttributionRelationshipKind.Implementation &&
      row.targetArtifactId &&
      headRef
    ) {
      byName.set(
        headRef,
        (byName.get(headRef) ?? new Set()).add(row.targetArtifactId)
      );
    }
  }
  return new Map(
    [...byName].flatMap(([name, ids]) =>
      ids.size === 1 ? [[name, [...ids][0] ?? ""]] : []
    )
  );
}

export function crossSessionSourceKey(sourceIdentity: unknown): string | null {
  const identity = tokenSourceIdentitySchema.safeParse(sourceIdentity);
  return identity.success &&
    identity.data.availability === TokenSourceIdentityAvailability.Available &&
    identity.data.scheme === claudeTranscriptEntryUuidScheme
    ? availableSourceKey(identity.data)
    : null;
}
