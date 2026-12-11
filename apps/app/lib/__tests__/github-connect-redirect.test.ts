import {
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  DesktopSignInFraming,
  DesktopSignInMethod,
  DesktopSignInProvider,
  encodeDesktopEmailHint,
} from "@repo/api/src/types/desktop-authorize-url";
import { describe, expect, it } from "vitest";
import {
  buildGitHubConnectRedirectUrl,
  GITHUB_CONNECT_DEFAULT_TARGET,
  GITHUB_CONNECT_REDIRECT_PARAM,
  resolveDesktopEmailHintFromSearchParams,
  resolveDesktopSignInFramingFromSearchParams,
  resolveDesktopSignInMethodFromSearchParams,
  resolveDesktopSignInProviderFromSearchParams,
  resolveGitHubConnectRedirectFromSearchParams,
  resolveGitHubConnectRedirectTarget,
  shouldDeepLinkGitHubConnect,
} from "../github-connect-redirect";

const APP_ORIGIN = "https://app.closedloop.ai";

const DESKTOP_AUTHORIZE_SEARCH =
  "?code_challenge=abc123&code_challenge_method=S256&state=xyz789" +
  "&redirect_uri=http%3A%2F%2F127.0.0.1%3A51789%2Fcallback" +
  "&gateway_id=gw-1&gateway_public_key=LS0tLS1CRUdJTg&device_name=Kerensa%20MacBook&platform=darwin";

describe("shouldDeepLinkGitHubConnect", () => {
  it("intercepts the bare desktop authorize path", () => {
    expect(
      shouldDeepLinkGitHubConnect("/settings/integrations/desktop/authorize")
    ).toBe(true);
  });

  it("leaves every other signed-out route on the normal sign-in embed", () => {
    expect(shouldDeepLinkGitHubConnect("/sign-in")).toBe(false);
    expect(shouldDeepLinkGitHubConnect("/settings")).toBe(false);
    expect(
      shouldDeepLinkGitHubConnect("/settings/integrations/desktop/connect")
    ).toBe(false);
  });

  it("does not intercept the org-scoped form, which only exists post-auth", () => {
    expect(
      shouldDeepLinkGitHubConnect(
        "/acme/settings/integrations/desktop/authorize"
      )
    ).toBe(false);
  });
});

describe("buildGitHubConnectRedirectUrl", () => {
  it("preserves the full authorize query string as the post-auth target", () => {
    const requestUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize${DESKTOP_AUTHORIZE_SEARCH}`
    );

    const deepLink = buildGitHubConnectRedirectUrl(requestUrl);

    expect(deepLink.pathname).toBe("/connect/github");
    expect(deepLink.searchParams.get(GITHUB_CONNECT_REDIRECT_PARAM)).toBe(
      `/settings/integrations/desktop/authorize${DESKTOP_AUTHORIZE_SEARCH}`
    );
  });

  it("redirects within the requesting origin so preview deploys stay put", () => {
    const preview = "https://app-stage-git-branch-closed-loop.vercel.app";
    const requestUrl = new URL(
      `${preview}/settings/integrations/desktop/authorize?state=xyz`
    );

    expect(buildGitHubConnectRedirectUrl(requestUrl).origin).toBe(preview);
  });

  it("carries a recognized provider through to the deep link", () => {
    const requestUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?state=xyz&provider=google`
    );

    expect(
      buildGitHubConnectRedirectUrl(requestUrl).searchParams.get(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.provider
      )
    ).toBe(DesktopSignInProvider.Google);
  });

  it("omits the provider param entirely when the request names none", () => {
    const requestUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize${DESKTOP_AUTHORIZE_SEARCH}`
    );

    expect(
      buildGitHubConnectRedirectUrl(requestUrl).searchParams.has(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.provider
      )
    ).toBe(false);
  });

  it("drops an unrecognized provider rather than forwarding it", () => {
    const requestUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?state=xyz&provider=gitlab`
    );

    expect(
      buildGitHubConnectRedirectUrl(requestUrl).searchParams.has(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.provider
      )
    ).toBe(false);
  });

  it("carries the email method through to the deep link", () => {
    const requestUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?state=xyz&provider=email`
    );

    expect(
      buildGitHubConnectRedirectUrl(requestUrl).searchParams.get(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.provider
      )
    ).toBe(DesktopSignInMethod.Email);
  });

  it("carries a valid email hint on the email branch and drops it elsewhere", () => {
    const hint = encodeDesktopEmailHint("kerensa+desktop@closedloop.ai");
    const emailUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?provider=email&email_hint=${hint}`
    );
    expect(
      buildGitHubConnectRedirectUrl(emailUrl).searchParams.get(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint
      )
    ).toBe(hint);

    const socialUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?provider=google&email_hint=${hint}`
    );
    expect(
      buildGitHubConnectRedirectUrl(socialUrl).searchParams.has(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint
      )
    ).toBe(false);

    const mangledUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?provider=email&email_hint=garbage`
    );
    expect(
      buildGitHubConnectRedirectUrl(mangledUrl).searchParams.has(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint
      )
    ).toBe(false);
  });

  it("carries a recognized framing on the email branch and drops it elsewhere", () => {
    const emailUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?provider=email&framing=sign-in`
    );
    expect(
      buildGitHubConnectRedirectUrl(emailUrl).searchParams.get(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.framing
      )
    ).toBe(DesktopSignInFraming.SignIn);

    const socialUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?provider=google&framing=sign-in`
    );
    expect(
      buildGitHubConnectRedirectUrl(socialUrl).searchParams.has(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.framing
      )
    ).toBe(false);

    const mangledUrl = new URL(
      `${APP_ORIGIN}/settings/integrations/desktop/authorize?provider=email&framing=sideways`
    );
    expect(
      buildGitHubConnectRedirectUrl(mangledUrl).searchParams.has(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.framing
      )
    ).toBe(false);
  });
});

describe("resolveDesktopEmailHintFromSearchParams", () => {
  it("decodes a plausible hint and rejects everything else", () => {
    const hint = encodeDesktopEmailHint("kerensa+desktop@closedloop.ai");
    expect(
      resolveDesktopEmailHintFromSearchParams({
        email_hint: hint ?? undefined,
      })
    ).toBe("kerensa+desktop@closedloop.ai");
    expect(resolveDesktopEmailHintFromSearchParams({})).toBeNull();
    expect(
      resolveDesktopEmailHintFromSearchParams({ email_hint: "garbage" })
    ).toBeNull();
  });

  it("takes the first value of a repeated key", () => {
    const first = encodeDesktopEmailHint("first@closedloop.ai");
    const second = encodeDesktopEmailHint("second@closedloop.ai");
    expect(
      resolveDesktopEmailHintFromSearchParams({
        email_hint: [first ?? "", second ?? ""],
      })
    ).toBe("first@closedloop.ai");
  });
});

describe("resolveDesktopSignInFramingFromSearchParams", () => {
  it("selects the framing the desktop named", () => {
    expect(
      resolveDesktopSignInFramingFromSearchParams({
        framing: DesktopSignInFraming.SignIn,
      })
    ).toBe(DesktopSignInFraming.SignIn);
    expect(
      resolveDesktopSignInFramingFromSearchParams({
        framing: DesktopSignInFraming.SignUp,
      })
    ).toBe(DesktopSignInFraming.SignUp);
  });

  it("defaults absent and unrecognized values to sign-up", () => {
    expect(resolveDesktopSignInFramingFromSearchParams({})).toBe(
      DesktopSignInFraming.SignUp
    );
    expect(
      resolveDesktopSignInFramingFromSearchParams({ framing: "sideways" })
    ).toBe(DesktopSignInFraming.SignUp);
  });

  it("takes the first value of a repeated key", () => {
    expect(
      resolveDesktopSignInFramingFromSearchParams({
        framing: [DesktopSignInFraming.SignIn, DesktopSignInFraming.SignUp],
      })
    ).toBe(DesktopSignInFraming.SignIn);
  });
});

describe("resolveDesktopSignInMethodFromSearchParams", () => {
  it("selects the method the desktop named, email included", () => {
    expect(
      resolveDesktopSignInMethodFromSearchParams({ provider: "google" })
    ).toBe(DesktopSignInMethod.Google);
    expect(
      resolveDesktopSignInMethodFromSearchParams({ provider: "email" })
    ).toBe(DesktopSignInMethod.Email);
  });

  it("falls back to GitHub for an absent or unknown value", () => {
    expect(resolveDesktopSignInMethodFromSearchParams({})).toBe(
      DesktopSignInMethod.GitHub
    );
    expect(
      resolveDesktopSignInMethodFromSearchParams({ provider: "gitlab" })
    ).toBe(DesktopSignInMethod.GitHub);
    expect(resolveDesktopSignInMethodFromSearchParams({ provider: "" })).toBe(
      DesktopSignInMethod.GitHub
    );
  });

  it("takes the first value of a repeated key", () => {
    expect(
      resolveDesktopSignInMethodFromSearchParams({
        provider: ["email", "github"],
      })
    ).toBe(DesktopSignInMethod.Email);
  });
});

describe("resolveDesktopSignInProviderFromSearchParams", () => {
  it("selects the provider the desktop named", () => {
    expect(
      resolveDesktopSignInProviderFromSearchParams({ provider: "google" })
    ).toBe(DesktopSignInProvider.Google);
    expect(
      resolveDesktopSignInProviderFromSearchParams({ provider: "github" })
    ).toBe(DesktopSignInProvider.GitHub);
  });

  it("falls back to GitHub for an absent or unknown value", () => {
    expect(resolveDesktopSignInProviderFromSearchParams({})).toBe(
      DesktopSignInProvider.GitHub
    );
    expect(
      resolveDesktopSignInProviderFromSearchParams({ provider: "gitlab" })
    ).toBe(DesktopSignInProvider.GitHub);
    expect(resolveDesktopSignInProviderFromSearchParams({ provider: "" })).toBe(
      DesktopSignInProvider.GitHub
    );
  });

  it("takes the first value of a repeated key", () => {
    expect(
      resolveDesktopSignInProviderFromSearchParams({
        provider: ["google", "github"],
      })
    ).toBe(DesktopSignInProvider.Google);
  });
});

describe("resolveGitHubConnectRedirectTarget — open-redirect boundary", () => {
  it("accepts a rooted same-origin path with its query", () => {
    expect(
      resolveGitHubConnectRedirectTarget(
        "/settings/integrations/desktop/authorize?state=xyz",
        APP_ORIGIN
      )
    ).toBe("/settings/integrations/desktop/authorize?state=xyz");
  });

  it("reduces an absolute same-origin URL to its path", () => {
    expect(
      resolveGitHubConnectRedirectTarget(
        `${APP_ORIGIN}/settings/integrations/desktop/authorize?state=xyz`,
        APP_ORIGIN
      )
    ).toBe("/settings/integrations/desktop/authorize?state=xyz");
  });

  it("rejects an off-origin absolute URL", () => {
    expect(
      resolveGitHubConnectRedirectTarget(
        "https://evil.test/steal?state=xyz",
        APP_ORIGIN
      )
    ).toBeNull();
  });

  it("rejects a protocol-relative URL that mimics a rooted path", () => {
    expect(
      resolveGitHubConnectRedirectTarget("//evil.test/steal", APP_ORIGIN)
    ).toBeNull();
  });

  it.each([
    String.raw`/\evil.test/steal`,
    String.raw`/\\evil.test`,
    String.raw`\\evil.test`,
    String.raw`/\/evil.test`,
  ])("rejects the backslash authority form %s", (candidate) => {
    expect(
      resolveGitHubConnectRedirectTarget(candidate, APP_ORIGIN)
    ).toBeNull();
  });

  it("rejects a javascript: scheme", () => {
    expect(
      resolveGitHubConnectRedirectTarget("javascript:alert(1)", APP_ORIGIN)
    ).toBeNull();
  });

  it("returns null for a missing or empty value", () => {
    expect(resolveGitHubConnectRedirectTarget(null, APP_ORIGIN)).toBeNull();
    expect(
      resolveGitHubConnectRedirectTarget(undefined, APP_ORIGIN)
    ).toBeNull();
    expect(resolveGitHubConnectRedirectTarget("", APP_ORIGIN)).toBeNull();
  });
});

describe("resolveGitHubConnectRedirectFromSearchParams", () => {
  it("resolves a valid target off the search-param bag", () => {
    expect(
      resolveGitHubConnectRedirectFromSearchParams(
        {
          [GITHUB_CONNECT_REDIRECT_PARAM]: `/settings/integrations/desktop/authorize${DESKTOP_AUTHORIZE_SEARCH}`,
        },
        APP_ORIGIN
      )
    ).toBe(
      `/settings/integrations/desktop/authorize${DESKTOP_AUTHORIZE_SEARCH}`
    );
  });

  it("takes the first value of a repeated key", () => {
    expect(
      resolveGitHubConnectRedirectFromSearchParams(
        {
          [GITHUB_CONNECT_REDIRECT_PARAM]: ["/settings", "https://evil.test"],
        },
        APP_ORIGIN
      )
    ).toBe("/settings");
  });

  it("falls back to the default target when absent or untrusted", () => {
    expect(resolveGitHubConnectRedirectFromSearchParams({}, APP_ORIGIN)).toBe(
      GITHUB_CONNECT_DEFAULT_TARGET
    );
    expect(
      resolveGitHubConnectRedirectFromSearchParams(
        { [GITHUB_CONNECT_REDIRECT_PARAM]: String.raw`/\evil.test` },
        APP_ORIGIN
      )
    ).toBe(GITHUB_CONNECT_DEFAULT_TARGET);
  });
});
