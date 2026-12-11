import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import { Priority } from "@repo/api/src/types/common";
import {
  DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
  DocumentStatus,
  IssueStatus,
} from "@repo/api/src/types/document";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import {
  DatePreset,
  type TableFilters,
} from "@repo/app/documents/hooks/use-table-filters";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assignedTreeFacetParams } from "../assigned-tree-facet-params";

const NOW = new Date("2026-10-21T12:00:00.000Z");

const NO_FILTERS: TableFilters = {
  assigneeIds: [],
  assignToMe: false,
  date: null,
  favoritesOnly: false,
  hideCompletedItems: false,
  priorities: [],
  statuses: [],
  tagIds: [],
};

function filters(overrides: Partial<TableFilters>): TableFilters {
  return { ...NO_FILTERS, ...overrides };
}

function pinZone(timeZone: string) {
  const originalTz = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = timeZone;
  });

  afterEach(() => {
    if (originalTz === undefined) {
      Reflect.deleteProperty(process.env, "TZ");
    } else {
      process.env.TZ = originalTz;
    }
  });
}

describe("assignedTreeFacetParams", () => {
  pinZone("UTC");

  it("sends nothing when no filter and no window is active", () => {
    const facets = assignedTreeFacetParams(NO_FILTERS, false, NOW);

    expect(facets).toEqual({});
  });

  it("sends every selected stored status", () => {
    const facets = assignedTreeFacetParams(
      filters({ statuses: [IssueStatus.Todo, DocumentStatus.Approved] }),
      false,
      NOW
    );

    expect(facets.status).toEqual([IssueStatus.Todo, DocumentStatus.Approved]);
  });

  it("keeps the render-only Unknown status off the wire", () => {
    const facets = assignedTreeFacetParams(
      filters({
        statuses: [IssueStatus.Todo, DISPLAYED_ARTIFACT_STATUS.Unknown],
      }),
      false,
      NOW
    );

    expect(facets.status).toEqual([IssueStatus.Todo]);
  });

  it("omits the status facet entirely when only Unknown is selected", () => {
    const facets = assignedTreeFacetParams(
      filters({ statuses: [DISPLAYED_ARTIFACT_STATUS.Unknown] }),
      false,
      NOW
    );

    expect(facets.status).toBeUndefined();
  });

  it("sends the unset priority token alongside a real priority", () => {
    const facets = assignedTreeFacetParams(
      filters({ priorities: [PRIORITY_UNSET_VALUE, Priority.High] }),
      false,
      NOW
    );

    expect(facets.priority).toEqual([PRIORITY_UNSET_VALUE, Priority.High]);
  });

  it("sends every selected tag", () => {
    const facets = assignedTreeFacetParams(
      filters({ tagIds: ["tag-a", "tag-b"] }),
      false,
      NOW
    );

    expect(facets.tagId).toEqual(["tag-a", "tag-b"]);
  });

  it("omits both booleans when they are false, since false narrows nothing", () => {
    const facets = assignedTreeFacetParams(
      filters({ favoritesOnly: false, hideCompletedItems: false }),
      false,
      NOW
    );

    expect(facets.favoritesOnly).toBeUndefined();
    expect(facets.hideCompletedItems).toBeUndefined();
  });

  it("sends each boolean independently when set", () => {
    const facets = assignedTreeFacetParams(
      filters({ favoritesOnly: true, hideCompletedItems: false }),
      false,
      NOW
    );

    expect(facets.favoritesOnly).toBe(true);
    expect(facets.hideCompletedItems).toBeUndefined();
  });

  it("resolves a preset to absolute bounds against the given clock", () => {
    const facets = assignedTreeFacetParams(
      filters({
        date: {
          field: ArtifactDateField.CreatedAt,
          preset: DatePreset.Last7d,
        },
      }),
      false,
      NOW
    );

    expect(facets.dateField).toBe(ArtifactDateField.CreatedAt);
    expect(facets.dateFrom?.toISOString()).toBe("2026-10-14T12:00:00.000Z");
    expect(facets.dateTo?.toISOString()).toBe(NOW.toISOString());
  });

  it("sends a custom range verbatim", () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date("2026-02-01T00:00:00.000Z");
    const facets = assignedTreeFacetParams(
      filters({
        date: {
          endDate: to,
          field: ArtifactDateField.UpdatedAt,
          preset: DatePreset.Custom,
          startDate: from,
        },
      }),
      false,
      NOW
    );

    expect(facets.dateFrom).toBe(from);
    expect(facets.dateTo).toBe(to);
  });

  it("sends no window for a half-entered custom range", () => {
    const facets = assignedTreeFacetParams(
      filters({
        date: {
          field: ArtifactDateField.UpdatedAt,
          preset: DatePreset.Custom,
          startDate: new Date("2026-01-01T00:00:00.000Z"),
        },
      }),
      false,
      NOW
    );

    expect(facets.dateField).toBeUndefined();
    expect(facets.dateFrom).toBeUndefined();
    expect(facets.dateTo).toBeUndefined();
  });

  it("maps an active recency window onto the updated-at date facet", () => {
    const facets = assignedTreeFacetParams(NO_FILTERS, true, NOW);

    expect(facets.dateField).toBe(ArtifactDateField.UpdatedAt);
    expect(facets.dateTo?.toISOString()).toBe(NOW.toISOString());
    const spanDays =
      (NOW.getTime() - (facets.dateFrom?.getTime() ?? 0)) / 86_400_000;
    expect(spanDays).toBe(DOCUMENT_LIST_DEFAULT_RECENCY_DAYS);
  });

  it("lets an explicit date filter take precedence over the window", () => {
    const facets = assignedTreeFacetParams(
      filters({
        date: {
          field: ArtifactDateField.CreatedAt,
          preset: DatePreset.Last24h,
        },
      }),
      true,
      NOW
    );

    expect(facets.dateField).toBe(ArtifactDateField.CreatedAt);
    expect(facets.dateFrom?.toISOString()).toBe("2026-10-20T12:00:00.000Z");
  });
  it("sends no window for a custom range whose end precedes its start", () => {
    const facets = assignedTreeFacetParams(
      filters({
        date: {
          endDate: new Date("2026-01-01T00:00:00.000Z"),
          field: ArtifactDateField.UpdatedAt,
          preset: DatePreset.Custom,
          startDate: new Date("2026-02-01T00:00:00.000Z"),
        },
      }),
      false,
      NOW
    );

    expect(facets.dateField).toBeUndefined();
    expect(facets.dateFrom).toBeUndefined();
    expect(facets.dateTo).toBeUndefined();
  });

  it("sends a custom range whose bounds are equal", () => {
    const at = new Date("2026-03-03T09:00:00.000Z");
    const facets = assignedTreeFacetParams(
      filters({
        date: {
          endDate: at,
          field: ArtifactDateField.UpdatedAt,
          preset: DatePreset.Custom,
          startDate: at,
        },
      }),
      false,
      NOW
    );

    expect(facets.dateFrom).toBe(at);
    expect(facets.dateTo).toBe(at);
  });

  it.each([
    [DatePreset.Last24h, "2026-10-20T12:00:00.000Z"],
    [DatePreset.Last7d, "2026-10-14T12:00:00.000Z"],
    [DatePreset.Last30d, "2026-09-21T12:00:00.000Z"],
    [DatePreset.Last3m, "2026-07-21T12:00:00.000Z"],
  ])("resolves %s against the given clock", (preset, expectedFrom) => {
    const facets = assignedTreeFacetParams(
      filters({ date: { field: ArtifactDateField.CreatedAt, preset } }),
      false,
      NOW
    );

    expect(facets.dateFrom?.toISOString()).toBe(expectedFrom);
    expect(facets.dateTo?.toISOString()).toBe(NOW.toISOString());
  });
});
