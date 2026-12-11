import { buildDesktopClientAttributionHeaders } from "@repo/api/src/types/desktop-client-attribution";
import {
  KEYLESS_TELEMETRY_API_ROUTE_PREFIX,
  KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KEYLESS_TELEMETRY_MAX_BODY_BYTES,
  KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
  type KeylessTelemetrySignal,
  keylessTelemetrySignalPath,
} from "@repo/shared-platform/keyless-telemetry";
import { normalizeAndValidateOrigin } from "../settings/origin-policy.js";

export const REQUEST_TIMEOUT_MS = KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS * 2;

const DEFAULT_SHUTDOWN_DRAIN_MS = 1500;

const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;

export type TelemetrySessionContext = {
  appInstallationId: string;
  serviceVersion?: string;
  deploymentEnvironmentName?: string;
};

export type DesktopTelemetryTransport = {
  start: (context: TelemetrySessionContext) => void;
  stop: () => void | Promise<void>;
  flush: () => Promise<void>;
  export: (
    signal: KeylessTelemetrySignal,
    body: Uint8Array
  ) => Promise<boolean>;
};

export type KeylessTelemetryTransportDiagnostics = {
  inCooldown: boolean;
  sent: number;
  droppedOversize: number;
  droppedNoSession: number;
  droppedRateLimited: number;
  droppedCollectorUnavailable: number;
  droppedInvalid: number;
};

export type KeylessTelemetryTransportHandle = DesktopTelemetryTransport & {
  getDiagnostics: () => KeylessTelemetryTransportDiagnostics;
};

export type CreateApiOtlpTelemetryTransportOptions = {
  getApiOrigin: () => string;
  fetchFn?: typeof fetch;
  now?: () => number;
  shutdownDrainMs?: number;
};

type Counters = Omit<KeylessTelemetryTransportDiagnostics, "inCooldown">;

type CooldownCounter = "droppedRateLimited" | "droppedCollectorUnavailable";

export function createApiOtlpTelemetryTransport(
  options: CreateApiOtlpTelemetryTransportOptions
): KeylessTelemetryTransportHandle {
  return new ApiOtlpTelemetryTransport(options);
}

class ApiOtlpTelemetryTransport implements KeylessTelemetryTransportHandle {
  private readonly options: CreateApiOtlpTelemetryTransportOptions;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly inFlightExports = new Set<Promise<boolean>>();
  private context: TelemetrySessionContext | null = null;
  private stopped = true;
  private cooldownUntil = 0;
  private cooldownCounter: CooldownCounter = "droppedRateLimited";
  private readonly counters: Counters = {
    sent: 0,
    droppedOversize: 0,
    droppedNoSession: 0,
    droppedRateLimited: 0,
    droppedCollectorUnavailable: 0,
    droppedInvalid: 0,
  };

  constructor(options: CreateApiOtlpTelemetryTransportOptions) {
    this.options = options;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? Date.now;
  }

  start(context: TelemetrySessionContext): void {
    this.stopped = false;
    this.context = context;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.drainPendingExports();
    this.context = null;
  }

  flush(): Promise<void> {
    return this.drainPendingExports();
  }

  export(signal: KeylessTelemetrySignal, body: Uint8Array): Promise<boolean> {
    const pending = this.runExport(signal, body).catch(() => false);
    this.inFlightExports.add(pending);
    pending
      .finally(() => this.inFlightExports.delete(pending))
      .catch(() => undefined);
    return pending;
  }

  getDiagnostics(): KeylessTelemetryTransportDiagnostics {
    return {
      inCooldown: this.now() < this.cooldownUntil,
      ...this.counters,
    };
  }

  private async runExport(
    signal: KeylessTelemetrySignal,
    body: Uint8Array
  ): Promise<boolean> {
    const context = this.context;
    if (this.stopped || !context) {
      return false;
    }
    if (body.byteLength > KEYLESS_TELEMETRY_MAX_BODY_BYTES) {
      this.counters.droppedOversize += 1;
      return false;
    }
    if (this.now() < this.cooldownUntil) {
      this.counters[this.cooldownCounter] += 1;
      return false;
    }

    let origin: string;
    try {
      origin = normalizeAndValidateOrigin(this.options.getApiOrigin());
    } catch {
      this.counters.droppedNoSession += 1;
      return false;
    }

    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchFn(
        `${origin}${KEYLESS_TELEMETRY_API_ROUTE_PREFIX}${keylessTelemetrySignalPath(signal)}`,
        {
          method: "POST",
          headers: {
            ...buildDesktopClientAttributionHeaders({
              installationId: context.appInstallationId,
              clientVersion: context.serviceVersion,
            }),
            "content-type": KEYLESS_TELEMETRY_CONTENT_TYPE,
          },
          body: new Uint8Array(body),
          signal: timeout,
        }
      );
    } catch {
      if (timeout.aborted) {
        this.applyCooldown(null, "droppedCollectorUnavailable");
        this.counters.droppedCollectorUnavailable += 1;
      } else {
        this.counters.droppedNoSession += 1;
      }
      return false;
    }
    response.body?.cancel().catch(() => undefined);
    return this.settle(response);
  }

  private settle(response: Response): boolean {
    if (response.ok) {
      this.counters.sent += 1;
      return true;
    }
    if (response.status === HTTP_TOO_MANY_REQUESTS) {
      this.applyCooldown(
        response.headers.get("retry-after"),
        "droppedRateLimited"
      );
      this.counters.droppedRateLimited += 1;
      return false;
    }
    if (
      response.status === HTTP_NOT_FOUND ||
      response.status >= HTTP_SERVER_ERROR_MIN
    ) {
      this.applyCooldown(
        response.headers.get("retry-after"),
        "droppedCollectorUnavailable"
      );
      this.counters.droppedCollectorUnavailable += 1;
      return false;
    }
    this.counters.droppedInvalid += 1;
    return false;
  }

  private applyCooldown(
    retryAfter: string | null,
    counter: CooldownCounter
  ): void {
    const retryAfterSeconds = Number(retryAfter);
    const seconds =
      Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? retryAfterSeconds
        : KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS;
    const until = this.now() + seconds * 1000;
    if (until > this.cooldownUntil) {
      this.cooldownUntil = until;
      this.cooldownCounter = counter;
    }
  }

  private async drainPendingExports(): Promise<void> {
    if (this.inFlightExports.size === 0) {
      return;
    }
    await Promise.race([
      Promise.allSettled([...this.inFlightExports]),
      new Promise<void>((resolve) => {
        setTimeout(
          resolve,
          this.options.shutdownDrainMs ?? DEFAULT_SHUTDOWN_DRAIN_MS
        ).unref?.();
      }),
    ]);
  }
}

export function totalDroppedExports(
  diagnostics: KeylessTelemetryTransportDiagnostics
): number {
  return (
    diagnostics.droppedOversize +
    diagnostics.droppedNoSession +
    diagnostics.droppedRateLimited +
    diagnostics.droppedCollectorUnavailable +
    diagnostics.droppedInvalid
  );
}
