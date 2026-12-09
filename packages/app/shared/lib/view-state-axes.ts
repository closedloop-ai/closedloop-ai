import { z } from "zod";
import { isUsableColumnWidth } from "./column-width";

export const VIEW_STATE_UNVERSIONED = 0;

export const VIEW_STATE_MAX_VERSION = 1000;

export const ViewStateAxis = {
  ColumnOrder: "columnOrder",
  HiddenColumns: "hiddenColumns",
  Sort: "sort",
} as const;
export type ViewStateAxis = (typeof ViewStateAxis)[keyof typeof ViewStateAxis];

export type ViewStateVersions = Readonly<Record<string, number>>;

export const PERSISTED_STRING_ARRAY_SCHEMA = z
  .preprocess(cleanPersistedStringArray, z.array(z.string()))
  .default([]);

export const PERSISTED_COLUMN_WIDTHS_SCHEMA = z
  .preprocess(cleanPersistedColumnWidths, z.record(z.string(), z.number()))
  .default({});

export const PERSISTED_PAGE_SIZE_SCHEMA = z
  .number()
  .int()
  .positive()
  .optional()
  .catch(undefined);

export const PERSISTED_VIEW_STATE_VERSIONS_SCHEMA = z
  .preprocess(cleanPersistedViewStateVersions, z.record(z.string(), z.number()))
  .default({});

export function persistedEnumValues<TValue extends string>(
  enumObject: Readonly<Record<string, TValue>>
): [TValue, ...TValue[]] {
  return Object.values(enumObject) as [TValue, ...TValue[]];
}

export function viewStateVersionOf(
  versions: ViewStateVersions,
  axis: ViewStateAxis
): number {
  return Object.hasOwn(versions, axis)
    ? versions[axis]
    : VIEW_STATE_UNVERSIONED;
}

export function advanceViewStateVersions(
  storedVersions: ViewStateVersions,
  applied: Readonly<Partial<Record<ViewStateAxis, number>>>
): ViewStateVersions {
  return { ...storedVersions, ...applied };
}

function cleanPersistedStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item) => typeof item === "string");
}

function cleanPersistedColumnWidths(value: unknown): Record<string, number> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const cleaned: Record<string, number> = {};
  for (const [id, width] of Object.entries(value)) {
    if (
      id !== "__proto__" &&
      typeof width === "number" &&
      isUsableColumnWidth(width)
    ) {
      cleaned[id] = width;
    }
  }
  return cleaned;
}

function cleanPersistedViewStateVersions(
  value: unknown
): Record<string, number> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const cleaned: Record<string, number> = {};
  for (const [axis, version] of Object.entries(value)) {
    if (axis !== "__proto__" && isVersionMarker(version)) {
      cleaned[axis] = version;
    }
  }
  return cleaned;
}

function isVersionMarker(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= VIEW_STATE_UNVERSIONED &&
    value <= VIEW_STATE_MAX_VERSION
  );
}

export const PERSISTED_VERSION_MARKER_SCHEMA = z.preprocess(
  cleanPersistedVersionMarker,
  z.number()
);

export function resolveViewStateVersions(
  legacyByAxis: ViewStateVersions,
  envelope: ViewStateVersions
): ViewStateVersions {
  const resolved: Record<string, number> = {};
  for (const source of [legacyByAxis, envelope]) {
    for (const [axis, version] of Object.entries(source)) {
      if (axis !== "__proto__") {
        resolved[axis] = version;
      }
    }
  }
  return resolved;
}

function cleanPersistedVersionMarker(value: unknown): number {
  return isVersionMarker(value) ? value : VIEW_STATE_UNVERSIONED;
}
