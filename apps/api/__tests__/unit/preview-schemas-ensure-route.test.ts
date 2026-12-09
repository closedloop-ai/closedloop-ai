import path from "node:path";
import { normalizePreviewSchemaName } from "@repo/database/schema-utils";
import { CloneFailedError } from "@repo/database/scripts/clone-schema";
import { PRISMA_CLI_ENTRY_ENV } from "@repo/database/scripts/prisma-cli";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as PrismaRuntimeLayout from "@/app/preview-schemas/ensure/prisma-runtime-layout";
import type * as RouteUtils from "@/lib/route-utils";

const {
  mockScheduleLogFlush,
  mockRunMigrationPipeline,
  mockResolveMigrateRuntimeLayout,
  mockApplyMigrateRuntimeLayout,
  mockCreateSchemaUrlMinter,
  mockFlushMigrateTelemetry,
  mockCutMigrateRunsAtDeadline,
  mockValidateGitHubOidcToken,
  realApplyMigrateRuntimeLayout,
} = vi.hoisted(() => ({
  mockScheduleLogFlush: vi.fn(),
  mockRunMigrationPipeline: vi.fn(),
  mockResolveMigrateRuntimeLayout: vi.fn(),
  mockApplyMigrateRuntimeLayout: vi.fn(),
  mockCreateSchemaUrlMinter: vi.fn(),
  mockFlushMigrateTelemetry: vi.fn(() => Promise.resolve()),
  mockCutMigrateRunsAtDeadline: vi.fn(() => 1),
  mockValidateGitHubOidcToken: vi.fn(),
  realApplyMigrateRuntimeLayout: {
    current: undefined as
      | typeof PrismaRuntimeLayout.applyMigrateRuntimeLayout
      | undefined,
  },
}));

vi.mock("@/lib/auth/github-oidc-auth", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/auth/github-oidc-auth")
  >("@/lib/auth/github-oidc-auth");
  return { ...actual, validateGitHubOidcToken: mockValidateGitHubOidcToken };
});

vi.mock("@repo/database/scripts/migrate-telemetry", () => ({
  flushMigrateTelemetry: mockFlushMigrateTelemetry,
  cutMigrateRunsAtDeadline: mockCutMigrateRunsAtDeadline,
}));

vi.mock("@/lib/route-utils", async () => {
  const actual = await vi.importActual<typeof RouteUtils>("@/lib/route-utils");
  return { ...actual, scheduleLogFlush: mockScheduleLogFlush };
});

vi.mock("@repo/database/scripts/migration-pipeline", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/database/scripts/migration-pipeline")
  >("@repo/database/scripts/migration-pipeline");
  return { ...actual, runMigrationPipeline: mockRunMigrationPipeline };
});

vi.mock("@/app/preview-schemas/ensure/prisma-runtime-layout", async () => {
  const actual = await vi.importActual<typeof PrismaRuntimeLayout>(
    "@/app/preview-schemas/ensure/prisma-runtime-layout"
  );
  realApplyMigrateRuntimeLayout.current = actual.applyMigrateRuntimeLayout;
  return {
    ...actual,
    resolveMigrateRuntimeLayout: mockResolveMigrateRuntimeLayout,
    applyMigrateRuntimeLayout: mockApplyMigrateRuntimeLayout,
  };
});

vi.mock("@repo/database/scripts/iam-database-url", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/database/scripts/iam-database-url")
  >("@repo/database/scripts/iam-database-url");
  return { ...actual, createSchemaUrlMinter: mockCreateSchemaUrlMinter };
});

import { BRANCH_NAME_MAX_LENGTH } from "@repo/api/src/types/artifact";
import {
  bodyOfBytes,
  ensureRequest,
  PROBE_BRANCH,
} from "@/__tests__/support/preview-schemas/request-bodies";
import { PREVIEW_SCHEMA_REQUEST_MAX_BYTES } from "@/app/preview-schemas/constants";
import {
  ENSURE_DEADLINE_RESERVE_MS,
  ENSURE_ROUTE_CEILING_MS,
  EnsureTarget,
} from "@/app/preview-schemas/ensure/constants";
import { POST } from "@/app/preview-schemas/ensure/route";
import { resetInFlightPipelinesForTests } from "@/app/preview-schemas/ensure/service";
import { GitHubOidcCaller } from "@/lib/auth/github-oidc-auth";

const BRANCH = PROBE_BRANCH;
const CLI_ENTRY =
  "/var/task/node_modules/.pnpm/prisma@7.8.0/node_modules/prisma/build/index.js";
const IAM_PASSWORD = "v1.local.eyJhbGciOiJIUzI1NiJ9-not-a-real-token";
const MODULE_PATHS = [
  "/var/task/node_modules/.pnpm/prisma@7.8.0/node_modules",
  "/var/task/node_modules/.pnpm/@prisma+config@7.8.0/node_modules",
  "/var/task/node_modules",
];
const RESOLVED_LAYOUT = {
  ok: true as const,
  layout: {
    root: "/var/task",
    configDir: "/var/task/packages/database/prisma-runtime",
    cliEntry: CLI_ENTRY,
    schemaEngineBinary: "/var/task/engines/schema-engine-linux",
    modulePaths: MODULE_PATHS,
  },
};

describe("preview schema ensure route", () => {
  let spawnEnv: Partial<NodeJS.ProcessEnv> = {};

  beforeEach(() => {
    mockApplyMigrateRuntimeLayout.mockImplementation(
      realApplyMigrateRuntimeLayout.current!
    );
    mockValidateGitHubOidcToken.mockResolvedValue(null);
    mockResolveMigrateRuntimeLayout.mockReturnValue(RESOLVED_LAYOUT);
    spawnEnv = {};
    mockRunMigrationPipeline.mockImplementation(() => {
      spawnEnv = { ...process.env };
      return Promise.resolve({ invalidIndexes: [] });
    });
    vi.stubEnv(PRISMA_CLI_ENTRY_ENV, undefined);
    vi.stubEnv("NODE_PATH", undefined);
    vi.stubEnv("PRISMA_SCHEMA_ENGINE_BINARY", undefined);
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("AWS_ROLE_ARN", "arn:aws:iam::1:role/vercel");
    vi.stubEnv("AWS_REGION", "us-east-1");
    vi.stubEnv("PGHOST", "stage.rds.amazonaws.com");
    vi.stubEnv("PGUSER", "vercel_iam");
    vi.stubEnv("PGDATABASE", "closedloop");
    vi.stubEnv("STAGE_PGHOST", "stage.rds.amazonaws.com");
    mockCreateSchemaUrlMinter.mockReturnValue((schema: string | null) =>
      Promise.resolve(`postgresql://minted/${schema}`)
    );
  });

  afterEach(() => {
    resetInFlightPipelinesForTests();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("short-circuits on a rejected GitHub OIDC token", async () => {
    mockValidateGitHubOidcToken.mockResolvedValue(
      new Response("Unauthorized", { status: 401 })
    );

    const response = await POST(ensureRequest({ branch: BRANCH }, {}));

    expect(response.status).toBe(401);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
    expect(mockScheduleLogFlush).not.toHaveBeenCalled();
  });

  it("authenticates against the ensure caller, not the cleanup caller", async () => {
    await POST(ensureRequest({ branch: BRANCH }));

    expect(mockValidateGitHubOidcToken).toHaveBeenCalledWith(
      expect.anything(),
      { caller: GitHubOidcCaller.PreviewSchemaEnsure }
    );
  });

  describe("non-production host enforcement", () => {
    it("refuses before the pipeline when PGHOST is not the allowlisted host", async () => {
      vi.stubEnv("PGHOST", "prod.rds.amazonaws.com");

      const response = await POST(ensureRequest({ branch: BRANCH }));

      expect(response.status).toBe(403);
      expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
      expect(mockCreateSchemaUrlMinter).not.toHaveBeenCalled();
    });

    it("keeps both database hostnames out of the refusal body", async () => {
      vi.stubEnv("PGHOST", "prod.rds.amazonaws.com");

      const response = await POST(ensureRequest({ branch: BRANCH }));
      const body = await response.json();

      expect(response.status).toBe(403);
      expect(body.error).not.toContain("prod.rds.amazonaws.com");
      expect(body.error).not.toContain("stage.rds.amazonaws.com");
      expect(body.error).toContain("Refusing to ensure a schema");
    });

    it("refuses when STAGE_PGHOST is unset rather than assuming safety", async () => {
      vi.stubEnv("STAGE_PGHOST", undefined);

      const response = await POST(ensureRequest({ branch: BRANCH }));

      expect(response.status).toBe(403);
      expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
      expect(mockCreateSchemaUrlMinter).not.toHaveBeenCalled();
    });

    it("refuses when PGHOST is unset", async () => {
      vi.stubEnv("PGHOST", undefined);

      const response = await POST(ensureRequest({ branch: BRANCH }));

      expect(response.status).toBe(403);
      expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
    });

    it("refuses the `public` target on a non-allowlisted host too", async () => {
      vi.stubEnv("PGHOST", "prod.rds.amazonaws.com");

      const response = await POST(
        ensureRequest({ branch: "main", target: EnsureTarget.Public })
      );

      expect(response.status).toBe(403);
      expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
    });

    it("still admits the allowlisted host, case-insensitively", async () => {
      vi.stubEnv("PGHOST", "STAGE.rds.amazonaws.com");

      const response = await POST(ensureRequest({ branch: BRANCH }));

      expect(response.status).toBe(200);
      expect(mockRunMigrationPipeline).toHaveBeenCalledOnce();
    });
  });

  it("rejects a body without a branch", async () => {
    const response = await POST(ensureRequest({}));

    expect(response.status).toBe(400);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });

  it("rejects a branch outside the shared character class", async () => {
    const response = await POST(ensureRequest({ branch: "@@@" }));

    expect(response.status).toBe(400);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });

  it("accepts a real branch name carrying a plus", async () => {
    const response = await POST(
      ensureRequest({ branch: "worktree-kerensa+quoted-text-comments-poc" })
    );

    expect(response.status).toBe(200);
    expect(mockRunMigrationPipeline).toHaveBeenCalledOnce();
  });

  it("rejects an empty branch", async () => {
    const response = await POST(ensureRequest({ branch: "" }));

    expect(response.status).toBe(400);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });

  it("migrates the branch's preview schema through the shared pipeline", async () => {
    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(200);
    expect(mockCutMigrateRunsAtDeadline).not.toHaveBeenCalled();
    const expectedSchema = normalizePreviewSchemaName(BRANCH);
    expect(mockRunMigrationPipeline).toHaveBeenCalledOnce();
    const [databaseUrl, schema, branch, overrides] =
      mockRunMigrationPipeline.mock.calls[0];
    expect(schema).toBe(expectedSchema);
    expect(schema.startsWith("preview_")).toBe(true);
    expect(branch).toBe(BRANCH);
    expect(databaseUrl).toBe(`postgresql://minted/${expectedSchema}`);

    expect(await overrides.refreshDatabaseUrl()).toBe(
      `postgresql://minted/${expectedSchema}`
    );

    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { branch: BRANCH, schema: expectedSchema, invalidIndexes: [] },
    });
  });

  it("migrates the `public` schema when the post-deploy hook asks for it", async () => {
    const response = await POST(
      ensureRequest({ branch: "main", target: EnsureTarget.Public })
    );

    expect(response.status).toBe(200);
    const [databaseUrl, schema, branch] =
      mockRunMigrationPipeline.mock.calls[0];
    expect(schema).toBeNull();
    expect(branch).toBe("main");
    expect(databaseUrl).toBe("postgresql://minted/null");
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { branch: "main", schema: null },
    });
  });

  it("still targets the branch preview schema when target is omitted", async () => {
    await POST(ensureRequest({ branch: BRANCH }));

    const [, schema] = mockRunMigrationPipeline.mock.calls[0];
    expect(schema).toBe(normalizePreviewSchemaName(BRANCH));
  });

  it("answers 504 with its own envelope when the migrate outlives the deadline", async () => {
    vi.useFakeTimers();
    try {
      mockRunMigrationPipeline.mockImplementation(() => new Promise(() => {}));

      const pending = POST(ensureRequest({ branch: BRANCH }));
      await vi.advanceTimersByTimeAsync(ENSURE_ROUTE_CEILING_MS);
      const response = await pending;
      const body = await response.json();

      expect(response.status).toBe(504);
      expect(body.error).toContain("STILL RUNNING");
      expect(mockScheduleLogFlush).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cuts the abandoned run's telemetry, for this schema, before flushing", async () => {
    vi.useFakeTimers();
    try {
      mockRunMigrationPipeline.mockImplementation(() => new Promise(() => {}));

      const pending = POST(ensureRequest({ branch: BRANCH }));
      await vi.advanceTimersByTimeAsync(ENSURE_ROUTE_CEILING_MS);
      expect((await pending).status).toBe(504);

      expect(mockCutMigrateRunsAtDeadline).toHaveBeenCalledWith(
        normalizePreviewSchemaName(BRANCH)
      );
      expect(
        mockCutMigrateRunsAtDeadline.mock.invocationCallOrder[0]
      ).toBeLessThan(mockFlushMigrateTelemetry.mock.invocationCallOrder[0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives the migrate every millisecond up to the reserve, and no more", async () => {
    vi.useFakeTimers();
    try {
      mockRunMigrationPipeline.mockImplementation(() => new Promise(() => {}));

      const pending = POST(ensureRequest({ branch: BRANCH }));
      let settled = false;
      pending.then(() => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(
        ENSURE_ROUTE_CEILING_MS - ENSURE_DEADLINE_RESERVE_MS - 1
      );
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("charges the pre-pipeline preamble to the budget, not to the reserve", async () => {
    const preambleMs = 20_000;
    vi.useFakeTimers();
    try {
      mockValidateGitHubOidcToken.mockImplementation(() => {
        vi.setSystemTime(Date.now() + preambleMs);
        return Promise.resolve(null);
      });
      mockRunMigrationPipeline.mockImplementation(() => new Promise(() => {}));

      const pending = POST(ensureRequest({ branch: BRANCH }));
      let settled = false;
      pending.then(() => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(
        ENSURE_ROUTE_CEILING_MS - ENSURE_DEADLINE_RESERVE_MS - preambleMs
      );

      expect(settled).toBe(true);
      expect((await pending).status).toBe(504);
    } finally {
      vi.useRealTimers();
    }
  });

  it("arms a deadline timer and clears it once the run finishes", async () => {
    vi.useFakeTimers();
    try {
      let release: (() => void) | undefined;
      mockRunMigrationPipeline.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ invalidIndexes: [] });
          })
      );

      const pending = POST(ensureRequest({ branch: BRANCH }));
      await vi.waitFor(() => {
        expect(mockRunMigrationPipeline).toHaveBeenCalledTimes(1);
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      release?.();
      const response = await pending;

      expect(response.status).toBe(200);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("joins an in-flight migrate for the same schema instead of starting a second", async () => {
    const logInfo = vi.spyOn(log, "info").mockImplementation(() => {});
    let release: ((value: { invalidIndexes: [] }) => void) | undefined;
    mockRunMigrationPipeline.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );

    const first = POST(ensureRequest({ branch: BRANCH }));
    await vi.waitFor(() => {
      expect(mockRunMigrationPipeline).toHaveBeenCalledTimes(1);
    });

    const second = POST(ensureRequest({ branch: BRANCH }));
    await vi.waitFor(() => {
      expect(logInfo).toHaveBeenCalledWith(
        "[preview-schema-ensure] Joining an in-flight migrate",
        expect.anything()
      );
    });
    release?.({ invalidIndexes: [] });

    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(mockRunMigrationPipeline).toHaveBeenCalledTimes(1);
    logInfo.mockRestore();
  });

  it("leaves the abandoned migrate joinable after answering 504", async () => {
    vi.useFakeTimers();
    const logInfo = vi.spyOn(log, "info").mockImplementation(() => {});
    try {
      mockRunMigrationPipeline.mockImplementation(() => new Promise(() => {}));

      const first = POST(ensureRequest({ branch: BRANCH }));
      await vi.advanceTimersByTimeAsync(ENSURE_ROUTE_CEILING_MS);
      expect((await first).status).toBe(504);

      const second = POST(ensureRequest({ branch: BRANCH }));
      await vi.advanceTimersByTimeAsync(ENSURE_ROUTE_CEILING_MS);
      expect((await second).status).toBe(504);

      expect(logInfo).toHaveBeenCalledWith(
        "[preview-schema-ensure] Joining an in-flight migrate",
        expect.anything()
      );
      expect(mockRunMigrationPipeline).toHaveBeenCalledTimes(1);
    } finally {
      logInfo.mockRestore();
      vi.useRealTimers();
    }
  });

  it("rejects an unknown target instead of silently previewing", async () => {
    const response = await POST(
      ensureRequest({ branch: BRANCH, target: "staging" })
    );

    expect(response.status).toBe(400);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });

  it("prepares the spawn environment before the pipeline runs", async () => {
    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(200);
    expect(mockApplyMigrateRuntimeLayout).toHaveBeenCalledWith(
      RESOLVED_LAYOUT.layout
    );
    expect(
      mockApplyMigrateRuntimeLayout.mock.invocationCallOrder[0]
    ).toBeLessThan(mockRunMigrationPipeline.mock.invocationCallOrder[0]);
  });

  it("exports the CLI entrypoint and its module paths the pipeline spawns with", async () => {
    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(200);
    expect(spawnEnv[PRISMA_CLI_ENTRY_ENV]).toBe(CLI_ENTRY);
    expect(spawnEnv.NODE_PATH).toBe(MODULE_PATHS.join(path.delimiter));
  });

  it("hands the child its config directory without moving its own", async () => {
    const before = process.cwd();

    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(200);
    const [, , , overrides] = mockRunMigrationPipeline.mock.calls[0];
    expect(overrides.prismaCli).toEqual({
      cwd: RESOLVED_LAYOUT.layout.configDir,
    });
    expect(process.cwd()).toBe(before);
    expect(spawnEnv.PRISMA_CLI_CWD).toBeUndefined();
  });

  it("never lets an app-pool DATABASE_URL redirect the migrate", async () => {
    vi.stubEnv(
      "DATABASE_URL",
      "postgresql://app:pw@localhost:5432/closedloop?schema=public"
    );

    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(200);
    const expectedSchema = normalizePreviewSchemaName(BRANCH);
    const [databaseUrl] = mockRunMigrationPipeline.mock.calls[0];
    expect(databaseUrl).toBe(`postgresql://minted/${expectedSchema}`);
    expect(mockCreateSchemaUrlMinter).toHaveBeenCalledOnce();
  });

  it("flushes the ISS-4392 migrate telemetry buffer on every run", async () => {
    await POST(ensureRequest({ branch: BRANCH }));

    expect(mockFlushMigrateTelemetry).toHaveBeenCalledOnce();
  });

  it("flushes the telemetry buffer even when the pipeline fails", async () => {
    mockRunMigrationPipeline.mockRejectedValue(new Error("P1002 lock timeout"));

    await POST(ensureRequest({ branch: BRANCH }));

    expect(mockFlushMigrateTelemetry).toHaveBeenCalledOnce();
  });

  it("refuses to spawn the CLI when the bundle layout is unresolved", async () => {
    mockResolveMigrateRuntimeLayout.mockReturnValue({
      ok: false,
      reason: "Could not locate the bundled Prisma CLI",
      rootsTried: ["/var/task"],
    });

    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(500);
    expect(mockApplyMigrateRuntimeLayout).not.toHaveBeenCalled();
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });

  it("reports database credentials that are not configured", async () => {
    vi.stubEnv("PGDATABASE", undefined);

    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(500);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });

  it("redacts a credential-bearing precondition throw from its envelope", async () => {
    mockCreateSchemaUrlMinter.mockImplementation(() => {
      throw new Error(
        "signer init failed: postgres://vercel_iam:pw-that-must-not-escape@db.internal.example.com:5432/symphony"
      );
    });

    const response = await POST(ensureRequest({ branch: BRANCH }));
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(body).not.toContain("pw-that-must-not-escape");
    expect(body).not.toContain("db.internal.example.com");
    expect(body).toContain("[redacted sensitive value]");
  });

  it("answers in its JSON envelope when a precondition throws", async () => {
    mockCreateSchemaUrlMinter.mockImplementation(() => {
      throw new Error("Invalid RDS signer configuration");
    });

    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Invalid RDS signer configuration"),
    });
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
    expect(mockScheduleLogFlush).not.toHaveBeenCalled();
  });

  it("surfaces a pipeline failure as a 500 naming the schema", async () => {
    mockRunMigrationPipeline.mockRejectedValue(new Error("P1002 lock timeout"));

    const response = await POST(ensureRequest({ branch: BRANCH }));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining(normalizePreviewSchemaName(BRANCH)),
    });
  });

  it("strips credential material out of a pipeline failure body", async () => {
    mockRunMigrationPipeline.mockRejectedValue(
      new Error(
        "prisma migrate resolve --rolled-back 20260101_add failed: " +
          `Error: P1000\nDATABASE_URL=postgresql://vercel_iam:${IAM_PASSWORD}@stage.rds.amazonaws.com:5432/closedloop\n` +
          `PGPASSWORD=${IAM_PASSWORD}`
      )
    );

    const response = await POST(ensureRequest({ branch: BRANCH }));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).not.toContain(IAM_PASSWORD);
    expect(body.error).not.toContain("stage.rds.amazonaws.com");
    expect(body.error).toContain("20260101_add");
    expect(body.error).toContain(normalizePreviewSchemaName(BRANCH));
  });

  it("leaves a failure body with nothing sensitive in it untouched", async () => {
    const plainFailure =
      "P3009 migrate found failed migrations in the target database";
    mockRunMigrationPipeline.mockRejectedValue(new Error(plainFailure));

    const response = await POST(ensureRequest({ branch: BRANCH }));
    const body = await response.json();

    expect(body.error).toContain(plainFailure);
    expect(body.error).not.toContain("redacted");
  });

  const PIPELINE_FAILED_LOG =
    "[preview-schema-ensure] Migration pipeline failed";
  const STAGE_ENDPOINT_HOST =
    "stage-db.cluster-c9v1.us-east-1.rds.amazonaws.com";

  function migrateDeployFailure(stderr: string): Error {
    const error = new Error(
      "prisma migrate deploy failed with exit code 1"
    ) as Error & { stderr: string; stdout: string };
    error.stderr = stderr;
    error.stdout = "";
    return error;
  }

  it("surfaces the CLI's stderr, not just the exit code", async () => {
    mockRunMigrationPipeline.mockRejectedValue(
      migrateDeployFailure(
        "Error: P3009\n\nmigrate found failed migrations in the target database.\nMigration name: 20260101000000_add_widget\n"
      )
    );
    const logError = vi.spyOn(log, "error").mockImplementation(() => {});

    const response = await POST(ensureRequest({ branch: BRANCH }));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toContain("P3009");
    expect(body.error).toContain("20260101000000_add_widget");
    expect(logError).toHaveBeenCalledWith(
      PIPELINE_FAILED_LOG,
      expect.objectContaining({
        cliOutput: expect.stringContaining("20260101000000_add_widget"),
      })
    );
  });

  it("logs a failed clone's cause and its error code (ISS-11867)", async () => {
    const cause = Object.assign(
      new Error("function iss11212_github_thread_anchor(text) does not exist"),
      { code: "42883" }
    );
    mockRunMigrationPipeline.mockRejectedValue(
      new CloneFailedError(normalizePreviewSchemaName(BRANCH), cause)
    );
    const logError = vi.spyOn(log, "error").mockImplementation(() => {});

    const response = await POST(ensureRequest({ branch: BRANCH }));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toContain(cause.message);
    expect(logError).toHaveBeenCalledWith(
      PIPELINE_FAILED_LOG,
      expect.objectContaining({
        cloneErrorCode: "42883",
        error: expect.stringContaining(cause.message),
      })
    );
  });

  it("logs no clone error code for a failure that is not a clone's", async () => {
    mockRunMigrationPipeline.mockRejectedValue(
      Object.assign(new Error("relation does not exist"), { code: "42P01" })
    );
    const logError = vi.spyOn(log, "error").mockImplementation(() => {});

    await POST(ensureRequest({ branch: BRANCH }));

    const loggedPayload = logError.mock.calls.find(
      ([message]) => message === PIPELINE_FAILED_LOG
    )?.[1];
    expect(loggedPayload).toBeDefined();
    expect(loggedPayload).not.toHaveProperty("cloneErrorCode");
  });

  it("redacts credential material carried on the CLI's stderr", async () => {
    mockRunMigrationPipeline.mockRejectedValue(
      migrateDeployFailure(
        "Error: P1000 Authentication failed\n" +
          `datasource: postgresql://vercel_iam:${IAM_PASSWORD}@stage.rds.amazonaws.com:5432/closedloop\n` +
          `PGPASSWORD=${IAM_PASSWORD}\n` +
          "Migration name: 20260101000000_add_widget\n"
      )
    );
    const logError = vi.spyOn(log, "error").mockImplementation(() => {});

    const response = await POST(ensureRequest({ branch: BRANCH }));
    const body = await response.json();

    expect(body.error).not.toContain(IAM_PASSWORD);
    expect(body.error).not.toContain("stage.rds.amazonaws.com");
    expect(body.error).toContain("P1000");
    expect(body.error).toContain("20260101000000_add_widget");

    const loggedPayload = logError.mock.calls.find(
      ([message]) => message === PIPELINE_FAILED_LOG
    )?.[1] as { cliOutput?: string };
    expect(loggedPayload.cliOutput).toBeDefined();
    expect(loggedPayload.cliOutput).not.toContain(IAM_PASSWORD);
    expect(loggedPayload.cliOutput).toContain("P1000");
  });

  it("keeps the bare P1001 endpoint out of the 500 body", async () => {
    mockRunMigrationPipeline.mockRejectedValue(
      migrateDeployFailure(
        `Error: P1001: Can't reach database server at ${STAGE_ENDPOINT_HOST}:5432`
      )
    );

    const response = await POST(ensureRequest({ branch: BRANCH }));
    const body = await response.json();

    expect(body.error).not.toContain(STAGE_ENDPOINT_HOST);
    expect(body.error).toContain("P1001");
  });

  it("accepts a branch at the shared name bound and rejects one past it", async () => {
    const atBound = "a".repeat(BRANCH_NAME_MAX_LENGTH);

    expect((await POST(ensureRequest({ branch: atBound }))).status).toBe(200);

    mockRunMigrationPipeline.mockClear();
    const rejected = await POST(
      ensureRequest({ branch: "a".repeat(BRANCH_NAME_MAX_LENGTH + 1) })
    );

    expect(rejected.status).toBe(400);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });

  it("accepts a body at the request cap and refuses one past it", async () => {
    const atCap = bodyOfBytes(
      { branch: BRANCH },
      PREVIEW_SCHEMA_REQUEST_MAX_BYTES
    );
    expect(JSON.stringify(atCap).length).toBe(PREVIEW_SCHEMA_REQUEST_MAX_BYTES);

    expect((await POST(ensureRequest(atCap))).status).toBe(200);

    mockRunMigrationPipeline.mockClear();
    const refused = await POST(
      ensureRequest(
        bodyOfBytes({ branch: BRANCH }, PREVIEW_SCHEMA_REQUEST_MAX_BYTES + 1)
      )
    );

    expect(refused.status).toBe(413);
    expect(mockRunMigrationPipeline).not.toHaveBeenCalled();
  });
});
