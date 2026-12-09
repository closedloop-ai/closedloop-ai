import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import { WEB_SHELL_ROUTE_HREFS } from "../../shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "../../shared/lib/shell-navigation-contract";
import type { TableCollapsedGroups } from "../../shared/lib/table-collapsed-groups";
import { groupingUnit } from "../../shared/remembered-view/remembered-grouping";
import { defineRememberedView } from "../../shared/remembered-view/remembered-view-declaration";
import type { RememberedValues } from "../../shared/remembered-view/remembered-view-field";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  isSessionsCustomFieldColumnId,
} from "../components/sessions/sessions-list-view-state";
import { SESSION_FACET_FILTER_PARAMS } from "./session-facet-filter-params";
import {
  parseSessionFacetFilterParams,
  writeSessionFacetFilterParams,
} from "./session-filter-adapter";
import { SessionGroupBy } from "./session-grouping";
import { SESSIONS_SELECTED_USER_PARAM } from "./session-url-scope-params";
import {
  reconcileSessionsGrouping,
  type SessionsHostLocalView,
} from "./sessions-list-view-adapter";
import {
  isSessionsGroupableFieldId,
  SESSIONS_REMEMBERED_FIELDS,
  type SessionsRememberedFields,
} from "./sessions-remembered-fields";

type SessionsRememberedValues = RememberedValues<SessionsRememberedFields>;

export const SESSIONS_REMEMBERED_VIEW = defineRememberedView({
  fields: SESSIONS_REMEMBERED_FIELDS,
  id: "sessions",
  keyPrefix: "sessions:saved-view:",
  route: WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Sessions],
  units: {
    filters: {
      url: {
        params: [
          ...Object.values(SESSION_FACET_FILTER_PARAMS),
          SESSIONS_SELECTED_USER_PARAM,
        ],
        read: (params) => ({
          facetFilters: parseSessionFacetFilterParams(params),
          selectedUserId: params.get(SESSIONS_SELECTED_USER_PARAM) || null,
        }),
        write: (params, values) => {
          writeSessionFacetFilterParams(params, values.facetFilters);
          if (values.selectedUserId === null) {
            params.delete(SESSIONS_SELECTED_USER_PARAM);
          } else {
            params.set(SESSIONS_SELECTED_USER_PARAM, values.selectedUserId);
          }
        },
      },
    },
    grouping: groupingUnit<SessionsRememberedFields>({
      fromLink: (grouping) => {
        const groupBy = linkedSessionGroupBy(grouping);
        return groupBy === undefined
          ? undefined
          : { groupBy, subGrouping: grouping };
      },
      isGroupableField: isSessionsGroupableFieldId,
      toGrouping: sessionsRememberedGrouping,
    }),
  },
});

export function sessionsRememberedGrouping(
  values: Pick<SessionsRememberedValues, "groupBy" | "subGrouping">
): TableGroupingState {
  return reconcileSessionsGrouping(values.groupBy, values.subGrouping);
}

export function toSessionsRememberedLocalView(
  values: Pick<
    SessionsRememberedValues,
    "customFieldFilters" | "hiddenCustomFieldColumnIds" | "subGrouping"
  >
): SessionsHostLocalView {
  return {
    customFieldFilters:
      values.customFieldFilters.length === 0
        ? EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS
        : new Map(values.customFieldFilters),
    grouping: values.subGrouping,
    hiddenCustomFieldColumnIds: new Set(values.hiddenCustomFieldColumnIds),
  };
}

export type SessionsViewMemory = {
  readonly collapsedGroups: TableCollapsedGroups;
  readonly localView: SessionsHostLocalView;
  readonly setCollapsedGroups: (next: TableCollapsedGroups) => void;
  readonly setLocalView: (next: SessionsHostLocalView) => void;
};

export type SessionsGroupLinkMemory = Pick<
  SessionsViewMemory,
  "collapsedGroups" | "setCollapsedGroups"
>;

function linkedSessionGroupBy(
  grouping: TableGroupingState
): SessionGroupBy | undefined {
  const primary = grouping.primary.fieldId ?? SessionGroupBy.None;
  if (isSessionsCustomFieldColumnId(primary)) {
    return SessionGroupBy.None;
  }
  return Object.values(SessionGroupBy).find(
    (dimension) => dimension === primary
  );
}
