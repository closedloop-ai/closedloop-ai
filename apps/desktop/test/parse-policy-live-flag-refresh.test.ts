import assert from "node:assert/strict";
import { ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY } from "@repo/api/src/types/attribution-evidence-policy-flag";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import {
  createFeatureFlagAccountBoundary,
  FEATURE_FLAG_ASSIGNMENT_REFRESH_INTERVAL_MS,
} from "../src/main/auth/desktop-feature-flag-account-boundary.js";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import {
  DATA_REVISION_ATTRIBUTION,
  DATA_REVISION_BASE,
} from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import {
  effectiveParsePolicy,
  setEffectiveParsePolicy,
} from "../src/main/parse-policy/effective-parse-policy.js";
import {
  PARSE_POLICY_ATTRIBUTION,
  PARSE_POLICY_BASE,
  type ParsePolicy,
} from "../src/main/parse-policy/parse-policy.js";
import {
  PARSE_POLICY_FLIP_HOLD_MS,
  startDesktopParsePolicyController,
  subscribeParsePolicyFlips,
} from "../src/main/parse-policy/parse-policy-resolver.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";

const SUBJECT = "user-1";
const ORG_A = "org-a";
const ORG_B = "org-b";
type Organization = typeof ORG_A | typeof ORG_B;

const cleanups: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  vi.useRealTimers();
  publishDesktopMainFeatureFlagAssignmentStore(null);
  setEffectiveParsePolicy(PARSE_POLICY_BASE);
});

type ServerAnswer = {
  on: boolean;
  organizationEvaluated: boolean;
  fail: boolean;
};

async function runningDesktop(options: {
  initiallyOn: boolean;
  refreshIntervalMs?: number;
}) {
  const server: Record<Organization, ServerAnswer> = {
    [ORG_A]: {
      on: options.initiallyOn,
      organizationEvaluated: true,
      fail: false,
    },
    [ORG_B]: { on: false, organizationEvaluated: true, fail: false },
  };
  let organization: Organization | null = ORG_A;
  let reads = 0;
  const settings = {
    onFor: options.initiallyOn ? ORG_A : (null as string | null),
    persists: 0,
    getAttributionEvidenceParsePolicyOrganizationId() {
      return this.onFor;
    },
    setAttributionEvidenceParsePolicyOrganizationId(onFor: string | null) {
      this.persists += 1;
      this.onFor = onFor;
    },
  };
  const store = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () => {
      reads += 1;
      const answer = organization ? server[organization] : undefined;
      if (!answer || answer.fail) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        userId: SUBJECT,
        resolved: true,
        flags: { [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: answer.on },
        ...(answer.organizationEvaluated
          ? { organizationEvaluated: [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY] }
          : {}),
      });
    },
    retryDelaysMs: [],
  });
  publishDesktopMainFeatureFlagAssignmentStore(store);
  let notifications = 0;
  cleanups.push(store.subscribe(() => (notifications += 1)));
  let resolving: Promise<void> = Promise.resolve();
  const followBoundary = createFeatureFlagAccountBoundary({
    assignment: {
      resolveFor: (subject) => {
        resolving = store.resolveFor(subject);
        return resolving;
      },
      refresh: () => store.refresh(),
    },
    devMode: { resolveFor: () => Promise.resolve() },
    ...(options.refreshIntervalMs === undefined
      ? {}
      : { refreshIntervalMs: options.refreshIntervalMs }),
  });
  const flips: ParsePolicy[] = [];
  cleanups.push(subscribeParsePolicyFlips((policy) => flips.push(policy)));
  const controller = startDesktopParsePolicyController({
    settings,
    readOrganization: () => organization,
  });
  cleanups.push(() => controller.dispose());
  const signIn = async (organizationId: Organization): Promise<void> => {
    organization = organizationId;
    followBoundary({
      status: DesktopAuthStatus.Authenticated,
      userId: SUBJECT,
      organizationId,
    });
    await resolving;
  };
  const signOut = async (): Promise<void> => {
    organization = null;
    followBoundary({
      status: DesktopAuthStatus.SignedOut,
      userId: null,
      organizationId: null,
    });
    await resolving;
  };
  cleanups.unshift(() => {
    signOut().catch(() => undefined);
  });

  await signIn(ORG_A);
  const boundaryReads = reads;
  const boundaryNotifications = notifications;
  const boundaryPersists = settings.persists;

  return {
    server,
    settings,
    store,
    flips,
    signIn,
    signOut,
    readsSinceBoundary: () => reads - boundaryReads,
    reads: () => reads,
    notificationsSinceBoundary: () => notifications - boundaryNotifications,
    persistsSinceBoundary: () => settings.persists - boundaryPersists,
  };
}

async function nextRefresh(
  intervalMs = FEATURE_FLAG_ASSIGNMENT_REFRESH_INTERVAL_MS
): Promise<void> {
  await vi.advanceTimersByTimeAsync(intervalMs);
}

describe("a running Desktop follows its organization's answer", () => {
  test("turns on after the hold when the answer goes from off to on", async () => {
    const desktop = await runningDesktop({ initiallyOn: false });
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.equal(effectiveDataRevision(), DATA_REVISION_BASE);

    desktop.server[ORG_A].on = true;
    await nextRefresh();
    assert.equal(desktop.readsSinceBoundary(), 1);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.deepEqual(desktop.flips, []);

    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.equal(effectiveDataRevision(), DATA_REVISION_ATTRIBUTION);
    assert.equal(desktop.settings.onFor, ORG_A);
    assert.deepEqual(desktop.flips, [PARSE_POLICY_ATTRIBUTION]);
  });

  test("turns off after the hold when the answer goes from on to off", async () => {
    const desktop = await runningDesktop({ initiallyOn: true });
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);

    desktop.server[ORG_A].on = false;
    await nextRefresh();
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.deepEqual(desktop.flips, []);

    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.equal(effectiveDataRevision(), DATA_REVISION_BASE);
    assert.equal(desktop.settings.onFor, null);
    assert.deepEqual(desktop.flips, [PARSE_POLICY_BASE]);
  });
});

describe("a read that is not the organization's answer keeps the verdict", () => {
  test("a failed read changes nothing, and the next good read still applies", async () => {
    const desktop = await runningDesktop({ initiallyOn: true });

    desktop.server[ORG_A].fail = true;
    desktop.server[ORG_A].on = false;
    await nextRefresh();
    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
    assert.equal(desktop.readsSinceBoundary(), 1);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.equal(desktop.settings.onFor, ORG_A);
    assert.equal(
      desktop.store.read().delivery,
      FeatureAssignmentDelivery.Assigned
    );
    assert.equal(desktop.notificationsSinceBoundary(), 0);
    assert.deepEqual(desktop.flips, []);

    desktop.server[ORG_A].fail = false;
    await nextRefresh();
    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.deepEqual(desktop.flips, [PARSE_POLICY_BASE]);
  });

  test("an answer not marked as the organization's changes nothing", async () => {
    const desktop = await runningDesktop({ initiallyOn: true });

    desktop.server[ORG_A].organizationEvaluated = false;
    desktop.server[ORG_A].on = false;
    await nextRefresh();
    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
    assert.equal(desktop.readsSinceBoundary(), 1);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.equal(desktop.settings.onFor, ORG_A);
    assert.equal(desktop.persistsSinceBoundary(), 0);
    assert.deepEqual(desktop.flips, []);
  });
});

describe("only a settled change flips", () => {
  test("a flip reverted within the hold causes no rebuild", async () => {
    const refreshIntervalMs = PARSE_POLICY_FLIP_HOLD_MS / 3;
    const desktop = await runningDesktop({
      initiallyOn: false,
      refreshIntervalMs,
    });

    desktop.server[ORG_A].on = true;
    await nextRefresh(refreshIntervalMs);
    desktop.server[ORG_A].on = false;
    await nextRefresh(refreshIntervalMs);
    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS * 2);

    assert.ok(desktop.readsSinceBoundary() >= 2);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.equal(desktop.settings.onFor, null);
    assert.equal(desktop.persistsSinceBoundary(), 0);
    assert.deepEqual(desktop.flips, []);
  });

  test("repeated reads of an unchanged answer cause no rebuild and no notification", async () => {
    const desktop = await runningDesktop({ initiallyOn: true });

    for (let tick = 0; tick < 3; tick += 1) {
      await nextRefresh();
    }
    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);

    assert.equal(desktop.readsSinceBoundary(), 3);
    assert.equal(desktop.notificationsSinceBoundary(), 0);
    assert.equal(desktop.persistsSinceBoundary(), 0);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.deepEqual(desktop.flips, []);
  });
});

describe("account boundaries behave as before", () => {
  test("sign-in reads at once, and sign-out keeps the on verdict and stops refreshing", async () => {
    const desktop = await runningDesktop({ initiallyOn: true });

    await desktop.signOut();
    const readsAtSignOut = desktop.reads();
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.equal(
      desktop.store.read().delivery,
      FeatureAssignmentDelivery.Unavailable
    );

    desktop.server[ORG_A].on = false;
    for (let tick = 0; tick < 3; tick += 1) {
      await nextRefresh();
    }
    assert.equal(desktop.reads(), readsAtSignOut);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.deepEqual(desktop.flips, []);

    await desktop.signIn(ORG_A);
    assert.equal(desktop.reads(), readsAtSignOut + 1);
    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.deepEqual(desktop.flips, [PARSE_POLICY_BASE]);
  });

  test("an organization switch goes off at once and the refresh follows the new organization", async () => {
    const desktop = await runningDesktop({ initiallyOn: true });

    await desktop.signIn(ORG_B);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.deepEqual(desktop.flips, [PARSE_POLICY_BASE]);
    assert.equal(desktop.settings.onFor, null);

    desktop.server[ORG_B].on = true;
    await nextRefresh();
    await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.equal(desktop.settings.onFor, ORG_B);
    assert.deepEqual(desktop.flips, [
      PARSE_POLICY_BASE,
      PARSE_POLICY_ATTRIBUTION,
    ]);
  });
});
