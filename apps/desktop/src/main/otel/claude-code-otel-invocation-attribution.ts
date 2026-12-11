import {
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { ClaudeCodeTranscriptAttribution } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type { Prisma } from "../database/generated/client.js";
import { ClaudeCodeAttributionSource } from "./claude-code-otel-attribution.js";

export type OtelCostAttributionRow = {
  attribution_source: string | null;
  agent_name: string | null;
  skill_name: string | null;
  plugin_name: string | null;
  marketplace_name: string | null;
  mcp_server_name: string | null;
  mcp_tool_name: string | null;
  query_source: string | null;
};

export type OtelNamedInvocation = {
  componentKind: string;
  rawName?: string | null;
  normalizedName?: string | null;
};

export type OtelAttributableInvocation = OtelNamedInvocation & {
  evidenceClass: AgentComponentInvocationEvidenceClass;
  attributionSource: string | null;
};

export type OtelInvocationAttributionTally = {
  costEventRows: number;
  attributedCostEventRows: number;
  nonComponentAttributedRows: number;
  matchedAttributions: number;
  ambiguousAttributions: number;
  unmatchedAttributions: number;
  seatedInvocations: number;
  unjoinableAttributions: number;
  stampedInvocations: number;
};

const JOINABLE_KIND_COLUMNS = [
  {
    column: "agent_name",
    kinds: [AgentComponentInvocationKind.Subagent],
  },
  {
    column: "skill_name",
    kinds: [
      AgentComponentInvocationKind.Skill,
      AgentComponentInvocationKind.Command,
    ],
  },
] as const satisfies readonly {
  column: keyof OtelCostAttributionRow;
  kinds: readonly AgentComponentInvocationKind[];
}[];

const UNJOINABLE_NAME_COLUMNS = [
  "plugin_name",
  "marketplace_name",
  "mcp_server_name",
  "mcp_tool_name",
] as const satisfies readonly (keyof OtelCostAttributionRow)[];

const COMPONENT_NAME_COLUMNS: readonly (keyof OtelCostAttributionRow)[] = [
  ...JOINABLE_KIND_COLUMNS.map((entry) => entry.column),
  ...UNJOINABLE_NAME_COLUMNS,
];

function namesAComponent(row: OtelCostAttributionRow): boolean {
  return COMPONENT_NAME_COLUMNS.some(
    (column) => storedName(row[column]) !== undefined
  );
}

function isHarnessAttributed(row: OtelCostAttributionRow): boolean {
  return row.attribution_source === ClaudeCodeAttributionSource.HarnessOtel;
}

function foldAttributionName(value: string): string {
  const trimmed = value.trim();
  const withoutSlash = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  return withoutSlash.toLowerCase();
}

export function storedName(value: string | null): string | undefined {
  if (value === null) {
    return;
  }
  const folded = foldAttributionName(value);
  return folded.length > 0 ? folded : undefined;
}

export function indexInvocationsByName<T extends OtelNamedInvocation>(
  invocations: readonly T[]
): Map<string, Map<string, T[]>> {
  const byName = new Map<string, Map<string, T[]>>();
  for (const invocation of invocations) {
    const name = storedName(
      invocation.normalizedName ?? invocation.rawName ?? null
    );
    if (name === undefined) {
      continue;
    }
    const byKind = byName.get(name) ?? new Map<string, T[]>();
    const bucket = byKind.get(invocation.componentKind) ?? [];
    bucket.push(invocation);
    byKind.set(invocation.componentKind, bucket);
    byName.set(name, byKind);
  }
  return byName;
}

function distinctAttributions(
  rows: readonly OtelCostAttributionRow[]
): Map<string, { column: keyof OtelCostAttributionRow; name: string }> {
  const seen = new Map<
    string,
    { column: keyof OtelCostAttributionRow; name: string }
  >();
  for (const row of rows) {
    if (!isHarnessAttributed(row)) {
      continue;
    }
    for (const column of COMPONENT_NAME_COLUMNS) {
      const name = storedName(row[column]);
      if (name !== undefined) {
        seen.set(`${column}:${name}`, { column, name });
      }
    }
  }
  return seen;
}

export type OtelInvocationSeat<T> = (input: {
  componentKind: string;
  name: string;
}) => T | undefined;

function seatMissingComponent<T extends OtelAttributableInvocation>(
  seat: OtelInvocationSeat<T> | undefined,
  joinable: (typeof JOINABLE_KIND_COLUMNS)[number],
  name: string,
  tally: OtelInvocationAttributionTally
): T | undefined {
  if (seat === undefined || joinable.kinds.length !== 1) {
    return;
  }
  const seated = seat({ componentKind: joinable.kinds[0], name });
  if (seated === undefined) {
    return;
  }
  tally.seatedInvocations += 1;
  return seated;
}

export function applyOtelInvocationAttribution<
  T extends OtelAttributableInvocation,
>(
  invocations: T[],
  costRows: readonly OtelCostAttributionRow[],
  seat?: OtelInvocationSeat<T>
): OtelInvocationAttributionTally {
  const tally: OtelInvocationAttributionTally = {
    costEventRows: costRows.length,
    attributedCostEventRows: costRows.filter(
      (row) => isHarnessAttributed(row) && namesAComponent(row)
    ).length,
    nonComponentAttributedRows: costRows.filter(
      (row) => isHarnessAttributed(row) && !namesAComponent(row)
    ).length,
    matchedAttributions: 0,
    ambiguousAttributions: 0,
    unmatchedAttributions: 0,
    seatedInvocations: 0,
    unjoinableAttributions: 0,
    stampedInvocations: 0,
  };
  const attributions = distinctAttributions(costRows);
  if (attributions.size === 0) {
    return tally;
  }
  const byName = indexInvocationsByName(invocations);
  const stamped = new Set<T>();
  for (const { column, name } of attributions.values()) {
    const joinable = JOINABLE_KIND_COLUMNS.find(
      (entry) => entry.column === column
    );
    if (!joinable) {
      tally.unjoinableAttributions += 1;
      continue;
    }
    const byKind = byName.get(name);
    const matchedKinds = matchedKindsFor(joinable, byKind);
    if (matchedKinds.length === 0) {
      const seated = seatMissingComponent(seat, joinable, name, tally);
      if (seated === undefined) {
        tally.unmatchedAttributions += 1;
        continue;
      }
      invocations.push(seated);
      stamped.add(seated);
      continue;
    }
    if (matchedKinds.length > 1) {
      tally.ambiguousAttributions += 1;
      continue;
    }
    tally.matchedAttributions += 1;
    for (const invocation of byKind?.get(matchedKinds[0]) ?? []) {
      invocation.attributionSource =
        AgentComponentInvocationAttributionSource.HarnessOtel;
      if (
        invocation.evidenceClass === AgentComponentInvocationEvidenceClass.None
      ) {
        invocation.evidenceClass =
          AgentComponentInvocationEvidenceClass.OtelCounter;
      }
      stamped.add(invocation);
    }
  }
  tally.stampedInvocations = stamped.size;
  return tally;
}

export function otelInvocationAttributionReport(
  sessionId: string,
  tally: OtelInvocationAttributionTally
): string | undefined {
  if (tally.attributedCostEventRows === 0) {
    return;
  }
  return `otel_invocation_attribution ${sessionId}: stamped ${tally.stampedInvocations} invocation(s) from ${tally.matchedAttributions} matched attribution(s); seated=${tally.seatedInvocations} unmatched=${tally.unmatchedAttributions} ambiguous=${tally.ambiguousAttributions} unjoinable=${tally.unjoinableAttributions} over ${tally.attributedCostEventRows}/${tally.costEventRows} component-attributed cost row(s), ${tally.nonComponentAttributedRows} attributed on query_source alone (ISS-7481: collided rows are preserved rather than stored, so these are lower bounds)`;
}

export async function stampOtelInvocationAttribution<
  T extends OtelAttributableInvocation,
>(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  sessionId: string,
  invocations: T[],
  log: (message: string) => void,
  seat?: OtelInvocationSeat<T>
): Promise<OtelInvocationAttributionTally> {
  const rows = await tx.$queryRawUnsafe<OtelCostAttributionRow[]>(
    `SELECT attribution_source, agent_name, skill_name, plugin_name,
            marketplace_name, mcp_server_name, mcp_tool_name, query_source
       FROM claude_code_cost_event
      WHERE session_id = $1`,
    sessionId
  );
  const tally = applyOtelInvocationAttribution(invocations, rows, seat);
  const report = otelInvocationAttributionReport(sessionId, tally);
  if (report) {
    log(report);
  }
  return tally;
}

function matchedKindsFor<T>(
  joinable: (typeof JOINABLE_KIND_COLUMNS)[number],
  byKind: Map<string, T[]> | undefined
): AgentComponentInvocationKind[] {
  return joinable.kinds.filter((kind) => byKind?.has(kind));
}

export function transcriptAttributionFor<T extends OtelNamedInvocation>(
  column: (typeof JOINABLE_KIND_COLUMNS)[number]["column"],
  harnessName: string | null | undefined,
  byName: Map<string, Map<string, T[]>>,
  isSeated: (invocation: T) => boolean
): ClaudeCodeTranscriptAttribution | undefined {
  const name = storedName(harnessName ?? null);
  const joinable = JOINABLE_KIND_COLUMNS.find(
    (entry) => entry.column === column
  );
  if (name === undefined || joinable === undefined) {
    return;
  }
  const byKind = byName.get(name);
  const matchedKinds = matchedKindsFor(joinable, byKind);
  if (matchedKinds.length === 0) {
    return ClaudeCodeTranscriptAttribution.Unmatched;
  }
  if (matchedKinds.length > 1) {
    return ClaudeCodeTranscriptAttribution.Ambiguous;
  }
  const rows = byKind?.get(matchedKinds[0]) ?? [];
  return rows.every(isSeated)
    ? ClaudeCodeTranscriptAttribution.Seated
    : ClaudeCodeTranscriptAttribution.Matched;
}

export const OTEL_JOINABLE_INVOCATION_KINDS: readonly AgentComponentInvocationKind[] =
  JOINABLE_KIND_COLUMNS.flatMap((entry) => entry.kinds);
