"use client";

import type { GridPreferenceGridKey } from "@repo/api/src/types/grid-preferences";
import { GridPreferenceScopeKey } from "@repo/api/src/types/grid-preferences";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import {
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFeatureFlagEnabledOptional } from "../feature-flags/use-feature-flag-enabled";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "../lib/feature-flags";
import {
  filterValidColumnOrder,
  filterValidColumnWidths,
  NO_PRESERVED_COLUMN_IDS,
  type PreservedColumnIds,
  resizeColumnWidth,
} from "../lib/preserved-column-ids";
import {
  NO_OPAQUE_STORED_VIEW_FIELDS,
  normalizeStoredTableView,
  opaqueStoredViewFields,
  type StoredViewSnapshot,
  serializeTableView,
  serializeTableViewWithinCeiling,
} from "./persisted-table-view-snapshot";
import {
  decodeStoredRecord,
  readFallbackStoredRecord,
  readStoredRecord,
  subscribeToStorageKey,
} from "./subscribe-to-storage-key";
import { useGridPreferenceRemote } from "./use-grid-preference-remote";
import { useTableViewStorageKey } from "./use-table-view-storage-key";

export type RestoredTableView<TSort, TSortDir, TExtra> = {
  sortKey: TSort;
  sortDir: TSortDir;
  hiddenColumns: string[];
  columnOrder?: string[];
  columnWidths?: Record<string, number>;
  pageSize?: number;
  extras: TExtra;
};

export type PersistedTableViewConfig<
  TSort,
  TSortDir,
  TColumnId extends string,
  TExtra,
> = {
  persistKey?: string;
  keyPrefix: string;
  columnIds: readonly TColumnId[];
  isWidthOnlyColumnId?: (id: string) => boolean;
  defaultHiddenColumns?: readonly TColumnId[];
  defaultSortKey: TSort;
  defaultSortDir: TSortDir;
  defaultPageSize?: number;
  sortDirs: readonly [TSortDir, TSortDir];
  defaultExtras: TExtra;
  resetColumnVersions?: (extras: TExtra) => TExtra;
  parse: (raw: unknown) => RestoredTableView<TSort, TSortDir, TExtra> | null;
  gridKey?: GridPreferenceGridKey;
  scopeKey?: GridPreferenceScopeKey;
};

type RestoreInputs<TSort, TSortDir, TExtra> = {
  restoreKey: string | null;
  fallbackKeys: readonly string[];
  parse: (raw: unknown) => RestoredTableView<TSort, TSortDir, TExtra> | null;
  defaultHiddenColumnIds: ReadonlySet<string>;
};

export function usePersistedTableViewState<
  TSort,
  TSortDir,
  TColumnId extends string,
  TExtra extends Record<string, unknown>,
>(config: PersistedTableViewConfig<TSort, TSortDir, TColumnId, TExtra>) {
  const {
    persistKey,
    keyPrefix,
    columnIds,
    isWidthOnlyColumnId,
    defaultHiddenColumns,
    defaultSortKey,
    defaultSortDir,
    defaultPageSize = DEFAULT_TABLE_PAGE_SIZE,
    sortDirs,
    defaultExtras,
    resetColumnVersions,
    parse,
    gridKey,
    scopeKey = GridPreferenceScopeKey.Default,
  } = config;
  const [ascSortDir, descSortDir] = sortDirs;

  const persistPageSize = useFeatureFlagEnabledOptional(
    TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY
  );
  const { storageKey, restoreStorageKey, fallbackStorageKeys, authSettled } =
    useTableViewStorageKey({ keyPrefix, persistKey });
  const remote = useGridPreferenceRemote({ gridKey, scopeKey, storageKey });
  const validColumnIds = useMemo(() => new Set<string>(columnIds), [columnIds]);

  const defaultHiddenColumnIds = useMemo(
    () =>
      new Set<TColumnId>(
        (defaultHiddenColumns ?? []).filter((id) => validColumnIds.has(id))
      ),
    [defaultHiddenColumns, validColumnIds]
  );

  const [sortKey, setSortKey] = useState<TSort>(defaultSortKey);
  const [sortDir, setSortDir] = useState<TSortDir>(defaultSortDir);
  const [extras, setExtras] = useState<TExtra>(defaultExtras);
  const [hiddenColumns, setHiddenColumns] = useState<Set<TColumnId>>(
    () => new Set<TColumnId>(defaultHiddenColumnIds)
  );
  const [columnOrder, setColumnOrder] = useState<string[]>(() => []);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(
    () => ({})
  );
  const [preservedColumnIds, setPreservedColumnIds] =
    useState<PreservedColumnIds>(NO_PRESERVED_COLUMN_IDS);
  const [pageSize, setPageSizeState] = useState<number>(defaultPageSize);
  const restoredPageSizeRef = useRef<number>(defaultPageSize);
  const pendingAdoptedPageSizeRef = useRef<number | null>(null);
  const [committedRestoreInputs, setCommittedRestoreInputs] =
    useState<RestoreInputs<TSort, TSortDir, TExtra> | null>(null);
  const restoredInputsRef = useRef<RestoreInputs<
    TSort,
    TSortDir,
    TExtra
  > | null>(null);
  const savedViewRestoredRef = useRef(false);
  const viewEditedRef = useRef(false);
  const lastWrittenRef = useRef<{ key: string; serialized: string } | null>(
    null
  );
  const unflushedEditRef = useRef(false);
  const opaqueFieldsRef = useRef<Record<string, unknown>>(
    NO_OPAQUE_STORED_VIEW_FIELDS
  );

  const markViewEdited = useCallback(() => {
    viewEditedRef.current = true;
    unflushedEditRef.current = true;
  }, []);

  const normalizeStoredView = useCallback(
    (saved: RestoredTableView<TSort, TSortDir, TExtra>) =>
      normalizeStoredTableView<TSort, TSortDir, TColumnId, TExtra>(
        saved,
        validColumnIds,
        defaultPageSize,
        isWidthOnlyColumnId
      ),
    [validColumnIds, defaultPageSize, isWidthOnlyColumnId]
  );

  const applySnapshot = useCallback(
    (
      snapshot: StoredViewSnapshot<TSort, TSortDir, TColumnId, TExtra>,
      applyPageSizeToState: boolean
    ) => {
      setSortKey(snapshot.sortKey);
      setSortDir(snapshot.sortDir);
      setExtras(snapshot.extras);
      setHiddenColumns(snapshot.hiddenColumns);
      setColumnOrder(snapshot.columnOrder);
      setColumnWidths(snapshot.columnWidths);
      setPreservedColumnIds(snapshot.preservedColumnIds);
      restoredPageSizeRef.current = snapshot.pageSize;
      if (applyPageSizeToState) {
        pendingAdoptedPageSizeRef.current = null;
        setPageSizeState(snapshot.pageSize);
      } else {
        pendingAdoptedPageSizeRef.current = snapshot.pageSize;
      }
    },
    []
  );

  useEffect(() => {
    if (
      restoredInputsRef.current?.restoreKey === restoreStorageKey &&
      restoredInputsRef.current?.fallbackKeys === fallbackStorageKeys &&
      restoredInputsRef.current?.parse === parse &&
      restoredInputsRef.current?.defaultHiddenColumnIds ===
        defaultHiddenColumnIds
    ) {
      return;
    }
    lastWrittenRef.current = null;
    unflushedEditRef.current = false;
    const inputs: RestoreInputs<TSort, TSortDir, TExtra> = {
      defaultHiddenColumnIds,
      fallbackKeys: fallbackStorageKeys,
      parse,
      restoreKey: restoreStorageKey,
    };
    restoredInputsRef.current = inputs;
    const saved = restoreStorageKey
      ? (readStoredRecord(restoreStorageKey, parse) ??
        readFallbackStoredRecord(restoreStorageKey, fallbackStorageKeys, parse))
      : null;
    if (saved) {
      savedViewRestoredRef.current = true;
      opaqueFieldsRef.current = opaqueStoredViewFields(
        saved.raw,
        saved.parsed.extras
      );
      applySnapshot(normalizeStoredView(saved.parsed), true);
    } else {
      savedViewRestoredRef.current = false;
      viewEditedRef.current = false;
      opaqueFieldsRef.current = NO_OPAQUE_STORED_VIEW_FIELDS;
      setSortKey(defaultSortKey);
      setSortDir(defaultSortDir);
      setExtras(defaultExtras);
      setHiddenColumns(new Set<TColumnId>(defaultHiddenColumnIds));
      setColumnOrder([]);
      setColumnWidths({});
      setPreservedColumnIds(NO_PRESERVED_COLUMN_IDS);
      restoredPageSizeRef.current = defaultPageSize;
      pendingAdoptedPageSizeRef.current = null;
      setPageSizeState(defaultPageSize);
    }
    setCommittedRestoreInputs(inputs);
  }, [
    restoreStorageKey,
    fallbackStorageKeys,
    parse,
    normalizeStoredView,
    applySnapshot,
    defaultSortKey,
    defaultSortDir,
    defaultExtras,
    defaultHiddenColumnIds,
    defaultPageSize,
  ]);

  const restoredForCurrentInputs =
    committedRestoreInputs !== null &&
    committedRestoreInputs.restoreKey === restoreStorageKey &&
    committedRestoreInputs.fallbackKeys === fallbackStorageKeys &&
    committedRestoreInputs.parse === parse &&
    committedRestoreInputs.defaultHiddenColumnIds === defaultHiddenColumnIds;

  useEffect(() => {
    const hasViewWorthWriting =
      savedViewRestoredRef.current || viewEditedRef.current;
    if (
      !(storageKey && restoredForCurrentInputs && hasViewWorthWriting) ||
      typeof localStorage === "undefined"
    ) {
      return;
    }
    let pageSizeToWrite = restoredPageSizeRef.current;
    if (persistPageSize) {
      pageSizeToWrite = pendingAdoptedPageSizeRef.current ?? pageSize;
    }
    const serialized = serializeTableViewWithinCeiling(
      {
        extras,
        sortKey,
        sortDir,
        hiddenColumns,
        columnOrder,
        columnWidths,
        preservedColumnIds,
        opaqueFields: opaqueFieldsRef.current,
        pageSize: pageSizeToWrite,
      },
      validColumnIds
    );
    unflushedEditRef.current = false;
    if (serialized === null) {
      return;
    }
    if (
      lastWrittenRef.current?.key === storageKey &&
      lastWrittenRef.current.serialized === serialized
    ) {
      return;
    }
    remote.publish(serialized);
    try {
      localStorage.setItem(storageKey, serialized);
      lastWrittenRef.current = { key: storageKey, serialized };
    } catch {}
  }, [
    remote.publish,
    storageKey,
    restoredForCurrentInputs,
    validColumnIds,
    sortKey,
    sortDir,
    hiddenColumns,
    columnOrder,
    columnWidths,
    preservedColumnIds,
    pageSize,
    persistPageSize,
    extras,
  ]);

  useEffect(() => {
    if (!persistPageSize || pendingAdoptedPageSizeRef.current === null) {
      return;
    }
    setPageSizeState(pendingAdoptedPageSizeRef.current);
    pendingAdoptedPageSizeRef.current = null;
  }, [persistPageSize]);

  const appliedInboundSeqRef = useRef<number | null>(null);
  useEffect(() => {
    const delivery = remote.inbound;
    if (
      !(delivery && restoredForCurrentInputs) ||
      appliedInboundSeqRef.current === delivery.seq
    ) {
      return;
    }
    appliedInboundSeqRef.current = delivery.seq;
    const record = decodeStoredRecord(delivery.serialized, parse);
    if (!record) {
      return;
    }
    savedViewRestoredRef.current = true;
    opaqueFieldsRef.current = opaqueStoredViewFields(
      record.raw,
      record.parsed.extras
    );
    applySnapshot(normalizeStoredView(record.parsed), persistPageSize);
  }, [
    remote.inbound,
    restoredForCurrentInputs,
    parse,
    normalizeStoredView,
    applySnapshot,
    persistPageSize,
  ]);

  const adoptStoredValueRef = useRef<(raw: string | null) => void>(() => {});
  adoptStoredValueRef.current = (raw) => {
    if (!storageKey) {
      return;
    }
    if (raw === null) {
      lastWrittenRef.current = null;
      return;
    }
    if (unflushedEditRef.current) {
      return;
    }
    const record = decodeStoredRecord(raw, parse);
    if (!record) {
      return;
    }
    const snapshot = normalizeStoredView(record.parsed);
    savedViewRestoredRef.current = true;
    opaqueFieldsRef.current = opaqueStoredViewFields(
      record.raw,
      record.parsed.extras
    );
    applySnapshot(snapshot, persistPageSize);
    const adoptedSerialized = serializeTableView({
      ...snapshot,
      opaqueFields: opaqueFieldsRef.current,
    });
    lastWrittenRef.current =
      adoptedSerialized === null
        ? null
        : { key: storageKey, serialized: adoptedSerialized };
  };
  useEffect(() => {
    if (!(storageKey && restoredForCurrentInputs)) {
      return;
    }
    return subscribeToStorageKey(storageKey, (event) =>
      adoptStoredValueRef.current(event.newValue)
    );
  }, [storageKey, restoredForCurrentInputs]);

  const isViewReady = restoredForCurrentInputs && authSettled;

  const visibleColumns = useMemo(
    () => new Set<TColumnId>(columnIds.filter((id) => !hiddenColumns.has(id))),
    [columnIds, hiddenColumns]
  );

  const setSort = useCallback(
    (key: TSort, dir?: TSortDir) => {
      markViewEdited();
      setSortKey(key);
      if (dir) {
        setSortDir(dir);
      }
    },
    [markViewEdited]
  );

  const toggleSortDir = useCallback(() => {
    markViewEdited();
    setSortDir((dir) => (dir === ascSortDir ? descSortDir : ascSortDir));
  }, [ascSortDir, descSortDir, markViewEdited]);

  const setExtrasEdited = useCallback(
    (value: SetStateAction<TExtra>) => {
      markViewEdited();
      setExtras(value);
    },
    [markViewEdited]
  );

  const setPageSize = useCallback(
    (next: number) => {
      if (persistPageSize) {
        markViewEdited();
      }
      pendingAdoptedPageSizeRef.current = null;
      setPageSizeState(next);
    },
    [persistPageSize, markViewEdited]
  );

  const toggleColumn = useCallback(
    (id: TColumnId) => {
      markViewEdited();
      setHiddenColumns((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
    },
    [markViewEdited]
  );

  const setColumnOrderSafe = useCallback(
    (nextOrder: readonly string[]) => {
      markViewEdited();
      setColumnOrder(nextOrder.filter((id) => validColumnIds.has(id)));
    },
    [validColumnIds, markViewEdited]
  );

  const setColumnWidth = useCallback(
    (id: string, widthPx: number) => {
      if (!(validColumnIds.has(id) || isWidthOnlyColumnId?.(id))) {
        return;
      }
      markViewEdited();
      setColumnWidths((prev) =>
        resizeColumnWidth(
          prev,
          { id, widthPx },
          validColumnIds,
          isWidthOnlyColumnId
        )
      );
    },
    [validColumnIds, isWidthOnlyColumnId, markViewEdited]
  );

  const resetColumns = useCallback(() => {
    markViewEdited();
    setHiddenColumns(new Set<TColumnId>(defaultHiddenColumnIds));
    setColumnOrder([]);
    setColumnWidths({});
    setPreservedColumnIds(NO_PRESERVED_COLUMN_IDS);
    if (resetColumnVersions) {
      setExtras(resetColumnVersions);
    }
  }, [defaultHiddenColumnIds, resetColumnVersions, markViewEdited]);

  const applyView = useCallback(
    (view: {
      sortKey: TSort;
      sortDir: TSortDir;
      hiddenColumns: readonly string[];
      columnOrder?: readonly string[];
      columnWidths?: Record<string, number>;
      pageSize?: number;
      extras: SetStateAction<TExtra>;
    }) => {
      markViewEdited();
      setSortKey(view.sortKey);
      setSortDir(view.sortDir);
      setExtras(view.extras);
      setHiddenColumns(
        new Set<TColumnId>(
          view.hiddenColumns.filter((id): id is TColumnId =>
            validColumnIds.has(id)
          )
        )
      );
      setColumnOrder(filterValidColumnOrder(view.columnOrder, validColumnIds));
      if (view.columnWidths) {
        setColumnWidths(
          filterValidColumnWidths(
            view.columnWidths,
            validColumnIds,
            isWidthOnlyColumnId
          )
        );
      }
      if (view.pageSize !== undefined) {
        setPageSize(view.pageSize);
      }
    },
    [validColumnIds, isWidthOnlyColumnId, markViewEdited, setPageSize]
  );

  return {
    sortKey,
    sortDir,
    extras,
    setExtras: setExtrasEdited,
    isViewReady,
    visibleColumns,
    columnOrder,
    setColumnOrder: setColumnOrderSafe,
    columnWidths,
    setColumnWidth,
    pageSize,
    setPageSize,
    setSort,
    toggleSortDir,
    toggleColumn,
    resetColumns,
    applyView,
  };
}
