import assert from "node:assert/strict";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import { describe, test } from "vitest";
import { createDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";

const KEY = "artifact-status-root-order";
const OTHER_KEY = "another-flag";

const assignmentFor = (userId: string, flags: Record<string, boolean>) => ({
  userId,
  resolved: true,
  flags,
});

function storeReplying(initial: unknown) {
  const server = { reply: initial, reads: 0 };
  const store = createDesktopMainFeatureFlagAssignmentStore({
    retryDelaysMs: [],
    fetchAssignment: () => {
      server.reads += 1;
      return Promise.resolve(server.reply);
    },
  });
  let notifications = 0;
  store.subscribe(() => {
    notifications += 1;
  });
  return { server, store, notifications: () => notifications };
}

describe("refresh (ISS-13319)", () => {
  test("adopts a changed answer and notifies once", async () => {
    const { server, store, notifications } = storeReplying(
      assignmentFor("user-1", { [KEY]: false })
    );
    await store.resolveFor("user-1");
    const before = notifications();

    server.reply = assignmentFor("user-1", { [KEY]: true });
    await store.refresh();

    assert.equal(store.isEnabled(KEY), true);
    assert.equal(notifications() - before, 1);
  });

  test("an unchanged answer, in any key order, does not notify", async () => {
    const { server, store, notifications } = storeReplying({
      ...assignmentFor("user-1", { [KEY]: true, [OTHER_KEY]: false }),
      organizationEvaluated: [KEY, OTHER_KEY],
    });
    await store.resolveFor("user-1");
    const before = notifications();

    server.reply = {
      ...assignmentFor("user-1", { [OTHER_KEY]: false, [KEY]: true }),
      organizationEvaluated: [OTHER_KEY, KEY],
    };
    await store.refresh();

    assert.equal(server.reads, 2);
    assert.equal(notifications() - before, 0);
  });

  test("a failed, unresolved or other-account read keeps the current answer", async () => {
    const { server, store, notifications } = storeReplying(
      assignmentFor("user-1", { [KEY]: true })
    );
    await store.resolveFor("user-1");
    const before = notifications();

    for (const reply of [
      null,
      { userId: "user-1", resolved: false, flags: {} },
      assignmentFor("user-2", { [KEY]: false }),
    ]) {
      server.reply = reply;
      await store.refresh();
    }

    assert.equal(server.reads, 4);
    assert.equal(store.isEnabled(KEY), true);
    assert.equal(store.read().delivery, FeatureAssignmentDelivery.Assigned);
    assert.equal(notifications() - before, 0);
  });

  test("recovers a boundary read that failed", async () => {
    const { server, store } = storeReplying(null);
    await store.resolveFor("user-1");
    assert.equal(
      store.read().delivery,
      FeatureAssignmentDelivery.EvaluationFailed
    );

    server.reply = assignmentFor("user-1", { [KEY]: true });
    await store.refresh();

    assert.equal(store.read().delivery, FeatureAssignmentDelivery.Assigned);
    assert.equal(store.isEnabled(KEY), true);
  });

  test("does not read signed out, or while a boundary lookup is pending", async () => {
    const { server, store } = storeReplying(
      assignmentFor("user-1", { [KEY]: true })
    );
    await store.refresh();
    await store.resolveFor(null);
    await store.refresh();
    assert.equal(server.reads, 0);

    const resolving = store.resolveFor("user-1");
    await store.refresh();
    await resolving;
    assert.equal(server.reads, 1);
  });

  test("a boundary that lands while a refresh is in flight wins", async () => {
    let releaseRefresh: (reply: unknown) => void = () => undefined;
    let reads = 0;
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () => {
        reads += 1;
        if (reads === 2) {
          return new Promise((resolve) => {
            releaseRefresh = resolve;
          });
        }
        return Promise.resolve(
          assignmentFor(reads === 1 ? "user-1" : "user-2", { [KEY]: false })
        );
      },
    });
    await store.resolveFor("user-1");

    const refreshing = store.refresh();
    await store.resolveFor("user-2");
    releaseRefresh(assignmentFor("user-1", { [KEY]: true }));
    await refreshing;

    assert.equal(store.read().subject, "user-2");
    assert.equal(store.isEnabled(KEY), false);
  });

  test("concurrent refreshes share one read", async () => {
    const { server, store } = storeReplying(
      assignmentFor("user-1", { [KEY]: true })
    );
    await store.resolveFor("user-1");

    await Promise.all([store.refresh(), store.refresh()]);

    assert.equal(server.reads, 2);
  });
});

describe("read warnings (ISS-13319)", () => {
  function warningStore(initial: unknown) {
    const server = { reply: initial };
    const warnings: string[] = [];
    const store = createDesktopMainFeatureFlagAssignmentStore({
      retryDelaysMs: [],
      fetchAssignment: () => Promise.resolve(server.reply),
      warn: (message) => warnings.push(message),
    });
    return { server, store, warnings };
  }

  test("refreshes that keep failing warn once, and again only after a recovery", async () => {
    const { server, store, warnings } = warningStore({
      ...assignmentFor("user-1", { [KEY]: true }),
      organizationEvaluated: [KEY],
    });
    await store.resolveFor("user-1");
    assert.equal(warnings.length, 0);

    server.reply = null;
    await store.refresh();
    await store.refresh();
    await store.refresh();
    assert.equal(warnings.length, 1);

    server.reply = {
      ...assignmentFor("user-1", { [KEY]: true }),
      organizationEvaluated: [KEY],
    };
    await store.refresh();
    server.reply = null;
    await store.refresh();
    assert.equal(warnings.length, 2);
    assert.equal(warnings[0], warnings[1]);
  });

  test("an assigned read without organizationEvaluated warns once per boundary", async () => {
    const { store, warnings } = warningStore(
      assignmentFor("user-1", { [KEY]: true })
    );
    await store.resolveFor("user-1");
    await store.refresh();
    await store.refresh();
    assert.equal(warnings.length, 1);

    await store.resolveFor("user-1");
    assert.equal(warnings.length, 2);
  });

  test("an assigned read with the marker warns nothing", async () => {
    const { store, warnings } = warningStore({
      ...assignmentFor("user-1", { [KEY]: true }),
      organizationEvaluated: [KEY],
    });
    await store.resolveFor("user-1");
    await store.refresh();
    assert.deepEqual(warnings, []);
  });
});
