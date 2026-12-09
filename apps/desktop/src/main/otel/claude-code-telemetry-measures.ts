import type {
  DesktopClaudeCodeActiveTimeTelemetryInput,
  DesktopClaudeCodeLinesOfCodeTelemetryInput,
  DesktopClaudeCodeSessionIdentityTelemetryInput,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import {
  DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS,
  DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type { DesktopPrismaReadClient } from "../database/prisma-client.js";
import { secondsDecimalText } from "./claude-code-telemetry-decimal.js";

export type ClaudeCodeMeasureBreakdown<TRow> = {
  rows: TRow[];
  truncated: boolean;
};

export async function loadSessionActiveTime(
  client: DesktopPrismaReadClient,
  sessionId: string
): Promise<
  ClaudeCodeMeasureBreakdown<DesktopClaudeCodeActiveTimeTelemetryInput>
> {
  const grouped = await client.claudeCodeActiveTime.groupBy({
    by: ["activityType"],
    where: { sessionId },
    _sum: { seconds: true },
    orderBy: [{ _sum: { seconds: "desc" } }, { activityType: "asc" }],
    take: DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS + 1,
  });
  let truncated =
    grouped.length > DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS;
  const rows: DesktopClaudeCodeActiveTimeTelemetryInput[] = [];
  for (const row of grouped.slice(
    0,
    DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS
  )) {
    const seconds = secondsDecimalText(row._sum.seconds);
    if (seconds === undefined) {
      truncated = true;
      continue;
    }
    rows.push({ activityType: row.activityType, seconds });
  }
  return { rows, truncated };
}

export async function loadSessionLinesOfCode(
  client: DesktopPrismaReadClient,
  sessionId: string
): Promise<
  ClaudeCodeMeasureBreakdown<DesktopClaudeCodeLinesOfCodeTelemetryInput>
> {
  const grouped = await client.claudeCodeLinesOfCode.groupBy({
    by: ["model", "changeType"],
    where: { sessionId },
    _sum: { lineCount: true },
    orderBy: [{ model: "asc" }, { changeType: "asc" }],
    take: DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS + 1,
  });
  let truncated =
    grouped.length > DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS;
  const rows: DesktopClaudeCodeLinesOfCodeTelemetryInput[] = [];
  for (const row of grouped.slice(
    0,
    DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS
  )) {
    const lineCount = nonNegativeBigIntText(row._sum.lineCount);
    if (lineCount === undefined) {
      truncated = true;
      continue;
    }
    rows.push({
      model: row.model,
      changeType: row.changeType,
      lineCount,
    });
  }
  return { rows, truncated };
}

export async function loadSessionIdentity(
  client: DesktopPrismaReadClient,
  sessionId: string
): Promise<DesktopClaudeCodeSessionIdentityTelemetryInput | undefined> {
  const row = await client.claudeCodeSessionIdentity.findUnique({
    where: { sessionId },
    select: {
      organizationId: true,
      identitySource: true,
      terminalType: true,
      appVersion: true,
      appEntrypoint: true,
    },
  });
  if (!row) {
    return undefined;
  }
  return {
    organizationId: row.organizationId ?? undefined,
    identitySource: row.identitySource ?? undefined,
    terminalType: row.terminalType ?? undefined,
    appVersion: row.appVersion ?? undefined,
    appEntrypoint: row.appEntrypoint ?? undefined,
  };
}

function nonNegativeBigIntText(value: bigint | null): string | undefined {
  if (value === null || value < 0n) {
    return undefined;
  }
  return value.toString();
}
