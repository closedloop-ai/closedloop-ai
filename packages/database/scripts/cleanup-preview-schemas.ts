import { Signer } from "@aws-sdk/rds-signer";
import { normalizePreviewSchemaName } from "../schema-utils";
import {
  buildSummary,
  type CounterBucket,
  categorizeSchema,
  computeExitCode,
  deriveBranchSchemaName,
  getBranchModeCounterBucket,
  makeCounters,
  parseCliArgs,
  validateHost,
} from "./cleanup-preview-schemas-lib";
import { createSslClient, quoteIdentifier } from "./db-utils";

const {
  AWS_REGION,
  PGHOST,
  STAGE_PGHOST,
  PGUSER,
  PGDATABASE,
  PGPORT = "5432",
  PGPASSWORD,
  PREVIEW_SCHEMA_TTL_DAYS = "7",
  AWS_ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY,
  AWS_SESSION_TOKEN,
} = process.env;

let cliArgs: ReturnType<typeof parseCliArgs>;
try {
  cliArgs = parseCliArgs(process.argv.slice(2));
} catch (err) {
  console.error(`CLI error: ${(err as Error).message}`);
  process.exit(1);
}

const { dryRun, branch, mode } = cliArgs;

if (mode === "pr-close" && !branch) {
  console.error("pr-close mode requires --branch <name>");
  process.exit(1);
}

if (!(PGHOST && PGUSER && PGDATABASE)) {
  console.error("Missing required env vars: PGHOST, PGUSER, PGDATABASE");
  process.exit(1);
}

const ttlDays = Number(PREVIEW_SCHEMA_TTL_DAYS);
if (!Number.isFinite(ttlDays) || ttlDays <= 0) {
  console.error("PREVIEW_SCHEMA_TTL_DAYS must be a positive number");
  process.exit(1);
}

const hostError = validateHost({ pgHost: PGHOST, stagePgHost: STAGE_PGHOST });
if (hostError !== null) {
  console.error(`Host validation failed: ${hostError}`);
  process.exit(1);
}

async function buildDatabaseUrl(): Promise<string> {
  if (PGPASSWORD) {
    return `postgresql://${PGUSER}:${encodeURIComponent(PGPASSWORD)}@${PGHOST}:${PGPORT}/${PGDATABASE}?sslmode=require`;
  }

  if (!(AWS_REGION && AWS_ACCESS_KEY_ID && AWS_SECRET_ACCESS_KEY)) {
    throw new Error(
      "No PGPASSWORD set and AWS credentials are incomplete (need AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)"
    );
  }

  const signer = new Signer({
    hostname: PGHOST!,
    port: Number(PGPORT),
    username: PGUSER!,
    region: AWS_REGION,
    credentials: {
      accessKeyId: AWS_ACCESS_KEY_ID,
      secretAccessKey: AWS_SECRET_ACCESS_KEY,
      sessionToken: AWS_SESSION_TOKEN,
    },
  });

  const token = await signer.getAuthToken();
  return `postgresql://${PGUSER}:${encodeURIComponent(token)}@${PGHOST}:${PGPORT}/${PGDATABASE}?sslmode=require`;
}

type SchemaDecision = {
  schemaName: string;
  category: "active" | "stale" | "orphaned";
};

async function readRegistryRow(
  client: ReturnType<typeof createSslClient>,
  schemaName: string
): Promise<{
  registryRow: { lastSeenAt: Date } | null;
  registryTableMissing: boolean;
}> {
  try {
    const { rows } = await client.query<{ last_seen_at: string }>(
      `SELECT last_seen_at
       FROM public.preview_schemas
       WHERE schema_name = $1
       ORDER BY last_seen_at DESC
       LIMIT 1`,
      [schemaName]
    );

    if (rows.length === 0) {
      return { registryRow: null, registryTableMissing: false };
    }

    return {
      registryRow: { lastSeenAt: new Date(rows[0].last_seen_at) },
      registryTableMissing: false,
    };
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") {
      return { registryRow: null, registryTableMissing: true };
    }
    throw err;
  }
}

async function runBranchMode(
  client: ReturnType<typeof createSslClient>,
  counters: ReturnType<typeof makeCounters>,
  branchName: string,
  bucket: CounterBucket
): Promise<void> {
  const schemaName = deriveBranchSchemaName(
    branchName,
    normalizePreviewSchemaName
  );
  console.log(
    `Branch mode: targeting schema ${schemaName} (branch: ${branchName})`
  );

  if (dryRun) {
    console.log(`[dry-run] Would drop schema: ${schemaName}`);
    counters[bucket].kept += 1;
    return;
  }

  const quoted = quoteIdentifier(schemaName);
  try {
    await client.query(`DROP SCHEMA IF EXISTS ${quoted} CASCADE`);
    console.log(`Dropped schema: ${schemaName}`);
    counters[bucket].dropped += 1;
  } catch (err) {
    console.error(
      `Failed to drop schema ${schemaName}: ${(err as Error).message}`
    );
    counters[bucket].errored += 1;
  }
}

async function dropSchemas(
  client: ReturnType<typeof createSslClient>,
  schemaNames: string[],
  label: string,
  bucket: { dropped: number; errored: number }
): Promise<void> {
  for (const schemaName of schemaNames) {
    const quoted = quoteIdentifier(schemaName);
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${quoted} CASCADE`);
      console.log(`Dropped ${label} schema: ${schemaName}`);
      bucket.dropped += 1;
    } catch (err) {
      console.error(
        `Failed to drop ${label} schema ${schemaName}: ${(err as Error).message}`
      );
      bucket.errored += 1;
    }
  }
}

async function categorizeAllSchemas(
  client: ReturnType<typeof createSslClient>,
  schemaRows: { schema_name: string }[],
  now: Date,
  counters: ReturnType<typeof makeCounters>
): Promise<SchemaDecision[]> {
  const decisions: SchemaDecision[] = [];

  for (const { schema_name: schemaName } of schemaRows) {
    let registryRow: { lastSeenAt: Date } | null;
    let registryTableMissing: boolean;
    try {
      ({ registryRow, registryTableMissing } = await readRegistryRow(
        client,
        schemaName
      ));
    } catch (err) {
      console.warn(
        `Warning: skipping ${schemaName}: could not read registry: ${(err as Error).message}`
      );
      counters.registryReadErrored += 1;
      continue;
    }

    const category = categorizeSchema({
      schemaName,
      registryRow,
      registryTableMissing,
      ttlDays,
      now,
    });

    decisions.push({ schemaName, category });
  }

  return decisions;
}

async function main(): Promise<void> {
  const databaseUrl = await buildDatabaseUrl();
  const client = createSslClient(databaseUrl);
  await client.connect();

  const counters = makeCounters();
  const now = new Date();

  try {
    if (branch === null) {
      const { rows: schemaRows } = await client.query<{ schema_name: string }>(
        `SELECT schema_name
         FROM information_schema.schemata
         WHERE schema_name LIKE 'preview_%'
         ORDER BY schema_name`
      );

      if (schemaRows.length === 0) {
        console.log("No preview schemas found.");
      } else {
        console.log(
          `Found ${schemaRows.length} preview schema(s). mode=${mode}`
        );

        const decisions = await categorizeAllSchemas(
          client,
          schemaRows,
          now,
          counters
        );

        const staleSchemas = decisions
          .filter((d) => d.category === "stale")
          .map((d) => d.schemaName);
        const orphanedSchemas = decisions
          .filter((d) => d.category === "orphaned")
          .map((d) => d.schemaName);
        const activeSchemas = decisions
          .filter((d) => d.category === "active")
          .map((d) => d.schemaName);

        console.log(
          `Categorized: ${staleSchemas.length} stale (ttl-expired), ${orphanedSchemas.length} orphaned, ${activeSchemas.length} active`
        );

        if (dryRun) {
          const staleSample = staleSchemas.slice(0, 5).join(", ") || "(none)";
          const orphanSample =
            orphanedSchemas.slice(0, 5).join(", ") || "(none)";

          console.log(
            `[dry-run] Would drop ${staleSchemas.length} ttl-expired schema(s). Sample: ${staleSample}`
          );
          console.log(
            `[dry-run] Would drop ${orphanedSchemas.length} orphan schema(s). Sample: ${orphanSample}`
          );
          console.log(
            `[dry-run] Kept ${activeSchemas.length} active schema(s).`
          );

          counters["ttl-expired"].kept = staleSchemas.length;
          counters.orphan.kept = orphanedSchemas.length;
        } else {
          await dropSchemas(
            client,
            staleSchemas,
            "stale",
            counters["ttl-expired"]
          );
          await dropSchemas(
            client,
            orphanedSchemas,
            "orphaned",
            counters.orphan
          );
        }
      }
    } else {
      await runBranchMode(
        client,
        counters,
        branch,
        getBranchModeCounterBucket(mode)
      );
    }
  } finally {
    await client.end();
  }

  const summary = buildSummary(counters);
  console.log(summary);
  process.exit(computeExitCode(counters));
}

main().catch((err) => {
  console.error(`Unexpected error: ${(err as Error).message}`);
  process.exit(1);
});
