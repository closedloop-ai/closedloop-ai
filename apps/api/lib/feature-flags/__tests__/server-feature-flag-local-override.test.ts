import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { isFeatureFlagEnabledForGroup, isLocalTrustedAuthActive } = vi.hoisted(
  () => ({
    isFeatureFlagEnabledForGroup: vi.fn(),
    isLocalTrustedAuthActive: vi.fn(),
  })
);

vi.mock("@repo/analytics/feature-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/analytics/feature-flags")>()),
  isFeatureFlagEnabledForGroup,
}));
vi.mock("@repo/auth/auth-mode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/auth/auth-mode")>()),
  isLocalTrustedAuthActive,
}));

import {
  evaluateServerFeatureFlagForOrganization,
  LOCAL_TRUSTED_ENABLED_SERVER_FLAGS_ENV,
} from "../server-feature-flag-evaluation";
import {
  SESSION_MESH_V1_SERVER_FLAG,
  TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG,
} from "../server-feature-flags";

describe("local-trusted server flag override", () => {
  beforeEach(() => {
    isFeatureFlagEnabledForGroup.mockResolvedValue(null);
    isLocalTrustedAuthActive.mockReturnValue(true);
    process.env[LOCAL_TRUSTED_ENABLED_SERVER_FLAGS_ENV] =
      ` ${SESSION_MESH_V1_SERVER_FLAG.key} `;
  });
  afterEach(() => {
    Reflect.deleteProperty(process.env, LOCAL_TRUSTED_ENABLED_SERVER_FLAGS_ENV);
  });

  it("opens a named flag when the stack is local-trusted", async () => {
    await expect(
      evaluateServerFeatureFlagForOrganization(
        SESSION_MESH_V1_SERVER_FLAG,
        "org_1"
      )
    ).resolves.toBe(true);
  });

  it("leaves an unnamed flag to PostHog", async () => {
    await expect(
      evaluateServerFeatureFlagForOrganization(
        TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG,
        "org_1"
      )
    ).resolves.toBeNull();
  });

  it("ignores the variable when the stack is not local-trusted", async () => {
    isLocalTrustedAuthActive.mockReturnValue(false);
    await expect(
      evaluateServerFeatureFlagForOrganization(
        SESSION_MESH_V1_SERVER_FLAG,
        "org_1"
      )
    ).resolves.toBeNull();
  });

  it("ignores an unset variable even on a local-trusted stack", async () => {
    Reflect.deleteProperty(process.env, LOCAL_TRUSTED_ENABLED_SERVER_FLAGS_ENV);
    await expect(
      evaluateServerFeatureFlagForOrganization(
        SESSION_MESH_V1_SERVER_FLAG,
        "org_1"
      )
    ).resolves.toBeNull();
  });
});
