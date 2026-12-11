import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  createViewStateCodec,
  type SerializedViewState,
  type ViewStateAxisSpecs,
} from "@repo/design-system/lib/view-state-codec";
import { z } from "zod";
import { DATE_RANGES } from "../../../shared/lib/format-utils";
import { TABLE_GROUPING_SCHEMA } from "../../../shared/lib/table-grouping-serialization";
import type { SessionFacetFilters } from "../../lib/session-filter-adapter";
import type {
  SessionsCustomFieldOptionFilter,
  SessionsCustomFieldRangeFilter,
} from "./sessions-list-custom-fields";
import type {
  SessionsListSortField,
  SessionsListViewState,
} from "./sessions-list-view-state";

type SessionsViewStateAxisSpecs = ViewStateAxisSpecs<SessionsListViewState>;

const SESSION_FACET_SCHEMA_SHAPE = {
  autonomyTiers: z.array(z.string()),
  changePresence: z.array(z.string()),
  costBuckets: z.array(z.string()),
  harnesses: z.array(z.string()),
  models: z.array(z.string()),
  prAssociation: z.array(z.string()),
  projectIds: z.array(z.string()),
  repositories: z.array(z.string()),
  statuses: z.array(z.string()),
  userIds: z.array(z.string()),
} satisfies Record<keyof SessionFacetFilters, z.ZodType<string[]>>;

const FACETS_SCHEMA = z.object(SESSION_FACET_SCHEMA_SHAPE).loose();

const CUSTOM_FIELD_OPTION_FILTER_SCHEMA = z
  .object({
    kind: z.literal("options"),
    selectedValues: z.array(z.string()).readonly(),
  } satisfies Record<keyof SessionsCustomFieldOptionFilter, z.ZodTypeAny>)
  .loose();

const CUSTOM_FIELD_RANGE_FILTER_SCHEMA = z
  .object({
    kind: z.literal("range"),
    max: z.number().optional(),
    min: z.number().optional(),
  } satisfies Record<keyof SessionsCustomFieldRangeFilter, z.ZodTypeAny>)
  .loose();

export const SESSIONS_CUSTOM_FIELD_FILTER_SCHEMA = z.discriminatedUnion(
  "kind",
  [CUSTOM_FIELD_OPTION_FILTER_SCHEMA, CUSTOM_FIELD_RANGE_FILTER_SCHEMA]
);

const CUSTOM_FIELD_FILTERS_SCHEMA = z.map(
  z.string(),
  SESSIONS_CUSTOM_FIELD_FILTER_SCHEMA
);

const SORT_DIRECTION_SCHEMA = z.enum([
  "asc",
  "desc",
] as const satisfies readonly SortDirection[]);

const SORT_FIELD_SCHEMA = z.custom<SessionsListSortField>(
  (value) => typeof value === "string"
);

export const SESSIONS_VIEW_STATE_AXES = {
  customFieldFilters: {
    kind: "map",
    required: false,
    schema: CUSTOM_FIELD_FILTERS_SCHEMA,
  },
  dateRange: { kind: "json", required: true, schema: z.enum(DATE_RANGES) },
  facets: { kind: "json", required: true, schema: FACETS_SCHEMA },
  grouping: { kind: "json", required: true, schema: TABLE_GROUPING_SCHEMA },
  hiddenSummaryCardIds: {
    kind: "set",
    required: false,
    schema: z.set(z.string()),
  },
  page: { kind: "json", required: true, schema: z.number().int().min(0) },
  scopeUserId: {
    kind: "json",
    required: true,
    schema: z.string().nullable(),
  },
  search: { kind: "json", required: false, schema: z.string() },
  sortBy: {
    kind: "json",
    required: true,
    schema: SORT_FIELD_SCHEMA.nullable(),
  },
  sortDir: { kind: "json", required: true, schema: SORT_DIRECTION_SCHEMA },
  sorts: {
    kind: "json",
    required: false,
    schema: z
      .array(
        z
          .object({
            direction: SORT_DIRECTION_SCHEMA,
            fieldId: SORT_FIELD_SCHEMA,
          })
          .loose()
      )
      .readonly(),
  },
  visibleColumnIds: { kind: "set", required: true, schema: z.set(z.string()) },
} as const satisfies SessionsViewStateAxisSpecs;

export type SerializedSessionsListViewState = SerializedViewState;

const SESSIONS_VIEW_STATE_CODEC = createViewStateCodec<SessionsListViewState>(
  SESSIONS_VIEW_STATE_AXES
);

export function serializeSessionsListViewState(
  view: SessionsListViewState
): SerializedSessionsListViewState {
  return SESSIONS_VIEW_STATE_CODEC.serialize(view);
}

export function deserializeSessionsListViewState(
  raw: unknown
): SessionsListViewState | null {
  return SESSIONS_VIEW_STATE_CODEC.deserialize(raw);
}
