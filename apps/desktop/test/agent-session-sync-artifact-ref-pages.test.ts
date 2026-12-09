/**
 * ISS-14597: a session's `artifactRefs` ride every part until they stop
 * fitting, and then page across parts of their own instead of being cut to 100.
 */
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES } from "@repo/api/src/types/agent-session-sync-limits";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionPrRelationType,
  type SyncedArtifactRef,
  type SyncedBranchArtifactRef,
  type SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import { MonitoredSessionActivityEventKind } from "@repo/api/src/types/session-monitored-activity";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import { SESSION_PAYLOAD_BYTE_CAP } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { identitySyncPayloadSizer } from "../src/main/agent-sync/agent-session-sync-compression.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  chunkOversizedSession,
  estimateSessionPayloadBytes,
} from "../src/main/agent-sync/agent-session-sync-payload.js";
import { artifactRefPageUnits } from "../src/main/agent-sync/artifact-ref-sync-pages.js";

const REPOSITORY = "closedloop-ai/closedloop-ai";
const BRANCH = "feat/iss-14597";

describe("artifactRefPageUnits", () => {
  test("groups refs by target, branches first and commits last", () => {
    const branch = branchRef(BRANCH);
    const commit: SyncedArtifactRef = {
      kind: ArtifactRefTargetKind.Commit,
      repositoryFullName: REPOSITORY,
      branchName: BRANCH,
      sha: "a".repeat(40),
      method: ArtifactRefMethod.GitCommand,
      relation: ArtifactRefRelation.Created,
    };
    const docA = documentRef(1);
    const docAAgain = { ...documentRef(1), isPrimary: true };
    const pr: SyncedArtifactRef = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: REPOSITORY,
      prNumber: 7,
      method: ArtifactRefMethod.GitCommand,
      relation: ArtifactRefRelation.Created,
    };

    assert.deepEqual(
      artifactRefPageUnits([commit, docA, branch, docAAgain, pr]),
      [[branch], [pr], [docA, docAAgain], [commit]]
    );
  });
});

describe("chunkOversizedSession pages a split session's refs", () => {
  test("a split session sends its refs once, on a ref page, even when they would fit every part", () => {
    const refs = Array.from({ length: 10 }, (_, index) => documentRef(index));
    const session = buildSession({
      artifactRefs: refs,
      events: fatEvents(3),
    });

    const chunks = chunkOversizedSession(session, partCapForOneFatEvent());

    assert.ok(chunks.length > 1);
    const refPages = chunks.filter((chunk) => chunk.artifactRefs !== undefined);
    assert.equal(refPages.length, 1);
    assert.deepEqual(refPages[0]?.artifactRefs, refs);
    assert.equal(refPages[0]?.artifactRefsPaginated, false);
  });

  test("a split session whose refs are all activity-only still declares its prRefs and its empty ref set", () => {
    const activityOnly: SyncedBranchArtifactRef = {
      ...branchRef(BRANCH),
      monitoredActivityOnly: true,
      monitoredSessionActivity: {
        completeness: BranchActivityEvidenceCompleteness.Complete,
        events: [
          {
            kind: MonitoredSessionActivityEventKind.AgentAction,
            sourceEventId: "monitored_session_v1:000001",
            occurredAt: "2026-09-01T10:00:00.000Z",
            completeness: BranchActivityEvidenceCompleteness.Complete,
          },
        ],
      },
    };
    const prRefs = [prRef(1), prRef(2)];
    const session = buildSession({
      artifactRefs: [activityOnly],
      prRefs,
      events: fatEvents(3),
    });

    const chunks = chunkOversizedSession(session, partCapForOneFatEvent());

    assert.ok(chunks.length > 1);
    assert.ok(chunks.some((chunk) => isDeepStrictEqual(chunk.prRefs, prRefs)));
    assert.ok(
      chunks.some((chunk) => isDeepStrictEqual(chunk.artifactRefs, [])),
      "a part replaces the session's regular refs with the empty set"
    );
    assert.ok(
      chunks.every((chunk) => chunk.artifactRefsPaginated !== true),
      "no ref continuation without a page 0"
    );
  });

  test("pages every ref, page 0 first, with the whole prRefs on each page and on no other part", () => {
    const refs = Array.from({ length: 6000 }, (_, index) => documentRef(index));
    const prRefs = [prRef(1), prRef(2)];
    const session = buildSession({
      artifactRefs: refs,
      prRefs,
      events: fatEvents(2),
    });
    assert.ok(
      estimateSessionPayloadBytes(session) > SESSION_PAYLOAD_BYTE_CAP,
      "precondition: the refs alone overflow a part"
    );

    const chunks = chunkOversizedSession(session, SESSION_PAYLOAD_BYTE_CAP);

    const pages = chunks.filter(
      (chunk) => chunk.artifactRefsPaginated !== undefined
    );
    assert.ok(pages.length > 1);
    assert.deepEqual(
      pages.map((page) => page.artifactRefsPaginated),
      [false, ...pages.slice(1).map(() => true)]
    );
    assert.deepEqual(
      pages.flatMap((page) => page.artifactRefs ?? []),
      refs
    );
    for (const page of pages) {
      assert.deepEqual(page.prRefs, prRefs);
    }
    for (const chunk of chunks.filter((c) => !pages.includes(c))) {
      assert.equal(chunk.artifactRefs, undefined);
      assert.equal(chunk.prRefs, undefined);
    }
    assert.equal(
      chunks.flatMap((chunk) => chunk.events).length,
      2,
      "the events still ship"
    );
    for (const chunk of chunks) {
      assert.ok(estimateSessionPayloadBytes(chunk) <= SESSION_PAYLOAD_BYTE_CAP);
    }
  });

  test("when the PR lists page too, ref pages follow them as empty PR continuations", () => {
    const refs = Array.from({ length: 6000 }, (_, index) => documentRef(index));
    const prRefs = Array.from({ length: 4000 }, (_, index) => prRef(index + 1));
    const session = buildSession({ artifactRefs: refs, prRefs });

    const chunks = chunkOversizedSession(
      session,
      SESSION_PAYLOAD_BYTE_CAP,
      identitySyncPayloadSizer,
      SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES,
      false,
      undefined,
      true
    );

    const refPages = chunks.filter(
      (chunk) => chunk.artifactRefsPaginated !== undefined
    );
    const prListPages = chunks.filter(
      (chunk) =>
        chunk.artifactRefsPaginated === undefined &&
        chunk.prRefsPaginated !== undefined
    );
    assert.ok(refPages.length > 1 && prListPages.length > 1);
    assert.ok(
      chunks.indexOf(prListPages.at(-1) as SyncedAgentSession) <
        chunks.indexOf(refPages[0] as SyncedAgentSession),
      "PR page 0 lands before any ref page merges onto it"
    );
    for (const page of refPages) {
      assert.deepEqual(page.prRefs, []);
      assert.equal(page.prRefsPaginated, true);
    }
    assert.deepEqual(
      refPages.flatMap((page) => page.artifactRefs ?? []),
      refs
    );
    assert.deepEqual(
      prListPages.flatMap((page) => page.prRefs ?? []),
      prRefs
    );
  });

  test("monitored pages follow ref page 0 and carry only the refs of the targets they name", () => {
    const docs = Array.from({ length: 6000 }, (_, index) => documentRef(index));
    const monitored: SyncedArtifactRef = {
      ...branchRef(BRANCH),
      monitoredSessionActivity: {
        completeness: BranchActivityEvidenceCompleteness.Complete,
        events: Array.from({ length: 1500 }, (_, index) => ({
          kind: MonitoredSessionActivityEventKind.AgentAction,
          sourceEventId: `monitored_session_v1:${String(index).padStart(6, "0")}`,
          occurredAt: new Date(
            Date.UTC(2026, 8, 1, 10) + index * 1000
          ).toISOString(),
          completeness: BranchActivityEvidenceCompleteness.Complete,
        })),
      },
    };
    const session = buildSession({ artifactRefs: [...docs, monitored] });

    const chunks = chunkOversizedSession(session, SESSION_PAYLOAD_BYTE_CAP);

    const monitoredPages = chunks.filter((chunk) =>
      (chunk.artifactRefs ?? []).some(
        (ref) =>
          "monitoredSessionActivity" in ref &&
          ref.monitoredSessionActivity !== undefined
      )
    );
    const pageZero = chunks.findIndex(
      (chunk) => chunk.artifactRefsPaginated === false
    );
    assert.ok(monitoredPages.length > 1);
    for (const page of monitoredPages) {
      assert.ok(chunks.indexOf(page) > pageZero);
      assert.equal(page.artifactRefsPaginated, true);
      assert.deepEqual(
        (page.artifactRefs ?? []).map((ref) => ref.kind),
        [ArtifactRefTargetKind.Branch]
      );
    }
  });
});

function buildSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "sess-ref-pages",
    name: "Ref-heavy session",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-09-01T09:00:00.000Z",
    updatedAt: "2026-09-01T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

function documentRef(index: number): SyncedArtifactRef {
  return {
    kind: ArtifactRefTargetKind.ClosedloopArtifact,
    slug: `ISS-${10_000 + index}`,
    isPrimary: false,
    method: ArtifactRefMethod.SlugInMessage,
  };
}

function branchRef(branchName: string): SyncedBranchArtifactRef {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPOSITORY,
    branchName,
    method: ArtifactRefMethod.GitCommand,
    relation: ArtifactRefRelation.Created,
  };
}

function prRef(prNumber: number): SyncedSessionPrRef {
  return {
    repositoryFullName: REPOSITORY,
    prNumber,
    relationType: SessionPrRelationType.Created,
  };
}

function fatEvents(count: number): SyncedAgentSession["events"] {
  return Array.from({ length: count }, (_, index) => ({
    externalEventId: `evt-${index}`,
    agentExternalId: null,
    eventType: "tool_use",
    toolName: "x".repeat(20_000),
    createdAt: "2026-09-01T10:00:00.000Z",
  }));
}

/** A part cap that fits the base with ten refs plus one fat event. */
function partCapForOneFatEvent(): number {
  const base = buildSession({
    artifactRefs: Array.from({ length: 10 }, (_, index) => documentRef(index)),
  });
  return estimateSessionPayloadBytes(base) + 20_000 + 2048;
}
