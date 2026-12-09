import { recoverMigrateDeployFailure } from "@repo/database/scripts/migrate-deploy-recovery";
import {
  MIGRATION_SERIALIZE_LOCK_BUDGET_MS,
  type MigrationLockClient,
  STATEMENT_TIMEOUT_SQLSTATE,
  withMigrationSerializeLock,
} from "@repo/database/scripts/migration-lock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockRunMigrationPipeline,
  mockResolveMigrateRuntimeLayout,
  mockCreateSchemaUrlMinter,
  mockValidateGitHubOidcToken,
} = vi.hoisted(() => ({
  mockRunMigrationPipeline: vi.fn(),
  mockResolveMigrateRuntimeLayout: vi.fn(),
  mockCreateSchemaUrlMinter: vi.fn(),
  mockValidateGitHubOidcToken: vi.fn(),
}));

vi.mock("@/lib/auth/github-oidc-auth", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/auth/github-oidc-auth")
  >("@/lib/auth/github-oidc-auth");
  return { ...actual, validateGitHubOidcToken: mockValidateGitHubOidcToken };
});

vi.mock("@repo/database/scripts/migrate-telemetry", () => ({
  flushMigrateTelemetry: vi.fn(() => Promise.resolve()),
  cutMigrateRunsAtDeadline: vi.fn(() => 0),
}));

vi.mock("@repo/database/scripts/migration-pipeline", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/database/scripts/migration-pipeline")
  >("@repo/database/scripts/migration-pipeline");
  return { ...actual, runMigrationPipeline: mockRunMigrationPipeline };
});

vi.mock("@/app/preview-schemas/ensure/prisma-runtime-layout", () => ({
  resolveMigrateRuntimeLayout: mockResolveMigrateRuntimeLayout,
  applyMigrateRuntimeLayout: vi.fn(),
}));

vi.mock("@repo/database/scripts/iam-database-url", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/database/scripts/iam-database-url")
  >("@repo/database/scripts/iam-database-url");
  return { ...actual, createSchemaUrlMinter: mockCreateSchemaUrlMinter };
});

import {
  ensureRequest,
  PROBE_BRANCH,
} from "@/__tests__/support/preview-schemas/request-bodies";
import {
  ENSURE_DEADLINE_RESERVE_MS,
  ENSURE_PUBLIC_MIGRATE_ALLOWANCE_MS,
  ENSURE_ROUTE_CEILING_MS,
  EnsureTarget,
} from "@/app/preview-schemas/ensure/constants";
import { POST } from "@/app/preview-schemas/ensure/route";
import { resetInFlightPipelinesForTests } from "@/app/preview-schemas/ensure/service";

const LAYOUT = {
  ok: true as const,
  layout: {
    root: "/var/task",
    configDir: "/var/task/packages/database/prisma-runtime",
    cliEntry: "/var/task/node_modules/prisma/build/index.js",
    schemaEngineBinary: "/var/task/engines/schema-engine-linux",
    modulePaths: ["/var/task/node_modules"],
  },
};

const P1002_STDERR = [
  "Error: P1002",
  "The database server was reached but timed out.",
  "Context: Timed out trying to acquire a postgres advisory lock (SELECT pg_advisory_lock(72707369)). Timeout: 10000ms.",
].join("\n");

const ROLLED_BACK_MIGRATION = "20260930120000_add_widget_index";

const P3018_STDERR = [
  "Error: P3018",
  "A migration failed to apply. New migrations cannot be applied before the error is recovered from.",
  `Migration name: ${ROLLED_BACK_MIGRATION}`,
  "Database error code: 23505",
].join("\n");

function deployError(stderr: string): Error {
  return Object.assign(
    new Error("prisma migrate deploy failed with exit code 1"),
    { stderr, stdout: "" }
  );
}

type GateClient = { client: MigrationLockClient; gateBudgets: unknown[] };

function busyGateClient(): GateClient {
  const gateBudgets: unknown[] = [];
  const client: MigrationLockClient = {
    connect: () => Promise.resolve(),
    end: () => Promise.resolve(),
    query: (text: string, values?: unknown[]) => {
      if (text.includes("set_config")) {
        gateBudgets.push(values?.[0]);
      }
      if (text.includes("pg_advisory_lock(")) {
        return Promise.reject(
          Object.assign(
            new Error("canceling statement due to statement timeout"),
            { code: STATEMENT_TIMEOUT_SQLSTATE }
          )
        );
      }
      return Promise.resolve({ rows: [] });
    },
  };
  return { client, gateBudgets };
}

function unreachableGateClient(): GateClient {
  const gate = busyGateClient();
  return {
    gateBudgets: gate.gateBudgets,
    client: {
      ...gate.client,
      connect: () =>
        Promise.reject(
          Object.assign(new Error("connect ECONNREFUSED"), {
            code: "ECONNREFUSED",
          })
        ),
    },
  };
}

function freeGateClient(): GateClient {
  const gate = busyGateClient();
  return {
    gateBudgets: gate.gateBudgets,
    client: {
      ...gate.client,
      query: (text: string, values?: unknown[]) =>
        text.includes("pg_advisory_lock(")
          ? Promise.resolve({ rows: [] })
          : gate.client.query(text, values),
    },
  };
}

function pipelineThroughGate(gate: GateClient, ran: { migrated: boolean }) {
  return async (
    _databaseUrl: string,
    _schema: string | null,
    _branch: string,
    overrides: {
      withMigrationSerializeLock?: typeof withMigrationSerializeLock;
    }
  ) => {
    const serialize =
      overrides.withMigrationSerializeLock ?? withMigrationSerializeLock;
    await serialize(
      {
        databaseUrl: "postgresql://stage/app",
        createClient: () => gate.client,
        logger: { log: () => undefined },
      },
      () => {
        ran.migrated = true;
        return Promise.resolve(false);
      }
    );
    return { invalidIndexes: [] };
  };
}

describe("ensure route under migration-lock contention", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockValidateGitHubOidcToken.mockResolvedValue(null);
    mockResolveMigrateRuntimeLayout.mockReturnValue(LAYOUT);
    mockCreateSchemaUrlMinter.mockReturnValue((schema: string | null) =>
      Promise.resolve(`postgresql://minted/${schema}`)
    );
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("AWS_ROLE_ARN", "arn:aws:iam::1:role/vercel");
    vi.stubEnv("AWS_REGION", "us-east-1");
    vi.stubEnv("PGHOST", "stage.rds.amazonaws.com");
    vi.stubEnv("STAGE_PGHOST", "stage.rds.amazonaws.com");
    vi.stubEnv("PGUSER", "vercel_iam");
    vi.stubEnv("PGDATABASE", "closedloop");
  });

  afterEach(() => {
    vi.useRealTimers();
    resetInFlightPipelinesForTests();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("answers 503 for a busy gate on `public` and never runs the migrate", async () => {
    const gate = busyGateClient();
    const ran = { migrated: false };
    mockRunMigrationPipeline.mockImplementation(pipelineThroughGate(gate, ran));

    const response = await POST(
      ensureRequest({ branch: "green", target: EnsureTarget.Public })
    );
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(ran.migrated).toBe(false);
    expect(body.error).toContain("nothing was applied");
    expect(gate.gateBudgets).toEqual([
      String(
        ENSURE_ROUTE_CEILING_MS -
          ENSURE_DEADLINE_RESERVE_MS -
          ENSURE_PUBLIC_MIGRATE_ALLOWANCE_MS
      ),
    ]);
  });

  it("fails open, not closed, when the gate cannot connect: broken is not busy", async () => {
    const gate = unreachableGateClient();
    const ran = { migrated: false };
    mockRunMigrationPipeline.mockImplementation(pipelineThroughGate(gate, ran));

    const response = await POST(
      ensureRequest({ branch: "green", target: EnsureTarget.Public })
    );

    expect(response.status).toBe(200);
    expect(ran.migrated).toBe(true);
  });

  it("still migrates `public` when its gate is free", async () => {
    const gate = freeGateClient();
    const ran = { migrated: false };
    mockRunMigrationPipeline.mockImplementation(pipelineThroughGate(gate, ran));

    const response = await POST(
      ensureRequest({ branch: "green", target: EnsureTarget.Public })
    );

    expect(response.status).toBe(200);
    expect(ran.migrated).toBe(true);
  });

  it("leaves a preview's gate as it was: default budget, fail-open", async () => {
    const gate = busyGateClient();
    const ran = { migrated: false };
    mockRunMigrationPipeline.mockImplementation(pipelineThroughGate(gate, ran));

    const response = await POST(ensureRequest({ branch: PROBE_BRANCH }));

    expect(response.status).toBe(200);
    expect(ran.migrated).toBe(true);
    expect(gate.gateBudgets).toEqual([
      String(MIGRATION_SERIALIZE_LOCK_BUDGET_MS),
    ]);
  });

  it("answers 503, not a migration failure, when Prisma's advisory lock times out (P1002)", async () => {
    mockRunMigrationPipeline.mockRejectedValue(
      Object.assign(
        new Error("prisma migrate deploy failed with exit code 1"),
        { stderr: P1002_STDERR, stdout: "" }
      )
    );

    const response = await POST(
      ensureRequest({ branch: "green", target: EnsureTarget.Public })
    );
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.error).toContain("nothing was applied");
    expect(body.error).toContain("P1002");
  });

  it("answers 500 with the rolled-back migration when the recovery's retry hits P1002", async () => {
    mockRunMigrationPipeline.mockImplementation(() =>
      recoverMigrateDeployFailure(
        {
          databaseUrl: "postgresql://stage/app",
          schema: null,
          branch: "green",
          error: deployError(P3018_STDERR),
        },
        {
          runMigrateDeploy: () => Promise.reject(deployError(P1002_STDERR)),
          resolveFailedMigration: () => Promise.resolve(),
          resetSchema: () => Promise.resolve(),
          upsertSchemaRegistry: () => Promise.resolve(),
        }
      )
    );

    const response = await POST(
      ensureRequest({ branch: "green", target: EnsureTarget.Public })
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).not.toContain("nothing was applied");
    expect(body.error).toContain(ROLLED_BACK_MIGRATION);
    expect(body.error).toContain("P3018");
    expect(body.error).toContain("P1002");
  });

  it("tells a cut `public` run that its gate fails closed, and a cut preview not to retry", async () => {
    mockRunMigrationPipeline.mockImplementation(() => new Promise(() => {}));

    const publicPending = POST(
      ensureRequest({ branch: "green", target: EnsureTarget.Public })
    );
    const previewPending = POST(ensureRequest({ branch: PROBE_BRANCH }));
    await vi.advanceTimersByTimeAsync(ENSURE_ROUTE_CEILING_MS);
    const publicResponse = await publicPending;
    const previewResponse = await previewPending;
    const publicBody = await publicResponse.json();
    const previewBody = await previewResponse.json();

    expect(publicResponse.status).toBe(504);
    expect(publicBody.error).toContain("fails closed");
    expect(publicBody.error).not.toContain("do not retry");
    expect(previewResponse.status).toBe(504);
    expect(previewBody.error).toContain("do not retry");
    expect(previewBody.error).not.toContain("fails closed");
  });
});
