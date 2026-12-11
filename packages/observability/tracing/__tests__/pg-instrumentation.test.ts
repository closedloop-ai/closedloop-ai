import type { registerInstrumentations } from "@opentelemetry/instrumentation";
import { PgInstrumentation } from "@opentelemetry/instrumentation-pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initTracing, resetTracingForTest } from "../provider";
import { stubEnabledTracingEnv } from "./tracing-env";

type RegisterConfig = Parameters<typeof registerInstrumentations>[0];

const registered: PgInstrumentation[] = [];

vi.mock("@opentelemetry/instrumentation", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@opentelemetry/instrumentation")>();
  return {
    ...actual,
    registerInstrumentations: (config: RegisterConfig) => {
      for (const entry of config.instrumentations ?? []) {
        for (const instrumentation of [entry].flat()) {
          if (instrumentation instanceof PgInstrumentation) {
            registered.push(instrumentation);
          }
        }
      }
      return actual.registerInstrumentations(config);
    },
  };
});

beforeEach(() => {
  registered.length = 0;
});

afterEach(async () => {
  await resetTracingForTest();
  vi.unstubAllEnvs();
});

describe("pg instrumentation", () => {
  it("suppresses pool-connect spans while leaving query spans instrumented", () => {
    stubEnabledTracingEnv();

    expect(initTracing().enabled).toBe(true);

    const [pg, ...extra] = registered;
    expect(pg).toBeInstanceOf(PgInstrumentation);
    expect(extra).toHaveLength(0);
    expect(pg.getConfig().enabled).not.toBe(false);
    expect(pg.getConfig().ignoreConnectSpans).toBe(true);
  });
});
