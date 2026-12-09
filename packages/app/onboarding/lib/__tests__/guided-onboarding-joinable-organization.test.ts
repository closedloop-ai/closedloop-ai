import { describe, expect, it } from "vitest";
import { OnboardingJoinAuthority } from "../../components/guided-onboarding-data";
import { resolveJoinableOrganization } from "../guided-onboarding-joinable-organization";

const MEMBERSHIP_JOIN = {
  authority: OnboardingJoinAuthority.Membership,
  id: "org_acme",
} as const;

function joinable(name: string | null | undefined) {
  return { join: MEMBERSHIP_JOIN, name };
}

describe("resolveJoinableOrganization", () => {
  it("names the active organization without waiting on the joinable lookup", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "Acme Research",
        lookupSettled: false,
      })
    ).toEqual({ name: "Acme Research", status: "available" });
  });

  it("withholds an answer while the joinable lookup has not reported", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: null,
        joinableOrganizations: [],
        lookupSettled: false,
      })
    ).toEqual({ status: "unknown" });
  });

  it("states a reported failure as unavailable, not as empty and not as pending", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "",
        joinableOrganizations: [],
        lookupFailed: true,
        lookupSettled: true,
      })
    ).toEqual({ status: "unavailable" });
  });

  it("withholds an answer when a failure has not reported yet", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "",
        joinableOrganizations: [],
        lookupFailed: true,
        lookupSettled: false,
      })
    ).toEqual({ status: "unknown" });
  });

  it("keeps the failed arm and marks it retrying while a re-read is in flight", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "",
        joinableOrganizations: [],
        lookupFailed: true,
        lookupRetrying: true,
        lookupSettled: true,
      })
    ).toEqual({ lookupRetrying: true, status: "unavailable" });
  });

  it("leaves the retrying flag off on a settled failure", () => {
    const resolved = resolveJoinableOrganization({
      activeOrganizationName: "",
      joinableOrganizations: [],
      lookupFailed: true,
      lookupSettled: true,
    });

    expect("lookupRetrying" in resolved).toBe(false);
  });

  it("marks a partial failure retrying while its re-read is in flight", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "",
        joinableOrganizations: [joinable("Acme Research")],
        lookupFailed: true,
        lookupRetrying: true,
        lookupSettled: true,
      })
    ).toEqual({
      join: MEMBERSHIP_JOIN,
      lookupRetrying: true,
      name: "Acme Research",
      partialLookupFailure: true,
      status: "available",
    });
  });

  it("still offers a substantiated candidate when the other read failed", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "",
        joinableOrganizations: [joinable("Acme Research")],
        lookupFailed: true,
        lookupSettled: true,
      })
    ).toEqual({
      join: MEMBERSHIP_JOIN,
      name: "Acme Research",
      partialLookupFailure: true,
      status: "available",
    });
  });

  it("leaves the flag off when both authorities answered", () => {
    const resolved = resolveJoinableOrganization({
      activeOrganizationName: "",
      joinableOrganizations: [joinable("Acme Research")],
      lookupSettled: true,
    });

    expect(resolved).toEqual({
      join: MEMBERSHIP_JOIN,
      name: "Acme Research",
      status: "available",
    });
    expect("partialLookupFailure" in resolved).toBe(false);
  });

  it("still names the active organization when the joinable lookup failed", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "Acme Research",
        lookupFailed: true,
        lookupSettled: true,
      })
    ).toEqual({ name: "Acme Research", status: "available" });
  });

  it("offers a substantiated membership or invitation once the lookup reports", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "",
        joinableOrganizations: [joinable("Acme Research")],
        lookupSettled: true,
      })
    ).toEqual({
      join: MEMBERSHIP_JOIN,
      name: "Acme Research",
      status: "available",
    });
  });

  it("settles on none when the lookup reported nothing joinable", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "",
        joinableOrganizations: [],
        lookupSettled: true,
      })
    ).toEqual({ status: "none" });
  });

  it("ignores blank names rather than offering a nameless organization", () => {
    expect(
      resolveJoinableOrganization({
        activeOrganizationName: "   ",
        joinableOrganizations: ["", "   ", null, undefined].map(joinable),
        lookupSettled: true,
      })
    ).toEqual({ status: "none" });
  });

  it("trims the name it reports and carries the host's join target", () => {
    expect(
      resolveJoinableOrganization({
        joinableOrganizations: [joinable("  Acme Research  ")],
        lookupSettled: true,
      })
    ).toEqual({
      join: MEMBERSHIP_JOIN,
      name: "Acme Research",
      status: "available",
    });
  });
});
