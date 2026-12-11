import { describe, expect, it } from "vitest";
import {
  branchPreviewStorybookBaseUrl,
  isHostedStorybookBase,
  isPublicStorybookFrameUrl,
  PRODUCTION_STORYBOOK_BASE_URL,
  PUBLIC_STORYBOOK_BASE_URLS,
  PUBLIC_STORYBOOK_FRAME_ORIGINS,
} from "./storybook-origins.ts";
import {
  isStorybookComponentId,
  resolveStorybookStoryLocation,
  StorybookStoryLocationKind,
  storybookBranchNameSchema,
  storybookComponentIdOf,
  storybookComponentIdSchema,
  storybookDeploymentUrlSchema,
  storybookLinkTargetId,
  storybookStoryIdSchema,
  storybookStoryLocatorKey,
} from "./storybook-story-link.ts";

const STORY_ID = "design-system-button--primary";
const PRODUCTION_EMBED = `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=${STORY_ID}&viewMode=story`;
const reference = (
  overrides: { branchName?: string | null; deploymentUrl?: string | null } = {}
) => ({
  storyId: STORY_ID,
  branchName: null,
  deploymentUrl: null,
  ...overrides,
});

describe("resolveStorybookStoryLocation", () => {
  it("embeds the production story once the branch merged", () => {
    expect(
      resolveStorybookStoryLocation(reference({ branchName: "vibe/x" }), {
        branchMerged: true,
      })
    ).toEqual({
      kind: StorybookStoryLocationKind.Embed,
      url: PRODUCTION_EMBED,
    });
  });

  it("embeds the production story for the production branch", () => {
    expect(
      resolveStorybookStoryLocation(reference({ branchName: "green" }), {
        branchMerged: false,
      })
    ).toEqual({
      kind: StorybookStoryLocationKind.Embed,
      url: PRODUCTION_EMBED,
    });
  });

  it("links out to an unmerged branch's preview, which sits behind sign-in", () => {
    expect(
      resolveStorybookStoryLocation(
        reference({ branchName: "vibe/Card_Width" }),
        {
          branchMerged: false,
        }
      )
    ).toEqual({
      kind: StorybookStoryLocationKind.LinkOut,
      url: `https://prototypes-git-vibe-card-width.preview.stage.example/storybook/?path=%2Fstory%2F${STORY_ID}`,
    });
  });

  it("embeds a pinned public build and links out to a pinned private one", () => {
    for (const base of PUBLIC_STORYBOOK_BASE_URLS) {
      expect(
        resolveStorybookStoryLocation(reference({ deploymentUrl: base }), {
          branchMerged: false,
        })
      ).toEqual({
        kind: StorybookStoryLocationKind.Embed,
        url: `${base}/iframe.html?id=${STORY_ID}&viewMode=story`,
      });
    }
    expect(
      resolveStorybookStoryLocation(
        reference({
          deploymentUrl: "https://prototypes-abc.vercel.app/storybook",
        }),
        { branchMerged: false }
      )?.kind
    ).toBe(StorybookStoryLocationKind.LinkOut);
  });

  it("prefers the branch preview over a private pinned build", () => {
    expect(
      resolveStorybookStoryLocation(
        reference({
          branchName: "vibe/x",
          deploymentUrl: "https://prototypes-abc.vercel.app/storybook",
        }),
        { branchMerged: false }
      )?.url
    ).toContain("prototypes-git-vibe-x.");
  });

  it("has no location for a branch whose alias Vercel would shorten", () => {
    expect(
      resolveStorybookStoryLocation(
        reference({ branchName: `vibe/${"a".repeat(60)}` }),
        { branchMerged: false }
      )
    ).toBeNull();
  });

  it("links out to the pinned build for a branch that deploys no preview", () => {
    expect(
      resolveStorybookStoryLocation(
        reference({
          branchName: "feat/button",
          deploymentUrl: "https://x.vercel.app/storybook",
        }),
        { branchMerged: false }
      )
    ).toEqual({
      kind: StorybookStoryLocationKind.LinkOut,
      url: `https://x.vercel.app/storybook/?path=${encodeURIComponent(`/story/${STORY_ID}`)}`,
    });
  });

  it("falls back to a pinned build when the branch has no derivable alias", () => {
    expect(
      resolveStorybookStoryLocation(
        reference({
          branchName: `vibe/${"a".repeat(60)}`,
          deploymentUrl: "https://x.vercel.app/storybook",
        }),
        { branchMerged: false }
      )
    ).toEqual({
      kind: StorybookStoryLocationKind.LinkOut,
      url: `https://x.vercel.app/storybook/?path=${encodeURIComponent(`/story/${STORY_ID}`)}`,
    });
  });
});

describe("branchPreviewStorybookBaseUrl", () => {
  it("follows the alias vibe-branch-previews.sh predicts", () => {
    expect(branchPreviewStorybookBaseUrl("vibe/ISS-1--x")).toBe(
      "https://prototypes-git-vibe-iss-1-x.preview.stage.example/storybook"
    );
    expect(branchPreviewStorybookBaseUrl("vibe///")).toBe(
      "https://prototypes-git-vibe.preview.stage.example/storybook"
    );
  });

  it("derives no alias for a branch that does not deploy a preview", () => {
    expect(branchPreviewStorybookBaseUrl("feat/button")).toBeNull();
    expect(branchPreviewStorybookBaseUrl("main")).toBeNull();
  });
});

describe("story reference schemas", () => {
  it("accepts Storybook story ids and refuses anything else", () => {
    expect(storybookStoryIdSchema.parse(` ${STORY_ID} `)).toBe(STORY_ID);
    expect(storybookStoryIdSchema.safeParse("button--docs").success).toBe(true);
    for (const bad of ["Button--Primary", "button", "button--", "a b--c", ""]) {
      expect(storybookStoryIdSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("refuses a value git cannot name a branch", () => {
    expect(storybookBranchNameSchema.parse("vibe/x")).toBe("vibe/x");
    for (const bad of [
      "a b",
      "a..b",
      "a:b",
      "/a",
      "a/",
      "a.lock",
      "-a",
      "a\u0007",
    ]) {
      expect(storybookBranchNameSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("normalizes a build URL and refuses credentials, queries and http", () => {
    expect(
      storybookDeploymentUrlSchema.parse("https://x.vercel.app/storybook/")
    ).toBe("https://x.vercel.app/storybook");
    for (const bad of [
      "http://x.vercel.app",
      "https://u:p@x.vercel.app",
      "https://x.vercel.app/?x-vercel-protection-bypass=s",
      "https://x.vercel.app/#a",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(storybookDeploymentUrlSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("storybookStoryLocatorKey", () => {
  it("tells every branch and build pairing apart", () => {
    const keys = [
      { branchName: "a", deploymentUrl: null },
      { branchName: null, deploymentUrl: "a" },
      { branchName: "a", deploymentUrl: "a" },
      { branchName: "a,null", deploymentUrl: null },
    ].map(storybookStoryLocatorKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("PUBLIC_STORYBOOK_FRAME_ORIGINS", () => {
  it("is the bare origin of each public base", () => {
    expect(PUBLIC_STORYBOOK_FRAME_ORIGINS).toEqual([
      "https://prototypes.preview.stage.example",
      "https://storybook.preview.stage.example",
    ]);
  });
});

describe("isPublicStorybookFrameUrl", () => {
  it("admits only https URLs inside a public base", () => {
    expect(
      isPublicStorybookFrameUrl(
        `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=a--b`
      )
    ).toBe(true);
    for (const url of [
      `${PRODUCTION_STORYBOOK_BASE_URL}evil/iframe.html`,
      `${PRODUCTION_STORYBOOK_BASE_URL}/../style-lab`,
      "http://storybook.preview.stage.example/iframe.html",
      "https://u:p@storybook.preview.stage.example/iframe.html",
      "https://prototypes-git-x.preview.stage.example/storybook/iframe.html",
      "not a url",
    ]) {
      expect(isPublicStorybookFrameUrl(url)).toBe(false);
    }
  });
});

describe("isHostedStorybookBase (ISS-14805)", () => {
  it.each([
    ...PUBLIC_STORYBOOK_BASE_URLS,
    "https://prototypes-git-vibe-badge.preview.stage.example/storybook",
    "https://prototypes-git-vibe.preview.stage.example/storybook",
  ])("accepts %s", (base) => {
    expect(isHostedStorybookBase(base)).toBe(true);
  });

  it.each([
    "https://prototypes-git-.preview.stage.example/storybook",
    "https://prototypes-git-Vibe-Badge.preview.stage.example/storybook",
    "https://prototypes-git-vibe--badge.preview.stage.example/storybook",
    "https://prototypes-git-vibe-badge.preview.stage.example/storybook/x",
    "https://prototypes-git-a.b.preview.stage.example/storybook",
    "https://prototypes-git-feat-badge.preview.stage.example/storybook",
    `https://prototypes-git-${"a".repeat(60)}.preview.stage.example/storybook`,
    "https://evil.example/storybook",
  ])("rejects %s", (base) => {
    expect(isHostedStorybookBase(base)).toBe(false);
  });
});

describe("component links", () => {
  const COMPONENT_ID = "design-system-button";

  it("accepts a component id and refuses a story id or anything else", () => {
    expect(storybookComponentIdSchema.parse(` ${COMPONENT_ID} `)).toBe(
      COMPONENT_ID
    );
    for (const bad of [STORY_ID, "Button", "button-", "a b", ""]) {
      expect(storybookComponentIdSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("takes exactly one of a story id or a component id", () => {
    expect(storybookLinkTargetId({ storyId: STORY_ID })).toBe(STORY_ID);
    expect(storybookLinkTargetId({ componentId: COMPONENT_ID })).toBe(
      COMPONENT_ID
    );
    expect(storybookLinkTargetId({})).toBeNull();
    expect(
      storybookLinkTargetId({ storyId: STORY_ID, componentId: COMPONENT_ID })
    ).toBeNull();
  });

  it("finds the component of a story id and of a component id", () => {
    expect(storybookComponentIdOf(STORY_ID)).toBe(COMPONENT_ID);
    expect(storybookComponentIdOf(COMPONENT_ID)).toBe(COMPONENT_ID);
    expect(isStorybookComponentId(COMPONENT_ID)).toBe(true);
    expect(isStorybookComponentId(STORY_ID)).toBe(false);
  });

  it("embeds a component by its id plus `--`, so a longer component sharing the prefix cannot match", () => {
    expect(
      resolveStorybookStoryLocation(
        { storyId: COMPONENT_ID, branchName: "green", deploymentUrl: null },
        { branchMerged: false }
      )
    ).toEqual({
      kind: StorybookStoryLocationKind.Embed,
      url: `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=${COMPONENT_ID}--&viewMode=story`,
    });
  });

  it("links a private component out to Storybook's own component path", () => {
    expect(
      resolveStorybookStoryLocation(
        { storyId: COMPONENT_ID, branchName: "vibe/x", deploymentUrl: null },
        { branchMerged: false }
      )?.url
    ).toBe(
      `https://prototypes-git-vibe-x.preview.stage.example/storybook/?path=${encodeURIComponent(`/story/${COMPONENT_ID}`)}`
    );
  });
});
