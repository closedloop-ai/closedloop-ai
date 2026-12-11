import {
  AGENT_COMPONENT_INVOCATION_MAX_COST,
  AGENT_COMPONENT_INVOCATION_MAX_TOKENS,
  LINE_BEARING_INVOCATION_KINDS,
  USAGE_BEARING_INVOCATION_KINDS,
} from "@repo/api/src/types/agent-component-invocation";
import { AGENT_COMPONENT_INVOCATION_MAX_LINES } from "@repo/api/src/types/agent-component-invocation-lines";
import { z } from "zod";
import type { StoreIntegrityIssue } from "../telemetry/telemetry-protocol.js";
import {
  defineStoreIntegrityOptionalCheck,
  type StoreIntegrityOptionalCheck,
} from "./database-integrity/store-integrity-probe.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type InvocationTelemetryIntegrityCounts = {
  outOfRangeTokenRows: number;
  outOfRangeCostRows: number;
  nonSubagentUsageRows: number;
  invalidLineRows: number;
};

export type InvocationTelemetryReader = {
  runInvocationTelemetryIntegrityCheck?(): Promise<InvocationTelemetryIntegrityCounts>;
};

const invocationTelemetryIntegrityShape = {
  outOfRangeTokenRows: z.number().int().nonnegative(),
  outOfRangeCostRows: z.number().int().nonnegative(),
  nonSubagentUsageRows: z.number().int().nonnegative(),
  invalidLineRows: z.number().int().nonnegative(),
} satisfies Record<keyof InvocationTelemetryIntegrityCounts, z.ZodTypeAny>;

export const INVOCATION_TELEMETRY_INTEGRITY_SCHEMA = z.object(
  invocationTelemetryIntegrityShape
);

/**
 * Count the stored invocation rows whose per-invocation telemetry is IMPOSSIBLE
 * rather than merely absent. Content-free by construction: it returns three
 * counts and never a row value.
 *
 * @param maxTokens largest token count a safe-integer JSON number can carry
 * @param maxCost largest value the cloud `numeric(14, 6)` cost column can hold
 * @param subagentKind the one `component_kind` allowed to carry turn usage
 */
export function invocationTelemetryIntegritySql(
  maxTokens: number,
  maxCost: number,
  usageBearingKinds: readonly string[],
  lineBearingKinds: readonly string[],
  maxLines: number
): string {
  const tokenColumns = [
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "footprint_tokens",
  ];
  const outOfRangeToken = tokenColumns
    .map(
      (column) =>
        `(${column} IS NOT NULL AND (${column} < 0 OR ${column} > ${maxTokens}))`
    )
    .join(" OR ");
  const usagePresent = ["model", ...tokenColumns.slice(0, 4)]
    .concat("estimated_cost")
    .map((column) => `${column} IS NOT NULL`)
    .join(" OR ");
  const lineColumns = ["lines_added", "lines_removed"];
  const impossibleLine = lineColumns
    .map(
      (column) =>
        `(${column} IS NOT NULL AND (${column} < 0 OR ${column} > ${maxLines} OR ${column} != CAST(${column} AS INTEGER)))`
    )
    .join(" OR ");
  const halfWrittenLine = "((lines_added IS NULL) != (lines_removed IS NULL))";
  const lineOnForeignKind = `(component_kind NOT IN (${lineBearingKinds
    .map((kind) => `'${kind}'`)
    .join(", ")}) AND (lines_added IS NOT NULL OR lines_removed IS NOT NULL))`;
  return `SELECT
      SUM(CASE WHEN ${impossibleLine} OR ${halfWrittenLine} OR ${lineOnForeignKind}
               THEN 1 ELSE 0 END) AS invalid_line_rows,
      SUM(CASE WHEN ${outOfRangeToken} THEN 1 ELSE 0 END) AS out_of_range_token_rows,
      SUM(CASE WHEN estimated_cost IS NOT NULL
                AND (estimated_cost < 0 OR estimated_cost > ${maxCost})
               THEN 1 ELSE 0 END) AS out_of_range_cost_rows,
      SUM(CASE WHEN component_kind NOT IN (${usageBearingKinds
        .map((kind) => `'${kind}'`)
        .join(", ")}) AND (${usagePresent})
               THEN 1 ELSE 0 END) AS non_subagent_usage_rows
    FROM agent_component_invocations`;
}

export function runInvocationTelemetryIntegrityCheck(
  prisma: DesktopPrisma
): Promise<InvocationTelemetryIntegrityCounts> {
  return prisma.read(async (reader) => {
    const [row] = await reader.$queryRawUnsafe<
      {
        out_of_range_token_rows: bigint | number | null;
        out_of_range_cost_rows: bigint | number | null;
        non_subagent_usage_rows: bigint | number | null;
        invalid_line_rows: bigint | number | null;
      }[]
    >(
      invocationTelemetryIntegritySql(
        AGENT_COMPONENT_INVOCATION_MAX_TOKENS,
        AGENT_COMPONENT_INVOCATION_MAX_COST,
        [...USAGE_BEARING_INVOCATION_KINDS],
        [...LINE_BEARING_INVOCATION_KINDS],
        AGENT_COMPONENT_INVOCATION_MAX_LINES
      )
    );
    return {
      outOfRangeTokenRows: Number(row?.out_of_range_token_rows ?? 0),
      outOfRangeCostRows: Number(row?.out_of_range_cost_rows ?? 0),
      nonSubagentUsageRows: Number(row?.non_subagent_usage_rows ?? 0),
      invalidLineRows: Number(row?.invalid_line_rows ?? 0),
    };
  });
}

export function classifyInvocationTelemetry(
  counts: InvocationTelemetryIntegrityCounts,
  issues: StoreIntegrityIssue[]
): void {
  const offenders: Array<{ count: number; object: string }> = [
    { count: counts.outOfRangeTokenRows, object: "token_counts" },
    { count: counts.outOfRangeCostRows, object: "estimated_cost" },
    { count: counts.nonSubagentUsageRows, object: "component_kind" },
    { count: counts.invalidLineRows, object: "line_attribution" },
  ];
  for (const offender of offenders) {
    if (offender.count > 0) {
      issues.push({
        check: "invocation_telemetry",
        category: "invocation_telemetry_out_of_range",
        object: offender.object,
        objectType: "unknown",
      });
    }
  }
}

export function invocationTelemetryCheck(
  reader: InvocationTelemetryReader
): StoreIntegrityOptionalCheck {
  return defineStoreIntegrityOptionalCheck({
    name: "invocation_telemetry",
    label: "invocation telemetry integrity check",
    read: reader.runInvocationTelemetryIntegrityCheck
      ? () => Promise.resolve(reader.runInvocationTelemetryIntegrityCheck?.())
      : undefined,
    schema: INVOCATION_TELEMETRY_INTEGRITY_SCHEMA,
    classify: classifyInvocationTelemetry,
  });
}
