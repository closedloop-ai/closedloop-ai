import {
  ArtifactLinkOrigin,
  type ArtifactLinkWithEndpoints,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import { describe, expect, it } from "vitest";
import {
  createLinkInputFor,
  LinkedArtifactAddRelationship,
  linkIdByFarId,
} from "../linked-artifact-relationships";

const PAGE = linkEndpoint({ id: "page", type: ArtifactType.Document });
const FAR_A = linkEndpoint({ id: "far-a", type: ArtifactType.Document });
const FAR_B = linkEndpoint({ id: "far-b", type: ArtifactType.Session });

function withMetadata(
  link: ArtifactLinkWithEndpoints,
  metadata: ArtifactLinkWithEndpoints["metadata"]
): ArtifactLinkWithEndpoints {
  return { ...link, metadata };
}

const LINKS: ArtifactLinkWithEndpoints[] = [
  resolvedLink("produces-a", LinkType.Produces, PAGE, FAR_A),
  withMetadata(resolvedLink("produced-by-b", LinkType.Produces, FAR_B, PAGE), {
    linkKind: SessionArtifactLinkKind.SessionBranch,
  }),
  withMetadata(resolvedLink("relates-a", LinkType.RelatesTo, PAGE, FAR_A), {
    origin: ArtifactLinkOrigin.GithubPullRequestReference,
  }),
  resolvedLink("relates-b", LinkType.RelatesTo, FAR_B, PAGE),
];

describe("createLinkInputFor (ISS-12860)", () => {
  it.each([
    [
      "Produces",
      LinkedArtifactAddRelationship.Produces,
      "page",
      "far",
      LinkType.Produces,
    ],
    [
      "ProducedBy",
      LinkedArtifactAddRelationship.ProducedBy,
      "far",
      "page",
      LinkType.Produces,
    ],
    [
      "Blocking",
      LinkedArtifactAddRelationship.Blocking,
      "page",
      "far",
      LinkType.Blocks,
    ],
    [
      "BlockedBy",
      LinkedArtifactAddRelationship.BlockedBy,
      "far",
      "page",
      LinkType.Blocks,
    ],
    [
      "RelatedTo",
      LinkedArtifactAddRelationship.RelatedTo,
      "page",
      "far",
      LinkType.RelatesTo,
    ],
  ])(
    "%s puts the page on its own end",
    (_name, relationship, sourceId, targetId, linkType) => {
      expect(createLinkInputFor("page", "far", relationship)).toEqual({
        sourceId,
        targetId,
        linkType,
      });
    }
  );
});

describe("linkIdByFarId (ISS-12860)", () => {
  it("keys Produces by the far target, removable when un-marked", () => {
    expect([
      ...linkIdByFarId(LINKS, "page", LinkedArtifactAddRelationship.Produces),
    ]).toEqual([["far-a", { linkId: "produces-a", removable: true }]]);
  });

  it("keys Produced by by the far source, locked when sync-owned", () => {
    expect([
      ...linkIdByFarId(LINKS, "page", LinkedArtifactAddRelationship.ProducedBy),
    ]).toEqual([["far-b", { linkId: "produced-by-b", removable: false }]]);
  });

  it("matches Related to from either end, per far artifact", () => {
    expect([
      ...linkIdByFarId(LINKS, "page", LinkedArtifactAddRelationship.RelatedTo),
    ]).toEqual([
      ["far-a", { linkId: "relates-a", removable: false }],
      ["far-b", { linkId: "relates-b", removable: true }],
    ]);
  });

  it("holds nothing for a relationship the page has no link of", () => {
    expect(
      linkIdByFarId(LINKS, "page", LinkedArtifactAddRelationship.Blocking).size
    ).toBe(0);
  });

  it("locks a far artifact when any of its links is sync-owned", () => {
    const doubled = [
      resolvedLink("first", LinkType.Produces, PAGE, FAR_A),
      withMetadata(resolvedLink("second", LinkType.Produces, PAGE, FAR_A), {
        origin: ArtifactLinkOrigin.GithubBranchLineage,
      }),
    ];
    expect(
      linkIdByFarId(
        doubled,
        "page",
        LinkedArtifactAddRelationship.Produces
      ).get("far-a")
    ).toEqual({ linkId: "first", removable: false });
  });
});
