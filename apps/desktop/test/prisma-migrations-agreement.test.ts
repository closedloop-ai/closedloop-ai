import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp as mkdtempAsync, rm as rmAsync } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, test } from "vitest";
import {
  compareMigrationDirNames,
  describeNewMigrationDirNameRule,
  findMigrationDirNameViolations,
  lastContiguousMigrationDirName,
} from "../scripts/migration-order.mjs";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { ModelPricingSource } from "../src/main/model-pricing/model-pricing-fixture.js";
import {
  snapshotSchema,
  withoutPslInexpressibleArtifacts,
} from "./helpers/schema-snapshot.js";

const execFileAsync = promisify(execFile);
const APP_DIR = path.join(import.meta.dirname, "..");
const MIGRATIONS_DIR = path.join(APP_DIR, "prisma", "migrations");
const PRISMA_BIN = path.join(APP_DIR, "node_modules", ".bin", "prisma");
const LARGE_CACHE_READ_TOKENS = 2_192_635_647;

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(
    tempDirs.map((dir) => rmAsync(dir, { recursive: true, force: true }))
  );
});

type SqliteDb = Awaited<ReturnType<typeof openMigrationDatabase>>["db"];

async function openShadowDb(): Promise<SqliteDb> {
  const dir = await mkdtempAsync(path.join(os.tmpdir(), "migrations-agree-"));
  tempDirs.push(dir);
  const { db } = await openMigrationDatabase(path.join(dir, "shadow.sqlite"));
  return db;
}

function readMigrationDirNames(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(compareMigrationDirNames);
}

function readMigrationChainSql(): string {
  const migrationDirs = readMigrationDirNames();
  if (migrationDirs.length === 0) {
    throw new Error("No migrations found");
  }
  return migrationDirs
    .map((dir) =>
      readFileSync(path.join(MIGRATIONS_DIR, dir, "migration.sql"), "utf8")
    )
    .join("\n");
}

async function generateSchemaSql(): Promise<string> {
  const { stdout } = await execFileAsync(
    PRISMA_BIN,
    [
      "migrate",
      "diff",
      "--from-empty",
      "--to-schema",
      "prisma/schema.prisma",
      "--script",
    ],
    {
      cwd: APP_DIR,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, CHECKPOINT_DISABLE: "1" },
    }
  );
  return stdout;
}

test("committed migration history agrees with prisma/schema.prisma", async () => {
  const schemaSql = await generateSchemaSql();
  const fromSchema = await openShadowDb();
  const fromMigrations = await openShadowDb();
  try {
    await fromSchema.exec(schemaSql);
    await fromMigrations.exec(readMigrationChainSql());

    const schemaSnapshot = withoutPslInexpressibleArtifacts(
      await snapshotSchema(fromSchema)
    );
    const migrationsSnapshot = withoutPslInexpressibleArtifacts(
      await snapshotSchema(fromMigrations)
    );

    assert.deepEqual(
      migrationsSnapshot,
      schemaSnapshot,
      "prisma/migrations and prisma/schema.prisma have diverged. " +
        "If you changed schema.prisma, regenerate the migration (see " +
        "apps/desktop/prisma/schema.prisma header)."
    );
  } finally {
    await fromSchema.close();
    await fromMigrations.close();
  }
});

test("committed migration history stores canonical pricing source", async () => {
  const db = await openShadowDb();
  try {
    await db.exec(readMigrationChainSql());
    await db.query(
      `INSERT INTO sessions (
         id, name, status, started_at, updated_at, harness, cost_usd_estimated,
         cost_currency, cost_source
       )
       VALUES ($1, 'GenAI pricing session', 'completed', $2, $2, 'codex', 1.5, 'USD', $3)`,
      [
        "session-genai-prices",
        "2026-06-07T10:00:00.000Z",
        ModelPricingSource.GenaiPricesV1,
      ]
    );
    await db.query(
      `INSERT INTO token_usage (
         session_id, model, input_tokens, output_tokens, cache_read_tokens,
         cache_write_tokens, cost_usd_estimated, cost_currency, cost_source
       )
       VALUES ($1, 'gpt-5-codex', 10, 2, 3, 1, 1.5, 'USD', $2)`,
      ["session-genai-prices", ModelPricingSource.GenaiPricesV1]
    );
    await db.query(
      `INSERT INTO token_events (
         session_id, model, created_at, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, cost_usd_estimated,
         input_cost_usd_estimated, output_cost_usd_estimated,
         cache_read_cost_usd_estimated, cost_currency, cost_source
       )
       VALUES ($1, 'gpt-5-codex', $2, 10, 2, 3, 1, 1.5, 1.0, 0.3, 0.2, 'USD', $3)`,
      [
        "session-genai-prices",
        "2026-06-07T10:00:30.000Z",
        ModelPricingSource.GenaiPricesV1,
      ]
    );
    const sources = await db.query<{
      session_source: string | null;
      usage_source: string | null;
      event_source: string | null;
    }>(
      `SELECT
         s.cost_source AS session_source,
         tu.cost_source AS usage_source,
         te.cost_source AS event_source
       FROM sessions s
       JOIN token_usage tu ON tu.session_id = s.id
       JOIN token_events te ON te.session_id = s.id
       WHERE s.id = $1`,
      ["session-genai-prices"]
    );
    assert.deepEqual(sources.rows, [
      {
        session_source: ModelPricingSource.GenaiPricesV1,
        usage_source: ModelPricingSource.GenaiPricesV1,
        event_source: ModelPricingSource.GenaiPricesV1,
      },
    ]);
  } finally {
    await db.close();
  }
});

const MIGRATION_DIR_PREFIX_RE = /^(\d+)_[a-z0-9][a-z0-9_]*$/;

const MIGRATION_PROSE_REFERENCE_RE =
  /\bmigrations?[\s*/]{1,20}((?:\d{14}|\d{4})(?:_[a-z0-9][a-z0-9_]*)?)/g;
const SOURCE_ROOTS = ["src", "test"] as const;
const SOURCE_FILE_RE = /\.m?ts$/;
const SYNTHETIC_MIGRATION_REFERENCES: ReadonlySet<string> = new Set([
  "0099_from_the_future",
  "20260916231500_foo",
]);
const USER_PROMPT_INDEX_COLUMNS_RE = /"created_at" DESC, "session_id"/;
const USER_PROMPT_INDEX_WHERE_RE = /WHERE event_type = 'UserPromptSubmit'/;
const ARTIFACTS_BRANCH_TABLE_RE = /"artifacts"/;
const BRANCH_INDEX_COLUMNS_RE = /"repo_full_name", "branch_name"/;
const ARTIFACTS_BRANCH_WHERE_RE = /WHERE kind = 'branch'/;
const PULL_REQUESTS_BRANCH_TABLE_RE = /"pull_requests"/;
const SESSIONS_UPDATED_AT_INDEX_TABLE_RE = /"sessions"/;
const SESSIONS_UPDATED_AT_INDEX_COLUMNS_RE = /"updated_at" DESC, "id" DESC/;
const SESSIONS_UPDATED_AT_INDEX_PARTIAL_RE = /\bWHERE\b/i;

function listSourceFiles(root: string): string[] {
  const found: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) {
      break;
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && entry.name !== "dist") {
          stack.push(full);
        }
      } else if (SOURCE_FILE_RE.test(entry.name)) {
        found.push(full);
      }
    }
  }
  return found;
}

function readMigrationReferences(
  file: string
): { reference: string; line: number }[] {
  const text = readFileSync(file, "utf8");
  const found: { reference: string; line: number }[] = [];
  MIGRATION_PROSE_REFERENCE_RE.lastIndex = 0;
  let match = MIGRATION_PROSE_REFERENCE_RE.exec(text);
  while (match !== null) {
    const reference = match[1];
    if (reference !== undefined) {
      found.push({
        reference,
        line: text.slice(0, match.index).split("\n").length,
      });
    }
    match = MIGRATION_PROSE_REFERENCE_RE.exec(text);
  }
  return found;
}

test("prose references to migrations name a migration that exists", () => {
  const dirNames = new Set(readMigrationDirNames());
  const prefixes = new Set(
    [...dirNames].map((name) => MIGRATION_DIR_PREFIX_RE.exec(name)?.[1] ?? name)
  );
  const stale: string[] = [];
  for (const root of SOURCE_ROOTS) {
    for (const file of listSourceFiles(path.join(APP_DIR, root))) {
      for (const { reference, line } of readMigrationReferences(file)) {
        if (SYNTHETIC_MIGRATION_REFERENCES.has(reference)) {
          continue;
        }
        const known = reference.includes("_")
          ? dirNames.has(reference)
          : prefixes.has(reference);
        if (!known) {
          stale.push(`${path.relative(APP_DIR, file)}:${line} -> ${reference}`);
        }
      }
    }
  }

  assert.deepEqual(
    stale,
    [],
    "these comments name a migration that is not in apps/desktop/prisma/migrations — it was renumbered or renamed, so update the prose (prefer the full directory name, which this guard checks exactly)"
  );
});

test("committed migration directories obey the desktop migration naming rule", () => {
  assert.deepEqual(
    findMigrationDirNameViolations(readMigrationDirNames()),
    [],
    describeNewMigrationDirNameRule()
  );
});

test("the recorded scheme boundary is a directory that exists", () => {
  assert.ok(
    readMigrationDirNames().includes(lastContiguousMigrationDirName),
    `${lastContiguousMigrationDirName} names the last 000N migration and must stay a committed directory — a boundary pointing at a name nothing on disk carries silently reclassifies every migration around it`
  );
});

test("committed migration history uses a UserPromptSubmit partial index, not a broad event_type index", async () => {
  const db = await openShadowDb();
  try {
    await db.exec(readMigrationChainSql());
    const snapshot = await snapshotSchema(db);
    const indexDefinitionsByName = new Map(
      snapshot.indexes.map((row) => [
        String(row.indexname),
        String(row.indexdef),
      ])
    );
    const userPromptIndexDef = indexDefinitionsByName.get(
      "idx_events_user_prompt_created_session"
    );

    assert.equal(indexDefinitionsByName.has("idx_events_type"), false);
    assert.equal(indexDefinitionsByName.has("idx_events_session_id"), true);
    assert.ok(userPromptIndexDef);
    assert.match(userPromptIndexDef, USER_PROMPT_INDEX_COLUMNS_RE);
    assert.match(userPromptIndexDef, USER_PROMPT_INDEX_WHERE_RE);
  } finally {
    await db.close();
  }
});

test("committed migration history indexes branch_name for the propagateBranchPrLinks join", async () => {
  const db = await openShadowDb();
  try {
    await db.exec(readMigrationChainSql());
    const snapshot = await snapshotSchema(db);
    const indexDefinitionsByName = new Map(
      snapshot.indexes.map((row) => [
        String(row.indexname),
        String(row.indexdef),
      ])
    );

    const artifactsBranchDef = indexDefinitionsByName.get(
      "idx_artifacts_branch"
    );
    assert.ok(
      artifactsBranchDef,
      "idx_artifacts_branch must exist (artifacts branch-side of the join)"
    );
    assert.match(artifactsBranchDef, ARTIFACTS_BRANCH_TABLE_RE);
    assert.match(artifactsBranchDef, BRANCH_INDEX_COLUMNS_RE);
    assert.match(artifactsBranchDef, ARTIFACTS_BRANCH_WHERE_RE);

    const pullRequestsBranchDef = indexDefinitionsByName.get(
      "idx_pull_requests_branch"
    );
    assert.ok(
      pullRequestsBranchDef,
      "idx_pull_requests_branch must exist (pull_requests side of the join)"
    );
    assert.match(pullRequestsBranchDef, PULL_REQUESTS_BRANCH_TABLE_RE);
    assert.match(pullRequestsBranchDef, BRANCH_INDEX_COLUMNS_RE);
  } finally {
    await db.close();
  }
});

test("large token metric columns store large counters on a clean install", async () => {
  const db = await openShadowDb();
  try {
    await db.exec(readMigrationChainSql());
    await assertTokenMetricColumnsAreBigint(db);
    await insertTokenMetricRows(db, "clean-large", LARGE_CACHE_READ_TOKENS);

    assert.deepEqual(await readTokenMetricCacheReadValues(db, "clean-large"), {
      tokenUsage: LARGE_CACHE_READ_TOKENS,
      tokenEvents: LARGE_CACHE_READ_TOKENS,
      claudeCodeApiRequest: LARGE_CACHE_READ_TOKENS,
    });
  } finally {
    await db.close();
  }
});

async function assertTokenMetricColumnsAreBigint(db: SqliteDb): Promise<void> {
  const requiredColumns = new Map([
    ["token_usage.cache_read_tokens", ["token_usage", "cache_read_tokens"]],
    ["token_usage.raw_cache_read", ["token_usage", "raw_cache_read"]],
    ["token_usage.baseline_cache_read", ["token_usage", "baseline_cache_read"]],
    ["token_events.cache_read_tokens", ["token_events", "cache_read_tokens"]],
    [
      "claude_code_api_request.tokens_cache_read",
      ["claude_code_api_request", "tokens_cache_read"],
    ],
  ] as const);

  for (const [label, [tableName, columnName]] of requiredColumns) {
    const result = await db.query<{ type: string }>(
      "SELECT type FROM pragma_table_info($1) WHERE name = $2",
      [tableName, columnName]
    );
    if (result.rows[0]?.type !== "BIGINT") {
      throw new Error(`Expected ${label} to be declared BIGINT`);
    }
  }
}

async function insertTokenMetricRows(
  db: SqliteDb,
  idSuffix: string,
  cacheReadTokens: number
): Promise<void> {
  await db.query(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
     VALUES ($1, $2, 'completed', '2026-06-07T10:00:00.000Z', '2026-06-07T10:01:00.000Z', 'claude')`,
    [`session-${idSuffix}`, `Session ${idSuffix}`]
  );
  await db.query(
    `INSERT INTO token_usage (
       session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
       raw_input, raw_output, raw_cache_read, raw_cache_write
     )
     VALUES ($1, 'claude-opus-4-8', 1, 1, $2, 1, 1, 1, $2, 1)`,
    [`session-${idSuffix}`, cacheReadTokens]
  );
  await db.query(
    `INSERT INTO token_events (
       session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
     )
     VALUES ($1, 'claude-opus-4-8', '2026-06-07T10:00:30.000Z', 1, 1, $2, 1)`,
    [`session-${idSuffix}`, cacheReadTokens]
  );
  await db.query(
    `INSERT INTO claude_code_api_request (
       id, session_id, model, tokens_input, tokens_output, tokens_cache_read,
       tokens_cache_creation, cost_usd, started_at, duration_ms
     )
     VALUES ($1, $2, 'claude-opus-4-8', 1, 1, $3, 1, 0, '2026-06-07T10:00:30.000Z', 100)`,
    [`api-request-${idSuffix}`, `session-${idSuffix}`, cacheReadTokens]
  );
}

async function readTokenMetricCacheReadValues(
  db: SqliteDb,
  idSuffix: string
): Promise<{
  tokenUsage: number;
  tokenEvents: number;
  claudeCodeApiRequest: number;
}> {
  const [tokenUsage, tokenEvents, claudeCodeApiRequest] = await Promise.all([
    db.query<{ value: number }>(
      "SELECT cache_read_tokens AS value FROM token_usage WHERE session_id = $1",
      [`session-${idSuffix}`]
    ),
    db.query<{ value: number }>(
      "SELECT cache_read_tokens AS value FROM token_events WHERE session_id = $1",
      [`session-${idSuffix}`]
    ),
    db.query<{ value: number }>(
      "SELECT tokens_cache_read AS value FROM claude_code_api_request WHERE session_id = $1",
      [`session-${idSuffix}`]
    ),
  ]);

  return {
    tokenUsage: Number(tokenUsage.rows[0]?.value ?? 0),
    tokenEvents: Number(tokenEvents.rows[0]?.value ?? 0),
    claudeCodeApiRequest: Number(claudeCodeApiRequest.rows[0]?.value ?? 0),
  };
}

test("committed migration history indexes the sync cursor's updated_at sort key", async () => {
  const db = await openShadowDb();
  try {
    await db.exec(readMigrationChainSql());
    const snapshot = await snapshotSchema(db);
    const indexDefinitionsByName = new Map(
      snapshot.indexes.map((row) => [
        String(row.indexname),
        String(row.indexdef),
      ])
    );
    const updatedAtIndexDef = indexDefinitionsByName.get(
      "idx_sessions_updated_at"
    );

    assert.ok(
      updatedAtIndexDef,
      "idx_sessions_updated_at must exist in the applied schema"
    );
    assert.match(updatedAtIndexDef, SESSIONS_UPDATED_AT_INDEX_TABLE_RE);
    assert.match(updatedAtIndexDef, SESSIONS_UPDATED_AT_INDEX_COLUMNS_RE);
    assert.doesNotMatch(
      updatedAtIndexDef,
      SESSIONS_UPDATED_AT_INDEX_PARTIAL_RE,
      "a partial index would still exist under this name while covering only some rows, so the cursor reads would quietly go back to scanning"
    );
  } finally {
    await db.close();
  }
});
