import { useCallback, useSyncExternalStore } from "react";
import type { SyncConsentRecord } from "../../../shared/sync-consent";
import { parseSyncConsentRecord } from "../../shared/sync-consent-record-boundary";
import {
  type BridgeStore,
  createBridgeStore,
} from "../../shared-agent-sessions/bridge-store";

type ConsentReadState = Readonly<{
  record: SyncConsentRecord | null;
  isResolved: boolean;
}>;

export type SyncConsentResolution = ConsentReadState &
  Readonly<{
    refresh: () => void;
  }>;

const UNRESOLVED: ConsentReadState = { record: null, isResolved: false };

const UNREADABLE: ConsentReadState = { record: null, isResolved: true };

function settledSyncConsentRecord(raw: unknown): ConsentReadState {
  const record = parseSyncConsentRecord(raw);
  return record ? { record, isResolved: true } : UNREADABLE;
}

function hasSyncConsentBridge(): boolean {
  return typeof window.desktopApi?.getSyncConsentRecord === "function";
}

function createSyncConsentStore(): BridgeStore<ConsentReadState> {
  return createBridgeStore<ConsentReadState>({
    hasBridge: hasSyncConsentBridge,
    pull: () =>
      window.desktopApi
        .getSyncConsentRecord()
        .then(settledSyncConsentRecord)
        .catch((): ConsentReadState => UNREADABLE),
    subscribe: (onChange) =>
      window.desktopApi.onSyncConsentRecordChanged?.((record) =>
        onChange(settledSyncConsentRecord(record))
      ),
    initial: UNRESOLVED,
    fallback: UNREADABLE,
  });
}

let syncConsentStoreInstance: BridgeStore<ConsentReadState> | null = null;

function syncConsentStore(): BridgeStore<ConsentReadState> {
  syncConsentStoreInstance ??= createSyncConsentStore();
  return syncConsentStoreInstance;
}

const subscribeToSyncConsent = (onStoreChange: () => void) =>
  syncConsentStore().subscribe(onStoreChange);

const getSyncConsentSnapshot = () => syncConsentStore().getSnapshot();

export function useSyncConsentRecord(
  authedUserId: string | null
): SyncConsentResolution {
  const device = useDeviceSyncConsentRecord();
  return authedUserId ? device : { ...UNREADABLE, refresh: device.refresh };
}

export function useDeviceSyncConsentRecord(): SyncConsentResolution {
  const shared = useSyncExternalStore(
    subscribeToSyncConsent,
    getSyncConsentSnapshot
  );
  const refresh = useCallback(() => {
    syncConsentStore().refresh();
  }, []);
  return { ...shared, refresh };
}
