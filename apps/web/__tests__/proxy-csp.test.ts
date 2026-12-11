import { describe, expect, it, vi } from "vitest";

const CSP_ENABLED = "true";
const SCRIPT_SRC = "script-src";
const SCRIPT_SRC_ELEM = "script-src-elem";
const BASE_URI = "base-uri";
const CONNECT_SRC = "connect-src";
const REPORT_URI =
  "https://csp-report.browser-intake-datadoghq.com/api/v2/logs";

type ContentSecurityPolicyOptions = {
  strict?: boolean;
  reportOnly?: boolean;
  reportTo?: string;
  directives?: Record<string, string[]>;
};

const harness = vi.hoisted(() => ({
  options: undefined as
    | { contentSecurityPolicy?: ContentSecurityPolicyOptions }
    | undefined,
  cspEnabled: undefined as string | undefined,
}));

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (
    callback: unknown,
    options: { contentSecurityPolicy?: ContentSecurityPolicyOptions }
  ) => {
    harness.options = options;
    return callback;
  },
}));

vi.mock("@repo/security/proxy", () => ({
  noseconeOptions: {},
  securityMiddleware: () => () => Promise.resolve(new Response()),
}));

vi.mock("@repo/internationalization/proxy", () => ({
  internationalizationMiddleware: () => undefined,
}));

vi.mock("@rescale/nemo", () => ({
  createNEMO: () => () => Promise.resolve(undefined),
}));

vi.mock("../env", () => ({
  get env() {
    return { CSP_ENABLED: harness.cspEnabled, CSP_REPORT_URI: REPORT_URI };
  },
}));

describe("apps/web CSP script-src integrity (ISS-8950)", () => {
  it("keeps the policy strict and declares no script-src override", async () => {
    const csp = await policyFor(CSP_ENABLED);

    expect(csp).toBeDefined();
    expect(csp?.strict).toBe(true);

    const directiveKeys = Object.keys(csp?.directives ?? {});
    expect(directiveKeys).toContain(BASE_URI);
    expect(directiveKeys).toContain(CONNECT_SRC);

    expect(directiveKeys).not.toContain(SCRIPT_SRC);
    expect(directiveKeys).not.toContain(SCRIPT_SRC_ELEM);
  });

  it("still reports rather than enforces, and forwards CSP_REPORT_URI", async () => {
    const csp = await policyFor(CSP_ENABLED);

    expect(csp?.reportOnly).toBe(true);
    expect(csp?.reportTo).toBe(REPORT_URI);
  });

  it("attaches no policy at all unless CSP_ENABLED is exactly true", async () => {
    const unset = await policyFor(undefined);
    expect(harness.options).toBeDefined();
    expect(unset).toBeUndefined();

    const notExactlyTrue = await policyFor("1");
    expect(harness.options).toBeDefined();
    expect(notExactlyTrue).toBeUndefined();
  });
});

async function policyFor(
  cspEnabled: string | undefined
): Promise<ContentSecurityPolicyOptions | undefined> {
  clearCapture();
  harness.cspEnabled = cspEnabled;

  vi.resetModules();
  await import("../proxy");
  return harness.options?.contentSecurityPolicy;
}

function clearCapture(): void {
  harness.options = undefined;
}
