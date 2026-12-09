import { describe, expect, it } from "vitest";
import { ArtifactType } from "./artifact.ts";
import {
  NotificationCategory,
  NotificationDeviceKind,
  NotificationType,
} from "./notification.ts";
import {
  myArtifactsQuerySchema,
  NotificationStateField,
  notificationBulkStateSchema,
  notificationDeviceSchema,
  notificationListQuerySchema,
} from "./notification-api.ts";

const id = "68df578d-c667-7e21-8131-c2dd9071b493";
describe("notification API request contracts", () => {
  it("parses booleans without treating false as truthy", () => {
    expect(
      notificationListQuerySchema.parse({ unread: "false", archived: "true" })
    ).toMatchObject({ unread: false, archived: true, limit: 50 });
  });
  it.each(["maybe", "", "0", 2, null])(
    "rejects malformed booleans",
    (unread) => {
      expect(notificationListQuerySchema.safeParse({ unread }).success).toBe(
        false
      );
    }
  );
  it.each(Object.values(ArtifactType))(
    "accepts the %s artifact type",
    (artifactType) => {
      expect(
        myArtifactsQuerySchema.parse({ artifactType, projectId: id })
      ).toMatchObject({ artifactType, projectId: id });
    }
  );
  it("reads one value of a facet, as an older client sends it, as a list of one", () => {
    expect(
      notificationListQuerySchema.parse({
        category: NotificationCategory.Direct,
        type: NotificationType.Mention,
        from: id,
        projectId: id,
        artifactType: ArtifactType.Branch,
      })
    ).toMatchObject({
      category: [NotificationCategory.Direct],
      type: [NotificationType.Mention],
      from: [id],
      projectId: [id],
      artifactType: [ArtifactType.Branch],
    });
  });
  it("reads a repeated facet key as every value chosen", () => {
    expect(
      notificationListQuerySchema.parse({
        type: [NotificationType.Mention, NotificationType.ThreadReply],
        artifactType: [ArtifactType.Branch, ArtifactType.Session],
      })
    ).toMatchObject({
      type: [NotificationType.Mention, NotificationType.ThreadReply],
      artifactType: [ArtifactType.Branch, ArtifactType.Session],
    });
  });
  it.each([
    { type: "not-a-type" },
    { type: [NotificationType.Mention, "not-a-type"] },
    { type: [] },
    { from: ["not-a-uuid"] },
  ])("rejects a facet with a value it does not offer, or none: %j", (query) => {
    expect(notificationListQuerySchema.safeParse(query).success).toBe(false);
  });
  it("accepts one or repeated exact-status filters", () => {
    expect(myArtifactsQuerySchema.parse({ status: "active" }).status).toEqual([
      "active",
    ]);
    expect(
      myArtifactsQuerySchema.parse({ status: ["active", "waiting"] }).status
    ).toEqual(["active", "waiting"]);
  });
  it("accepts exactly one bulk target", () => {
    const state = { field: NotificationStateField.Read, value: true };
    expect(
      notificationBulkStateSchema.safeParse({ ...state, target: { ids: [id] } })
        .success
    ).toBe(true);
    expect(
      notificationBulkStateSchema.safeParse({
        ...state,
        target: { all: true, filters: {} },
      }).success
    ).toBe(true);
    for (const target of [
      {},
      { ids: [] },
      { ids: [id], all: true, filters: {} },
    ]) {
      expect(
        notificationBulkStateSchema.safeParse({ ...state, target }).success
      ).toBe(false);
    }
  });
  it("requires complete device credentials and a secure push endpoint", () => {
    expect(
      notificationDeviceSchema.safeParse({
        id,
        kind: NotificationDeviceKind.WebPush,
        endpoint: "http://example.test/push",
        keys: { p256dh: "key", auth: "auth" },
      }).success
    ).toBe(false);
    expect(
      notificationDeviceSchema.safeParse({
        id,
        kind: NotificationDeviceKind.WebPush,
        endpoint: "https://example.test/push",
        keys: { p256dh: "key", auth: "auth" },
      }).success
    ).toBe(true);
    expect(
      notificationDeviceSchema.safeParse({
        id,
        kind: NotificationDeviceKind.Desktop,
        token: "device",
        platform: "darwin",
      }).success
    ).toBe(true);
  });
});
