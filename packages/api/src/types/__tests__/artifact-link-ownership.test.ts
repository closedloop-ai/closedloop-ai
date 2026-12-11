import { describe, expect, it } from "vitest";
import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  ArtifactType,
  LinkType,
} from "../artifact.ts";
import { isSyncOwnedArtifactLink } from "../artifact-link-ownership.ts";
import type { JsonObject } from "../common.ts";
import { SessionArtifactLinkKind } from "../session-pr-link-metadata.ts";

function link(
  linkType: LinkType,
  sourceType: ArtifactType,
  metadata: JsonObject | null
) {
  return { linkType, metadata, source: { type: sourceType } };
}

const SLUG_LANE_METADATA = { role: "input", method: "slug", isPrimary: true };

describe("isSyncOwnedArtifactLink", () => {
  it.each(Object.values(SessionArtifactLinkKind))(
    "owns a session-lane link of kind %s",
    (linkKind) => {
      expect(
        isSyncOwnedArtifactLink(
          link(LinkType.RelatesTo, ArtifactType.Session, { linkKind })
        )
      ).toBe(true);
    }
  );

  it("owns a session-sourced slug-lane RELATES_TO", () => {
    expect(
      isSyncOwnedArtifactLink(
        link(LinkType.RelatesTo, ArtifactType.Session, SLUG_LANE_METADATA)
      )
    ).toBe(true);
  });

  it.each([
    ArtifactLinkOrigin.GithubBranchLineage,
    ArtifactLinkOrigin.GithubPullRequestReference,
    ArtifactLinkOrigin.GithubDeployment,
  ])("owns a link stamped with the %s origin", (origin) => {
    expect(
      isSyncOwnedArtifactLink(
        link(LinkType.Produces, ArtifactType.Branch, {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: origin,
        })
      )
    ).toBe(true);
  });

  it("does not own a legacy hand-made link with null metadata", () => {
    expect(
      isSyncOwnedArtifactLink(
        link(LinkType.Produces, ArtifactType.Document, null)
      )
    ).toBe(false);
  });

  it("does not own a manual link", () => {
    expect(
      isSyncOwnedArtifactLink(
        link(LinkType.Produces, ArtifactType.Document, {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
        })
      )
    ).toBe(false);
  });

  it("does not own a manual session RELATES_TO that also carries a method", () => {
    expect(
      isSyncOwnedArtifactLink(
        link(LinkType.RelatesTo, ArtifactType.Session, {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
          method: "slug",
        })
      )
    ).toBe(false);
  });

  it.each(Object.values(SessionArtifactLinkKind))(
    "does not own a manual session RELATES_TO that also carries linkKind %s",
    (linkKind) => {
      expect(
        isSyncOwnedArtifactLink(
          link(LinkType.RelatesTo, ArtifactType.Session, {
            [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
            linkKind,
          })
        )
      ).toBe(false);
    }
  );

  it("does not own a document-sourced RELATES_TO carrying a method", () => {
    expect(
      isSyncOwnedArtifactLink(
        link(LinkType.RelatesTo, ArtifactType.Document, { method: "slug" })
      )
    ).toBe(false);
  });

  it("does not own a link with an unknown origin", () => {
    expect(
      isSyncOwnedArtifactLink(
        link(LinkType.Produces, ArtifactType.Document, {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: "unknown",
        })
      )
    ).toBe(false);
  });
});
