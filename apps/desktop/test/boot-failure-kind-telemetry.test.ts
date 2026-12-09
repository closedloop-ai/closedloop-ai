import { AppTelemetrySchema } from "@closedloop-ai/telemetry-contract/app";
import { AppBootFailureKind } from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { describe, expect, test, vi } from "vitest";
import { bootstrapAgentDashboardRuntime } from "../src/main/dashboard/agent-dashboard-runtime-bootstrap.js";
import {
  buildMigrationFailureTelemetryError,
  classifyBootFailureKind,
  DesktopMigrationError,
  MigrationRefusalKind,
} from "../src/main/lifecycle/migration-refusal.js";
import {
  SANITIZED_EXCEPTION_ATTRIBUTE_KEY_PRESENCE,
  sanitizeDesktopException,
} from "../src/shared/exception-sanitizer.js";
import {
  bootstrapDeps,
  storeOpenTimeoutError,
} from "./agent-dashboard-bootstrap-fixture.js";

const EXPECTED_BOOT_FAILURE_KINDS = [
  "migration_refusal",
  "module_resolution",
  "store_open_timeout",
  "unknown",
] as const;

const createRuntime = vi.fn();

vi.mock(
  "../src/main/dashboard/agent-dashboard-design-system-runtime.js",
  () => ({
    createAgentDashboardDesignSystemRuntime: createRuntime,
  })
);

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/boot-failure-kind-telemetry" },
  Notification: class {
    show() {
      return undefined;
    }
  },
}));

function moduleResolutionError(): Error {
  const error = new Error("Cannot find module 'electron' imported from /app");
  return Object.assign(error, { code: "ERR_MODULE_NOT_FOUND" });
}

describe("ISS-8907 — the boot-failure kind", () => {
  test("publishes exactly the four kinds, so deleting one fails here", () => {
    expect(Object.values(AppBootFailureKind).toSorted()).toEqual([
      ...EXPECTED_BOOT_FAILURE_KINDS,
    ]);
  });

  test("gives a packaging break and a migration refusal DIFFERENT kinds", () => {
    const packagingBreak = classifyBootFailureKind(moduleResolutionError());
    const refusal = classifyBootFailureKind(
      new DesktopMigrationError(
        MigrationRefusalKind.ChecksumDrift,
        "checksum drift on 0099_from_the_future"
      )
    );
    const openTimeout = classifyBootFailureKind(storeOpenTimeoutError(600_000));
    const other = classifyBootFailureKind(new Error("SQLITE_BUSY"));

    expect(packagingBreak).toBe("module_resolution");
    expect(refusal).toBe("migration_refusal");
    expect(openTimeout).toBe("store_open_timeout");
    expect(other).toBe("unknown");
    expect(new Set([packagingBreak, refusal, openTimeout, other]).size).toBe(4);
  });

  test("classifies the CJS resolver spelling as the same packaging break", () => {
    const cjs = Object.assign(new Error("Cannot find module 'electron'"), {
      code: "MODULE_NOT_FOUND",
    });
    expect(classifyBootFailureKind(cjs)).toBe("module_resolution");
  });

  test("does not read the MESSAGE, so a lookalike message stays unknown", () => {
    const lookalike = new Error("Cannot find module 'electron'");
    expect(classifyBootFailureKind(lookalike)).toBe("unknown");
  });

  test("a non-Error rejection is classified, not crashed on", () => {
    expect(classifyBootFailureKind("boom")).toBe("unknown");
    expect(classifyBootFailureKind(undefined)).toBe("unknown");
  });
});

describe("ISS-8907 — the telemetry message, which is vendored today", () => {
  test("gives a packaging break its own message, distinct from the generic one", () => {
    const packagingBreak = buildMigrationFailureTelemetryError(
      moduleResolutionError()
    ).message;
    const generic = buildMigrationFailureTelemetryError(
      new Error("SQLITE_BUSY")
    ).message;

    expect(packagingBreak).not.toBe(generic);
    expect(generic).toBe("Agent Monitor runtime failed to initialize");
  });

  test("keeps every projected message low-cardinality and leak-free", () => {
    const projected = buildMigrationFailureTelemetryError(
      moduleResolutionError()
    );
    expect(projected.message).not.toContain("electron");
    expect(projected.message).not.toContain("/app");
    expect(projected.stack).toBeUndefined();
  });
});

describe("ISS-8907 — the strict-schema boundary", () => {
  test("the tagged record survives the .strict() parse the emitter runs", () => {
    const attributes = sanitizeDesktopException({
      error: buildMigrationFailureTelemetryError(moduleResolutionError()),
      origin: AppExceptionOrigin.Main,
      bootFailureKind: AppBootFailureKind.ModuleResolution,
    });

    expect(attributes[TelemetryAttribute.AppBootFailureKind]).toBe(
      "module_resolution"
    );
    expect(AppTelemetrySchema.parse(attributes)).toEqual(attributes);
  });

  test("every key this module can emit is declared by that schema", () => {
    const declared = Object.keys(AppTelemetrySchema.shape);
    for (const key of Object.keys(SANITIZED_EXCEPTION_ATTRIBUTE_KEY_PRESENCE)) {
      expect(declared).toContain(key);
    }
  });

  test("an older producer's untagged record still parses (version skew)", () => {
    const attributes = sanitizeDesktopException({
      error: new Error("SQLITE_BUSY"),
      origin: AppExceptionOrigin.Main,
    });

    expect(TelemetryAttribute.AppBootFailureKind in attributes).toBe(false);
    expect(AppTelemetrySchema.parse(attributes)).toEqual(attributes);
  });

  test("the schema refuses a kind outside the closed set", () => {
    expect(
      AppTelemetrySchema.safeParse({
        [TelemetryAttribute.AppBootFailureKind]: "disk_full",
      }).success
    ).toBe(false);
  });
});

describe("ISS-8907 — the boot path emits the kind", () => {
  test("tags the app-exception event from the RAW boot error", async () => {
    const emitAppExceptionEvent = vi.fn();
    createRuntime.mockRejectedValueOnce(moduleResolutionError());

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ emitAppExceptionEvent })
    );

    expect(result).toEqual({ ok: false });
    expect(emitAppExceptionEvent).toHaveBeenCalledTimes(1);
    expect(emitAppExceptionEvent.mock.calls[0]?.[0]).toMatchObject({
      origin: AppExceptionOrigin.Main,
      bootFailureKind: AppBootFailureKind.ModuleResolution,
    });
  });

  test("tags a refusal differently on that same call site", async () => {
    const emitAppExceptionEvent = vi.fn();
    createRuntime.mockRejectedValueOnce(
      new DesktopMigrationError(
        MigrationRefusalKind.Downgrade,
        "store created by 0100_future"
      )
    );

    await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ emitAppExceptionEvent })
    );

    expect(emitAppExceptionEvent.mock.calls[0]?.[0]).toMatchObject({
      bootFailureKind: AppBootFailureKind.MigrationRefusal,
    });
  });
});

describe("ISS-8907 — the boot prelude is inside the failure path", () => {
  test("a throw before the runtime call still reaches the classified emit", () => {
    const emitAppExceptionEvent = vi.fn();
    return bootstrapAgentDashboardRuntime(
      bootstrapDeps({
        emitAppExceptionEvent,
        configureOrgDirectoryPersistence: () =>
          Promise.reject(moduleResolutionError()),
      })
    ).then((result) => {
      expect(result).toEqual({ ok: false });
      expect(emitAppExceptionEvent).toHaveBeenCalledTimes(1);
      expect(emitAppExceptionEvent.mock.calls[0]?.[0]).toMatchObject({
        origin: AppExceptionOrigin.Main,
        bootFailureKind: AppBootFailureKind.ModuleResolution,
      });
    });
  });
});
