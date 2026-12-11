import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { resolveSessionListSearchContext } from "../src/main/database/session-list-search-context.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

const TIED_AT = "2026-10-27T12:00:00.000Z";
const NO_WINDOW = { clause: "", params: [] };

test("ISS-13180: tied branch links give the lowest link id's repository as the search fallback", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss13180-search-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => TIED_AT,
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('s1','completed')"
      );
      for (const [linkId, repo] of [
        ["l-2", "acme/beta"],
        ["l-1", "acme/alpha"],
      ] as const) {
        await db.run(
          `INSERT INTO artifacts
             (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
           VALUES (?, ?, 'branch', ?, 'feat/x', 't1', 't1')`,
          `art-${linkId}`,
          `branch:${repo}:feat/x`,
          repo
        );
        await db.run(
          `INSERT INTO session_artifact_links
             (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
           VALUES (?, 's1', ?, 'created', 'git_push', '{}', 1, ?, ?)`,
          linkId,
          `art-${linkId}`,
          TIED_AT,
          TIED_AT
        );
      }

      const alpha: string[][] = [];
      const beta: string[][] = [];
      for (let read = 0; read < 3; read += 1) {
        alpha.push(
          (await resolveSessionListSearchContext(db.prisma, "alpha", NO_WINDOW))
            .fallbackSessionIds
        );
        beta.push(
          (await resolveSessionListSearchContext(db.prisma, "beta", NO_WINDOW))
            .fallbackSessionIds
        );
      }

      assert.deepEqual(alpha, [["s1"], ["s1"], ["s1"]]);
      assert.deepEqual(beta, [[], [], []]);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
