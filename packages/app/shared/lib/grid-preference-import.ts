import type { JsonObject, JsonValue } from "@repo/api/src/types/common";
import { GRID_PREFERENCE_VALUE_MAX_BYTES } from "@repo/api/src/types/grid-preferences";

export type GridPreferenceRemoteState =
  | { status: "found"; value: JsonObject; revision: number }
  | { status: "missing" };

export const GridPreferenceImportSkip = {
  NoLocalView: "no-local-view",
  MalformedLocalView: "malformed-local-view",
  OversizeLocalView: "oversize-local-view",
} as const;

export type GridPreferenceImportSkip =
  (typeof GridPreferenceImportSkip)[keyof typeof GridPreferenceImportSkip];

export type GridPreferenceAdoptionPlan =
  | { kind: "adopt"; serialized: string }
  | { kind: "import"; value: JsonObject }
  | { kind: "skip"; reason: GridPreferenceImportSkip };

export function planGridPreferenceAdoption(input: {
  remote: GridPreferenceRemoteState;
  localRaw: string | null;
}): GridPreferenceAdoptionPlan {
  if (input.remote.status === "found") {
    return { kind: "adopt", serialized: JSON.stringify(input.remote.value) };
  }
  if (input.localRaw === null || input.localRaw === "") {
    return { kind: "skip", reason: GridPreferenceImportSkip.NoLocalView };
  }
  const value = parseJsonObject(input.localRaw);
  if (value === null) {
    return {
      kind: "skip",
      reason: GridPreferenceImportSkip.MalformedLocalView,
    };
  }
  if (!isWithinGridPreferenceValueCap(JSON.stringify(value))) {
    return { kind: "skip", reason: GridPreferenceImportSkip.OversizeLocalView };
  }
  return { kind: "import", value };
}

export function parseJsonObject(raw: string): JsonObject | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  return parsed as JsonObject;
}

export function isWithinGridPreferenceValueCap(serialized: string): boolean {
  return (
    new TextEncoder().encode(serialized).length <=
    GRID_PREFERENCE_VALUE_MAX_BYTES
  );
}

export function canonicalJsonString(raw: string): string | null {
  const value = parseJsonObject(raw);
  return value === null ? null : JSON.stringify(sortKeysDeep(value));
}

function sortKeysDeep(value: JsonValue): JsonValue {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const sorted: JsonObject = Object.create(null);
  for (const key of Object.keys(value).sort()) {
    sorted[key] = sortKeysDeep(value[key]);
  }
  return sorted;
}
