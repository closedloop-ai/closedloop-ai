import { z } from "zod";
import type { StoreIntegrityIssue } from "../telemetry/telemetry-protocol.js";
import {
  defineStoreIntegrityOptionalCheck,
  type StoreIntegrityOptionalCheck,
} from "./database-integrity/store-integrity-probe.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type TokenParityResult = {
  usageInput: number;
  usageOutput: number;
  usageCacheRead: number;
  usageCacheWrite: number;
  eventsInput: number;
  eventsOutput: number;
  eventsCacheRead: number;
  eventsCacheWrite: number;
  divergentSessionCount: number;
};

export type TokenParityReader = {
  runTokenParityCheck?(): Promise<TokenParityResult>;
};

export function tokenUsageEventParitySourceFilter(alias = ""): string {
  const prefix = alias ? `${alias}.` : "";
  return `COALESCE(${prefix}usage_source, 'jsonl_parser') != 'otel_log_payload'`;
}

export const TOKEN_USAGE_EVENT_PARITY_SOURCE_FILTER =
  tokenUsageEventParitySourceFilter();

export const TOKEN_PARITY_RESULT_SCHEMA = z.object({
  usageInput: z.number(),
  usageOutput: z.number(),
  usageCacheRead: z.number(),
  usageCacheWrite: z.number(),
  eventsInput: z.number(),
  eventsOutput: z.number(),
  eventsCacheRead: z.number(),
  eventsCacheWrite: z.number(),
  divergentSessionCount: z.number(),
});

const TOKEN_SUM_COLUMNS = `COALESCE(SUM(input_tokens), 0) as input,
    COALESCE(SUM(output_tokens), 0) as output,
    COALESCE(SUM(cache_read_tokens), 0) as cache_read,
    COALESCE(SUM(cache_write_tokens), 0) as cache_write`;

type TokenSumRow = {
  input: bigint;
  output: bigint;
  cache_read: bigint;
  cache_write: bigint;
};

function groupedTokenSums(table: string, where: string): string {
  return `SELECT session_id, model, ${TOKEN_SUM_COLUMNS}
            FROM ${table} ${where}
            GROUP BY session_id, model`;
}

export function runTokenParityCheck(
  prisma: DesktopPrisma
): Promise<TokenParityResult> {
  const USAGE_FILTER = `WHERE ${TOKEN_USAGE_EVENT_PARITY_SOURCE_FILTER}`;
  return prisma.read(async (reader) => {
    const [usageRow] = await reader.$queryRawUnsafe<TokenSumRow[]>(
      `SELECT ${TOKEN_SUM_COLUMNS} FROM token_usage ${USAGE_FILTER}`
    );
    const [eventsRow] = await reader.$queryRawUnsafe<TokenSumRow[]>(
      `SELECT ${TOKEN_SUM_COLUMNS} FROM token_events`
    );
    const [divergentRow] = await reader.$queryRawUnsafe<{ cnt: bigint }[]>(
      `SELECT COUNT(*) as cnt FROM (
          SELECT session_id, model FROM (
            ${groupedTokenSums("token_usage", USAGE_FILTER)}
          ) u
          FULL OUTER JOIN (
            ${groupedTokenSums("token_events", "")}
          ) e USING (session_id, model)
          WHERE COALESCE(u.input, 0) != COALESCE(e.input, 0)
            OR COALESCE(u.output, 0) != COALESCE(e.output, 0)
            OR COALESCE(u.cache_read, 0) != COALESCE(e.cache_read, 0)
            OR COALESCE(u.cache_write, 0) != COALESCE(e.cache_write, 0)
        )`
    );
    return {
      usageInput: Number(usageRow?.input ?? 0),
      usageOutput: Number(usageRow?.output ?? 0),
      usageCacheRead: Number(usageRow?.cache_read ?? 0),
      usageCacheWrite: Number(usageRow?.cache_write ?? 0),
      eventsInput: Number(eventsRow?.input ?? 0),
      eventsOutput: Number(eventsRow?.output ?? 0),
      eventsCacheRead: Number(eventsRow?.cache_read ?? 0),
      eventsCacheWrite: Number(eventsRow?.cache_write ?? 0),
      divergentSessionCount: Number(divergentRow?.cnt ?? 0),
    };
  });
}

function isImpossibleTokenTotal(value: number): boolean {
  return !Number.isSafeInteger(value) || value < 0;
}

function tokenParityIssue(
  category: "token_store_divergence" | "token_total_out_of_range",
  object: string,
  objectType: "table" | "unknown"
): StoreIntegrityIssue {
  return { check: "token_parity", category, object, objectType };
}

function classifyTokenParityColumn(
  column: { name: string; usage: number; events: number },
  issues: StoreIntegrityIssue[]
): void {
  const usageImpossible = isImpossibleTokenTotal(column.usage);
  const eventsImpossible = isImpossibleTokenTotal(column.events);
  if (usageImpossible) {
    issues.push(
      tokenParityIssue(
        "token_total_out_of_range",
        `usage_${column.name}`,
        "unknown"
      )
    );
  }
  if (eventsImpossible) {
    issues.push(
      tokenParityIssue(
        "token_total_out_of_range",
        `events_${column.name}`,
        "unknown"
      )
    );
  }
  if (
    !(usageImpossible || eventsImpossible) &&
    column.usage !== column.events
  ) {
    issues.push(
      tokenParityIssue("token_store_divergence", column.name, "unknown")
    );
  }
}

export function classifyTokenParity(
  parity: TokenParityResult,
  issues: StoreIntegrityIssue[]
): void {
  const columns: Array<{ name: string; usage: number; events: number }> = [
    {
      name: "input_tokens",
      usage: parity.usageInput,
      events: parity.eventsInput,
    },
    {
      name: "output_tokens",
      usage: parity.usageOutput,
      events: parity.eventsOutput,
    },
    {
      name: "cache_read_tokens",
      usage: parity.usageCacheRead,
      events: parity.eventsCacheRead,
    },
    {
      name: "cache_write_tokens",
      usage: parity.usageCacheWrite,
      events: parity.eventsCacheWrite,
    },
  ];
  for (const column of columns) {
    classifyTokenParityColumn(column, issues);
  }
  if (isImpossibleTokenTotal(parity.divergentSessionCount)) {
    issues.push(
      tokenParityIssue(
        "token_total_out_of_range",
        "divergent_session_count",
        "unknown"
      )
    );
    return;
  }
  if (parity.divergentSessionCount > 0) {
    issues.push(
      tokenParityIssue("token_store_divergence", "token_events", "table")
    );
  }
}

export function tokenParityCheck(
  reader: TokenParityReader
): StoreIntegrityOptionalCheck {
  return defineStoreIntegrityOptionalCheck({
    name: "token_parity",
    label: "token parity check",
    read: reader.runTokenParityCheck
      ? () => Promise.resolve(reader.runTokenParityCheck?.())
      : undefined,
    schema: TOKEN_PARITY_RESULT_SCHEMA,
    classify: classifyTokenParity,
  });
}
