import { LEGACY_SESSION_SYNC_CHUNK_BUDGET } from "@repo/api/src/types/agent-session";
import {
  OPERATION_EVIDENCE_MAX_CLAIM_BYTES,
  type SessionOperationEvidence,
} from "@repo/api/src/types/operation-claims";
import { operationClaimPages } from "@repo/lib/attribution/operation-claim-pages";
import { createChunkBuilders } from "./agent-session-sync-chunk-builders.js";
import { withinDecompressedCeiling } from "./agent-session-sync-chunk-packer.js";
import type { SyncPayloadSizer } from "./agent-session-sync-compression.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";

export type OperationEvidenceSyncPages = {
  first: SessionOperationEvidence;
  later: SessionOperationEvidence[];
};

export function operationEvidenceSyncPages(
  evidence: SessionOperationEvidence,
  unbounded = false,
  maxClaimBytes: number = OPERATION_EVIDENCE_MAX_CLAIM_BYTES
): OperationEvidenceSyncPages {
  const allPages = operationClaimPages(
    evidence.claims,
    maxClaimBytes,
    unbounded
  );
  const pages = unbounded ? allPages : legacyOperationClaimPages(allPages);
  if (pages.length <= 1 && pages.flat().length === evidence.claims.length) {
    return { first: evidence, later: [] };
  }
  let carried = 0;
  const [first, ...later] = (pages.length > 0 ? pages : [[]]).map(
    (claims, index): SessionOperationEvidence => {
      carried += claims.length;
      return {
        ...evidence,
        coverage: {
          ...evidence.coverage,
          claimsDroppedByCap:
            evidence.coverage.claimsDroppedByCap +
            evidence.claims.length -
            carried,
        },
        claims,
        ...(pages.length > 1 ? { page: { index, total: pages.length } } : {}),
      };
    }
  );
  return { first, later };
}

export function sessionOperationEvidencePages(
  session: Pick<SyncedAgentSession, "operationEvidence">,
  unbounded = false,
  maxClaimBytes: number = OPERATION_EVIDENCE_MAX_CLAIM_BYTES
): {
  first: SessionOperationEvidence | undefined;
  later: SessionOperationEvidence[];
} {
  return session.operationEvidence
    ? operationEvidenceSyncPages(
        session.operationEvidence,
        unbounded,
        maxClaimBytes
      )
    : { first: undefined, later: [] };
}

export function operationEvidencePageZero(
  evidence: SessionOperationEvidence
): SessionOperationEvidence {
  const { page: _place, ...pageZero } =
    operationEvidenceSyncPages(evidence).first;
  return pageZero;
}

export function needsOperationEvidencePages(
  session: Pick<SyncedAgentSession, "operationEvidence">
): boolean {
  return (
    session.operationEvidence !== undefined &&
    operationEvidenceSyncPages(session.operationEvidence).first !==
      session.operationEvidence
  );
}

export function appendLaterOperationEvidencePages(
  chunks: SyncedAgentSession[],
  pages: readonly SessionOperationEvidence[],
  buildPart: (page: SessionOperationEvidence) => SyncedAgentSession,
  limits: {
    maxBytes: number;
    sizer: SyncPayloadSizer;
    maxDecompressedBytes: number;
    unbounded?: boolean;
  }
): SyncedAgentSession[] {
  let sent = 0;
  for (const page of pages) {
    const part = buildPart(page);
    if (
      (!limits.unbounded &&
        chunks.length >= LEGACY_SESSION_SYNC_CHUNK_BUDGET) ||
      limits.sizer.byteLength(part) > limits.maxBytes ||
      !withinDecompressedCeiling(
        part,
        limits.sizer,
        limits.maxDecompressedBytes
      )
    ) {
      if (limits.unbounded) {
        return [];
      }
      break;
    }
    chunks.push(part);
    sent += 1;
  }
  if (sent < pages.length) {
    chunks.splice(0, chunks.length, ...chunks.map(withPagesSent(sent + 1)));
  }
  return chunks;
}

export function operationEvidenceChunkBuilders(
  session: SyncedAgentSession,
  paginating: Omit<
    Parameters<typeof createChunkBuilders>[1],
    "operationEvidencePageZero"
  >,
  limits: {
    maxBytes: number;
    sizer: SyncPayloadSizer;
    maxDecompressedBytes: number;
  },
  unbounded: boolean
) {
  let evidencePages = sessionOperationEvidencePages(session, unbounded);
  if (unbounded && session.operationEvidence) {
    const measure = createChunkBuilders(session, {
      ...paginating,
      expandedEvidence: true,
      operationEvidencePageZero: undefined,
    }).buildOperationEvidencePageChunk;
    evidencePages = fitEvidencePages(
      session.operationEvidence,
      measure,
      limits
    );
  }
  return {
    evidencePages,
    builders: createChunkBuilders(session, {
      ...paginating,
      expandedEvidence: unbounded,
      operationEvidencePageZero: evidencePages.first,
    }),
  };
}

function fitEvidencePages(
  evidence: SessionOperationEvidence,
  buildPart: (page: SessionOperationEvidence) => SyncedAgentSession,
  limits: {
    maxBytes: number;
    sizer: SyncPayloadSizer;
    maxDecompressedBytes: number;
  }
): OperationEvidenceSyncPages {
  const split = (
    claims: SessionOperationEvidence["claims"]
  ): SessionOperationEvidence["claims"][] => {
    const measured = buildPart({
      ...evidence,
      claims,
      page: {
        index: Number.MAX_SAFE_INTEGER - 1,
        total: Number.MAX_SAFE_INTEGER,
      },
    });
    if (
      (limits.sizer.byteLength(measured) <= limits.maxBytes &&
        withinDecompressedCeiling(
          measured,
          limits.sizer,
          limits.maxDecompressedBytes
        )) ||
      claims.length <= 1
    ) {
      return [claims];
    }
    const middle = Math.ceil(claims.length / 2);
    return [...split(claims.slice(0, middle)), ...split(claims.slice(middle))];
  };
  const pages = operationClaimPages(
    evidence.claims,
    OPERATION_EVIDENCE_MAX_CLAIM_BYTES,
    true
  ).flatMap(split);
  let carried = 0;
  const [first, ...later] = (pages.length > 0 ? pages : [[]]).map(
    (claims, index) => {
      carried += claims.length;
      return {
        ...evidence,
        claims,
        coverage: {
          ...evidence.coverage,
          claimsDroppedByCap:
            evidence.coverage.claimsDroppedByCap +
            evidence.claims.length -
            carried,
        },
        ...(pages.length > 1 ? { page: { index, total: pages.length } } : {}),
      };
    }
  );
  return { first, later };
}

function withPagesSent(
  total: number
): (part: SyncedAgentSession) => SyncedAgentSession {
  const restamp = (
    evidence: SessionOperationEvidence | undefined
  ): SessionOperationEvidence | undefined => {
    if (!evidence?.page) {
      return evidence;
    }
    const { page, ...snapshot } = evidence;
    return total > 1 ? { ...snapshot, page: { ...page, total } } : snapshot;
  };
  return (part) => {
    const operationEvidence = restamp(part.operationEvidence);
    const operationEvidenceContinuation = restamp(
      part.operationEvidenceContinuation
    );
    return {
      ...part,
      ...(operationEvidence ? { operationEvidence } : {}),
      ...(operationEvidenceContinuation
        ? { operationEvidenceContinuation }
        : {}),
    };
  };
}

export function stampChunkMetadata(
  chunks: SyncedAgentSession[]
): SyncedAgentSession[] {
  const total = chunks.length;
  return chunks.map((chunk, index) => ({
    ...chunk,
    chunk: {
      index,
      total,
      ...(total > LEGACY_SESSION_SYNC_CHUNK_BUDGET &&
      chunk.chunk?.operationEvidencePages === true
        ? { operationEvidencePages: true as const }
        : {}),
    },
  }));
}

function legacyOperationClaimPages(
  pages: ReturnType<typeof operationClaimPages>
) {
  return pages.slice(0, LEGACY_SESSION_SYNC_CHUNK_BUDGET);
}
