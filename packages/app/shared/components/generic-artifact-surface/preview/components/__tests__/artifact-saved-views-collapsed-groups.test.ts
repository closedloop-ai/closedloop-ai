import { MAX_COLLAPSED_GROUP_KEYS_PER_AXIS } from "@repo/app/shared/lib/table-collapsed-groups";
import { describe, expect, it } from "vitest";
import { initialArtifactFilters } from "../artifact-list-model";
import {
  artifactSavedViewRecordSchema,
  buildInitialSavedViews,
  type SavedViewRecord,
} from "../artifact-saved-views";

describe("ISS-13117 saved view collapsedGroups field", () => {
  it("AC-1 keeps the collapsed bands a view was saved with, per axis", () => {
    const parsed = artifactSavedViewRecordSchema.parse(
      storedView({ "owner|": ["u1", "u2"], "status|owner": ["done/u1"] })
    );
    expect(parsed.state.collapsedGroups).toEqual({
      "owner|": ["u1", "u2"],
      "status|owner": ["done/u1"],
    });
  });

  it("AC-5 reads a view saved before the field as stating nothing about collapse", () => {
    const { collapsedGroups: _omitted, ...legacyState } =
      storedView(undefined).state;
    const parsed = artifactSavedViewRecordSchema.parse({
      ...storedView(undefined),
      state: legacyState,
    });
    expect(parsed.state).not.toHaveProperty("collapsedGroups");
    expect(parsed.state.groupBy).toBe("owner");
  });

  it.each([
    ["a string", "corrupt"],
    ["a number", 7],
    ["an array", ["u1"]],
    ["null", null],
  ])(
    "AC-5 opens every band when the field is %s, and keeps the view",
    (_kind, value) => {
      const parsed = artifactSavedViewRecordSchema.safeParse(storedView(value));
      expect(parsed.success).toBe(true);
      expect(parsed.data?.state.collapsedGroups).toEqual({});
      expect(parsed.data?.name).toBe("Owners");
    }
  );

  it("AC-5 drops non-string keys, a non-list axis and duplicates instead of failing", () => {
    const parsed = artifactSavedViewRecordSchema.parse(
      storedView({ "owner|": ["u1", 5, "u1", null, "u2"], "status|": "u3" })
    );
    expect(parsed.state.collapsedGroups).toEqual({ "owner|": ["u1", "u2"] });
  });

  it("AC-5 caps a stored axis at its newest keys", () => {
    const keys = Array.from(
      { length: MAX_COLLAPSED_GROUP_KEYS_PER_AXIS + 2 },
      (_, index) => `u${index}`
    );
    const parsed = artifactSavedViewRecordSchema.parse(
      storedView({ "owner|": keys })
    );
    expect(parsed.state.collapsedGroups?.["owner|"]).toHaveLength(
      MAX_COLLAPSED_GROUP_KEYS_PER_AXIS
    );
    expect(parsed.state.collapsedGroups?.["owner|"]?.at(0)).toBe("u2");
  });

  it("AC-5 built-in views state nothing about collapse, so choosing one leaves the reader's bands", () => {
    const views = buildInitialSavedViews({
      columnIds: ["name"],
      dateDimension: { present: false },
      initialFilters: initialArtifactFilters,
      metricKeys: [],
      statuses: { active: "active", inReview: "review" },
    });
    expect(views.length).toBeGreaterThan(0);
    for (const view of views) {
      expect(view.state).not.toHaveProperty("collapsedGroups");
    }
  });
});

function storedView(collapsedGroups: unknown): {
  state: Record<string, unknown>;
} & Omit<SavedViewRecord, "state"> {
  return {
    id: "personal-1",
    name: "Owners",
    scope: "personal",
    state: {
      collapsedGroups,
      columnIds: ["name", "owner"],
      filters: initialArtifactFilters,
      groupBy: "owner",
      groupOrder: "custom",
      secondaryGroupBy: "none",
      secondaryGroupOrder: "asc",
      showEmptyGroups: true,
      showEmptySubgroups: true,
      layout: "list",
      metricKeys: [],
      sortActive: false,
      sortBy: "name",
      sortDir: "asc",
    },
  };
}
