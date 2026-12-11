import { describe, expect, it } from "vitest";
import { SettingsPanelId, SettingsPanelIntent } from "./settings-panel.ts";
import { parseSettingsRouteParams } from "./settings-route.ts";
import {
  buildMembersSettingsRoute,
  buildSettingsPanelRoute,
  resolveSettingsCloseRoute,
} from "./settings-route-links.ts";

describe("settings deep-link parsing", () => {
  it("keeps an absent panel, an unknown panel, and a known panel apart", () => {
    expect(parseSettingsRouteParams({})).toEqual({
      panel: null,
      requestedPanel: null,
      intent: "view",
      returnTo: null,
    });

    expect(parseSettingsRouteParams({ panel: "integrations" })).toEqual({
      panel: null,
      requestedPanel: "integrations",
      intent: "view",
      returnTo: null,
    });

    expect(parseSettingsRouteParams({ panel: "members" })).toEqual({
      panel: "members",
      requestedPanel: "members",
      intent: "view",
      returnTo: null,
    });
  });

  it("survives a hostile or malformed parameter bag without throwing", () => {
    expect(parseSettingsRouteParams(null).panel).toBeNull();
    expect(
      parseSettingsRouteParams("?panel=members").requestedPanel
    ).toBeNull();
    expect(parseSettingsRouteParams({ panel: ["members", "tags"] })).toEqual({
      panel: "members",
      requestedPanel: "members",
      intent: "view",
      returnTo: null,
    });
    expect(parseSettingsRouteParams({ panel: "  " }).requestedPanel).toBeNull();
    expect(parseSettingsRouteParams({ intent: "escalate" }).intent).toBe(
      "view"
    );
  });

  it("discards only the malformed field, never the rest of the link", () => {
    expect(
      parseSettingsRouteParams({ panel: "members", returnTo: { evil: true } })
    ).toEqual({
      panel: "members",
      requestedPanel: "members",
      intent: "view",
      returnTo: null,
    });
    expect(
      parseSettingsRouteParams({ panel: "members", intent: 42 }).panel
    ).toBe("members");
  });

  it("reads a URLSearchParams instead of silently reading it as empty", () => {
    expect(
      parseSettingsRouteParams(
        new URLSearchParams("panel=members&intent=invite&returnTo=%2Fbranches")
      )
    ).toEqual({
      panel: "members",
      requestedPanel: "members",
      intent: "invite",
      returnTo: "/branches",
    });

    expect(
      parseSettingsRouteParams(new URLSearchParams("panel=members&panel=tags"))
        .panel
    ).toBe("members");

    expect(parseSettingsRouteParams(new URLSearchParams()).requestedPanel).toBe(
      null
    );
  });

  it("reads a retired panel id as its successor", () => {
    const connectedDevices = {
      panel: SettingsPanelId.ConnectedDevices,
      requestedPanel: SettingsPanelId.ConnectedDevices,
      intent: "view",
      returnTo: null,
    };

    expect(
      parseSettingsRouteParams({ panel: "local-compute-targets" })
    ).toEqual(connectedDevices);
    expect(
      parseSettingsRouteParams(
        new URLSearchParams("panel=local-compute-targets")
      )
    ).toEqual(connectedDevices);
  });

  it("keeps an unknown id unknown, including prototype key names", () => {
    for (const unknownPanel of ["no-such-panel", "__proto__", "constructor"]) {
      expect(parseSettingsRouteParams({ panel: unknownPanel })).toEqual({
        panel: null,
        requestedPanel: unknownPanel,
        intent: "view",
        returnTo: null,
      });
    }
  });

  it("ignores an inherited key rather than reading it off the prototype", () => {
    expect(
      parseSettingsRouteParams(Object.create({ panel: "members" }))
        .requestedPanel
    ).toBeNull();
  });

  it("accepts only an in-app path as the close destination", () => {
    expect(
      resolveSettingsCloseRoute(
        parseSettingsRouteParams({ returnTo: "/sessions" }),
        withOrgSlug
      )
    ).toBe("/sessions");

    for (const hostile of [
      "//evil.example",
      "https://evil.example",
      String.raw`/\evil.example`,
      "/sessions\nSet-Cookie: x",
      "sessions",
    ]) {
      expect(
        resolveSettingsCloseRoute(
          parseSettingsRouteParams({ returnTo: hostile }),
          withOrgSlug
        )
      ).toBe("/acme/dashboard");
    }
  });

  it("returns a host-absolute returnTo verbatim and joins only the default", () => {
    expect(
      resolveSettingsCloseRoute(
        parseSettingsRouteParams({ returnTo: "/acme/branches" }),
        withOrgSlug
      )
    ).toBe("/acme/branches");

    expect(
      resolveSettingsCloseRoute(
        parseSettingsRouteParams({ returnTo: "/branches" }),
        identityOrgPath
      )
    ).toBe("/branches");

    expect(
      resolveSettingsCloseRoute(parseSettingsRouteParams({}), identityOrgPath)
    ).toBe("/dashboard");
  });
});

describe("settings deep-link building", () => {
  it("round-trips the Members deep link, intent included", () => {
    const href = buildMembersSettingsRoute({
      intent: SettingsPanelIntent.Invite,
      returnTo: "/branches",
    });
    expect(href).toBe(
      "/settings?panel=members&intent=invite&returnTo=%2Fbranches"
    );

    const query = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(parseSettingsRouteParams(query)).toEqual({
      panel: "members",
      requestedPanel: "members",
      intent: "invite",
      returnTo: "/branches",
    });
  });

  it("omits a default intent and a rejected returnTo rather than serialising them", () => {
    expect(buildMembersSettingsRoute()).toBe("/settings?panel=members");
    expect(
      buildMembersSettingsRoute({ intent: SettingsPanelIntent.View })
    ).toBe("/settings?panel=members");
    expect(
      buildSettingsPanelRoute({
        panel: "tags",
        returnTo: "https://evil.example",
      })
    ).toBe("/settings?panel=tags");
    expect(buildSettingsPanelRoute()).toBe("/settings");
  });
});

function withOrgSlug(orgRelativePath: string): string {
  return `/acme${orgRelativePath}`;
}

function identityOrgPath(orgRelativePath: string): string {
  return orgRelativePath;
}
