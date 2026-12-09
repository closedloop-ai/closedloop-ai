export type BoundedRequestHandlerConfig = {
  connectionTimeout: number;
  socketTimeout: number;
  requestTimeout?: number;
  throwOnRequestTimeout?: boolean;
};

export const MAX_EFFECTIVE_IDLE_TIMEOUT_MS = 6000;

export type RequestBounds = {
  connectionTimeoutMs: number;
  idleTimeoutMs: number;
  totalTimeoutMs?: number;
};

export const CONTROL_PLANE_BOUNDS: RequestBounds = {
  connectionTimeoutMs: 3000,
  idleTimeoutMs: 5000,
  totalTimeoutMs: 10_000,
};

export const STREAMING_BOUNDS: RequestBounds = {
  connectionTimeoutMs: 10_000,
  idleTimeoutMs: 5000,
};

export function boundedRequestHandler(
  bounds: RequestBounds
): BoundedRequestHandlerConfig {
  if (bounds.idleTimeoutMs >= MAX_EFFECTIVE_IDLE_TIMEOUT_MS) {
    throw new RangeError(
      `idleTimeoutMs must be under ${MAX_EFFECTIVE_IDLE_TIMEOUT_MS}ms (got ${bounds.idleTimeoutMs}ms): the AWS SDK defers registering the idle listener at or above that and cancels it once response headers arrive, leaving a stalled body unbounded.`
    );
  }
  if (bounds.idleTimeoutMs <= 0) {
    throw new RangeError(
      `idleTimeoutMs must be positive (got ${bounds.idleTimeoutMs}ms); 0 disables the bound entirely.`
    );
  }
  if (bounds.connectionTimeoutMs <= 0) {
    throw new RangeError(
      `connectionTimeoutMs must be positive (got ${bounds.connectionTimeoutMs}ms); 0 disables the connect timer, and the idle timer cannot stand in for it — Node only arms a socket's timeout once the agent assigns one, so a request queued behind a saturated keep-alive agent waits with no bound at all.`
    );
  }

  if (bounds.totalTimeoutMs !== undefined && bounds.totalTimeoutMs <= 0) {
    throw new RangeError(
      `totalTimeoutMs must be positive when set (got ${bounds.totalTimeoutMs}ms); omit it to declare no elapsed ceiling. Smithy skips the timer entirely for 0 — a config that reads as an aborting ceiling and is not — and fires immediately for a negative value.`
    );
  }

  const config: BoundedRequestHandlerConfig = {
    connectionTimeout: bounds.connectionTimeoutMs,
    socketTimeout: bounds.idleTimeoutMs,
  };

  if (bounds.totalTimeoutMs !== undefined) {
    config.requestTimeout = bounds.totalTimeoutMs;
    config.throwOnRequestTimeout = true;
  }

  return config;
}
