import { readFeatureAssignment } from "@repo/api/src/types/feature-assignment-boundary";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import { RetiredFeatureFlag } from "@repo/api/src/types/retired-feature-flags";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  warn: vi.fn(),
  getAllFeatureFlagsForAnyIdentity: vi.fn(),
  localTrustedEnabledFlagKeys: vi.fn((): readonly string[] => []),
  clerkIdByOrganization: new Map<string, string>([
    ["org-on", "clerk-org-on"],
    ["org-off", "clerk-org-off"],
  ]),
  evaluateServerFeatureFlagForOrganization: vi.fn(
    (_flag: unknown, clerkOrganizationId: string): Promise<boolean | null> =>
      Promise.resolve(clerkOrganizationId === "clerk-org-on")
  ),
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: mocks.warn },
}));

vi.mock("@/lib/feature-flag-identity", () => ({
  getAllFeatureFlagsForAnyIdentity: mocks.getAllFeatureFlagsForAnyIdentity,
  resolveDistinctIdsForIdentity: ({ userId }: { userId: string }) => [userId],
}));
vi.mock("@repo/database", () => ({
  withDb: async (
    fn: (db: {
      organization: {
        findUnique: (args: {
          where: { id: string };
        }) => Promise<{ clerkId: string } | null>;
      };
    }) => unknown
  ) =>
    await fn({
      organization: {
        findUnique: ({ where }) => {
          const clerkId = mocks.clerkIdByOrganization.get(where.id);
          return Promise.resolve(clerkId ? { clerkId } : null);
        },
      },
    }),
}));
vi.mock("@/lib/feature-flags/feature-flag-request-scope", () => ({
  currentFeatureFlagRequestScope: () => undefined,
}));
vi.mock("@/lib/feature-flags/server-feature-flag-evaluation", () => ({
  evaluateServerFeatureFlagForOrganization:
    mocks.evaluateServerFeatureFlagForOrganization,
  evaluateServerFeatureFlagForDistinctId: vi.fn(),
  resolveUnmemoizedFeatureFlagValue: () => Promise.resolve(undefined),
  localTrustedEnabledFlagKeys: mocks.localTrustedEnabledFlagKeys,
}));

import { ATTRIBUTION_ENGINE_FLAG_KEY } from "@repo/api/src/types/attribution-engine-flag";
import { ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY } from "@repo/api/src/types/attribution-evidence-policy-flag";
import { clearAttributionEvidenceGateMemo } from "@/lib/attribution-evidence-policy-feature";
import { ATTRIBUTION_ENGINE_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import {
  clearAttributionEngineGateMemo,
  desktopFeatureFlagsService,
} from "./service";

const EXPECTED_RETIRED_FLAGS = Object.fromEntries(
  Object.values(RetiredFeatureFlag).map((key) => [key, true])
);

const IDENTITY = {
  userId: "user-1",
  clerkUserId: "clerk-user-1",
  organizationId: "org-off",
};

describe("desktopFeatureFlagsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAttributionEvidenceGateMemo();
    clearAttributionEngineGateMemo();
  });
  afterEach(() => {
    vi.useRealTimers();
    mocks.evaluateServerFeatureFlagForOrganization.mockImplementation(
      async (_flag, clerkOrganizationId) =>
        clerkOrganizationId === "clerk-org-on"
    );
  });

  it("reports an evaluated assignment as resolved, verbatim", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({
      "agents-nav": true,
      "branches-cohort-transparency": false,
    });

    await expect(desktopFeatureFlagsService.get(IDENTITY)).resolves.toEqual({
      userId: "user-1",
      resolved: true,
      flags: {
        ...EXPECTED_RETIRED_FLAGS,
        "agents-nav": true,
        "branches-cohort-transparency": false,
        [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: false,
        [ATTRIBUTION_ENGINE_FLAG_KEY]: false,
      },
      organizationEvaluated: [
        ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
        ATTRIBUTION_ENGINE_FLAG_KEY,
      ],
    });
  });

  it("opens the keys a local-trusted stack names, over what PostHog answered", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({
      "branches-cohort-transparency": false,
      other: true,
    });
    mocks.localTrustedEnabledFlagKeys.mockReturnValue([
      "branches-cohort-transparency",
      "inbox-nav",
    ]);

    const reply = await desktopFeatureFlagsService.get(IDENTITY);

    expect(reply.flags).toMatchObject({
      "branches-cohort-transparency": true,
      "inbox-nav": true,
      other: true,
    });
  });

  it("opens nothing extra when no local-trusted key is named", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({ other: true });
    mocks.localTrustedEnabledFlagKeys.mockReturnValue([]);

    const reply = await desktopFeatureFlagsService.get(IDENTITY);

    expect(reply.flags).toEqual({
      other: true,
      ...EXPECTED_RETIRED_FLAGS,
      [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: false,
      [ATTRIBUTION_ENGINE_FLAG_KEY]: false,
    });
  });

  it("reports an EMPTY evaluated assignment as resolved — no open gates is an answer", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({});

    await expect(desktopFeatureFlagsService.get(IDENTITY)).resolves.toEqual({
      userId: "user-1",
      resolved: true,
      flags: {
        ...EXPECTED_RETIRED_FLAGS,
        [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: false,
        [ATTRIBUTION_ENGINE_FLAG_KEY]: false,
      },
      organizationEvaluated: [
        ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
        ATTRIBUTION_ENGINE_FLAG_KEY,
      ],
    });
  });

  it("keeps retired features enabled through the installed client's boundary when PostHog is unavailable", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue(null);

    const reply = await desktopFeatureFlagsService.get(IDENTITY);
    const read = readFeatureAssignment(
      JSON.parse(JSON.stringify(reply)),
      IDENTITY.userId
    );

    expect(read).toEqual({
      delivery: FeatureAssignmentDelivery.Assigned,
      flags: {
        ...EXPECTED_RETIRED_FLAGS,
        [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: false,
        [ATTRIBUTION_ENGINE_FLAG_KEY]: false,
      },
      organizationEvaluated: [
        ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
        ATTRIBUTION_ENGINE_FLAG_KEY,
      ],
    });
  });

  it("evaluates through the canonical multi-identity resolver, not a re-derived id", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({});

    await desktopFeatureFlagsService.get(IDENTITY);

    expect(mocks.getAllFeatureFlagsForAnyIdentity).toHaveBeenCalledWith(
      { userId: "user-1", clerkUserId: "clerk-user-1" },
      expect.any(String)
    );
  });

  it("answers the attribution flag from each account's organization (ISS-12552)", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({
      [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: false,
    });

    const onAccount = await desktopFeatureFlagsService.get({
      ...IDENTITY,
      userId: "user-on",
      organizationId: "org-on",
    });
    const offAccount = await desktopFeatureFlagsService.get({
      ...IDENTITY,
      userId: "user-off",
      organizationId: "org-off",
    });

    expect(onAccount.flags[ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]).toBe(true);
    expect(onAccount.flags[ATTRIBUTION_ENGINE_FLAG_KEY]).toBe(true);
    expect(offAccount.flags[ATTRIBUTION_ENGINE_FLAG_KEY]).toBe(false);
    expect(offAccount.flags[ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]).toBe(false);
    expect(onAccount.organizationEvaluated).toEqual([
      ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
      ATTRIBUTION_ENGINE_FLAG_KEY,
    ]);
    expect(offAccount.organizationEvaluated).toEqual([
      ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
      ATTRIBUTION_ENGINE_FLAG_KEY,
    ]);
  });

  it("omits the attribution flag when the organization's answer is unavailable", async () => {
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({
      "agents-nav": true,
      [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: false,
      [ATTRIBUTION_ENGINE_FLAG_KEY]: true,
    });
    mocks.evaluateServerFeatureFlagForOrganization
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    await expect(
      desktopFeatureFlagsService.get({ ...IDENTITY, organizationId: "org-on" })
    ).resolves.toEqual({
      userId: "user-1",
      resolved: true,
      flags: { ...EXPECTED_RETIRED_FLAGS, "agents-nav": true },
    });
  });

  it("memoizes the engine verdict, then logs provider failure and backs off without keeping an expired grant", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({
      "agents-nav": true,
    });
    const account = { ...IDENTITY, organizationId: "org-on" };
    expect(
      (await desktopFeatureFlagsService.get(account)).flags[
        ATTRIBUTION_ENGINE_FLAG_KEY
      ]
    ).toBe(true);
    expect(
      (await desktopFeatureFlagsService.get(account)).flags[
        ATTRIBUTION_ENGINE_FLAG_KEY
      ]
    ).toBe(true);
    expect(
      mocks.evaluateServerFeatureFlagForOrganization
    ).toHaveBeenCalledTimes(2);

    vi.setSystemTime(30_001);
    mocks.evaluateServerFeatureFlagForOrganization.mockImplementation(
      (flag, clerkOrganizationId) => {
        if (flag && flag === ATTRIBUTION_ENGINE_SERVER_FLAG) {
          return Promise.reject(new Error("Fixture provider unavailable"));
        }
        return Promise.resolve(clerkOrganizationId === "clerk-org-on");
      }
    );
    const first = await desktopFeatureFlagsService.get(account);
    const second = await desktopFeatureFlagsService.get(account);
    expect(first.flags[ATTRIBUTION_ENGINE_FLAG_KEY]).toBeUndefined();
    expect(second).toEqual(first);
    expect(second.flags["agents-nav"]).toBe(true);
    expect(mocks.warn).toHaveBeenCalledWith(
      "desktop_attribution_engine_flag_unavailable",
      expect.objectContaining({
        organizationId: "org-on",
        reason: "evaluation-failed",
      })
    );
    expect(mocks.warn).toHaveBeenCalledOnce();
  });
});

it("pins retired assignments on despite a stale disabled response", async () => {
  mocks.getAllFeatureFlagsForAnyIdentity.mockResolvedValue({
    "desktop-session-replay": false,
    "session-trace-tab": false,
  });
  const assignment = await desktopFeatureFlagsService.get(IDENTITY);
  expect(assignment.flags["desktop-session-replay"]).toBe(true);
  expect(assignment.flags["session-trace-tab"]).toBe(false);
});
it("enables only the retired replay capability for anonymous installs", async () => {
  vi.clearAllMocks();
  const reply = await desktopFeatureFlagsService.getAnonymous("node-1");

  expect(
    readFeatureAssignment(JSON.parse(JSON.stringify(reply)), null)
  ).toEqual({
    delivery: FeatureAssignmentDelivery.Assigned,
    flags: { [RetiredFeatureFlag.DesktopSessionReplay]: true },
  });
  expect(mocks.getAllFeatureFlagsForAnyIdentity).not.toHaveBeenCalled();
});
