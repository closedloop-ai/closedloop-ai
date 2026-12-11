import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isLocalhostUrl, resolveSslOption } from "../../../db-utils";
import {
  buildPreviewSeedInvocation,
  PREVIEW_SEED_MAX_BUFFER_BYTES,
} from "../../../preview-seed";
import { SeedGuardFailureReason } from "../../cli";
import {
  resolveSeedRunPlan,
  SeedProfileName,
  type SeedProfileTargets,
} from "../../profiles";
import { baselineOrg, baselineUser } from "../fixtures/baseline-org";
import { countProfileModels } from "../fixtures/count-profile-models";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../fixtures/ephemeral-db";

const DATABASE_URL_SET = Boolean(process.env.DATABASE_URL);

const ROW_COUNT_SUMMARY_PATTERN = /\[seed\] Total rows seeded per model:/;

const LOCAL_LATENCY_MS = 120_000;
const SMOKE_FLOW_TIMEOUT_MS = LOCAL_LATENCY_MS * 3 + 60_000;
const INVALID_PROFILE = "definitely-not-a-seed-profile";
const UNREACHABLE_DATABASE_URL =
  "postgresql://postgres:password@127.0.0.1:1/closedloop_ai";

function findWorkspaceRoot(start: string, markerFiles: string[]): string {
  let dir = start;
  while (true) {
    if (markerFiles.some((m) => fs.existsSync(path.join(dir, m)))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Could not locate workspace root from ${start}: no ancestor contains any of ${markerFiles.join(", ")}`
      );
    }
    dir = parent;
  }
}

const __filename = fileURLToPath(import.meta.url);
const MONOREPO_ROOT = findWorkspaceRoot(path.dirname(__filename), [
  "pnpm-workspace.yaml",
  "turbo.json",
]);
const DATABASE_PACKAGE_DIR = path.resolve(MONOREPO_ROOT, "packages/database");

type SeedCommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

function runSeedCommand(
  args: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env
): SeedCommandResult {
  let stdout = "";
  let stderr = "";
  let exitCode: number | null = null;

  try {
    const command = ["pnpm seed", ...args].join(" ");
    stdout = execSync(command, {
      cwd: DATABASE_PACKAGE_DIR,
      env: { ...env },
      timeout: LOCAL_LATENCY_MS,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    exitCode = 0;
  } catch (err: unknown) {
    const spawnError = err as {
      status?: number;
      stdout?: string;
      stderr?: string;
    };
    exitCode = spawnError.status ?? 1;
    stdout = spawnError.stdout ?? "";
    stderr = spawnError.stderr ?? "";
  }

  return { stdout, stderr, exitCode };
}

function getPrivateBaselineOutputLeaks(output: string): string[] {
  return [
    baselineOrg.name,
    baselineOrg.slug,
    baselineUser.email,
    "postgres:password",
  ].filter((value) => output.includes(value));
}

function getCountsOutOfRange(
  counts: SeedProfileTargets,
  profile: SeedProfileName
): string[] {
  const plan = resolveSeedRunPlan({ profile });
  const failures: string[] = [];
  for (const key of Object.keys(plan.targets) as Array<
    keyof SeedProfileTargets
  >) {
    const count = counts[key];
    const range = plan.targetRanges[key];
    if (count < range.min || count > range.max) {
      failures.push(
        `${key} count ${count} should be within ${range.min}-${range.max}`
      );
    }
  }
  return failures;
}

describe.skipIf(!DATABASE_URL_SET)(
  "pnpm seed — end-to-end smoke (TS-I.15)",
  () => {
    let ctx: EphemeralDbContext;

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
    });

    afterAll(async () => {
      if (ctx) {
        await teardownEphemeralDb(ctx);
      }
    });

    it(
      "runs default twice without growth, then isolates a minimal smoke run (AC-001, AC-016, AC-017)",
      async () => {
        const first = runSeedCommand();

        expect(
          first.exitCode,
          `pnpm seed exited with code ${first.exitCode}.\nstdout:\n${first.stdout}\nstderr:\n${first.stderr}`
        ).toBe(0);

        expect(
          ROW_COUNT_SUMMARY_PATTERN.test(first.stdout),
          `Expected stdout to contain row-count summary matching ${ROW_COUNT_SUMMARY_PATTERN}.\nActual stdout:\n${first.stdout}`
        ).toBe(true);
        expect(
          getPrivateBaselineOutputLeaks(first.stdout + first.stderr)
        ).toEqual([]);

        const countsBeforeRerun = await countProfileModels(ctx);
        const second = runSeedCommand();
        expect(
          second.exitCode,
          `pnpm seed rerun exited with code ${second.exitCode}.\nstdout:\n${second.stdout}\nstderr:\n${second.stderr}`
        ).toBe(0);
        expect(await countProfileModels(ctx)).toEqual(countsBeforeRerun);

        await teardownEphemeralDb(ctx);
        ctx = await setupEphemeralDb();

        const minimal = runSeedCommand([
          "--",
          "--profile",
          SeedProfileName.Minimal,
        ]);
        expect(
          minimal.exitCode,
          `pnpm seed -- --profile minimal exited with code ${minimal.exitCode}.\nstdout:\n${minimal.stdout}\nstderr:\n${minimal.stderr}`
        ).toBe(0);
        expect(
          getPrivateBaselineOutputLeaks(minimal.stdout + minimal.stderr)
        ).toEqual([]);
        expect(
          getCountsOutOfRange(
            await countProfileModels(ctx),
            SeedProfileName.Minimal
          )
        ).toEqual([]);
      },
      SMOKE_FLOW_TIMEOUT_MS
    );
  }
);

describe("pnpm seed — pre-DB CLI guards", () => {
  it("rejects an invalid profile before DB access and keeps diagnostics private", () => {
    const result = runSeedCommand(["--", "--profile", INVALID_PROFILE], {
      ...process.env,
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PGHOST: "",
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(SeedGuardFailureReason.InvalidProfile);
    expect(result.stdout + result.stderr).not.toContain(
      "Initializing PrismaClient"
    );
    expect(result.stdout + result.stderr).not.toContain("ECONNREFUSED");
    expect(
      getPrivateBaselineOutputLeaks(result.stdout + result.stderr)
    ).toEqual([]);
  });
});

const PREVIEW_SEED_SCHEMA = "preview_fea1715_ac005";

function makeAdminClient(): pg.Client {
  const url = new URL(process.env.DATABASE_URL as string);
  const sslmode = url.searchParams.get("sslmode");
  url.searchParams.delete("sslmode");
  url.searchParams.delete("schema");
  const ssl = resolveSslOption({
    isLocalhost: isLocalhostUrl(url),
    sslmode,
    allowInsecure: process.env.ALLOW_INSECURE_SSL === "1",
  });
  return new pg.Client({ connectionString: url.toString(), ssl });
}

async function countIn(
  client: pg.Client,
  schema: string,
  table: string,
  whereSql = "",
  params: unknown[] = []
): Promise<number> {
  const { rows } = await client.query(
    `SELECT count(*)::int AS c FROM "${schema}"."${table}" ${whereSql}`,
    params
  );
  return rows[0].c as number;
}

describe.skipIf(!DATABASE_URL_SET)(
  "preview-schema seed via the real subprocess (AC-005, FEA-1715)",
  () => {
    let admin: pg.Client;

    beforeAll(async () => {
      admin = makeAdminClient();
      await admin.connect();
      await admin.query(
        `DROP SCHEMA IF EXISTS "${PREVIEW_SEED_SCHEMA}" CASCADE`
      );
      await admin.query(`CREATE SCHEMA "${PREVIEW_SEED_SCHEMA}"`);
      const migrateUrl = new URL(process.env.DATABASE_URL as string);
      migrateUrl.searchParams.set("schema", PREVIEW_SEED_SCHEMA);
      execSync("pnpm exec prisma migrate deploy", {
        cwd: DATABASE_PACKAGE_DIR,
        env: { ...process.env, DATABASE_URL: migrateUrl.toString() },
        encoding: "utf-8",
        stdio: "pipe",
        timeout: LOCAL_LATENCY_MS,
      });
    }, LOCAL_LATENCY_MS + 30_000);

    afterAll(async () => {
      if (admin) {
        try {
          await admin.query(
            `DROP SCHEMA IF EXISTS "${PREVIEW_SEED_SCHEMA}" CASCADE`
          );
        } finally {
          await admin.end();
        }
      }
    });

    it(
      "runs ci-preview --bootstrap-user into the preview schema and populates it (AC-005)",
      async () => {
        const sanitizedEnv: NodeJS.ProcessEnv = { ...process.env };
        sanitizedEnv.SEED_SANDBOX_CLERK_ORG_ID = undefined;
        sanitizedEnv.SEED_SANDBOX_CLERK_USER_ID = undefined;

        const invocation = buildPreviewSeedInvocation(
          process.env.DATABASE_URL as string,
          PREVIEW_SEED_SCHEMA,
          sanitizedEnv,
          LOCAL_LATENCY_MS
        );
        const result = spawnSync(invocation.command, invocation.args, {
          cwd: MONOREPO_ROOT,
          env: invocation.env,
          encoding: "utf-8",
          timeout: invocation.timeoutMs,
          maxBuffer: PREVIEW_SEED_MAX_BUFFER_BYTES,
          stdio: ["ignore", "pipe", "pipe"],
        });

        expect(
          result.status,
          `seed exited ${result.status}.\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
        ).toBe(0);

        expect(
          await countIn(
            admin,
            PREVIEW_SEED_SCHEMA,
            "organizations",
            "WHERE clerk_id = $1",
            ["seed_preview_org_synthetic"]
          )
        ).toBe(1);
        expect(
          await countIn(
            admin,
            PREVIEW_SEED_SCHEMA,
            "users",
            "WHERE clerk_id = $1",
            ["seed_preview_user_synthetic"]
          )
        ).toBe(1);

        expect(
          await countIn(admin, PREVIEW_SEED_SCHEMA, "projects")
        ).toBeGreaterThan(0);
        expect(
          await countIn(admin, PREVIEW_SEED_SCHEMA, "artifacts")
        ).toBeGreaterThan(0);
      },
      LOCAL_LATENCY_MS + 30_000
    );
  }
);
