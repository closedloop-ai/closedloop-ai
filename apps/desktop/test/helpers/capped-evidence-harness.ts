/**
 * @file capped-evidence-harness.ts
 * @description ISS-14772 real-store harness: a store holding one session whose
 * operation evidence desktop-v0.17.960 stored capped at one page, already
 * delivered to and acknowledged by a paging cloud, so the cloud holds exactly
 * the capped set. Every later re-derive goes through a production writer (the
 * importer or the boot rebuild) and every send through a real
 * `AgentSessionSyncService`; delivery is judged by the union of claim keys
 * across the sends the transport accepted.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DesktopAgentSessionsAck } from "@repo/api/src/types/agent-session";
import { ToolResultState } from "@repo/api/src/types/operation-claims";
import type {
  AgentSessionSyncTransportPayload,
  SyncedAgentSession,
} from "../../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../../src/main/agent-sync/agent-session-sync-service.js";
import { runDataRevisionRebuild } from "../../src/main/collectors/engine/data-revision-rebuild.js";
import type { DataRevisionRebuildSummary } from "../../src/main/collectors/engine/data-revision-rebuild-summary.js";
import type {
  NormalizedSession,
  NormalizedToolUse,
} from "../../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../../src/main/database/sqlite.js";
import type { SignedInUserIdentity } from "../../src/main/util/user-identity.js";
import { openTestDb } from "../agent-db-test-utils.js";
import { settleSelfContinuedDrain } from "../agent-session-sync-service-fixtures.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "../normalized-session-test-utils.js";

export const SESSION_ID = "iss14772-capped";
export const IDENTITY: SignedInUserIdentity = {
  userId: "user-iss14772",
  organizationId: "org-iss14772",
};
const COMPUTE_TARGET = "target-iss14772";
/** More writes than one evidence page holds, so the complete set pages. */
export const WRITES = 600;
/** What desktop-v0.17.960 kept of SES-107570's evidence. */
const CAPPED_KEPT = 79;
const IMPORT_CLOCK = "2026-06-07T12:00:00.000Z";
export const REDERIVE_CLOCK = "2026-06-07T12:30:00.000Z";
const MIGRATION_SQL = new URL(
  "../../prisma/migrations/20261121015800_iss14508_rederive_capped_operation_claims/migration.sql",
  import.meta.url
);

/** What the connected cloud negotiates and who is signed in, for one boot. */
type LaneConditions = {
  /** `agentSessionSyncOperationEvidencePaging`; default true. */
  paging?: boolean;
  /** `agentSessionSyncTokenEventOwner`; default true. */
  owners?: boolean;
  computeTargetId?: string;
  /** Answer for one batch; default accepts every session in it. */
  answer?: (batch: AgentSessionSyncTransportPayload) => DesktopAgentSessionsAck;
};

export type CappedEvidenceHarness = {
  db: SqliteAgentDatabase;
  /** Sessions the transport accepted, across every service started. */
  sent: SyncedAgentSession[];
  setClock: (iso: string) => void;
  startService: (lane?: LaneConditions) => AgentSessionSyncService;
  /** A fresh service on the same store, as an app boot builds one; settled. */
  bootAndSettle: (lane?: LaneConditions) => Promise<SyncedAgentSession[]>;
  /** The migration that parks capped sessions, then the post-boot rebuild. */
  upgradeBoot: () => Promise<DataRevisionRebuildSummary>;
  /** The post-boot rebuild alone, as a maintenance rerun runs it. */
  rederive: () => Promise<DataRevisionRebuildSummary>;
  storedClaimCount: () => Promise<number>;
  replayMarkerSet: () => Promise<boolean>;
};

/**
 * Run `run` against a store holding the capped session as desktop-v0.17.960
 * left it, already acknowledged by a paging cloud.
 */
export async function withCappedSessionInCloud(
  run: (harness: CappedEvidenceHarness) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14772-"));
  let clock = IMPORT_CLOCK;
  const db = await openTestDb(dir, {
    now: () => clock,
    getUserIdentity: () => IDENTITY,
  });
  const sent: SyncedAgentSession[] = [];
  const startService = (lane: LaneConditions = {}) => {
    const service = new AgentSessionSyncService({
      isHttpReady: () => true,
      getSource: () => db.syncSource,
      getSyncComputeTargetId: () => lane.computeTargetId ?? COMPUTE_TARGET,
      getSyncIdentity: () => IDENTITY,
      isSyncTokenEventOwnerSupported: () => lane.owners ?? true,
      isSyncOperationEvidencePagingSupported: () => lane.paging ?? true,
      sendBatch: (batch) => {
        const ack = lane.answer?.(batch) ?? acceptAll(batch);
        if (ack.accepted) {
          sent.push(...batch.sessions);
        }
        return Promise.resolve(ack);
      },
    });
    service.start();
    return service;
  };
  const bootAndSettle = async (lane: LaneConditions = {}) => {
    sent.length = 0;
    const service = startService(lane);
    try {
      await settleSelfContinuedDrain(service);
      await service.whenSessionSyncSettled();
    } finally {
      service.stop();
    }
    return [...sent];
  };
  const rederive = () =>
    runDataRevisionRebuild({
      collectors: [
        fakeCollector("claude", {
          sources: [`/fake/${SESSION_ID}.jsonl`],
          sessionIdForSource: () => SESSION_ID,
          parse: () => Promise.resolve([fullSession()]),
        }),
      ],
      db,
    });
  const harness: CappedEvidenceHarness = {
    db,
    sent,
    setClock: (iso) => {
      clock = iso;
    },
    startService,
    bootAndSettle,
    upgradeBoot: async () => {
      await db.run(await readFile(MIGRATION_SQL, "utf8"));
      const parkedRevision = await dataRevision(db);
      if (parkedRevision !== 0) {
        throw new Error(
          `precondition: the ISS-14508 migration parks the capped session at revision 0, got ${parkedRevision}`
        );
      }
      clock = REDERIVE_CLOCK;
      return await rederive();
    },
    rederive,
    storedClaimCount: async () => {
      const [row] = await db.prisma.client.$queryRawUnsafe<
        { claims: string }[]
      >(
        "SELECT claims FROM session_operation_claims WHERE session_id = $1",
        SESSION_ID
      );
      return JSON.parse(row?.claims ?? "[]").length;
    },
    replayMarkerSet: async () => {
      const rows = await db.prisma.client.$queryRawUnsafe<
        { owner: string | null }[]
      >("SELECT operation_evidence_replay_owner AS owner FROM sync_state");
      return rows.some((row) => row.owner !== null);
    },
  };
  try {
    await db.importer.importSession(fullSession(), "claude");
    const kept = await capStoredEvidenceAs960(db);
    // Positive control: the cloud holds the capped set, and only it.
    const delivered = deliveredClaimKeys(await bootAndSettle());
    if (JSON.stringify(delivered) !== JSON.stringify(kept)) {
      throw new Error(
        `precondition: the first boot delivers exactly the ${kept.length} capped claims, got ${delivered.length}`
      );
    }
    await run(harness);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

/** The session as the transcript holds it today: every write, uncapped. */
export function fullSession(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SESSION_ID,
    toolUses: Array.from({ length: WRITES }, (_, index) => writeTool(index)),
  });
}

export function allClaimKeys(): string[] {
  return Array.from(
    { length: WRITES },
    (_, index) => `claude:toolu_write_${index}`
  ).sort();
}

/** Every distinct claim key the accepted sends carried for the session, sorted. */
export function deliveredClaimKeys(
  sent: readonly SyncedAgentSession[]
): string[] {
  const keys = new Set<string>();
  for (const part of sent) {
    if (part.externalSessionId !== SESSION_ID) {
      continue;
    }
    for (const claim of [
      ...(part.operationEvidence?.claims ?? []),
      ...(part.operationEvidenceContinuation?.claims ?? []),
    ]) {
      keys.add(claim.claimKey);
    }
  }
  return [...keys].sort();
}

async function dataRevision(db: SqliteAgentDatabase): Promise<number> {
  const [row] = await db.prisma.client.$queryRawUnsafe<
    { data_revision: number }[]
  >("SELECT data_revision FROM sessions WHERE id = $1", SESSION_ID);
  return Number(row?.data_revision);
}

function acceptAll(
  batch: AgentSessionSyncTransportPayload
): DesktopAgentSessionsAck {
  return {
    accepted: true,
    acceptedSessionIds: batch.sessions.map(
      (session) => session.externalSessionId
    ),
  };
}

/**
 * Rewrite the stored evidence to the one page desktop-v0.17.960 kept, and
 * return the kept claim keys, sorted.
 */
async function capStoredEvidenceAs960(
  db: SqliteAgentDatabase
): Promise<string[]> {
  const [row] = await db.prisma.client.$queryRawUnsafe<
    { claims: string; coverage: string }[]
  >(
    "SELECT claims, coverage FROM session_operation_claims WHERE session_id = $1",
    SESSION_ID
  );
  if (!row) {
    throw new Error("precondition: the importer stored the session's evidence");
  }
  const claims: { claimKey: string }[] = JSON.parse(row.claims);
  if (claims.length !== WRITES) {
    throw new Error(
      `precondition: the importer stored ${WRITES} claims, got ${claims.length}`
    );
  }
  const kept = claims.slice(0, CAPPED_KEPT);
  await db.run(
    "UPDATE session_operation_claims SET claims = $1, coverage = $2, digest = $3 WHERE session_id = $4",
    JSON.stringify(kept),
    JSON.stringify({
      ...JSON.parse(row.coverage),
      claimsDroppedByCap: WRITES - CAPPED_KEPT,
    }),
    createHash("sha256").update("capped-by-desktop-v0.17.960").digest("hex"),
    SESSION_ID
  );
  return kept.map((claim) => claim.claimKey).sort();
}

function writeTool(index: number): NormalizedToolUse {
  return {
    name: "mcp__closedloop__create-document-version",
    id: `toolu_write_${index}`,
    timestamp: "2026-06-07T10:00:20.000Z",
    resultTimestamp: "2026-06-07T10:00:21.000Z",
    input: { documentId: "PLN-2191", content: `version ${index}` },
    output: "{}",
    resultState: ToolResultState.Present,
    closedloopResultFacts: { isError: false, nestedSlugs: [] },
  };
}
