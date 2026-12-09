import { createRequire } from "node:module";
import path from "node:path";
import {
  type Context,
  createElement,
  type FunctionComponent,
  type ReactNode,
} from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CLERK_SCRIPT_VERSIONS } from "../clerk-script-versions";
import { AuthProvider } from "../provider";

vi.mock("@clerk/nextjs", () => ({ ClerkProvider: () => null }));
vi.mock("@clerk/ui/themes", () => ({ dark: {} }));
vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

type SharedCopy = {
  clerkJSScriptUrl: (options: Record<string, unknown>) => string;
  clerkUIScriptUrl: (options: Record<string, unknown>) => string;
  versionSelector: (...args: never[]) => string;
};

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const BAKED_CLERK_JS = /packageVersion = "([^"]+)"/;
const BAKED_CLERK_UI = /__internal_clerkUIVersion, "([^"]+)"/;
const PUBLISHABLE_KEY = `pk_test_${Buffer.from("clerk.example.com$").toString("base64")}`;

const clerkNextjsRoot = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve("@clerk/nextjs")),
  "../.."
);
const requireFromClerkNextjs = createRequire(
  path.join(clerkNextjsRoot, "package.json")
);
const installedClerkNextjsVersion: string =
  requireFromClerkNextjs("./package.json").version;

const sharedCopies: Record<string, SharedCopy> = {
  "@clerk/nextjs": sharedCopy(requireFromClerkNextjs),
  "@clerk/react": sharedCopy(
    createRequire(requireFromClerkNextjs.resolve("@clerk/react"))
  ),
};

const clerkNextjsClient: {
  ClerkProvider: FunctionComponent<Record<string, unknown>>;
} = requireFromClerkNextjs("./dist/cjs/components.client.js");
const appRouterContext: { AppRouterContext: Context<unknown> } =
  requireFromClerkNextjs(
    "next/dist/shared/lib/app-router-context.shared-runtime"
  );
const APP_ROUTER_STUB = {
  back: () => undefined,
  forward: () => undefined,
  prefetch: () => undefined,
  push: () => undefined,
  refresh: () => undefined,
  replace: () => undefined,
};

function providerProps(): Record<string, unknown> {
  const children: ReactNode = null;
  return AuthProvider({ children }).props;
}

function sharedCopy(requireFrom: ReturnType<typeof createRequire>): SharedCopy {
  return {
    ...requireFrom("@clerk/shared/loadClerkJsScript"),
    ...requireFrom("@clerk/shared/versionSelector"),
  };
}

function bakedDefault(fn: unknown, pattern: RegExp): string | undefined {
  return pattern.exec(String(fn))?.[1];
}

describe("Clerk script version pins (ISS-13486)", () => {
  it("pins clerk-js and @clerk/ui to exact x.y.z versions", () => {
    expect(CLERK_SCRIPT_VERSIONS.clerkJS).toMatch(EXACT_VERSION);
    expect(CLERK_SCRIPT_VERSIONS.clerkUI).toMatch(EXACT_VERSION);
  });

  it.each(Object.entries(sharedCopies))(
    "makes the @clerk/shared under %s request the pinned versions",
    (_, builders) => {
      const options = { publishableKey: PUBLISHABLE_KEY, ...providerProps() };

      expect(builders.clerkJSScriptUrl(options)).toContain(
        `/npm/@clerk/clerk-js@${CLERK_SCRIPT_VERSIONS.clerkJS}/`
      );
      expect(builders.clerkUIScriptUrl(options)).toContain(
        `/npm/@clerk/ui@${CLERK_SCRIPT_VERSIONS.clerkUI}/`
      );
    }
  );

  it("server-renders the pinned script tags through @clerk/nextjs's own provider", () => {
    const html = renderToString(
      createElement(
        appRouterContext.AppRouterContext.Provider,
        { value: APP_ROUTER_STUB },
        createElement(clerkNextjsClient.ClerkProvider, {
          publishableKey: PUBLISHABLE_KEY,
          ...providerProps(),
        })
      )
    );

    expect(html).toContain(
      `/npm/@clerk/clerk-js@${CLERK_SCRIPT_VERSIONS.clerkJS}/dist/clerk.browser.js`
    );
    expect(html).toContain(
      `/npm/@clerk/ui@${CLERK_SCRIPT_VERSIONS.clerkUI}/dist/ui.browser.js`
    );
  });

  it("matches the installed @clerk/nextjs, so an upgrade has to move the pins too", () => {
    expect(
      installedClerkNextjsVersion,
      "@clerk/nextjs changed: set CLERK_SCRIPT_VERSIONS to the clerk-js and @clerk/ui versions its @clerk/shared defaults to (versionSelector), in the same change"
    ).toBe(CLERK_SCRIPT_VERSIONS.clerkNextjs);
  });

  it.each(Object.entries(sharedCopies))(
    "equals the exact versions the @clerk/shared under %s defaults to",
    (_, copy) => {
      expect(
        bakedDefault(copy.versionSelector, BAKED_CLERK_JS),
        "clerkJS must be the clerk-js version this @clerk/shared defaults to"
      ).toBe(CLERK_SCRIPT_VERSIONS.clerkJS);
      expect(
        bakedDefault(copy.clerkUIScriptUrl, BAKED_CLERK_UI),
        "clerkUI must be the @clerk/ui version this @clerk/shared defaults to"
      ).toBe(CLERK_SCRIPT_VERSIONS.clerkUI);
    }
  );
});
