import { storedCalendarDay } from "@repo/api/src/constants";
import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import type { ArtifactActivityFeedItem } from "@repo/api/src/types/artifact-activity-feed";
import type { JsonObject, JsonValue } from "@repo/api/src/types/common";
import { formatDate } from "@repo/app/shared/lib/date-utils";

export type SnapshotScalar = JsonValue | Date | null;

const BULK_SURFACE = "bulk";

function isDateValue(raw: SnapshotScalar): raw is Date {
  return raw instanceof Date;
}

export function isJsonObject(raw: SnapshotScalar): raw is JsonObject {
  return (
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    !isDateValue(raw)
  );
}

export function asJsonObject(raw: SnapshotScalar): JsonObject | null {
  return isJsonObject(raw) ? raw : null;
}

export function lookupOwn(
  map: Readonly<Record<string, string>>,
  key: string
): string | null {
  if (!Object.hasOwn(map, key)) {
    return null;
  }
  const label = map[key];
  return typeof label === "string" ? label : null;
}

export function readNonEmptyString(
  obj: JsonObject,
  key: string
): string | null {
  if (!Object.hasOwn(obj, key)) {
    return null;
  }
  const v = obj[key];
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function formatSnapshotValue(raw: SnapshotScalar): string | null {
  return stringifySnapshotScalar(unwrapSnapshotScalar(raw));
}

export function unwrapSnapshotScalar(raw: SnapshotScalar): SnapshotScalar {
  const field = readFieldSnapshot(raw);
  return field === null ? raw : unwrapSnapshotScalar(field.value);
}

export function stringifySnapshotScalar(raw: SnapshotScalar): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (isDateValue(raw)) {
    return formatCalendarDate(raw);
  }
  if (typeof raw === "string") {
    return raw.length > 0 && !looksLikeId(raw) ? raw : null;
  }
  if (typeof raw === "number" || typeof raw === "boolean") {
    return String(raw);
  }
  if (Array.isArray(raw)) {
    const items = raw.map((item) =>
      typeof item === "string" || typeof item === "number"
        ? stringifySnapshotScalar(item)
        : null
    );
    return items.length > 0 && items.every((item) => item !== null)
      ? items.join(", ")
      : null;
  }
  return null;
}

const ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function looksLikeId(value: string): boolean {
  return ID_PATTERN.test(value);
}

export function readScalarString(raw: SnapshotScalar): string | null {
  const scalar = unwrapSnapshotScalar(raw);
  return typeof scalar === "string" && scalar.length > 0 ? scalar : null;
}

type FieldSnapshot = { field: string; value: SnapshotScalar };

function readFieldSnapshot(raw: SnapshotScalar): FieldSnapshot | null {
  if (!isJsonObject(raw)) {
    return null;
  }
  if (Object.hasOwn(raw, "field") && Object.hasOwn(raw, "value")) {
    const field = raw.field;
    return typeof field === "string"
      ? { field, value: raw.value ?? null }
      : null;
  }
  const keys = Object.keys(raw);
  if (keys.length === 1) {
    return { field: keys[0], value: raw[keys[0]] ?? null };
  }
  return null;
}

export function isBulkSurface(item: ArtifactActivityFeedItem): boolean {
  return [item.after, item.before].some((side) => {
    const obj = asJsonObject(side);
    return obj !== null && readNonEmptyString(obj, "surface") === BULK_SURFACE;
  });
}

export const ASSIGNMENT_FIELD = "assignment";

const ASSIGNMENT_ROLE_FIELDS: ReadonlySet<string> = new Set([
  "assigneeId",
  "approverId",
  "ownerUserId",
]);

export const PROJECT_FIELD = "projectId";

export const TAG_FIELD = "tag";

export function activityChangedFieldKey(
  item: ArtifactActivityFeedItem
): string | null {
  if (item.action === ArtifactActivityAction.StatusChange) {
    return "status";
  }
  const snapshot =
    readFieldSnapshot(item.after) ?? readFieldSnapshot(item.before);
  if (item.action === ArtifactActivityAction.Assignment) {
    const role = snapshot?.field ?? null;
    return role !== null && ASSIGNMENT_ROLE_FIELDS.has(role)
      ? role
      : ASSIGNMENT_FIELD;
  }
  return snapshot?.field ?? null;
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  [PROJECT_FIELD]: "project",
  dueDate: "due date",
  assigneeId: "assignee",
  approverId: "approver",
  ownerUserId: "owner",
};

export function fieldLabel(field: string): string {
  return lookupOwn(FIELD_LABELS, field) ?? humanizeKey(field);
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
}

export function formatDateValue(raw: SnapshotScalar): string | null {
  if (isDateValue(raw)) {
    return formatCalendarDate(storedCalendarDay(raw));
  }
  if (typeof raw === "string" && raw.length > 0) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime())
      ? null
      : formatCalendarDate(storedCalendarDay(parsed));
  }
  return null;
}

export function formatCalendarDate(raw: Date): string | null {
  if (Number.isNaN(raw.getTime())) {
    return null;
  }
  return formatDate(
    new Date(raw.getUTCFullYear(), raw.getUTCMonth(), raw.getUTCDate())
  );
}
