import {
  DOCUMENT_ROUTE_PREFIX,
  ISSUES_LIST_ROUTE_SEGMENT,
  LEGACY_TYPE_ROUTE_PREFIXES,
  RETIRED_ISSUES_ROUTE_SEGMENT,
} from "@repo/api/src/types/document";
import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import { describe, expect, it } from "vitest";
import {
  BASE_SETTINGS_TABS,
  SETTINGS_INTEGRATION_CALLBACK_PARAMS,
  SettingsIntegrationCallbackParam,
  SettingsTab,
} from "@/app/(authenticated)/[orgSlug]/settings/settings-tabs";
import {
  RedirectStatus,
  requiresOrgSlugResolution,
  resolveRedirect,
  resolveRedirectSearchParams,
  shouldRewriteLegacyIssueUnfurl,
} from "../app-route-redirects";

const ORG = "acme";

function redirectPath(
  pathname: string,
  orgSlug: string | null,
  searchParams?: URLSearchParams
): string | null {
  return resolveRedirect(pathname, orgSlug, searchParams)?.pathname ?? null;
}

describe("resolveRedirect — ISS-12855 legacy detail prefixes → /documents", () => {
  const legacyPrefixes = Object.values(LEGACY_TYPE_ROUTE_PREFIXES).flat();

  it.each(legacyPrefixes)(
    "maps an org-scoped /%s/:slug to /documents/:slug in one hop",
    (prefix) => {
      expect(redirectPath(`/acme/${prefix}/DOC-1`, ORG)).toBe(
        `/acme/${DOCUMENT_ROUTE_PREFIX}/DOC-1`
      );
    }
  );

  it.each(legacyPrefixes)(
    "maps an org-less /%s/:slug to /{org}/documents/:slug in one hop",
    (prefix) => {
      expect(redirectPath(`/${prefix}/DOC-1`, ORG)).toBe(
        `/acme/${DOCUMENT_ROUTE_PREFIX}/DOC-1`
      );
    }
  );

  it("keeps a trailing slash on the detail form", () => {
    expect(redirectPath("/acme/prds/PRD-1/", ORG)).toBe(
      "/acme/documents/PRD-1/"
    );
  });

  it("renames the route but preserves the legacy FEA- slug alias", () => {
    expect(redirectPath("/acme/features/FEA-592", ORG)).toBe(
      "/acme/documents/FEA-592"
    );
    expect(redirectPath("/features/FEA-1", ORG)).toBe("/acme/documents/FEA-1");
    expect(redirectPath("/acme/documents/FEA-1", ORG)).toBeNull();
  });

  it("maps the bare /features list to /issues, which FEA-4137 left with no page at all", () => {
    expect(redirectPath(`/acme/${RETIRED_ISSUES_ROUTE_SEGMENT}`, ORG)).toBe(
      `/acme/${ISSUES_LIST_ROUTE_SEGMENT}`
    );
    expect(redirectPath("/features", ORG)).toBe("/acme/issues");
  });

  it("leaves list routes and routes nested under a legacy prefix alone", () => {
    expect(redirectPath("/acme/issues", ORG)).toBeNull();
    expect(redirectPath("/acme/prds", ORG)).toBeNull();
    expect(redirectPath("/acme/issues/ISS-6/branches", ORG)).toBeNull();
  });

  it("emits no redirect for an already-canonical path (fixed point)", () => {
    expect(redirectPath("/acme/documents/ISS-6", ORG)).toBeNull();
    expect(redirectPath("/acme/issues", ORG)).toBeNull();
    expect(redirectPath(`/acme${MY_ARTIFACTS_NAV_PATH}`, ORG)).toBeNull();
  });

  it("still prefixes the org on non-legacy bare routes", () => {
    expect(redirectPath(MY_ARTIFACTS_NAV_PATH, ORG)).toBe(
      `/acme${MY_ARTIFACTS_NAV_PATH}`
    );
    expect(redirectPath("/documents/ISS-6", ORG)).toBe("/acme/documents/ISS-6");
  });

  it("leaves unrelated and non-route paths alone", () => {
    expect(redirectPath("/", ORG)).toBeNull();
    expect(redirectPath("/sign-in", ORG)).toBeNull();
    expect(redirectPath("/onboarding", ORG)).toBeNull();
  });
});

describe("resolveRedirect — `features` as a slug or an org slug", () => {
  it("does not rewrite a document slug that happens to be 'features'", () => {
    expect(redirectPath("/prds/features", ORG)).toBe(
      "/acme/documents/features"
    );
    expect(redirectPath("/documents/features", ORG)).toBe(
      "/acme/documents/features"
    );
    expect(redirectPath("/acme/prds/features", ORG)).toBe(
      "/acme/documents/features"
    );
  });

  it("does not loop when the caller's org slug is literally 'features'", () => {
    expect(redirectPath("/features/issues/ISS-6", "features")).toBe(
      "/features/documents/ISS-6"
    );
    expect(redirectPath("/features/documents/ISS-6", "features")).toBeNull();
    expect(
      redirectPath(`/features${MY_ARTIFACTS_NAV_PATH}`, "features")
    ).toBeNull();
  });

  it("still maps the legacy route INSIDE an org slugged 'features'", () => {
    expect(redirectPath("/features/features/ISS-6", "features")).toBe(
      "/features/documents/ISS-6"
    );
  });

  it("treats a bare legacy path as a route for every other org", () => {
    expect(redirectPath("/features/ISS-6", "features")).toBeNull();
    expect(redirectPath("/features/ISS-6", ORG)).toBe("/acme/documents/ISS-6");
  });

  it("leaves every canonical route of an org slugged 'features' alone", () => {
    expect(redirectPath("/features/settings", "features")).toBeNull();
    expect(redirectPath("/features/documents/PRD-1", "features")).toBeNull();
  });

  it("still prepends the org when the org slug is 'issues'", () => {
    expect(redirectPath("/features/ISS-6", "issues")).toBe(
      "/issues/documents/ISS-6"
    );
    expect(redirectPath(MY_ARTIFACTS_NAV_PATH, "issues")).toBe(
      `/issues${MY_ARTIFACTS_NAV_PATH}`
    );
  });
});

describe("resolveRedirect — ISS-4477 /loops list → /sessions", () => {
  it("forwards the bare list and prefixes the org in ONE hop", () => {
    expect(redirectPath("/loops", ORG)).toBe("/acme/sessions");
  });

  it("forwards the org-scoped list", () => {
    expect(redirectPath("/acme/loops", ORG)).toBe("/acme/sessions");
  });

  it("forwards the bare list with a trailing slash (skipTrailingSlashRedirect)", () => {
    expect(redirectPath("/loops/", ORG)).toBe("/acme/sessions/");
    expect(redirectPath("/acme/loops/", ORG)).toBe("/acme/sessions/");
  });

  it("leaves the loop sub-routes alone (only prefixes the org)", () => {
    expect(redirectPath("/loops/LOOP-1", ORG)).toBe("/acme/loops/LOOP-1");
    expect(redirectPath("/acme/loops/LOOP-1", ORG)).toBeNull();
    expect(redirectPath("/acme/loops/usage", ORG)).toBeNull();
    expect(redirectPath("/acme/loops/monitoring", ORG)).toBeNull();
  });

  it("emits no redirect for the successor list itself (fixed point)", () => {
    expect(redirectPath("/acme/sessions", ORG)).toBeNull();
  });
});

describe("resolveRedirect — reserved top-level routes", () => {
  it("never rewrites inside a Clerk catch-all", () => {
    expect(redirectPath("/sign-in/features", ORG)).toBeNull();
    expect(redirectPath("/sign-up/features", ORG)).toBeNull();
    expect(redirectPath("/sign-in/features/FEA-1", ORG)).toBeNull();
    expect(redirectPath("/onboarding/features", ORG)).toBeNull();
  });
});

describe("requiresOrgSlugResolution (keeps auth() lazy in the proxy)", () => {
  it("is true only when the first segment is an org-scoped route directory", () => {
    expect(requiresOrgSlugResolution("/issues/ISS-6")).toBe(true);
    expect(requiresOrgSlugResolution("/features/ISS-6")).toBe(true);
    expect(requiresOrgSlugResolution(MY_ARTIFACTS_NAV_PATH)).toBe(true);
    expect(requiresOrgSlugResolution("/my-tasks")).toBe(true);
  });

  it("is false once the path already carries an org slug", () => {
    expect(requiresOrgSlugResolution("/acme/issues/ISS-6")).toBe(false);
  });

  it("is false for top-level routes outside the org-scoped layout", () => {
    expect(requiresOrgSlugResolution("/sign-in")).toBe(false);
    expect(requiresOrgSlugResolution("/onboarding")).toBe(false);
    expect(requiresOrgSlugResolution("/rum-validation")).toBe(false);
    expect(requiresOrgSlugResolution("/")).toBe(false);
  });
});

describe("resolveRedirect — ISS-14869 retired /my-tasks route", () => {
  it("forwards bare and org-scoped /my-tasks to /my-artifacts", () => {
    expect(redirectPath("/my-tasks", ORG)).toBe(
      `/acme${MY_ARTIFACTS_NAV_PATH}`
    );
    expect(redirectPath("/acme/my-tasks", ORG)).toBe(
      `/acme${MY_ARTIFACTS_NAV_PATH}`
    );
    expect(redirectPath("/acme/my-tasks/", ORG)).toBe(
      `/acme${MY_ARTIFACTS_NAV_PATH}/`
    );
  });
});

describe("resolveRedirect — empty org search", () => {
  it("redirects empty search params to My Artifacts before the page renders", () => {
    expect(redirectPath("/acme/search", ORG, new URLSearchParams())).toBe(
      EMPTY_SEARCH_TARGET
    );
    expect(redirectPath("/search", ORG, new URLSearchParams())).toBe(
      EMPTY_SEARCH_TARGET
    );
    expect(
      redirectPath(
        "/acme/search",
        ORG,
        new URLSearchParams("slack_unfurl_cache_bust=1")
      )
    ).toBe(EMPTY_SEARCH_TARGET);
    expect(redirectPath("/acme/search", ORG, new URLSearchParams("q="))).toBe(
      EMPTY_SEARCH_TARGET
    );
    expect(
      redirectPath("/acme/search", ORG, new URLSearchParams("tagId="))
    ).toBe(EMPTY_SEARCH_TARGET);
    expect(
      redirectPath("/acme/search", ORG, new URLSearchParams("q=%20&tagId=%20"))
    ).toBe(EMPTY_SEARCH_TARGET);
  });

  it("keeps populated search routes on the search page", () => {
    expect(
      redirectPath("/acme/search", ORG, new URLSearchParams("q=feature"))
    ).toBeNull();
    expect(
      redirectPath("/acme/search", ORG, new URLSearchParams("tagId=tag_1"))
    ).toBeNull();
  });
});

describe("resolveRedirect — ISS-5011 /organization → /settings", () => {
  it("forwards the org-scoped stub to the Settings surface", () => {
    expect(redirectPath("/acme/organization", ORG)).toBe("/acme/settings");
  });

  it("forwards the bare stub and prefixes the org in ONE hop", () => {
    expect(redirectPath("/organization", ORG)).toBe("/acme/settings");
  });

  it("forwards both trailing-slash forms (skipTrailingSlashRedirect)", () => {
    expect(redirectPath("/organization/", ORG)).toBe("/acme/settings/");
    expect(redirectPath("/acme/organization/", ORG)).toBe("/acme/settings/");
  });

  it("selects the Organization TAB, not just the Settings surface", () => {
    expect(resolveRedirectSearchParams("/acme/organization", ORG)?.set).toEqual(
      {
        tab: SettingsTab.Organization,
      }
    );
    expect(resolveRedirectSearchParams("/organization", ORG)?.set).toEqual({
      tab: SettingsTab.Organization,
    });
  });

  it("clears the destination's higher-precedence callback keys", () => {
    const overlay = resolveRedirectSearchParams("/acme/organization", ORG);

    expect(overlay?.remove).toEqual(SETTINGS_INTEGRATION_CALLBACK_PARAMS);
    expect(overlay?.remove).toContain(SettingsIntegrationCallbackParam.GitHub);
    expect(overlay?.remove).toContain(SettingsIntegrationCallbackParam.Google);
    expect(overlay?.remove).toContain(SettingsIntegrationCallbackParam.Linear);
  });

  it("sends a tab the destination's base allowlist actually accepts", () => {
    const overlay = resolveRedirectSearchParams("/acme/organization", ORG);

    expect(BASE_SETTINGS_TABS).toContain(overlay?.set.tab);
  });

  it("emits no redirect for the successor itself (fixed point, no loop)", () => {
    expect(redirectPath("/acme/settings", ORG)).toBeNull();
    expect(resolveRedirectSearchParams("/acme/settings", ORG)).toBeNull();
  });

  it("asks for no query on a successor that needs none (/loops → /sessions)", () => {
    expect(resolveRedirectSearchParams("/acme/loops", ORG)).toBeNull();
    expect(resolveRedirectSearchParams("/loops", ORG)).toBeNull();
  });

  it("does not forward a path with something after the retired segment", () => {
    expect(redirectPath("/acme/organization/members", ORG)).toBeNull();
    expect(
      resolveRedirectSearchParams("/acme/organization/members", ORG)
    ).toBeNull();
  });

  it("does not loop when the caller's org slug is literally 'organization'", () => {
    expect(redirectPath("/organization/settings", "organization")).toBeNull();
    expect(
      resolveRedirectSearchParams("/organization/settings", "organization")
    ).toBeNull();
  });

  it("forwards the BARE retired route for an org slugged 'organization'", () => {
    expect(redirectPath("/organization", "organization")).toBe(
      "/organization/settings"
    );
    expect(
      resolveRedirectSearchParams("/organization", "organization")
    ).toEqual({
      set: { tab: SettingsTab.Organization },
      remove: SETTINGS_INTEGRATION_CALLBACK_PARAMS,
    });
  });

  it("forwards the bare trailing-slash form for that same org", () => {
    expect(redirectPath("/organization/", "organization")).toBe(
      "/organization/settings/"
    );
    expect(
      resolveRedirectSearchParams("/organization/", "organization")?.set
    ).toEqual({ tab: SettingsTab.Organization });
  });

  it("forwards the bare /loops route for an org slugged 'loops'", () => {
    expect(redirectPath("/loops", "loops")).toBe("/loops/sessions");
  });

  it("leaves a sub-route inside the colliding org alone", () => {
    expect(
      redirectPath(`/organization${MY_ARTIFACTS_NAV_PATH}`, "organization")
    ).toBeNull();
    expect(redirectPath("/loops/LOOP-1", "loops")).toBeNull();
  });

  it("treats an inherited Object key as no successor", () => {
    expect(resolveRedirectSearchParams("/acme/constructor", ORG)).toBeNull();
    expect(resolveRedirectSearchParams("/acme/__proto__", ORG)).toBeNull();
    expect(redirectPath("/acme/constructor", ORG)).toBeNull();
  });
});

describe("resolveRedirect — ISS-5011 /webhooks removal", () => {
  it("no longer treats webhooks as an org-scoped route directory", () => {
    expect(requiresOrgSlugResolution("/webhooks")).toBe(false);
    expect(redirectPath("/webhooks", ORG)).toBeNull();
  });

  it("still resolves the surviving route directories", () => {
    expect(requiresOrgSlugResolution("/organization")).toBe(true);
    expect(requiresOrgSlugResolution("/settings")).toBe(true);
    expect(requiresOrgSlugResolution("/sessions")).toBe(true);
  });
});

describe("shouldRewriteLegacyIssueUnfurl", () => {
  const slackbotUserAgent =
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)";

  it("rewrites Slackbot legacy issue links to the metadata fallback path", () => {
    expect(
      shouldRewriteLegacyIssueUnfurl(
        "/acme/features/ISS-4405",
        ORG,
        slackbotUserAgent
      )
    ).toBe(true);
    expect(
      shouldRewriteLegacyIssueUnfurl(
        "/features/ISS-4405",
        null,
        slackbotUserAgent
      )
    ).toBe(true);
  });

  it("leaves humans and canonical issue links on the normal redirect path", () => {
    expect(
      shouldRewriteLegacyIssueUnfurl(
        "/acme/features/ISS-4405",
        ORG,
        "Mozilla/5.0"
      )
    ).toBe(false);
    expect(
      shouldRewriteLegacyIssueUnfurl(
        "/acme/issues/ISS-4405",
        ORG,
        slackbotUserAgent
      )
    ).toBe(false);
  });
});

describe("resolveRedirect — ISS-4570 permanent vs temporary status", () => {
  it("marks the org-scoped /features alias permanent", () => {
    expect(resolveRedirect("/acme/features/ISS-6", ORG)?.status).toBe(
      RedirectStatus.Permanent
    );
    expect(resolveRedirect("/acme/features", ORG)?.status).toBe(
      RedirectStatus.Permanent
    );
    expect(
      resolveRedirect("/features/features/ISS-6", "features")?.status
    ).toBe(RedirectStatus.Permanent);
  });

  it("keeps the ISS-12855 detail rewrites of the other legacy prefixes temporary", () => {
    expect(resolveRedirect("/acme/prds/PRD-1", ORG)?.status).toBe(
      RedirectStatus.Temporary
    );
    expect(
      resolveRedirect("/acme/implementation-plans/PLN-1", ORG)?.status
    ).toBe(RedirectStatus.Temporary);
    expect(resolveRedirect("/acme/issues/ISS-6", ORG)?.status).toBe(
      RedirectStatus.Temporary
    );
  });

  it("keeps the rename temporary when it also injects the org prefix", () => {
    expect(resolveRedirect("/features/ISS-6", ORG)?.status).toBe(
      RedirectStatus.Temporary
    );
    expect(resolveRedirect("/features", ORG)?.status).toBe(
      RedirectStatus.Temporary
    );
  });

  it("keeps that same URL temporary when no org resolves", () => {
    const redirect = resolveRedirect("/features/ISS-6", null);

    expect(redirect?.pathname).toBe("/documents/ISS-6");
    expect(redirect?.status).toBe(RedirectStatus.Temporary);
  });

  it("keeps every non-rename redirect temporary", () => {
    expect(resolveRedirect("/my-tasks", ORG)?.status).toBe(
      RedirectStatus.Temporary
    );
    expect(resolveRedirect("/acme/loops", ORG)?.status).toBe(
      RedirectStatus.Temporary
    );
    expect(resolveRedirect("/acme/organization", ORG)?.status).toBe(
      RedirectStatus.Temporary
    );
    expect(
      resolveRedirect("/acme/search", ORG, new URLSearchParams())?.status
    ).toBe(RedirectStatus.Temporary);
  });
});

const EMPTY_SEARCH_TARGET = `/${ORG}${MY_ARTIFACTS_NAV_PATH}`;
