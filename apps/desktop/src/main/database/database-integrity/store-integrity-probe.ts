import { z } from "zod";
import {
  type StoreIntegrityCheckName,
  type StoreIntegrityDiagnostics,
  type StoreIntegrityIssue,
  type StoreIntegrityIssueCategory,
  type StoreIntegrityObjectType,
  WalProbeAnomalyReason,
} from "../../telemetry/telemetry-protocol.js";
import type { WalProbeHealth } from "../prisma-client.js";

export const STORE_INTEGRITY_INTERVAL_MS_DEFAULT = 30 * 60 * 1000;
export const STORE_INTEGRITY_INITIAL_DELAY_MS_DEFAULT = 5 * 60 * 1000;
export const STORE_INTEGRITY_MAX_ERRORS_DEFAULT = 32;
export const STORE_INTEGRITY_MAX_REPORTED_ISSUES_DEFAULT = 16;
const MAX_OBJECT_IDENTIFIER_LENGTH = 128;

export type StoreIntegrityOptionalCheck = {
  name: StoreIntegrityCheckName;
  label: string;
  read: (() => Promise<unknown>) | undefined;
  parse: (raw: unknown) => (issues: StoreIntegrityIssue[]) => void;
  runsDuringBootImport?: boolean;
};

export function defineStoreIntegrityOptionalCheck<T>(spec: {
  name: StoreIntegrityCheckName;
  label: string;
  read: (() => Promise<unknown>) | undefined;
  schema: z.ZodType<T>;
  classify: (value: T, issues: StoreIntegrityIssue[]) => void;
  runsDuringBootImport?: boolean;
}): StoreIntegrityOptionalCheck {
  return {
    name: spec.name,
    label: spec.label,
    read: spec.read,
    parse: (raw) => {
      const value = spec.schema.parse(raw);
      return (issues) => spec.classify(value, issues);
    },
    ...(spec.runsDuringBootImport ? { runsDuringBootImport: true } : {}),
  };
}

export type StoreIntegrityReader = {
  runStoreIntegrityCheck(maxErrors: number): Promise<{
    quickRows: Record<string, unknown>[];
    indexRows: { name: string }[];
  }>;
  readWalProbeHealth?(): Promise<WalProbeHealth>;
};

export type StoreIntegrityProbeOptions = {
  emit: (diagnostics: StoreIntegrityDiagnostics) => void;
  intervalMs?: number;
  initialDelayMs?: number;
  maxErrors?: number;
  maxReportedIssues?: number;
  isBootImportInProgress?: () => boolean;
  expectedIndexNames?: readonly string[];
  extraChecks?: readonly StoreIntegrityOptionalCheck[];
  log?: (message: string) => void;
  now?: () => number;
  onTickSettled?: () => void;
};

export type StoreIntegrityProbe = {
  runOnce(): Promise<StoreIntegrityDiagnostics>;
  start(): void;
  stop(): void;
};

function maybeUnref(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && timer && "unref" in timer) {
    timer.unref();
  }
}

function firstRowValue(row: unknown): unknown {
  if (row && typeof row === "object") {
    for (const value of Object.values(row as Record<string, unknown>)) {
      return value;
    }
  }
  return undefined;
}

const IDENTIFIER_RE = /[A-Za-z0-9_]+/;

function safeIdentifier(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const match = value.match(IDENTIFIER_RE);
  if (!match) {
    return undefined;
  }
  return match[0].slice(0, MAX_OBJECT_IDENTIFIER_LENGTH);
}

type MessageRule = {
  re: RegExp;
  category: StoreIntegrityIssueCategory;
  objectType: StoreIntegrityObjectType;
};

const MESSAGE_RULES: readonly MessageRule[] = [
  {
    re: /\brow\s+\d+\s+missing from index\s+([A-Za-z0-9_]+)/i,
    category: "missing_index_entry",
    objectType: "index",
  },
  {
    re: /\browid\s+\d+\s+missing from index\s+([A-Za-z0-9_]+)/i,
    category: "missing_index_entry",
    objectType: "index",
  },
  {
    re: /\bwrong\s*#\s*of entries in index\s+([A-Za-z0-9_]+)/i,
    category: "wrong_index_entry_count",
    objectType: "index",
  },
  {
    re: /\bnon-unique entry in index\s+([A-Za-z0-9_]+)/i,
    category: "non_unique_index_entry",
    objectType: "index",
  },
  {
    re: /\bNULL value in\s+([A-Za-z0-9_]+)\.[A-Za-z0-9_]+/i,
    category: "constraint",
    objectType: "table",
  },
  {
    re: /\bCHECK constraint failed in\s+([A-Za-z0-9_]+)/i,
    category: "constraint",
    objectType: "table",
  },
  {
    re: /\bforeign key mismatch[^A-Za-z0-9_]+([A-Za-z0-9_]+)/i,
    category: "constraint",
    objectType: "table",
  },
];

const MALFORMED_PATTERN =
  /\b(page|tree|cell|freelist|btreeinitpage|database (disk image|page)|never used|fragment|multiple uses|offset|out of order|misuse)\b/i;

export function classifyQuickCheckRow(
  value: unknown
): StoreIntegrityIssue | null {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  if (text === "" || text.toLowerCase() === "ok") {
    return null;
  }

  for (const rule of MESSAGE_RULES) {
    const match = text.match(rule.re);
    if (match) {
      const object = safeIdentifier(match[1]);
      return {
        check: "quick_check",
        category: rule.category,
        ...(object ? { object, objectType: rule.objectType } : {}),
      };
    }
  }

  if (MALFORMED_PATTERN.test(text)) {
    return { check: "quick_check", category: "malformed_structure" };
  }
  return { check: "quick_check", category: "other" };
}

const INDEX_DDL_RE =
  /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([A-Za-z0-9_]+)"?\s+ON\s+"?([A-Za-z0-9_]+)"?|DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?"?([A-Za-z0-9_]+)"?|DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?"?([A-Za-z0-9_]+)"?/gi;
const SQL_LINE_COMMENT_RE = /--[^\n]*/g;

export function extractExpectedIndexNames(
  migrations: readonly { readonly sql: string }[]
): string[] {
  const indexTable = new Map<string, string>();
  for (const migration of migrations) {
    const sql = migration.sql.replace(SQL_LINE_COMMENT_RE, "");
    for (const match of sql.matchAll(INDEX_DDL_RE)) {
      const [, createdIndex, createdTable, droppedIndex, droppedTable] = match;
      if (createdIndex) {
        indexTable.set(createdIndex, createdTable);
      } else if (droppedIndex) {
        indexTable.delete(droppedIndex);
      } else if (droppedTable) {
        const orphaned = [...indexTable.entries()]
          .filter(([, table]) => table === droppedTable)
          .map(([indexName]) => indexName);
        for (const indexName of orphaned) {
          indexTable.delete(indexName);
        }
      }
    }
  }
  return [...indexTable.keys()];
}

function classifyIndexPresence(
  indexRows: { name: string }[] | undefined,
  expectedIndexNames: readonly string[],
  issues: StoreIntegrityIssue[]
): void {
  const presentIndexes = new Set(
    (Array.isArray(indexRows) ? indexRows : []).map((row) => row.name)
  );
  for (const expected of expectedIndexNames) {
    if (!presentIndexes.has(expected)) {
      issues.push({
        check: "index_presence",
        category: "missing_index",
        object: expected,
        objectType: "index",
      });
    }
  }
}

function classifyWalProbeHealth(
  health: WalProbeHealth,
  issues: StoreIntegrityIssue[]
): void {
  if (!health.measurable || health.anomalies <= 0) {
    return;
  }
  issues.push({
    check: "wal_frame_probe",
    category: "wal_probe_failure",
    ...(health.lastAnomalyReason
      ? { object: health.lastAnomalyReason, objectType: "unknown" as const }
      : {}),
  });
}

async function runOptionalCheck(args: {
  check: StoreIntegrityOptionalCheck;
  checksRun: StoreIntegrityCheckName[];
  issues: StoreIntegrityIssue[];
  log: (message: string) => void;
}): Promise<void> {
  if (!args.check.read) {
    return;
  }
  const produced: StoreIntegrityIssue[] = [];
  try {
    const classify = args.check.parse(await args.check.read());
    classify(produced);
  } catch (error) {
    args.log(
      `store-integrity: ${args.check.label} failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return;
  }
  args.checksRun.push(args.check.name);
  args.issues.push(...produced);
}

export function createStoreIntegrityProbe(
  reader: StoreIntegrityReader,
  options: StoreIntegrityProbeOptions
): StoreIntegrityProbe {
  const intervalMs = options.intervalMs ?? STORE_INTEGRITY_INTERVAL_MS_DEFAULT;
  const initialDelayMs =
    options.initialDelayMs ?? STORE_INTEGRITY_INITIAL_DELAY_MS_DEFAULT;
  const maxErrors = options.maxErrors ?? STORE_INTEGRITY_MAX_ERRORS_DEFAULT;
  const maxReportedIssues =
    options.maxReportedIssues ?? STORE_INTEGRITY_MAX_REPORTED_ISSUES_DEFAULT;
  const log = options.log ?? (() => {});
  const now = options.now ?? (() => Date.now());
  const expectedIndexNames = options.expectedIndexNames ?? [];

  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let interval: ReturnType<typeof setInterval> | null = null;
  let running = false;

  async function runOnce(): Promise<StoreIntegrityDiagnostics> {
    const startedAt = now();
    const checksRun: StoreIntegrityCheckName[] = [];
    const issues: StoreIntegrityIssue[] = [];

    checksRun.push("quick_check", "index_presence");
    const { quickRows, indexRows } =
      await reader.runStoreIntegrityCheck(maxErrors);

    if (Array.isArray(quickRows)) {
      for (const row of quickRows) {
        const issue = classifyQuickCheckRow(firstRowValue(row));
        if (issue) {
          issues.push(issue);
        }
      }
    }

    classifyIndexPresence(indexRows, expectedIndexNames, issues);

    await runOptionalCheck({
      check: defineStoreIntegrityOptionalCheck({
        name: "wal_frame_probe",
        label: "wal frame probe health read",
        read: reader.readWalProbeHealth
          ? () => Promise.resolve(reader.readWalProbeHealth?.())
          : undefined,
        schema: WAL_PROBE_HEALTH_SCHEMA,
        classify: classifyWalProbeHealth,
      }),
      checksRun,
      issues,
      log,
    });

    for (const check of options.extraChecks ?? []) {
      await runOptionalCheck({ check, checksRun, issues, log });
    }

    const issueCount = issues.length;
    const truncated = issueCount > maxReportedIssues;
    return {
      healthy: issueCount === 0,
      durationMs: Math.max(0, Math.round(now() - startedAt)),
      checksRun,
      issueCount,
      issues: truncated ? issues.slice(0, maxReportedIssues) : issues,
      truncated,
    };
  }

  async function runImportSafeChecks(): Promise<void> {
    const startedAt = now();
    const checksRun: StoreIntegrityCheckName[] = [];
    const issues: StoreIntegrityIssue[] = [];
    for (const check of options.extraChecks ?? []) {
      if (check.runsDuringBootImport) {
        await runOptionalCheck({ check, checksRun, issues, log });
      }
    }
    if (issues.length === 0) {
      return;
    }
    const truncated = issues.length > maxReportedIssues;
    options.emit({
      healthy: false,
      durationMs: Math.max(0, Math.round(now() - startedAt)),
      checksRun,
      issueCount: issues.length,
      issues: truncated ? issues.slice(0, maxReportedIssues) : issues,
      truncated,
    });
  }

  async function tick(): Promise<void> {
    if (running) {
      options.onTickSettled?.();
      return;
    }
    running = true;
    try {
      if (options.isBootImportInProgress?.()) {
        log("store-integrity: skipped (boot import in progress)");
        await runImportSafeChecks();
        return;
      }
      options.emit(await runOnce());
    } catch (error) {
      log(
        `store-integrity check failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    } finally {
      running = false;
      options.onTickSettled?.();
    }
  }

  return {
    runOnce,
    start(): void {
      if (initialTimer || interval) {
        return;
      }
      initialTimer = setTimeout(tick, initialDelayMs);
      maybeUnref(initialTimer);
      interval = setInterval(tick, intervalMs);
      maybeUnref(interval);
    },
    stop(): void {
      if (initialTimer) {
        clearTimeout(initialTimer);
        initialTimer = null;
      }
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    },
  };
}

const WAL_PROBE_HEALTH_SCHEMA = z.object({
  measurable: z.boolean(),
  probes: z.number().int().nonnegative(),
  anomalies: z.number().int().nonnegative(),
  lastAnomalyReason: z
    .enum(Object.values(WalProbeAnomalyReason))
    .nullable()
    .default(null),
});
