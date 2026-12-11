// @vitest-environment node

import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  getRewrittenUrl,
  unstable_doesMiddlewareMatch,
  unstable_getResponseFromNextConfig,
} from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import MissingStaticFilePage from "@/app/%5Fmissing-static-file/page";
import { config } from "@/proxy";
import nextConfig from "../next.config";

/**
 * ISS-14664: a missing path that `proxy.ts`'s matcher skips for its file
 * extension used to reach `[orgSlug]`, whose layouts call Clerk `auth()`
 * without the middleware having run, which throws (500). `next.config.ts`
 * rewrites exactly those paths to a route outside `(authenticated)` that
 * raises `notFound()`.
 *
 * The matcher and the rewrite source are separate literals (Next reads the
 * matcher statically), so this runs both of the real ones over the same paths:
 * every extension the matcher's skip group names, read from `config.matcher[0]`
 * at runtime, plus extensions it does not name. Adding or dropping an extension
 * in the matcher alone, or one of these in the rewrite alone, turns rows red.
 * Neither side reads cookies; the signed-in case is covered by
 * `e2e/missing-static-file-404.spec.ts`.
 */

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (handler: unknown) => handler,
}));

const ORIGIN = "http://localhost:3000";
const MISSING_STATIC_FILE_ROUTE = "/_missing-static-file";
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";
const MATCHER_EXTENSION_GROUP = /\\\.\(\?:((?:[^()]|\([^()]*\))*)\)/;
const LOOKAHEAD = /\(\?![^)]*\)/g;
const OPTIONAL_CHARACTER = /(\w)\?/;
const PLAIN_EXTENSION = /^[a-z\d]+$/;
const STANDALONE_BUILD = "1";
const NEXT_STATIC_REWRITE = {
  source: "/_next/static/:path*",
  destination: MISSING_STATIC_FILE_ROUTE,
};
const MISSING_NEXT_STATIC_PATHS = [
  "/_next/static/chunks/x.js",
  "/_next/static/chunks/x.js.map",
  "/_next/static/chunks/x.txt",
  "/_next/static/chunks/x.map",
  "/_next/static/css/x.css.map",
  "/_next/static/media/x.woff2",
];

// Not named by the skip group: `json` is excluded by `js(?!on)` and `jsx` is
// still skipped through its `js` prefix; the rest run the proxy.
const UNNAMED_EXTENSIONS = [
  "jsx",
  "json",
  "txt",
  "xml",
  "map",
  "pdf",
  "php",
  "env",
];

const EXTENSIONS = [
  ...new Set([...matcherSkippedExtensions(), ...UNNAMED_EXTENSIONS]),
];

const PATH_SHAPES = [
  (extension: string) => `/foo.${extension}`,
  (extension: string) => `/acme/x.${extension}`,
  (extension: string) => `/ACME/X.${extension.toUpperCase()}`,
  (extension: string) => `/acme/documents/x.${extension}/tail`,
  (extension: string) => `/api/x.${extension}`,
  (extension: string) => `/apix.${extension}`,
  (extension: string) => `/trpc/x.${extension}`,
  (extension: string) => `/ingest/x.${extension}`,
  (extension: string) => `/ingestx.${extension}`,
];

const PATHS = EXTENSIONS.flatMap((extension) =>
  PATH_SHAPES.map((shape) => shape(extension))
);

describe("ISS-14664 missing paths the proxy skips for their extension", () => {
  it.each(PATHS)(
    "%s is rewritten to the 404 route exactly when the proxy does not run",
    async (pathname) => {
      const url = `${ORIGIN}${pathname}`;
      const proxyRuns = unstable_doesMiddlewareMatch({
        config: { matcher: config.matcher },
        url,
      });
      const response = await unstable_getResponseFromNextConfig({
        nextConfig,
        url,
      });
      const rewrittenPath = rewrittenPathname(getRewrittenUrl(response));

      expect(rewrittenPath).toBe(proxyRuns ? null : MISSING_STATIC_FILE_ROUTE);
    }
  );

  it("rewrites the ticket's two shapes", async () => {
    for (const pathname of ["/foo.html", "/acme/x.html"]) {
      const response = await unstable_getResponseFromNextConfig({
        nextConfig,
        url: `${ORIGIN}${pathname}`,
      });
      expect(rewrittenPathname(getRewrittenUrl(response))).toBe(
        MISSING_STATIC_FILE_ROUTE
      );
    }
  });

  it("matches rewrites case-sensitively, as the proxy matcher does", () => {
    // `unstable_getResponseFromNextConfig` always matches case-sensitively,
    // so the uppercase rows above hold in production only with this set.
    expect(nextConfig.experimental?.caseSensitiveRoutes).toBe(true);
  });

  it("returns the rewrites in the array form, which Next applies after public files", async () => {
    // Next's routing order: `public/` files and static routes, then the
    // `afterFiles` rewrites, then dynamic routes. The array form is
    // `afterFiles`; a `beforeFiles` entry would shadow every real asset.
    const rewrites = await nextConfig.rewrites?.();

    expect(Array.isArray(rewrites)).toBe(true);
  });

  it.each(readdirSync(join(import.meta.dirname, "..", "public")))(
    "serves public/%s without the proxy",
    (fileName) => {
      expect(
        unstable_doesMiddlewareMatch({
          config: { matcher: config.matcher },
          url: `${ORIGIN}/${fileName}`,
        })
      ).toBe(false);
    }
  );

  it("raises notFound() from the rewrite target", () => {
    expect(() => MissingStaticFilePage()).toThrow(NOT_FOUND_DIGEST);
  });
});

describe("ISS-15143 missing /_next/static paths under the standalone server", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each(MISSING_NEXT_STATIC_PATHS)(
    "%s skips the proxy and is rewritten to the 404 route in the standalone build",
    async (pathname) => {
      const url = `${ORIGIN}${pathname}`;
      const response = await unstable_getResponseFromNextConfig({
        nextConfig: await loadNextConfig(STANDALONE_BUILD),
        url,
      });

      expect(
        unstable_doesMiddlewareMatch({
          config: { matcher: config.matcher },
          url,
        })
      ).toBe(false);
      expect(rewrittenPathname(getRewrittenUrl(response))).toBe(
        MISSING_STATIC_FILE_ROUTE
      );
    }
  );

  it.each(["/_next/static/chunks/x.txt", "/_next/static/chunks/x.map"])(
    "ISS-15143: %s stays unrewritten outside the standalone build, because Vercel's miss handler serves not-found.txt for a missing /_next/static file and an afterFiles rewrite would run before it",
    async (pathname) => {
      const response = await unstable_getResponseFromNextConfig({
        nextConfig: await loadNextConfig(undefined),
        url: `${ORIGIN}${pathname}`,
      });

      expect(rewrittenPathname(getRewrittenUrl(response))).toBeNull();
    }
  );

  it("adds only the /_next/static rewrite to the standalone build's afterFiles array", async () => {
    const nonStandaloneRewrites = await afterFilesRewrites(undefined);
    const standaloneRewrites = await afterFilesRewrites(STANDALONE_BUILD);

    expect(standaloneRewrites).toEqual([
      ...nonStandaloneRewrites,
      NEXT_STATIC_REWRITE,
    ]);
  });
});

function rewrittenPathname(rewrittenUrl: string | null): string | null {
  return rewrittenUrl === null ? null : new URL(rewrittenUrl).pathname;
}

function matcherSkippedExtensions(): string[] {
  const group = MATCHER_EXTENSION_GROUP.exec(config.matcher[0])?.[1];
  if (group === undefined) {
    throw new Error(
      "proxy.ts config.matcher[0] has no \\.(?:...) extension group"
    );
  }
  const extensions = group
    .replaceAll(LOOKAHEAD, "")
    .split("|")
    .flatMap(expandOptionalCharacter);
  const unreadable = extensions.filter(
    (extension) => !PLAIN_EXTENSION.test(extension)
  );
  if (unreadable.length > 0) {
    throw new Error(
      `Cannot expand matcher extensions: ${unreadable.join(", ")}`
    );
  }
  return extensions;
}

function expandOptionalCharacter(alternative: string): string[] {
  const optional = OPTIONAL_CHARACTER.exec(alternative);
  if (optional === null) {
    return [alternative];
  }
  const head = alternative.slice(0, optional.index);
  const tail = alternative.slice(optional.index + optional[0].length);
  return [
    ...expandOptionalCharacter(head + tail),
    ...expandOptionalCharacter(head + optional[1] + tail),
  ];
}

async function loadNextConfig(standaloneBuild: string | undefined) {
  vi.stubEnv("E2E_STANDALONE_BUILD", standaloneBuild);
  vi.resetModules();
  return (await import("../next.config")).default;
}

async function afterFilesRewrites(standaloneBuild: string | undefined) {
  const rewrites = await (await loadNextConfig(standaloneBuild)).rewrites?.();
  if (!Array.isArray(rewrites)) {
    throw new Error("next.config.ts rewrites() must return the array form");
  }
  return rewrites;
}
