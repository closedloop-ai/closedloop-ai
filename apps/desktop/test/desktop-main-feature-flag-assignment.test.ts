import assert from "node:assert/strict";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import { describe, test } from "vitest";
import { createDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";

const KEY = "artifact-status-root-order";

const assignmentFor = (userId: string, flags: Record<string, boolean>) => ({
  userId,
  resolved: true,
  flags,
});

describe("Desktop main feature-flag assignment (ISS-9437)", () => {
  test("is CLOSED before anything resolves", () => {
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () => Promise.resolve(null),
    });

    assert.equal(store.isEnabled(KEY), false);
    assert.equal(store.read().delivery, FeatureAssignmentDelivery.Pending);
  });

  test("adopts the signed-in account's verdict", async () => {
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () =>
        Promise.resolve(assignmentFor("user-1", { [KEY]: true })),
    });

    await store.resolveFor("user-1");

    assert.equal(store.isEnabled(KEY), true);
    assert.equal(store.read().delivery, FeatureAssignmentDelivery.Assigned);
  });

  test("re-resolves at an account switch instead of serving the previous account's verdict", async () => {
    const flagsByUser: Record<string, Record<string, boolean>> = {
      "user-1": { [KEY]: true },
      "user-2": {},
    };
    let subject = "user-1";
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () =>
        Promise.resolve(assignmentFor(subject, flagsByUser[subject] ?? {})),
    });

    await store.resolveFor("user-1");
    assert.equal(store.isEnabled(KEY), true);

    subject = "user-2";
    await store.resolveFor("user-2");

    assert.equal(store.isEnabled(KEY), false);
    assert.equal(store.read().subject, "user-2");
  });

  test("clears synchronously so no window reads the previous account's flags", () => {
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () =>
        Promise.resolve(assignmentFor("user-2", { [KEY]: true })),
    });
    const pending = store.resolveFor("user-2");

    assert.equal(store.isEnabled(KEY), false);
    return pending;
  });

  test("refuses an assignment evaluated for a different account", async () => {
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () =>
        Promise.resolve(assignmentFor("someone-else", { [KEY]: true })),
    });

    await store.resolveFor("user-1");

    assert.equal(store.isEnabled(KEY), false);
    assert.equal(
      store.read().delivery,
      FeatureAssignmentDelivery.IdentityMismatch
    );
  });

  test("closes on a signed-out subject, a rejected read, and a malformed payload", async () => {
    const signedOut = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () => Promise.reject(new Error("should not be called")),
    });
    await signedOut.resolveFor(null);
    assert.equal(signedOut.isEnabled(KEY), false);
    assert.equal(
      signedOut.read().delivery,
      FeatureAssignmentDelivery.Unavailable
    );

    const rejected = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () => Promise.reject(new Error("offline")),
    });
    await rejected.resolveFor("user-1");
    assert.equal(rejected.isEnabled(KEY), false);
    assert.equal(
      rejected.read().delivery,
      FeatureAssignmentDelivery.EvaluationFailed
    );

    const malformed = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () =>
        Promise.resolve({ userId: "user-1", resolved: true, flags: "nope" }),
    });
    await malformed.resolveFor("user-1");
    assert.equal(malformed.isEnabled(KEY), false);
    assert.equal(
      malformed.read().delivery,
      FeatureAssignmentDelivery.Malformed
    );
  });

  test("cannot be overwritten by a slower reply from a previous resolve", async () => {
    let release: (value: unknown) => void = () => {};
    const replies: Promise<unknown>[] = [
      new Promise((resolve) => {
        release = resolve;
      }),
      Promise.resolve(assignmentFor("user-1", {})),
    ];
    let call = 0;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () => replies[call++] ?? Promise.resolve(null),
    });

    const stale = store.resolveFor("user-1");
    await store.resolveFor("user-1");
    release(assignmentFor("user-1", { [KEY]: true }));
    await stale;

    assert.equal(store.isEnabled(KEY), false);
  });

  test("notifies subscribers when a verdict settles, and stops after unsubscribe", async () => {
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () =>
        Promise.resolve(assignmentFor("user-1", { [KEY]: true })),
    });
    let settles = 0;
    const unsubscribe = store.subscribe(() => {
      settles += 1;
    });

    await store.resolveFor("user-1");

    assert.equal(settles, 2);
    assert.equal(store.isEnabled(KEY), true);

    unsubscribe();
    await store.resolveFor("user-1");

    assert.equal(settles, 2, "no notification after unsubscribe");
  });

  test("notifies on the account clear, before the next assignment lands", async () => {
    let release: (value: unknown) => void = () => {};
    let call = 0;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () => {
        call += 1;
        if (call === 1) {
          return Promise.resolve(assignmentFor("user-1", { [KEY]: true }));
        }
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    });
    await store.resolveFor("user-1");
    assert.equal(store.isEnabled(KEY), true);

    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    const pending = store.resolveFor("user-2");

    assert.equal(notifications, 1);
    assert.equal(store.isEnabled(KEY), false);

    release(assignmentFor("user-2", {}));
    await pending;
  });

  test("one throwing subscriber does not strand the others", async () => {
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () =>
        Promise.resolve(assignmentFor("user-1", { [KEY]: true })),
    });
    let reached = false;
    store.subscribe(() => {
      throw new Error("consumer fault");
    });
    store.subscribe(() => {
      reached = true;
    });

    await store.resolveFor("user-1");

    assert.equal(reached, true);
  });

  test("retries a transport failure and adopts the reply that succeeds", async () => {
    let calls = 0;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [0, 0],
      fetchAssignment: () => {
        calls += 1;
        if (calls === 1) {
          return Promise.reject(new Error("transport"));
        }
        return Promise.resolve(assignmentFor("user-1", { [KEY]: true }));
      },
    });

    await store.resolveFor("user-1");

    assert.equal(calls, 2);
    assert.equal(store.isEnabled(KEY), true);
    assert.equal(store.read().delivery, FeatureAssignmentDelivery.Assigned);
  });

  test("retries the PRODUCTION failure sentinel, not just a rejection", async () => {
    let calls = 0;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [0, 0],
      fetchAssignment: () => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve(null);
        }
        return Promise.resolve(assignmentFor("user-1", { [KEY]: true }));
      },
    });

    await store.resolveFor("user-1");

    assert.equal(calls, 2);
    assert.equal(store.isEnabled(KEY), true);
    assert.equal(store.read().delivery, FeatureAssignmentDelivery.Assigned);
  });

  test("gives up CLOSED on a sentinel that never succeeds", async () => {
    let calls = 0;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [0, 0],
      fetchAssignment: () => {
        calls += 1;
        return Promise.resolve(null);
      },
    });

    await store.resolveFor("user-1");

    assert.equal(calls, 3);
    assert.equal(store.isEnabled(KEY), false);
    assert.equal(
      store.read().delivery,
      FeatureAssignmentDelivery.EvaluationFailed
    );
  });

  test("gives up CLOSED once the bounded retries are spent", async () => {
    let calls = 0;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [0, 0],
      fetchAssignment: () => {
        calls += 1;
        return Promise.reject(new Error("transport"));
      },
    });

    await store.resolveFor("user-1");

    assert.equal(calls, 3);
    assert.equal(store.isEnabled(KEY), false);
    assert.equal(
      store.read().delivery,
      FeatureAssignmentDelivery.EvaluationFailed
    );
  });
});
