import { ATTRIBUTION_ENGINE_FLAG_KEY } from "@repo/api/src/types/attribution-engine-flag";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isFeatureFlagEnabledForAnyIdentity } from "@/lib/feature-flag-identity";
import {
  defineGrantFlag,
  ServerFeatureFlagKind,
  type ServerFeatureFlagKind as ServerFeatureFlagKindType,
} from "@/lib/feature-flags/server-feature-flag";
import { evaluateServerFeatureFlagForDistinctId } from "@/lib/feature-flags/server-feature-flag-evaluation";
import {
  isFlagSuppressed,
  suppressGrants,
} from "@/lib/feature-flags/server-feature-flag-suppression";
import {
  listServerFeatureFlags,
  SESSION_MESH_V1_SERVER_FLAG,
  suppressAllGrants,
  WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG,
} from "@/lib/feature-flags/server-feature-flags";

vi.mock("@repo/analytics/feature-flags", () => ({
  isFeatureFlagEnabledForDistinctId: vi.fn(),
  getAllFeatureFlagsForDistinctId: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: vi.fn() },
}));

const { Grant, Restriction } = ServerFeatureFlagKind;

const EXPECTED_CLASSIFICATION: Readonly<
  Record<string, ServerFeatureFlagKindType>
> = {
  "artifact-status-root-order": Grant,
  "dev-mode": Grant,
  "pensero-integration": Grant,
  "pensero-points-per-dollar": Grant,
  "session-mesh-v1": Grant,
  "attribution-evidence-policy": Grant,
  [ATTRIBUTION_ENGINE_FLAG_KEY]: Grant,
  "token-capitalization-report": Grant,
  "web-guided-onboarding-required-phases": Restriction,
  // ISS-14953: holds a reader inside the blocking download step until a session
  // has synced, so withholding it WIDENS what is reachable -- Restriction.
  "onboarding-sync-improvements": Restriction,
};

const IDENTITY = { userId: "user-1", clerkUserId: "clerk-1" };
const LOG_KEY = "iss7778_classification_test_flag_unavailable";

async function loadAnalyticsMock() {
  const analytics = await import("@repo/analytics/feature-flags");
  return vi.mocked(analytics.isFeatureFlagEnabledForDistinctId);
}

describe("server feature flag classification (ISS-7778)", () => {
  beforeEach(async () => {
    (await loadAnalyticsMock()).mockReset();
  });

  it("classifies every registered flag exactly as the pinned contract says", () => {
    const actual: Record<string, ServerFeatureFlagKindType> = {};
    for (const flag of listServerFeatureFlags()) {
      actual[flag.key] = flag.kind;
    }
    expect(actual).toEqual(EXPECTED_CLASSIFICATION);
  });

  it("registers exactly the flags the pinned contract enumerates", () => {
    expect(listServerFeatureFlags()).toHaveLength(
      Object.keys(EXPECTED_CLASSIFICATION).length
    );
  });

  it("classifies the required-phases gate as a restriction", () => {
    expect(WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG.kind).toBe(
      Restriction
    );
  });
});

describe("the required-phases gate is not suppressible (ISS-11073)", () => {
  it("classifies the required-phases gate as a restriction", () => {
    expect(WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG.kind).toBe(
      Restriction
    );
  });

  it("leaves the required-phases gate reachable under a blanket suppression", () => {
    expect(
      isFlagSuppressed(
        suppressAllGrants(),
        WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG
      )
    ).toBe(false);
  });

  it("still withholds a real grant in the same blanket suppression", () => {
    expect(
      isFlagSuppressed(suppressAllGrants(), SESSION_MESH_V1_SERVER_FLAG)
    ).toBe(true);
  });
});

describe("blanket suppression can only withhold grants (ISS-7778)", () => {
  beforeEach(async () => {
    (await loadAnalyticsMock()).mockReset();
  });

  it("leaves every restriction reachable under a blanket suppression", () => {
    const suppression = suppressAllGrants();
    for (const flag of listServerFeatureFlags()) {
      if (flag.kind === Restriction) {
        expect(isFlagSuppressed(suppression, flag)).toBe(false);
      }
    }
  });

  it("withholds every grant under the same blanket suppression", () => {
    const suppression = suppressAllGrants();
    for (const flag of listServerFeatureFlags()) {
      if (flag.kind === Grant) {
        expect(isFlagSuppressed(suppression, flag)).toBe(true);
      }
    }
  });

  it("still evaluates a restriction against PostHog when everything is suppressed", async () => {
    const isEnabled = await loadAnalyticsMock();
    isEnabled.mockResolvedValue(true);

    await expect(
      isFeatureFlagEnabledForAnyIdentity(
        WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG,
        IDENTITY,
        LOG_KEY,
        suppressAllGrants()
      )
    ).resolves.toBe(true);
    expect(isEnabled).toHaveBeenCalledWith(
      "web-guided-onboarding-required-phases",
      "clerk-1"
    );
  });

  it("withholds a grant through the same call path, without asking PostHog", async () => {
    const isEnabled = await loadAnalyticsMock();
    isEnabled.mockResolvedValue(true);

    await expect(
      isFeatureFlagEnabledForAnyIdentity(
        SESSION_MESH_V1_SERVER_FLAG,
        IDENTITY,
        LOG_KEY,
        suppressAllGrants()
      )
    ).resolves.toBe(false);
    expect(isEnabled).not.toHaveBeenCalled();
  });

  it("reports a suppressed grant as an answered false, not as unavailable", async () => {
    await expect(
      evaluateServerFeatureFlagForDistinctId(
        SESSION_MESH_V1_SERVER_FLAG,
        "clerk-1",
        suppressAllGrants()
      )
    ).resolves.toBe(false);
  });

  it("passes a flag straight through when no suppression is supplied", async () => {
    const isEnabled = await loadAnalyticsMock();
    isEnabled.mockResolvedValue(true);

    await expect(
      evaluateServerFeatureFlagForDistinctId(
        SESSION_MESH_V1_SERVER_FLAG,
        "clerk-1"
      )
    ).resolves.toBe(true);
  });

  it("suppresses only the grants it was given", () => {
    const suppression = suppressGrants([SESSION_MESH_V1_SERVER_FLAG]);

    expect(isFlagSuppressed(suppression, SESSION_MESH_V1_SERVER_FLAG)).toBe(
      true
    );
    expect(
      isFlagSuppressed(
        suppression,
        WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG
      )
    ).toBe(false);
  });

  /**
   * The unrepresentability claim, checked by the compiler rather than at
   * runtime: `tsc` must reject a restriction here. If `suppressGrants` ever
   * widens to accept `ServerFeatureFlag`, this `@ts-expect-error` becomes
   * unused and typecheck FAILS — so the guard cannot rot silently.
   */
  it("cannot express a suppression containing a restriction", () => {
    const suppression = suppressGrants([
      // @ts-expect-error — a RestrictionFeatureFlag is not a GrantFeatureFlag.
      WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG,
    ]);
    expect(suppression.suppressedKeys.size).toBe(1);
  });

  /**
   * THE COUNTEREXAMPLE THE TEST ABOVE DOES NOT COVER (PR #6494 review).
   *
   * Passing the restriction DESCRIPTOR fails, but `defineGrantFlag` is public
   * and generic over `Key extends string`, so re-declaring the kind for a
   * restriction's KEY produces a `GrantFeatureFlag<Key>` that satisfied the old
   * open parameter. Because `isFlagSuppressed` is deliberately membership-only,
   * the resulting suppression would withhold the restriction itself — for the
   * required-phases gate, settling a first user straight to `Ready` past the
   * blocking phases (ISS-11073, above). The original counterexample was the
   * PoP enforcement key, retired disabled in the October 2026 cleanup.
   *
   * `suppressGrants` now takes the registry-derived grant union, in which that
   * key exists only as a restriction. If the parameter ever widens back to
   * `GrantFeatureFlag<string>`, this `@ts-expect-error` goes unused and
   * typecheck FAILS, so the narrowing cannot rot silently.
   */
  it("cannot express a suppression built by re-declaring a restriction key as a grant", () => {
    const forgedGrant = defineGrantFlag(
      WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG.key
    );
    const suppression = suppressGrants([
      // @ts-expect-error — a re-declared restriction key is not a REGISTERED grant.
      forgedGrant,
    ]);

    expect(
      isFlagSuppressed(
        suppression,
        WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG
      )
    ).toBe(true);
  });

  it("still accepts a registered grant descriptor", () => {
    expect(
      isFlagSuppressed(
        suppressGrants([SESSION_MESH_V1_SERVER_FLAG]),
        SESSION_MESH_V1_SERVER_FLAG
      )
    ).toBe(true);
  });

  it("cannot express a suppression built by hand around the constructor", () => {
    const forged = {
      suppressedKeys: new Set([
        WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG.key,
      ]),
    };

    expect(
      isFlagSuppressed(
        // @ts-expect-error — an unbranded object literal is not a GrantSuppression.
        forged,
        WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG
      )
    ).toBe(true);
  });
});
