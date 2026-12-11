import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  NotificationCategory,
  NotificationType,
} from "@repo/api/src/types/notification";
import { NOTIFICATION_FACET_MAX_VALUES } from "@repo/api/src/types/notification-api";
import { describe, expect, it } from "vitest";
import { knownIds, menuFilters, toggled } from "../inbox-menu-filters";

const OFFERED = {
  category: Object.values(NotificationCategory),
  type: Object.values(NotificationType),
  artifactType: Object.values(ArtifactType),
};
const NOTHING = {
  category: [],
  type: [],
  artifactType: [],
  from: [],
  projectId: [],
};

describe("menuFilters", () => {
  it("leaves a facet with nothing chosen out of the request", () => {
    expect(menuFilters(NOTHING, OFFERED)).toEqual({});
  });

  it("keeps every chosen value of a facet, so they stack", () => {
    expect(
      menuFilters(
        {
          ...NOTHING,
          type: [NotificationType.Mention, NotificationType.ThreadReply],
          from: ["u1", "u2"],
          projectId: ["p1"],
        },
        OFFERED
      )
    ).toEqual({
      type: [NotificationType.Mention, NotificationType.ThreadReply],
      from: ["u1", "u2"],
      projectId: ["p1"],
    });
  });

  it("drops a stored value this build no longer offers, and the facet when none is left", () => {
    expect(
      menuFilters(
        { ...NOTHING, category: ["retired"], artifactType: ["retired"] },
        OFFERED
      )
    ).toEqual({});
  });
});

describe("toggled", () => {
  it("adds a value that is not in the list and removes one that is", () => {
    expect(toggled(["a"], "b")).toEqual(["a", "b"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("knownIds", () => {
  it("drops a remembered id the menu no longer offers", () => {
    expect(knownIds(["gone", "p1"], ["p1", "p2"])).toEqual(["p1"]);
  });

  it("keeps every id while the offered ids are still loading", () => {
    expect(knownIds(["p2", "p1"], undefined)).toEqual(["p1", "p2"]);
  });

  it("is one request however the same choice was made", () => {
    expect(knownIds(["b", "a"], ["a", "b"])).toEqual(
      knownIds(["a", "b"], ["a", "b"])
    );
  });
});

describe("the most values a facet takes", () => {
  const many = Array.from(
    { length: NOTIFICATION_FACET_MAX_VALUES },
    (_, index) => `id-${index}`
  );

  it("does not add a value past the cap, which every list request would refuse", () => {
    expect(toggled(many, "one-more")).toEqual(many);
  });

  it("still removes a value from a full list", () => {
    expect(toggled(many, "id-0")).toHaveLength(
      NOTIFICATION_FACET_MAX_VALUES - 1
    );
  });

  it("sends no more than the cap, however many were remembered", () => {
    const stored = [...many, "extra-1", "extra-2"];

    expect(knownIds(stored, undefined)).toHaveLength(
      NOTIFICATION_FACET_MAX_VALUES
    );
  });
});
