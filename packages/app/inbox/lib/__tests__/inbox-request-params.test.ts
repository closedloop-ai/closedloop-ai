import { ArtifactType } from "@repo/api/src/types/artifact";
import { NotificationType } from "@repo/api/src/types/notification";
import { NotificationPreset } from "@repo/api/src/types/notification-api";
import { describe, expect, it } from "vitest";
import {
  myArtifactsQueryString,
  notificationListQueryString,
  notificationUnreadCountQueryString,
} from "../inbox-request-params";

describe("notificationListQueryString", () => {
  it("opts in to every notification type when the reader chose none, since the API otherwise answers with the legacy vocabulary", () => {
    const query = new URLSearchParams(notificationListQueryString({}));
    expect(query.getAll("type")).toEqual(Object.values(NotificationType));
    expect(
      new URLSearchParams(notificationListQueryString({ type: [] })).getAll(
        "type"
      )
    ).toEqual(Object.values(NotificationType));
  });

  it("keeps the reader's chosen types", () => {
    const query = new URLSearchParams(
      notificationListQueryString({
        type: [NotificationType.ArtifactStatusChange],
      })
    );
    expect(query.getAll("type")).toEqual([
      NotificationType.ArtifactStatusChange,
    ]);
  });

  it("omits undefined values and keeps false, which selects a different population", () => {
    const query = new URLSearchParams(
      notificationListQueryString({
        unread: false,
        archived: undefined,
        preset: NotificationPreset.DirectMentions,
      })
    );
    expect(query.get("unread")).toBe("false");
    expect(query.has("archived")).toBe(false);
    expect(query.get("preset")).toBe(NotificationPreset.DirectMentions);
  });

  it("carries the cursor without dropping the filters", () => {
    const query = new URLSearchParams(
      notificationListQueryString(
        { bookmarked: true, artifactType: [ArtifactType.Branch] },
        { cursor: "c1" }
      )
    );
    expect(query.get("cursor")).toBe("c1");
    expect(query.get("bookmarked")).toBe("true");
    expect(query.get("artifactType")).toBe(ArtifactType.Branch);
  });

  it("repeats a facet's key once per chosen value, which is how the route reads a list", () => {
    const query = new URLSearchParams(
      notificationListQueryString({
        artifactType: [ArtifactType.Branch, ArtifactType.Session],
        category: [],
      })
    );
    expect(query.getAll("artifactType")).toEqual([
      ArtifactType.Branch,
      ArtifactType.Session,
    ]);
    expect(query.has("category")).toBe(false);
  });
});

describe("notificationUnreadCountQueryString", () => {
  it("counts every notification type toward the badge", () => {
    expect(
      new URLSearchParams(notificationUnreadCountQueryString()).getAll("type")
    ).toEqual(Object.values(NotificationType));
  });
});

describe("myArtifactsQueryString", () => {
  it("repeats status once per selected value, which is how the route reads a list", () => {
    const query = new URLSearchParams(
      myArtifactsQueryString({ status: ["Draft", "OPEN"] })
    );
    expect(query.getAll("status")).toEqual(["Draft", "OPEN"]);
  });

  it("sends no status key when none is selected", () => {
    expect(myArtifactsQueryString({ status: [] })).toBe("");
    expect(myArtifactsQueryString({})).toBe("");
  });

  it("sends only the My Artifacts filters it was given", () => {
    const query = new URLSearchParams(
      myArtifactsQueryString(
        { artifactType: ArtifactType.Session },
        { cursor: "x" }
      )
    );
    expect([...query.keys()].sort()).toEqual(["artifactType", "cursor"]);
  });
});
