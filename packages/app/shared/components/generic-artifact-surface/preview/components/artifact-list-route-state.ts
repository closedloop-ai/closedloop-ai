"use client";

import { TableDatePreset } from "@repo/design-system/components/ui/filter-popover";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { z } from "zod";
import { TABLE_GROUP_SPLIT_LINK } from "../../../../lib/table-group-split-link";
import { TABLE_GROUP_EMPTY_PARAM } from "../../../../lib/table-group-view-params";
import { facetListField } from "../../../../remembered-view/facet-list-field";
import {
  enumField,
  scalarField,
} from "../../../../remembered-view/field-kinds";
import { paramCodec } from "../../../../remembered-view/param-codec";
import {
  collapsedGroupsField,
  groupingField,
  groupingUnit,
} from "../../../../remembered-view/remembered-grouping";
import type { RememberedUnit } from "../../../../remembered-view/remembered-view-declaration";
import {
  type RememberedField,
  type RememberedValues,
  rememberedField,
} from "../../../../remembered-view/remembered-view-field";
import { LIST_RANGE_PARAM } from "../../../../remembered-view/remembered-view-policy";
import { genericArtifactStatusRouteKey } from "../../generic-artifact-status";
import { isArtifactKind } from "../fixtures";
import { isArtifactDateRange } from "./artifact-date-dimension";
import type {
  ArtifactFilters,
  ArtifactGroupOrder,
  ArtifactListLayout,
  CustomFieldFilter,
} from "./artifact-list-model";
import type { ArtifactListRememberedFields } from "./artifact-list-remembered-view";

export type ArtifactListFilters = Omit<ArtifactFilters, "hideCompleted">;

type CustomFieldFilters = Record<string, CustomFieldFilter>;

export const ARTIFACT_LIST_DEFAULT_FILTERS: ArtifactListFilters = {
  favoritesOnly: false,
  kinds: [],
  mineOnly: false,
  owners: [],
  statuses: [],
  tags: [],
  updatedPreset: null,
};

const LAYOUTS: readonly ArtifactListLayout[] = ["list", "board"];
const FILTERS_UNIT = "filters";

const OFFERED_STATUSES = {
  has: (status: string) => genericArtifactStatusRouteKey(status) === status,
};
const OFFERED_KINDS = { has: isArtifactKind };

const filtersField = facetListField<ArtifactListFilters>({
  closed: { kinds: OFFERED_KINDS, statuses: OFFERED_STATUSES },
  default: ARTIFACT_LIST_DEFAULT_FILTERS,
  facets: ["owners", "statuses", "kinds", "tags"],
  isActive: (filters) =>
    filters.mineOnly ||
    filters.favoritesOnly ||
    filters.updatedPreset !== null ||
    [filters.owners, filters.statuses, filters.kinds, filters.tags].some(
      (values) => values.length > 0
    ),
  rosters: ["owners", "tags"],
  scalars: (read, into) => {
    into.mineOnly = read("mineOnly") === true;
    into.favoritesOnly = read("favoritesOnly") === true;
    into.updatedPreset = datePreset(read("updatedPreset"));
  },
  unit: FILTERS_UNIT,
});

function customFiltersField(): RememberedField<CustomFieldFilters> {
  return rememberedField<CustomFieldFilters>({
    default: {},
    optionsMenu: false,
    parse: (raw) => {
      const record = RECORD.safeParse(raw);
      return record.success ? validFilters(record.data) : undefined;
    },
    unit: FILTERS_UNIT,
  });
}

export function artifactListRestingGrouping(
  groupBy: string
): TableGroupingState {
  return {
    primary: {
      ...EMPTY_TABLE_GROUPING.primary,
      fieldId: groupBy === "none" ? null : groupBy,
      showEmptyGroups: true,
    },
    secondary: { ...EMPTY_TABLE_GROUPING.secondary, showEmptyGroups: true },
  };
}

export function artifactListRouteFields(resting: TableGroupingState) {
  return {
    activeSavedViewId: scalarField<string>("string", {
      default: "default",
      unit: "view",
    }),
    collapsedGroups: collapsedGroupsField(),
    customFieldFilters: customFiltersField(),
    extensionFilters: customFiltersField(),
    filters: filtersField,
    grouping: groupingField({
      default: resting,
      isGroupableField: anyGroupField,
    }),
    layout: enumField<ArtifactListLayout>(LAYOUTS, {
      default: "list",
      unit: "layout",
    }),
  } as const;
}

type Fields = ArtifactListRememberedFields;
type Values = RememberedValues<Fields>;
type Units = Readonly<Record<string, RememberedUnit<Fields>>>;

const FILTER_PARAMS = [
  "mine",
  "favorites",
  "owners",
  "statuses",
  "kinds",
  "tags",
  "updated",
  "customFieldFilters",
  "extensionFilters",
] as const;

type Params = Pick<URLSearchParams, "get" | "getAll">;

const FILTERS_LINK: RememberedUnit<Fields> = {
  url: {
    params: FILTER_PARAMS,
    read: (params) =>
      FILTER_PARAMS.some((name) => params.get(name) !== null)
        ? ({
            customFieldFilters: linkedFilters(params, "customFieldFilters"),
            extensionFilters: linkedFilters(params, "extensionFilters"),
            filters: {
              favoritesOnly: params.get("favorites") === "true",
              kinds: linkedList(params, "kinds").filter(isArtifactKind),
              mineOnly: params.get("mine") === "true",
              owners: linkedList(params, "owners"),
              statuses: linkedList(params, "statuses").flatMap(
                (status) => genericArtifactStatusRouteKey(status) ?? []
              ),
              tags: linkedList(params, "tags"),
              updatedPreset: datePreset(params.get("updated")),
            },
          } satisfies Partial<Values>)
        : undefined,
    write: (params, { customFieldFilters, extensionFilters, filters }) => {
      setParam(params, "mine", filters.mineOnly ? "true" : "");
      setParam(params, "favorites", filters.favoritesOnly ? "true" : "");
      setParam(params, "owners", filters.owners.join(","));
      setParam(params, "statuses", filters.statuses.join(","));
      setParam(params, "kinds", filters.kinds.join(","));
      setParam(params, "tags", filters.tags.join(","));
      setParam(params, "updated", filters.updatedPreset ?? "");
      setParam(params, "customFieldFilters", recordParam(customFieldFilters));
      setParam(params, "extensionFilters", recordParam(extensionFilters));
    },
  },
};

export function artifactListRouteUnits(resting: TableGroupingState): Units {
  return {
    [FILTERS_UNIT]: FILTERS_LINK,
    grouping: groupingUnit<Fields>({
      default: resting,
      grammar: TABLE_GROUP_SPLIT_LINK,
      isGroupableField: anyGroupField,
    }),
    layout: {
      url: paramCodec<Fields, "layout">("layout", "layout", {
        read: (raw) => LAYOUTS.find((layout) => layout === raw),
        write: (layout) => (layout === "board" ? layout : undefined),
      }),
    },
    view: {
      url: paramCodec<Fields, "activeSavedViewId">(
        "activeSavedViewId",
        "view",
        {
          read: (raw) => raw || undefined,
          write: (id) => (id === "default" ? undefined : id),
        }
      ),
    },
  };
}

export const ARTIFACT_LIST_RANGE_UNIT: Units = {
  dateRange: {
    url: paramCodec<Fields, "dateRange">("dateRange", LIST_RANGE_PARAM, {
      read: (raw) => (isArtifactDateRange(raw) ? raw : undefined),
      write: (range) => range ?? undefined,
    }),
  },
};

export const OWNED_ROUTE_PARAM_KEYS = [
  ...FILTER_PARAMS,
  ...TABLE_GROUP_SPLIT_LINK.params,
  TABLE_GROUP_EMPTY_PARAM,
  "columns",
  "direction",
  "hideCompleted",
  "layout",
  "metrics",
  "range",
  "sort",
  "sortBy",
  "sortDir",
  "view",
] as const;

export function artifactRouteGrouping(
  primary: string,
  secondary: string,
  primaryOrder: ArtifactGroupOrder,
  secondaryOrder: ArtifactGroupOrder
): TableGroupingState {
  return {
    primary: {
      fieldId: primary === "none" ? null : primary,
      order: primaryOrder,
      showEmptyGroups: false,
    },
    secondary: {
      fieldId: secondary === "none" ? null : secondary,
      order: secondaryOrder,
      showEmptyGroups: false,
    },
  };
}

function anyGroupField(): boolean {
  return true;
}

function setParam(params: URLSearchParams, name: string, value: string) {
  if (value === "") {
    params.delete(name);
  } else {
    params.set(name, value);
  }
}

function recordParam(record: CustomFieldFilters): string {
  return Object.keys(record).length > 0 ? JSON.stringify(record) : "";
}

function linkedList(params: Params, name: string): string[] {
  return (params.get(name) ?? "").split(",").filter(Boolean);
}

function linkedFilters(params: Params, name: string): CustomFieldFilters {
  try {
    const record = RECORD.safeParse(JSON.parse(params.get(name) ?? "{}"));
    return record.success ? validFilters(record.data) : {};
  } catch {
    return {};
  }
}

function validFilters(record: Record<string, unknown>): CustomFieldFilters {
  return Object.fromEntries(
    Object.entries(record).flatMap(([id, filter]) => {
      const parsed = CUSTOM_FIELD_FILTER.safeParse(filter);
      return parsed.success ? [[id, parsed.data]] : [];
    })
  );
}

function datePreset(raw: unknown): TableDatePreset | null {
  return (
    Object.values(TableDatePreset).find((preset) => preset === raw) ?? null
  );
}

const RECORD = z.record(z.string(), z.unknown());
const CUSTOM_FIELD_FILTER = z
  .object({
    max: z.number().finite().optional(),
    min: z.number().finite().optional(),
    selectedValues: z.array(z.string()).optional(),
  } satisfies Record<keyof CustomFieldFilter, z.ZodTypeAny>)
  .strict();
