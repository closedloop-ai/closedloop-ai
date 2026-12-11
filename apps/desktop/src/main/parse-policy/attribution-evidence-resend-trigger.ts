import { randomUUID } from "node:crypto";
import { FEATURE_FLAG_ASSIGNMENT_REFRESH_INTERVAL_MS } from "../auth/desktop-feature-flag-account-boundary.js";
import { subscribeToDesktopMainFeatureFlagAssignment } from "../auth/desktop-feature-flag-assignment.js";
import {
  ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP,
  ATTRIBUTION_EVIDENCE_RESEND_GATE_MARGIN_MS,
  ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP,
  ATTRIBUTION_EVIDENCE_RESEND_STORE_OP,
  attributionEvidenceResendPendingSchema,
  attributionEvidenceResendResultSchema,
} from "../database/attribution-evidence-resend-contract.js";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import {
  attributionOwnersDerived,
  subscribeAttributionOwnersDerived,
} from "./attribution-owners-derived.js";
import { effectiveParsePolicy } from "./effective-parse-policy.js";
import { readAttributionEvidenceVerdict } from "./parse-policy-resolver.js";

export const ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS = 120_000;

export const ATTRIBUTION_EVIDENCE_RESEND_MAX_JITTER_MS = 13 * 60_000;

export const ATTRIBUTION_EVIDENCE_RESEND_DRAIN_POLL_MS = 60_000;

export const ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS =
  FEATURE_FLAG_ASSIGNMENT_REFRESH_INTERVAL_MS + 60_000;

const MAX_ATTEMPTS = 3;

export type AttributionEvidenceResendStateStore = {
  readEnqueued: () => boolean;
  markEnqueued: () => void;
};

export type AttributionEvidenceResendTriggerDeps = {
  readVerdict: () => boolean | undefined;
  attributionPolicyOn: () => boolean;
  ownersDerived: () => boolean;
  subscribeVerdict: (listener: () => void) => () => void;
  subscribeOwnersDerived: (listener: () => void) => () => void;
  state: AttributionEvidenceResendStateStore;
  resend: (windowEnd: string, runId: string) => Promise<readonly string[]>;
  recordDelivered: (runId: string, confirmBefore: string) => Promise<void>;
  countPending: (
    windowEnd: string,
    sourceKeys: readonly string[]
  ) => Promise<number>;
  isClosed: () => boolean;
  log: (message: string) => void;
  settleMs?: number;
  jitterMs?: () => number;
  drainPollMs?: number;
  confirmMs?: number;
  now?: () => Date;
};

export function createAttributionEvidenceResendTrigger(
  deps: AttributionEvidenceResendTriggerDeps
): { dispose: () => void } {
  const settleMs = deps.settleMs ?? ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS;
  const jitterMs = deps.jitterMs ?? defaultJitterMs;
  const drainPollMs =
    deps.drainPollMs ?? ATTRIBUTION_EVIDENCE_RESEND_DRAIN_POLL_MS;
  const confirmMs = deps.confirmMs ?? ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS;
  const now = deps.now ?? (() => new Date());
  let done = false;
  let disposed = false;
  let running = false;
  let attempts = 0;
  let wasOn = false;
  let windowEnd: string | null = null;
  let draining: {
    windowEnd: string;
    sourceKeys: readonly string[];
    runId: string;
  } | null = null;
  let drainGeneration = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const ready = (): boolean =>
    deps.readVerdict() === true &&
    deps.attributionPolicyOn() &&
    deps.ownersDerived();
  const stopped = (): boolean =>
    done || disposed || deps.isClosed() || deps.state.readEnqueued();

  const schedule = (run: () => void, ms: number): void => {
    timer = setTimeout(run, ms);
    timer.unref?.();
  };
  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const fail = (phase: string, error: unknown): void => {
    deps.log(
      `attribution evidence resend ${phase} failed (ISS-13483): ${errorMessage(error)}`
    );
  };

  const abandonDrain = (): void => {
    draining = null;
    drainGeneration += 1;
    clearTimer();
  };

  const poll = (): void => {
    timer = null;
    const waitingOn = draining;
    if (stopped() || waitingOn === null) {
      return;
    }
    if (!ready()) {
      abandonDrain();
      return;
    }
    const generation = drainGeneration;
    deps
      .recordDelivered(
        waitingOn.runId,
        new Date(now().getTime() - confirmMs).toISOString()
      )
      .catch((error: unknown) => {
        fail("delivery record", error);
      })
      .then(() => deps.countPending(waitingOn.windowEnd, waitingOn.sourceKeys))
      .then((pending) => {
        if (generation !== drainGeneration || stopped()) {
          return;
        }
        if (pending > 0 || !ready()) {
          schedule(poll, drainPollMs);
          return;
        }
        schedule(confirm, confirmMs);
      })
      .catch((error: unknown) => {
        fail("drain check", error);
        if (generation === drainGeneration && !stopped()) {
          schedule(poll, drainPollMs);
        }
      });
  };

  const confirm = (): void => {
    timer = null;
    if (stopped() || draining === null) {
      return;
    }
    if (!ready()) {
      abandonDrain();
      return;
    }
    try {
      deps.state.markEnqueued();
      done = true;
      draining = null;
    } catch (error: unknown) {
      fail("record", error);
      schedule(poll, drainPollMs);
    }
  };

  const fire = (): void => {
    timer = null;
    const queuedFor = windowEnd;
    if (stopped() || queuedFor === null || !ready()) {
      return;
    }
    running = true;
    attempts += 1;
    const runId = randomUUID();
    deps
      .resend(queuedFor, runId)
      .then((sourceKeys) => {
        if (stopped() || !ready()) {
          return;
        }
        draining = { windowEnd: queuedFor, sourceKeys, runId };
        schedule(poll, drainPollMs);
      })
      .catch((error: unknown) => {
        fail("pass", error);
        if (attempts < MAX_ATTEMPTS && !stopped()) {
          schedule(fire, settleMs + jitterMs());
        }
      })
      .finally(() => {
        running = false;
      });
  };

  const evaluate = (): void => {
    if (stopped()) {
      return;
    }
    const on = deps.readVerdict() === true;
    if (on && !wasOn) {
      windowEnd = new Date(
        now().getTime() + ATTRIBUTION_EVIDENCE_RESEND_GATE_MARGIN_MS
      ).toISOString();
    }
    wasOn = on;
    if (draining !== null) {
      if (!ready()) {
        abandonDrain();
      }
      return;
    }
    if (timer !== null || running || !ready()) {
      return;
    }
    if (attempts >= MAX_ATTEMPTS) {
      attempts = 0;
    }
    schedule(fire, settleMs + jitterMs());
  };

  const unsubscribeVerdict = deps.subscribeVerdict(evaluate);
  const unsubscribeOwners = deps.subscribeOwnersDerived(evaluate);
  evaluate();
  return {
    dispose() {
      disposed = true;
      unsubscribeVerdict();
      unsubscribeOwners();
      clearTimer();
    },
  };
}

export function startAttributionEvidenceResendTrigger(deps: {
  invokeStoreOp: (name: string, args: unknown[]) => Promise<unknown>;
  state: AttributionEvidenceResendStateStore | undefined;
  isClosed: () => boolean;
  log: (message: string) => void;
  jitterMs?: () => number;
}): () => void {
  if (deps.state === undefined) {
    return noop;
  }
  const trigger = createAttributionEvidenceResendTrigger({
    readVerdict: readAttributionEvidenceVerdict,
    attributionPolicyOn: () => effectiveParsePolicy().attributionEvidence,
    ownersDerived: attributionOwnersDerived,
    subscribeVerdict: subscribeToDesktopMainFeatureFlagAssignment,
    subscribeOwnersDerived: subscribeAttributionOwnersDerived,
    state: deps.state,
    resend: async (windowEnd, runId) =>
      attributionEvidenceResendResultSchema.parse(
        await deps.invokeStoreOp(ATTRIBUTION_EVIDENCE_RESEND_STORE_OP, [
          windowEnd,
          runId,
        ])
      ).sourceKeys,
    recordDelivered: async (runId, confirmBefore) => {
      await deps.invokeStoreOp(ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP, [
        runId,
        confirmBefore,
      ]);
    },
    countPending: async (windowEnd, sourceKeys) =>
      attributionEvidenceResendPendingSchema.parse(
        await deps.invokeStoreOp(ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP, [
          windowEnd,
          sourceKeys,
        ])
      ).pending,
    isClosed: deps.isClosed,
    log: deps.log,
    jitterMs: deps.jitterMs,
  });
  return trigger.dispose;
}

function defaultJitterMs(): number {
  return Math.floor(Math.random() * ATTRIBUTION_EVIDENCE_RESEND_MAX_JITTER_MS);
}

function noop(): void {
  return;
}
