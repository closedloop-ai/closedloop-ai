import { log } from "@repo/observability/log";
import { errorCode } from "../storage/error-code";

export const DocSyncDependency = { Database: "database" } as const;

export const DOC_SYNC_DEPENDENCY_LOST_EVENT = "doc_sync.dependency_lost";
export const DOC_SYNC_DEPENDENCY_RESTORED_EVENT =
  "doc_sync.dependency_restored";

export const HEALTH_PROBE_TIMEOUT_MS = 2000;
export const HEALTH_PROBE_INTERVAL_MS = 15_000;

type HealthVerdict = { ok: boolean };
type HealthProbe = { check: () => Promise<HealthVerdict> };

export function createHealthProbe({
  ping,
  timeoutMs = HEALTH_PROBE_TIMEOUT_MS,
}: {
  ping: () => Promise<void>;
  timeoutMs?: number;
}): HealthProbe {
  let lastOk: boolean | undefined;
  let pendingPing: Promise<string | undefined> | undefined;

  const pingOnce = (): Promise<string | undefined> => {
    pendingPing ??= new Promise<void>((resolve) => resolve(ping()))
      .then(
        () => undefined,
        (error: unknown) => errorCode(error)
      )
      .finally(() => {
        pendingPing = undefined;
      });
    return pendingPing;
  };

  const record = (failureCode: string | undefined): HealthVerdict => {
    const ok = failureCode === undefined;
    if (!ok && lastOk !== false) {
      log.error("Doc sync dependency lost", {
        event: DOC_SYNC_DEPENDENCY_LOST_EVENT,
        dependency: DocSyncDependency.Database,
        code: failureCode,
      });
    }
    if (ok && lastOk !== true) {
      log.info("Doc sync dependency restored", {
        event: DOC_SYNC_DEPENDENCY_RESTORED_EVENT,
        dependency: DocSyncDependency.Database,
      });
    }
    lastOk = ok;
    return { ok };
  };

  return {
    check: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT_CODE), timeoutMs);
      });
      try {
        return record(await Promise.race([pingOnce(), timedOut]));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function startHealthProbe({
  ping,
  intervalMs = HEALTH_PROBE_INTERVAL_MS,
  timeoutMs,
}: {
  ping: () => Promise<void>;
  intervalMs?: number;
  timeoutMs?: number;
}): () => void {
  const probe = createHealthProbe({ ping, timeoutMs });
  const check = () => {
    probe.check();
  };
  check();
  const timer = setInterval(check, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

export const TIMEOUT_CODE = "timeout";
