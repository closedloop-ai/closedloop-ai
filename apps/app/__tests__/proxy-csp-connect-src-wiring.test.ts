// @vitest-environment node

import type { AppEnvironment } from "@repo/analytics/environment";
import type { ClerkMiddlewareAuth } from "@repo/auth/server";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { expect, test, vi } from "vitest";
import { buildConnectSrc } from "@/lib/content-security-policy";

const STAGE_API_URL = "https://api.stage.example";

const forwarded = vi.hoisted(() => ({
  gaMeasurementId: "G-ISS7218",
  electronHostname: "http://localhost:19432",
  electronPort: 19_432,
  realtimeUrl: "wss://realtime.stage.example/realtime",
  docSyncUrl: "wss://doc-sync.closedloop-stage.test/",
}));

const REALTIME_SOCKET_ORIGIN = "wss://realtime.stage.example";
const DOC_SYNC_SOCKET_ORIGIN = "wss://doc-sync.closedloop-stage.test";

const GA_COLLECT_SOURCE = "https://www.google-analytics.com/";

type CapturedProxyOptions = {
  contentSecurityPolicy?: { directives?: Record<string, string[]> };
};

type CspRequest = { headers: Headers };
type CapturedProxyOptionsCallback = (
  request: CspRequest
) => CapturedProxyOptions;

const environmentHolder = vi.hoisted(() => ({ value: "stage" as string }));
const captured = vi.hoisted(() => ({
  resolveOptions: undefined as CapturedProxyOptionsCallback | undefined,
}));

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (
    callback: (auth: ClerkMiddlewareAuth, request: NextRequest) => unknown,
    options: CapturedProxyOptionsCallback
  ) => {
    captured.resolveOptions = options;
    return callback;
  },
}));

vi.mock("@repo/security/proxy", () => ({
  noseconeOptions: {},
  securityMiddleware: () => () => Promise.resolve(new Response(null)),
}));

vi.mock("@repo/analytics/proxy", () => ({
  analyticsMiddleware: () => () => NextResponse.next(),
}));

vi.mock("@repo/shared-platform/gateway-probe", () => ({
  getPossibleGatewayHostnames: () => [
    { hostname: forwarded.electronHostname, port: forwarded.electronPort },
  ],
}));

vi.mock("@/lib/environment", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/environment")>()),
  get appEnvironment() {
    return environmentHolder.value;
  },
}));

vi.mock("@/env", () => ({
  env: {
    CSP_ENABLED: "true",
    VERCEL_ENV: "production",
    NEXT_PUBLIC_API_URL: STAGE_API_URL,
    NEXT_PUBLIC_GA_MEASUREMENT_ID: forwarded.gaMeasurementId,
    CSP_REPORT_URI: undefined,
    REALTIME_PUBLIC_URL: forwarded.realtimeUrl,
    DOC_SYNC_PUBLIC_URL: forwarded.docSyncUrl,
  },
}));

async function connectSrcForDeployment(
  environment: AppEnvironment
): Promise<string[] | undefined> {
  environmentHolder.value = environment;
  captured.resolveOptions = undefined;
  vi.resetModules();
  await import("@/proxy");
  return capturedConnectSrc();
}

function capturedConnectSrc(): string[] | undefined {
  return captured.resolveOptions?.({
    headers: new Headers({ host: "app.test" }),
  })?.contentSecurityPolicy?.directives?.["connect-src"];
}

test("proxy.ts forwards the deployment environment into connect-src (ISS-7218)", async () => {
  const onStage = await connectSrcForDeployment("stage");
  const onProd = await connectSrcForDeployment("prod");

  const expected = (environment: AppEnvironment) =>
    buildConnectSrc({
      apiUrl: STAGE_API_URL,
      environment,
      gaMeasurementId: forwarded.gaMeasurementId,
      electronHostnames: [forwarded.electronHostname],
      realtimeUrl: forwarded.realtimeUrl,
      docSyncUrl: forwarded.docSyncUrl,
    });

  expect(onStage).not.toEqual(onProd);
  expect(onStage).toEqual(expected("stage"));
  expect(onProd).toEqual(expected("prod"));

  expect(onStage).toContain(STAGE_API_URL);
  expect(onStage).toContain(GA_COLLECT_SOURCE);
  expect(onStage).toContain(forwarded.electronHostname);
  expect(onStage).toContain(REALTIME_SOCKET_ORIGIN);
  expect(onStage).toContain(DOC_SYNC_SOCKET_ORIGIN);
});

const SELF = "self";

test("proxy.ts hands Clerk a connect-src that states the app's own origin (ISS-9123)", async () => {
  expect(await connectSrcForDeployment("stage")).toContain(SELF);
  expect(await connectSrcForDeployment("prod")).toContain(SELF);
});
