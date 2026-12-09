import languine from "@repo/internationalization/languine.json" with {
  type: "json",
};
import type { NextConfig } from "next";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildDocsRedirects } from "@/lib/docs-redirects";

const mocks = vi.hoisted(() => ({
  baseConfig: {} as NextConfig,
  env: {} as { ANALYZE?: string },
  analyzerCalls: [] as NextConfig[],
}));

vi.mock("@repo/next-config", () => ({
  get config() {
    return mocks.baseConfig;
  },
  withAnalyzer: (input: NextConfig) => {
    mocks.analyzerCalls.push(input);
    return { ...input, analyzed: true };
  },
}));

vi.mock("@repo/observability/next-config", () => ({
  withLogging: (input: NextConfig) => input,
}));

vi.mock("fumadocs-mdx/next", () => ({
  createMDX: () => (input: NextConfig) => input,
}));

vi.mock("@/env", () => ({ env: mocks.env }));

const TRAINING_REWRITE = {
  source: "/ib-claude-training",
  destination: "/ib-claude-training.html",
};

beforeEach(() => {
  mocks.baseConfig = {};
  mocks.env.ANALYZE = undefined;
  mocks.analyzerCalls.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the /ib-claude-training rewrite", () => {
  test("is the only rewrite, and runs before the [locale] segment", async () => {
    const config = await loadConfig();

    await expect(resolveRewrites(config)).resolves.toEqual({
      beforeFiles: [TRAINING_REWRITE],
    });
  });
});

describe("production-only redirects", () => {
  test("redirects /legal to /legal/privacy in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const config = await loadConfig();

    await expect(config.redirects?.()).resolves.toEqual([
      { source: "/legal", destination: "/legal/privacy", statusCode: 301 },
      ...buildDocsRedirects([
        languine.locale.source,
        ...languine.locale.targets,
      ]),
    ]);
  });

  test("declares no redirects outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const config = await loadConfig();

    expect(config.redirects).toBeUndefined();
  });
});

describe("the bundle analyzer", () => {
  test("wraps the config when ANALYZE is the string 'true'", async () => {
    mocks.env.ANALYZE = "true";
    const config = await loadConfig();

    expect(mocks.analyzerCalls).toHaveLength(1);
    expect(config).toHaveProperty("analyzed", true);
  });

  test("leaves the config alone for any other ANALYZE value", async () => {
    mocks.env.ANALYZE = "false";
    const config = await loadConfig();

    expect(mocks.analyzerCalls).toHaveLength(0);
    expect(config).not.toHaveProperty("analyzed");
  });
});

async function loadConfig(): Promise<NextConfig> {
  const { default: config } = await import("@/next.config");

  return config;
}

function resolveRewrites(config: NextConfig) {
  if (typeof config.rewrites !== "function") {
    throw new Error("config declared no rewrites function");
  }

  return config.rewrites();
}
