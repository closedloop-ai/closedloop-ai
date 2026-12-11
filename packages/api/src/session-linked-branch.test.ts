import { describe, expect, it } from "vitest";
import {
  pullRequestRaisedObservedAt,
  type SessionLinkedBranchCandidate,
  selectSessionLinkedBranch,
} from "./session-linked-branch.ts";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "./types/branch.ts";

type Link = SessionLinkedBranchCandidate & { id: string };

function wrote(id: string, branchName: string | null): Link {
  return {
    id,
    branchName,
    authoredPullRequest: false,
    participation: BranchParticipationKind.Wrote,
  };
}

function reviewed(id: string, branchName: string | null): Link {
  return {
    id,
    branchName,
    authoredPullRequest: false,
    participation: BranchParticipationKind.Reviewed,
  };
}

function authoredPr(id: string, branchName: string | null): Link {
  return { id, branchName, authoredPullRequest: true, participation: null };
}

function untouched(id: string, branchName: string): Link {
  return { id, branchName, authoredPullRequest: false, participation: null };
}

describe("selectSessionLinkedBranch (ISS-13181)", () => {
  it("names the last authored PR's head branch from that PR's link", () => {
    const selection = selectSessionLinkedBranch([
      wrote("w", "feat/b"),
      authoredPr("p", "feat/a"),
    ]);
    expect(selection.headBranch).toBe("feat/a");
    expect(selection.headLink?.id).toBe("p");
  });

  it("falls back to the touched link when every authored PR's head branch is blank", () => {
    const selection = selectSessionLinkedBranch([
      reviewed("r", "feat/reviewed"),
      authoredPr("p", "  "),
    ]);
    expect(selection.headBranch).toBeNull();
    expect(selection.headLink?.id).toBe("p");
  });

  it("prefers the last Wrote link over a later touched one", () => {
    const selection = selectSessionLinkedBranch([
      wrote("w1", "feat/one"),
      wrote("w2", "feat/two"),
      reviewed("r", "feat/reviewed"),
    ]);
    expect(selection.headBranch).toBe("feat/two");
    expect(selection.headLink?.id).toBe("w2");
  });

  it("returns null for the head branch when the chosen written link names none, without reaching back", () => {
    const selection = selectSessionLinkedBranch([
      wrote("w1", "feat/one"),
      wrote("w2", null),
    ]);
    expect(selection.headBranch).toBeNull();
    expect(selection.headLink?.id).toBe("w2");
  });

  it("trims the picked branch name", () => {
    expect(
      selectSessionLinkedBranch([authoredPr("p", " feat/a ")]).headBranch
    ).toBe("feat/a");
  });

  it("never picks a link that states no touch", () => {
    const selection = selectSessionLinkedBranch([untouched("u", "feat/u")]);
    expect(selection).toEqual({ headBranch: null, headLink: null });
  });

  it("ranks by observed time, not input order", () => {
    const selection = selectSessionLinkedBranch([
      {
        ...authoredPr("p2", "feat/second"),
        authoredPullRequestObservedAt: "2026-10-28T11:00:00.000Z",
      },
      {
        ...authoredPr("p1", "feat/first"),
        authoredPullRequestObservedAt: "2026-10-28T10:00:00.000Z",
      },
    ]);
    expect(selection.headBranch).toBe("feat/second");
  });

  it("ranks an authored PR by when it was authored, a touch by its participation time", () => {
    const composite: Link = {
      ...authoredPr("c", "feat/composite"),
      participation: BranchParticipationKind.Wrote,
      participationObservedAt: new Date("2026-10-28T09:00:00.000Z"),
      authoredPullRequestObservedAt: new Date("2026-10-28T12:00:00.000Z"),
    };
    const later: Link = {
      ...wrote("w", "feat/written-later"),
      participationObservedAt: new Date("2026-10-28T10:00:00.000Z"),
    };
    const selection = selectSessionLinkedBranch([later, composite]);
    expect(selection.headBranch).toBe("feat/composite");
    expect(selection.headLink?.id).toBe("c");
  });

  it("places a link with no observed time by createdAt, and one with neither first", () => {
    const selection = selectSessionLinkedBranch([
      {
        ...wrote("observed", "feat/observed"),
        participationObservedAt: "2026-10-28T10:00:00.000Z",
      },
      {
        ...wrote("created", "feat/created"),
        participationObservedAt: "not a time",
        createdAt: "2026-10-28T11:00:00.000Z",
      },
      wrote("neither", "feat/neither"),
    ]);
    expect(selection.headBranch).toBe("feat/created");
  });

  it("breaks an equal time on link id, highest last, before input order", () => {
    const at = "2026-10-28T10:00:00.000Z";
    const selection = selectSessionLinkedBranch([
      { ...wrote("w", "feat/b"), linkId: "b", participationObservedAt: at },
      { ...wrote("w", "feat/a"), linkId: "a", participationObservedAt: at },
    ]);
    expect(selection.headBranch).toBe("feat/b");
  });
});

describe("pullRequestRaisedObservedAt (ISS-13181)", () => {
  it("reads the latest pr_raised time and ignores other kinds", () => {
    expect(
      pullRequestRaisedObservedAt([
        {
          kind: BranchLifecycleBoundaryKind.PrRaised,
          observedAt: "2026-10-28T10:00:00.000Z",
        },
        {
          kind: BranchLifecycleBoundaryKind.BranchWrite,
          observedAt: "2026-10-28T13:00:00.000Z",
        },
        {
          kind: BranchLifecycleBoundaryKind.PrRaised,
          observedAt: "2026-10-28T11:00:00.000Z",
        },
        { kind: BranchLifecycleBoundaryKind.PrRaised },
      ])
    ).toBe("2026-10-28T11:00:00.000Z");
  });

  it("is undefined with no pr_raised time", () => {
    expect(pullRequestRaisedObservedAt(undefined)).toBeUndefined();
    expect(
      pullRequestRaisedObservedAt([
        { kind: BranchLifecycleBoundaryKind.PrRaised, observedAt: null },
      ])
    ).toBeUndefined();
  });
});
