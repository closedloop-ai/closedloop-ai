"use client";

import {
  GRID_PREFERENCE_ROUTE,
  type GridPreferenceGridKey,
  GridPreferenceKind,
  GridPreferenceReadStatus,
  type GridPreferenceScopeKey,
  type GridPreferenceSelector,
} from "@repo/api/src/types/grid-preferences";
import {
  gridPreferenceReadResponseSchema,
  gridPreferenceUpsertResponseSchema,
} from "@repo/api/src/types/grid-preferences-schema";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ApiClient } from "../api/create-api-client";
import { useApiClientOptional } from "../api/use-api-client-optional";
import { useOptionalAuthSnapshot } from "../auth/use-auth-snapshot";
import {
  canonicalJsonString,
  type GridPreferenceRemoteState,
  isWithinGridPreferenceValueCap,
  parseJsonObject,
  planGridPreferenceAdoption,
} from "../lib/grid-preference-import";

/**
 * How long a burst of view changes is collected before one authoritative write
 * goes out. A drag-resize emits a width per pointer move and a reorder emits an
 * order per drop, so writing per change would be one request per frame.
 *
 * Deliberately short. It is also the window in which a change exists on this
 * device only: {@link useGridPreferenceRemote} flushes on unmount so an in-app
 * navigation cannot strand one, and on `pagehide` so a reload or a closed tab
 * cannot either (ISS-13913) — the next mount's adopt-the-server rule would
 * otherwise replace the change with the account's older copy.
 */
export const GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS = 400;

export const GRID_PREFERENCE_CONFLICT_MESSAGE =
  "Your column layout changed elsewhere. Showing the layout saved to your account.";

export const GRID_PREFERENCE_ROLLBACK_MESSAGE =
  "Couldn't save your column layout. Reverted to the last layout saved to your account.";

export const GRID_PREFERENCE_WRITE_FAILED_MESSAGE =
  "Couldn't save your column layout to your account. It is still saved on this device.";

export type GridPreferenceInbound = { serialized: string; seq: number };

export type GridPreferenceRemote = {
  inbound: GridPreferenceInbound | null;
  publish: (serialized: string) => void;
};

export function useGridPreferenceRemote(options: {
  gridKey?: GridPreferenceGridKey;
  scopeKey: GridPreferenceScopeKey;
  storageKey: string | null;
}): GridPreferenceRemote {
  const { gridKey, scopeKey, storageKey } = options;

  const client = useApiClientOptional();
  const { orgId, userId } = useOptionalAuthSnapshot();

  const selector = useMemo(
    (): GridPreferenceSelector | null =>
      gridKey === undefined || storageKey === null || userId === null
        ? null
        : { gridKey, preferenceKind: GridPreferenceKind.ViewState, scopeKey },
    [gridKey, scopeKey, storageKey, userId]
  );
  const active = selector !== null && client !== null && storageKey !== null;

  const [inbound, setInbound] = useState<GridPreferenceInbound | null>(null);
  const syncRef = useRef<GridPreferenceSyncState>(newSyncState());
  const seqRef = useRef(0);
  const clientRef = useRef(client);
  clientRef.current = client;
  const latestRowRef = useRef({ active, orgId, selector, storageKey });
  latestRowRef.current = { active, orgId, selector, storageKey };

  const deliver = useCallback((serialized: string) => {
    seqRef.current += 1;
    setInbound({ seq: seqRef.current, serialized });
  }, []);

  const publish = useCallback(
    (serialized: string) => {
      const sync = syncRef.current;
      if (!active) {
        return;
      }
      sync.pending = serialized;
      clearPendingTimer(sync);
      sync.timer = setTimeout(
        () => publishNow(syncRef.current),
        GRID_PREFERENCE_PUBLISH_DEBOUNCE_MS
      );
    },
    [active]
  );

  useEffect(() => {
    const sync = newSyncState();
    syncRef.current = sync;
    setInbound(null);
    if (!(active && selector && storageKey)) {
      return;
    }
    sync.context = { clientRef, deliver, selector, storageKey };
    beginAdoption(sync);
    // ISS-13913: a reload or a closed tab runs no React cleanup, so the unmount
    // flush below never sees it. `keepalive` lets the write outlive the page.
    const flushOnPageExit = () => flushSync(sync, { keepalive: true });
    globalThis.window?.addEventListener("pagehide", flushOnPageExit);
    return () => {
      globalThis.window?.removeEventListener("pagehide", flushOnPageExit);
      const latest = latestRowRef.current;
      const replaced =
        latest.active !== active ||
        latest.orgId !== orgId ||
        latest.selector !== selector ||
        latest.storageKey !== storageKey;
      if (replaced) {
        discardPending(sync);
      } else {
        flushSync(sync);
      }
      sync.cancelled = true;
    };
  }, [active, deliver, orgId, selector, storageKey]);

  return useMemo(
    () => ({ inbound: active ? inbound : null, publish }),
    [active, inbound, publish]
  );
}

const CONFLICT_STATUS = 409;

type GridPreferenceSyncContext = {
  clientRef: { readonly current: ApiClient | null };
  selector: GridPreferenceSelector;
  storageKey: string;
  deliver: (serialized: string) => void;
};

type GridPreferenceSyncState = {
  context: GridPreferenceSyncContext | null;
  adopted: boolean;
  inFlight: boolean;
  revision: number | null;
  confirmed: string | null;
  confirmedSerialized: string | null;
  pending: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  cancelled: boolean;
};

function newSyncState(): GridPreferenceSyncState {
  return {
    adopted: false,
    cancelled: false,
    confirmed: null,
    confirmedSerialized: null,
    context: null,
    inFlight: false,
    pending: null,
    revision: null,
    timer: null,
  };
}

/**
 * Send whatever the debounce is holding for THIS row, now.
 *
 * Takes the whole sync state rather than a closure, so the timer and the
 * unmount cleanup both write the row the bytes belong to. A row unmounted with
 * a write already out still finishes it — the reader made that change and would
 * miss it — but stops being allowed to move the screen once `cancelled` is set.
 * The other cleanup, the one an identity change runs, never reaches here: it
 * discards instead, because its bytes belong to a row that is going away.
 *
 * HOLDS rather than drops when the row is not writable yet: before the first
 * read has settled there is no revision to write against, and while a write is
 * out a second one would race it. Both cases leave `pending` in place, and both
 * re-enter here the moment they clear — {@link settleAdoption} and the resolve
 * below.
 */
function flushSync(
  sync: GridPreferenceSyncState,
  options?: { keepalive?: boolean }
): void {
  const context = sync.context;
  if (context === null || !(sync.adopted && !sync.inFlight)) {
    return;
  }
  const client = context.clientRef.current;
  if (client === null) {
    return;
  }
  const bytes = sync.pending;
  sync.pending = null;
  clearPendingTimer(sync);
  if (bytes === null) {
    return;
  }
  const value = parseJsonObject(bytes);
  if (value === null) {
    return;
  }
  if (!isWithinGridPreferenceValueCap(JSON.stringify(value))) {
    return;
  }
  if (canonicalJsonString(bytes) === sync.confirmed) {
    return;
  }
  sync.inFlight = true;
  writePreference({
    client,
    expectedRevision: sync.revision,
    keepalive: options?.keepalive,
    selector: context.selector,
    value,
  }).then((outcome) => {
    sync.inFlight = false;
    settleWrite({ bytes, context, outcome, sync });
    flushSync(sync);
  });
}

function settleWrite(input: {
  sync: GridPreferenceSyncState;
  context: GridPreferenceSyncContext;
  outcome: RemoteWriteOutcome;
  bytes: string;
}): void {
  const { sync, context, outcome, bytes } = input;
  if (outcome.status === "stored") {
    recordConfirmed(sync, outcome.revision, bytes);
    deliverIfLocalRecordDiverged(sync, context, bytes);
    return;
  }
  if (
    sync.cancelled ||
    (sync.pending !== null &&
      canonicalJsonString(sync.pending) !== sync.confirmed)
  ) {
    return;
  }
  if (outcome.status === "conflict") {
    recoverFromConflict(sync, context);
    return;
  }
  rollBack(sync.confirmedSerialized, context.deliver);
}

function recoverFromConflict(
  sync: GridPreferenceSyncState,
  context: GridPreferenceSyncContext
): void {
  const { clientRef, selector, deliver } = context;
  const client = clientRef.current;
  if (client === null) {
    return;
  }
  readPreference(client, selector).then((remote) => {
    if (sync.cancelled) {
      return;
    }
    if (remote !== null && remote.status === "found") {
      const serialized = JSON.stringify(remote.value);
      recordConfirmed(sync, remote.revision, serialized);
      toast.info(GRID_PREFERENCE_CONFLICT_MESSAGE);
      deliver(serialized);
      return;
    }
    sync.revision = null;
    rollBack(sync.confirmedSerialized, deliver);
  });
}

function settleAdoption(sync: GridPreferenceSyncState): void {
  sync.adopted = true;
  flushSync(sync);
}

function discardPending(sync: GridPreferenceSyncState): void {
  sync.pending = null;
  clearPendingTimer(sync);
}

function clearPendingTimer(sync: GridPreferenceSyncState): void {
  if (sync.timer !== null) {
    clearTimeout(sync.timer);
    sync.timer = null;
  }
}

function recordConfirmed(
  sync: GridPreferenceSyncState,
  revision: number,
  serialized: string
): void {
  sync.revision = revision;
  sync.confirmedSerialized = serialized;
  sync.confirmed = canonicalJsonString(serialized);
}

type RemoteWriteOutcome =
  | { status: "stored"; revision: number }
  | { status: "conflict" }
  | { status: "failed" };

async function readPreference(
  client: ApiClient,
  selector: GridPreferenceSelector
): Promise<GridPreferenceRemoteState | null> {
  try {
    const query = new URLSearchParams({ ...selector }).toString();
    const response = await client.get<unknown>(
      `${GRID_PREFERENCE_ROUTE}?${query}`
    );
    const parsed = gridPreferenceReadResponseSchema.safeParse(response);
    if (!parsed.success) {
      return null;
    }
    if (parsed.data.status === GridPreferenceReadStatus.Found) {
      return {
        revision: parsed.data.preference.revision,
        status: "found",
        value: parsed.data.preference.value,
      };
    }
    if (parsed.data.status === GridPreferenceReadStatus.Missing) {
      return { status: "missing" };
    }
    return null;
  } catch {
    return null;
  }
}

async function writePreference(input: {
  client: ApiClient;
  selector: GridPreferenceSelector;
  value: Record<string, unknown>;
  expectedRevision: number | null;
  keepalive?: boolean;
}): Promise<RemoteWriteOutcome> {
  const { client, selector, value, expectedRevision, keepalive } = input;
  try {
    const response = await client.post<unknown>(
      GRID_PREFERENCE_ROUTE,
      {
        ...selector,
        value,
        ...(expectedRevision === null ? {} : { expectedRevision }),
      },
      keepalive ? { keepalive } : undefined
    );
    const parsed = gridPreferenceUpsertResponseSchema.safeParse(response);
    return parsed.success
      ? { revision: parsed.data.preference.revision, status: "stored" }
      : { status: "failed" };
  } catch (error) {
    return isRevisionConflict(error)
      ? { status: "conflict" }
      : { status: "failed" };
  }
}

function isRevisionConflict(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error as { status: unknown }).status === CONFLICT_STATUS
  );
}

function rollBack(
  confirmedSerialized: string | null,
  deliver: (serialized: string) => void
): void {
  if (confirmedSerialized === null) {
    toast.error(GRID_PREFERENCE_WRITE_FAILED_MESSAGE);
    return;
  }
  toast.error(GRID_PREFERENCE_ROLLBACK_MESSAGE);
  deliver(confirmedSerialized);
}

function readRawStoredValue(key: string): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function runAdoption(input: {
  context: GridPreferenceSyncContext;
  remote: GridPreferenceRemoteState;
  sync: GridPreferenceSyncState;
}): void {
  const { context, remote, sync } = input;
  const { clientRef, deliver, selector, storageKey } = context;
  const plan = planGridPreferenceAdoption({
    localRaw: readRawStoredValue(storageKey),
    remote,
  });
  if (plan.kind === "adopt") {
    recordConfirmed(
      sync,
      remote.status === "found" ? remote.revision : 1,
      plan.serialized
    );
    discardPending(sync);
    settleAdoption(sync);
    deliver(plan.serialized);
    return;
  }
  if (plan.kind !== "import") {
    settleAdoption(sync);
    return;
  }
  const client = clientRef.current;
  if (client === null) {
    settleAdoption(sync);
    return;
  }
  const serialized = JSON.stringify(plan.value);
  sync.inFlight = true;
  writePreference({
    client,
    expectedRevision: null,
    selector,
    value: plan.value,
  }).then((outcome) => {
    sync.inFlight = false;
    if (outcome.status === "stored") {
      recordConfirmed(sync, outcome.revision, serialized);
    }
    settleAdoption(sync);
  });
}

function beginAdoption(sync: GridPreferenceSyncState): void {
  const context = sync.context;
  if (context === null || sync.adopted || sync.inFlight) {
    return;
  }
  const client = context.clientRef.current;
  if (client === null) {
    return;
  }
  sync.inFlight = true;
  readPreference(client, context.selector).then((remote) => {
    sync.inFlight = false;
    if (sync.cancelled) {
      return;
    }
    if (remote === null) {
      if (sync.pending !== null) {
        toast.error(GRID_PREFERENCE_WRITE_FAILED_MESSAGE);
      }
      return;
    }
    runAdoption({ context, remote, sync });
  });
}

function publishNow(sync: GridPreferenceSyncState): void {
  if (sync.adopted) {
    flushSync(sync);
    return;
  }
  beginAdoption(sync);
}

/**
 * ISS-14784: a sibling tab that mounted while this write was still debounced
 * adopted the account copy from BEFORE it, and its delivery rewrote the shared
 * `localStorage` record that this tab then adopted cross-tab. The account now
 * holds bytes no screen shows. Deliver them, so this screen takes them back and
 * its write reaches the sibling through the same record. Skipped while a newer
 * edit is queued: that write answers for the screen instead.
 */
function deliverIfLocalRecordDiverged(
  sync: GridPreferenceSyncState,
  context: GridPreferenceSyncContext,
  bytes: string
): void {
  if (sync.cancelled || sync.pending !== null) {
    return;
  }
  const local = readRawStoredValue(context.storageKey);
  if (local === null || canonicalJsonString(local) === sync.confirmed) {
    return;
  }
  context.deliver(bytes);
}
