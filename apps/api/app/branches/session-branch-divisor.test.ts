import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { ArtifactType } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { getSessionBranchCounts } from "./session-branch-divisor";

describe("getSessionBranchCounts", () => {
  it("counts distinct global corpus targets only for persisted sessions", async () => {
    const { db, artifactLinkFindMany, sessionDetailFindMany } = fakeDb({
      links: [
        sessionBranchLink("session-1", "branch-visible"),
        sessionBranchLink("session-1", "branch-visible"),
        sessionBranchLink("session-1", "branch-off-page"),
      ],
      sessions: [session("session-1")],
      branches: [branch("branch-visible"), branch("branch-off-page")],
    });

    const counts = await getSessionBranchCounts(db, "org-1", ["session-1"]);

    expect(counts).toEqual(new Map([["session-1", 2]]));
    expect(sessionDetailFindMany).toHaveBeenCalledTimes(2);
    expect(sessionDetailFindMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: "org-1",
      canonicalCopyId: { in: ["session-1"] },
    });
    expect(sessionDetailFindMany.mock.calls[1]?.[0].where).toEqual({
      artifactId: { in: ["session-1"] },
    });
    expect(artifactLinkFindMany).toHaveBeenCalledOnce();
    const where = artifactLinkFindMany.mock.calls[0]?.[0].where;
    expect(where).toMatchObject({
      organizationId: "org-1",
      linkType: LinkType.RelatesTo,
      sourceId: { in: ["session-1"] },
    });
    expect(where.AND).toHaveLength(2);
    expect(where).not.toHaveProperty("targetId");
    expect(where).not.toHaveProperty("source");
    expect(where).not.toHaveProperty("target");
  });

  it("ISS-13964 counts only links from a same-org session to a same-org branch", async () => {
    const { db, branchDetailFindMany } = fakeDb({
      links: [
        sessionBranchLink("session-1", "branch-ok"),
        sessionBranchLink("session-1", "not-a-branch"),
        sessionBranchLink("session-1", "branch-other-org"),
        sessionBranchLink("session-1", "branch-wrong-type"),
        sessionBranchLink("session-other-org", "branch-ok"),
        sessionBranchLink("session-wrong-type", "branch-ok"),
        sessionBranchLink("not-a-session", "branch-ok"),
      ],
      sessions: [
        session("session-1"),
        session("session-other-org", { organizationId: "org-2" }),
        session("session-wrong-type", { type: ArtifactType.DOCUMENT }),
      ],
      branches: [
        branch("branch-ok"),
        branch("branch-other-org", { organizationId: "org-2" }),
        branch("branch-wrong-type", { type: ArtifactType.DOCUMENT }),
      ],
    });

    const counts = await getSessionBranchCounts(db, "org-1", [
      "session-1",
      "session-other-org",
      "session-wrong-type",
      "not-a-session",
    ]);

    expect(counts).toEqual(new Map([["session-1", 1]]));
    expect(branchDetailFindMany.mock.calls[0]?.[0].where).toEqual({
      artifactId: {
        in: [
          "branch-ok",
          "not-a-branch",
          "branch-other-org",
          "branch-wrong-type",
        ],
      },
    });
  });

  it("ISS-12817 counts the branches a canonical copy's copies wrote to under the canonical id", async () => {
    const { db, artifactLinkFindMany } = fakeDb({
      copies: [{ artifactId: "copy-b" }],
      links: [
        sessionBranchLink("canonical-a", "branch-shared"),
        sessionBranchLink("copy-b", "branch-shared"),
        sessionBranchLink("copy-b", "branch-copy-only"),
      ],
      sessions: [
        session("canonical-a"),
        session("copy-b", { canonicalCopyId: "canonical-a" }),
      ],
      branches: [branch("branch-shared"), branch("branch-copy-only")],
    });

    const counts = await getSessionBranchCounts(db, "org-1", ["canonical-a"]);

    expect(counts).toEqual(new Map([["canonical-a", 2]]));
    expect(artifactLinkFindMany.mock.calls[0]?.[0].where.sourceId).toEqual({
      in: ["canonical-a", "copy-b"],
    });
  });

  it("limits the canonical divisor to globally eligible authority Branches", async () => {
    const { db, artifactLinkFindMany } = fakeDb({
      links: [
        sessionBranchLink("session-1", "branch-eligible"),
        sessionBranchLink("session-1", "branch-default"),
      ],
      sessions: [session("session-1")],
      branches: [branch("branch-eligible"), branch("branch-default")],
    });

    const counts = await getSessionBranchCounts(
      db,
      "org-1",
      ["session-1"],
      ["branch-eligible"]
    );

    expect(counts).toEqual(new Map([["session-1", 1]]));
    expect(artifactLinkFindMany.mock.calls[0]?.[0].where).not.toHaveProperty(
      "targetId"
    );
  });

  it("excludes explicit and metadata-derived Reviewed branches from the divisor", async () => {
    const { db } = fakeDb({
      links: [
        sessionBranchLink("session-1", "branch-wrote"),
        sessionBranchLink("session-1", "branch-reviewed", {
          branchParticipation: BranchParticipationKind.Reviewed,
        }),
        sessionBranchLink("session-1", "branch-metadata-reviewed", {
          branchParticipation: null,
          metadata: {
            branchParticipation: BranchParticipationKind.Reviewed,
            linkKind: SessionArtifactLinkKind.SessionBranch,
          },
        }),
        sessionBranchLink("session-1", "branch-legacy", {
          branchParticipation: null,
        }),
      ],
      sessions: [session("session-1")],
      branches: [
        branch("branch-wrote"),
        branch("branch-reviewed"),
        branch("branch-metadata-reviewed"),
        branch("branch-legacy"),
      ],
    });

    const counts = await getSessionBranchCounts(db, "org-1", ["session-1"]);

    expect(counts).toEqual(new Map([["session-1", 2]]));
  });
});

function fakeDb(rows: {
  copies?: { artifactId: string }[];
  links: ReturnType<typeof sessionBranchLink>[];
  sessions: ReturnType<typeof session>[];
  branches: ReturnType<typeof branch>[];
}) {
  const artifactLinkFindMany = vi.fn().mockResolvedValue(rows.links);
  const sessionDetailFindMany = vi
    .fn()
    .mockResolvedValueOnce(rows.copies ?? [])
    .mockResolvedValueOnce(rows.sessions);
  const branchDetailFindMany = vi.fn().mockResolvedValue(rows.branches);
  const db = {
    artifactLink: { findMany: artifactLinkFindMany },
    sessionDetail: { findMany: sessionDetailFindMany },
    branchDetail: { findMany: branchDetailFindMany },
  } as unknown as Parameters<typeof getSessionBranchCounts>[0];
  return {
    db,
    artifactLinkFindMany,
    sessionDetailFindMany,
    branchDetailFindMany,
  };
}

function session(
  artifactId: string,
  overrides: {
    canonicalCopyId?: string;
    organizationId?: string;
    type?: ArtifactType;
  } = {}
) {
  return {
    artifactId,
    canonicalCopyId: overrides.canonicalCopyId ?? null,
    artifact: {
      organizationId: overrides.organizationId ?? "org-1",
      type: overrides.type ?? ArtifactType.SESSION,
    },
  };
}

function branch(
  artifactId: string,
  overrides: { organizationId?: string; type?: ArtifactType } = {}
) {
  return {
    artifactId,
    artifact: {
      organizationId: overrides.organizationId ?? "org-1",
      type: overrides.type ?? ArtifactType.BRANCH,
    },
  };
}

function sessionBranchLink(
  sourceId: string,
  targetId: string,
  overrides: {
    branchParticipation?: BranchParticipationKind | null;
    metadata?: Record<string, unknown>;
  } = {}
) {
  return {
    sourceId,
    targetId,
    branchParticipation:
      overrides.branchParticipation === undefined
        ? BranchParticipationKind.Wrote
        : overrides.branchParticipation,
    metadata: overrides.metadata ?? {
      linkKind: SessionArtifactLinkKind.SessionBranch,
    },
  };
}
