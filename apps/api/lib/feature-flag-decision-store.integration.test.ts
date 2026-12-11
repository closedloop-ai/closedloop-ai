import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { autoRollbackTransaction } from "@/__tests__/utils/db-helpers";
import {
  createFeatureFlagDecisionStore,
  FEATURE_FLAG_DECISION_RETENTION_MS,
  purgeFeatureFlagDecisions,
  sweepExpiredFeatureFlagDecisions,
} from "@/lib/feature-flag-decision-store";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const FLAG_KEY = "iss8126-store-test-flag";
const VIEWER_KEY = JSON.stringify(["clerk_alpha", "user_alpha"]);
const OTHER_VIEWER_KEY = JSON.stringify(["clerk_beta", "user_beta"]);
const OTHER_FLAG_KEY = "iss8126-store-test-other-flag";

const EARLIER = Date.parse("2026-08-27T12:00:00.000Z");
const LATER = Date.parse("2026-08-27T12:05:00.000Z");

describeIfDb("featureFlagDecisionStore", () => {
  it("round-trips a published decision, preserving the evaluation time", async () => {
    await autoRollbackTransaction(async () => {
      const store = createFeatureFlagDecisionStore();

      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt: EARLIER,
      });

      expect(await store.read(FLAG_KEY, VIEWER_KEY)).toEqual({
        value: true,
        decidedAt: EARLIER,
      });
    });
  });

  it("reports no decision on record for a viewer nobody has evaluated", async () => {
    await autoRollbackTransaction(async () => {
      const store = createFeatureFlagDecisionStore();

      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt: EARLIER,
      });

      expect(await store.read(FLAG_KEY, OTHER_VIEWER_KEY)).toBeNull();
      expect(await store.read("some-other-flag", VIEWER_KEY)).toBeNull();
    });
  });

  it("lets a newer evaluation replace an older one", async () => {
    await autoRollbackTransaction(async () => {
      const store = createFeatureFlagDecisionStore();

      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt: EARLIER,
      });
      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: false,
        decidedAt: LATER,
      });

      expect(await store.read(FLAG_KEY, VIEWER_KEY)).toEqual({
        value: false,
        decidedAt: LATER,
      });
    });
  });

  it("refuses to let an older evaluation overwrite a newer verdict, across independent transactions", async () => {
    const store = createFeatureFlagDecisionStore();
    try {
      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: false,
        decidedAt: LATER,
      });
      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt: EARLIER,
      });

      expect(await store.read(FLAG_KEY, VIEWER_KEY)).toEqual({
        value: false,
        decidedAt: LATER,
      });
    } finally {
      await purgeFeatureFlagDecisions(FLAG_KEY);
    }
  });

  it("keeps the newer verdict when the two publishes race, whichever lands first", async () => {
    const store = createFeatureFlagDecisionStore();
    try {
      await Promise.all([
        store.publish(FLAG_KEY, VIEWER_KEY, { value: false, decidedAt: LATER }),
        store.publish(FLAG_KEY, VIEWER_KEY, {
          value: true,
          decidedAt: EARLIER,
        }),
      ]);

      expect(await store.read(FLAG_KEY, VIEWER_KEY)).toEqual({
        value: false,
        decidedAt: LATER,
      });
    } finally {
      await purgeFeatureFlagDecisions(FLAG_KEY);
    }
  });

  it("re-publishing the same evaluation is idempotent", async () => {
    await autoRollbackTransaction(async () => {
      const store = createFeatureFlagDecisionStore();

      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt: EARLIER,
      });
      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt: EARLIER,
      });

      expect(await store.read(FLAG_KEY, VIEWER_KEY)).toEqual({
        value: true,
        decidedAt: EARLIER,
      });
    });
  });

  it("sweeps decisions past the retention window and keeps the rest", async () => {
    const store = createFeatureFlagDecisionStore();
    const now = Date.now();
    const expiredViewer = JSON.stringify(["clerk_expired", "user_expired"]);

    try {
      await store.publish(FLAG_KEY, expiredViewer, {
        value: true,
        decidedAt: now - FEATURE_FLAG_DECISION_RETENTION_MS - 1000,
      });
      await store.publish(FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt: now - 1000,
      });

      const result = await sweepExpiredFeatureFlagDecisions(now);

      expect(result.deleted).toBeGreaterThanOrEqual(1);
      expect(await store.read(FLAG_KEY, expiredViewer)).toBeNull();
      expect(await store.read(FLAG_KEY, VIEWER_KEY)).toEqual({
        value: true,
        decidedAt: now - 1000,
      });
    } finally {
      await purgeFeatureFlagDecisions(FLAG_KEY);
    }
  });

  it("purges one retired flag's decisions and leaves other flags alone", async () => {
    const store = createFeatureFlagDecisionStore();
    const decidedAt = Date.parse("2026-08-27T12:30:00.000Z");

    try {
      await store.publish(FLAG_KEY, VIEWER_KEY, { value: true, decidedAt });
      await store.publish(OTHER_FLAG_KEY, VIEWER_KEY, {
        value: true,
        decidedAt,
      });

      expect(await purgeFeatureFlagDecisions(FLAG_KEY)).toBe(1);

      expect(await store.read(FLAG_KEY, VIEWER_KEY)).toBeNull();
      expect(await store.read(OTHER_FLAG_KEY, VIEWER_KEY)).toEqual({
        value: true,
        decidedAt,
      });
    } finally {
      await purgeFeatureFlagDecisions(FLAG_KEY);
      await purgeFeatureFlagDecisions(OTHER_FLAG_KEY);
    }
  });
});
