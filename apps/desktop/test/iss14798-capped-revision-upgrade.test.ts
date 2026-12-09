import "./support/attribution-parse-policy.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LEGACY_SESSION_SYNC_CHUNK_BUDGET } from "@repo/api/src/types/agent-session";
import type { OperationClaim } from "@repo/api/src/types/operation-claims";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { operationClaimPages } from "@repo/lib/attribution/operation-claim-pages";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { settleSelfContinuedDrain } from "./agent-session-sync-service-fixtures.js";
import {
  deliveredClaimKeys,
  fullSession,
  IDENTITY,
  SESSION_ID,
} from "./helpers/capped-evidence-harness.js";
import { fakeCollector } from "./normalized-session-test-utils.js";

const PREVIOUS_ATTRIBUTION_REVISION = 116;
const UPGRADE_WRITES = 3000;
const NOW = "2026-06-07T12:30:00.000Z";

test("ISS-14798 an unchanged completed revision-116 session re-derives claims discarded by the former 100-page extractor", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14798-upgrade-"));
  const db = await openTestDb(dir, {
    now: () => NOW,
    getUserIdentity: () => IDENTITY,
  });
  const source = upgradeSource();
  const sent: SyncedAgentSession[] = [];
  const bootAndDrain = async () => {
    sent.length = 0;
    const service = new AgentSessionSyncService({
      isHttpReady: () => true,
      getSource: () => db.syncSource,
      getSyncComputeTargetId: () => "iss14798-upgrade-target",
      getSyncIdentity: () => IDENTITY,
      isSyncTokenEventOwnerSupported: () => true,
      isSyncOperationEvidencePagingSupported: () => true,
      isSyncOperationEvidenceUnboundedPagingSupported: () => true,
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
      await settleSelfContinuedDrain(service, UPGRADE_WRITES + 10);
    } finally {
      service.stop();
    }
  };
  try {
    await db.importer.importSession(source, "claude");
    const [full] = await db.prisma.client.$queryRawUnsafe<
      { claims: string; coverage: string }[]
    >(
      "SELECT claims, coverage FROM session_operation_claims WHERE session_id = $1",
      SESSION_ID
    );
    assert.ok(full);
    const claims: OperationClaim[] = JSON.parse(full.claims);
    assert.ok(claims.length >= UPGRADE_WRITES);
    const legacyClaims = operationClaimPages(claims)
      .slice(0, LEGACY_SESSION_SYNC_CHUNK_BUDGET)
      .flat();
    assert.ok(legacyClaims.length < claims.length);
    await db.run(
      "UPDATE session_operation_claims SET claims = $1, coverage = $2, digest = $3 WHERE session_id = $4",
      JSON.stringify(legacyClaims),
      JSON.stringify({
        ...JSON.parse(full.coverage),
        claimsDroppedByCap: claims.length - legacyClaims.length,
      }),
      createHash("sha256")
        .update("revision-116-capped-extraction")
        .digest("hex"),
      SESSION_ID
    );
    await db.run(
      "UPDATE sessions SET data_revision = $1, status = $2 WHERE id = $3",
      PREVIOUS_ATTRIBUTION_REVISION,
      SESSION_STATUS.INACTIVE,
      SESSION_ID
    );
    await bootAndDrain();
    assert.deepEqual(
      deliveredClaimKeys(sent),
      legacyClaims.map((claim) => claim.claimKey).sort()
    );
    const summary = await runDataRevisionRebuild({
      db,
      collectors: [
        fakeCollector("claude", {
          sources: ["/fake/unchanged-revision-116.jsonl"],
          sessionIdForSource: () => SESSION_ID,
          parse: () => Promise.resolve([source]),
        }),
      ],
    });
    assert.equal(summary.rebuilt, 1);
    assert.ok(effectiveDataRevision() > PREVIOUS_ATTRIBUTION_REVISION);
    await bootAndDrain();
    assert.deepEqual(
      deliveredClaimKeys(sent),
      claims.map((claim) => claim.claimKey).sort()
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function upgradeSource() {
  const source = fullSession();
  const template = source.toolUses[0];
  if (!template) {
    throw new Error("upgrade fixture requires an observed tool use");
  }
  const nestedSlugs = Array.from(
    { length: 200 },
    (_, index) => `PRD-${index + 1}`
  );
  return {
    ...source,
    toolUses: Array.from({ length: UPGRADE_WRITES }, (_, index) => ({
      ...template,
      id: `toolu_upgrade_${index}`,
      closedloopResultFacts: { isError: false, nestedSlugs },
    })),
  };
}
