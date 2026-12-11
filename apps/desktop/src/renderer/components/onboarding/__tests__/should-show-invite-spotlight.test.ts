import { describe, expect, it } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import type { SyncConsentRecord } from "../../../../shared/sync-consent";
import { shouldShowInviteSpotlight } from "../invite-spotlight";

const ORG_ID = "org_acme";
const OTHER_ORG_ID = "org_other";

const CONSENTED: SyncConsentRecord = {
  bound: true,
  organizationId: ORG_ID,
  tier: "metadata",
};

function eligible(
  overrides: Partial<Parameters<typeof shouldShowInviteSpotlight>[0]> = {}
) {
  return {
    authStatus: DesktopAuthStatus.Authenticated,
    dismissal: { dismissed: false, organizationId: ORG_ID },
    guidedOnboardingOpen: false,
    organizationId: ORG_ID,
    record: CONSENTED,
    recordResolved: true,
    ...overrides,
  };
}

describe("shouldShowInviteSpotlight", () => {
  it("shows for an authenticated org member who has consented and not answered", () => {
    expect(shouldShowInviteSpotlight(eligible())).toBe(true);
  });

  it("withholds on a signed-out device", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({ authStatus: DesktopAuthStatus.SignedOut })
      )
    ).toBe(false);
  });

  it("withholds while auth is still settling", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({ authStatus: DesktopAuthStatus.AwaitingRedirect })
      )
    ).toBe(false);
  });

  it("withholds when there is no org to invite anyone into", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({
          dismissal: { dismissed: false, organizationId: null },
          organizationId: null,
        })
      )
    ).toBe(false);
  });

  it("withholds until the consent record has been read", () => {
    expect(shouldShowInviteSpotlight(eligible({ recordResolved: false }))).toBe(
      false
    );
  });

  it("withholds when the consent record is unreadable", () => {
    expect(shouldShowInviteSpotlight(eligible({ record: null }))).toBe(false);
  });

  it("withholds while the consent takeover still owns the screen", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({
          record: { bound: false, organizationId: null, tier: null },
        })
      )
    ).toBe(false);
  });

  it("withholds while the guided onboarding takeover is on screen", () => {
    expect(
      shouldShowInviteSpotlight(eligible({ guidedOnboardingOpen: true }))
    ).toBe(false);
  });

  it("withholds when consent was recorded for a DIFFERENT org", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({
          record: { bound: true, organizationId: OTHER_ORG_ID, tier: "full" },
        })
      )
    ).toBe(false);
  });

  it("withholds once the nudge has been answered for this org", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({ dismissal: { dismissed: true, organizationId: ORG_ID } })
      )
    ).toBe(false);
  });

  it("withholds until the dismissal has been read for THIS org", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({ dismissal: { dismissed: false, organizationId: null } })
      )
    ).toBe(false);
  });

  it("does not carry another org's answer into this one", () => {
    expect(
      shouldShowInviteSpotlight(
        eligible({
          dismissal: { dismissed: true, organizationId: OTHER_ORG_ID },
        })
      )
    ).toBe(false);
  });
});
