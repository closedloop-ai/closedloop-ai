import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  getSharedAgentSessions,
  getSharedAgentSessionUsage,
} from "../src/main/session/shared-agent-sessions-api.js";
import {
  emptyAttributionCache,
  initGitRepoWithOrigin,
} from "./attribution-test-helpers.js";

async function readStoredRepoFullName(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string
): Promise<string | null> {
  const row = await db.prisma.read((reader) =>
    reader.session.findUnique({
      where: { id: sessionId },
      select: { repoFullName: true },
    })
  );
  return row?.repoFullName ?? null;
}

test("FEA-3555: a live-resolved repo name is written back to sessions.repo_full_name", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3555-writeback-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const worktree = path.join(dir, "wt");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await mkdir(worktree, { recursive: true });
      initGitRepoWithOrigin(worktree, "acme/live-repo");
      await db.run(
        "INSERT INTO sessions (id, status, cwd, repo_full_name) VALUES ('s1','completed',?,NULL)",
        worktree
      );

      const [session] = await db.syncSource.loadSyncedSessions(
        ["s1"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      assert.equal(
        session.attribution?.repositoryFullName,
        "acme/live-repo",
        "the live git remote resolves the repo full name"
      );

      assert.equal(
        await readStoredRepoFullName(db, "s1"),
        "acme/live-repo",
        "the resolved repo name is persisted onto the session row"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3555: when the worktree is gone, attribution falls back to the stored repo name", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3555-fallback-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const goneWorktree = path.join(dir, "deleted-worktree");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status, cwd, repo_full_name) VALUES ('s2','completed',?, 'acme/stored-repo')",
        goneWorktree
      );

      const [session] = await db.syncSource.loadSyncedSessions(
        ["s2"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      assert.equal(
        session.attribution?.repositoryFullName,
        "acme/stored-repo",
        "the stored repo name is used when the live worktree lookup fails"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-4299: the SQL usage aggregate offers a Repository facet option for every resolved repo, dropping folder-only cwds", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea4299-facet-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const worktreeAlpha = path.join(dir, "wt-alpha");
  const folderOnly = path.join(dir, "perrin");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await mkdir(worktreeAlpha, { recursive: true });
      initGitRepoWithOrigin(worktreeAlpha, "acme/alpha-repo");

      await db.run(
        "INSERT INTO sessions (id, status, started_at, cwd, repo_full_name) VALUES ('a1','completed','2026-07-01T00:00:00.000Z',?,NULL)",
        worktreeAlpha
      );
      await db.run(
        "INSERT INTO sessions (id, status, started_at, cwd, repo_full_name) VALUES ('a2','completed','2026-07-02T00:00:00.000Z',?,NULL)",
        worktreeAlpha
      );
      await db.run(
        "INSERT INTO sessions (id, status, started_at, cwd, repo_full_name) VALUES ('u1','completed','2026-07-03T00:00:00.000Z',?,NULL)",
        folderOnly
      );

      const usage = await getSharedAgentSessionUsage(db.syncSource, {});
      const optionIds = usage.byRepository.map(
        (entry) => entry.repositoryFullName
      );

      assert.deepEqual(
        optionIds,
        ["acme/alpha-repo"],
        "the resolved repo is the only Repository facet option"
      );
      assert.equal(
        usage.byRepository[0]?.sessionCount,
        2,
        "both sessions in the resolved repo fold into its facet count"
      );
      assert.ok(
        !optionIds.some((id) => id.includes("perrin.upcott")),
        "a folder-only cwd never leaks a folder-named facet option"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-4299: the SQL usage facet offers the durable stored repo for a deleted-worktree session (matches the rendered row)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea4299-stored-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const goneWorktree = path.join(dir, "deleted-worktree");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status, started_at, cwd, repo_full_name) VALUES ('g1','completed','2026-07-01T00:00:00.000Z',?, 'acme/gone-repo')",
        goneWorktree
      );

      const [rendered] = await db.syncSource.loadSyncedSessions(
        ["g1"],
        emptyAttributionCache()
      );
      assert.equal(
        rendered?.attribution?.repositoryFullName,
        "acme/gone-repo",
        "the row renders the stored repo when the live worktree is gone"
      );

      const usage = await getSharedAgentSessionUsage(db.syncSource, {});
      assert.deepEqual(
        usage.byRepository.map((entry) => entry.repositoryFullName),
        ["acme/gone-repo"],
        "the stored repo is a selectable Repository facet option"
      );

      const filtered = await getSharedAgentSessions(db.syncSource, {
        repositories: ["acme/gone-repo"],
      });
      assert.deepEqual(
        filtered.items.map((item) => item.id),
        ["g1"],
        "filtering by the offered repo returns the rendered row"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3555: no repo anywhere (no worktree, no stored name) yields no repo attribution", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3555-none-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const goneWorktree = path.join(dir, "deleted-worktree");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status, cwd, repo_full_name) VALUES ('s3','completed',?, NULL)",
        goneWorktree
      );

      const [session] = await db.syncSource.loadSyncedSessions(
        ["s3"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      assert.equal(
        session.attribution?.repositoryFullName ?? null,
        null,
        "no repo is fabricated when neither live nor stored resolution has one"
      );
      assert.equal(
        await readStoredRepoFullName(db, "s3"),
        null,
        "no repo name is persisted when none was resolved"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
