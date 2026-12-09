import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  LINKED_BRANCH_FIXTURE_DEFAULT_BRANCH,
  LINKED_BRANCH_FIXTURE_REPOSITORY,
  LINKED_BRANCH_PARITY_CASES,
  type LinkedBranchFixtureLink,
  LinkedBranchFixtureLinkKind,
} from "@repo/api/src/session-linked-branch-parity.test-fixtures";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { AUTONOMY_FORMULA_VERSION } from "@repo/lib/session-trace/autonomy";
import { describe, it } from "vitest";
import { MonitoredSessionCliRefMethod } from "../src/main/collectors/parsing/monitored-session-activity.js";
import { buildSessionListTraceProjection } from "../src/main/database/session-list-trace-builder.js";
import {
  ensureSessionListTraceProjections,
  readSessionListTraceProjections,
} from "../src/main/database/session-list-trace-projection.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { insertSqliteSession } from "./sqlite-session-fixtures.js";

const SESSION_ID = "s1";
const OTHER_SESSION_ID = "s2";
const LIST_STARTED_AT = "2026-10-28T09:00:00.000Z";
const NOW = "2026-10-28T13:00:00.000Z";
const PRE_ISS_13181_PROJECTION_REVISION = 4 * 1000 + AUTONOMY_FORMULA_VERSION;

type SqliteAgentDatabase = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

type StoredLink = {
  artifactKind: "branch" | "pull_request";
  relation: ArtifactRefRelation;
  method: string;
};

const STORED_LINK_BY_KIND: Record<LinkedBranchFixtureLinkKind, StoredLink> = {
  [LinkedBranchFixtureLinkKind.WroteBranch]: {
    artifactKind: "branch",
    relation: ArtifactRefRelation.Created,
    method: MonitoredSessionCliRefMethod.GitPush,
  },
  [LinkedBranchFixtureLinkKind.CommittedBranch]: {
    artifactKind: "branch",
    relation: ArtifactRefRelation.Created,
    method: MonitoredSessionCliRefMethod.GitCommit,
  },
  [LinkedBranchFixtureLinkKind.WorkspaceBranch]: {
    artifactKind: "branch",
    relation: ArtifactRefRelation.Workspace,
    method: MonitoredSessionCliRefMethod.GitCheckout,
  },
  [LinkedBranchFixtureLinkKind.AuthoredPullRequest]: {
    artifactKind: "pull_request",
    relation: ArtifactRefRelation.Created,
    method: MonitoredSessionCliRefMethod.GhPrCreate,
  },
  [LinkedBranchFixtureLinkKind.ReviewedPullRequest]: {
    artifactKind: "pull_request",
    relation: ArtifactRefRelation.Reviewed,
    method: ArtifactRefMethod.PrReviewCommand,
  },
  [LinkedBranchFixtureLinkKind.ReferencedPullRequest]: {
    artifactKind: "pull_request",
    relation: ArtifactRefRelation.Referenced,
    method: ArtifactRefMethod.PrUrlInToolUse,
  },
};

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

async function withSeededStore(
  links: readonly LinkedBranchFixtureLink[],
  run: (db: SqliteAgentDatabase) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss13181-linked-branch-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES (?, ?)",
        SESSION_ID,
        SESSION_STATUS.INACTIVE
      );
      await db.run(
        `INSERT INTO repos (id, git_dir, repo_full_name, default_branch, last_seen_at, created_at)
         VALUES ('repo-1', '/tmp/acme-repo/.git', ?, ?, ?, ?)`,
        LINKED_BRANCH_FIXTURE_REPOSITORY,
        LINKED_BRANCH_FIXTURE_DEFAULT_BRANCH,
        NOW,
        NOW
      );
      for (const link of links) {
        await seedLink(db, link);
      }
      await run(db);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function seedLink(
  db: SqliteAgentDatabase,
  link: LinkedBranchFixtureLink
): Promise<void> {
  const stored = STORED_LINK_BY_KIND[link.kind];
  const artifactId =
    stored.artifactKind === "branch"
      ? await seedBranchArtifact(db, link)
      : await seedPullRequestArtifact(db, link);
  await seedSessionLink(db, {
    id: link.id,
    sessionId: SESSION_ID,
    artifactId,
    relation: stored.relation,
    method: stored.method,
    observedAt: link.observedAt,
    createdAt: link.createdAt,
  });
  if (link.kind === LinkedBranchFixtureLinkKind.AuthoredPullRequest) {
    await seedSessionLink(db, {
      id: `${link.id}-head`,
      sessionId: SESSION_ID,
      artifactId: await seedBranchArtifact(db, link),
      relation: ArtifactRefRelation.Created,
      method: MonitoredSessionCliRefMethod.GhPrCreate,
      observedAt: link.observedAt,
      createdAt: link.createdAt,
    });
  }
}

async function seedBranchArtifact(
  db: SqliteAgentDatabase,
  link: LinkedBranchFixtureLink
): Promise<string> {
  const artifactId = `art-branch-${link.branchName}`;
  await db.run(
    `INSERT OR IGNORE INTO artifacts
       (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
     VALUES (?, ?, 'branch', ?, ?, ?, ?)`,
    artifactId,
    `branch:${LINKED_BRANCH_FIXTURE_REPOSITORY}:${link.branchName}`,
    LINKED_BRANCH_FIXTURE_REPOSITORY,
    link.branchName,
    link.createdAt,
    link.createdAt
  );
  return artifactId;
}

async function seedPullRequestArtifact(
  db: SqliteAgentDatabase,
  link: LinkedBranchFixtureLink
): Promise<string> {
  const artifactId = `art-pr-${link.id}`;
  await db.run(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, branch_name, pr_number, created_at, last_seen_at)
     VALUES (?, ?, 'pull_request', ?, ?, ?, ?, ?)`,
    artifactId,
    `pull_request:${LINKED_BRANCH_FIXTURE_REPOSITORY}#${link.prNumber}`,
    LINKED_BRANCH_FIXTURE_REPOSITORY,
    link.branchName,
    link.prNumber ?? null,
    link.createdAt,
    link.createdAt
  );
  return artifactId;
}

async function seedSessionLink(
  db: SqliteAgentDatabase,
  input: {
    id: string;
    sessionId: string;
    artifactId: string;
    relation: ArtifactRefRelation;
    method: string;
    observedAt: string | null;
    createdAt: string;
  }
): Promise<void> {
  await db.run(
    `INSERT OR IGNORE INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
     VALUES (?, ?, ?, ?, ?, '{}', 1, ?, ?)`,
    input.id,
    input.sessionId,
    input.artifactId,
    input.relation,
    input.method,
    input.observedAt ?? "",
    input.createdAt
  );
}

function repairListRow(db: SqliteAgentDatabase): Promise<void> {
  return ensureSessionListTraceProjections(
    db.prisma,
    [SESSION_ID],
    buildSessionListTraceProjection
  );
}

async function readListBranch(
  db: SqliteAgentDatabase
): Promise<string | null | undefined> {
  const projections = await db.prisma.read((reader) =>
    readSessionListTraceProjections(reader, [SESSION_ID])
  );
  return projections.get(SESSION_ID)?.fields.branch;
}

async function readSyncedBranch(
  db: SqliteAgentDatabase
): Promise<string | null | undefined> {
  const [session] = await db.syncSource.loadSyncedSessions(
    [SESSION_ID],
    emptyAttributionCache()
  );
  return session?.branch;
}

describe("linked-branch parity (Desktop list and sync, ISS-13181)", () => {
  for (const parityCase of LINKED_BRANCH_PARITY_CASES) {
    it(parityCase.name, async () => {
      const expected =
        parityCase.desktopExpected === undefined
          ? parityCase.expected
          : parityCase.desktopExpected;
      await withSeededStore(parityCase.links, async (db) => {
        await repairListRow(db);
        assert.equal(await readListBranch(db), expected);
        assert.equal(await readSyncedBranch(db), expected);
      });
    });
  }
});

it("ISS-13181: an upgraded store rebuilds a cached list branch built under the old rule", async () => {
  const [authoredBeatsLaterWrite] = LINKED_BRANCH_PARITY_CASES;
  if (authoredBeatsLaterWrite?.expected !== "feat/a") {
    throw new Error("the first parity case must be the feat/a vs feat/b case");
  }
  await withSeededStore(authoredBeatsLaterWrite.links, async (db) => {
    await repairListRow(db);
    await db.run(
      `UPDATE session_list_trace_projection
          SET revision = $1,
              payload = json_set(payload, '$.fields.branch', 'feat/b')
        WHERE session_id = $2`,
      PRE_ISS_13181_PROJECTION_REVISION,
      SESSION_ID
    );

    await repairListRow(db);

    assert.equal(await readListBranch(db), "feat/a");
  });
});

it("ISS-13181: the Sessions list follows another session's later push of a branch", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss13181-list-push-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
    });
    try {
      const pushedLater: LinkedBranchFixtureLink = {
        id: "l-b",
        kind: LinkedBranchFixtureLinkKind.CommittedBranch,
        branchName: "feat/b",
        observedAt: "2026-10-28T11:00:00.000Z",
        createdAt: NOW,
      };
      await insertSqliteSession(db, SESSION_ID, { startedAt: LIST_STARTED_AT });
      await insertSqliteSession(db, OTHER_SESSION_ID, {
        startedAt: LIST_STARTED_AT,
      });
      await seedLink(db, {
        id: "l-a",
        kind: LinkedBranchFixtureLinkKind.WroteBranch,
        branchName: "feat/a",
        observedAt: "2026-10-28T10:00:00.000Z",
        createdAt: NOW,
      });
      await seedLink(db, pushedLater);
      assert.equal(await readListedBranch(db), "feat/a");

      await seedSessionLink(db, {
        id: "l-other-push",
        sessionId: OTHER_SESSION_ID,
        artifactId: await seedBranchArtifact(db, pushedLater),
        relation: ArtifactRefRelation.Created,
        method: MonitoredSessionCliRefMethod.GitPush,
        observedAt: "2026-10-28T12:00:00.000Z",
        createdAt: NOW,
      });

      assert.equal(await readListedBranch(db), "feat/b");
      assert.equal(await readSyncedBranch(db), "feat/b");
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function readListedBranch(
  db: SqliteAgentDatabase
): Promise<string | null | undefined> {
  const projectSessionList = db.syncSource.projectSessionList;
  if (!projectSessionList) {
    throw new Error("the SQLite sync source must project the Sessions list");
  }
  const response = await projectSessionList({
    request: { quality: "all", limit: 25, offset: 0 },
    computeTargetId: null,
    users: [],
  });
  return response.items.find((item) => item.externalSessionId === SESSION_ID)
    ?.branch;
}
