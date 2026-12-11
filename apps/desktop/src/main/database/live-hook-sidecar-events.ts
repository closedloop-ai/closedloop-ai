import type {
  SubagentScanResult,
  SubagentToolUseRecord,
} from "../collectors/parsing/subagent-scanner.js";
import { safeJsonParse } from "./db-helpers.js";
import { deterministicEventId } from "./deterministic-event-id.js";
import type { Prisma } from "./generated/client.js";
import { importToolPayloadWithinCap } from "./import-metadata-builders.js";

export async function reconcileLiveHookSidecarEvents(
  tx: Prisma.TransactionClient,
  input: {
    sessionId: string;
    agentId: string;
    scan: SubagentScanResult;
  }
): Promise<{ unplaceableToolUses: number }> {
  const conflictedToolUseIds = new Set(input.scan.conflictedToolUseIds);
  if (conflictedToolUseIds.size > 0) {
    const storedEvents = await tx.event.findMany({
      where: {
        sessionId: input.sessionId,
        agentId: input.agentId,
        eventType: "PostToolUse",
      },
      select: { id: true, data: true },
    });
    const conflictingEventIds = storedEvents.flatMap((event) => {
      const data = event.data ? safeJsonParse(event.data) : null;
      const toolUseId = data?.tool_use_id;
      return typeof toolUseId === "string" &&
        conflictedToolUseIds.has(toolUseId)
        ? [event.id]
        : [];
    });
    if (conflictingEventIds.length > 0) {
      await tx.event.deleteMany({ where: { id: { in: conflictingEventIds } } });
    }
  }

  let unplaceableToolUses = 0;
  for (const toolUse of input.scan.toolUses) {
    if (toolUse.toolName && !toolUse.timestamp) {
      unplaceableToolUses += 1;
    }
    if (!(toolUse.toolName && toolUse.timestamp)) {
      continue;
    }
    const data = sidecarToolEventData(toolUse);
    const eventId = deterministicEventId(
      input.sessionId,
      "PostToolUse",
      toolUse.timestamp,
      toolUse.toolName,
      toolUse.toolUseId
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO events
         (id, session_id, agent_id, event_type, tool_name, summary, data, created_at)
       VALUES ($1, $2, $3, 'PostToolUse', $4, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         agent_id = excluded.agent_id,
         event_type = excluded.event_type,
         tool_name = excluded.tool_name,
         summary = excluded.summary,
         data = excluded.data,
         created_at = excluded.created_at`,
      eventId,
      input.sessionId,
      input.agentId,
      toolUse.toolName,
      data,
      toolUse.timestamp
    );
  }
  return { unplaceableToolUses };
}

function parseScannedToolValue(value: string | null): unknown | undefined {
  if (value === null) {
    return undefined;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function scannedToolInput(value: unknown): unknown {
  return value === null ? undefined : value;
}

export function sidecarToolEventData(
  toolUse: Pick<
    SubagentToolUseRecord,
    | "toolName"
    | "toolUseId"
    | "input"
    | "output"
    | "resultTimestamp"
    | "isError"
  >
): string | null {
  const toolInput = scannedToolInput(toolUse.input);
  const toolOutput = parseScannedToolValue(toolUse.output);
  const base: Record<string, unknown> = {
    tool_name: toolUse.toolName,
    ...(toolUse.toolUseId === null ? {} : { tool_use_id: toolUse.toolUseId }),
    ...(toolUse.resultTimestamp === null
      ? {}
      : { resultTimestamp: toolUse.resultTimestamp }),
    ...(toolUse.isError === null ? {} : { isError: toolUse.isError }),
  };
  const detail: Record<string, unknown> = {
    ...(toolInput === undefined ? {} : { tool_input: toolInput }),
    ...(toolOutput === undefined ? {} : { tool_response: toolOutput }),
  };
  return importToolPayloadWithinCap(base, detail);
}
