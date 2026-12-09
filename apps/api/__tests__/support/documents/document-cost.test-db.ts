import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  AttributionRelationshipKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import type {
  DocumentCostScope,
  DocumentCostsRequest,
  DocumentCostsResponse,
} from "@repo/api/src/types/document-costs";
import {
  DOCUMENT_METRIC_TREND_DAYS,
  documentMetricTrendStart,
} from "@repo/api/src/types/document-list-summary";
import { Result } from "@repo/api/src/types/result";
import { Prisma } from "@repo/database";
import {
  type ReconciliationFailure,
  ReconciliationFailureKind,
} from "@repo/lib/allocation/allocation-contract";
import { qualifiesForWritingCost } from "@repo/lib/attribution/classify-operation";
import { MICROS_PER_USD } from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import type {
  AllocationWindow,
  SessionUsageAllocation,
  WindowAllocation,
} from "@/app/agent-sessions/service/attribution/session-allocation-service";
import type {
  SessionShares,
  WindowShares,
} from "@/app/documents/document-cost-allocation";
import { DOCUMENT_COST_DEFAULT_TYPES } from "@/app/documents/document-cost-population";
import { documentCostScopeService } from "@/app/documents/document-cost-scope-service";

export type FakeCostDoc = {
  id: string;
  organizationId: string;
  subtype: string;
  type?: string;
};
export type FakeCostLink = {
  sessionId: string;
  docId: string;
  organizationId: string;
  sourceOrg?: string;
  targetOrg?: string;
  evidenceOrg?: string;
  evidence?: AttributionRelationshipKind | null;
};
export type FakeCostSession = {
  id: string;
  organizationId: string;
  inputTokens: bigint;
  estimatedCost: number | null;
};
export type FakeTokenEvent = {
  id: string;
  sessionId: string;
  inputTokens: bigint;
  cost: number | null;
  completeness: string | null;
  date: Date;
};
export type DocumentCostDbState = {
  docs: FakeCostDoc[];
  links: FakeCostLink[];
  sessions: FakeCostSession[];
  events: FakeTokenEvent[];
  storedSessions?: string[];
};

type OrgIs = { is: { organizationId?: string } };

export function emptyDocumentCostState(): DocumentCostDbState {
  return { docs: [], links: [], sessions: [], events: [] };
}

export function createDocumentCostDb(state: () => DocumentCostDbState) {
  return {
    artifact: {
      findMany: ({
        where,
      }: {
        where: {
          organizationId?: string;
          type?: string;
          subtype?: { in: string[] };
          id?: { in: string[] };
        };
      }) =>
        state()
          .docs.filter(
            (doc) =>
              (!where.organizationId ||
                doc.organizationId === where.organizationId) &&
              (!where.type ||
                (doc.type ?? ArtifactType.Document) === where.type) &&
              (!where.subtype || where.subtype.in.includes(doc.subtype)) &&
              (!where.id || where.id.in.includes(doc.id))
          )
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((doc) => ({ id: doc.id })),
    },
    sessionDetail: {
      findMany: ({
        where,
      }: {
        where: {
          artifactId?: { in: string[] };
          canonicalCopyId?: { in: string[] };
          organizationId?: { not: string };
          artifact?: OrgIs | { organizationId?: string };
          tokenEvents?: { some: object };
        };
      }) => {
        if (where.organizationId) {
          const { not } = where.organizationId;
          return state()
            .sessions.filter(
              (session) =>
                session.organizationId !== not &&
                where.artifactId?.in.includes(session.id)
            )
            .map((session) => ({ artifactId: session.id }));
        }
        const ids = where.artifactId?.in;
        if (!(ids && where.artifact)) {
          return [];
        }
        const orgId =
          "is" in where.artifact
            ? where.artifact.is.organizationId
            : where.artifact.organizationId;
        return state()
          .sessions.filter(
            (session) =>
              ids.includes(session.id) &&
              (!orgId || session.organizationId === orgId) &&
              (!where.tokenEvents ||
                state().events.some((event) => event.sessionId === session.id))
          )
          .map((session) => ({
            artifactId: session.id,
            harness: "claude",
            externalSessionId: session.id,
            artifact: { createdById: null },
            inputTokens: session.inputTokens,
            outputTokens: 0n,
            cacheReadTokens: 0n,
            cacheWriteTokens: 0n,
            estimatedCost: session.estimatedCost,
          }));
      },
    },
    $queryRaw: (strings: TemplateStringsArray, ...bound: unknown[]) => {
      const query = Prisma.sql(strings, ...bound);
      if (!WRITING_EVIDENCE_SQL.test(query.sql)) {
        throw new Error(
          `fakeDb.$queryRaw models no statement; got: ${query.sql.slice(0, 200)}`
        );
      }
      const [organizationId, targetIds, repositorySource] = query.values;
      return fakeEvidence(state()).filter(
        (row) =>
          row.organizationId === organizationId &&
          Array.isArray(targetIds) &&
          targetIds.includes(row.targetArtifactId) &&
          (row.receiptId !== null || row.source === repositorySource)
      );
    },
  };
}

function fakeEvidence(state: DocumentCostDbState) {
  const sessionOrg = (id: string) =>
    state.sessions.find((session) => session.id === id)?.organizationId;
  const docOrg = (id: string) =>
    state.docs.find((doc) => doc.id === id)?.organizationId;
  return state.links.flatMap((link) => {
    const kind =
      link.evidence === undefined
        ? AttributionRelationshipKind.Creation
        : link.evidence;
    const orgs = new Set([
      link.organizationId,
      link.sourceOrg ?? sessionOrg(link.sessionId),
      link.targetOrg ?? docOrg(link.docId),
    ]);
    return kind === null || orgs.size !== 1
      ? []
      : [
          {
            organizationId: link.evidenceOrg ?? link.organizationId,
            agentSessionId: link.sessionId,
            targetArtifactId: link.docId,
            relationshipKind: kind,
            receiptId: `receipt:${link.sessionId}:${link.docId}`,
            source: OperationSource.Mcp,
          },
        ];
  });
}

export function fakeAllocateSessionUsageWindows(
  state: () => DocumentCostDbState,
  failing: () => ReadonlySet<string> = () => new Set()
) {
  return (
    input: { organizationId: string; agentSessionId: string },
    windows: readonly AllocationWindow[]
  ): Promise<Result<WindowAllocation[], ReconciliationFailure>> => {
    if (failing().has(input.agentSessionId)) {
      return Promise.resolve(
        Result.err({ kind: ReconciliationFailureKind.ProvenExceedsMeasured })
      );
    }
    const recipients = [
      ...new Set(
        fakeEvidence(state())
          .filter(
            (row) =>
              row.agentSessionId === input.agentSessionId &&
              row.organizationId === input.organizationId &&
              qualifiesForWritingCost(row.relationshipKind)
          )
          .map((row) => row.targetArtifactId)
      ),
    ].sort();
    return Promise.resolve(
      Result.ok(
        windows.map(
          (window): WindowAllocation =>
            Result.ok(
              equalSplit(
                state().events.filter(
                  (event) =>
                    event.sessionId === input.agentSessionId &&
                    !(window.start && event.date < window.start) &&
                    !(window.end && event.date >= window.end)
                ),
                recipients
              )
            )
        )
      )
    );
  };
}

function equalSplit(
  events: FakeTokenEvent[],
  recipients: string[]
): SessionUsageAllocation {
  const tokens = Number(events.reduce((sum, e) => sum + e.inputTokens, 0n));
  const priced = events.filter((event) => event.cost !== null);
  const micros = Math.round(
    priced.reduce((sum, event) => sum + (event.cost ?? 0), 0) * 1_000_000
  );
  const share = (total: number, index: number) =>
    recipients.length === 0
      ? 0
      : Math.floor(total / recipients.length) +
        (index < total % recipients.length ? 1 : 0);
  return {
    allocation: {
      totalTokens: tokens,
      unattributedTokens: recipients.length === 0 ? tokens : 0,
      buckets: [],
      recipients: recipients.map((recipientKey, index) => ({
        recipientKey,
        provenTokens: 0,
        estimatedTokens: share(tokens, index),
      })),
    },
    priced:
      priced.length === 0
        ? null
        : {
            totalMicros: micros,
            unattributedMicros: recipients.length === 0 ? micros : 0,
            buckets: [],
            recipients: recipients.map((recipientKey, index) => ({
              recipientKey,
              provenMicros: 0,
              estimatedMicros: share(micros, index),
            })),
          },
    unitCount: 0,
    sourceEventWindow: { earliest: null, latest: null },
    dayShares: [],
    evidenceVersion: null,
    coverage: {
      unpricedTokens: 0,
      allocatedCostMicros: priced.length === 0 ? null : micros,
      sessionCostGapMicros: null,
    },
  };
}

export async function readScopedDocumentCosts(
  organizationId: string,
  request: DocumentCostsRequest,
  userId = "user-cost-reader"
): Promise<DocumentCostsResponse> {
  const result = await documentCostScopeService.read(
    organizationId,
    userId,
    request
  );
  if (!result.ok) {
    throw new Error(
      `scoped cost read refused: ${JSON.stringify(result.error)}`
    );
  }
  return result.value;
}

export function fakeScopedCostPopulation(state: () => DocumentCostDbState) {
  return (
    organizationId: string,
    _userId: string,
    scope: DocumentCostScope
  ): Promise<Result<string[], never>> => {
    const { types, artifactIds, ...unmodeled } = scope;
    if (Object.keys(unmodeled).length > 0) {
      throw new Error(
        `fakeScopedCostPopulation models types and artifactIds only, got ${Object.keys(unmodeled).join(", ")}`
      );
    }
    const subtypes = new Set<string>(types ?? DOCUMENT_COST_DEFAULT_TYPES);
    const ids = state()
      .docs.filter(
        (doc) =>
          doc.organizationId === organizationId &&
          (doc.type ?? ArtifactType.Document) === ArtifactType.Document &&
          subtypes.has(doc.subtype) &&
          (artifactIds === undefined || artifactIds.includes(doc.id))
      )
      .map((doc) => doc.id)
      .sort();
    return Promise.resolve(Result.ok(ids));
  };
}

export function fakeStoredSessionShares(
  state: () => DocumentCostDbState,
  failing: () => ReadonlySet<string> = () => new Set()
) {
  const allocate = fakeAllocateSessionUsageWindows(state, failing);
  return async (
    organizationId: string,
    sessionIds: readonly string[],
    _recipientIds: readonly string[],
    window: { startDate?: string; endDate?: string },
    now: Date
  ): Promise<SessionShares> => {
    const stored = new Set(
      state().storedSessions ?? state().sessions.map((session) => session.id)
    );
    const start = documentMetricTrendStart(now).getTime();
    const windows: AllocationWindow[] = [
      {
        ...(window.startDate ? { start: new Date(window.startDate) } : {}),
        ...(window.endDate ? { end: new Date(window.endDate) } : {}),
      },
      ...Array.from({ length: DOCUMENT_METRIC_TREND_DAYS }, (_, day) => ({
        start: new Date(start + day * DAY_MS),
        end: new Date(Math.min(start + (day + 1) * DAY_MS, now.getTime())),
      })),
    ];
    const shares: SessionShares = new Map();
    for (const sessionId of sessionIds) {
      if (!stored.has(sessionId) || impossiblePrice(state(), sessionId)) {
        continue;
      }
      const allocated = await allocate(
        { organizationId, agentSessionId: sessionId },
        windows
      );
      const slots = allocated.ok ? allocated.value : [];
      const reconciled = slots.flatMap((slot) => (slot.ok ? [slot.value] : []));
      if (!allocated.ok || reconciled.length !== slots.length) {
        continue;
      }
      shares.set(
        sessionId,
        reconciled.map((slot, index) =>
          storedWindowShares(
            slot,
            anyPricedIn(state(), sessionId, windows[index])
          )
        )
      );
    }
    return shares;
  };
}

function storedWindowShares(
  allocation: SessionUsageAllocation,
  anyPriced: boolean
): WindowShares {
  const shares: WindowShares = new Map();
  for (const recipient of allocation.allocation.recipients) {
    if (recipient.provenTokens + recipient.estimatedTokens > 0) {
      shares.set(recipient.recipientKey, null);
    }
  }
  if (!anyPriced) {
    return shares;
  }
  for (const recipient of allocation.priced?.recipients ?? []) {
    const micros = recipient.provenMicros + recipient.estimatedMicros;
    if (micros > 0 || shares.has(recipient.recipientKey)) {
      shares.set(recipient.recipientKey, micros / MICROS_PER_USD);
    }
  }
  return shares;
}

function anyPricedIn(
  state: DocumentCostDbState,
  sessionId: string,
  window: AllocationWindow | undefined
): boolean {
  return state.events.some(
    (event) =>
      event.sessionId === sessionId &&
      !(window?.start && event.date < window.start) &&
      !(window?.end && event.date >= window.end) &&
      event.cost !== null
  );
}

const DAY_MS = 86_400_000;

function impossiblePrice(
  state: DocumentCostDbState,
  sessionId: string
): boolean {
  return state.events.some(
    (event) =>
      event.sessionId === sessionId &&
      event.cost !== null &&
      !(Number.isFinite(event.cost) && event.cost >= 0)
  );
}

const WRITING_EVIDENCE_SQL = /FROM agent_session_operation_evidence/;
