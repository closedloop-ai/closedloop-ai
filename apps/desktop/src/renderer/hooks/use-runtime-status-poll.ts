import { useEffect, useState } from "react";
import type { CloudSyncProgress } from "./use-cloud-sync-progress";
import type { FileAccessBlock } from "./use-file-access-blocks";
import type { IngestProgress } from "./use-ingest-progress";

const INGEST_POLL_MS = 1000;

type RuntimeStatusPayload = {
  ingest?: IngestProgress | null;
  maintenance?: unknown;
  cloudStatus?: unknown;
  cloudSync?: CloudSyncProgress | null;
  cloudReadReadiness?: unknown;
  fileAccessBlocks?: FileAccessBlock[] | null;
  agentMonitor?: unknown;
  computeTargetLinkBlock?: unknown;
};

export function readRuntimeStatus(status: unknown): RuntimeStatusPayload {
  return typeof status === "object" && status !== null
    ? (status as RuntimeStatusPayload)
    : {};
}

type RuntimeStatusListener = (status: unknown) => void;
const runtimeStatusListeners = new Set<RuntimeStatusListener>();
let runtimeStatusInterval: number | null = null;
let lastRuntimeStatus: unknown;
let hasRuntimeStatus = false;

function emitRuntimeStatus(status: unknown): void {
  lastRuntimeStatus = status;
  hasRuntimeStatus = true;
  for (const listener of runtimeStatusListeners) {
    listener(status);
  }
}

function pollRuntimeStatusOnce(): void {
  const pending = window.desktopApi?.getRuntimeStatus?.();
  pending?.then(emitRuntimeStatus).catch(() => undefined);
}

/** Observe the shared runtime poll without creating a second timer. */
export function subscribeRuntimeStatus(
  listener: RuntimeStatusListener
): () => void {
  runtimeStatusListeners.add(listener);
  if (hasRuntimeStatus) {
    listener(lastRuntimeStatus);
  }
  if (runtimeStatusInterval === null) {
    pollRuntimeStatusOnce();
    runtimeStatusInterval = window.setInterval(
      pollRuntimeStatusOnce,
      INGEST_POLL_MS
    );
  }
  return () => {
    runtimeStatusListeners.delete(listener);
    if (runtimeStatusListeners.size === 0 && runtimeStatusInterval !== null) {
      window.clearInterval(runtimeStatusInterval);
      runtimeStatusInterval = null;
    }
  };
}

export function useRuntimeStatusValue<T>(
  active: boolean,
  parse: (status: unknown) => T | null
): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    if (!active) {
      return;
    }
    let cancelled = false;
    const unsubscribe = subscribeRuntimeStatus((status) => {
      if (!cancelled) {
        setValue(parse(status));
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [active, parse]);
  return value;
}

export function __resetRuntimeStatusPollForTests(): void {
  runtimeStatusListeners.clear();
  if (runtimeStatusInterval !== null) {
    globalThis.clearInterval(runtimeStatusInterval);
    runtimeStatusInterval = null;
  }
  lastRuntimeStatus = undefined;
  hasRuntimeStatus = false;
}
