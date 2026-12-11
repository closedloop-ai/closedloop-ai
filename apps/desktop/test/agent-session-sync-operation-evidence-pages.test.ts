import assert from "node:assert/strict";
import { LEGACY_SESSION_SYNC_CHUNK_BUDGET } from "@repo/api/src/types/agent-session";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import {
  OPERATION_EVIDENCE_MAX_CLAIM_BYTES,
  type OperationClaim,
  OperationClaimSource,
  type SessionOperationEvidence,
} from "@repo/api/src/types/operation-claims";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { operationClaimPages } from "@repo/lib/attribution/operation-claim-pages";
import { describe, test, vi } from "vitest";
import { z } from "zod";
import {
  inProcessAgentSessionPayloadPreparer,
  prepareCandidatePayloadsIsolated,
} from "../src/main/agent-sync/agent-session-payload-preparation.js";
import {
  capabilitiesFromRegistration,
  NO_AGENT_SESSION_SYNC_CAPABILITIES,
  resolveSyncCapabilityDowngrade,
  SyncCapabilityDowngrade,
} from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import {
  gzipSyncPayloadSizer,
  identitySyncPayloadSizer,
} from "../src/main/agent-sync/agent-session-sync-compression.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncClass } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { SESSION_PAYLOAD_BYTE_CAP } from "../src/main/agent-sync/agent-session-sync-limits.js";
import {
  estimateSessionPayloadBytes,
  type PreparedAgentSessionPayload,
  prepareAgentSessionPayload,
} from "../src/main/agent-sync/agent-session-sync-payload.js";
import { preparePayloadWorkerResponse } from "../src/main/agent-sync/agent-session-sync-payload-worker.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  appendLaterOperationEvidencePages,
  operationEvidenceSyncPages,
} from "../src/main/agent-sync/operation-evidence-sync-pages.js";
import { PARSE_POLICY_ATTRIBUTION } from "../src/main/parse-policy/parse-policy.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";
import {
  outboxRows,
  PASS_NOW,
  SOURCE_KEY,
  withStore,
} from "./support/attribution-evidence-resend-store.js";
import { withParsePolicy } from "./support/attribution-parse-policy.js";

const WRITES = 300;
const PAGING = {
  ...NO_AGENT_SESSION_SYNC_CAPABILITIES,
  tokenEventOwner: true,
  operationEvidencePaging: true,
};
const NO_PAGING = { ...PAGING, operationEvidencePaging: false };

test("a paging change during preparation or a pending drain retries from the new contract", () => {
  for (const isPendingChunkDrain of [false, true]) {
    for (const [captured, current] of [
      [PAGING, NO_PAGING],
      [NO_PAGING, PAGING],
    ] as const) {
      assert.equal(
        resolveSyncCapabilityDowngrade({
          captured,
          current,
          isPendingChunkDrain,
        }),
        SyncCapabilityDowngrade.OperationEvidencePaging
      );
    }
  }
});

function writeClaim(index: number): OperationClaim {
  return {
    claimKey: `claude:toolu_${index}`,
    providerCallId: `toolu_${index}`,
    source: OperationClaimSource.ClosedloopMcp,
    toolName: "create-document-version",
    operationKind: OperationKind.CreateVersion,
    inputTargets: [{ key: "documentId", slug: `PLN-${index + 1}` }],
    requestFingerprint: "f".repeat(64),
    invokedAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString(),
  };
}

function evidence(claims: OperationClaim[]): SessionOperationEvidence {
  return {
    extractorVersion: 4,
    digest: "d".repeat(64),
    coverage: {
      harness: "claude",
      evidencePathSupported: true,
      closedloopMcpCalls: claims.length,
      shellCallsWithOperationIds: 0,
      directApiShellCommands: 0,
      unsupportedToolNames: {},
      claimsDroppedByCap: 2,
    },
    claims,
  };
}

function session(
  operationEvidence: SessionOperationEvidence,
  eventCount = 0
): SyncedAgentSession {
  return {
    externalSessionId: "sess-long",
    status: SESSION_STATUS.INACTIVE,
    harness: "claude",
    cwd: "/workspace/long",
    startedAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-02T00:00:00.000Z",
    agents: [],
    events: Array.from({ length: eventCount }, (_, i) => ({
      externalEventId: `evt-${i}`,
      eventType: "tool_use",
      toolName: "Read",
      createdAt: "2026-11-01T00:00:00.000Z",
    })),
    tokenUsageByModel: [],
    operationEvidence,
  };
}

function parts(prepared: PreparedAgentSessionPayload): SyncedAgentSession[] {
  if (prepared.kind === "chunked") {
    return [prepared.firstChunk, ...prepared.remainingChunks];
  }
  if (prepared.kind === "session") {
    return [prepared.session];
  }
  throw new Error(`session ${prepared.sessionId} was dead-lettered`);
}

async function prepare(
  sessions: SyncedAgentSession[],
  capabilities: typeof PAGING & { operationEvidenceUnboundedPaging?: boolean }
): Promise<SyncedAgentSession[]> {
  const { prepared, failures } = await prepareCandidatePayloadsIsolated(
    inProcessAgentSessionPayloadPreparer,
    sessions,
    SESSION_PAYLOAD_BYTE_CAP,
    false,
    capabilities
  );
  if (failures.length > 0) {
    throw new Error(`${failures.length} session(s) failed to prepare`);
  }
  return prepared.flatMap(parts);
}

const longEvidence = evidence(
  Array.from({ length: WRITES }, (_, i) => writeClaim(i))
);

describe("ISS-14508: a long session's evidence goes in pages", () => {
  test("every claim reaches the cloud, the last write included, page 0 on every part", async () => {
    const sent = await prepare([session(longEvidence, 3000)], PAGING);
    const pageZeroParts = sent.filter((part) => part.operationEvidence);
    const laterParts = sent.filter(
      (part) => part.operationEvidenceContinuation
    );
    const total = operationClaimPages(longEvidence.claims).length;

    assert.ok(total > 1, "the fixture's writes pass one page");
    assert.ok(pageZeroParts.length > 1, "the events split the session");
    assert.equal(laterParts.length, total - 1);
    assert.deepEqual(
      sent.slice(-laterParts.length),
      laterParts,
      "later pages come after every part carrying page 0"
    );
    for (const part of pageZeroParts) {
      assert.deepEqual(part.operationEvidence?.page, { index: 0, total });
      assert.equal(part.operationEvidenceContinuation, undefined);
    }
    laterParts.forEach((part, i) => {
      assert.deepEqual(part.operationEvidenceContinuation?.page, {
        index: i + 1,
        total,
      });
      assert.equal(part.operationEvidence, undefined);
      assert.deepEqual(part.events, []);
    });
    const delivered = [
      ...(pageZeroParts[0]?.operationEvidence?.claims ?? []),
      ...laterParts.flatMap(
        (part) => part.operationEvidenceContinuation?.claims ?? []
      ),
    ].map((claim) => claim.claimKey);
    assert.deepEqual(
      [...delivered].sort(),
      longEvidence.claims.map((claim) => claim.claimKey).sort()
    );
    assert.ok(delivered.includes(`claude:toolu_${WRITES - 1}`));
    for (const part of sent) {
      assert.ok(
        estimateSessionPayloadBytes(part) <= SESSION_PAYLOAD_BYTE_CAP,
        "every part fits the request cap"
      );
    }
  });

  test("each page counts the claims no page up to it carries as dropped", async () => {
    const sent = await prepare([session(longEvidence)], PAGING);
    const sentEvidence = [
      sent[0]?.operationEvidence,
      ...sent.flatMap((part) => part.operationEvidenceContinuation ?? []),
    ];
    let carried = 0;

    for (const evidence of sentEvidence) {
      carried += evidence?.claims.length ?? 0;
      assert.equal(
        evidence?.coverage.claimsDroppedByCap,
        2 + WRITES - carried,
        `page ${String(evidence?.page?.index)}`
      );
      assert.ok(
        new TextEncoder().encode(JSON.stringify(evidence?.claims)).length <=
          OPERATION_EVIDENCE_MAX_CLAIM_BYTES
      );
    }
    assert.equal(carried, WRITES);
  });

  test("a server without the capability is sent page 0 alone, as the whole snapshot", async () => {
    const [pageZero = []] = operationClaimPages(longEvidence.claims);
    const sent = await prepare([session(longEvidence)], NO_PAGING);

    assert.equal(sent.length, 1, "nothing forces a split");
    assert.equal(sent[0]?.operationEvidenceContinuation, undefined);
    assert.deepEqual(sent[0]?.operationEvidence, {
      ...longEvidence,
      coverage: {
        ...longEvidence.coverage,
        claimsDroppedByCap: 2 + WRITES - pageZero.length,
      },
      claims: pageZero,
    });
    const kept = longEvidence.claims.slice(0, pageZero.length);
    assert.deepEqual(pageZero, kept);
    assert.ok(
      new TextEncoder().encode(
        JSON.stringify([...kept, longEvidence.claims[pageZero.length]])
      ).length > OPERATION_EVIDENCE_MAX_CLAIM_BYTES
    );
  });

  test("evidence that fits one page goes as it did before paging", async () => {
    const short = evidence([writeClaim(0), writeClaim(1)]);
    const expected = prepareAgentSessionPayload(
      session(short),
      SESSION_PAYLOAD_BYTE_CAP
    );

    for (const capabilities of [PAGING, NO_PAGING]) {
      const sent = await prepare([session(short)], capabilities);
      assert.deepEqual(sent, parts(expected));
      assert.deepEqual(sent[0]?.operationEvidence, short);
    }
  });

  test("expanded evidence follows 100 parts while legacy peers retain bounded and restamped pages", () => {
    const { first, later } = operationEvidenceSyncPages(longEvidence);
    const base = (): SyncedAgentSession => ({
      ...session(longEvidence),
      operationEvidence: first,
    });
    const build = (page: SessionOperationEvidence): SyncedAgentSession => ({
      ...session(longEvidence),
      operationEvidence: undefined,
      operationEvidenceContinuation: page,
    });
    const limits = {
      maxBytes: SESSION_PAYLOAD_BYTE_CAP,
      sizer: identitySyncPayloadSizer,
      maxDecompressedBytes: SESSION_PAYLOAD_BYTE_CAP,
    };
    // ISS-14597: a sequence had at most 100 parts, and later pages stopped there.
    const built = Array.from({ length: 100 }, base);

    assert.ok(later.length > 1);
    appendLaterOperationEvidencePages(built, later, build, {
      ...limits,
      unbounded: true,
    });
    assert.equal(built.length, 100 + later.length);
    assert.deepEqual(built[0]?.operationEvidence, first);
    assert.deepEqual(
      built.slice(100).map((part) => part.operationEvidenceContinuation),
      later
    );

    const legacy = Array.from(
      { length: LEGACY_SESSION_SYNC_CHUNK_BUDGET },
      base
    );
    appendLaterOperationEvidencePages(legacy, later, build, limits);
    assert.equal(legacy.length, LEGACY_SESSION_SYNC_CHUNK_BUDGET);
    assert.equal(
      legacy.some((part) => part.operationEvidenceContinuation),
      false
    );

    const tooSmall = [base()];
    appendLaterOperationEvidencePages(tooSmall, later, build, {
      ...limits,
      maxBytes: estimateSessionPayloadBytes(build(later[0])) - 1,
    });
    assert.equal(tooSmall.length, 1);
    const { page: _place, ...wholePageZero } = first;
    assert.deepEqual(tooSmall[0]?.operationEvidence, wholePageZero);

    assert.deepEqual(
      appendLaterOperationEvidencePages([base()], later, build, {
        ...limits,
        unbounded: true,
        maxBytes: estimateSessionPayloadBytes(build(later[0])) - 1,
      }),
      []
    );
  });
});

describe("ISS-14508: the paging capability is read from the server's answer", () => {
  test("only an explicit true counts", () => {
    assert.equal(
      capabilitiesFromRegistration({
        agentSessionSyncOperationEvidencePaging: true,
      }).operationEvidencePaging,
      true
    );
    assert.equal(
      capabilitiesFromRegistration({}).operationEvidencePaging,
      false
    );
    assert.equal(
      capabilitiesFromRegistration(undefined).operationEvidencePaging,
      false
    );
    assert.equal(
      capabilitiesFromRegistration(
        JSON.parse('{"agentSessionSyncOperationEvidencePaging":"true"}')
      ).operationEvidencePaging,
      false
    );
  });
});

describe("ISS-14626 retained creation evidence", () => {
  test("AC-2 requeues only the owner's long sessions after a page-zero ACK and resumes the same cursor", async () => {
    const ids = ["long", "short", "other-owner", "malformed"];
    await withStore(
      {
        seeds: ids.map((id) => ({
          id,
          dataRevision: 1,
          updatedAt: PASS_NOW,
          withEvidence: true,
        })),
        laneSynced: true,
      },
      async (db) => {
        const owner = { userId: "creator", organizationId: "org" };
        await db.run(
          "UPDATE sessions SET organization_id=$1,user_id=$2",
          owner.organizationId,
          owner.userId
        );
        await db.run(
          "UPDATE sessions SET user_id=$1 WHERE id=$2",
          "someone-else",
          "other-owner"
        );
        await db.run(
          "UPDATE session_operation_claims SET claims=$1 WHERE session_id IN ('long','other-owner')",
          JSON.stringify(longEvidence.claims)
        );
        await db.run(
          "UPDATE session_operation_claims SET claims=$1 WHERE session_id=$2",
          "{broken",
          "malformed"
        );
        const reconcile = db.syncSource.reconcileOperationEvidenceReplay;
        assert.ok(reconcile);
        await reconcile(SOURCE_KEY, owner, false);
        assert.deepEqual(await outboxRows(db), []);
        await reconcile(SOURCE_KEY, owner, true);
        assert.deepEqual(
          (await outboxRows(db)).map((row) => row.id),
          ["long"]
        );
        await db.syncSource.clearOutboxEntries?.(SOURCE_KEY, ["long"]);
        await reconcile(SOURCE_KEY, owner, true);
        assert.deepEqual(await outboxRows(db), []);
        await reconcile(SOURCE_KEY, owner, false);
        await reconcile(SOURCE_KEY, owner, true);
        assert.deepEqual(
          (await outboxRows(db)).map((row) => row.id),
          ["long"]
        );
      }
    );
  });

  test("AC-2 the replay scan pages over the claims key, so a full page with no match still advances to a later long session", async () => {
    const short = Array.from(
      { length: 100 },
      (_, index) => `a-${String(index).padStart(3, "0")}`
    );
    const ids = [...short, "b-long"];
    await withStore(
      {
        seeds: ids.map((id) => ({
          id,
          dataRevision: 1,
          updatedAt: PASS_NOW,
          withEvidence: true,
        })),
        laneSynced: true,
      },
      async (db) => {
        const owner = { userId: "creator", organizationId: "org" };
        await db.run(
          "UPDATE sessions SET organization_id=$1,user_id=$2",
          owner.organizationId,
          owner.userId
        );
        await db.run(
          "UPDATE session_operation_claims SET claims=$1 WHERE session_id=$2",
          JSON.stringify(longEvidence.claims),
          "b-long"
        );
        const realRead = db.prisma.read.bind(db.prisma);
        const pages: string[][] = [];
        const read = vi
          .spyOn(db.prisma, "read")
          .mockImplementation(async (fn) => {
            const rows = await realRead(fn);
            const page = scannedPageSchema.safeParse(rows);
            if (page.success) {
              pages.push(page.data.map((row) => row.id));
            }
            return rows;
          });
        const reconcile = db.syncSource.reconcileOperationEvidenceReplay;
        assert.ok(reconcile);
        try {
          await reconcile(SOURCE_KEY, owner, true);
        } finally {
          read.mockRestore();
        }
        assert.deepEqual(pages[0], short);
        assert.ok(pages.every((page) => page.length <= 100));
        assert.deepEqual(
          (await outboxRows(db)).map((row) => row.id),
          ["b-long"]
        );
      }
    );
  });

  test("AC-2 ACK of an unpaged upload followed by paging registration sends and acknowledges its later claims", async () => {
    await withParsePolicy(PARSE_POLICY_ATTRIBUTION, async () => {
      const identity = { userId: "user", organizationId: "org" };
      const id = "historical";
      const source = new FakeSyncSource([
        {
          ...makeSyncedSession(id, PASS_NOW),
          ...identity,
          operationEvidence: longEvidence,
        },
      ]);
      let failedQueueAttempt = false;
      const sourceWithReplay = Object.assign(source, {
        reconcileOperationEvidenceReplay: vi.fn(
          async (key: string, _owner: typeof identity, paging: boolean) => {
            if (paging && !failedQueueAttempt) {
              failedQueueAttempt = true;
              throw new Error("Temporary outbox write failure");
            }
            if (paging) {
              await source.enqueueOutboxEntries(key, [
                {
                  externalSessionId: id,
                  syncClass: AgentSessionSyncClass.Backfill,
                },
              ]);
            }
          }
        ),
      });
      let paging = false;
      const sent: SyncedAgentSession[] = [];
      const service = new AgentSessionSyncService({
        getSource: () => sourceWithReplay,
        getSyncComputeTargetId: () => "device",
        getSyncIdentity: () => identity,
        isHttpReady: () => true,
        isSyncTokenEventOwnerSupported: () => true,
        isSyncOperationEvidencePagingSupported: () => paging,
        sendBatch: (batch) => {
          sent.push(...batch.sessions);
          return Promise.resolve({
            accepted: true,
            acceptedSessionIds: batch.sessions.map(
              (row) => row.externalSessionId
            ),
          });
        },
      });
      service.start();
      try {
        await vi.waitFor(() => assert.equal(sent.length, 1));
        await service.whenSessionSyncSettled();
        assert.equal(sent[0]?.operationEvidence?.page, undefined);
        assert.ok(
          (sent[0]?.operationEvidence?.coverage.claimsDroppedByCap ?? 0) > 2
        );
        paging = true;
        await vi.waitFor(
          async () => {
            service.refresh();
            await service.whenSessionSyncSettled();
            assert.ok(
              sent.some((row) =>
                row.operationEvidenceContinuation?.claims.some(
                  (claim) =>
                    claim.claimKey === longEvidence.claims.at(-1)?.claimKey
                )
              )
            );
          },
          { timeout: 5000 }
        );
        await service.whenSessionSyncSettled();
        assert.deepEqual(
          source.pendingOutboxIds(buildAgentSessionSyncSourceKey("device")),
          []
        );
        assert.equal(failedQueueAttempt, true);
        const deliveries = sent.length;
        service.refresh();
        await service.whenSessionSyncSettled();
        assert.equal(sent.length, deliveries);
      } finally {
        service.stop();
      }
    });
  });
});

const scannedPageSchema = z.array(z.object({ id: z.string() }).loose());

describe("ISS-14798 lossless operation evidence delivery", () => {
  test("delivers all claims beyond 100 parts under the expanded receiver contract", async () => {
    const nestedReferenceSlugs = Array.from(
      { length: 200 },
      (_, i) => `PRD-${100_000 + i}`
    );
    const claims = Array.from({ length: 2000 }, (_, i) => ({
      ...writeClaim(i),
      nestedReferenceSlugs,
    }));
    const sent = await prepare([session(evidence(claims))], {
      ...PAGING,
      operationEvidenceUnboundedPaging: true,
    });
    assert.ok(sent.length > LEGACY_SESSION_SYNC_CHUNK_BUDGET);
    const carried = [
      sent[0]?.operationEvidence,
      ...sent.map((part) => part.operationEvidenceContinuation),
    ].flatMap((page) => page?.claims ?? []);
    assert.deepEqual(
      carried.map((claim) => claim.claimKey).sort(),
      claims.map((claim) => claim.claimKey).sort()
    );
    assert.equal(
      sent.at(-1)?.operationEvidenceContinuation?.coverage.claimsDroppedByCap,
      2
    );
    for (const part of sent) {
      assert.equal(part.chunk?.operationEvidencePages, true);
      assert.ok(estimateSessionPayloadBytes(part) <= SESSION_PAYLOAD_BYTE_CAP);
    }
  });

  test("subdivides evidence to the measured part byte budget instead of dropping its tail", async () => {
    const claims = Array.from({ length: WRITES }, (_, i) => writeClaim(i));
    const maxBytes = 3072;
    const { prepared, failures } = await prepareCandidatePayloadsIsolated(
      inProcessAgentSessionPayloadPreparer,
      [session(evidence(claims))],
      maxBytes,
      false,
      { ...PAGING, operationEvidenceUnboundedPaging: true }
    );
    assert.deepEqual(failures, []);
    const sent = prepared.flatMap(parts);
    const carried = [
      sent[0]?.operationEvidence,
      ...sent.map((part) => part.operationEvidenceContinuation),
    ].flatMap((page) => page?.claims ?? []);
    assert.deepEqual(
      carried.map((claim) => claim.claimKey).sort(),
      claims.map((claim) => claim.claimKey).sort()
    );
    for (const part of sent) {
      assert.ok(estimateSessionPayloadBytes(part) <= maxBytes);
    }
  });
});

test("ISS-14798 the production payload worker preserves the expanded evidence contract", () => {
  const claims = Array.from({ length: WRITES }, (_, i) => writeClaim(i));
  const response = preparePayloadWorkerResponse({
    requestId: "expanded-evidence",
    sessions: [session(evidence(claims))],
    maxBytes: 3072,
    operationEvidenceUnboundedPaging: true,
  });
  if (!response.ok) {
    throw new Error(response.error);
  }
  assert.equal(response.ok, true);
  const sent = response.payloads.flatMap(parts);
  const carried = [
    sent[0]?.operationEvidence,
    ...sent.map((part) => part.operationEvidenceContinuation),
  ].flatMap((page) => page?.claims ?? []);
  assert.equal(carried.length, claims.length);
  assert.deepEqual(
    carried.map((claim) => claim.claimKey).sort(),
    claims.map((claim) => claim.claimKey).sort()
  );
});

test("ISS-14798 expanded paging requires an explicit new server capability", () => {
  assert.equal(
    capabilitiesFromRegistration({
      agentSessionSyncOperationEvidencePaging: true,
    }).operationEvidenceUnboundedPaging,
    false
  );
  assert.equal(
    capabilitiesFromRegistration({
      agentSessionSyncOperationEvidencePaging: true,
      agentSessionSyncOperationEvidenceUnboundedPaging: true,
    }).operationEvidenceUnboundedPaging,
    true
  );
  assert.equal(
    capabilitiesFromRegistration(undefined).operationEvidenceUnboundedPaging,
    false
  );
});

test("ISS-14798 the decompressed ceiling subdivides gzip evidence without losing claims", () => {
  const claims = Array.from({ length: WRITES }, (_, i) => writeClaim(i));
  const maxDecompressedBytes = 3072;
  const sent = parts(
    prepareAgentSessionPayload(
      session(evidence(claims)),
      SESSION_PAYLOAD_BYTE_CAP,
      gzipSyncPayloadSizer,
      maxDecompressedBytes,
      false,
      undefined,
      false,
      true
    )
  );
  const carried = [
    sent[0]?.operationEvidence,
    ...sent.map((part) => part.operationEvidenceContinuation),
  ].flatMap((page) => page?.claims ?? []);
  assert.deepEqual(
    carried.map((claim) => claim.claimKey).sort(),
    claims.map((claim) => claim.claimKey).sort()
  );
  for (const part of sent) {
    assert.ok(
      gzipSyncPayloadSizer.decompressedByteLength(part) <= maxDecompressedBytes
    );
  }
});

test("ISS-14798 a valid claim larger than the former page target travels on its own part", async () => {
  const claim = {
    ...writeClaim(0),
    inputTargets: Array.from({ length: 200 }, (_, i) => ({
      key: `field-${i}`,
      slug: "a".repeat(256),
    })),
  };
  assert.ok(
    Buffer.byteLength(JSON.stringify([claim])) >
      OPERATION_EVIDENCE_MAX_CLAIM_BYTES
  );
  const sent = await prepare([session(evidence([claim, writeClaim(1)]))], {
    ...PAGING,
    operationEvidenceUnboundedPaging: true,
  });
  const carried = [
    sent[0]?.operationEvidence,
    ...sent.map((part) => part.operationEvidenceContinuation),
  ].flatMap((page) => page?.claims ?? []);
  assert.deepEqual(carried, [claim, writeClaim(1)]);
});
