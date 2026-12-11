import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockUseOrganization = vi.fn();
const mockUseAuth = vi.fn();
const mockUseRouteParams = vi.fn();
const mockUseLocalTrustedIdentity = vi.fn();

vi.mock("@repo/auth/client", () => ({
  useOrganization: () => mockUseOrganization(),
  useAuth: () => mockUseAuth(),
}));

vi.mock("@repo/navigation/use-route-params", () => ({
  useRouteParams: () => mockUseRouteParams(),
}));

vi.mock("@repo/auth/local-trusted-client", () => ({
  useLocalTrustedIdentity: () => mockUseLocalTrustedIdentity(),
}));

const LOCAL_TRUSTED_IDENTITY = {
  orgId: "org_e2e_local_trusted",
  orgSlug: "closedloop-ai",
  userId: "user_e2e_local_trusted",
};

async function loadHook() {
  const mod = await import("@/hooks/use-org-slug");
  return mod.useOrgSlug;
}

describe("useOrgSlug", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockUseAuth.mockReturnValue({ isSignedIn: true });
    mockUseLocalTrustedIdentity.mockReturnValue(null);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the orgSlug route param when present", async () => {
    mockUseRouteParams.mockReturnValue({ orgSlug: "acme" });
    mockUseOrganization.mockReturnValue({ organization: null, isLoaded: true });

    const useOrgSlug = await loadHook();
    const { result } = renderHook(() => useOrgSlug());

    expect(result.current).toBe("acme");
  });

  it("falls back to the Clerk active organization slug when no route param", async () => {
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({
      organization: { slug: "globex" },
      isLoaded: true,
    });

    const useOrgSlug = await loadHook();
    const { result } = renderHook(() => useOrgSlug());

    expect(result.current).toBe("globex");
  });

  it("returns empty string while Clerk is still loading", async () => {
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({
      organization: null,
      isLoaded: false,
    });

    const useOrgSlug = await loadHook();
    const { result } = renderHook(() => useOrgSlug());

    expect(result.current).toBe("");
  });

  it("returns empty string (no throw) when loaded with no active org — the / transition case", async () => {
    vi.stubEnv("NODE_ENV", "production");
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({ organization: null, isLoaded: true });

    const useOrgSlug = await loadHook();
    const { result } = renderHook(() => useOrgSlug());

    expect(result.current).toBe("");
  });

  it("throws in non-production when loaded with no active org (dev misuse signal)", async () => {
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({ organization: null, isLoaded: true });

    const useOrgSlug = await loadHook();

    expect(() => renderHook(() => useOrgSlug())).toThrow(
      "No active organization"
    );
  });

  it("returns empty string (no throw) during sign-out when signed out", async () => {
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({ organization: null, isLoaded: true });
    mockUseAuth.mockReturnValue({ isSignedIn: false });

    const useOrgSlug = await loadHook();
    const { result } = renderHook(() => useOrgSlug());

    expect(result.current).toBe("");
  });
  it("names the synthetic session's org when Clerk has none (ISS-10335)", async () => {
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({ organization: null, isLoaded: true });
    mockUseLocalTrustedIdentity.mockReturnValue(LOCAL_TRUSTED_IDENTITY);

    const useOrgSlug = await loadHook();
    const { result } = renderHook(() => useOrgSlug());

    expect(result.current).toBe(LOCAL_TRUSTED_IDENTITY.orgSlug);
  });
});

describe("useNavOrgSlug", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockUseAuth.mockReturnValue({ isSignedIn: true });
    mockUseLocalTrustedIdentity.mockReturnValue(null);
  });

  it("prefers the active organization's slug over a foreign URL slug", async () => {
    mockUseRouteParams.mockReturnValue({ orgSlug: "craft-five" });
    mockUseOrganization.mockReturnValue({
      organization: { slug: "closedloop-ai" },
      isLoaded: true,
    });

    const useNavOrgSlug = await loadNavHook();
    const { result } = renderHook(() => useNavOrgSlug());

    expect(result.current).toBe("closedloop-ai");
  });

  it("returns empty rather than the URL slug while the active org is unresolved", async () => {
    mockUseRouteParams.mockReturnValue({ orgSlug: "acme" });
    mockUseOrganization.mockReturnValue({
      organization: null,
      isLoaded: false,
    });

    const useNavOrgSlug = await loadNavHook();
    const { result } = renderHook(() => useNavOrgSlug());

    expect(result.current).toBe("");
  });

  it("returns empty when Clerk has loaded with no active organization", async () => {
    mockUseRouteParams.mockReturnValue({ orgSlug: "acme" });
    mockUseOrganization.mockReturnValue({
      organization: null,
      isLoaded: true,
    });

    const useNavOrgSlug = await loadNavHook();
    const { result } = renderHook(() => useNavOrgSlug());

    expect(result.current).toBe("");
  });

  it("names the synthetic session's org when Clerk has none (ISS-10335)", async () => {
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({
      organization: null,
      isLoaded: true,
    });
    mockUseLocalTrustedIdentity.mockReturnValue(LOCAL_TRUSTED_IDENTITY);

    const useNavOrgSlug = await loadNavHook();
    const { result } = renderHook(() => useNavOrgSlug());

    expect(result.current).toBe(LOCAL_TRUSTED_IDENTITY.orgSlug);
  });

  it("still prefers a resolved Clerk org over the synthetic identity", async () => {
    mockUseRouteParams.mockReturnValue({});
    mockUseOrganization.mockReturnValue({
      organization: { slug: "globex" },
      isLoaded: true,
    });
    mockUseLocalTrustedIdentity.mockReturnValue(LOCAL_TRUSTED_IDENTITY);

    const useNavOrgSlug = await loadNavHook();
    const { result } = renderHook(() => useNavOrgSlug());

    expect(result.current).toBe("globex");
  });
});

async function loadNavHook() {
  const mod = await import("@/hooks/use-org-slug");
  return mod.useNavOrgSlug;
}
