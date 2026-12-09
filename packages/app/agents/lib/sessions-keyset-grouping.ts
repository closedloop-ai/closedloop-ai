import {
  CustomFieldEntityType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  LIST_QUERY_CUSTOM_FIELD_PREFIX,
  SessionListField,
} from "@repo/api/src/types/list-query-fields";
import { sessionCustomFieldGroupSource } from "@repo/api/src/types/session-custom-field-grouping";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  isListCustomFieldColumnId,
  LIST_CUSTOM_FIELD_COLUMN_PREFIX,
} from "../../custom-fields/lib/list-custom-field-columns";
import type { TableCollapsedGroups } from "../../shared/lib/table-collapsed-groups";
import type { SessionsGroupableColumnId } from "../components/sessions/sessions-list-group-values";
import type { AgentSessionsKeysetGrouping } from "../data-source/agent-sessions-keyset";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_MODEL_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "./sessions-table-columns";

export type SessionsGroupedView = {
  grouping: TableGroupingState;
  collapsedGroups: TableCollapsedGroups;
};

const SESSIONS_KEYSET_GROUP_FIELDS = {
  [SESSIONS_STATUS_COLUMN_ID]: SessionListField.Status,
  [SESSIONS_OWNER_COLUMN_ID]: SessionListField.User,
  [SESSIONS_HARNESS_COLUMN_ID]: SessionListField.Harness,
  [SESSIONS_MODEL_COLUMN_ID]: SessionListField.Model,
  [SESSIONS_PRIORITY_COLUMN_ID]: SessionListField.Priority,
} as const satisfies Record<SessionsGroupableColumnId, SessionListField>;

const GROUP_FIELD_BY_COLUMN: Readonly<Record<string, SessionListField>> =
  Object.assign(Object.create(null), SESSIONS_KEYSET_GROUP_FIELDS);

export function sessionsKeysetGrouping(
  grouping: TableGroupingState
): AgentSessionsKeysetGrouping | null {
  const primary = grouping.primary.fieldId;
  const groupBy = primary === null ? undefined : serverGroupField(primary);
  if (groupBy === undefined) {
    return null;
  }
  const secondary = grouping.secondary.fieldId;
  if (secondary === null) {
    return { groupBy };
  }
  const secondaryGroupBy = serverGroupField(secondary);
  return secondaryGroupBy === undefined ? null : { groupBy, secondaryGroupBy };
}

function serverGroupField(columnId: string): string | undefined {
  if (typeof columnId === "string" && isListCustomFieldColumnId(columnId)) {
    return `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${columnId.slice(LIST_CUSTOM_FIELD_COLUMN_PREFIX.length)}`;
  }
  return GROUP_FIELD_BY_COLUMN[columnId];
}

export function sessionsGroupingCustomFieldIds(
  grouping: TableGroupingState
): string[] {
  return [grouping.primary.fieldId, grouping.secondary.fieldId].flatMap(
    (columnId) =>
      typeof columnId === "string" && isListCustomFieldColumnId(columnId)
        ? [columnId.slice(LIST_CUSTOM_FIELD_COLUMN_PREFIX.length)]
        : []
  );
}

export function sessionsCustomFieldsServerGroupable(
  fieldIds: readonly string[],
  fields: readonly CustomFieldWithOptions[] | undefined
): boolean | undefined {
  if (fieldIds.length === 0) {
    return true;
  }
  if (fields === undefined) {
    return;
  }
  return fieldIds.every((id) =>
    fields.some(
      (field) =>
        field.id === id &&
        field.entityTypes.includes(CustomFieldEntityType.Session) &&
        sessionCustomFieldGroupSource(field.fieldType) !== undefined
    )
  );
}
