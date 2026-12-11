import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { StorybookStoryLocationKind } from "@repo/api/src/types/storybook-story-link";
import { describe, expect, it } from "vitest";
import { toDocumentComponents } from "../use-storybook-story-links";

const EMBED_URL = `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=a--b&viewMode=story`;

function wire(location?: unknown) {
  return {
    links: [
      {
        linkId: "link-1",
        documentId: "doc-1",
        storyArtifactId: "story-artifact-1",
        story: { storyId: "a--b", branchName: null },
        ...(location === undefined ? {} : { location }),
      },
    ],
  };
}

describe("toDocumentComponents", () => {
  it("keeps an embed on a public Storybook origin", () => {
    expect(
      toDocumentComponents(
        wire({ kind: StorybookStoryLocationKind.Embed, url: EMBED_URL })
      )
    ).toEqual([
      {
        componentId: "a",
        stories: [
          {
            storyId: "a--b",
            name: null,
            location: {
              kind: StorybookStoryLocationKind.Embed,
              url: EMBED_URL,
            },
          },
        ],
      },
    ]);
  });

  it("reads a link from an API that predates location as having none", () => {
    expect(toDocumentComponents(wire())[0]?.stories[0]?.location).toBeNull();
  });

  it("drops a location kind this build does not know", () => {
    expect(
      toDocumentComponents(wire({ kind: "preview_v2", url: EMBED_URL }))[0]
        ?.stories[0]?.location
    ).toBeNull();
  });

  it("refuses to embed from any origin but the public Storybook", () => {
    expect(
      toDocumentComponents(
        wire({
          kind: StorybookStoryLocationKind.Embed,
          url: "https://prototypes-git-x.preview.stage.example/storybook/iframe.html",
        })
      )[0]?.stories[0]?.location
    ).toBeNull();
  });

  it("refuses a link-out that is not https", () => {
    expect(
      toDocumentComponents(
        wire({
          kind: StorybookStoryLocationKind.LinkOut,
          url: "javascript:alert(1)",
        })
      )[0]?.stories[0]?.location
    ).toBeNull();
  });

  it("rejects a body that is not a link list", () => {
    expect(() => toDocumentComponents({ links: [{ linkId: 1 }] })).toThrow();
  });
});

describe("toDocumentComponents grouping", () => {
  const embed = (storyId: string) => ({
    kind: StorybookStoryLocationKind.Embed,
    url: `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=${storyId}&viewMode=story`,
  });
  const link = (linkId: string, storyId: string, extra = {}) => ({
    linkId,
    documentId: "doc-1",
    storyArtifactId: `artifact-${linkId}`,
    story: { storyId, branchName: "green" },
    location: embed(storyId),
    ...extra,
  });

  it("represents a component's story links once, in link order", () => {
    const components = toDocumentComponents({
      links: [
        link("1", "card--in-progress"),
        link("2", "button--primary"),
        link("3", "card--merged"),
      ],
    });
    expect(components.map((component) => component.componentId)).toEqual([
      "card",
      "button",
    ]);
    expect(components[0]?.stories.map((story) => story.storyId)).toEqual([
      "card--in-progress",
      "card--merged",
    ]);
  });

  it("lists a linked component's stories by name, without repeating one also linked alone", () => {
    const components = toDocumentComponents({
      links: [
        link("1", "card", {
          componentId: "card",
          stories: [
            { storyId: "card--a", name: "A", location: embed("card--a") },
            { storyId: "card--b", name: "B", location: embed("card--b") },
          ],
        }),
        link("2", "card--b", { componentId: "card" }),
      ],
    });
    expect(components).toHaveLength(1);
    expect(
      components[0]?.stories.map((story) => [story.storyId, story.name])
    ).toEqual([
      ["card--a", "A"],
      ["card--b", "B"],
    ]);
  });

  it("leads with the component's indexed order whichever link came first", () => {
    const [component] = toDocumentComponents({
      links: [
        link("1", "card--b", { componentId: "card" }),
        link("2", "card", {
          componentId: "card",
          stories: [
            { storyId: "card--a", name: "A", location: embed("card--a") },
            { storyId: "card--b", name: "B", location: embed("card--b") },
          ],
        }),
      ],
    });
    expect(component?.stories.map((story) => story.storyId)).toEqual([
      "card--a",
      "card--b",
    ]);
  });

  it("keeps the same story linked on two builds as two places", () => {
    const linkOut = {
      kind: StorybookStoryLocationKind.LinkOut,
      url: "https://prototypes-git-vibe-x.preview.stage.example/storybook/?path=%2Fstory%2Fcard--a",
    };
    const [component] = toDocumentComponents({
      links: [
        link("1", "card--a", { location: linkOut }),
        link("2", "card--a"),
      ],
    });
    expect(component?.stories.map((story) => story.location)).toEqual([
      linkOut,
      embed("card--a"),
    ]);
  });

  it("drops a malformed listed story without failing the list", () => {
    const [component] = toDocumentComponents({
      links: [
        link("1", "card", {
          componentId: "card",
          stories: [
            { name: "No id", location: embed("card--x") },
            { storyId: "card--a", name: "A", location: null },
            { storyId: "card--b", name: "B", location: embed("card--b") },
          ],
        }),
      ],
    });
    expect(
      component?.stories.map((story) => [story.storyId, story.location])
    ).toEqual([
      ["card--a", null],
      ["card--b", embed("card--b")],
    ]);
  });

  it("keeps a component link with no story list as its own entry", () => {
    const [component] = toDocumentComponents({
      links: [link("1", "card", { componentId: "card" })],
    });
    expect(component?.stories).toEqual([
      { storyId: "card", name: null, location: embed("card") },
    ]);
  });
});
