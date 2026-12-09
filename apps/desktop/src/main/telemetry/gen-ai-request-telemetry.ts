import { CODEX_AUTO_REVIEW_LABEL } from "@repo/lib/harness/codex/codex-session-meta";
import {
  Harness,
  type NormalizedSession,
  type NormalizedTokenRecord,
} from "@repo/lib/harness/types";
import { type BillingMode, isSubscription } from "../../shared/billing-mode.js";
import { codexBurstWindowMs } from "../../shared/codex-burst-window.js";
import {
  type EstimateTokenCostInput,
  estimateTokenCost,
} from "../../shared/token-cost.js";
import { detectBillingModeNonBlocking } from "../cost/billing-mode-detector.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { DesktopOtelRuntime } from "./app-otel-runtime.js";
import {
  buildGenAiRequestAttributes,
  type DesktopGenAiRequestEventInput,
} from "./app-otel-runtime-gen-ai.js";
import { reportCollectorRecordsDropped } from "./collector-records-dropped-telemetry.js";
import { CollectorRecordsDroppedReason } from "./telemetry-protocol.js";

const SEEN_REQUEST_CAPACITY = 4096;
const PENDING_REQUEST_CAPACITY = 256;

const MAX_FUTURE_SKEW_MS = 60_000;

const CLAUDE_SETTLE_MS = 120_000;
const SETTLE_SWEEP_MS = 30_000;

const DEFERRED_OBSERVATION_CAPACITY = 64;

const LOG_TAG = "gen-ai-request-telemetry";

const PER_REQUEST_SERIES_HARNESSES: ReadonlySet<Harness> = new Set([
  Harness.Claude,
  Harness.Codex,
]);

type GenAiRequestSink = Pick<DesktopOtelRuntime, "emitGenAiRequestEvent">;

type Candidate = {
  key: string;
  record: NormalizedTokenRecord;
  atMs: number;
  withCost: boolean;
};

type UnpricedCandidate = Omit<Candidate, "withCost">;

type HeldRequest = Candidate & { usage: string; changedAtMs: number };

type Observation = {
  session: LiveSession;
  harness: Harness;
  atMs: number;
  binding: number;
};

export type GenAiRequestTelemetry = {
  bindRuntime: (runtime: GenAiRequestSink | null) => void;
  observeLiveSession: (session: LiveSession, harness: Harness) => void;
};

export function createGenAiRequestTelemetry(
  options: {
    now?: () => number;
    capacity?: number;
    heldCapacity?: number;
    deferredCapacity?: number;
    detectBillingMode?: (
      harness: Harness,
      model: string | null
    ) => BillingMode | Promise<BillingMode>;
    log?: (message: string) => void;
  } = {}
): GenAiRequestTelemetry {
  const now = options.now ?? Date.now;
  const detectMode = options.detectBillingMode ?? detectBillingModeNonBlocking;
  const log =
    options.log ?? ((message: string) => gatewayLog.warn(LOG_TAG, message));
  const capacity = Math.max(1, options.capacity ?? SEEN_REQUEST_CAPACITY);
  const heldCapacity = Math.max(
    1,
    options.heldCapacity ?? PENDING_REQUEST_CAPACITY
  );
  const deferredCapacity = Math.max(
    1,
    options.deferredCapacity ?? DEFERRED_OBSERVATION_CAPACITY
  );
  let sink: GenAiRequestSink | null = null;
  let binding = 0;
  let cutoffMs = Number.POSITIVE_INFINITY;
  let sweep: ReturnType<typeof setInterval> | null = null;
  let refused = 0;
  let probing = false;
  const seen = new Map<string, number>();
  const held = new Map<string, HeldRequest>();
  const deferred: Observation[] = [];

  return {
    bindRuntime(runtime) {
      if (sweep) {
        clearInterval(sweep);
        sweep = null;
      }
      sink = runtime;
      binding++;
      cutoffMs = now();
      seen.clear();
      held.clear();
      deferred.length = 0;
      if (runtime) {
        sweep = setInterval(() => {
          if (probing) {
            return;
          }
          shipSettled(now());
          reportRefused();
        }, SETTLE_SWEEP_MS);
        sweep.unref?.();
      }
    },
    observeLiveSession(session, harness) {
      if (!(sink && PER_REQUEST_SERIES_HARNESSES.has(harness))) {
        return;
      }
      const observation: Observation = {
        session: {
          sessionId: session.sessionId,
          model: session.model,
          startedAt: session.startedAt,
          tokenSeries: session.tokenSeries,
        },
        harness,
        atMs: now(),
        binding,
      };
      if (probing) {
        defer(observation);
      } else {
        observe(observation);
      }
    },
  };

  function observe(observation: Observation): void {
    const candidates = unseenCandidates(observation);
    if (candidates.length === 0) {
      finish(observation, candidates, false);
      return;
    }
    const mode = detectMode(observation.harness, observation.session.model);
    if (typeof mode === "string") {
      finish(observation, candidates, sendsCost(mode));
      return;
    }
    probing = true;
    mode
      .then((resolved) => {
        if (observation.binding === binding) {
          finish(observation, candidates, sendsCost(resolved));
        }
      })
      .catch(logDroppedObservation)
      .finally(() => {
        probing = false;
        drainDeferred();
      });
  }

  function logDroppedObservation(error: unknown): void {
    log(
      `gen_ai request telemetry dropped an observation: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  function defer(observation: Observation): void {
    const queued = deferred.findIndex(
      (entry) =>
        entry.harness === observation.harness &&
        entry.session.sessionId === observation.session.sessionId
    );
    if (queued >= 0) {
      deferred.splice(queued, 1);
    }
    deferred.push(observation);
    if (deferred.length > deferredCapacity) {
      deferred.shift();
      log(
        "gen_ai request telemetry dropped a queued observation: the queue behind a billing-mode probe is full"
      );
    }
  }

  function drainDeferred(): void {
    for (
      let next = deferred.shift();
      next !== undefined;
      next = probing ? undefined : deferred.shift()
    ) {
      if (next.binding === binding) {
        try {
          observe(next);
        } catch (error) {
          logDroppedObservation(error);
        }
      }
    }
  }

  function finish(
    observation: Observation,
    candidates: readonly UnpricedCandidate[],
    withCost: boolean
  ): void {
    const priced = candidates.map((candidate) => ({ ...candidate, withCost }));
    if (observation.harness === Harness.Claude) {
      holdUntilSettled(priced, observation.atMs);
    } else {
      shipOutsideOpenReplayWindow(
        observation.session,
        priced,
        observation.atMs
      );
    }
    shipSettled(observation.atMs);
    reportRefused();
  }

  function unseenCandidates({
    session,
    atMs: nowMs,
  }: Observation): UnpricedCandidate[] {
    const latestAcceptedMs = nowMs + MAX_FUTURE_SKEW_MS;
    const candidates: UnpricedCandidate[] = [];
    const occurrences = new Map<string, number>();
    for (const record of session.tokenSeries) {
      const key = requestKey(session.sessionId, record, occurrences);
      const atMs = Date.parse(record.timestamp);
      if (
        atMs >= cutoffMs &&
        atMs <= latestAcceptedMs &&
        hasRealModel(record) &&
        !seen.has(key)
      ) {
        candidates.push({ key, record, atMs });
      }
    }
    return candidates;
  }

  function sendsCost(mode: BillingMode): boolean {
    return !isSubscription(mode);
  }

  function shipOutsideOpenReplayWindow(
    session: LiveSession,
    candidates: readonly Candidate[],
    nowMs: number
  ): void {
    const windowEndMs =
      Date.parse(session.startedAt ?? "") + codexBurstWindowMs();
    const windowOpen = nowMs < windowEndMs;
    for (const candidate of candidates) {
      if (!(windowOpen && candidate.atMs < windowEndMs)) {
        ship(candidate);
      }
    }
  }

  function holdUntilSettled(
    candidates: readonly Candidate[],
    nowMs: number
  ): void {
    const latestByStream = new Map<string, number>();
    for (const { record, atMs } of candidates) {
      const stream = record.subagentId ?? "";
      latestByStream.set(
        stream,
        Math.max(latestByStream.get(stream) ?? atMs, atMs)
      );
    }
    for (const candidate of candidates) {
      const latestMs = latestByStream.get(candidate.record.subagentId ?? "");
      if (latestMs !== undefined && candidate.atMs < latestMs) {
        ship(candidate);
      } else {
        hold(candidate, nowMs);
      }
    }
  }

  function hold(candidate: Candidate, nowMs: number): void {
    const usage = usageSignature(candidate.record);
    if (held.get(candidate.key)?.usage === usage) {
      return;
    }
    held.delete(candidate.key);
    held.set(candidate.key, { ...candidate, usage, changedAtMs: nowMs });
    if (held.size <= heldCapacity) {
      return;
    }
    const oldest = held.values().next();
    if (!oldest.done) {
      ship(oldest.value);
    }
  }

  function shipSettled(nowMs: number): void {
    for (const request of [...held.values()]) {
      if (nowMs - request.changedAtMs >= CLAUDE_SETTLE_MS) {
        ship(request);
      }
    }
  }

  function ship({ key, record, atMs, withCost }: Candidate): void {
    held.delete(key);
    if (!sink) {
      return;
    }
    remember(key, atMs);
    const input = toGenAiRequestInput(record, atMs, withCost);
    if (isEmittable(input)) {
      sink.emitGenAiRequestEvent(input);
    } else {
      refused++;
    }
  }

  function reportRefused(): void {
    reportCollectorRecordsDropped({
      reason: CollectorRecordsDroppedReason.GenAiRequestRefused,
      count: refused,
    });
    refused = 0;
  }

  function remember(key: string, atMs: number): void {
    seen.set(key, atMs);
    if (seen.size <= capacity) {
      return;
    }
    let oldestKey = key;
    let oldestMs = atMs;
    for (const [seenKey, seenMs] of seen) {
      if (seenMs < oldestMs) {
        oldestKey = seenKey;
        oldestMs = seenMs;
      }
    }
    seen.delete(oldestKey);
    cutoffMs = Math.max(cutoffMs, oldestMs + 1);
  }
}

export const genAiRequestTelemetry = createGenAiRequestTelemetry();

function hasRealModel(record: NormalizedTokenRecord): boolean {
  return !record.inferred && record.model !== CODEX_AUTO_REVIEW_LABEL;
}

function requestKey(
  sessionId: string,
  record: NormalizedTokenRecord,
  occurrences: Map<string, number>
): string {
  const base = [sessionId, record.timestamp, record.model].join("\u0000");
  const occurrence = occurrences.get(base) ?? 0;
  occurrences.set(base, occurrence + 1);
  return `${base}\u0000${occurrence}`;
}

function usageSignature(record: NormalizedTokenRecord): string {
  return [
    record.input,
    record.output,
    record.cacheRead,
    record.cacheWrite,
  ].join(":");
}

function toGenAiRequestInput(
  record: NormalizedTokenRecord,
  atUnixMs: number,
  withCost: boolean
): DesktopGenAiRequestEventInput {
  const costInput: EstimateTokenCostInput = {
    model: record.model,
    inputTokens: record.input,
    outputTokens: record.output,
    cacheReadTokens: record.cacheRead,
    cacheWriteTokens: record.cacheWrite,
    ...(record.cacheWriteTtl
      ? { cacheWrite1hTokens: record.cacheWriteTtl.oneH }
      : {}),
    observedAt: record.timestamp,
  };
  const estimate = estimateTokenCost(costInput);
  return {
    model: record.model,
    inputTokens: record.input,
    outputTokens: record.output,
    cacheReadInputTokens: record.cacheRead,
    cacheCreationInputTokens: record.cacheWrite,
    atUnixMs,
    ...(withCost && estimate && !estimate.unknownModelFallbackApplied
      ? { costUsd: estimate.costUsd }
      : {}),
  };
}

function isEmittable(input: DesktopGenAiRequestEventInput): boolean {
  try {
    buildGenAiRequestAttributes(input);
    return true;
  } catch {
    return false;
  }
}

type LiveSession = Pick<
  NormalizedSession,
  "sessionId" | "model" | "startedAt" | "tokenSeries"
>;
