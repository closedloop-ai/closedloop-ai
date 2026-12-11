import { randomUUID } from "node:crypto";
import {
  KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KEYLESS_TELEMETRY_MAX_BODY_BYTES,
  KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
  KeylessTelemetryRejectionReason,
  KeylessTelemetrySignal,
  keylessTelemetrySignalPath,
} from "@closedloop-ai/shared-platform/keyless-telemetry";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import type { Server, Socket } from "socket.io";
import { z } from "zod";
import { createConcurrencyLimiter } from "./concurrency-limiter";
import { attachSocketErrorLogging } from "./error-listeners.js";
import {
  KEYLESS_TELEMETRY_COLLECTOR_DIAGNOSTIC_MAX_BYTES,
  KEYLESS_TELEMETRY_EXPORT_EVENT,
  KEYLESS_TELEMETRY_HANDSHAKE_EVENT,
  KEYLESS_TELEMETRY_INSTALLATION_RATE_LIMIT_PER_MINUTE,
  KEYLESS_TELEMETRY_IP_RATE_LIMIT_PER_MINUTE,
  KEYLESS_TELEMETRY_MAX_ACTIVE_SESSIONS,
  KEYLESS_TELEMETRY_NAMESPACE,
  KEYLESS_TELEMETRY_SESSION_RATE_LIMIT_PER_MINUTE,
  KEYLESS_TELEMETRY_SESSION_TTL_MS,
  type KeylessTelemetryExportAck,
  type KeylessTelemetrySessionAck,
  validateKeylessTelemetryEnvelope,
  validateKeylessTelemetrySessionRequest,
} from "./keyless-telemetry-socket-contract";
import { createRateLimiter } from "./rate-limiter";

const MAX_SESSIONS_PER_SOCKET = 8;

const DEFAULT_MAX_INFLIGHT_EXPORTS = 256;

const DEFAULT_MAX_CONNECTIONS = 3000;

const DEFAULT_TRUSTED_PROXY_HOPS = 0;

const sessionIdSchema = z.object({
  sessionId: z.string().min(1).max(256),
});

function defaultFetch(
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: Uint8Array;
    signal: AbortSignal;
  }
): Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  body?: { cancel: () => Promise<void> } | null;
}> {
  return fetch(input, { ...init, body: init.body as BodyInit });
}

type FetchImpl = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: Uint8Array;
    signal: AbortSignal;
  }
) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  body?: { cancel: () => Promise<void> } | null;
}>;

export type KeylessTelemetryConfig = {
  collectorUrl: string | null | undefined;
  allowPrivateCollector: boolean;
  isProduction: boolean;
  fetchImpl?: FetchImpl;
  sessionTtlMs?: number;
  sweepIntervalMs?: number;
  maxActiveSessions?: number;
  sessionRateLimitPerMinute?: number;
  installRateLimitPerMinute?: number;
  ipRateLimitPerMinute?: number;
  maxInflightExports?: number;
  maxConnections?: number;
  trustedProxyHops?: number;
};

export type KeylessTelemetryNamespaceHandle = {
  activeSessions: () => number;
  activeConnections: () => number;
  inFlightExports: () => number;
  close: () => void;
};

type Session = {
  appInstallationId: string;
  expiresAt: number;
};

type ResolvedCollector = { ok: true; origin: string } | { ok: false };

const DEFAULT_SWEEP_INTERVAL_MS = 60_000;
const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function extractSessionId(payload: unknown): string | null {
  const result = sessionIdSchema.safeParse(payload);
  return result.success ? result.data.sessionId : null;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) {
    return true;
  }
  if (host.startsWith("[") && host.endsWith("]")) {
    const v6 = host.slice(1, -1);
    return (
      v6 === "::1" ||
      v6 === "::" ||
      v6.startsWith("fc") ||
      v6.startsWith("fd") ||
      v6.startsWith("fe80") ||
      v6.startsWith("::ffff:")
    );
  }
  const ipv4 = IPV4_REGEX.exec(host);
  if (!ipv4) {
    return false;
  }
  const octets = ipv4.slice(1).map(Number);
  if (octets.some((o) => o > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 10 || a === 127 || a === 0) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  return false;
}

export function resolveCollectorOrigin(
  config: Pick<
    KeylessTelemetryConfig,
    "collectorUrl" | "allowPrivateCollector" | "isProduction"
  >
): ResolvedCollector {
  const raw = config.collectorUrl?.trim();
  if (!raw) {
    return { ok: false };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false };
  }
  if (
    config.isProduction &&
    !config.allowPrivateCollector &&
    isPrivateOrLoopbackHost(url.hostname)
  ) {
    return { ok: false };
  }
  return { ok: true, origin: `${url.protocol}//${url.host}` };
}

async function readCappedText(res: {
  text: () => Promise<string>;
}): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, KEYLESS_TELEMETRY_COLLECTOR_DIAGNOSTIC_MAX_BYTES);
  } catch {
    return "";
  }
}

async function proxyToCollector(
  origin: string,
  signal: KeylessTelemetrySignal,
  body: Uint8Array,
  fetchImpl: FetchImpl
): Promise<KeylessTelemetryExportAck> {
  const url = `${origin}${keylessTelemetrySignalPath(signal)}`;
  let res: Awaited<ReturnType<FetchImpl>>;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": KEYLESS_TELEMETRY_CONTENT_TYPE },
      body,
      signal: AbortSignal.timeout(KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : undefined;
    if (name === "TimeoutError") {
      return {
        accepted: false,
        reason: KeylessTelemetryRejectionReason.RequestTimeout,
        retryAfterSeconds: KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
      };
    }
    return {
      accepted: false,
      reason: KeylessTelemetryRejectionReason.CollectorUnavailable,
      retryAfterSeconds: KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
    };
  }

  if (res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return { accepted: true };
  }

  const diagnostic = await readCappedText(res);
  if (res.status >= 400 && res.status < 500) {
    log.warn("keyless telemetry: collector rejected payload", {
      status: res.status,
      diagnosticBytes: diagnostic.length,
    });
    return {
      accepted: false,
      reason: KeylessTelemetryRejectionReason.OtlpRejected,
    };
  }
  log.warn("keyless telemetry: collector unavailable", {
    status: res.status,
    diagnosticBytes: diagnostic.length,
  });
  return {
    accepted: false,
    reason: KeylessTelemetryRejectionReason.CollectorUnavailable,
    retryAfterSeconds: KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
  };
}

function ack<T>(callback: unknown, response: T): void {
  if (typeof callback === "function") {
    (callback as (value: T) => void)(response);
  }
}

function rateLimited(): KeylessTelemetryExportAck {
  return {
    accepted: false,
    reason: KeylessTelemetryRejectionReason.RateLimited,
    retryAfterSeconds: KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
  };
}

type KeylessCapacityMetric = {
  metric:
    | "keyless_telemetry_connection_rejected"
    | "keyless_telemetry_export_shed";
  reason: "at_connection_capacity" | "backpressure";
  count: 1;
};

function emitCapacityMetric(metric: KeylessCapacityMetric): void {
  try {
    emitTelemetryMetric(metric);
  } catch (error) {
    log.warn("keyless telemetry: capacity metric emit failed", {
      metric: metric.metric,
      reason: metric.reason,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

type HandshakeLike = {
  address?: string;
  headers: Record<string, string | string[] | undefined>;
};

export function deriveClientIp(
  handshake: HandshakeLike,
  trustedProxyHops: number
): string {
  const peer = handshake.address || "unknown";
  if (trustedProxyHops <= 0) {
    return peer;
  }
  const raw = handshake.headers["x-forwarded-for"];
  const joined = Array.isArray(raw) ? raw.join(",") : raw;
  if (!joined) {
    return peer;
  }
  const parts = joined
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const index = parts.length - trustedProxyHops;
  if (index < 0 || index >= parts.length) {
    return peer;
  }
  return parts[index] || peer;
}

export function registerKeylessTelemetryNamespace(
  io: Server,
  config: KeylessTelemetryConfig
): KeylessTelemetryNamespaceHandle {
  const fetchImpl = config.fetchImpl ?? defaultFetch;
  const sessionTtlMs = config.sessionTtlMs ?? KEYLESS_TELEMETRY_SESSION_TTL_MS;
  const maxActiveSessions =
    config.maxActiveSessions ?? KEYLESS_TELEMETRY_MAX_ACTIVE_SESSIONS;
  const maxConnections = config.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
  const trustedProxyHops = Math.max(
    0,
    config.trustedProxyHops ?? DEFAULT_TRUSTED_PROXY_HOPS
  );
  const collectorLimiter = createConcurrencyLimiter(
    config.maxInflightExports ?? DEFAULT_MAX_INFLIGHT_EXPORTS
  );

  let activeConnections = 0;

  const collector = resolveCollectorOrigin(config);
  if (!collector.ok) {
    log.warn(
      "keyless telemetry: RELAY_OTLP_COLLECTOR_URL unset/invalid — ingress mounted but exports fail closed (collector_unavailable)"
    );
  }

  const sessions = new Map<string, Session>();
  const ipLimiter = createRateLimiter(
    config.ipRateLimitPerMinute ?? KEYLESS_TELEMETRY_IP_RATE_LIMIT_PER_MINUTE
  );
  const sessionLimiter = createRateLimiter(
    config.sessionRateLimitPerMinute ??
      KEYLESS_TELEMETRY_SESSION_RATE_LIMIT_PER_MINUTE
  );
  const installLimiter = createRateLimiter(
    config.installRateLimitPerMinute ??
      KEYLESS_TELEMETRY_INSTALLATION_RATE_LIMIT_PER_MINUTE
  );

  function dropSession(sessionId: string): void {
    sessions.delete(sessionId);
    sessionLimiter.remove(sessionId);
  }

  const namespace = io.of(KEYLESS_TELEMETRY_NAMESPACE);

  namespace.on("connection", (socket: Socket) => {
    if (activeConnections >= maxConnections) {
      emitCapacityMetric({
        metric: "keyless_telemetry_connection_rejected",
        reason: "at_connection_capacity",
        count: 1,
      });
      log.warn("keyless telemetry: at connection capacity, rejecting socket", {
        activeConnections,
        maxConnections,
      });
      socket.disconnect();
      return;
    }
    activeConnections += 1;

    const ip = deriveClientIp(socket.handshake, trustedProxyHops);
    const ownedSessions = new Set<string>();

    attachSocketErrorLogging(socket);

    socket.on(KEYLESS_TELEMETRY_HANDSHAKE_EVENT, (payload, callback) => {
      if (ipLimiter.isRateLimited(ip)) {
        ack<KeylessTelemetrySessionAck>(callback, {
          accepted: false,
          reason: KeylessTelemetryRejectionReason.RateLimited,
        });
        return;
      }

      const validation = validateKeylessTelemetrySessionRequest(payload);
      if (!validation.ok) {
        ack<KeylessTelemetrySessionAck>(callback, {
          accepted: false,
          reason: validation.reason,
        });
        return;
      }

      for (const id of ownedSessions) {
        if (!sessions.has(id)) {
          ownedSessions.delete(id);
        }
      }
      if (ownedSessions.size >= MAX_SESSIONS_PER_SOCKET) {
        ack<KeylessTelemetrySessionAck>(callback, {
          accepted: false,
          reason: KeylessTelemetryRejectionReason.AtCapacity,
        });
        return;
      }

      if (sessions.size >= maxActiveSessions) {
        log.warn("keyless telemetry: at capacity, rejecting session", {
          activeSessions: sessions.size,
        });
        ack<KeylessTelemetrySessionAck>(callback, {
          accepted: false,
          reason: KeylessTelemetryRejectionReason.AtCapacity,
        });
        return;
      }

      const sessionId = randomUUID();
      sessions.set(sessionId, {
        appInstallationId: validation.request.appInstallationId,
        expiresAt: Date.now() + sessionTtlMs,
      });
      ownedSessions.add(sessionId);

      ack<KeylessTelemetrySessionAck>(callback, {
        accepted: true,
        sessionId,
        exportEvent: KEYLESS_TELEMETRY_EXPORT_EVENT,
        acceptedSignals: Object.values(KeylessTelemetrySignal),
        maxBodyBytes: KEYLESS_TELEMETRY_MAX_BODY_BYTES,
        ttlMs: sessionTtlMs,
      });
    });

    const resolveExportSession = (
      payload: unknown
    ):
      | { ok: true; session: Session }
      | { ok: false; ack: KeylessTelemetryExportAck } => {
      if (ipLimiter.isRateLimited(ip)) {
        return { ok: false, ack: rateLimited() };
      }

      const sessionId = extractSessionId(payload);
      if (!sessionId) {
        return {
          ok: false,
          ack: {
            accepted: false,
            reason: KeylessTelemetryRejectionReason.InvalidRequest,
          },
        };
      }

      const session = sessions.get(sessionId);
      if (!session || session.expiresAt <= Date.now()) {
        if (session) {
          dropSession(sessionId);
          ownedSessions.delete(sessionId);
        }
        return {
          ok: false,
          ack: {
            accepted: false,
            reason: KeylessTelemetryRejectionReason.InvalidSession,
          },
        };
      }

      if (
        sessionLimiter.isRateLimited(sessionId) ||
        installLimiter.isRateLimited(session.appInstallationId)
      ) {
        return { ok: false, ack: rateLimited() };
      }

      return { ok: true, session };
    };

    const handleExport = async (
      payload: unknown
    ): Promise<KeylessTelemetryExportAck> => {
      const resolved = resolveExportSession(payload);
      if (!resolved.ok) {
        return resolved.ack;
      }

      const envelope = validateKeylessTelemetryEnvelope(payload);
      if (!envelope.ok) {
        return { accepted: false, reason: envelope.reason };
      }

      if (!collector.ok) {
        return {
          accepted: false,
          reason: KeylessTelemetryRejectionReason.CollectorUnavailable,
          retryAfterSeconds: KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
        };
      }

      if (!collectorLimiter.tryAcquire()) {
        emitCapacityMetric({
          metric: "keyless_telemetry_export_shed",
          reason: "backpressure",
          count: 1,
        });
        return rateLimited();
      }
      try {
        return await proxyToCollector(
          collector.origin,
          envelope.envelope.signal,
          envelope.envelope.body,
          fetchImpl
        );
      } finally {
        collectorLimiter.release();
      }
    };

    socket.on(KEYLESS_TELEMETRY_EXPORT_EVENT, (payload, callback) => {
      handleExport(payload)
        .then((response) => ack<KeylessTelemetryExportAck>(callback, response))
        .catch((error) => {
          log.error("keyless telemetry: proxy failed unexpectedly", {
            error: error instanceof Error ? error.message : "unknown",
          });
          ack<KeylessTelemetryExportAck>(callback, {
            accepted: false,
            reason: KeylessTelemetryRejectionReason.CollectorUnavailable,
            retryAfterSeconds: KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
          });
        });
    });

    socket.on("disconnect", () => {
      activeConnections = Math.max(0, activeConnections - 1);
      for (const sessionId of ownedSessions) {
        dropSession(sessionId);
      }
      ownedSessions.clear();
    });
  });

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [sessionId, session] of sessions) {
      if (session.expiresAt <= now) {
        dropSession(sessionId);
      }
    }
    ipLimiter.prune();
    sessionLimiter.prune();
    installLimiter.prune();
  }, config.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS);
  sweep.unref?.();

  return {
    activeSessions: () => sessions.size,
    activeConnections: () => activeConnections,
    inFlightExports: () => collectorLimiter.inFlight(),
    close: () => clearInterval(sweep),
  };
}
