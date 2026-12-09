import "./support/attribution-parse-policy.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type OperationClaim,
  ToolResultState,
} from "@repo/api/src/types/operation-claims";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const SESSION_ID = "iss14602-upgrade";
const PREVIOUS_ATTRIBUTION_REVISION = 117;
const FORMER_SLUG_LIMIT = 200;
const FORMER_OPERATION_ID_LIMIT = 50;
const NESTED_SLUGS = Array.from(
  { length: FORMER_SLUG_LIMIT + 50 },
  (_, index) => `ISS-${index + 1}`
);
const OPERATION_IDS = Array.from(
  { length: FORMER_OPERATION_ID_LIMIT + 10 },
  (_, index) =>
    `clop_01a14224-9b59-77ba-b518-${String(index).padStart(12, "0")}`
);

test("ISS-14602 an unchanged completed revision-117 session re-derives the slugs and operation ids the former limits cut", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14602-upgrade-"));
  const db = await openTestDb(dir, { now: () => "2026-06-07T12:30:00.000Z" });
  const source = upgradeSource();
  try {
    await db.importer.importSession(source, "claude");
    const full = await storedClaims(db);
    assert.deepEqual(factLists(full), {
      nestedReferenceSlugs: NESTED_SLUGS,
      operationIds: OPERATION_IDS,
    });

    const cut = JSON.stringify(full.map(formerlyCut));
    await db.run(
      "UPDATE session_operation_claims SET claims = $1, digest = $2 WHERE session_id = $3",
      cut,
      createHash("sha256").update(cut).digest("hex"),
      SESSION_ID
    );
    await db.run(
      "UPDATE sessions SET data_revision = $1, status = $2 WHERE id = $3",
      PREVIOUS_ATTRIBUTION_REVISION,
      SESSION_STATUS.INACTIVE,
      SESSION_ID
    );
    assert.deepEqual(factLists(await storedClaims(db)), {
      nestedReferenceSlugs: NESTED_SLUGS.slice(0, FORMER_SLUG_LIMIT),
      operationIds: OPERATION_IDS.slice(0, FORMER_OPERATION_ID_LIMIT),
    });

    const summary = await runDataRevisionRebuild({
      db,
      collectors: [
        fakeCollector("claude", {
          sources: ["/fake/unchanged-revision-117.jsonl"],
          sessionIdForSource: () => SESSION_ID,
          parse: () => Promise.resolve([source]),
        }),
      ],
    });

    assert.ok(effectiveDataRevision() > PREVIOUS_ATTRIBUTION_REVISION);
    assert.equal(summary.rebuilt, 1);
    assert.deepEqual(factLists(await storedClaims(db)), {
      nestedReferenceSlugs: NESTED_SLUGS,
      operationIds: OPERATION_IDS,
    });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function upgradeSource(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SESSION_ID,
    toolUses: [
      {
        name: "mcp__closedloop__list-documents",
        id: "toolu_list",
        timestamp: "2026-06-07T10:00:20.000Z",
        resultTimestamp: "2026-06-07T10:00:21.000Z",
        input: {},
        output: "{}",
        resultState: ToolResultState.Present,
        closedloopResultFacts: { isError: false, nestedSlugs: NESTED_SLUGS },
      },
      {
        name: "Bash",
        id: "toolu_shell",
        timestamp: "2026-06-07T10:00:30.000Z",
        resultTimestamp: "2026-06-07T10:00:31.000Z",
        input: { command: "closedloop-cli batch" },
        output: "",
        resultState: ToolResultState.Present,
        shellOperationIds: OPERATION_IDS,
      },
    ],
  });
}

async function storedClaims(
  db: SqliteAgentDatabase
): Promise<OperationClaim[]> {
  const [row] = await db.prisma.client.$queryRawUnsafe<{ claims: string }[]>(
    "SELECT claims FROM session_operation_claims WHERE session_id = $1",
    SESSION_ID
  );
  if (!row) {
    throw new Error("the import stored no operation claims");
  }
  return JSON.parse(row.claims);
}

function factLists(claims: readonly OperationClaim[]): {
  nestedReferenceSlugs: string[];
  operationIds: string[];
} {
  return {
    nestedReferenceSlugs: claims.flatMap(
      (claim) => claim.nestedReferenceSlugs ?? []
    ),
    operationIds: claims.flatMap((claim) => claim.operationIds ?? []),
  };
}

function formerlyCut(claim: OperationClaim): OperationClaim {
  return {
    ...claim,
    ...(claim.nestedReferenceSlugs
      ? {
          nestedReferenceSlugs: claim.nestedReferenceSlugs.slice(
            0,
            FORMER_SLUG_LIMIT
          ),
        }
      : {}),
    ...(claim.operationIds
      ? { operationIds: claim.operationIds.slice(0, FORMER_OPERATION_ID_LIMIT) }
      : {}),
  };
}
