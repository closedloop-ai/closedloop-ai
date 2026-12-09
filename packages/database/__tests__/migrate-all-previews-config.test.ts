import { describe, expect, it, vi } from "vitest";
import type { SqlClient } from "../scripts/db-utils";
import {
  buildPreviewMigratorDeps,
  DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS,
  defaultEnumeratePreviewSchemas,
  migrateAllPreviewSchemas,
  resolvePreviewMigratorBudgetMs,
} from "../scripts/migrate-all-previews";

const BASE_URL = "postgresql://u@stage-host:5432/app";

describe("resolvePreviewMigratorBudgetMs", () => {
  it("falls back to the default when the var is unset", () => {
    expect(resolvePreviewMigratorBudgetMs({})).toBe(
      DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS
    );
  });

  it("reads an explicit budget", () => {
    expect(
      resolvePreviewMigratorBudgetMs({ PREVIEW_MIGRATOR_BUDGET_MS: "45000" })
    ).toBe(45_000);
  });

  it("REFUSES a non-numeric value rather than propagating NaN", () => {
    expect(
      resolvePreviewMigratorBudgetMs({ PREVIEW_MIGRATOR_BUDGET_MS: "soon" })
    ).toBe(DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS);
  });

  it("REFUSES zero and negative budgets", () => {
    expect(
      resolvePreviewMigratorBudgetMs({ PREVIEW_MIGRATOR_BUDGET_MS: "0" })
    ).toBe(DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS);
    expect(
      resolvePreviewMigratorBudgetMs({ PREVIEW_MIGRATOR_BUDGET_MS: "-1" })
    ).toBe(DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS);
  });

  it("REFUSES a non-finite budget", () => {
    expect(
      resolvePreviewMigratorBudgetMs({ PREVIEW_MIGRATOR_BUDGET_MS: "Infinity" })
    ).toBe(DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS);
  });

  it("treats an empty string as unset rather than as zero", () => {
    expect(
      resolvePreviewMigratorBudgetMs({ PREVIEW_MIGRATOR_BUDGET_MS: "" })
    ).toBe(DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS);
  });

  it("reads process.env when given no explicit environment", () => {
    const previous = process.env.PREVIEW_MIGRATOR_BUDGET_MS;
    process.env.PREVIEW_MIGRATOR_BUDGET_MS = "12345";
    try {
      expect(resolvePreviewMigratorBudgetMs()).toBe(12_345);
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, "PREVIEW_MIGRATOR_BUDGET_MS");
      } else {
        process.env.PREVIEW_MIGRATOR_BUDGET_MS = previous;
      }
    }
  });
});

describe("buildPreviewMigratorDeps", () => {
  it("carries the resolved budget and leaves the rest defaulted", () => {
    const deps = buildPreviewMigratorDeps({
      PREVIEW_MIGRATOR_BUDGET_MS: "60000",
    });

    expect(deps.budgetMs).toBe(60_000);
    expect(deps.enumeratePreviewSchemas).toBeUndefined();
    expect(deps.applyToSchema).toBeUndefined();
  });

  it("reads process.env when given no explicit environment", () => {
    expect(buildPreviewMigratorDeps().budgetMs).toBeTypeOf("number");
  });
});

describe("migrateAllPreviewSchemas — defaulted collaborators", () => {
  it("runs with only an enumeration override, defaulting logger and budget", async () => {
    const summary = await migrateAllPreviewSchemas(
      BASE_URL,
      () => Promise.resolve(BASE_URL),
      { enumeratePreviewSchemas: () => Promise.resolve([]) }
    );

    expect(summary.discovered).toBe(0);
    expect(summary.succeeded).toBe(0);
    expect(summary.failed).toBe(0);
  });

  it("logs a non-Error failure as a string instead of [object Object]", async () => {
    const logger = { log: vi.fn(), warn: vi.fn() };

    const summary = await migrateAllPreviewSchemas(
      BASE_URL,
      () => Promise.resolve(BASE_URL),
      {
        applyToSchema: () => Promise.reject("pool exhausted"),
        budgetMs: 60_000,
        enumeratePreviewSchemas: () =>
          Promise.resolve([{ branch: undefined, schemaName: "preview_a" }]),
        logger,
        now: () => 0,
      }
    );

    expect(summary.failed).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("pool exhausted")
    );
  });
});

describe("defaultEnumeratePreviewSchemas — error passthrough", () => {
  function clientThatFails(error: unknown): () => SqlClient {
    return () =>
      ({
        connect: () => Promise.resolve(),
        end: () => Promise.resolve(),
        query: () => Promise.reject(error),
      }) as unknown as SqlClient;
  }

  it("RETHROWS a failure that is not the missing-registry-table case", async () => {
    const boom = Object.assign(new Error("permission denied"), {
      code: "42501",
    });

    await expect(
      defaultEnumeratePreviewSchemas(BASE_URL, clientThatFails(boom))
    ).rejects.toThrow("permission denied");
  });

  it("RETHROWS when the error carries no SQLSTATE at all", async () => {
    await expect(
      defaultEnumeratePreviewSchemas(
        BASE_URL,
        clientThatFails(
          Object.assign(new Error("socket hang up"), { code: 42 })
        )
      )
    ).rejects.toThrow("socket hang up");
  });

  it("tolerates a driver that returns no rows array", async () => {
    const client = () =>
      ({
        connect: () => Promise.resolve(),
        end: () => Promise.resolve(),
        query: () => Promise.resolve({}),
      }) as unknown as SqlClient;

    await expect(
      defaultEnumeratePreviewSchemas(BASE_URL, client)
    ).resolves.toEqual([]);
  });

  it("skips a row whose schema_name is not a string", async () => {
    const client = () =>
      ({
        connect: () => Promise.resolve(),
        end: () => Promise.resolve(),
        query: () =>
          Promise.resolve({
            rows: [{ schema_name: null }, { schema_name: 42 }, {}],
          }),
      }) as unknown as SqlClient;

    await expect(
      defaultEnumeratePreviewSchemas(BASE_URL, client)
    ).resolves.toEqual([]);
  });
});
