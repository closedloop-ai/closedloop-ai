import { NotificationPreset } from "@repo/api/src/types/notification-api";
import { describe, expect, it } from "vitest";
import { InboxQuickFilter, quickFilterScope } from "../inbox-quick-filters";

describe("quickFilterScope", () => {
  it("asks for no narrowing when none is selected", () => {
    expect(quickFilterScope([])).toEqual({});
  });

  it("stacks every selected quick filter into one scope", () => {
    expect(
      quickFilterScope([
        InboxQuickFilter.DirectMentions,
        InboxQuickFilter.Bookmarked,
        InboxQuickFilter.Archived,
      ])
    ).toEqual({
      preset: NotificationPreset.DirectMentions,
      bookmarked: true,
      archived: true,
    });
  });

  it("ignores a value it does not offer", () => {
    expect(quickFilterScope(["retired-pill"])).toEqual({});
  });
});
