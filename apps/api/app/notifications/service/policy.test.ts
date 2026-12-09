import {
  ArtifactSubscriptionLevel,
  NOTIFICATION_POLICY,
  NotificationType,
} from "@repo/api/src/types/notification";
import { describe, expect, it } from "vitest";
import { selectCommentNotificationType } from "./comment";
import { isNotificationEnabled } from "./preferences";

describe("notification defaults", () => {
  for (const type of Object.values(NotificationType)) {
    it(`${type} enters the inbox and badge by default and enforces its preference lock`, () => {
      const canDisable =
        type === NotificationType.ThreadReply ||
        type === NotificationType.SubscribedArtifactComment ||
        type === NotificationType.ArtifactStatusChange ||
        type === NotificationType.PullRequestLinkChange;
      expect(NOTIFICATION_POLICY[type]).toMatchObject({
        canDisable,
        inInbox: true,
        countsTowardBadge: true,
        defaultEnabled: true,
      });
      expect(isNotificationEnabled([], "user", type)).toBe(true);
      expect(
        isNotificationEnabled(
          [{ userId: "user", type, scopeId: null, enabled: false }],
          "user",
          type
        )
      ).toBe(!canDisable);
    });
  }
  it("uses project preference over user preference", () => {
    expect(
      isNotificationEnabled(
        [
          {
            userId: "user",
            type: NotificationType.ThreadReply,
            scopeId: null,
            enabled: false,
          },
          {
            userId: "user",
            type: NotificationType.ThreadReply,
            scopeId: "project",
            enabled: true,
          },
        ],
        "user",
        NotificationType.ThreadReply,
        "project"
      )
    ).toBe(true);
  });
});

const base = {
  mentioned: false,
  priorMention: false,
  inThread: true,
  isEdit: false,
  enabled: () => true,
};
describe("comment notification selection", () => {
  it("notifies artifact subscribers about replies in threads they never joined", () => {
    expect(
      selectCommentNotificationType({
        ...base,
        inThread: false,
        level: ArtifactSubscriptionLevel.Subscribed,
      })
    ).toBe(NotificationType.SubscribedArtifactComment);
  });
  it("opt-out suppresses both conversation types but never an existing mention", () => {
    expect(
      selectCommentNotificationType({
        ...base,
        level: ArtifactSubscriptionLevel.MentionsOnly,
      })
    ).toBeNull();
    expect(
      selectCommentNotificationType({
        ...base,
        level: ArtifactSubscriptionLevel.MentionsOnly,
        priorMention: true,
      })
    ).toBe(NotificationType.Mention);
    expect(
      selectCommentNotificationType({
        ...base,
        level: ArtifactSubscriptionLevel.MentionsOnly,
        mentioned: true,
      })
    ).toBe(NotificationType.Mention);
  });
  it("falls back to an enabled thread reply when artifact comments are disabled", () => {
    expect(
      selectCommentNotificationType({
        ...base,
        level: ArtifactSubscriptionLevel.Subscribed,
        enabled: (type) => type !== NotificationType.SubscribedArtifactComment,
      })
    ).toBe(NotificationType.ThreadReply);
  });
  it("an edit only notifies a newly mentioned recipient", () => {
    expect(
      selectCommentNotificationType({
        ...base,
        isEdit: true,
        priorMention: true,
      })
    ).toBeNull();
    expect(
      selectCommentNotificationType({ ...base, isEdit: true, mentioned: true })
    ).toBe(NotificationType.Mention);
  });
});
