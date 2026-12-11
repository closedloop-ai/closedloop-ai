import {
  DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_PLUGIN_ROWS,
  type DesktopClaudeCodePluginTelemetryInput,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type { DesktopPrismaReadClient } from "../database/prisma-client.js";
import type { ClaudeCodeMeasureBreakdown } from "./claude-code-telemetry-measures.js";

export async function loadSessionPlugins(
  client: DesktopPrismaReadClient,
  sessionId: string
): Promise<ClaudeCodeMeasureBreakdown<DesktopClaudeCodePluginTelemetryInput>> {
  const grouped = await client.claudeCodePluginEvent.groupBy({
    by: ["pluginKey", "pluginName", "pluginVersion", "marketplaceName"],
    where: { sessionId },
    orderBy: [{ pluginKey: "asc" }],
    take: DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_PLUGIN_ROWS + 1,
  });
  return {
    truncated: grouped.length > DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_PLUGIN_ROWS,
    rows: grouped
      .slice(0, DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_PLUGIN_ROWS)
      .map((row) => ({
        pluginKey: row.pluginKey,
        ...(row.pluginName === null ? {} : { pluginName: row.pluginName }),
        ...(row.pluginVersion === null
          ? {}
          : { pluginVersion: row.pluginVersion }),
        ...(row.marketplaceName === null
          ? {}
          : { marketplaceName: row.marketplaceName }),
      })),
  };
}
