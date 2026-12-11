import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArtifactRefMethod } from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { backfillArtifactLinksFromTranscripts } from "../src/main/collectors/parsing/artifact-link-backfill.js";
import { EXTRACTOR_VERSION } from "../src/main/collectors/parsing/artifact-ref-extractor-version.js";
import {
  Harness,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";

const ARTIFACT_UPSERT_COLUMN_COUNT = 14;

test("artifact-link backfill uses injected parser for transcript scans", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-parser-"));
  const transcriptPath = join(dir, "backfill-worker.jsonl");
  const parseCalls: string[] = [];
  const queries: Array<{ query: string; params?: unknown[] }> = [];
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({
      existingSessionIds: ["backfill-worker"],
      onQuery: (query, params) => {
        queries.push({ query, params });
      },
    });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      parseSessionFile: (filePath) => {
        parseCalls.push(filePath);
        return Promise.resolve(makeSession("backfill-worker"));
      },
    });

    assert.equal(result.scanned, 1);
    assert.equal(result.errors, 0);
    assert.deepEqual(parseCalls, [transcriptPath]);
    assert.equal(
      queries.some(({ query }) =>
        query.includes("INSERT INTO artifact_link_backfill_seen")
      ),
      true
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill yields after maintenance writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-yield-"));
  const transcriptPath = join(dir, "backfill-yield.jsonl");
  const delayCalls: number[] = [];
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({ existingSessionIds: ["backfill-yield"] });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      cooperativeDelay: (ms) => {
        delayCalls.push(ms);
        return Promise.resolve();
      },
      parseSessionFile: () => Promise.resolve(makeSession("backfill-yield")),
    });

    assert.equal(result.scanned, 1);
    assert.deepEqual(delayCalls, [50]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill preserves launch-metadata artifact links", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-launch-link-"));
  const transcriptPath = join(dir, "launch-link.jsonl");
  const queries: Array<{ query: string; params?: unknown[] }> = [];
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({
      existingSessionIds: ["launch-link"],
      onQuery: (query, params) => {
        queries.push({ query, params });
      },
    });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      parseSessionFile: () => Promise.resolve(makeSession("launch-link")),
    });

    assert.equal(result.scanned, 1);
    const deleteQuery = queries.find(({ query }) =>
      query.includes("DELETE FROM session_artifact_links")
    );
    assert.ok(deleteQuery);
    assert.equal(deleteQuery.query.includes("method NOT IN"), true);
    assert.equal(deleteQuery.params?.[0], "launch-link");
    assert.equal(
      deleteQuery.params?.includes(ArtifactRefMethod.LaunchMetadata),
      true
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill re-enqueues the session when a reviewed-PR link method changes (FEA-3851)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-method-requeue-"));
  const transcriptPath = join(dir, "method-requeue.jsonl");
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = await openTestDb(dir);
    try {
      const session = makeSession("method-requeue", {
        artifacts: {
          prs: [],
          issues: [],
          repo: "closedloop-ai/closedloop-ai",
        },
        toolUses: [
          {
            name: "Bash",
            timestamp: "2026-06-07T12:01:00.000Z",
            input: { command: "gh pr review 4242 --approve" },
          },
        ],
      });
      await db.importer.importSession(session, Harness.Claude);

      const linkKey = { sessionId: "method-requeue", relation: "reviewed" };
      const readMethod = async () => {
        const rows = await db.prisma.client.$queryRawUnsafe<
          { method: string }[]
        >(
          `SELECT method FROM session_artifact_links
             WHERE session_id = $1 AND relation = $2`,
          linkKey.sessionId,
          linkKey.relation
        );
        return rows[0]?.method ?? null;
      };
      assert.equal(
        await readMethod(),
        "pr_review_feedback_command",
        "the reviewed PR should first persist as a feedback write"
      );

      await db.run(
        `UPDATE session_artifact_links SET method = 'pr_review_command'
           WHERE session_id = $1 AND relation = $2`,
        linkKey.sessionId,
        linkKey.relation
      );
      const staleUpdatedAt = "2020-01-01T00:00:00.000Z";
      await db.run(
        "UPDATE sessions SET updated_at = $1 WHERE id = $2",
        staleUpdatedAt,
        "method-requeue"
      );

      const result = await backfillArtifactLinksFromTranscripts(db.prisma, {
        listTranscriptFiles: () => [transcriptPath],
        sessionIdFromPath: () => "method-requeue",
        parseSessionFile: () => Promise.resolve(session),
      });
      assert.equal(result.scanned, 1);

      assert.equal(
        await readMethod(),
        "pr_review_feedback_command",
        "the backfill re-derives the corrected feedback-write method"
      );
      const sessionRows = await db.prisma.client.$queryRawUnsafe<
        { updated_at: string }[]
      >("SELECT updated_at FROM sessions WHERE id = $1", "method-requeue");
      assert.ok(
        (sessionRows[0]?.updated_at ?? "") > staleUpdatedAt,
        "a method-only correction must bump sessions.updated_at to re-sync"
      );
    } finally {
      await db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill isolates malformed monitored evidence from valid siblings", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-json-guard-"));
  const transcriptPath = join(dir, "json-guard.jsonl");
  writeFileSync(transcriptPath, "{}\n");
  const db = await openTestDb(dir);
  try {
    const session = makeSession("json-guard", {
      artifacts: {
        prs: [],
        issues: [],
        repo: "closedloop-ai/closedloop-ai",
      },
      toolUses: [
        {
          name: "Bash",
          timestamp: "2026-06-07T12:01:00.000Z",
          input: { command: "gh pr review 4242 --approve" },
        },
        {
          name: "Bash",
          timestamp: "2026-06-07T12:01:01.000Z",
          input: { command: "gh pr review 4243 --approve" },
        },
      ],
    });
    await db.importer.importSession(session, Harness.Claude);
    const before = await db.prisma.client.$queryRawUnsafe<
      { id: string; evidence: string }[]
    >(
      "SELECT id, evidence FROM session_artifact_links WHERE session_id = $1 ORDER BY id",
      "json-guard"
    );
    assert.equal(before.length, 2);
    await db.run(
      "UPDATE session_artifact_links SET evidence = $1 WHERE id = $2",
      "{malformed-json",
      before[0]?.id
    );

    const result = await backfillArtifactLinksFromTranscripts(db.prisma, {
      listTranscriptFiles: () => [transcriptPath],
      sessionIdFromPath: () => "json-guard",
      parseSessionFile: () => Promise.resolve(session),
    });

    assert.equal(result.errors, 0);
    const after = await db.prisma.client.$queryRawUnsafe<
      { evidence: string }[]
    >(
      "SELECT evidence FROM session_artifact_links WHERE session_id = $1 ORDER BY id",
      "json-guard"
    );
    assert.equal(after.length, 2);
    assert.equal(
      after.every((row) => JSON.parse(row.evidence)),
      true
    );
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill does not mark seen after partial link persistence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-partial-"));
  const transcriptPath = join(dir, "partial.jsonl");
  const queries: string[] = [];
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({
      existingSessionIds: ["partial"],
      failArtifactInsert: true,
      onQuery: (query) => {
        queries.push(query);
      },
    });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      parseSessionFile: () =>
        Promise.resolve(
          makeSession("partial", {
            toolUses: [
              {
                name: "mcp__closedloop__get_document",
                timestamp: "2026-06-07T12:01:00.000Z",
                input: { documentId: "FEA-1967" },
              },
            ],
          })
        ),
    });

    assert.equal(result.errors, 1);
    assert.equal(
      queries.some((query) =>
        query.includes("INSERT INTO artifact_link_backfill_seen")
      ),
      false
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill stops after seen-cache lookup when cancelled", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-seen-cancel-"));
  const transcriptPath = join(dir, "seen-cancel.jsonl");
  let shouldContinueCalls = 0;
  let parseCalls = 0;
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({ existingSessionIds: ["seen-cancel"] });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      shouldContinue: () => ++shouldContinueCalls === 1,
      parseSessionFile: () => {
        parseCalls++;
        return Promise.resolve(makeSession("seen-cancel"));
      },
    });

    assert.equal(result.scanned, 0);
    assert.equal(parseCalls, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill default transcript listing rejects symlinks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-symlink-"));
  const outsideDir = mkdtempSync(
    join(tmpdir(), "artifact-backfill-symlink-out-")
  );
  const previousClaudeHome = process.env.CLAUDE_HOME;
  const parseCalls: string[] = [];
  try {
    const projectDir = join(dir, "projects", "encoded-project");
    mkdirSync(projectDir, { recursive: true });
    const realTranscript = join(projectDir, "real.jsonl");
    const outsideTranscript = join(outsideDir, "outside.jsonl");
    const linkedTranscript = join(projectDir, "linked.jsonl");
    writeFileSync(realTranscript, "{}\n");
    writeFileSync(outsideTranscript, "{}\n");
    symlinkSync(outsideTranscript, linkedTranscript);
    process.env.CLAUDE_HOME = dir;
    const db = fakeBackfillDb({ existingSessionIds: ["real"] });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      parseSessionFile: (filePath) => {
        parseCalls.push(filePath);
        return Promise.resolve(makeSession("real"));
      },
    });

    assert.equal(result.scanned, 1);
    assert.deepEqual(parseCalls, [realTranscript]);
  } finally {
    if (previousClaudeHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousClaudeHome;
    }
    rmSync(dir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("artifact-link backfill stops before parsing when cancellation hook is false", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-cancel-"));
  const transcriptPath = join(dir, "cancelled.jsonl");
  let parseCalls = 0;
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb();

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      shouldContinue: () => false,
      parseSessionFile: () => {
        parseCalls++;
        return Promise.resolve(makeSession("cancelled"));
      },
    });

    assert.equal(result.scanned, 0);
    assert.equal(parseCalls, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill skips transcripts whose session is not imported", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-missing-session-"));
  const transcriptPath = join(dir, "not-imported.jsonl");
  let parseCalls = 0;
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({ existingSessionIds: [] });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      parseSessionFile: () => {
        parseCalls++;
        return Promise.resolve(makeSession("not-imported"));
      },
    });

    assert.equal(result.skipped, 1);
    assert.equal(result.scanned, 0);
    assert.equal(result.errors, 0);
    assert.equal(parseCalls, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill skips a transcript already seen at its current mtime (BigInt column)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-seen-bigint-"));
  try {
    const db = await openTestDb(dir);
    try {
      await db.run(
        `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
         VALUES ($1, 'completed', $2, $2, 'claude', 'api')`,
        "seen-bigint",
        "2026-06-07T12:00:00.000Z"
      );

      const transcriptPath = join(dir, "seen-bigint.jsonl");
      writeFileSync(transcriptPath, "{}\n");
      const mtimeSeconds = 1_700_000_000;
      utimesSync(transcriptPath, mtimeSeconds, mtimeSeconds);
      const flooredMtimeMs = Math.floor(statSync(transcriptPath).mtimeMs);

      await db.run(
        `INSERT INTO artifact_link_backfill_seen
           (session_id, file_path, file_mtime_ms, extractor_version, scanned_at)
         VALUES ($1, $2, $3, $4, $5)`,
        "seen-bigint",
        transcriptPath,
        flooredMtimeMs,
        EXTRACTOR_VERSION,
        "2026-06-07T12:00:00.000Z"
      );

      let parseCalls = 0;
      const result = await backfillArtifactLinksFromTranscripts(db.prisma, {
        listTranscriptFiles: () => [transcriptPath],
        sessionIdFromPath: () => "seen-bigint",
        parseSessionFile: () => {
          parseCalls++;
          return Promise.resolve(makeSession("seen-bigint"));
        },
      });

      assert.equal(
        result.skipped,
        1,
        "a transcript already seen at its current mtime must be skipped"
      );
      assert.equal(result.scanned, 0);
      assert.equal(parseCalls, 0, "a skipped transcript must not be parsed");
    } finally {
      await db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill refreshes the repo resolver mid-sweep so repos captured after it starts still resolve", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-repo-refresh-"));
  const transcriptCount = 60;
  const sessionIds = Array.from(
    { length: transcriptCount },
    (_, i) => `repo-refresh-${i}`
  );
  const transcriptPaths = sessionIds.map((id) => join(dir, `${id}.jsonl`));
  const capturedRepo = "closedloop-ai/closedloop-ai";
  const capturedGitDir = "/home/dev/Workspace/closedloop-ai/.git";
  const insertedRepoNames: Array<string | null> = [];
  try {
    for (const path of transcriptPaths) {
      writeFileSync(path, "{}\n");
    }
    const db = fakeBackfillDb({
      existingSessionIds: sessionIds,
      reposForBuild: (buildNumber) =>
        buildNumber >= 2
          ? [{ repo_full_name: capturedRepo, git_dir: capturedGitDir }]
          : [],
      onQuery: (query, params) => {
        if (query.includes("INSERT INTO artifacts")) {
          insertedRepoNames.push((params?.[3] as string | null) ?? null);
        }
      },
    });

    const sessionById = new Map(
      sessionIds.map((id) => [
        id,
        makeSession(id, {
          gitBranch: "feat/repo-refresh",
          artifacts: { prs: [], issues: [], repo: "closedloop-ai" },
        }),
      ])
    );

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => transcriptPaths,
      sessionIdFromPath: (filePath) =>
        filePath.split("/").at(-1)?.replace(".jsonl", "") ?? "",
      parseSessionFile: (filePath) => {
        const id = filePath.split("/").at(-1)?.replace(".jsonl", "") ?? "";
        return Promise.resolve(sessionById.get(id) ?? null);
      },
    });

    assert.equal(result.scanned, transcriptCount);
    assert.equal(result.errors, 0);
    assert.ok(
      insertedRepoNames.includes(capturedRepo),
      "a repo captured mid-sweep must be resolved to canonical owner/repo after the resolver refresh"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill leaves a session unseen when its bare repo can't be resolved yet (FEA-2875)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-unresolved-bare-"));
  const transcriptPath = join(dir, "unresolved.jsonl");
  const seenSessionIds: Array<string | null> = [];
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({
      existingSessionIds: ["unresolved"],
      reposForBuild: () => [],
      onQuery: (query, params) => {
        if (query.includes("INSERT INTO artifact_link_backfill_seen")) {
          seenSessionIds.push((params?.[0] as string | null) ?? null);
        }
      },
    });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      sessionIdFromPath: () => "unresolved",
      parseSessionFile: () =>
        Promise.resolve(
          makeSession("unresolved", {
            gitBranch: "feat/unresolved",
            artifacts: { prs: [], issues: [], repo: "closedloop-ai" },
          })
        ),
    });

    assert.equal(result.scanned, 1);
    assert.equal(result.errors, 0);
    assert.ok(
      result.captured > 0,
      "the artifact still persists (with a null repo_full_name)"
    );
    assert.ok(
      !seenSessionIds.includes("unresolved"),
      "a session whose bare repo was null-dropped must be left unseen so a later sweep retries it"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill still marks a session seen once its bare repo resolves (FEA-2875)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-resolved-bare-"));
  const transcriptPath = join(dir, "resolved.jsonl");
  const seenSessionIds: Array<string | null> = [];
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = fakeBackfillDb({
      existingSessionIds: ["resolved"],
      reposForBuild: () => [
        {
          repo_full_name: "closedloop-ai/closedloop-ai",
          git_dir: "/home/dev/Workspace/closedloop-ai/.git",
        },
      ],
      onQuery: (query, params) => {
        if (query.includes("INSERT INTO artifact_link_backfill_seen")) {
          seenSessionIds.push((params?.[0] as string | null) ?? null);
        }
      },
    });

    const result = await backfillArtifactLinksFromTranscripts(db, {
      listTranscriptFiles: () => [transcriptPath],
      sessionIdFromPath: () => "resolved",
      parseSessionFile: () =>
        Promise.resolve(
          makeSession("resolved", {
            gitBranch: "feat/resolved",
            artifacts: { prs: [], issues: [], repo: "closedloop-ai" },
          })
        ),
    });

    assert.equal(result.scanned, 1);
    assert.equal(result.errors, 0);
    assert.ok(
      seenSessionIds.includes("resolved"),
      "a session whose bare repo resolves must be marked seen"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifact-link backfill re-derives artifacts.base_ref for an already-imported session (ISS-8175)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifact-backfill-base-ref-"));
  const transcriptPath = join(dir, "base-requeue.jsonl");
  try {
    writeFileSync(transcriptPath, "{}\n");
    const db = await openTestDb(dir);
    try {
      const session = makeSession("base-requeue", {
        artifacts: {
          prs: [],
          issues: [],
          repo: "closedloop-ai/closedloop-ai",
        },
        toolUses: [
          {
            name: "Bash",
            timestamp: "2026-06-07T12:01:00.000Z",
            gitBranch: "feat/x",
            input: { command: "gh pr create --title x --body y" },
            output:
              "Creating pull request for feat/x into release/2026-08 in closedloop-ai/closedloop-ai\nhttps://github.com/closedloop-ai/closedloop-ai/pull/4242\n",
          },
        ],
      });
      await db.importer.importSession(session, Harness.Claude);

      const readBaseRef = async () => {
        const rows = await db.prisma.client.$queryRawUnsafe<
          { base_ref: string | null }[]
        >(
          "SELECT base_ref FROM artifacts WHERE kind = 'pull_request' AND pr_number = 4242"
        );
        return rows[0]?.base_ref ?? null;
      };
      assert.equal(await readBaseRef(), "release/2026-08");

      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          "UPDATE artifacts SET base_ref = NULL WHERE kind = 'pull_request' AND pr_number = 4242"
        )
      );
      assert.equal(await readBaseRef(), null);

      await backfillArtifactLinksFromTranscripts(db.prisma, {
        listTranscriptFiles: () => [transcriptPath],
        sessionIdFromPath: () => "base-requeue",
        parseSessionFile: () => Promise.resolve(session),
      });

      assert.equal(
        await readBaseRef(),
        "release/2026-08",
        "the backfill re-derives the base from gh's create output"
      );
    } finally {
      await db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeSession(
  sessionId: string,
  overrides: Partial<NormalizedSession> = {}
): NormalizedSession {
  return baseSession({
    sessionId,
    cwd: "/workspace/project",
    model: "gpt-5",
    startedAt: "2026-06-07T12:00:00.000Z",
    endedAt: "2026-06-07T12:05:00.000Z",
    userMessages: 1,
    assistantMessages: 1,
    entrypoint: Harness.Claude,
    ...overrides,
  });
}

type ReposRow = { repo_full_name: string; git_dir: string };

function fakeBackfillDb(options?: {
  onQuery?: (query: string, params?: unknown[]) => void;
  failArtifactInsert?: boolean;
  existingSessionIds?: string[];
  reposForBuild?: (buildNumber: number) => ReposRow[];
}): DesktopPrisma {
  const sessionRows = (options?.existingSessionIds ?? []).map((id) => ({ id }));
  let repoResolverBuilds = 0;
  const run = (query: string, params: unknown[]): Promise<unknown[]> => {
    options?.onQuery?.(query, params);
    if (
      options?.failArtifactInsert &&
      query.includes("INSERT INTO session_artifact_links")
    ) {
      return Promise.reject(new Error("insert failed"));
    }
    if (query.includes("SELECT id FROM sessions")) {
      return Promise.resolve(sessionRows);
    }
    if (query.includes("FROM repos")) {
      repoResolverBuilds++;
      return Promise.resolve(
        options?.reposForBuild?.(repoResolverBuilds) ?? []
      );
    }
    if (query.includes("INSERT INTO artifacts")) {
      const ids: Array<{ id: string }> = [];
      for (let i = 0; i < params.length; i += ARTIFACT_UPSERT_COLUMN_COUNT) {
        ids.push({ id: params[i] as string });
      }
      return Promise.resolve(ids);
    }
    return Promise.resolve([]);
  };
  const queryRawUnsafe = (query: string, ...params: unknown[]) =>
    run(query, params);
  const executeRawUnsafe = (query: string, ...params: unknown[]) =>
    run(query, params).then(() => 0);
  const tx = {
    $queryRawUnsafe: queryRawUnsafe,
    $executeRawUnsafe: executeRawUnsafe,
    sessionActivitySegment: { findMany: () => Promise.resolve([]) },
  };
  const writeClient = {
    ...tx,
    $transaction: (callback: (client: typeof tx) => unknown) => callback(tx),
  };
  return {
    client: { $queryRawUnsafe: queryRawUnsafe },
    write: (fn: (client: typeof writeClient) => unknown) => fn(writeClient),
    disconnect: () => Promise.resolve(),
  } as unknown as DesktopPrisma;
}
