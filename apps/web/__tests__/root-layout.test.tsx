import { runInNewContext } from "node:vm";
import { GoogleTagManager } from "@next/third-parties/google";
import type { BrowserAnalyticsContext } from "@repo/analytics/browser-context";
import { AppEnvironment } from "@repo/analytics/environment";
import { AnalyticsProvider } from "@repo/analytics/provider";
import { Children, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MarketingSessionReplay } from "@/components/marketing-session-replay";
import { MarketingSurfaceAnalyticsProvider } from "@/components/marketing-surface-analytics-adapter";

const mocks = vi.hoisted(() => ({
  env: {} as { CSP_ENABLED?: "true" | "false" },
  requestHeaders: new Headers(),
  headersCalls: 0,
}));

vi.mock("@/env", () => ({ env: mocks.env }));

vi.mock("@/components/marketing-session-replay", () => ({
  MarketingSessionReplay: () => null,
}));

vi.mock("@repo/analytics/provider", () => ({
  AnalyticsProvider: ({ children }: { children: unknown }) => children,
}));

vi.mock("@repo/design-system/lib/fonts", () => ({ fonts: "font-sans" }));

vi.mock("next/headers", () => ({
  headers: () => {
    mocks.headersCalls += 1;
    return Promise.resolve(mocks.requestHeaders);
  },
}));

const NONCE = "nonce-abc123";
const HEAD_SCRIPT = /^<head><script nonce="([^"]*)">(.*)<\/script><\/head>$/;

beforeEach(() => {
  mocks.env.CSP_ENABLED = undefined;
  mocks.requestHeaders = new Headers();
  mocks.headersCalls = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("generateStaticParams", () => {
  test("prerenders one route per supported locale", async () => {
    const { generateStaticParams } = await import("@/app/[locale]/layout");

    expect(generateStaticParams()).toEqual([
      { locale: "en" },
      { locale: "de" },
      { locale: "es" },
      { locale: "fr" },
      { locale: "pt" },
      { locale: "zh" },
    ]);
  });
});

describe("the CSP nonce", () => {
  test("is read off the request and handed to Google Tag Manager", async () => {
    mocks.env.CSP_ENABLED = "true";
    mocks.requestHeaders.set("x-nonce", NONCE);

    expect(await nonceFromLayout()).toBe(NONCE);
  });

  test("is undefined when CSP is on but the request carries no nonce", async () => {
    mocks.env.CSP_ENABLED = "true";

    expect(await nonceFromLayout()).toBeUndefined();
  });

  test("is not looked up at all when CSP_ENABLED is unset", async () => {
    mocks.env.CSP_ENABLED = undefined;
    mocks.requestHeaders.set("x-nonce", NONCE);

    expect(await nonceFromLayout()).toBeUndefined();
    expect(mocks.headersCalls).toBe(0);
  });

  test('is still looked up for the literal "false", which is truthy', async () => {
    mocks.env.CSP_ENABLED = "false";
    mocks.requestHeaders.set("x-nonce", NONCE);

    expect(await nonceFromLayout()).toBe(NONCE);
    expect(mocks.headersCalls).toBe(1);
  });
});

describe("the analytics provider", () => {
  test("tracks pageviews for the marketing surface (PRD-790)", async () => {
    const provider = await analyticsProvider();

    expect(provider?.type).toBe(AnalyticsProvider);
    expect(provider?.props.trackPageViews).toBe(true);
  });

  test("mounts the marketing click adapter inside the PostHog provider (ISS-12557)", async () => {
    const mounted = (await analyticsProviderChildren()).filter(
      (child) =>
        isValidElement(child) &&
        child.type === MarketingSurfaceAnalyticsProvider
    );

    expect(mounted).toHaveLength(1);
  });

  test("mounts marketing session replay inside it (ISS-12558)", async () => {
    const mounted = (await analyticsProviderChildren()).filter(
      (child) => isValidElement(child) && child.type === MarketingSessionReplay
    );

    expect(mounted).toHaveLength(1);
  });

  test("labels the production marketing domain as production (ISS-12554)", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_ENVIRONMENT", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "www.closedloop.ai");
    vi.stubEnv("NEXT_PUBLIC_WEB_URL", "https://marketing.closedloop.ai");

    expect((await analyticsProvider())?.props.context?.environment).toBe(
      AppEnvironment.Production
    );
  });

  test("keeps the stage marketing domain out of production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_ENVIRONMENT", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "marketing.stage.example");
    vi.stubEnv("NEXT_PUBLIC_WEB_URL", "https://www.closedloop.ai");

    expect((await analyticsProvider())?.props.context?.environment).toBe(
      AppEnvironment.Stage
    );
  });

  test("falls back to NEXT_PUBLIC_WEB_URL without a production domain", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_ENVIRONMENT", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
    vi.stubEnv("NEXT_PUBLIC_WEB_URL", "https://www.closedloop.ai");

    expect((await analyticsProvider())?.props.context?.environment).toBe(
      AppEnvironment.Production
    );
  });

  test("ignores a copied production domain off Vercel", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_APP_ENVIRONMENT", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "closedloop.ai");
    vi.stubEnv("NEXT_PUBLIC_WEB_URL", "http://localhost:3001");

    expect((await analyticsProvider())?.props.context?.environment).toBe(
      AppEnvironment.Development
    );
  });
});

describe("the GTM blocklist (ISS-13488)", () => {
  test("is pushed into the dataLayer by served HTML ahead of Google Tag Manager", async () => {
    mocks.env.CSP_ENABLED = "true";
    mocks.requestHeaders.set("x-nonce", NONCE);

    const children = await layoutChildren();
    const headIndex = children.findIndex((child) => child.type === "head");
    const tagManagerIndex = children.findIndex(
      (child) => child.type === GoogleTagManager
    );
    expect(headIndex).toBeGreaterThanOrEqual(0);
    expect(headIndex).toBeLessThan(tagManagerIndex);

    const [, nonce, source] =
      renderToStaticMarkup(children[headIndex]).match(HEAD_SCRIPT) ?? [];
    expect(nonce).toBe(NONCE);

    const window: { dataLayer?: unknown[] } = {};
    runInNewContext(source ?? "", { window });
    expect(window.dataLayer).toEqual([
      {
        "gtm.blocklist": [
          "html",
          "customScripts",
          "nonGoogleScripts",
          "nonGooglePixels",
          "nonGoogleIframes",
        ],
      },
    ]);
  });
});

async function nonceFromLayout(): Promise<string | undefined> {
  const { default: RootLayout } = await import("@/app/[locale]/layout");

  const html = (await RootLayout({
    children: null,
    params: Promise.resolve({ locale: "en" }),
  })) as ReactElement<{ children: ReactElement<{ nonce?: string }>[] }>;

  const tagManager = html.props.children.find(
    (child) => child.type === GoogleTagManager
  );

  if (!tagManager) {
    throw new Error("layout rendered no GoogleTagManager");
  }

  return tagManager.props.nonce;
}

async function analyticsProvider(): Promise<
  | ReactElement<{
      context?: BrowserAnalyticsContext;
      trackPageViews?: boolean;
    }>
  | undefined
> {
  const { default: RootLayout } = await import("@/app/[locale]/layout");
  const html = (await RootLayout({
    children: null,
    params: Promise.resolve({ locale: "en" }),
  })) as ReactElement<{ children: ReactElement<{ children: unknown }>[] }>;
  const body = html.props.children.find((child) => child.type === "body");
  return body?.props.children as
    | ReactElement<{
        context?: BrowserAnalyticsContext;
        trackPageViews?: boolean;
      }>
    | undefined;
}

async function analyticsProviderChildren() {
  const { default: RootLayout } = await import("@/app/[locale]/layout");

  const html = (await RootLayout({
    children: null,
    params: Promise.resolve({ locale: "en" }),
  })) as ReactElement<{ children: ReactElement<{ children: unknown }>[] }>;

  const body = html.props.children.find((child) => child.type === "body");
  const provider = body?.props.children as
    | ReactElement<{ children: ReactElement[] }>
    | undefined;
  return Children.toArray(provider?.props.children);
}

async function layoutChildren(): Promise<ReactElement[]> {
  const { default: RootLayout } = await import("@/app/[locale]/layout");
  const html = (await RootLayout({
    children: null,
    params: Promise.resolve({ locale: "en" }),
  })) as ReactElement<{ children: ReactElement[] }>;
  return html.props.children;
}
