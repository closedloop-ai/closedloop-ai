import { withDb } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { toLocalDateOnly } from "@/lib/date-only";
import { toNumber } from "@/lib/prisma-number";
import { displayUserName } from "@/lib/user-display-name";
import { roundCost } from "./coercion";
import { toBasicUser } from "./projections";
import {
  type AgentSessionExportRecord,
  agentSessionExportSelect,
} from "./records";

export type AgentSessionCsvExportRow = {
  date: string;
  user: string;
  team: string;
  project: string;
  harnessType: string;
  model: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  estimatedCost: number;
};

export function toCsvExportRows(
  record: AgentSessionExportRecord
): AgentSessionCsvExportRow[] {
  const creator = record.artifact.createdBy;
  const teamNames = (creator?.teamMemberships ?? [])
    .map((membership) => membership.team.name)
    .filter(Boolean)
    .join(", ");
  const baseRow = {
    date: toLocalDateOnly(record.sessionStartedAt, record.deviceTimeZone),
    user: creator ? displayUserName(toBasicUser(creator)) : "Unattributed",
    team: teamNames || "Unattributed",
    project: record.artifact.project?.name ?? "Unattributed",
    harnessType: record.harness,
  };

  if (record.tokenUsageByModel.length === 0) {
    return [
      {
        ...baseRow,
        model: record.model ?? "Unknown",
        sessionCount: 1,
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        estimatedCost: 0,
      },
    ];
  }

  return record.tokenUsageByModel.map((usage) => ({
    ...baseRow,
    model: usage.model,
    sessionCount: 1,
    inputTokens: toNumber(usage.inputTokens),
    outputTokens: toNumber(usage.outputTokens),
    cacheCreationTokens: toNumber(usage.cacheWriteTokens),
    cacheReadTokens: toNumber(usage.cacheReadTokens),
    estimatedCost: toNumber(usage.estimatedCost),
  }));
}

const EXPORT_BATCH_SIZE = 1000;

function aggregateCsvExportRow(
  aggregated: Map<string, AgentSessionCsvExportRow>,
  session: AgentSessionExportRecord
): void {
  const userKey = session.artifact.createdBy?.id ?? "unattributed";
  for (const row of toCsvExportRows(session)) {
    const key = [
      row.date,
      userKey,
      row.team,
      row.project,
      row.harnessType,
      row.model,
    ].join("::");
    const current = aggregated.get(key);
    if (!current) {
      aggregated.set(key, row);
      continue;
    }
    current.sessionCount += 1;
    current.inputTokens += row.inputTokens;
    current.outputTokens += row.outputTokens;
    current.cacheCreationTokens += row.cacheCreationTokens;
    current.cacheReadTokens += row.cacheReadTokens;
    current.estimatedCost = roundCost(
      current.estimatedCost + row.estimatedCost
    );
  }
}

function sortCsvExportRows(
  aggregated: Map<string, AgentSessionCsvExportRow>
): AgentSessionCsvExportRow[] {
  return [...aggregated.entries()]
    .sort(([leftKey, left], [rightKey, right]) => {
      if (left.date !== right.date) {
        return right.date.localeCompare(left.date);
      }
      if (left.user !== right.user) {
        return left.user.localeCompare(right.user);
      }
      if (left.model !== right.model) {
        return left.model.localeCompare(right.model);
      }
      return leftKey < rightKey ? -1 : 1;
    })
    .map(([, row]) => row);
}

export async function collectAggregatedCsvExportRows(
  organizationId: string,
  sessionIds: readonly string[]
): Promise<AgentSessionCsvExportRow[]> {
  const aggregated = new Map<string, AgentSessionCsvExportRow>();
  for (const chunk of chunksOf([...sessionIds], EXPORT_BATCH_SIZE)) {
    const batch = await withDb((db) =>
      db.sessionDetail.findMany({
        where: {
          artifactId: { in: chunk },
          artifact: { is: { organizationId } },
        },
        select: agentSessionExportSelect,
      })
    );
    for (const session of batch) {
      aggregateCsvExportRow(aggregated, session);
    }
  }
  return sortCsvExportRows(aggregated);
}
