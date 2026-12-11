// @vitest-environment jsdom

import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "@repo/api/src/types/artifact-status";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { documentsKeysetQuery } from "@repo/app/documents/lib/documents-keyset-query";
import {
  TABLE_COLLAPSED_GROUP_PARAM,
  tableGroupingAxisKey,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { TableGroupOrder } from "@repo/design-system/components/ui/table-toolbar-model";
import { buildSubgroupKey } from "@repo/design-system/lib/grid-table-v2-rows";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import {
  GenericArtifactStatus,
  genericArtifactStatusRouteKey,
} from "../../../generic-artifact-status";
import { ArtifactKind } from "../../fixtures";
import { ARTIFACT_LIST_DOCUMENTS_VIEW } from "../artifact-list-remembered-view";
import {
  ARTIFACT_LIST_DEFAULT_FILTERS,
  artifactRouteGrouping,
} from "../artifact-list-route-state";
import { useArtifactListShellState } from "../artifact-list-shell-state";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { success: vi.fn() },
}));

const LINKS = ARTIFACT_LIST_DOCUMENTS_VIEW.units ?? {};

function readLink(unit: string, search: string) {
  return LINKS[unit]?.url?.read(new URLSearchParams(search));
}

function linkedFilters(search: string) {
  return readLink("filters", search)?.filters;
}

beforeEach(() => {
  globalThis.window.history.replaceState({}, "", "/p/generic-artifact");
  globalThis.localStorage.clear();
});

describe("the artifact list's filter link", () => {
  it("drops a retired status a saved URL still carries", () => {
    expect(linkedFilters("statuses=Needs%20you")?.statuses).toEqual([]);
  });

  it("restores a live status untouched", () => {
    expect(linkedFilters("statuses=in_review,issue.triage")?.statuses).toEqual([
      ARTIFACT_STATUS_ROOT.InReview,
      ARTIFACT_STATUS_DETAIL.IssueTriage,
    ]);
  });

  it("restores old fixture-word status bookmarks as exact legacy keys", () => {
    expect(linkedFilters("statuses=Active,In%20review")?.statuses).toEqual([
      genericArtifactStatusRouteKey(GenericArtifactStatus.Active),
      genericArtifactStatusRouteKey(GenericArtifactStatus.InReview),
    ]);
  });

  it("applies the same guard to kinds", () => {
    expect(linkedFilters("kinds=Epic,Issue")?.kinds).toEqual([
      ArtifactKind.Issue,
    ]);
  });

  it("leaves hide-completed to its own link (PLN-2273 AC-12.2)", () => {
    expect(linkedFilters("hideCompleted=true")).toBeUndefined();
  });

  it.each([
    ["null"],
    ["[]"],
    ["42"],
    ['{"broken":{"selectedValues":"not-an-array"}}'],
    ['{"broken":{"min":"not-a-number"}}'],
  ])("drops malformed custom and extension filter records: %s", (value) => {
    const encoded = encodeURIComponent(value);
    const linked = readLink(
      "filters",
      `customFieldFilters=${encoded}&extensionFilters=${encoded}`
    );

    expect(linked?.customFieldFilters).toEqual({});
    expect(linked?.extensionFilters).toEqual({});
  });

  it("keeps valid members while dropping malformed siblings", () => {
    const value = encodeURIComponent(
      JSON.stringify({
        invalid: { selectedValues: "nope" },
        valid: { max: 9, min: 1, selectedValues: ["ready"] },
      })
    );

    expect(
      readLink("filters", `customFieldFilters=${value}`)?.customFieldFilters
    ).toEqual({ valid: { max: 9, min: 1, selectedValues: ["ready"] } });
  });

  it("restores a saved Enum label and sends its option id to the keyset route", () => {
    const fieldId = "00000000-0000-4000-8000-000000000001";
    const optionId = "00000000-0000-4000-8000-000000000002";
    const columnId = documentCustomFieldColumnId(fieldId);
    const value = encodeURIComponent(
      JSON.stringify({ [columnId]: { selectedValues: ["High"] } })
    );
    const query = documentsKeysetQuery(
      {
        filters: ARTIFACT_LIST_DEFAULT_FILTERS,
        extensionFilters:
          readLink("filters", `extensionFilters=${value}`)?.extensionFilters ??
          {},
        customFieldTypes: { [columnId]: CustomFieldType.Enum },
        customFieldOptions: {
          [columnId]: [{ id: optionId, name: "High" }],
        },
        groupBy: "none",
        secondaryGroupBy: "none",
        sortBy: null,
        sortDir: "asc",
        currentUserId: "",
        facetFields: [],
        collapsedGroups: {},
        showEmptyGroups: true,
        showEmptySubgroups: true,
        groupOrder: "custom",
        secondaryGroupOrder: "asc",
        layout: "list",
      },
      new Date("2026-10-29T18:00:00.000Z")
    );
    expect(query.expression.filters?.[0]).toMatchObject({
      field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${fieldId}`,
      values: [optionId],
    });
    expect(query.unresolved).toBeUndefined();
  });
});

const STATUS_THEN_OWNER_AXIS =
  tableGroupingAxisKey(
    artifactRouteGrouping("status", "owner", "custom", "asc")
  ) ?? "";
const STATUS_AXIS =
  tableGroupingAxisKey(
    artifactRouteGrouping("status", "none", "custom", "asc")
  ) ?? "";
const DRAFT_ALEX = buildSubgroupKey("Draft", "Alex");

describe("the artifact list's grouping link", () => {
  it("restores a linked nested band under the linked axis", () => {
    expect(
      readLink(
        "grouping",
        `group=status&subgroup=owner&${TABLE_COLLAPSED_GROUP_PARAM}=${encodeURIComponent(DRAFT_ALEX)}`
      )?.collapsedGroups
    ).toEqual({ [STATUS_THEN_OWNER_AXIS]: [DRAFT_ALEX] });
  });

  it("opens every band for an old link that carries no collapse", () => {
    expect(
      readLink("grouping", "group=status&subgroup=owner")?.collapsedGroups
    ).toEqual({});
  });

  it("writes the active axis's bands as repeated values beside unrelated params", () => {
    const params = new URLSearchParams("ref=shared-link");
    LINKS.grouping?.url?.write(params, {
      ...ARTIFACT_LIST_DOCUMENTS_VIEW.defaults,
      collapsedGroups: {
        [STATUS_AXIS]: ["In review"],
        [STATUS_THEN_OWNER_AXIS]: [DRAFT_ALEX, buildSubgroupKey("Done", "Sam")],
      },
      grouping: artifactRouteGrouping("status", "owner", "custom", "asc"),
    });

    expect(params.getAll(TABLE_COLLAPSED_GROUP_PARAM)).toEqual([
      DRAFT_ALEX,
      buildSubgroupKey("Done", "Sam"),
    ]);
    expect(params.get("group")).toBe("status");
    expect(params.get("subgroup")).toBe("owner");
    expect(params.get("ref")).toBe("shared-link");
  });

  it("writes no collapse for an axis the list is not grouped by", () => {
    const params = new URLSearchParams();
    LINKS.grouping?.url?.write(params, {
      ...ARTIFACT_LIST_DOCUMENTS_VIEW.defaults,
      collapsedGroups: { [STATUS_THEN_OWNER_AXIS]: [DRAFT_ALEX] },
      grouping: artifactRouteGrouping("status", "none", "custom", "asc"),
    });

    expect(params.has(TABLE_COLLAPSED_GROUP_PARAM)).toBe(false);
  });
});

describe("the artifact list's grouping default", () => {
  it("keeps the configured default when the URL carries no group", () => {
    expect(shellAt("", "status").result.current.groupBy).toBe("status");
  });

  it("ungroups only when the URL says so explicitly", () => {
    expect(shellAt("?group=none", "status").result.current.groupBy).toBe(
      "none"
    );
  });

  it("serializes an explicit ungroup away from a non-none default", () => {
    const { result } = shellAt("", "status");
    act(() => result.current.setGroupBy("none"));

    expect(result.current.groupBy).toBe("none");
    expect(pageParam("group")).toBe("none");
  });

  it("leaves the grouping out of the link once the Default view is applied", () => {
    const { result } = shellAt("", "none");
    act(() => result.current.setGroupBy("status"));
    expect(pageParam("group")).toBe("status");

    act(() => result.current.applySavedView("default"));

    expect(result.current.groupBy).toBe("none");
    expect(pageParam("group")).toBeNull();
  });
});

describe("the artifact list's date dimension", () => {
  it("leaves an inbound range untouched on a surface with no dimension", () => {
    shellAt("?range=7d", "none", false);

    expect(pageParam("range")).toBe("7d");
  });

  it("serializes a chosen range on a surface that has the dimension", () => {
    const { result } = shellAt("", "none");
    act(() => {
      if (result.current.dateDimension.present) {
        result.current.dateDimension.setRange("7d");
      }
    });

    expect(pageParam("range")).toBe("7d");
  });

  it("writes no range on a surface with no dimension", () => {
    const { result } = shellAt("", "none", false);
    act(() => result.current.setGroupBy("owner"));

    expect(pageParam("group")).toBe("owner");
    expect(pageParam("range")).toBeNull();
  });
});

describe("artifactRouteGrouping", () => {
  it("maps the shell's none sentinel to an ungrouped level", () => {
    expect(artifactRouteGrouping("status", "none", "desc", "asc")).toEqual({
      primary: {
        fieldId: "status",
        order: TableGroupOrder.Descending,
        showEmptyGroups: false,
      },
      secondary: {
        fieldId: null,
        order: TableGroupOrder.Ascending,
        showEmptyGroups: false,
      },
    });
    expect(
      artifactRouteGrouping("none", "none", "custom", "asc").primary.fieldId
    ).toBeNull();
  });
});

function shellAt(
  search: string,
  defaultGroupBy: string,
  dateDimensionPresent = true
) {
  globalThis.window.history.replaceState(
    {},
    "",
    `/p/generic-artifact${search}`
  );
  return renderHook(
    () =>
      useArtifactListShellState({
        configuredColumns: [],
        dateDimensionPresent,
        defaultGroupBy,
        summaryMetricDefinitions: [],
      }),
    { wrapper: PageUrlNavigation }
  );
}

function pageParam(name: string): string | null {
  return new URLSearchParams(globalThis.window.location.search).get(name);
}
