import {
  SettingsPanelId,
  SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel";
import { parseSettingsRouteParams } from "@repo/api/src/types/settings-route";
import { describe, expect, it } from "vitest";
import { SettingsTab } from "@/app/(authenticated)/[orgSlug]/settings/settings-tabs";
import { resolveRedirectSearchParams } from "@/lib/app-route-redirects";
import {
  isRetainedLegacySettingsPath,
  resolveLegacySettingsFragmentPanel,
  resolveLegacyTabForV2Panel,
  resolveV2SettingsDeepLink,
  SettingsDeepLinkSource,
} from "@/lib/settings-migration/settings-deep-link-adapters";

const DESKTOP_AUTHORIZE_PATH = "/settings/integrations/desktop/authorize";
const DESKTOP_CONNECT_PATH = "/settings/integrations/desktop/connect";

describe("AC2.1 old URLs", () => {
  it("carries a retired /organization bookmark through both hops to the v2 General panel", () => {
    const overlay = resolveRedirectSearchParams("/organization", null);

    expect(overlay?.set).toEqual({ tab: SettingsTab.Organization });

    const resolved = resolveV2SettingsDeepLink({ tab: overlay?.set.tab });

    expect(resolved.panel).toBe(SettingsPanelId.OrganizationGeneral);
    expect(resolved.source).toBe(SettingsDeepLinkSource.LegacyTab);
  });

  it("resolves a bookmarked admin tab to its own panel rather than the default", () => {
    expect(
      resolveV2SettingsDeepLink({ tab: SettingsTab.CustomFields })
    ).toEqual({
      panel: SettingsPanelId.CustomFields,
      intent: SettingsPanelIntent.View,
      source: SettingsDeepLinkSource.LegacyTab,
    });
  });
});

describe("AC2.2 OAuth callbacks", () => {
  it("sends a Linear callback to Plugins even when ?tab= names another tab", () => {
    const resolved = resolveV2SettingsDeepLink({
      linear: "connected",
      tab: SettingsTab.Profile,
    });

    expect(resolved.panel).toBe(SettingsPanelId.Plugins);
    expect(resolved.source).toBe(SettingsDeepLinkSource.Callback);
  });

  it("reports a GitHub callback as unowned rather than sending it to Profile", () => {
    const resolved = resolveV2SettingsDeepLink({
      github: "requires_confirmation",
    });

    expect(resolved.source).toBe(SettingsDeepLinkSource.UnownedCallback);
    expect(resolved.panel).toBe(SettingsPanelId.Profile);
  });

  it("opens Plugins for a Google Drive callback, which mounts the Drive card", () => {
    const resolved = resolveV2SettingsDeepLink({
      google: "success",
      tab: SettingsTab.Profile,
    });

    expect(resolved.panel).toBe(SettingsPanelId.Plugins);
    expect(resolved.source).toBe(SettingsDeepLinkSource.Callback);
  });

  it("keeps an unowned callback distinct from a link that named nothing", () => {
    expect(resolveV2SettingsDeepLink({}).source).toBe(
      SettingsDeepLinkSource.Default
    );
    expect(
      resolveV2SettingsDeepLink({ github: "requires_confirmation" }).source
    ).not.toBe(SettingsDeepLinkSource.Default);
  });

  it("still detects a callback carried in a repeated key with a blank first entry", () => {
    const resolved = resolveV2SettingsDeepLink({
      linear: ["", "connected"],
      tab: SettingsTab.Profile,
    });

    expect(resolved.panel).toBe(SettingsPanelId.Plugins);
    expect(resolved.source).toBe(SettingsDeepLinkSource.Callback);
  });

  it("does not treat an empty callback value as a round trip", () => {
    const resolved = resolveV2SettingsDeepLink({
      github: "",
      tab: SettingsTab.ApiKeys,
    });

    expect(resolved.panel).toBe(SettingsPanelId.ApiKeys);
    expect(resolved.source).toBe(SettingsDeepLinkSource.LegacyTab);
  });
});

describe("AC2.3 bookmarked Members links", () => {
  it("lands a v2 Members bookmark on the legacy tab that administers members", () => {
    expect(resolveLegacyTabForV2Panel(SettingsPanelId.Members)).toBe(
      SettingsTab.Organization
    );
  });

  it("keeps Members distinct from the General panel it shares a legacy tab with", () => {
    expect(
      resolveV2SettingsDeepLink({ tab: SettingsTab.Organization }).panel
    ).toBe(SettingsPanelId.OrganizationGeneral);
  });
});

describe("AC2.4 older Desktop requests", () => {
  it("marks the device-authorize and device-connect paths as retained", () => {
    expect(isRetainedLegacySettingsPath(DESKTOP_AUTHORIZE_PATH)).toBe(true);
    expect(isRetainedLegacySettingsPath(DESKTOP_CONNECT_PATH)).toBe(true);
    expect(isRetainedLegacySettingsPath(`/acme${DESKTOP_AUTHORIZE_PATH}`)).toBe(
      true
    );
  });

  it("retains the pairing URL in the form the service actually mints it", () => {
    expect(
      isRetainedLegacySettingsPath(`${DESKTOP_CONNECT_PATH}?code=ABCD-1234`)
    ).toBe(true);
    expect(
      isRetainedLegacySettingsPath(
        `/acme${DESKTOP_AUTHORIZE_PATH}?provider=github`
      )
    ).toBe(true);
    expect(
      isRetainedLegacySettingsPath(`/acme${DESKTOP_AUTHORIZE_PATH}?tab=x#frag`)
    ).toBe(true);
  });

  it("does not let a query smuggle a retained prefix onto another path", () => {
    expect(
      isRetainedLegacySettingsPath(
        `/acme/settings/other?next=${DESKTOP_CONNECT_PATH}`
      )
    ).toBe(false);
  });

  it("does not retain the Settings root, which is the surface v2 replaces", () => {
    expect(isRetainedLegacySettingsPath("/acme/settings")).toBe(false);
    expect(isRetainedLegacySettingsPath("/acme/branches")).toBe(false);
  });

  it("gives a Desktop authorize URL no Settings query overlay", () => {
    expect(
      resolveRedirectSearchParams(DESKTOP_AUTHORIZE_PATH, "acme")
    ).toBeNull();
  });
});

describe("AC2.5 unknown fields", () => {
  it("returns the authorized default panel for an unrecognized tab", () => {
    const resolved = resolveV2SettingsDeepLink({ tab: "admin" });

    expect(resolved.panel).toBe(SettingsPanelId.Profile);
    expect(resolved.source).toBe(SettingsDeepLinkSource.Default);
  });

  it("returns null for an unrecognized panel instead of inventing a tab", () => {
    expect(resolveLegacyTabForV2Panel("not-a-panel")).toBeNull();
    expect(resolveLegacyTabForV2Panel(undefined)).toBeNull();
  });

  it("does not resolve a prototype-chain key as a known value", () => {
    expect(resolveV2SettingsDeepLink({ tab: "constructor" }).source).toBe(
      SettingsDeepLinkSource.Default
    );
    expect(resolveLegacyTabForV2Panel("__proto__")).toBeNull();
  });

  it("still resolves a known value to its own target", () => {
    expect(resolveLegacyTabForV2Panel(SettingsPanelId.CustomFields)).toBe(
      SettingsTab.CustomFields
    );
  });
});

describe("AC2.6 rollback", () => {
  it("maps every rolled-back v2 panel bookmark onto a legacy tab", () => {
    expect(resolveLegacyTabForV2Panel(SettingsPanelId.ApiKeys)).toBe(
      SettingsTab.ApiKeys
    );
    expect(resolveLegacyTabForV2Panel(SettingsPanelId.Plugins)).toBe(
      SettingsTab.Integrations
    );
    expect(resolveLegacyTabForV2Panel(SettingsPanelId.ConnectedDevices)).toBe(
      SettingsTab.Integrations
    );
    expect(resolveLegacyTabForV2Panel(SettingsPanelId.OtherLabs)).toBe(
      SettingsTab.Organization
    );
  });

  it("maps a retired panel id onto its successor's legacy tab", () => {
    expect(resolveLegacyTabForV2Panel("local-compute-targets")).toBe(
      SettingsTab.Integrations
    );
  });

  it("reads a repeated panel key at position 0, as both other readers do", () => {
    expect(resolveLegacyTabForV2Panel(["", SettingsPanelId.Tags])).toBeNull();
    expect(resolveLegacyTabForV2Panel([SettingsPanelId.Tags, ""])).toBe(
      SettingsTab.Tags
    );
  });

  it("agrees with the v2 parser on the same repeated-panel bag", () => {
    const bag = ["", SettingsPanelId.Tags];

    expect(parseSettingsRouteParams({ panel: bag }).panel).toBeNull();
    expect(resolveLegacyTabForV2Panel(bag)).toBeNull();
  });
});

describe("AC2.7 forward navigation", () => {
  it("opens Plugins for the legacy Integrations tab, per the ISS-10316 ruling", () => {
    const resolved = resolveV2SettingsDeepLink({
      tab: SettingsTab.Integrations,
    });

    expect(resolved.panel).toBe(SettingsPanelId.Plugins);
    expect(resolved.source).toBe(SettingsDeepLinkSource.LegacyTab);
  });

  it("opens API Keys for a bookmarked Integrations link to the Anthropic card", () => {
    expect(
      resolveLegacySettingsFragmentPanel(
        "?tab=integrations",
        "#anthropic-api-key"
      )
    ).toBe(SettingsPanelId.ApiKeys);
  });

  it("leaves Plugins in place for an Integrations link with no card fragment", () => {
    expect(
      resolveLegacySettingsFragmentPanel("?tab=integrations", "")
    ).toBeNull();
    expect(
      resolveLegacySettingsFragmentPanel("?tab=integrations", "#linear")
    ).toBeNull();
  });

  it("never lets the fragment override an explicit panel or a callback", () => {
    expect(
      resolveLegacySettingsFragmentPanel(
        "?panel=plugins&tab=integrations",
        "#anthropic-api-key"
      )
    ).toBeNull();
    expect(
      resolveLegacySettingsFragmentPanel(
        "?tab=integrations&google=success",
        "#anthropic-api-key"
      )
    ).toBeNull();
  });

  it("ignores the Anthropic fragment on a tab that never held the card", () => {
    expect(
      resolveLegacySettingsFragmentPanel("?tab=profile", "#anthropic-api-key")
    ).toBeNull();
  });

  it("forwards a single-successor tab to its own panel", () => {
    const resolved = resolveV2SettingsDeepLink({ tab: SettingsTab.Tags });

    expect(resolved.panel).toBe(SettingsPanelId.Tags);
    expect(resolved.source).toBe(SettingsDeepLinkSource.LegacyTab);
  });
});
