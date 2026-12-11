import assert from "node:assert/strict";
import { ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY } from "@repo/api/src/types/attribution-evidence-policy-flag";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import { fetchDesktopFeatureFlags } from "../src/main/auth/desktop-feature-flags-client.js";
import {
  effectiveParsePolicy,
  setEffectiveParsePolicy,
} from "../src/main/parse-policy/effective-parse-policy.js";
import {
  PARSE_POLICY_ATTRIBUTION,
  PARSE_POLICY_BASE,
} from "../src/main/parse-policy/parse-policy.js";
import {
  PARSE_POLICY_FLIP_HOLD_MS,
  type ParsePolicyController,
  startDesktopParsePolicyController,
} from "../src/main/parse-policy/parse-policy-resolver.js";

const SUBJECT = "user-1";
const ORGANIZATION = "org-a";

let controller: ParsePolicyController | null = null;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  controller?.dispose();
  controller = null;
  vi.useRealTimers();
  publishDesktopMainFeatureFlagAssignmentStore(null);
  setEffectiveParsePolicy(PARSE_POLICY_BASE);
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
  const settings = {
    onFor: null as string | null,
    getAttributionEvidenceParsePolicyOrganizationId() {
      return this.onFor;
    },
    setAttributionEvidenceParsePolicyOrganizationId(onFor: string | null) {
      this.onFor = onFor;
    },
  };
  controller = startDesktopParsePolicyController({
    settings,
    readOrganization: () => ORGANIZATION,
  });
  await store.resolveFor(SUBJECT);
  await vi.advanceTimersByTimeAsync(PARSE_POLICY_FLIP_HOLD_MS);
  return { store, settings };
}

const onAnswer = {
  userId: SUBJECT,
  resolved: true,
  flags: { [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: true },
};

describe("the organization answer through the real client parse", () => {
  test("an answer the API marks as the organization's turns attribution on", async () => {
    const { store, settings } = await desktopAnswering({
      ...onAnswer,
      organizationEvaluated: [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY],
    });

    assert.deepEqual(store.read().organizationEvaluated, [
      ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
    ]);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_ATTRIBUTION);
    assert.equal(settings.onFor, ORGANIZATION);
  });

  test("an API that predates the marker leaves the policy off", async () => {
    const { store, settings } = await desktopAnswering(onAnswer);

    assert.equal(store.read().organizationEvaluated, undefined);
    assert.equal(store.isEnabled(ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY), true);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.equal(settings.onFor, null);
  });

  test("an unreadable marker is no marker and keeps the rest of the assignment", async () => {
    const { store, settings } = await desktopAnswering({
      ...onAnswer,
      organizationEvaluated: ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
    });

    assert.equal(store.read().organizationEvaluated, undefined);
    assert.equal(store.isEnabled(ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY), true);
    assert.equal(effectiveParsePolicy(), PARSE_POLICY_BASE);
    assert.equal(settings.onFor, null);
  });
});
