import { existsSync } from "node:fs";
import { join } from "node:path";
import languine from "@repo/internationalization/languine.json" with {
  type: "json",
};
import { describe, expect, test } from "vitest";
import { buildDocsRedirects } from "@/lib/docs-redirects";

const DOCS_ROOT = join(import.meta.dirname, "..", "content", "docs");
const DOCS_PREFIX = "/docs/";
const WILDCARD = ":path*";
const LOCALE_PARAM = ":locale";
const LOCALE_GROUP_OPEN = `${LOCALE_PARAM}(`;
const LOCALES = [languine.locale.source, ...languine.locale.targets];
const REGEXP_SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\]/g;
const docsRedirects = buildDocsRedirects(LOCALES);
const CONNECT_GITHUB_PAGE = "/docs/getting-started/connect-github";

const PRUNED_DOCS_PAGES = [
  "collaboration/custom-fields",
  "collaboration/search",
  "collaboration/teams-and-orgs",
  "concepts/artifact-bound-delivery",
  "concepts/closed-loop-sdlc",
  "concepts/control-plane",
  "concepts/loop-until-correct",
  "concepts/spec-driven-ai-first-delivery",
  "concepts/team-based-agentic-development",
  "getting-started/first-launch",
  "glossary/agent",
  "glossary/artifact-bound",
  "glossary/artifact",
  "glossary/compute-target",
  "glossary/context-pack",
  "glossary/control-plane",
  "glossary/critic",
  "glossary/gateway",
  "glossary/orchestrator",
  "glossary/pattern",
  "glossary/plan",
  "glossary/prd",
  "glossary/promise",
  "glossary/runtime",
  "glossary/sandbox",
  "glossary/subagent",
  "glossary/toon",
  "glossary/worktree",
  "integrations/github",
  "integrations/google",
  "integrations/overview",
  "mechanisms/agent-components",
  "mechanisms/agents-api",
  "mechanisms/aggregated-data",
  "mechanisms/approvals-and-sandbox",
  "mechanisms/artifacts",
  "mechanisms/bootstrap",
  "mechanisms/branches",
  "mechanisms/cloud-relay",
  "mechanisms/code-review",
  "mechanisms/context-packs",
  "mechanisms/desktop-client",
  "mechanisms/desktop-settings",
  "mechanisms/hooks",
  "mechanisms/logical-qa",
  "mechanisms/loops",
  "mechanisms/opencode",
  "mechanisms/orchestrator",
  "mechanisms/parsers-collectors",
  "mechanisms/plugins",
  "mechanisms/plugins/bootstrap",
  "mechanisms/plugins/code-review",
  "mechanisms/plugins/code",
  "mechanisms/plugins/platform",
  "mechanisms/plugins/self-learning",
  "mechanisms/process-management",
  "mechanisms/recovery",
  "mechanisms/runtime",
  "mechanisms/self-learning",
  "mechanisms/synchronization",
  "mechanisms/telemetry",
  "resources/commands-reference",
  "resources/env-vars-reference",
  "resources/faq",
  "resources/gateway-endpoints-reference",
  "resources/release-notes",
  "workflows/planning-with-codex",
] as const;

describe("retired docs redirects", () => {
  test("every destination is a page that exists", () => {
    const missing = docsRedirects
      .map((redirect) => redirect.destination)
      .filter((destination) => !isDocsPage(destination));

    expect(missing).toEqual([]);
  });

  test("no exact source shadows a page that still exists", () => {
    const shadowed = docsRedirects
      .map((redirect) => redirect.source)
      .filter((source) => !source.endsWith(WILDCARD) && isDocsPage(source));

    expect(shadowed).toEqual([]);
  });

  test("no wildcard source covers a section that still has pages", () => {
    const shadowed = docsRedirects
      .map((redirect) => redirect.source)
      .filter((source) => source.endsWith(WILDCARD))
      .filter((source) =>
        existsSync(join(DOCS_ROOT, docsPath(source).slice(0, -WILDCARD.length)))
      );

    expect(shadowed).toEqual([]);
  });

  test("every page the prune deleted redirects, with and without a locale", () => {
    const unredirected = PRUNED_DOCS_PAGES.flatMap((page) => [
      `/docs/${page}`,
      ...LOCALES.map((locale) => `/${locale}/docs/${page}`),
    ]).filter((pathname) => resolveRedirect(pathname) === undefined);

    expect(unredirected).toEqual([]);
  });

  test("only the GitHub integration page lands on Connect GitHub", () => {
    const connectGitHubSources = docsRedirects
      .filter((redirect) => redirect.destination.endsWith(CONNECT_GITHUB_PAGE))
      .map((redirect) => docsPath(redirect.source));

    expect(connectGitHubSources).toEqual([
      "integrations/github",
      "integrations/github",
    ]);
    expect(resolveRedirect("/docs/integrations/google")).toBe(
      "/docs/getting-started"
    );
    expect(resolveRedirect("/docs/integrations/overview")).toBe(
      "/docs/getting-started"
    );
  });
});

describe("locale-prefixed retired docs URLs", () => {
  test.each(LOCALES)(
    "/%s/docs/... redirects and keeps the locale",
    (locale) => {
      expect(
        resolveRedirect(`/${locale}/docs/getting-started/first-launch`)
      ).toBe(`/${locale}/docs/getting-started/first-run`);
      expect(resolveRedirect(`/${locale}/docs/concepts/anything/deep`)).toBe(
        `/${locale}/docs/getting-started`
      );
    }
  );

  test("an unprefixed URL still redirects without a locale", () => {
    expect(resolveRedirect("/docs/getting-started/first-launch")).toBe(
      "/docs/getting-started/first-run"
    );
  });

  test("an unsupported prefix does not match", () => {
    expect(resolveRedirect("/xx/docs/getting-started/first-launch")).toBe(
      undefined
    );
  });
});

function resolveRedirect(pathname: string): string | undefined {
  for (const redirect of docsRedirects) {
    const match = sourcePattern(redirect.source).exec(pathname);
    if (match) {
      const locale = match.groups?.locale;
      return locale === undefined
        ? redirect.destination
        : redirect.destination.replace(LOCALE_PARAM, locale);
    }
  }
  return undefined;
}

function sourcePattern(source: string): RegExp {
  const pattern = source
    .split("/")
    .slice(1)
    .map((segment) => {
      if (segment === WILDCARD) {
        return "(?:/[^/]+)*";
      }
      if (segment.startsWith(LOCALE_GROUP_OPEN) && segment.endsWith(")")) {
        const alternatives = segment
          .slice(LOCALE_GROUP_OPEN.length, -1)
          .split("|")
          .map(escapeRegExp)
          .join("|");
        return `/(?<locale>${alternatives})`;
      }
      if (segment.startsWith(":")) {
        throw new Error(`Unsupported redirect source segment: ${segment}`);
      }
      return `/${escapeRegExp(segment)}`;
    })
    .join("");
  return new RegExp(`^${pattern}$`, "i");
}

function escapeRegExp(text: string): string {
  return text.replace(REGEXP_SPECIAL_CHARACTERS, String.raw`\$&`);
}

function docsPath(url: string): string {
  return url.slice(url.indexOf(DOCS_PREFIX) + DOCS_PREFIX.length);
}

function isDocsPage(url: string): boolean {
  const path = docsPath(url);
  return (
    existsSync(join(DOCS_ROOT, `${path}.mdx`)) ||
    existsSync(join(DOCS_ROOT, path, "index.mdx"))
  );
}
