import assert from "node:assert/strict";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { MonitoredSessionCliRefMethod } from "../src/main/collectors/parsing/monitored-session-activity.js";
import type { SqliteArtifactLinkRow } from "../src/main/database/db-row-types.js";
import {
  buildSessionTraceSyncFields,
  buildTraceTimelineRows,
} from "../src/main/database/session-trace.js";
import { resolveArtifactLinkBranch } from "../src/main/database/session-trace-branch-resolution.js";
import { baseSessionTraceInput as baseInput } from "./session-trace-test-utils.js";

function link(
  overrides: Partial<SqliteArtifactLinkRow>
): SqliteArtifactLinkRow {
  return {
    session_id: "s",
    target_kind: ArtifactRefTargetKind.Branch,
    slug: null,
    is_primary: false,
    method: MonitoredSessionCliRefMethod.GitCommit,
    repo_full_name: "closedloop-ai/closedloop-ai",
    pr_number: null,
    url: null,
    relation: ArtifactRefRelation.Created,
    sha: null,
    title: null,
    branch_name: "feat/x",
    priority: null,
    link_observed_at: "2026-06-07T12:00:00.000Z",
    artifact_committed_at: null,
    artifact_observed_at: null,
    artifact_last_seen_at: null,
    base_ref: null,
    pr_opened_at: null,
    ...overrides,
  };
}

test("resolveArtifactLinkBranch resolves written branch links", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        method: MonitoredSessionCliRefMethod.GitCommit,
        branch_name: "feat/commit",
      }),
    ]),
    "feat/commit"
  );
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        method: MonitoredSessionCliRefMethod.GitPush,
        branch_name: "feat/push",
      }),
    ]),
    "feat/push"
  );
});

test("resolveArtifactLinkBranch ignores read-only links (checkout/worktree/start)", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        method: MonitoredSessionCliRefMethod.GitCheckout,
        relation: ArtifactRefRelation.Workspace,
        branch_name: "feat/checkout",
      }),
      link({
        method: MonitoredSessionCliRefMethod.GitWorktreeAdd,
        relation: ArtifactRefRelation.Workspace,
        branch_name: "feat/worktree",
      }),
      link({
        method: "start_branch",
        relation: null,
        branch_name: "feat/start",
      }),
    ]),
    null
  );
});

test("resolveArtifactLinkBranch picks the latest-observed written link, whatever the row order", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        method: MonitoredSessionCliRefMethod.GitPush,
        branch_name: "feat/late",
        link_observed_at: "2026-06-07T12:04:00.000Z",
      }),
      link({
        branch_name: "feat/early",
        link_observed_at: "2026-06-07T12:01:00.000Z",
      }),
      link({
        method: MonitoredSessionCliRefMethod.GitCheckout,
        relation: ArtifactRefRelation.Workspace,
        branch_name: "feat/checkout",
        link_observed_at: "2026-06-07T12:09:00.000Z",
      }),
    ]),
    "feat/late"
  );
});

test("resolveArtifactLinkBranch ranks offset timestamps by instant", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        branch_name: "feat/early",
        link_observed_at: "2026-06-07T13:00:00+02:00",
      }),
      link({
        branch_name: "feat/late",
        link_observed_at: "2026-06-07T12:00:00Z",
      }),
    ]),
    "feat/late"
  );
});

test("resolveArtifactLinkBranch breaks an observed-time tie on link id, highest last", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({ link_id: "b", branch_name: "feat/b" }),
      link({ link_id: "c", branch_name: "feat/c" }),
      link({ link_id: "a", branch_name: "feat/a" }),
    ]),
    "feat/c"
  );
});

test("resolveArtifactLinkBranch names an authored PR's head branch over a branch written after it", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({ branch_name: "feat/a" }),
      link({
        target_kind: ArtifactRefTargetKind.PullRequest,
        method: MonitoredSessionCliRefMethod.GhPrCreate,
        pr_number: 12,
        branch_name: "feat/a",
        link_observed_at: "2026-06-07T12:05:00.000Z",
      }),
      link({
        branch_name: "feat/b",
        link_observed_at: "2026-06-07T12:10:00.000Z",
      }),
    ]),
    "feat/a"
  );
});

test("resolveArtifactLinkBranch does not treat a prose-mentioned PR as authored", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({ branch_name: "feat/written" }),
      link({
        target_kind: ArtifactRefTargetKind.PullRequest,
        method: ArtifactRefMethod.PrMentionInProse,
        relation: ArtifactRefRelation.Referenced,
        pr_number: 12,
        branch_name: "feat/mentioned",
        link_observed_at: "2026-06-07T12:05:00.000Z",
      }),
    ]),
    "feat/written"
  );
});

test("resolveArtifactLinkBranch prefers a branch the cloud would link over a later local-only one", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        branch_name: "feat/pushed",
        branch_published: 1,
        link_observed_at: "2026-06-07T12:01:00.000Z",
      }),
      link({
        branch_name: "feat/local",
        branch_published: 0,
        link_observed_at: "2026-06-07T12:05:00.000Z",
      }),
    ]),
    "feat/pushed"
  );
});

test("resolveArtifactLinkBranch skips the repo's default branch while another branch qualifies", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        branch_name: "feat/pushed",
        branch_published: 1,
        link_observed_at: "2026-06-07T12:01:00.000Z",
      }),
      link({
        branch_name: "main",
        branch_published: 1,
        branch_is_repo_default: 1,
        link_observed_at: "2026-06-07T12:05:00.000Z",
      }),
    ]),
    "feat/pushed"
  );
});

test("resolveArtifactLinkBranch falls back to the local branches when none qualifies", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        branch_name: "main",
        branch_published: 1,
        branch_is_repo_default: 1,
        link_observed_at: "2026-06-07T12:01:00.000Z",
      }),
      link({
        branch_name: "feat/local",
        repo_full_name: null,
        branch_published: 1,
        link_observed_at: "2026-06-07T12:05:00.000Z",
      }),
    ]),
    "feat/local"
  );
});

test("resolveArtifactLinkBranch names an authored PR's head the session never pushed over an earlier pushed branch", () => {
  assert.equal(
    resolveArtifactLinkBranch([
      link({
        branch_name: "feat/a",
        branch_published: 1,
        link_observed_at: "2026-06-07T12:01:00.000Z",
      }),
      link({
        target_kind: ArtifactRefTargetKind.PullRequest,
        method: MonitoredSessionCliRefMethod.GhPrCreate,
        pr_number: 9,
        branch_name: "feat/c",
        branch_published: null,
        link_observed_at: "2026-06-07T12:05:00.000Z",
      }),
    ]),
    "feat/c"
  );
});

test("resolveArtifactLinkBranch returns null with no branch links", () => {
  assert.equal(resolveArtifactLinkBranch([]), null);
});

test("buildTraceTimelineRows sorts merged messages and events by time, then row order", () => {
  const rows = buildTraceTimelineRows(
    {
      messages: [
        { role: "human", timestamp: "2026-06-07T12:03:00.000Z" },
        {
          role: "assistant",
          timestamp: "2026-06-07T12:01:00.000Z",
          model: "opus",
        },
      ],
    },
    [
      {
        event_type: "ToolUse",
        tool_name: "bash",
        created_at: "2026-06-07T12:01:00.000Z",
        summary: null,
      },
      {
        event_type: "SessionEnd",
        tool_name: null,
        created_at: "2026-06-07T12:05:00.000Z",
        summary: "done",
      },
    ]
  );

  assert.deepEqual(
    rows.map((row) => [row.eventType, row.createdAt]),
    [
      ["AssistantMessage", "2026-06-07T12:01:00.000Z"],
      ["ToolUse", "2026-06-07T12:01:00.000Z"],
      ["UserMessage", "2026-06-07T12:03:00.000Z"],
      ["SessionEnd", "2026-06-07T12:05:00.000Z"],
    ]
  );
});

test("buildSessionTraceSyncFields emits the write-derived branch, ignoring the metadata fallback", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      artifactLinkBranch: "feat/x",
      metadata: { gitBranch: "main" },
    })
  );
  assert.equal(fields.branch, "feat/x");
});

test("buildSessionTraceSyncFields emits an explicit null branch (key present) for a read-only session", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      artifactLinkBranch: null,
      metadata: { gitBranch: "main" },
    })
  );
  assert.equal(
    Object.hasOwn(fields, "branch"),
    true,
    "branch key must be present so the cloud patcher clears a stale value"
  );
  assert.equal(fields.branch, null);
});
