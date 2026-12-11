import { AppTelemetrySchema } from "@closedloop-ai/telemetry-contract/app";
import {
  AppBootFailureKind,
  AppBootFailureOutcome,
} from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { bootstrapAgentDashboardRuntime } from "../src/main/dashboard/agent-dashboard-runtime-bootstrap.js";
import { sanitizeDesktopException } from "../src/shared/exception-sanitizer.js";
import {
  bootstrapDeps,
  storeOpenTimeoutError,
} from "./agent-dashboard-bootstrap-fixture.js";

const RECOVERED = "recovered";
const FAILED = "failed";

const OPENED_RUNTIME = { opened: true };

const createRuntime = vi.fn();

vi.mock(
  "../src/main/dashboard/agent-dashboard-design-system-runtime.js",
  () => ({
    createAgentDashboardDesignSystemRuntime: createRuntime,
  })
);

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/boot-failure-outcome-telemetry" },
  Notification: class {
    show() {
      return undefined;
    }
  },
}));

beforeEach(() => {
  createRuntime.mockReset();
});

type EmittedException = {
  error: Error;
  bootFailureKind: string;
  bootFailureOutcome?: string;
};

async function emitsFromBoot(): Promise<EmittedException[]> {
  const emitAppExceptionEvent = vi.fn();
  await bootstrapAgentDashboardRuntime(
    bootstrapDeps({
      emitAppExceptionEvent,
      sleepBeforeStoreOpenRetry: () => Promise.resolve(),
    })
  );
  return emitAppExceptionEvent.mock.calls.map(
    (call) => call[0] as EmittedException
  );
}

describe("ISS-9259 — the boot path separates the two outcomes", () => {
  test("a ladder that CLEARS reports recovered", async () => {
    createRuntime
      .mockRejectedValueOnce(storeOpenTimeoutError())
      .mockResolvedValueOnce(OPENED_RUNTIME);

    const emitted = await emitsFromBoot();

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.bootFailureOutcome).toBe(RECOVERED);
  });

  test("a ladder that EXHAUSTS reports failed on the same kind", async () => {
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    const emitted = await emitsFromBoot();

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.bootFailureOutcome).toBe(FAILED);
  });

  test("the two disagree on outcome while agreeing on kind", async () => {
    createRuntime
      .mockRejectedValueOnce(storeOpenTimeoutError())
      .mockResolvedValueOnce(OPENED_RUNTIME);
    const [recovered] = await emitsFromBoot();

    createRuntime.mockReset();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());
    const [failed] = await emitsFromBoot();

    expect(recovered?.bootFailureKind).toBe(
      AppBootFailureKind.StoreOpenTimeout
    );
    expect(failed?.bootFailureKind).toBe(recovered?.bootFailureKind);
    expect(recovered?.bootFailureOutcome).not.toBe(failed?.bootFailureOutcome);
  });

  test("a non-timeout boot failure still carries failed", async () => {
    createRuntime.mockRejectedValue(new Error("SQLITE_BUSY"));

    const emitted = await emitsFromBoot();

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.bootFailureKind).toBe(AppBootFailureKind.Unknown);
    expect(emitted[0]?.bootFailureOutcome).toBe(FAILED);
  });
});

describe("ISS-9259 — the strict-schema boundary", () => {
  test("a recovered record survives the .strict() parse the emitter runs", () => {
    const attributes = sanitizeDesktopException({
      error: new Error(
        "Agent Monitor runtime recovered from a store open deadline on attempt 2 of 3"
      ),
      origin: AppExceptionOrigin.Main,
      bootFailureKind: AppBootFailureKind.StoreOpenTimeout,
      bootFailureOutcome: AppBootFailureOutcome.Recovered,
    });

    expect(attributes[TelemetryAttribute.AppBootFailureOutcome]).toBe(
      RECOVERED
    );
    expect(AppTelemetrySchema.parse(attributes)).toEqual(attributes);
  });

  test("an older producer's record omits the key rather than nulling it", () => {
    const attributes = sanitizeDesktopException({
      error: new Error("Agent Monitor runtime failed to initialize"),
      origin: AppExceptionOrigin.Main,
      bootFailureKind: AppBootFailureKind.StoreOpenTimeout,
    });

    expect(TelemetryAttribute.AppBootFailureOutcome in attributes).toBe(false);
    expect(AppTelemetrySchema.parse(attributes)).toEqual(attributes);
  });

  test("the schema refuses an outcome outside the closed pair", () => {
    expect(
      AppTelemetrySchema.safeParse({
        [TelemetryAttribute.AppBootFailureOutcome]: "retried",
      }).success
    ).toBe(false);
  });
});
