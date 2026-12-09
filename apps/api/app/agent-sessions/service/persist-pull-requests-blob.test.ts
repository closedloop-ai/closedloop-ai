import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  SessionPrRelationType,
  type SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  resolveSessionPullRequestEvidence,
  toTraceDetailPatch,
} from "./persist-session-children";

const REPO = "closedloop-ai/closedloop-ai";

function baseSession(
  extras: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "sess-blob-1",
    status: "active",
    startedAt: "2026-08-02T10:00:00.000Z",
    updatedAt: "2026-08-02T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...extras,
  };
}

function prRef(prNumber: number): SyncedSessionPrRef {
  return {
    prNumber,
    relationType: SessionPrRelationType.Created,
    repositoryFullName: REPO,
  };
}

describe("toTraceDetailPatch — legacy pullRequests blob (ISS-4768)", () => {
  it("writes the payload's own PR list unchanged", () => {
    const patch = toTraceDetailPatch(
      baseSession({
        prs: [{ num: 7, title: "PR #7", status: "merged" }],
        prRefs: [prRef(7)],
      }),
      { includePullRequests: true }
    );

    expect(patch.pullRequests).toEqual([
      { num: 7, title: "PR #7", status: "merged" },
    ]);
  });

  it("clears the blob when a link-extracting build recalculated its PR set to empty", () => {
    const patch = toTraceDetailPatch(baseSession({ prRefs: [] }), {
      includePullRequests: true,
    });

    expect(Object.hasOwn(patch, "pullRequests")).toBe(true);
    expect(patch.pullRequests).toBe(Prisma.DbNull);
  });

  it("clears the blob when prRefs are present but the legacy list is empty", () => {
    const patch = toTraceDetailPatch(baseSession({ prRefs: [prRef(4246)] }), {
      includePullRequests: true,
    });

    expect(patch.pullRequests).toBe(Prisma.DbNull);
  });

  it("preserves the blob for a pre-link-extraction build that sends neither field", () => {
    const patch = toTraceDetailPatch(baseSession(), {
      includePullRequests: true,
    });

    expect(Object.hasOwn(patch, "pullRequests")).toBe(false);
  });

  it("still writes an explicitly empty prs list as an empty array", () => {
    const patch = toTraceDetailPatch(baseSession({ prs: [], prRefs: [] }), {
      includePullRequests: true,
    });

    expect(patch.pullRequests).toEqual([]);
  });
});

describe("toTraceDetailPatch — pullRequests freshness gate (ISS-4946)", () => {
  it("skips the destructive clear when the batch is stale", () => {
    const patch = toTraceDetailPatch(baseSession({ prRefs: [] }), {
      includePullRequests: false,
    });

    expect(Object.hasOwn(patch, "pullRequests")).toBe(false);
  });

  it("skips a stale batch's own PR list so it cannot overwrite a newer one", () => {
    const patch = toTraceDetailPatch(
      baseSession({
        prs: [{ num: 7, title: "PR #7", status: "merged" }],
        prRefs: [prRef(7)],
      }),
      { includePullRequests: false }
    );

    expect(Object.hasOwn(patch, "pullRequests")).toBe(false);
  });

  it("writes the blob when the batch is at least as fresh as the stored row", () => {
    const patch = toTraceDetailPatch(baseSession({ prRefs: [] }), {
      includePullRequests: true,
    });

    expect(patch.pullRequests).toBe(Prisma.DbNull);
  });

  it("preserves the blob when a caller omits the gate entirely", () => {
    const patch = toTraceDetailPatch(baseSession({ prRefs: [] }));

    expect(Object.hasOwn(patch, "pullRequests")).toBe(false);
  });

  it("preserves the blob when a caller passes no options at all", () => {
    const patch = toTraceDetailPatch(
      baseSession({
        prs: [{ num: 7, title: "PR #7", status: "merged" }],
        prRefs: [prRef(7)],
      }),
      {}
    );

    expect(Object.hasOwn(patch, "pullRequests")).toBe(false);
  });
});

describe("resolveSessionPullRequestEvidence (ISS-4946)", () => {
  it("reports no write for a pre-link-extraction build that sends neither shape", () => {
    const evidence = resolveSessionPullRequestEvidence(baseSession());

    expect(evidence.hasBlobEvidence).toBe(false);
    expect(evidence.hasLinkEvidence).toBe(false);
    expect(evidence.hasBlobWrite).toBe(false);
    expect(evidence.hasLinkWrite).toBe(false);
  });

  it("reports a pending write for a recalculated-to-empty snapshot", () => {
    const evidence = resolveSessionPullRequestEvidence(
      baseSession({ prRefs: [] })
    );

    expect(evidence.hasBlobEvidence).toBe(false);
    expect(evidence.hasLinkEvidence).toBe(false);
    expect(evidence.hasBlobWrite).toBe(true);
    expect(evidence.hasLinkWrite).toBe(true);
  });

  it("reports evidence and a pending write for a populated snapshot", () => {
    const evidence = resolveSessionPullRequestEvidence(
      baseSession({
        prs: [{ num: 7, title: "PR #7", status: "merged" }],
        prRefs: [prRef(7)],
      })
    );

    expect(evidence.hasBlobEvidence).toBe(true);
    expect(evidence.hasLinkEvidence).toBe(true);
    expect(evidence.hasBlobWrite).toBe(true);
    expect(evidence.hasLinkWrite).toBe(true);
  });

  it("resolves each lane's write independently", () => {
    const evidence = resolveSessionPullRequestEvidence(
      baseSession({ prs: [] })
    );

    expect(evidence.hasBlobWrite).toBe(true);
    expect(evidence.hasLinkWrite).toBe(false);
  });
});
