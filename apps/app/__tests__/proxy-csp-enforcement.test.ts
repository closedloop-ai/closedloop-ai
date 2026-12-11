import type { ClerkMiddlewareAuth } from "@repo/auth/server";
import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STAGE_API_URL = "https://api.stage.example";
const PROD_API_URL = "https://api.closedloop.ai";
const UNCLASSIFIED_APP_URL = "https://app-unknown.example.com";
const UNCLASSIFIED_API_URL = "https://api-unknown.example.com";
const REPORT_URI =
  "https://csp-report.browser-intake-datadoghq.com/api/v2/logs";
const PROD_APP_HOST = "app.closedloop.ai";
const PROD_ALIAS_APP_HOST = "app-prod-gm12y2fpf.preview.stage.example";
const STAGE_APP_HOST = "app.stage.example";
const STAGE_ALIAS_APP_HOST = "app-stage-52hf33zy5.preview.stage.example";
const UNCLASSIFIED_APP_HOST = "app-unknown.example.com";

type ContentSecurityPolicyOptions = {
  strict?: boolean;
  reportOnly?: boolean;
  reportTo?: string;
  directives?: Record<string, string[]>;
};

type AuthMiddlewareOptions = {
  contentSecurityPolicy?: ContentSecurityPolicyOptions;
};

type CspRequest = { headers: Headers };
type AuthMiddlewareOptionsCallback = (
  request: CspRequest
) => AuthMiddlewareOptions;

const harness = vi.hoisted(() => ({
  resolveOptions: undefined as AuthMiddlewareOptionsCallback | undefined,
  apiUrl: "",
}));

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (
    callback: (auth: ClerkMiddlewareAuth, request: NextRequest) => unknown,
    options: AuthMiddlewareOptionsCallback
  ) => {
    harness.resolveOptions = options;
    return callback;
  },
}));

vi.mock("@repo/analytics/proxy", () => ({
  analyticsMiddleware: () => () => Promise.resolve(new Response()),
}));

vi.mock("@repo/shared-platform/gateway-probe", () => ({
  getPossibleGatewayHostnames: () => [],
}));

vi.mock("@/env", () => ({
  get env() {
    return {
      CSP_ENABLED: "true",
      VERCEL_ENV: "production",
      NEXT_PUBLIC_API_URL: harness.apiUrl,
      NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined,
      CSP_REPORT_URI: REPORT_URI,
      CSP_EXTRA_IMG_SRC: undefined,
      CSP_EXTRA_CONNECT_SRC: undefined,
    };
  },
}));

const CLASSIFIER_KEYS = [
  "NEXT_PUBLIC_APP_ENVIRONMENT",
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_VERCEL_ENV",
  "VERCEL_ENV",
] as const;

let originalEnv: Record<string, string | undefined>;

beforeEach(() => {
  originalEnv = Object.fromEntries(
    CLASSIFIER_KEYS.map((key) => [key, process.env[key]])
  );
});

afterEach(() => {
  for (const key of CLASSIFIER_KEYS) {
    const previous = originalEnv[key];
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = previous;
    }
  }
});

async function policyFor({
  appEnvironment,
  appUrl,
  apiUrl,
  requestHost,
}: {
  appEnvironment: string | undefined;
  appUrl: string | undefined;
  apiUrl: string;
  requestHost: string;
}): Promise<ContentSecurityPolicyOptions | undefined> {
  clearCapture();
  harness.apiUrl = apiUrl;

  process.env.VERCEL_ENV = "production";
  Reflect.deleteProperty(process.env, "NEXT_PUBLIC_VERCEL_ENV");
  setOrDelete("NEXT_PUBLIC_APP_ENVIRONMENT", appEnvironment);
  setOrDelete("NEXT_PUBLIC_APP_URL", appUrl);

  vi.resetModules();
  await import("@/proxy");
  return harness.resolveOptions?.({
    headers: new Headers({ host: requestHost }),
  })?.contentSecurityPolicy;
}

function clearCapture(): void {
  harness.resolveOptions = undefined;
}

function setOrDelete(key: string, value: string | undefined): void {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, key);
    return;
  }
  process.env[key] = value;
}

const stagePolicy = (requestHost = STAGE_APP_HOST) =>
  policyFor({
    appEnvironment: "stage",
    appUrl: `https://${STAGE_APP_HOST}`,
    apiUrl: STAGE_API_URL,
    requestHost,
  });

const prodPolicy = (requestHost = PROD_APP_HOST) =>
  policyFor({
    appEnvironment: "production",
    appUrl: `https://${PROD_APP_HOST}`,
    apiUrl: PROD_API_URL,
    requestHost,
  });

describe("proxy CSP enforcement scope (ISS-8437)", () => {
  it("stage sets reportOnly false, and keeps strict plus the report-to intake", async () => {
    const csp = await stagePolicy();

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(false);
    expect(csp?.strict).toBe(true);
    expect(csp?.reportTo).toBe(REPORT_URI);
  });

  it("production sets reportOnly false, and keeps strict plus the report-to intake", async () => {
    const csp = await prodPolicy();

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(false);
    expect(csp?.strict).toBe(true);
    expect(csp?.reportTo).toBe(REPORT_URI);
  });

  it("a deployment the classifier cannot label keeps reportOnly true, despite falling back to the stage label", async () => {
    const csp = await policyFor({
      appEnvironment: undefined,
      appUrl: UNCLASSIFIED_APP_URL,
      apiUrl: UNCLASSIFIED_API_URL,
      requestHost: UNCLASSIFIED_APP_HOST,
    });

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(true);
  });

  it("the stage label alone does not enforce — the API origin has to agree", async () => {
    const csp = await policyFor({
      appEnvironment: "stage",
      appUrl: `https://${STAGE_APP_HOST}`,
      apiUrl: PROD_API_URL,
      requestHost: STAGE_APP_HOST,
    });

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(true);
  });
});

describe("prod enforcement is fenced to the canonical host (PR #6312)", () => {
  it("the prod deployment alias keeps reportOnly true", async () => {
    const csp = await prodPolicy(PROD_ALIAS_APP_HOST);

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(true);
    expect(csp?.strict).toBe(true);
    expect(csp?.reportTo).toBe(REPORT_URI);
  });

  it("a request with no host header keeps reportOnly true", async () => {
    const csp = await prodPolicy("");

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(true);
  });

  it("stage is NOT fenced — its own alias still enforces", async () => {
    const csp = await stagePolicy(STAGE_ALIAS_APP_HOST);

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(false);
  });
});

describe("proxy CSP script-src integrity (ISS-8950)", () => {
  it("declares no script-src override on the enforcing production policy", async () => {
    const csp = await prodPolicy();

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(false);
    expect(Object.keys(csp?.directives ?? {})).not.toContain(SCRIPT_SRC);
    expect(Object.keys(csp?.directives ?? {})).not.toContain(SCRIPT_SRC_ELEM);
  });

  it("declares no script-src override on the enforcing stage policy either", async () => {
    const csp = await stagePolicy();

    expect(csp).toBeDefined();
    expect(csp?.reportOnly).toBe(false);
    expect(Object.keys(csp?.directives ?? {})).not.toContain(SCRIPT_SRC);
    expect(Object.keys(csp?.directives ?? {})).not.toContain(SCRIPT_SRC_ELEM);
  });
});

const SCRIPT_SRC = "script-src";
const SCRIPT_SRC_ELEM = "script-src-elem";
