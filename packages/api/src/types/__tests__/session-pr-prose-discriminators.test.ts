import { describe, expect, it } from "vitest";
import {
  ArtifactRefMethod,
  commandDerivedSessionPrRefsFromMetadata,
  isProseDerivedSessionPrLink,
  isProseDerivedSessionPrRef,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "../session-artifact-link";

const REPO = "closedloop-ai/closedloop-ai";

function ref(prNumber: number, method?: string) {
  return {
    repositoryFullName: REPO,
    prNumber,
    relationTypes: [SessionPrRelationType.Referenced],
    ...(method === undefined ? {} : { method }),
  };
}

function canonicalMetadata(refs: ReturnType<typeof ref>[]) {
  return {
    linkKind: SessionArtifactLinkKind.SessionPr,
    linkKinds: [SessionArtifactLinkKind.SessionPr],
    relationTypes: [SessionPrRelationType.Referenced],
    prRefs: refs,
  };
}

describe("isProseDerivedSessionPrRef", () => {
  it.each([
    ArtifactRefMethod.PrMentionInProse,
    ArtifactRefMethod.BranchMentionInProse,
  ])("treats %s as prose-derived", (method) => {
    expect(isProseDerivedSessionPrRef({ method })).toBe(true);
  });

  it("treats an ABSENT method as command-derived, not unknown", () => {
    expect(isProseDerivedSessionPrRef({})).toBe(false);
    expect(isProseDerivedSessionPrRef({ method: undefined })).toBe(false);
  });

  it("treats an unrecognized method as command-derived", () => {
    expect(isProseDerivedSessionPrRef({ method: "git_log" })).toBe(false);
    expect(isProseDerivedSessionPrRef({ method: "some_future_method" })).toBe(
      false
    );
  });
});

describe("commandDerivedSessionPrRefsFromMetadata", () => {
  it("keeps only the command-derived refs on a MIXED link", () => {
    const metadata = canonicalMetadata([
      ref(10, ArtifactRefMethod.PrMentionInProse),
      ref(11),
    ]);

    expect(commandDerivedSessionPrRefsFromMetadata(metadata)).toEqual([
      expect.objectContaining({ prNumber: 11 }),
    ]);
  });

  it("returns nothing for a prose-only link", () => {
    const metadata = canonicalMetadata([
      ref(10, ArtifactRefMethod.PrMentionInProse),
    ]);

    expect(commandDerivedSessionPrRefsFromMetadata(metadata)).toEqual([]);
  });

  it("returns every ref when none carries a method", () => {
    expect(
      commandDerivedSessionPrRefsFromMetadata(
        canonicalMetadata([ref(10), ref(11)])
      )
    ).toHaveLength(2);
  });
});

describe("isProseDerivedSessionPrLink", () => {
  it("is true only when EVERY declared identity is prose-derived", () => {
    expect(
      isProseDerivedSessionPrLink(
        canonicalMetadata([
          ref(10, ArtifactRefMethod.PrMentionInProse),
          ref(11, ArtifactRefMethod.BranchMentionInProse),
        ])
      )
    ).toBe(true);
  });

  it("is false for a mixed link, so one prose ref cannot demote a real one", () => {
    expect(
      isProseDerivedSessionPrLink(
        canonicalMetadata([
          ref(10, ArtifactRefMethod.PrMentionInProse),
          ref(11),
        ])
      )
    ).toBe(false);
  });

  it("is false for a link declaring no identity at all", () => {
    expect(isProseDerivedSessionPrLink({ prRefs: [] })).toBe(false);
  });
});
