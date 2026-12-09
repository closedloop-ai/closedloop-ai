"use client";

import {
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { useOptionalPersistedState } from "../hooks/use-optional-persisted-state";
import { useTableViewStorageKey } from "../hooks/use-table-view-storage-key";
import type { RememberedViewDeclaration } from "./remembered-view-declaration";
import {
  type RememberedFieldKey,
  type RememberedFields,
  type RememberedLegacySource,
  RememberedRecordSlot,
} from "./remembered-view-field";
import type { RememberedStored } from "./remembered-view-policy";
import { ownRecordKey } from "./remembered-view-record-key";

export type RememberedViewStore<F extends RememberedFields> = {
  readonly stored: RememberedStored<F>;
  readonly isReady: boolean;
  readonly write: (patch: RememberedStored<F>) => void;
  readonly resetOptionsMenu?: () => void;
};

export type RememberedTableRecord<TExtra> = {
  readonly extras: TExtra;
  readonly setExtras: (value: SetStateAction<TExtra>) => void;
  readonly isViewReady: boolean;
  readonly pageSize?: number;
  readonly setPageSize?: (pageSize: number) => void;
  readonly resetColumns?: () => void;
  readonly optionsMenuExtras?: Partial<TExtra>;
};

export type SurfaceExtras<TExtra, TRemembered extends string> = {
  [P in keyof TExtra as P extends TRemembered ? never : P]: TExtra[P];
};

export type SurfaceSetExtras<TExtra, TRemembered extends string> = (
  value: SetStateAction<SurfaceExtras<TExtra, TRemembered>>
) => void;

const EMPTY_STORED = Object.freeze({});
const STORED_RECORD_SCHEMA = z.record(z.string(), z.unknown());

export function useTableRecordStore<
  F extends RememberedFields,
  TExtra extends Record<string, unknown>,
>(
  declaration: RememberedViewDeclaration<F>,
  record: RememberedTableRecord<TExtra>
): {
  readonly store: RememberedViewStore<F>;
  readonly setExtras: SurfaceSetExtras<TExtra, RememberedFieldKey<F>>;
} {
  const {
    extras,
    setExtras,
    isViewReady,
    pageSize,
    setPageSize,
    resetColumns,
    optionsMenuExtras,
  } = record;
  const stored = useMemo((): RememberedStored<F> => {
    const read: Record<string, unknown> = {};
    for (const key of declaration.fieldKeys) {
      read[key] = isPageSizeSlot(declaration, key) ? pageSize : extras[key];
    }
    return read as RememberedStored<F>;
  }, [declaration, extras, pageSize]);

  const write = useCallback(
    (patch: RememberedStored<F>) => {
      const extrasPatch: Record<string, unknown> = {};
      for (const key of declaration.fieldKeys) {
        if (!Object.hasOwn(patch, key)) {
          continue;
        }
        if (isPageSizeSlot(declaration, key)) {
          const next = patch[key];
          setPageSize?.(
            typeof next === "number" ? next : Number(declaration.defaults[key])
          );
          continue;
        }
        extrasPatch[key] = patch[key];
      }
      if (Object.keys(extrasPatch).length > 0) {
        setExtras((previous) => ({ ...previous, ...extrasPatch }));
      }
    },
    [declaration, setExtras, setPageSize]
  );

  const surfaceSetExtras = useCallback<
    SurfaceSetExtras<TExtra, RememberedFieldKey<F>>
  >(
    (value) =>
      setExtras((previous) => {
        const next = typeof value === "function" ? value(previous) : value;
        const kept: Record<string, unknown> = {};
        for (const key of declaration.fieldKeys) {
          if (Object.hasOwn(previous, key)) {
            kept[key] = previous[key];
          }
        }
        return { ...next, ...kept } as TExtra;
      }),
    [declaration, setExtras]
  );

  const resetOptionsMenu = useCallback(() => {
    resetColumns?.();
    if (optionsMenuExtras) {
      setExtras((previous) => ({ ...previous, ...optionsMenuExtras }));
    }
  }, [optionsMenuExtras, resetColumns, setExtras]);

  const store = useMemo(
    () => ({ isReady: isViewReady, resetOptionsMenu, stored, write }),
    [isViewReady, resetOptionsMenu, stored, write]
  );
  return { setExtras: surfaceSetExtras, store };
}

export type RememberedLegacyKeys<F extends RememberedFields> = Readonly<
  Partial<Record<RememberedFieldKey<F>, string | null>>
>;

export function useOwnRecordStore<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  persistKey: string | undefined,
  legacyKeys?: readonly RememberedLegacyKeys<F>[]
): RememberedViewStore<F> {
  const keys = useTableViewStorageKey({
    keyPrefix: declaration.keyPrefix,
    persistKey,
  });
  const recordKey = keys.storageKey ? ownRecordKey(keys.storageKey) : null;
  const [record, setRecord] = useOptionalPersistedState<
    Record<string, unknown>
  >(recordKey, EMPTY_STORED, parseStoredRecord);

  const candidates = useMemo(
    () =>
      [keys.restoreStorageKey, ...keys.fallbackStorageKeys].filter(
        (key): key is string => key !== null
      ),
    [keys.restoreStorageKey, keys.fallbackStorageKeys]
  );
  const fallback = useMemo(
    () =>
      readFallbacks(
        declaration,
        candidates,
        recordKey,
        legacyKeys ?? NO_LEGACY
      ),
    [declaration, candidates, recordKey, legacyKeys]
  );

  const [unsettledPicks, setUnsettledPicks] =
    useState<RememberedStored<F> | null>(null);
  const [unsaved, setUnsaved] = useState<{
    readonly patch: RememberedStored<F>;
    readonly over: Record<string, unknown>;
    readonly key: string;
  } | null>(null);
  const unsavedPatch =
    unsaved?.key === recordKey && unsaved.over === record
      ? unsaved.patch
      : null;
  if (unsaved && unsavedPatch === null) {
    setUnsaved(null);
  }
  const recordRef = useRef(record);
  recordRef.current = record;
  const unsavedPatchRef = useRef(unsavedPatch);
  unsavedPatchRef.current = unsavedPatch;
  const shown = useMemo(
    () =>
      unsettledPicks || unsavedPatch
        ? { ...record, ...unsettledPicks, ...unsavedPatch }
        : record,
    [record, unsavedPatch, unsettledPicks]
  );

  const stored = useMemo((): RememberedStored<F> => {
    const read: Record<string, unknown> = {};
    for (const key of declaration.fieldKeys) {
      if (Object.hasOwn(shown, key)) {
        read[key] = shown[key];
      } else if (keys.authSettled) {
        read[key] = fallback[key];
      }
    }
    return read as RememberedStored<F>;
  }, [declaration, fallback, keys.authSettled, shown]);

  const write = useCallback(
    (patch: RememberedStored<F>) => {
      if (recordKey === null) {
        setUnsettledPicks((previous) => ({ ...previous, ...patch }));
        return;
      }
      const carried = { ...unsavedPatchRef.current, ...patch };
      unsavedPatchRef.current = carried;
      setUnsaved({ key: recordKey, over: recordRef.current, patch: carried });
      setRecord((previous) => ({ ...previous, ...carried }));
    },
    [recordKey, setRecord]
  );
  useEffect(() => {
    if (recordKey === null || unsettledPicks === null) {
      return;
    }
    setUnsettledPicks(null);
    setRecord((previous) => ({ ...previous, ...unsettledPicks }));
  }, [recordKey, setRecord, unsettledPicks]);

  return useMemo(
    () => ({ isReady: keys.authSettled, stored, write }),
    [keys.authSettled, stored, write]
  );
}

export function useMemoryRememberedStore<
  F extends RememberedFields,
>(): RememberedViewStore<F> {
  const [stored, setStored] = useState<RememberedStored<F>>(EMPTY_STORED);
  const write = useCallback(
    (patch: RememberedStored<F>) =>
      setStored((previous) => ({ ...previous, ...patch })),
    []
  );
  return useMemo(() => ({ isReady: true, stored, write }), [stored, write]);
}

function isPageSizeSlot<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  key: RememberedFieldKey<F>
): boolean {
  return declaration.fields[key].slot === RememberedRecordSlot.PageSize;
}

function parseStoredRecord(
  value: unknown,
  fallback: Record<string, unknown>
): Record<string, unknown> {
  const parsed = STORED_RECORD_SCHEMA.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

function readFallbacks<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  candidates: readonly string[],
  recordKey: string | null,
  legacyKeys: readonly RememberedLegacyKeys<F>[]
): Record<string, unknown> {
  const found: Record<string, unknown> = {};
  for (const key of declaration.fieldKeys) {
    const declared = readFieldFallback(
      key,
      declaration.fields[key].legacy,
      candidates,
      recordKey
    );
    const value =
      declared === undefined ? readFirstLegacyKey(legacyKeys, key) : declared;
    if (value !== undefined) {
      found[key] = value;
    }
  }
  return found;
}

function readFirstLegacyKey<F extends RememberedFields>(
  legacyKeys: readonly RememberedLegacyKeys<F>[],
  field: RememberedFieldKey<F>
): unknown {
  for (const keys of legacyKeys) {
    const value = readLegacyKey(keys[field]);
    if (value !== undefined) {
      return value;
    }
  }
  return;
}

function readLegacyKey(key: string | null | undefined): unknown {
  if (!key) {
    return;
  }
  const raw = readJson(key);
  const value = VIEW_STATE_ENVELOPE_SCHEMA.safeParse(raw).success
    ? unwrapEnvelope(raw)
    : raw;
  return value === null ? undefined : value;
}

function readFieldFallback(
  key: string,
  legacy: RememberedLegacySource | undefined,
  candidates: readonly string[],
  recordKey: string | null
): unknown {
  for (const base of candidates) {
    const olderRecordKey = ownRecordKey(base);
    if (olderRecordKey !== recordKey) {
      const older = parseStoredRecord(readJson(olderRecordKey), {});
      if (Object.hasOwn(older, key)) {
        return older[key];
      }
    }
  }
  if (!legacy) {
    return;
  }
  for (const base of candidates) {
    const raw = readJson(`${base}${legacy.suffix}`);
    const value = legacy.envelope ? unwrapEnvelope(raw) : raw;
    if (value !== undefined && value !== null) {
      return value;
    }
  }
  return;
}

function unwrapEnvelope(raw: unknown): unknown {
  const parsed = LEGACY_ENVELOPE_SCHEMA.safeParse(raw);
  return parsed.success ? parsed.data.data : undefined;
}

function readJson(key: string): unknown {
  try {
    const raw = globalThis.localStorage?.getItem(key) ?? null;
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return;
  }
}

const NO_LEGACY: readonly never[] = [];
const LEGACY_ENVELOPE_SCHEMA = z.object({ data: z.unknown().optional() });
const VIEW_STATE_ENVELOPE_SCHEMA = z.object({
  data: z.unknown().optional(),
  savedAt: z.number(),
});
