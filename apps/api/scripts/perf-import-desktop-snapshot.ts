import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { z } from "zod";
import { apiKeysService } from "@/app/api-keys/service";
import {
  DesktopAgentSessionsRateLimiter,
  handleDesktopAgentSessionsEvent,
} from "@/lib/desktop-agent-sessions-handler";
import { desktopAgentSessionsPayloadObjectSchema } from "@/lib/desktop-agent-sessions-schema";
import {
  checkDatabaseUrl,
  checkOutPathIsGitIgnored,
  GuardRefusalCode,
  PERF_API_KEY_NAME,
  type Refusal,
  type ResolvedIdentity,
  resolveIdentity,
  writeCredentialsFile,
} from "./perf-import-desktop-snapshot-guards";
import {
  mapSnapshotSession,
  type SkipTally,
} from "./perf-import-desktop-snapshot-mapping";
import {
  loadSnapshotBundles,
  openSnapshot,
  readSnapshotSessionIds,
} from "./perf-import-desktop-snapshot-reads";

export const PERF_IMPORT_MACHINE_NAME = "perf-import";

export const DEFAULT_BATCH_SIZE = 100;

export const BATCH_BYTE_BUDGET = 3_000_000;

export const ImportRefusalCode = {
  SnapshotMissing: "snapshot_missing",
  SnapshotUnreadable: "snapshot_unreadable",
  SnapshotNotDesktopSchema: "snapshot_not_desktop_schema",
  OutDirectoryMissing: "out_directory_missing",
} as const;
export type ImportRefusalCode =
  | (typeof ImportRefusalCode)[keyof typeof ImportRefusalCode]
  | GuardRefusalCode;

export type ImportRefusal = { code: ImportRefusalCode; message: string };

export type ImportArgs = {
  snapshot: string;
  out: string;
  organizationId?: string;
  userId?: string;
  batchSize: number;
};

export const PERF_CREDENTIALS_FILENAME = "credentials.json";

export type PerfImportCredentials = {
  apiBearer: string;
  organizationId: string;
  userId: string;
};

export type ImportEnv = Readonly<Record<string, string | undefined>>;

export type BatchOutcome = {
  batchIndex: number;
  sentSessions: number;
  accepted: boolean;
  acceptedSessionCount?: number;
  reason?: string;
  detail?: string;
};

export type ImportSummary = {
  snapshot: string;
  organizationId: string;
  userId: string;
  computeTargetId: string;
  sessionsRead: number;
  sessionsSent: number;
  sessionsSkipped: number;
  batches: number;
  accepted: number;
  rejected: number;
  sessionsPersisted: number;
  skips: SkipTally;
  rejections: BatchOutcome[];
  elapsedMs: number;
};

const ARG_OPTIONS = {
  snapshot: { type: "string" },
  out: { type: "string" },
  "organization-id": { type: "string" },
  "user-id": { type: "string" },
  "batch-size": { type: "string" },
} as const;

const argsSchema = z.object({
  snapshot: z.string().min(1),
  out: z.string().min(1),
  organizationId: z.uuid().optional(),
  userId: z.uuid().optional(),
  batchSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(200)
    .default(DEFAULT_BATCH_SIZE),
});

function refuse(code: ImportRefusalCode, message: string): ImportRefusal {
  return { code, message };
}

function optional<K extends string>(
  key: K,
  value: string | undefined
): Partial<Record<K, string>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}

export function parseImportArgs(
  argv: string[]
): Result<ImportArgs, ImportRefusal> {
  const parsed = safeParseArgv(argv);
  if (!parsed.ok) {
    return parsed;
  }
  const values = parsed.value;
  const candidate = {
    snapshot: values.snapshot,
    out: values.out,
    ...optional("organizationId", values["organization-id"]),
    ...optional("userId", values["user-id"]),
    ...optional("batchSize", values["batch-size"]),
  };
  const validated = argsSchema.safeParse(candidate);
  if (!validated.success) {
    return Result.err(
      refuse(
        GuardRefusalCode.ArgsInvalid,
        `invalid arguments: ${z.prettifyError(validated.error)}`
      )
    );
  }
  return Result.ok(validated.data);
}

function safeParseArgv(
  argv: string[]
): Result<Record<string, string | undefined>, ImportRefusal> {
  try {
    const { values } = parseArgs({
      args: argv,
      options: ARG_OPTIONS,
      allowPositionals: false,
    });
    return Result.ok(values);
  } catch (error) {
    return Result.err(
      refuse(
        GuardRefusalCode.ArgsInvalid,
        error instanceof Error ? error.message : String(error)
      )
    );
  }
}

export function checkSnapshotPath(path: string): Result<string, ImportRefusal> {
  const resolved = resolvePath(path);
  try {
    if (!statSync(resolved).isFile()) {
      return Result.err(
        refuse(
          ImportRefusalCode.SnapshotMissing,
          `--snapshot '${resolved}' is not a regular file.`
        )
      );
    }
  } catch (error) {
    return Result.err(
      refuse(
        ImportRefusalCode.SnapshotMissing,
        `--snapshot '${resolved}' cannot be read: ${error instanceof Error ? error.message : String(error)}`
      )
    );
  }
  let hasSessionsTable: boolean;
  try {
    const db = openSnapshot(resolved);
    try {
      hasSessionsTable =
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'"
          )
          .get() !== undefined;
    } finally {
      db.close();
    }
  } catch (error) {
    return Result.err(
      refuse(
        ImportRefusalCode.SnapshotUnreadable,
        `--snapshot '${resolved}' is not a readable SQLite database: ${error instanceof Error ? error.message : String(error)}`
      )
    );
  }
  if (!hasSessionsTable) {
    return Result.err(
      refuse(
        ImportRefusalCode.SnapshotNotDesktopSchema,
        `--snapshot '${resolved}' is a SQLite database but has no 'sessions' table — it is not a desktop snapshot.`
      )
    );
  }
  return Result.ok(resolved);
}

export function runPreflight(
  argv: string[],
  env: ImportEnv
): Result<ImportArgs, ImportRefusal> {
  const args = parseImportArgs(argv);
  if (!args.ok) {
    return args;
  }
  const databaseUrl = checkDatabaseUrl(env.DATABASE_URL);
  if (!databaseUrl.ok) {
    return Result.err(databaseUrl.error as Refusal);
  }
  const snapshot = checkSnapshotPath(args.value.snapshot);
  if (!snapshot.ok) {
    return Result.err(snapshot.error);
  }
  const gitIgnored = checkOutPathIsGitIgnored(args.value.out);
  if (!gitIgnored.ok) {
    return Result.err(gitIgnored.error as Refusal);
  }
  const outDirectory = checkOutDirectoryExists(args.value.out);
  if (!outDirectory.ok) {
    return Result.err(outDirectory.error);
  }
  return Result.ok({ ...args.value, snapshot: snapshot.value });
}

export function checkOutDirectoryExists(
  outPath: string
): Result<string, ImportRefusal> {
  const directory = dirname(resolvePath(outPath));
  try {
    if (statSync(directory).isDirectory()) {
      return Result.ok(directory);
    }
  } catch {}
  return Result.err(
    refuse(
      ImportRefusalCode.OutDirectoryMissing,
      `--out directory '${directory}' does not exist — create it before importing.`
    )
  );
}

export function resolveCredentialsPath(outPath: string): string {
  return join(dirname(resolvePath(outPath)), PERF_CREDENTIALS_FILENAME);
}

export async function mintPerfApiBearer(
  identity: ResolvedIdentity
): Promise<PerfImportCredentials> {
  const apiKey = await apiKeysService.generate(
    identity.organizationId,
    identity.userId,
    { name: PERF_API_KEY_NAME }
  );
  return {
    apiBearer: apiKey.plaintext,
    organizationId: identity.organizationId,
    userId: identity.userId,
  };
}

export async function ensurePerfComputeTarget(
  identity: ResolvedIdentity,
  machineName: string = PERF_IMPORT_MACHINE_NAME
): Promise<string> {
  const target = await withDb((db) =>
    db.computeTarget.upsert({
      where: {
        userId_machineName: {
          userId: identity.userId,
          machineName,
        },
      },
      create: {
        organizationId: identity.organizationId,
        userId: identity.userId,
        machineName,
        platform: process.platform,
      },
      update: {},
      select: { id: true },
    })
  );
  return target.id;
}

export function batchSessions(
  sessions: Record<string, unknown>[],
  batchSize: number
): Record<string, unknown>[][] {
  const batches: Record<string, unknown>[][] = [];
  let current: Record<string, unknown>[] = [];
  let currentBytes = 0;
  for (const session of sessions) {
    const bytes = Buffer.byteLength(JSON.stringify(session));
    const wouldOverflow =
      current.length >= batchSize ||
      (current.length > 0 && currentBytes + bytes > BATCH_BYTE_BUDGET);
    if (wouldOverflow) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(session);
    currentBytes += bytes;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export function buildBatchPayload(
  sessions: Record<string, unknown>[]
): Record<string, unknown> {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: randomUUID(),
    syncMode: AgentSessionSyncMode.Backfill,
    sessionCount: sessions.length,
    sessions,
    wantsAcceptedSessionIds: true,
  };
}

export type ImportDeps = {
  handle?: typeof handleDesktopAgentSessionsEvent;
  wrapHandle?: (
    fold: typeof handleDesktopAgentSessionsEvent
  ) => typeof handleDesktopAgentSessionsEvent;
  log?: (message: string) => void;
  transformSession?: (
    session: Record<string, unknown>
  ) => Record<string, unknown>;
  includeSession?: (externalSessionId: string) => boolean;
};

export async function importSnapshot(
  input: {
    snapshot: string;
    identity: ResolvedIdentity;
    computeTargetId: string;
    batchSize: number;
  },
  deps: ImportDeps = {}
): Promise<ImportSummary> {
  const startedAt = Date.now();
  const fold = deps.handle ?? handleDesktopAgentSessionsEvent;
  const handle = deps.wrapHandle ? deps.wrapHandle(fold) : fold;
  const log = deps.log ?? ((message: string) => console.log(message));
  const db = openSnapshot(input.snapshot);
  const skips: SkipTally = {};
  const mapped: Record<string, unknown>[] = [];
  let sessionsRead = 0;

  try {
    const include = deps.includeSession;
    const sessionIds = readSnapshotSessionIds(db).filter(
      (id) => include === undefined || include(id)
    );
    sessionsRead = sessionIds.length;
    for (const idSlice of sliceIds(sessionIds, input.batchSize)) {
      for (const bundle of loadSnapshotBundles(db, idSlice)) {
        const session = mapSnapshotSession(bundle, skips);
        if (session !== null) {
          mapped.push(
            deps.transformSession ? deps.transformSession(session) : session
          );
        }
      }
    }
  } finally {
    db.close();
  }

  const batches = batchSessions(mapped, input.batchSize);
  const rateLimiter = new DesktopAgentSessionsRateLimiter({
    maxRequests: batches.length + 1,
  });
  const outcomes: BatchOutcome[] = [];
  let sessionsPersisted = 0;

  for (const [batchIndex, batch] of batches.entries()) {
    const outcome = await sendBatch({
      batch,
      batchIndex,
      identity: input.identity,
      computeTargetId: input.computeTargetId,
      handle,
      rateLimiter,
    });
    outcomes.push(outcome);
    sessionsPersisted += outcome.acceptedSessionCount ?? 0;
    log(
      `batch ${batchIndex + 1}/${batches.length}: ${outcome.sentSessions} sessions -> ${describeOutcome(outcome)}`
    );
  }

  const rejections = outcomes.filter((outcome) => !outcome.accepted);
  return {
    snapshot: input.snapshot,
    organizationId: input.identity.organizationId,
    userId: input.identity.userId,
    computeTargetId: input.computeTargetId,
    sessionsRead,
    sessionsSent: mapped.length,
    sessionsSkipped: sessionsRead - mapped.length,
    batches: batches.length,
    accepted: outcomes.length - rejections.length,
    rejected: rejections.length,
    sessionsPersisted,
    skips,
    rejections,
    elapsedMs: Date.now() - startedAt,
  };
}

async function sendBatch(input: {
  batch: Record<string, unknown>[];
  batchIndex: number;
  identity: ResolvedIdentity;
  computeTargetId: string;
  handle: typeof handleDesktopAgentSessionsEvent;
  rateLimiter: DesktopAgentSessionsRateLimiter;
}): Promise<BatchOutcome> {
  const payload = buildBatchPayload(input.batch);
  const validated = desktopAgentSessionsPayloadObjectSchema.safeParse(payload);
  if (!validated.success) {
    return {
      batchIndex: input.batchIndex,
      sentSessions: input.batch.length,
      accepted: false,
      reason: "mapping_invalid",
      detail: z.prettifyError(validated.error),
    };
  }

  const ack = await input.handle(
    payload,
    {
      organizationId: input.identity.organizationId,
      userId: input.identity.userId,
      targetId: input.computeTargetId,
    },
    { rateLimiter: input.rateLimiter }
  );

  if (ack.accepted) {
    return {
      batchIndex: input.batchIndex,
      sentSessions: input.batch.length,
      accepted: true,
      acceptedSessionCount: ack.acceptedSessionIds?.length ?? 0,
    };
  }
  return {
    batchIndex: input.batchIndex,
    sentSessions: input.batch.length,
    accepted: false,
    reason: ack.reason,
    ...(ack.detail === undefined ? {} : { detail: ack.detail }),
  };
}

function describeOutcome(outcome: BatchOutcome): string {
  if (outcome.accepted) {
    return `accepted (${outcome.acceptedSessionCount ?? 0} persisted)`;
  }
  const detail = outcome.detail ? ` — ${outcome.detail}` : "";
  return `REJECTED (${outcome.reason})${detail}`;
}

function* sliceIds(ids: string[], size: number): Generator<string[]> {
  for (let start = 0; start < ids.length; start += size) {
    yield ids.slice(start, start + size);
  }
}

function printSummary(summary: ImportSummary): void {
  console.log("");
  console.log(
    `sessions read ${summary.sessionsRead}, sent ${summary.sessionsSent}, skipped ${summary.sessionsSkipped}`
  );
  console.log(
    `batches ${summary.batches} (accepted ${summary.accepted}, rejected ${summary.rejected})`
  );
  console.log(
    `sessions persisted ${summary.sessionsPersisted} in ${summary.elapsedMs}ms`
  );
  for (const [reason, count] of Object.entries(summary.skips)) {
    console.log(`  skipped rows — ${reason}: ${count}`);
  }
  for (const rejection of summary.rejections) {
    console.error(
      `  batch ${rejection.batchIndex + 1} ${describeOutcome(rejection)}`
    );
  }
}

function exitRefused(refusal: ImportRefusal): never {
  console.error(`REFUSED (${refusal.code}): ${refusal.message}`);
  process.exit(1);
}

export async function main(
  argv: string[] = process.argv.slice(2),
  env: ImportEnv = process.env
): Promise<void> {
  const preflight = runPreflight(argv, env);
  if (!preflight.ok) {
    exitRefused(preflight.error);
  }
  const args = preflight.value;

  const identity = await resolveIdentity({
    ...optional("organizationId", args.organizationId),
    ...optional("userId", args.userId),
  });
  if (!identity.ok) {
    exitRefused(identity.error);
  }

  console.log(
    "No ingest gate is stubbed: ISS-8022 retired the PostHog rollout flag this import used to supply, and ISS-11449 retired the org session-sync policy. Every gate runs unmodified."
  );
  const computeTargetId = await ensurePerfComputeTarget(identity.value);
  console.log(`Importing through compute target ${computeTargetId}.`);

  const credentialsPath = await writeCredentialsFile(
    resolveCredentialsPath(args.out),
    await mintPerfApiBearer(identity.value)
  );
  console.log(
    `Wrote ${credentialsPath} (mode 0600). Contents are secret — do not echo.`
  );

  const summary = await importSnapshot({
    snapshot: args.snapshot,
    identity: identity.value,
    computeTargetId,
    batchSize: args.batchSize,
  });
  printSummary(summary);

  const summaryPath = resolvePath(args.out);
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`Wrote ${summaryPath}.`);

  if (summary.rejected > 0) {
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error("perf snapshot import failed:", error);
    process.exit(1);
  });
}
