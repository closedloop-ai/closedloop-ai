import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ATTRIBUTION_EVIDENCE_RESEND_MAX_JITTER_MS,
  createAttributionEvidenceResendTrigger,
} from "../src/main/parse-policy/attribution-evidence-resend-trigger.js";

const SETTLE_MS = 100;
const POLL_MS = 10;
const CONFIRM_MS = 50;
const PASS_KEY = "agent-sessions:target";
const DRAIN_FAIL_RE =
  /^attribution evidence resend drain check failed \(ISS-13483\): /;
const PASS_FAIL_RE = /^attribution evidence resend pass failed \(ISS-13483\): /;

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {
    throw new Error("resolver not captured");
  };
  let reject: (error: unknown) => void = () => {
    throw new Error("rejecter not captured");
  };
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Harness = {
  verdict: boolean | undefined;
  policyOn: boolean;
  ownersDerived: boolean;
  closed: boolean;
  enqueued: boolean;
  runs: string[];
  resend: () => Promise<readonly string[]>;
  countPending: () => Promise<number>;
  pendingChecks: number;
  logs: string[];
  listeners: Set<() => void>;
};

function harness(): Harness {
  return {
    verdict: true,
    policyOn: true,
    ownersDerived: true,
    closed: false,
    enqueued: false,
    runs: [],
    resend: () => Promise.resolve([PASS_KEY]),
    countPending: () => Promise.resolve(0),
    pendingChecks: 0,
    logs: [],
    listeners: new Set(),
  };
}

function start(h: Harness, options: { defaultJitter?: boolean } = {}) {
  return createAttributionEvidenceResendTrigger({
    readVerdict: () => h.verdict,
    attributionPolicyOn: () => h.policyOn,
    ownersDerived: () => h.ownersDerived,
    subscribeVerdict: (listener) => {
      h.listeners.add(listener);
      return () => h.listeners.delete(listener);
    },
    subscribeOwnersDerived: () => () => undefined,
    state: {
      readEnqueued: () => h.enqueued,
      markEnqueued: () => {
        h.enqueued = true;
      },
    },
    resend: (windowEnd) => {
      h.runs.push(windowEnd);
      return h.resend();
    },
    recordDelivered: () => Promise.resolve(),
    countPending: () => {
      h.pendingChecks += 1;
      return h.countPending();
    },
    isClosed: () => h.closed,
    log: (message) => h.logs.push(message),
    settleMs: SETTLE_MS,
    ...(options.defaultJitter ? {} : { jitterMs: () => 0 }),
    drainPollMs: POLL_MS,
    confirmMs: CONFIRM_MS,
  });
}

function emit(h: Harness): void {
  for (const listener of h.listeners) {
    listener();
  }
}

async function reachDrain(): Promise<void> {
  await vi.advanceTimersByTimeAsync(SETTLE_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-01T12:00:00.000Z"));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("resend trigger default jitter", () => {
  it("adds Math.random jitter over the max jitter window when none is injected", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const h = harness();
    const jitter = Math.floor(0.5 * ATTRIBUTION_EVIDENCE_RESEND_MAX_JITTER_MS);
    start(h, { defaultJitter: true });

    await vi.advanceTimersByTimeAsync(SETTLE_MS + jitter - 1);
    expect(h.runs).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.runs).toHaveLength(1);
  });
});

describe("resend trigger drain poll", () => {
  it("does not check the outbox once the process is closed", async () => {
    const h = harness();
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);

    h.closed = true;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);

    expect(h.pendingChecks).toBe(0);
    expect(h.enqueued).toBe(false);
  });

  it("abandons the wait when readiness drops, then reruns on the next on answer", async () => {
    const h = harness();
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);

    h.ownersDerived = false;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(h.pendingChecks).toBe(0);

    h.ownersDerived = true;
    emit(h);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(h.runs).toHaveLength(2);
  });

  it("ignores a drain answer that lands after the process closed", async () => {
    const h = harness();
    const answer = deferred<number>();
    h.countPending = () => answer.promise;
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(h.pendingChecks).toBe(1);

    h.closed = true;
    answer.resolve(0);
    await vi.advanceTimersByTimeAsync(CONFIRM_MS * 2);

    expect(h.enqueued).toBe(false);
    expect(h.pendingChecks).toBe(1);
  });

  it("logs a failed drain check and polls again", async () => {
    const h = harness();
    let calls = 0;
    h.countPending = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("store bounced"))
        : Promise.resolve(0);
    };
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatch(DRAIN_FAIL_RE);

    await vi.advanceTimersByTimeAsync(POLL_MS + CONFIRM_MS);
    expect(h.pendingChecks).toBe(2);
    expect(h.enqueued).toBe(true);
  });

  it("does not poll again after a failed drain check once closed", async () => {
    const h = harness();
    const answer = deferred<number>();
    h.countPending = () => answer.promise;
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);

    h.closed = true;
    answer.reject(new Error("store bounced"));
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);

    expect(h.logs).toHaveLength(1);
    expect(h.pendingChecks).toBe(1);
  });
});

describe("resend trigger confirm", () => {
  it("does not record when closed before the confirm fires", async () => {
    const h = harness();
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);

    h.closed = true;
    await vi.advanceTimersByTimeAsync(CONFIRM_MS);

    expect(h.enqueued).toBe(false);
  });

  it("abandons instead of recording when readiness drops before confirm", async () => {
    const h = harness();
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);

    h.policyOn = false;
    await vi.advanceTimersByTimeAsync(CONFIRM_MS + POLL_MS * 3);

    expect(h.enqueued).toBe(false);
    expect(h.pendingChecks).toBe(1);
  });
});

describe("resend trigger pass outcome", () => {
  it("does not wait on the outbox when closed while the pass was queuing", async () => {
    const h = harness();
    const pass = deferred<readonly string[]>();
    h.resend = () => pass.promise;
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);

    h.closed = true;
    pass.resolve([PASS_KEY]);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);

    expect(h.pendingChecks).toBe(0);
  });

  it("stops retrying after three failed passes, then resets on the next answer", async () => {
    const h = harness();
    h.resend = () => Promise.reject(new Error("queue failed"));
    start(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 10);
    expect(h.runs).toHaveLength(3);
    expect(h.logs).toHaveLength(3);
    expect(h.logs.every((line) => PASS_FAIL_RE.test(line))).toBe(true);

    emit(h);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(h.runs).toHaveLength(4);

    await vi.advanceTimersByTimeAsync(SETTLE_MS * 10);
    expect(h.runs).toHaveLength(6);
  });

  it("keeps waiting when an answer arrives mid-drain and readiness holds", async () => {
    const h = harness();
    start(h);
    await reachDrain();
    expect(h.runs).toHaveLength(1);

    emit(h);
    await vi.advanceTimersByTimeAsync(POLL_MS + CONFIRM_MS);

    expect(h.runs).toHaveLength(1);
    expect(h.enqueued).toBe(true);
  });
});
