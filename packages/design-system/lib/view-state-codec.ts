import type { ZodType } from "zod";


type JsonPrimitive = string | number | boolean | null;

type IsJsonNative<TValue> = [TValue] extends [JsonPrimitive | undefined]
  ? true
  : [TValue] extends [readonly (infer TElement)[]]
    ? IsJsonNative<TElement>
    : [TValue] extends [(...args: never[]) => unknown]
      ? false
      : [TValue] extends [object]
        ? true extends {
            [K in keyof TValue]: IsJsonNative<TValue[K]> extends true
              ? never
              : true;
          }[keyof TValue]
          ? false
          : true
        : false;

export type ViewStateAxisKind = "json" | "set" | "map";

export type AxisKindFor<TValue> = [TValue] extends [
  ReadonlyMap<infer TKey, infer TMapValue>,
]
  ? IsJsonNative<TKey> extends true
    ? IsJsonNative<TMapValue> extends true
      ? "map"
      : never
    : never
  : [TValue] extends [ReadonlySet<infer TElement>]
    ? IsJsonNative<TElement> extends true
      ? "set"
      : never
    : IsJsonNative<TValue> extends true
      ? "json"
      : never;

export type ViewStateAxisSpec<TValue> = {
  kind: AxisKindFor<Exclude<TValue, undefined>>;
  required: undefined extends TValue ? false : true;
  schema: ZodType<Exclude<TValue, undefined>>;
};

export type ViewStateAxisSpecs<TState> = {
  [K in keyof TState]-?: ViewStateAxisSpec<TState[K]>;
};

export type SerializedViewState = Record<string, unknown>;

export type ViewStateCodec<TState> = {
  serialize: (view: TState) => SerializedViewState;
  deserialize: (raw: unknown) => TState | null;
};

const SET_TAG = "@@set";
const MAP_TAG = "@@map";

const REVISION_KEY = "@@rev";

export const LEGACY_VIEW_STATE_REVISION = 0;

const DECODE_FAILED = Symbol("decode-failed");

const AXIS_DROPPED = Symbol("axis-dropped");

type ErasedViewStateAxisSpec = {
  kind: ViewStateAxisKind;
  required: boolean;
  schema: ZodType;
};

export function createViewStateCodec<TState extends object>(
  axes: ViewStateAxisSpecs<TState>,
  revision?: ViewStateRevisionSpec
): ViewStateCodec<TState> {
  const specByAxis = new Map<string, ErasedViewStateAxisSpec>(
    Object.entries(axes as Record<string, ErasedViewStateAxisSpec>)
  );

  function restoreAxisValue(axis: string, stored: unknown): unknown {
    const spec = specByAxis.get(axis);
    const decoded = decodeAxisValue(spec?.kind, stored);
    if (spec === undefined) {
      return decoded === DECODE_FAILED ? AXIS_DROPPED : decoded;
    }
    if (decoded === DECODE_FAILED) {
      return DECODE_FAILED;
    }
    const parsed = spec.schema.safeParse(decoded);
    return parsed.success ? parsed.data : DECODE_FAILED;
  }

  function deserialize(raw: unknown): TState | null {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return null;
    }
    const payload = raw as Record<string, unknown>;
    const stored = readStoredRevision(payload);
    if (stored === DECODE_FAILED) {
      return null;
    }
    const source = migratePayload(revision, payload, stored);
    if (source === DECODE_FAILED) {
      return null;
    }
    const restored: Record<string, unknown> = {};
    for (const axis of Object.keys(source)) {
      if (axis === "__proto__" || axis === REVISION_KEY) {
        continue;
      }
      const value = restoreAxisValue(axis, Reflect.get(source, axis));
      if (value === DECODE_FAILED) {
        return null;
      }
      if (value === AXIS_DROPPED) {
        continue;
      }
      restored[axis] = value;
    }
    for (const [axis, spec] of specByAxis) {
      if (spec.required && !Object.hasOwn(restored, axis)) {
        return null;
      }
    }
    return restored as TState;
  }

  function serialize(view: TState): SerializedViewState {
    const serialized: SerializedViewState = {};
    for (const [axis, value] of Object.entries(view)) {
      if (value === undefined) {
        continue;
      }
      serialized[axis] = encodeAxisValue(value);
    }
    if (
      revision !== undefined &&
      revision.current !== LEGACY_VIEW_STATE_REVISION
    ) {
      serialized[REVISION_KEY] = revision.current;
    }
    return serialized;
  }

  return { deserialize, serialize };
}

function encodeAxisValue(value: unknown): unknown {
  if (value instanceof Set) {
    return { [SET_TAG]: [...value] };
  }
  if (value instanceof Map) {
    return { [MAP_TAG]: [...value] };
  }
  return value;
}

function readAxisTag(
  value: unknown
): { entries: unknown; tag: typeof SET_TAG | typeof MAP_TAG } | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const keys = Object.keys(value);
  const tag = keys[0];
  if (keys.length !== 1 || !(tag === SET_TAG || tag === MAP_TAG)) {
    return null;
  }
  return { entries: Reflect.get(value, tag), tag };
}

function decodeMapEntries(entries: unknown[]): Map<unknown, unknown> | symbol {
  const pairs: [unknown, unknown][] = [];
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      return DECODE_FAILED;
    }
    pairs.push([entry[0], entry[1]]);
  }
  return new Map(pairs);
}

function decodeAxisValue(
  kind: ViewStateAxisKind | undefined,
  value: unknown
): unknown {
  const tagged = readAxisTag(value);
  if (kind === "json") {
    return tagged === null ? value : DECODE_FAILED;
  }
  if (tagged === null) {
    return kind === undefined ? value : DECODE_FAILED;
  }
  const { entries, tag } = tagged;
  if (!Array.isArray(entries)) {
    return DECODE_FAILED;
  }
  if (tag === SET_TAG) {
    return kind === "map" ? DECODE_FAILED : new Set(entries);
  }
  return kind === "set" ? DECODE_FAILED : decodeMapEntries(entries);
}

export type ViewStateRevisionSpec = {
  current: number;
  migrate: (payload: SerializedViewState, from: number) => SerializedViewState;
};

function isViewStateRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readStoredRevision(
  payload: Record<string, unknown>
): number | typeof DECODE_FAILED {
  if (!Object.hasOwn(payload, REVISION_KEY)) {
    return LEGACY_VIEW_STATE_REVISION;
  }
  const stored = Reflect.get(payload, REVISION_KEY);
  return isViewStateRevision(stored) ? stored : DECODE_FAILED;
}

function migratePayload(
  revision: ViewStateRevisionSpec | undefined,
  payload: Record<string, unknown>,
  stored: number
): Record<string, unknown> | typeof DECODE_FAILED {
  if (revision === undefined || stored >= revision.current) {
    return payload;
  }
  try {
    return revision.migrate(structuredClone(payload), stored);
  } catch {
    return DECODE_FAILED;
  }
}
