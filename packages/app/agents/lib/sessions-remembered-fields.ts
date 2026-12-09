import {
  SESSION_CHANGE_PRESENCE_OPTIONS,
  SESSION_COST_FILTER_OPTIONS,
  SESSION_PR_ASSOCIATION_OPTIONS,
} from "@repo/api/src/agent-session-filters";
import { SESSION_AUTONOMY_TIER_FILTER_OPTIONS } from "@repo/api/src/session-autonomy-tiers";
import { z } from "zod";
import {
  facetListField,
  type ListKey,
  rosterCoverage,
  rosterMember,
} from "../../shared/remembered-view/facet-list-field";
import {
  enumField,
  idListField,
} from "../../shared/remembered-view/field-kinds";
import {
  collapsedGroupsField,
  groupingField,
} from "../../shared/remembered-view/remembered-grouping";
import { rememberedField } from "../../shared/remembered-view/remembered-view-field";
import type { SessionsCustomFieldFilter } from "../components/sessions/sessions-list-custom-fields";
import { isSessionsCustomFieldColumnId } from "../components/sessions/sessions-list-view-state";
import { SESSIONS_CUSTOM_FIELD_FILTER_SCHEMA } from "../components/sessions/sessions-list-view-state-serialization";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  hasActiveSessionFacet,
  type SessionFacetFilters,
} from "./session-filter-adapter";
import { SessionGroupBy } from "./session-grouping";
import { SESSION_STATUS_FILTER_OPTIONS } from "./session-status-filters";
import { SESSIONS_COLUMN_SPECS } from "./sessions-table-columns";

export type SessionsRememberedCustomFieldFilters = readonly (readonly [
  string,
  SessionsCustomFieldFilter,
])[];

export const SessionsRosterFacet = {
  Owners: "userIds",
  Projects: "projectIds",
} as const satisfies Record<string, ListKey<SessionFacetFilters>>;
export type SessionsRosterFacet =
  (typeof SessionsRosterFacet)[keyof typeof SessionsRosterFacet];

export function isSessionsGroupableFieldId(fieldId: string | null): boolean {
  return (
    fieldId === null ||
    GROUPABLE_FIELD_IDS.has(fieldId) ||
    isSessionsCustomFieldColumnId(fieldId)
  );
}

const GROUPABLE_FIELD_IDS: ReadonlySet<string> = new Set(
  SESSIONS_COLUMN_SPECS.map((spec) => spec.id)
);

export const SESSIONS_REMEMBERED_FIELDS = {
  collapsedGroups: collapsedGroupsField(),
  customFieldFilters: rememberedField<SessionsRememberedCustomFieldFilters>({
    default: [],
    optionsMenu: false,
    parse: parseCustomFieldFilters,
  }),
  facetFilters: facetListField<SessionFacetFilters>({
    closed: {
      autonomyTiers: new Set(
        SESSION_AUTONOMY_TIER_FILTER_OPTIONS.map(({ value }) => value)
      ),
      changePresence: new Set(
        SESSION_CHANGE_PRESENCE_OPTIONS.map(({ id }) => id)
      ),
      costBuckets: new Set(SESSION_COST_FILTER_OPTIONS.map(({ id }) => id)),
      prAssociation: new Set(
        SESSION_PR_ASSOCIATION_OPTIONS.map(({ id }) => id)
      ),
      statuses: new Set(
        SESSION_STATUS_FILTER_OPTIONS.map(({ value }) => value)
      ),
    },
    default: DEFAULT_SESSION_FACET_FILTERS,
    facets: Object.keys(
      DEFAULT_SESSION_FACET_FILTERS
    ) as (keyof SessionFacetFilters)[],
    isActive: hasActiveSessionFacet,
    rosters: Object.values(SessionsRosterFacet),
    unit: "filters",
  }),
  groupBy: enumField(Object.values(SessionGroupBy), {
    default: SessionGroupBy.None,
    unit: "grouping",
  }),
  hiddenCustomFieldColumnIds: idListField({
    default: [],
    keep: isSessionsCustomFieldColumnId,
    optionsMenu: true,
  }),
  selectedUserId: rememberedField<string | null>({
    default: null,
    fitUniverse: (userId, members) =>
      userId !== null &&
      members.has(
        rosterCoverage<SessionFacetFilters>(SessionsRosterFacet.Owners)
      ) &&
      !members.has(
        rosterMember<SessionFacetFilters>(SessionsRosterFacet.Owners, userId)
      )
        ? undefined
        : userId,
    optionsMenu: false,
    parse: (raw) =>
      typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined,
    unit: "filters",
  }),
  subGrouping: groupingField({ isGroupableField: isSessionsGroupableFieldId }),
};

export type SessionsRememberedFields = typeof SESSIONS_REMEMBERED_FIELDS;

const UNKNOWN_LIST_SCHEMA = z.array(z.unknown());
const CUSTOM_FIELD_FILTER_ENTRY_SCHEMA = z.tuple([
  z.string().refine(isSessionsCustomFieldColumnId),
  SESSIONS_CUSTOM_FIELD_FILTER_SCHEMA,
]);

function parseCustomFieldFilters(
  raw: unknown
): SessionsRememberedCustomFieldFilters | undefined {
  const list = UNKNOWN_LIST_SCHEMA.safeParse(raw);
  if (!list.success) {
    return;
  }
  const entries: [string, SessionsCustomFieldFilter][] = [];
  for (const entry of list.data) {
    const parsed = CUSTOM_FIELD_FILTER_ENTRY_SCHEMA.safeParse(entry);
    if (parsed.success) {
      entries.push(parsed.data);
    }
  }
  return entries;
}
