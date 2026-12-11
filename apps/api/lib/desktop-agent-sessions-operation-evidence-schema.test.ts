import {
  AgentSessionSyncMode,
  LEGACY_SESSION_SYNC_CHUNK_BUDGET,
} from "@repo/api/src/types/agent-session";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import {
  OperationClaimSource,
  ToolResultState,
} from "@repo/api/src/types/operation-claims";
import { describe, expect, it } from "vitest";
import {
  EvidencePartKind,
  syncedEvidencePart,
} from "@/app/agent-sessions/service/attribution/persist-operation-evidence-pages";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";

const EVIDENCE = {
  extractorVersion: 1,
  digest: "b".repeat(64),
  coverage: {
    harness: "codex",
    evidencePathSupported: true,
    closedloopMcpCalls: 1,
    shellCallsWithOperationIds: 0,
    directApiShellCommands: 0,
    unsupportedToolNames: {},
    claimsDroppedByCap: 0,
  },
  claims: [
    {
      claimKey: "codex:exec-1",
      source: OperationClaimSource.ClosedloopMcp,
      toolName: "update-document",
      operationKind: OperationKind.UpdateFields,
      resultState: ToolResultState.Present,
      operationIds: ["clop_01a14224-9b59-77ba-b518-16aaa9880991"],
    },
  ],
};

function parseSession(extras: Record<string, unknown>) {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: 2,
    batchId: "00000000-0000-4000-8000-000000000001",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [
      {
        externalSessionId: "sess-1",
        status: "active",
        startedAt: "2026-10-16T10:00:00.000Z",
        updatedAt: "2026-10-16T11:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
        ...extras,
      },
    ],
  });
  if (!parsed.ok) {
    throw new Error(`payload rejected: ${parsed.reason}`);
  }
  const [session] = parsed.payload.sessions;
  if (!session) {
    throw new Error("expected one session");
  }
  return session;
}

describe("desktop sync schema, operationEvidence (ISS-12552)", () => {
  it("round-trips a desktop-sent snapshot", () => {
    expect(
      parseSession({ operationEvidence: EVIDENCE }).operationEvidence
    ).toEqual({ ...EVIDENCE, unparsedClaims: 0 });
  });

  it("accepts an older desktop's payload, which omits it, and claims nothing", () => {
    expect("operationEvidence" in parseSession({})).toBe(false);
  });

  it("drops a snapshot it cannot parse without rejecting the session", () => {
    const session = parseSession({
      operationEvidence: { ...EVIDENCE, digest: "not-a-digest" },
    });

    expect(session.operationEvidence).toBeUndefined();
    expect(session.externalSessionId).toBe("sess-1");
  });
});

it("ISS-14798 the real ingress preserves an expanded continuation and its legacy coverage", () => {
  const evidence = {
    ...EVIDENCE,
    page: { index: 100, total: 101 },
    coverage: { ...EVIDENCE.coverage, claimsDroppedByCap: 7 },
  };
  const session = parseSession({
    chunk: { index: 100, total: 101, operationEvidencePages: true },
    operationEvidenceContinuation: evidence,
  });
  const part = syncedEvidencePart({
    evidence: session.operationEvidence,
    laterPage: session.operationEvidenceContinuation,
    chunk: session.chunk,
  });
  expect(part?.kind).toBe(EvidencePartKind.LaterPage);
  expect(part?.evidence.page).toEqual(evidence.page);
  expect(part?.evidence.coverage.claimsDroppedByCap).toBe(7);
});

it("ISS-14798 an old chunk marker does not claim expanded evidence support", () => {
  const session = parseSession({
    chunk: { index: 100, total: 101 },
    operationEvidenceContinuation: {
      ...EVIDENCE,
      page: { index: 100, total: 101 },
    },
  });
  expect(
    syncedEvidencePart({
      evidence: session.operationEvidence,
      laterPage: session.operationEvidenceContinuation,
      chunk: session.chunk,
    })
  ).toBeNull();
});

it("ISS-15223 a chunk inside the legacy budget still claims its later page without the marker", () => {
  const lastLegacyIndex = LEGACY_SESSION_SYNC_CHUNK_BUDGET - 1;
  const session = parseSession({
    chunk: { index: lastLegacyIndex, total: LEGACY_SESSION_SYNC_CHUNK_BUDGET },
    operationEvidenceContinuation: {
      ...EVIDENCE,
      page: { index: lastLegacyIndex, total: LEGACY_SESSION_SYNC_CHUNK_BUDGET },
    },
  });
  expect(session.chunk?.operationEvidencePages).toBeUndefined();
  expect(
    syncedEvidencePart({
      evidence: session.operationEvidence,
      laterPage: session.operationEvidenceContinuation,
      chunk: session.chunk,
    })?.kind
  ).toBe(EvidencePartKind.LaterPage);
});
