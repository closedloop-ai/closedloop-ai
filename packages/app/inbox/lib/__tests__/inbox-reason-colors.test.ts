import { NotificationType } from "@repo/api/src/types/notification";
import { describe, expect, it } from "vitest";
import { INBOX_REASON_TONES, REPLIES_TAG_TONE } from "../inbox-reason-colors";

describe("INBOX_REASON_TONES", () => {
  it("gives each notification type the color the operator named", () => {
    expect(INBOX_REASON_TONES).toEqual({
      [NotificationType.ThreadReply]: REPLIES_TAG_TONE,
      [NotificationType.OwnershipChange]: "green",
      [NotificationType.SubscribedArtifactComment]: REPLIES_TAG_TONE,
      [NotificationType.Mention]: "cyan",
      [NotificationType.CollaboratorAdded]: "orange",
      [NotificationType.ReviewRequest]: "red",
      [NotificationType.ArtifactStatusChange]: "green",
      [NotificationType.PullRequestLinkChange]: "cyan",
      [NotificationType.IntegrationSyncFailure]: "red",
    });
  });
});
