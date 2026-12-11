// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapsFeatureFlags } from "@/lib/analytics/feature-flag-bootstrap";

const SIGNAL_KEY = "E2E_SUPPRESS_FEATURE_FLAG_BOOTSTRAP";
const ENVIRONMENT_KEY = "NEXT_PUBLIC_APP_ENVIRONMENT";
const SKIP_KEY = "SKIP_ENV_VALIDATION";
const MANAGED_KEYS = [SIGNAL_KEY, ENVIRONMENT_KEY, SKIP_KEY] as const;

const STAGE_URL = "https://app.stage.example";
const DECLARED_SIGNAL = "true";
const DECLARED_ENVIRONMENT = "stage";
const BLANK = "";
const WHITESPACE = " ";
const INVALID_ENVIRONMENT_VARIABLES = /Invalid environment variables/;

type Declaration = {
  readonly signal?: string;
  readonly environment?: string;
};

let originalValues: ReadonlyMap<string, string | undefined>;

describe("the shipped bootstrap suppression, driven through the real env schema", () => {
  beforeEach(() => {
    originalValues = new Map(
      MANAGED_KEYS.map((key) => [key, process.env[key]])
    );
    Reflect.deleteProperty(process.env, SKIP_KEY);
  });

  afterEach(() => {
    for (const [key, value] of originalValues) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  });

  it("suppresses the bootstrap once BOTH variables are declared — the pinned-flag state", async () => {
    await expect(
      bootDecisionFor({
        signal: DECLARED_SIGNAL,
        environment: DECLARED_ENVIRONMENT,
      })
    ).resolves.toBe(false);
  });

  it("keeps the bootstrap when neither variable is declared — inert on an untouched project", async () => {
    await expect(bootDecisionFor({})).resolves.toBe(true);
  });

  it("keeps the bootstrap when both variables are declared BLANK, and resolves them to undefined", async () => {
    await expect(
      bootDecisionFor({ signal: BLANK, environment: BLANK })
    ).resolves.toBe(true);

    const env = await loadEnv({ signal: BLANK, environment: BLANK });
    expect(env.E2E_SUPPRESS_FEATURE_FLAG_BOOTSTRAP).toBeUndefined();
    expect(env.NEXT_PUBLIC_APP_ENVIRONMENT).toBeUndefined();
  });

  it("keeps the bootstrap when only the suppression signal is declared", async () => {
    await expect(bootDecisionFor({ signal: DECLARED_SIGNAL })).resolves.toBe(
      true
    );
  });

  it("keeps the bootstrap when only the environment is declared", async () => {
    await expect(
      bootDecisionFor({ environment: DECLARED_ENVIRONMENT })
    ).resolves.toBe(true);
  });

  it("REFUSES TO BOOT on a whitespace value rather than ignoring it", async () => {
    await expect(
      loadEnv({ signal: WHITESPACE, environment: DECLARED_ENVIRONMENT })
    ).rejects.toThrow(INVALID_ENVIRONMENT_VARIABLES);
    await expect(
      loadEnv({ signal: DECLARED_SIGNAL, environment: WHITESPACE })
    ).rejects.toThrow(INVALID_ENVIRONMENT_VARIABLES);
  });
});

function applyDeclaration(declaration: Declaration): void {
  for (const [key, value] of [
    [SIGNAL_KEY, declaration.signal],
    [ENVIRONMENT_KEY, declaration.environment],
  ] as const) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
}

async function loadEnv(declaration: Declaration) {
  applyDeclaration(declaration);
  vi.resetModules();
  const module = await import("@/env");
  return module.env;
}

async function bootDecisionFor(declaration: Declaration): Promise<boolean> {
  const env = await loadEnv(declaration);
  return bootstrapsFeatureFlags(
    env.E2E_SUPPRESS_FEATURE_FLAG_BOOTSTRAP,
    env.NEXT_PUBLIC_APP_ENVIRONMENT,
    STAGE_URL
  );
}
