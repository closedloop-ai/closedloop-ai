import assert from "node:assert/strict";
import { ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY } from "@repo/api/src/types/attribution-evidence-policy-flag";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import { fetchDesktopFeatureFlags } from "../src/main/auth/desktop-feature-flags-client.js";
import {
  ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP,
  ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP,
  ATTRIBUTION_EVIDENCE_RESEND_STORE_OP,
} from "../src/main/database/attribution-evidence-resend-contract.js";
import {
  ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS,
  ATTRIBUTION_EVIDENCE_RESEND_DRAIN_POLL_MS,
  ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS,
  createAttributionEvidenceResendTrigger,
  startAttributionEvidenceResendTrigger,
} from "../src/main/parse-policy/attribution-evidence-resend-trigger.js";
import {
  beginAttributionOwnersRebuild,
  noteParsePolicyFlipForOwners,
} from "../src/main/parse-policy/attribution-owners-derived.js";
import { setEffectiveParsePolicy } from "../src/main/parse-policy/effective-parse-policy.js";
import {
  PARSE_POLICY_ATTRIBUTION,
  PARSE_POLICY_BASE,
} from "../src/main/parse-policy/parse-policy.js";

const FIRST_ON_AT = "2026-11-01T12:00:00.000Z";
const FIRST_WINDOW_END = "2026-11-01T12:01:00.000Z";
const SETTLE_MS = 120_000;
const POLL_MS = 1000;
const CONFIRM_MS = 10_000;
const PASS_KEY = "agent-sessions:target";

type Harness = {
  verdict: boolean | undefined;
  policyOn: boolean;
  ownersDerived: boolean;
  closed: boolean;
  enqueued: boolean;
  runs: string[];
  runResult: () => Promise<void>;
  pending: number[];
  pendingChecks: number;
  verdictListeners: Set<() => void>;
  ownerListeners: Set<() => void>;
};

function harness(): Harness {
  return {
    verdict: undefined,
    policyOn: true,
    ownersDerived: true,
    closed: false,
    enqueued: false,
    runs: [],
    runResult: () => Promise.resolve(),
    pending: [],
    pendingChecks: 0,
    verdictListeners: new Set(),
    ownerListeners: new Set(),
  };
}

function startUnit(h: Harness) {
  return createAttributionEvidenceResendTrigger({
    readVerdict: () => h.verdict,
    attributionPolicyOn: () => h.policyOn,
    ownersDerived: () => h.ownersDerived,
    subscribeVerdict: (listener) => {
      h.verdictListeners.add(listener);
      return () => h.verdictListeners.delete(listener);
    },
    subscribeOwnersDerived: (listener) => {
      h.ownerListeners.add(listener);
      return () => h.ownerListeners.delete(listener);
    },
    state: {
      readEnqueued: () => h.enqueued,
      markEnqueued: () => {
        h.enqueued = true;
      },
    },
    resend: (windowEnd) => {
      h.runs.push(windowEnd);
      return h.runResult().then(() => [PASS_KEY]);
    },
    recordDelivered: () => Promise.resolve(),
    countPending: () => {
      h.pendingChecks += 1;
      return Promise.resolve(h.pending.shift() ?? 0);
    },
    isClosed: () => h.closed,
    log: () => undefined,
    settleMs: SETTLE_MS,
    jitterMs: () => 0,
    drainPollMs: POLL_MS,
    confirmMs: CONFIRM_MS,
  });
}

function emit(listeners: Set<() => void>): void {
  for (const listener of listeners) {
    listener();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIRST_ON_AT));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ISS-13483 resend trigger", () => {
  test("a fresh organization answer of on runs the pass once, after the settle delay", async () => {
    const h = harness();
    h.verdict = true;
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    assert.deepEqual(h.runs, []);
    await vi.advanceTimersByTimeAsync(1);
    assert.deepEqual(h.runs, [FIRST_WINDOW_END]);
    assert.equal(h.enqueued, false, "queued is not delivered");
    await vi.advanceTimersByTimeAsync(POLL_MS);
    assert.equal(h.enqueued, false, "an empty outbox waits for a refresh");
    await vi.advanceTimersByTimeAsync(CONFIRM_MS);
    assert.equal(h.enqueued, true, "a drained, confirmed resend is recorded");

    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    assert.deepEqual(
      h.runs,
      [FIRST_WINDOW_END],
      "a completed pass is not repeated"
    );
    trigger.dispose();
  });

  test("no answer never runs it, whatever this Desktop's own policy says", async () => {
    const h = harness();
    h.verdict = undefined;
    const trigger = startUnit(h);
    emit(h.verdictListeners);
    emit(h.ownerListeners);

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 10);
    assert.deepEqual(h.runs, []);
    trigger.dispose();
  });

  test("an organization answer of off never runs it", async () => {
    const h = harness();
    h.verdict = false;
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 10);
    assert.deepEqual(h.runs, []);
    trigger.dispose();
  });

  test("a profile that already queued its window never runs again", async () => {
    const h = harness();
    h.enqueued = true;
    h.verdict = true;
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    assert.deepEqual(h.runs, []);
    trigger.dispose();
  });

  test("waits for owners to be derived and keeps the first on time as the window end", async () => {
    const h = harness();
    h.verdict = true;
    h.ownersDerived = false;
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    assert.deepEqual(h.runs, []);

    h.ownersDerived = true;
    emit(h.ownerListeners);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    assert.deepEqual(h.runs, [FIRST_WINDOW_END]);
    trigger.dispose();
  });

  test("waits while this Desktop's parse policy is off", async () => {
    const h = harness();
    h.verdict = true;
    h.policyOn = false;
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    assert.deepEqual(h.runs, []);
    trigger.dispose();
  });

  test("an answer gone before anything was queued moves the window end to when it returns", async () => {
    const h = harness();
    h.verdict = true;
    const trigger = startUnit(h);

    h.verdict = undefined;
    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    assert.deepEqual(h.runs, []);

    vi.setSystemTime(new Date("2026-11-01T12:30:00.000Z"));
    h.verdict = true;
    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    assert.deepEqual(h.runs, ["2026-11-01T12:31:00.000Z"]);
    trigger.dispose();
  });

  test("a failed pass is retried after the settle delay", async () => {
    const h = harness();
    h.verdict = true;
    let calls = 0;
    h.runResult = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("db host restarting"))
        : Promise.resolve();
    };
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    assert.equal(h.runs.length, 1);
    assert.equal(h.enqueued, false, "a failed pass is not recorded");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    assert.equal(h.runs.length, 2);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    assert.equal(h.runs.length, 2);
    trigger.dispose();
  });

  test("records the resend only once nothing it queued is still waiting", async () => {
    const h = harness();
    h.verdict = true;
    h.pending = [3, 1, 0];
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    assert.deepEqual(h.runs, [FIRST_WINDOW_END]);
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    assert.equal(h.pendingChecks, 2);
    assert.equal(h.enqueued, false, "rows still pending");
    await vi.advanceTimersByTimeAsync(POLL_MS);
    assert.equal(h.pendingChecks, 3);
    await vi.advanceTimersByTimeAsync(CONFIRM_MS);
    assert.equal(h.enqueued, true);
    trigger.dispose();
  });

  test("an answer that leaves on mid-drain records nothing, and the next on runs the pass again", async () => {
    const h = harness();
    h.verdict = true;
    h.pending = [2];
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);
    assert.equal(h.pendingChecks, 1);
    h.verdict = undefined;
    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    assert.equal(h.pendingChecks, 1, "the wait is abandoned");
    assert.equal(h.enqueued, false);

    vi.setSystemTime(new Date("2026-11-01T12:30:00.000Z"));
    h.verdict = true;
    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS + CONFIRM_MS);
    assert.deepEqual(h.runs, [FIRST_WINDOW_END, "2026-11-01T12:31:00.000Z"]);
    assert.equal(h.enqueued, true);
    trigger.dispose();
  });

  test("a transient loss of the answer after the resend is recorded runs nothing", async () => {
    const h = harness();
    h.verdict = true;
    const trigger = startUnit(h);
    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS + CONFIRM_MS);
    assert.equal(h.enqueued, true);

    h.verdict = undefined;
    emit(h.verdictListeners);
    h.verdict = true;
    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync((SETTLE_MS + POLL_MS) * 3);
    assert.deepEqual(h.runs, [FIRST_WINDOW_END]);
    assert.equal(h.pendingChecks, 1);
    trigger.dispose();
  });

  test("an emptied outbox followed by a drop before the confirming refresh records nothing", async () => {
    const h = harness();
    h.verdict = true;
    const trigger = startUnit(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);
    assert.equal(h.pendingChecks, 1, "the outbox has emptied");
    h.verdict = undefined;
    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync(CONFIRM_MS * 2);
    assert.equal(h.enqueued, false);

    vi.setSystemTime(new Date("2026-11-01T13:00:00.000Z"));
    h.verdict = true;
    emit(h.verdictListeners);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    assert.deepEqual(h.runs, [FIRST_WINDOW_END, "2026-11-01T13:01:00.000Z"]);
    trigger.dispose();
  });

  test("a settings write that fails after the drain is retried on the next check", async () => {
    const h = harness();
    h.verdict = true;
    let marks = 0;
    const trigger = createAttributionEvidenceResendTrigger({
      readVerdict: () => h.verdict,
      attributionPolicyOn: () => true,
      ownersDerived: () => true,
      subscribeVerdict: () => () => undefined,
      subscribeOwnersDerived: () => () => undefined,
      state: {
        readEnqueued: () => h.enqueued,
        markEnqueued: () => {
          marks += 1;
          if (marks === 1) {
            throw new Error("EACCES: settings not writable");
          }
          h.enqueued = true;
        },
      },
      resend: (windowEnd) => {
        h.runs.push(windowEnd);
        return Promise.resolve([PASS_KEY]);
      },
      recordDelivered: () => Promise.resolve(),
      countPending: () => Promise.resolve(0),
      isClosed: () => false,
      log: () => undefined,
      settleMs: SETTLE_MS,
      jitterMs: () => 0,
      drainPollMs: POLL_MS,
      confirmMs: CONFIRM_MS,
    });

    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS + CONFIRM_MS);
    assert.equal(marks, 1);
    assert.equal(h.enqueued, false);
    await vi.advanceTimersByTimeAsync(POLL_MS + CONFIRM_MS);
    assert.equal(h.enqueued, true);
    assert.equal(h.runs.length, 1, "the pass itself is not repeated");
    trigger.dispose();
  });

  test("a closed runtime never runs it", async () => {
    const h = harness();
    h.verdict = true;
    const trigger = startUnit(h);
    h.closed = true;

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    assert.deepEqual(h.runs, []);
    trigger.dispose();
  });
});

describe("ISS-13483 resend trigger through the real /desktop/feature-flags parse", () => {
  let stop: (() => void) | null = null;

  beforeEach(() => {
    setEffectiveParsePolicy(PARSE_POLICY_ATTRIBUTION);
    noteParsePolicyFlipForOwners();
    beginAttributionOwnersRebuild()();
  });

  afterEach(() => {
    stop?.();
    stop = null;
    publishDesktopMainFeatureFlagAssignmentStore(null);
    setEffectiveParsePolicy(PARSE_POLICY_BASE);
    noteParsePolicyFlipForOwners();
  });

  async function desktopAnswering(data: Record<string, unknown>) {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ success: true, data }), { status: 200 })
      )) as typeof fetch;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      fetchAssignment: () =>
        fetchDesktopFeatureFlags({
          fetch: fetchImpl,
          getAccessToken: () => Promise.resolve("access-token"),
          getApiOrigin: () => "https://api.closedloop.test",
        }),
      retryDelaysMs: [],
      warn: () => undefined,
    });
    publishDesktopMainFeatureFlagAssignmentStore(store);
    const runs: [string, ...unknown[]][] = [];
    const resendState = { enqueued: false };
    stop = startAttributionEvidenceResendTrigger({
      state: {
        readEnqueued: () => resendState.enqueued,
        markEnqueued: () => {
          resendState.enqueued = true;
        },
      },
      invokeStoreOp: (name, args) => {
        runs.push([name, ...args]);
        return Promise.resolve(
          name === ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP
            ? { pending: 0 }
            : { requeued: 1, sourceKeys: ["agent-sessions:target"] }
        );
      },
      isClosed: () => false,
      log: () => undefined,
      jitterMs: () => 0,
    });
    await store.resolveFor("user-1");
    return { runs, resendState };
  }

  test("the API's answer for a disabled flag (no key, no marker) never resends", async () => {
    const { runs, resendState } = await desktopAnswering({
      userId: "user-1",
      resolved: true,
      flags: {},
    });

    await vi.advanceTimersByTimeAsync(
      ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS * 10
    );
    assert.deepEqual(runs, []);
    assert.equal(resendState.enqueued, false);
  });

  test("an API that predates the organization marker never resends", async () => {
    const { runs, resendState } = await desktopAnswering({
      userId: "user-1",
      resolved: true,
      flags: { [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: true },
    });

    await vi.advanceTimersByTimeAsync(
      ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS * 10
    );
    assert.deepEqual(runs, []);
    assert.equal(resendState.enqueued, false);
  });

  test("an organization answer of on resends once the settle delay passes", async () => {
    const { runs, resendState } = await desktopAnswering({
      userId: "user-1",
      resolved: true,
      flags: { [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: true },
      organizationEvaluated: [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY],
    });

    await vi.advanceTimersByTimeAsync(ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS);
    const runId = runs[0]?.[2];
    assert.equal(typeof runId, "string");
    assert.deepEqual(runs, [
      [ATTRIBUTION_EVIDENCE_RESEND_STORE_OP, FIRST_WINDOW_END, runId],
    ]);
    assert.equal(resendState.enqueued, false);
    await vi.advanceTimersByTimeAsync(
      ATTRIBUTION_EVIDENCE_RESEND_DRAIN_POLL_MS +
        ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS
    );
    const checkedAt =
      Date.parse(FIRST_ON_AT) +
      ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS +
      ATTRIBUTION_EVIDENCE_RESEND_DRAIN_POLL_MS;
    assert.deepEqual(runs, [
      [ATTRIBUTION_EVIDENCE_RESEND_STORE_OP, FIRST_WINDOW_END, runId],
      [
        ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP,
        runId,
        new Date(
          checkedAt - ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS
        ).toISOString(),
      ],
      [
        ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP,
        FIRST_WINDOW_END,
        ["agent-sessions:target"],
      ],
    ]);
    assert.equal(resendState.enqueued, true);
  });

  test("a runtime built without a resend state store never resends", async () => {
    const data = {
      userId: "user-1",
      resolved: true,
      flags: { [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: true },
      organizationEvaluated: [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY],
    };
    const fetchImpl = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ success: true, data }), { status: 200 })
      )) as typeof fetch;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      fetchAssignment: () =>
        fetchDesktopFeatureFlags({
          fetch: fetchImpl,
          getAccessToken: () => Promise.resolve("access-token"),
          getApiOrigin: () => "https://api.closedloop.test",
        }),
      retryDelaysMs: [],
      warn: () => undefined,
    });
    publishDesktopMainFeatureFlagAssignmentStore(store);
    const invoked: string[] = [];
    stop = startAttributionEvidenceResendTrigger({
      invokeStoreOp: (name) => {
        invoked.push(name);
        return Promise.resolve({ requeued: 0 });
      },
      state: undefined,
      isClosed: () => false,
      log: () => undefined,
      jitterMs: () => 0,
    });
    await store.resolveFor("user-1");

    await vi.advanceTimersByTimeAsync(
      ATTRIBUTION_EVIDENCE_RESEND_SETTLE_MS * 3
    );
    assert.deepEqual(invoked, []);
  });
});
