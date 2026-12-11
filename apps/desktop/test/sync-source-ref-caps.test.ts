/**
 * @file sync-source-ref-caps.test.ts
 * @description The desktop sync source emits a session's `artifactRefs` IN FULL
 * (ISS-14597 removed their 100-ref producer cap). `prRefs`, and the legacy `prs`
 * field derived from the same PR rows, are emitted IN FULL too: ISS-9859 removed their 100-ref producer
 * cap (approved 2026-09-10), and the chunker paginates `prRefs` when one payload
 * cannot carry them. This test drives the real SQLite → `loadSyncedSessions`
 * boundary.
 *
 * T-10.9 / ISS-6884 — `components[]` is the one array here that is NOT sliced.
 * Its MAX_SESSION_COMPONENT_USAGE bound is the cloud's PER-PAYLOAD wire cap, and
 * applying it as a population cap permanently stranded every row past it (the
 * read is deterministic and the local usage table has no sync cursor). The reader
 * now emits the whole set and `chunkOversizedSession` paginates it across sync
 * parts; only a single (kind,key) group whose own branch rows exceed one payload
 * is still dropped, because a partially-sent group would make the cloud prune
 * delete the branches it omits.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MAX_SYNCED_COMPONENT_USAGE } from "@repo/api/src/types/agent-session";
import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

// Both overshoot the retired 100-ref cap, so a reinstated slice fails the
// full-emission assertions.
const OVERSIZED_ARTIFACTS = 150;
const OVERSIZED_PRS = 150;

async function seedOversizedSession(db: {
  run(sql: string, ...params: unknown[]): Promise<void>;
}): Promise<void> {
  await db.run("INSERT INTO sessions (id, status) VALUES ('busy','completed')");

  for (let i = 0; i < OVERSIZED_ARTIFACTS; i++) {
    await db.run(
      `INSERT INTO artifacts (id, identity_key, kind, slug, created_at, last_seen_at)
       VALUES (?, ?, 'closedloop_artifact', ?, 't1', 't1')`,
      `art-cl-${i}`,
      `closedloop_artifact:${i}`,
      `PRD-${i}`
    );
    await db.run(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
       VALUES (?, 'busy', ?, 'created', 'url_match', '{}', 1, 't1', ?)`,
      `l-cl-${i}`,
      `art-cl-${i}`,

      `t-cl-${String(i).padStart(4, "0")}`
    );
  }

  for (let i = 0; i < OVERSIZED_PRS; i++) {
    await db.run(
      `INSERT INTO artifacts (id, identity_key, kind, repo_full_name, pr_number, url, created_at, last_seen_at)
       VALUES (?, ?, 'pull_request', 'acme/repo', ?, ?, 't1', 't1')`,
      `art-pr-${i}`,
      `pull_request:${i}`,
      i + 1,
      `https://github.com/acme/repo/pull/${i + 1}`
    );
    await db.run(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
       VALUES (?, 'busy', ?, 'created', 'url_match', '{}', 1, 't1', ?)`,
      `l-pr-${i}`,
      `art-pr-${i}`,
      `t-pr-${String(i).padStart(4, "0")}`
    );
  }
}

const MAX_SESSION_COMPONENT_USAGE = MAX_SYNCED_COMPONENT_USAGE;
const OVERSIZED_COMPONENTS = MAX_SESSION_COMPONENT_USAGE + 100;

test("ISS-6884: a components[] set past the per-payload cap is emitted in full", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6884-comp-full-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('comp-sess','completed')"
      );
      for (let i = 0; i < OVERSIZED_COMPONENTS; i++) {
        await db.run(
          `INSERT INTO agent_component_session_usage
             (session_id, component_kind, component_key, invocations, error_count)
           VALUES ('comp-sess', 'tool', ?, 1, 0)`,
          `tool-${String(i).padStart(4, "0")}`
        );
      }

      const [session] = await db.syncSource.loadSyncedSessions(
        ["comp-sess"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      assert.ok(
        Array.isArray(session.components),
        "components[] must be present for an oversized session"
      );

      assert.equal(
        session.components?.length,
        OVERSIZED_COMPONENTS,
        "every local usage row is emitted — the payload cap is not a population cap"
      );
      const emittedKeys = new Set(
        session.components?.map((usage) => usage.componentKey)
      );
      assert.equal(
        emittedKeys.size,
        OVERSIZED_COMPONENTS,
        "each component_key is emitted exactly once"
      );
      assert.ok(
        emittedKeys.has(
          `tool-${String(OVERSIZED_COMPONENTS - 1).padStart(4, "0")}`
        ),
        "including the last key, which the old prefix slice stranded permanently"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3029: the reader never emits a partial (kind,key) branch group", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3029-comp-groups-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('comp-sess','completed')"
      );

      const FITTING_GROUP_KEY = "tool-0000";
      const FITTING_GROUP_BRANCHES = 3;
      for (let b = 0; b < FITTING_GROUP_BRANCHES; b++) {
        await db.run(
          `INSERT INTO agent_component_session_usage
             (session_id, component_kind, component_key, git_branch, invocations, error_count)
           VALUES ('comp-sess', 'tool', ?, ?, 1, 0)`,
          FITTING_GROUP_KEY,
          `feat/branch-${b}`
        );
      }

      const SINGLE_GROUPS =
        MAX_SESSION_COMPONENT_USAGE - FITTING_GROUP_BRANCHES;
      for (let i = 1; i <= SINGLE_GROUPS; i++) {
        await db.run(
          `INSERT INTO agent_component_session_usage
             (session_id, component_kind, component_key, invocations, error_count)
           VALUES ('comp-sess', 'tool', ?, 1, 0)`,
          `tool-${String(i).padStart(4, "0")}`
        );
      }

      const STRADDLE_GROUP_KEY = `tool-${String(SINGLE_GROUPS + 1).padStart(4, "0")}`;
      const STRADDLE_GROUP_BRANCHES = 4;
      for (let b = 0; b < STRADDLE_GROUP_BRANCHES; b++) {
        await db.run(
          `INSERT INTO agent_component_session_usage
             (session_id, component_kind, component_key, git_branch, invocations, error_count)
           VALUES ('comp-sess', 'tool', ?, ?, 1, 0)`,
          STRADDLE_GROUP_KEY,
          `feat/straddle-${b}`
        );
      }

      const [session] = await db.syncSource.loadSyncedSessions(
        ["comp-sess"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      const components = session.components ?? [];

      const emittedByKey = new Map<string, number>();
      for (const usage of components) {
        emittedByKey.set(
          usage.componentKey,
          (emittedByKey.get(usage.componentKey) ?? 0) + 1
        );
      }

      assert.equal(
        emittedByKey.get(FITTING_GROUP_KEY),
        FITTING_GROUP_BRANCHES,
        "a multi-branch group under the cap is kept whole"
      );

      assert.equal(
        emittedByKey.get(STRADDLE_GROUP_KEY),
        STRADDLE_GROUP_BRANCHES,
        "the boundary-straddling group is emitted whole, not split and not dropped"
      );

      for (const [key, count] of emittedByKey) {
        let expected = 1;
        if (key === FITTING_GROUP_KEY) {
          expected = FITTING_GROUP_BRANCHES;
        } else if (key === STRADDLE_GROUP_KEY) {
          expected = STRADDLE_GROUP_BRANCHES;
        }
        assert.equal(
          count,
          expected,
          `group ${key} is emitted with its full branch set (no partial group)`
        );
      }
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3029: a single group larger than the cap is dropped whole, never emitted oversized", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3029-comp-oversize-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");

  const logged: string[] = [];
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      log: (message: string) => logged.push(message),
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('comp-sess','completed')"
      );

      const OVERSIZED_GROUP_BRANCHES = MAX_SESSION_COMPONENT_USAGE + 10;
      for (let b = 0; b < OVERSIZED_GROUP_BRANCHES; b++) {
        await db.run(
          `INSERT INTO agent_component_session_usage
             (session_id, component_kind, component_key, git_branch, invocations, error_count)
           VALUES ('comp-sess', 'tool', 'tool-solo', ?, 1, 0)`,
          `feat/branch-${String(b).padStart(4, "0")}`
        );
      }

      const [session] = await db.syncSource.loadSyncedSessions(
        ["comp-sess"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");

      assert.equal(
        session.components,
        undefined,
        "an over-cap single group omits components rather than emitting a partial/oversized array"
      );
      assert.ok(
        logged.some(
          (message) =>
            message.includes("tool-solo") && message.includes("DROPPING")
        ),
        "the permanent drop is reported, never a silent cloud undercount"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3029: an over-cap group does not starve later groups that still fit", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3029-comp-skip-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('comp-sess','completed')"
      );

      const OVER_CAP_KEY = "tool-aaa";
      const OVER_CAP_BRANCHES = MAX_SESSION_COMPONENT_USAGE + 10;
      for (let b = 0; b < OVER_CAP_BRANCHES; b++) {
        await db.run(
          `INSERT INTO agent_component_session_usage
             (session_id, component_kind, component_key, git_branch, invocations, error_count)
           VALUES ('comp-sess', 'tool', ?, ?, 1, 0)`,
          OVER_CAP_KEY,
          `feat/branch-${String(b).padStart(4, "0")}`
        );
      }

      const FITTING_KEY = "tool-bbb";
      await db.run(
        `INSERT INTO agent_component_session_usage
           (session_id, component_kind, component_key, invocations, error_count)
         VALUES ('comp-sess', 'tool', ?, 1, 0)`,
        FITTING_KEY
      );

      const [session] = await db.syncSource.loadSyncedSessions(
        ["comp-sess"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      const components = session.components ?? [];
      const emittedKeys = new Set(
        components.map((usage) => usage.componentKey)
      );

      assert.ok(
        !emittedKeys.has(OVER_CAP_KEY),
        "the over-cap group is dropped whole"
      );

      assert.ok(
        emittedKeys.has(FITTING_KEY),
        "a later group that fits is synced even after an earlier over-cap group"
      );
      assert.ok(
        components.length <= MAX_SESSION_COMPONENT_USAGE,
        "components[] stays within the shared cap"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-9859 / ISS-14597: prRefs, prs and artifactRefs are emitted in full", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea2711-ref-caps-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await seedOversizedSession(db);

      const [session] = await db.syncSource.loadSyncedSessions(
        ["busy"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");

      assert.equal(
        session.artifactRefs?.filter(
          (ref) => ref.kind === ArtifactRefTargetKind.ClosedloopArtifact
        ).length,
        OVERSIZED_ARTIFACTS,
        "every document ref is emitted"
      );

      const { prRefs } = session;
      if (!prRefs) {
        throw new Error("expected the hydrated session to carry prRefs");
      }

      assert.equal(prRefs.length, OVERSIZED_PRS, "every PR ref is emitted");
      assert.equal(
        session.prs?.length,
        OVERSIZED_PRS,
        "every legacy prs entry is emitted"
      );

      const first = session.artifactRefs?.[0];
      assert.ok(first, "artifactRefs is non-empty");
      if (first.kind === "closedloop_artifact") {
        assert.equal(
          first.slug,
          "PRD-0",
          "artifactRefs keeps the earliest links"
        );
      } else {
        assert.fail(`unexpected first ref kind: ${first.kind}`);
      }

      const prNums = new Set(session.prs?.map((pr) => pr.num));
      assert.ok(prNums.has(1), "prs keeps the earliest PR (#1)");
      assert.ok(prNums.has(OVERSIZED_PRS), "prs keeps the newest PR");
      assert.ok(
        prRefs.some((ref) => ref.prNumber === OVERSIZED_PRS),
        "prRefs keeps the newest PR"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3585: a `reviewed` PR link syncs as relationType REVIEWED (URL and bare number)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3585-reviewed-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('rev','completed')"
      );

      await db.run(
        `INSERT INTO artifacts (id, identity_key, kind, repo_full_name, pr_number, url, created_at, last_seen_at)
         VALUES ('a-rev-url', 'pull_request:2990', 'pull_request', 'acme/repo', 2990, 'https://github.com/acme/repo/pull/2990', 't1', 't1')`
      );
      await db.run(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
         VALUES ('l-rev-url', 'rev', 'a-rev-url', 'reviewed', 'pr_review_command', '{}', 16, 't1', 't-1')`
      );
      await db.run(
        `INSERT INTO artifacts (id, identity_key, kind, repo_full_name, pr_number, url, created_at, last_seen_at)
         VALUES ('a-feedback', 'pull_request:2992', 'pull_request', 'acme/repo', 2992, 'https://github.com/acme/repo/pull/2992', 't1', 't1')`
      );
      await db.run(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
         VALUES ('l-feedback', 'rev', 'a-feedback', 'reviewed', ?, '{}', 20, '2026-07-10T12:00:00.000Z', 't-1b')`,
        ArtifactRefMethod.PrReviewFeedbackCommand
      );

      await db.run(
        `INSERT INTO artifacts (id, identity_key, kind, repo_full_name, pr_number, created_at, last_seen_at)
         VALUES ('a-rev-num', 'pull_request:2991', 'pull_request', 'acme/repo', 2991, 't1', 't1')`
      );
      await db.run(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
         VALUES ('l-rev-num', 'rev', 'a-rev-num', 'reviewed', 'pr_review_command', '{}', 16, 't1', 't-2')`
      );

      const [session] = await db.syncSource.loadSyncedSessions(
        ["rev"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");

      const { prRefs } = session;
      if (!prRefs) {
        throw new Error("expected the hydrated session to carry prRefs");
      }
      const byNumber = new Map(prRefs.map((r) => [r.prNumber, r]));
      assert.equal(
        byNumber.get(2990)?.relationType,
        "REVIEWED",
        "URL-named reviewed PR maps to REVIEWED"
      );

      const bareNum = byNumber.get(2991);
      assert.ok(
        bareNum,
        "bare-number reviewed PR is synced even without a url"
      );
      assert.equal(bareNum?.relationType, "REVIEWED");
      assert.equal(
        byNumber.get(2990)?.branchLifecycleEvents?.[0]?.kind,
        BranchLifecycleBoundaryKind.ReadOnlyReference,
        "read-only PR review refs are not feedback evidence"
      );
      assert.equal(
        byNumber.get(2992)?.branchLifecycleEvents?.[0]?.kind,
        BranchLifecycleBoundaryKind.ReviewFeedback,
        "feedback write PR refs carry review-feedback evidence"
      );
      assert.equal(
        byNumber.get(2992)?.branchLifecycleEvents?.[0]?.observedAt,
        "2026-07-10T12:00:00.000Z",
        "feedback write lifecycle events keep the artifact-link event time"
      );

      const reviewedArtifactRef = session.artifactRefs?.find(
        (r) => r.kind === "pull_request" && r.prNumber === 2990
      );
      assert.equal(
        reviewedArtifactRef?.kind === "pull_request"
          ? reviewedArtifactRef.relation
          : undefined,
        "reviewed"
      );
      const feedbackArtifactRef = session.artifactRefs?.find(
        (r) => r.kind === "pull_request" && r.prNumber === 2992
      );
      assert.equal(
        feedbackArtifactRef?.kind === "pull_request"
          ? feedbackArtifactRef.branchLifecycleEvents?.[0]?.kind
          : undefined,
        BranchLifecycleBoundaryKind.ReviewFeedback
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
