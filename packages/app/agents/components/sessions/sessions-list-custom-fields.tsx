"use client";

import type {
  CreateCustomFieldInput,
  CustomFieldReferenceSearchResponse,
  CustomFieldReferenceTarget,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  GROUP_EMPTY_VALUE,
  GroupEmptyBand,
  resolveCustomFieldCapabilities,
} from "@repo/api/src/types/custom-field-capabilities";
import { sessionCustomFieldGroupSource } from "@repo/api/src/types/session-custom-field-grouping";
import type { BasicUser } from "@repo/api/src/types/user";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { CustomFieldTableValue } from "@repo/app/custom-fields/components/custom-field-table-cell";
import {
  ListAddFieldDialog,
  ListCustomFieldCell,
} from "@repo/app/custom-fields/components/list-custom-field-controls";
import {
  buildListCustomFieldColumns,
  LIST_CUSTOM_FIELD_WIDTH_PX,
} from "@repo/app/custom-fields/lib/list-custom-field-columns";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import {
  getTableCellPrimitiveStateValue,
  TABLE_CELL_UNAVAILABLE_LABEL,
  TableCellValueState,
} from "@repo/design-system/components/ui/table-cell-primitives";
import type { FilterMenuGroup } from "@repo/design-system/components/ui/table-filters";
import type { SessionsGroupContribution } from "./sessions-list-surface-rows";
import {
  SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX,
  type SessionsCustomFieldColumnId,
} from "./sessions-list-view-state";

export const SESSION_CUSTOM_FIELD_WIDTH_PX = LIST_CUSTOM_FIELD_WIDTH_PX;

export type SessionsCustomFieldsController = {
  fields: readonly CustomFieldWithOptions[];
  valuesBySessionId: ReadonlyMap<string, readonly CustomFieldValueDetail[]>;
  isValueWritable?: (row: SessionTableRow) => boolean;
  onCreateField?: (
    input: CreateCustomFieldInput
  ) => Promise<CustomFieldWithOptions> | CustomFieldWithOptions;
  onAddExistingField?: (fieldId: string) => Promise<void> | void;
  onValueChange?: (
    row: SessionTableRow,
    field: CustomFieldWithOptions,
    value: CustomFieldTableValue
  ) => Promise<void> | void;
  peopleOptions?: readonly BasicUser[];
  searchReferenceTargets?: (
    field: CustomFieldWithOptions,
    row: SessionTableRow,
    query: string
  ) => Promise<CustomFieldReferenceSearchResponse>;
  referenceOptions?: readonly CustomFieldReferenceTarget[];
  availableFields?: readonly CustomFieldWithOptions[];
};

export function SessionsAddFieldDialog({
  controller,
  onOpenChange,
  open,
}: {
  controller?: SessionsCustomFieldsController;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  return (
    <ListAddFieldDialog
      controller={controller}
      entityType={CustomFieldEntityType.Session}
      onOpenChange={onOpenChange}
      open={open}
    />
  );
}

export type SessionsCustomFieldColumn = {
  id: string;
  label: string;
  minWidthPx: number;
  width: string;
  tooltip: string;
  customField: CustomFieldWithOptions;
};

export function buildSessionsCustomFieldColumns(
  controller?: SessionsCustomFieldsController
): SessionsCustomFieldColumn[] {
  return buildListCustomFieldColumns(controller?.fields ?? []);
}

export function sessionsCustomFieldColumnId(
  fieldId: string
): SessionsCustomFieldColumnId {
  return `${SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX}${fieldId}`;
}

export function customFieldForColumn(
  columnId: string,
  columns: readonly SessionsCustomFieldColumn[]
): CustomFieldWithOptions | undefined {
  return columns.find((column) => column.id === columnId)?.customField;
}

export function renderSessionsCustomFieldCell({
  controller,
  field,
  row,
}: {
  controller: SessionsCustomFieldsController;
  field: CustomFieldWithOptions;
  row: SessionTableRow;
}) {
  const { onValueChange, searchReferenceTargets } = controller;
  const isValueWritable = controller.isValueWritable?.(row) ?? true;
  const rowValues = controller.valuesBySessionId.get(row.id);
  if (!rowValues) {
    return getTableCellPrimitiveStateValue({
      state: TableCellValueState.Unavailable,
    });
  }
  return (
    <ListCustomFieldCell
      controller={{
        onValueChange:
          isValueWritable && onValueChange
            ? (_entityId, nextField, value) =>
                onValueChange(row, nextField, value)
            : undefined,
        peopleOptions: controller.peopleOptions,
        referenceOptions: controller.referenceOptions,
        searchReferenceTargets:
          isValueWritable && searchReferenceTargets
            ? (nextField, _entityId, query) =>
                searchReferenceTargets(nextField, row, query)
            : undefined,
        valuesByEntityId: controller.valuesBySessionId,
      }}
      entityId={row.id}
      field={field}
      itemLabel={row.name}
    />
  );
}

export function sortSessionsByCustomField(
  rows: readonly SessionTableRow[],
  controller: SessionsCustomFieldsController,
  columnId: SessionsCustomFieldColumnId,
  direction: "asc" | "desc",
  options?: { preservePriorSortsOnTie?: boolean }
): SessionTableRow[] {
  const field = customFieldForColumn(
    columnId,
    buildSessionsCustomFieldColumns(controller)
  );
  if (!field) {
    return [...rows];
  }
  return [...rows].sort((left, right) => {
    const leftValue = customFieldSortValue(controller, left.id, field.id);
    const rightValue = customFieldSortValue(controller, right.id, field.id);
    const comparison = compareCustomFieldSortValues(
      leftValue,
      rightValue,
      direction
    );
    if (comparison !== 0 || options?.preservePriorSortsOnTie) {
      return comparison;
    }
    return left.id.localeCompare(right.id);
  });
}

export function sortSessionsByStableId(
  rows: readonly SessionTableRow[]
): SessionTableRow[] {
  return [...rows].sort((left, right) => left.id.localeCompare(right.id));
}

export type SessionsCustomFieldOptionFilter = {
  kind: "options";
  selectedValues: readonly string[];
};

export type SessionsCustomFieldRangeFilter = {
  kind: "range";
  min?: number;
  max?: number;
};

export type SessionsCustomFieldFilter =
  | SessionsCustomFieldOptionFilter
  | SessionsCustomFieldRangeFilter;

export type SessionsCustomFieldFilters = ReadonlyMap<
  string,
  SessionsCustomFieldFilter
>;

export function filterSessionsByCustomFields(
  rows: readonly SessionTableRow[],
  controller: SessionsCustomFieldsController,
  filters: SessionsCustomFieldFilters
): SessionTableRow[] {
  const columns = buildSessionsCustomFieldColumns(controller);
  const representable = representableCustomFieldFilters(filters, columns);
  if (![...representable.values()].some(isActiveCustomFieldFilter)) {
    return [...rows];
  }
  return rows.filter((row) => {
    const rowValues = controller.valuesBySessionId.get(row.id) ?? [];
    for (const [columnId, filter] of representable) {
      if (!isActiveCustomFieldFilter(filter)) {
        continue;
      }
      const field = customFieldForColumn(columnId, columns);
      const value = rowValues.find(
        (candidate) => candidate.customFieldId === field?.id
      );
      const matches =
        filter.kind === "range"
          ? matchesCustomFieldRange(value, filter)
          : Boolean(
              value &&
                customFieldFilterOptions(value).some((option) =>
                  filter.selectedValues.includes(option.id)
                )
            );
      if (!matches) {
        return false;
      }
    }
    return true;
  });
}

export function buildSessionsCustomFieldFacetGroups(
  controller: SessionsCustomFieldsController,
  filters: SessionsCustomFieldFilters,
  onToggle: (columnId: string, value: string) => void,
  onRangeChange: (
    columnId: string,
    next: { min?: number; max?: number }
  ) => void
): FilterMenuGroup[] {
  return buildSessionsCustomFieldColumns(controller)
    .filter((column) => column.customField.isSearchable)
    .map((column): FilterMenuGroup => {
      if (column.customField.fieldType === CustomFieldType.Number) {
        const filter = filters.get(column.id);
        return {
          id: column.id,
          kind: "range",
          label: column.label,
          max: filter?.kind === "range" ? filter.max : undefined,
          min: filter?.kind === "range" ? filter.min : undefined,
          minPlaceholder: "Min",
          maxPlaceholder: "Max",
          onChange: (next) => onRangeChange(column.id, next),
        };
      }
      const options = new Map<string, string>();
      for (const rowValues of controller.valuesBySessionId.values()) {
        const value = rowValues.find(
          (candidate) => candidate.customFieldId === column.customField.id
        );
        for (const option of value ? customFieldFilterOptions(value) : []) {
          options.set(option.id, option.label);
        }
      }
      const filter = filters.get(column.id);
      return {
        id: column.id,
        kind: "options",
        label: column.label,
        onToggle: (value: string) => onToggle(column.id, value),
        options: [...options]
          .map(([id, label]) => ({ id, label }))
          .sort((left, right) => left.label.localeCompare(right.label)),
        selectedValues:
          filter?.kind === "options" ? [...filter.selectedValues] : [],
      };
    });
}

export function hasActiveSessionsCustomFieldFilters(
  filters: SessionsCustomFieldFilters
): boolean {
  return [...filters.values()].some(isActiveCustomFieldFilter);
}

export function sessionsCustomFieldGroupContribution(
  controller: SessionsCustomFieldsController,
  columnId: string,
  sessionId: string
): SessionsGroupContribution {
  const field = customFieldForColumn(
    columnId,
    buildSessionsCustomFieldColumns(controller)
  );
  const rowValues = controller.valuesBySessionId.get(sessionId);
  if (!rowValues) {
    return { key: TABLE_CELL_UNAVAILABLE_LABEL, value: undefined };
  }
  const value = rowValues.find(
    (candidate) => candidate.customFieldId === field?.id
  );
  return {
    key: value?.displayValue || "—",
    value: customFieldCanonicalValue(field?.fieldType, value),
  };
}

function customFieldCanonicalValue(
  fieldType: CustomFieldType | undefined,
  value: CustomFieldValueDetail | undefined
): string | undefined {
  if (!fieldType) {
    return;
  }
  const capabilities = resolveCustomFieldCapabilities(fieldType);
  if (capabilities.emptyBand === GroupEmptyBand.Settable && !value) {
    return GROUP_EMPTY_VALUE;
  }
  if (fieldType === CustomFieldType.Enum) {
    const optionId = value?.enumValue?.id;
    if (optionId) {
      return optionId;
    }
    if (value?.displayValue) {
      return;
    }
    return GROUP_EMPTY_VALUE;
  }
  if (fieldType === CustomFieldType.Reference) {
    const targets = value?.referenceValues ?? [];
    if (targets.length > 1) {
      return;
    }
    return targets[0]?.id ?? GROUP_EMPTY_VALUE;
  }
  return;
}

export function isSessionsCustomFieldGroupable(
  field: CustomFieldWithOptions
): boolean {
  return sessionCustomFieldGroupSource(field.fieldType) !== undefined;
}

function isActiveCustomFieldFilter(filter: SessionsCustomFieldFilter): boolean {
  return filter.kind === "range"
    ? filter.min !== undefined || filter.max !== undefined
    : filter.selectedValues.length > 0;
}

function matchesCustomFieldRange(
  value: CustomFieldValueDetail | undefined,
  filter: SessionsCustomFieldRangeFilter
): boolean {
  const numericValue = value?.numberValue;
  if (numericValue === null || numericValue === undefined) {
    return false;
  }
  return (
    (filter.min === undefined || numericValue >= filter.min) &&
    (filter.max === undefined || numericValue <= filter.max)
  );
}

function customFieldSortValue(
  controller: SessionsCustomFieldsController,
  sessionId: string,
  fieldId: string
): CustomFieldSortValue {
  const rowValues = controller.valuesBySessionId.get(sessionId);
  if (!rowValues) {
    return { state: TableCellValueState.Unavailable };
  }
  const value = rowValues.find(
    (candidate) => candidate.customFieldId === fieldId
  );
  if (!value) {
    return { state: TableCellValueState.Default, value: "" };
  }
  if (value.dateValue) {
    const timestamp = new Date(value.dateValue).getTime();
    if (!Number.isNaN(timestamp)) {
      return { state: TableCellValueState.Default, value: timestamp };
    }
  }
  if (value.numberValue !== null && value.numberValue !== undefined) {
    return { state: TableCellValueState.Default, value: value.numberValue };
  }
  return {
    state: TableCellValueState.Default,
    value: value.displayValue ?? "",
  };
}

function compareCustomFieldSortValues(
  left: CustomFieldSortValue,
  right: CustomFieldSortValue,
  direction: "asc" | "desc"
): number {
  if (left.state === TableCellValueState.Unavailable) {
    return right.state === TableCellValueState.Unavailable ? 0 : 1;
  }
  if (right.state === TableCellValueState.Unavailable) {
    return -1;
  }
  const sign = direction === "asc" ? 1 : -1;
  if (typeof left.value === "number" && typeof right.value === "number") {
    return (left.value - right.value) * sign;
  }
  return (
    String(left.value).localeCompare(String(right.value), undefined, {
      numeric: true,
    }) * sign
  );
}

function customFieldFilterOptions(
  value: CustomFieldValueDetail
): { id: string; label: string }[] {
  if (value.fieldType === CustomFieldType.People) {
    return value.peopleValues.map((person) => ({
      id: person.id,
      label: getUserDisplayName(person),
    }));
  }
  return customFieldFilterValues(value).map((candidate) => ({
    id: candidate,
    label: candidate,
  }));
}

export function representableCustomFieldFilters(
  filters: SessionsCustomFieldFilters,
  columns: readonly SessionsCustomFieldColumn[]
): SessionsCustomFieldFilters {
  const representable = new Map<string, SessionsCustomFieldFilter>();
  for (const [columnId, filter] of filters) {
    const column = columns.find((candidate) => candidate.id === columnId);
    if (column?.customField.isSearchable) {
      representable.set(columnId, filter);
    }
  }
  return representable;
}

function customFieldFilterValues(value: CustomFieldValueDetail): string[] {
  if (value.fieldType === CustomFieldType.Enum) {
    return value.enumValue ? [value.enumValue.name] : [];
  }
  if (value.fieldType === CustomFieldType.MultiEnum) {
    return value.multiEnumValues.map((option) => option.name);
  }
  if (
    value.fieldType === CustomFieldType.Reference ||
    value.fieldType === CustomFieldType.ReferenceMulti
  ) {
    return value.referenceValues.map((target) => target.slug ?? target.name);
  }
  return value.displayValue ? [value.displayValue] : [];
}

type CustomFieldSortValue =
  | {
      state: typeof TableCellValueState.Default;
      value: number | string;
    }
  | { state: typeof TableCellValueState.Unavailable };

export function hasSessionsCustomFieldSortColumn(
  controller: SessionsCustomFieldsController,
  columnId: string
): boolean {
  return Boolean(
    customFieldForColumn(columnId, buildSessionsCustomFieldColumns(controller))
  );
}
