import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const logWarn = vi.hoisted(() => vi.fn());
vi.mock("@repo/observability/log", () => ({ log: { warn: logWarn } }));

const {
  enqueueAllocationInvalidationsOnce,
  recordSessionAllocationInvalidation,
  setAllocationInvalidationEnqueuer,
  keepAllocationInvalidationsIfCommitted,
  takeRecordedAllocationInvalidations,
  withSessionAllocationInvalidation,
  SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT,
  SESSION_ALLOCATION_ENQUEUER_UNREGISTERED_EVENT,
} = await import("./allocation-invalidation-sink");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

const ENQUEUER_SLOT = Symbol.for(
  "closedloop.api.sessionAllocationInvalidationEnqueuer"
);

const slotHolder = globalThis as typeof globalThis & {
  [ENQUEUER_SLOT]?: unknown;
};

let previousSlot: unknown;

beforeEach(() => {
  previousSlot = slotHolder[ENQUEUER_SLOT];
  Reflect.deleteProperty(slotHolder, ENQUEUER_SLOT);
  logWarn.mockClear();
});

afterEach(() => {
  if (previousSlot === undefined) {
    Reflect.deleteProperty(slotHolder, ENQUEUER_SLOT);
  } else {
    slotHolder[ENQUEUER_SLOT] = previousSlot;
  }
});

describe("the allocation invalidation sink", () => {
  it("hands the installed enqueue what the writer named", async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    setAllocationInvalidationEnqueuer(enqueue);

    await withSessionAllocationInvalidation(() =>
      recordSessionAllocationInvalidation({
        organizationId: ORGANIZATION,
        sessionIds: [SESSION],
        implementationPendingSessionIds: [SESSION],
      })
    );

    expect(enqueue).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
      implementationPendingSessionIds: [SESSION],
    });
    expect(logWarn).not.toHaveBeenCalled();
  });

  it("enqueues nothing for a scope whose writers named nothing", async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    setAllocationInvalidationEnqueuer(enqueue);

    await withSessionAllocationInvalidation(() => Promise.resolve());

    expect(enqueue).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
  });

  it("reports a writer that named sessions with no enqueue installed", async () => {
    await withSessionAllocationInvalidation(() =>
      recordSessionAllocationInvalidation({
        organizationId: ORGANIZATION,
        sessionIds: [SESSION],
      })
    );

    expect(logWarn).toHaveBeenCalledWith(
      SESSION_ALLOCATION_ENQUEUER_UNREGISTERED_EVENT,
      expect.objectContaining({ organizationId: ORGANIZATION, sessionCount: 1 })
    );
  });

  it("still enqueues for a writer with no scope open, and reports the scope", async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    setAllocationInvalidationEnqueuer(enqueue);

    await recordSessionAllocationInvalidation({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(logWarn).toHaveBeenCalledWith(
      SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT,
      expect.objectContaining({ organizationId: ORGANIZATION, sessionCount: 1 })
    );
  });

  it("propagates a failed enqueue to the writer that named the session", async () => {
    setAllocationInvalidationEnqueuer(() =>
      Promise.reject(new Error("queue unavailable"))
    );

    await expect(
      withSessionAllocationInvalidation(() =>
        recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
        })
      )
    ).rejects.toThrow("queue unavailable");
  });

  it("drops what a rolled-back slice recorded and keeps what a committed one did", async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    setAllocationInvalidationEnqueuer(enqueue);
    const ROLLED_BACK = "dddddddd-dddd-7ddd-8ddd-dddddddddddd";
    let taken: unknown;

    await withSessionAllocationInvalidation(async () => {
      await keepAllocationInvalidationsIfCommitted(() =>
        recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
        })
      );
      await keepAllocationInvalidationsIfCommitted(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [ROLLED_BACK],
        });
        return await Promise.reject(new Error("slice rolled back"));
      }).catch(() => undefined);
      taken = takeRecordedAllocationInvalidations();
    });

    expect(taken).toEqual(
      new Map([
        [
          ORGANIZATION,
          {
            sessionIds: new Set([SESSION]),
            implementationPendingSessionIds: new Set(),
          },
        ],
      ])
    );
  });

  it("enqueues once, after the last writer, for everything a transaction's writers named", async () => {
    const order: string[] = [];
    const enqueue = vi.fn(() => {
      order.push("enqueue");
      return Promise.resolve();
    });
    setAllocationInvalidationEnqueuer(enqueue);
    const RIVAL = "dddddddd-dddd-7ddd-8ddd-dddddddddddd";

    await withSessionAllocationInvalidation(() =>
      enqueueAllocationInvalidationsOnce(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
          implementationPendingSessionIds: [SESSION],
        });
        order.push("first writer");
        await enqueueAllocationInvalidationsOnce(() =>
          recordSessionAllocationInvalidation({
            organizationId: ORGANIZATION,
            sessionIds: [RIVAL, SESSION],
            implementationPendingSessionIds: [RIVAL],
          })
        );
        order.push("last writer");
      })
    );

    expect(order).toEqual(["first writer", "last writer", "enqueue"]);
    expect(enqueue.mock.calls).toEqual([
      [
        {
          organizationId: ORGANIZATION,
          sessionIds: [SESSION, RIVAL],
          implementationPendingSessionIds: [SESSION, RIVAL],
        },
      ],
    ]);
  });

  it("keeps a session pending when a later writer of the same scope names it without the marker", async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    setAllocationInvalidationEnqueuer(enqueue);
    const SETTLED = "dddddddd-dddd-7ddd-8ddd-dddddddddddd";

    await withSessionAllocationInvalidation(async () => {
      await recordSessionAllocationInvalidation({
        organizationId: ORGANIZATION,
        sessionIds: [SESSION],
        implementationPendingSessionIds: [SESSION],
      });
      await recordSessionAllocationInvalidation({
        organizationId: ORGANIZATION,
        sessionIds: [SESSION, SETTLED],
      });
    });

    expect(enqueue).toHaveBeenLastCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION, SETTLED],
      implementationPendingSessionIds: [SESSION],
    });
  });

  it("enqueues nothing for a transaction whose writers threw", async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    setAllocationInvalidationEnqueuer(enqueue);

    await expect(
      withSessionAllocationInvalidation(() =>
        enqueueAllocationInvalidationsOnce(async () => {
          await recordSessionAllocationInvalidation({
            organizationId: ORGANIZATION,
            sessionIds: [SESSION],
          });
          throw new Error("slice rolled back");
        })
      )
    ).rejects.toThrow("slice rolled back");

    expect(enqueue).not.toHaveBeenCalled();
  });

  it("fails the transaction's writers when their one enqueue fails", async () => {
    setAllocationInvalidationEnqueuer(() =>
      Promise.reject(new Error("queue unavailable"))
    );

    await expect(
      withSessionAllocationInvalidation(() =>
        enqueueAllocationInvalidationsOnce(() =>
          recordSessionAllocationInvalidation({
            organizationId: ORGANIZATION,
            sessionIds: [SESSION],
          })
        )
      )
    ).rejects.toThrow("queue unavailable");
  });
});
