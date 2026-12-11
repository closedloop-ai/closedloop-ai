import {
  CommentsPaneOpenKey,
  CommentsPaneWidthKey,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { describe, expect, it } from "vitest";
import {
  documentCommentsPaneKeysForTab,
  documentCommentsRailTab,
} from "../document-comments-model";

describe("documentCommentsPaneKeysForTab", () => {
  it("gives Artifact and Sessions their own open and width keys", () => {
    expect(documentCommentsPaneKeysForTab(ArtifactDetailTab.Artifact)).toEqual({
      open: CommentsPaneOpenKey.DocumentArtifact,
      width: CommentsPaneWidthKey.DocumentArtifact,
    });
    expect(documentCommentsPaneKeysForTab(ArtifactDetailTab.Sessions)).toEqual({
      open: CommentsPaneOpenKey.DocumentSessions,
      width: CommentsPaneWidthKey.DocumentSessions,
    });
  });

  it("gives Details and Activity no rail", () => {
    expect(
      documentCommentsPaneKeysForTab(ArtifactDetailTab.Details)
    ).toBeNull();
    expect(
      documentCommentsPaneKeysForTab(ArtifactDetailTab.Activity)
    ).toBeNull();
  });
});

describe("documentCommentsRailTab", () => {
  it("puts a thread whose surface the feed did not state on Artifact", () => {
    expect(documentCommentsRailTab(null)).toBe(ArtifactDetailTab.Artifact);
  });
});
