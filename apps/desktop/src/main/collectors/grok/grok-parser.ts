import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  buildHarnessLaunchAttribution,
  LaunchThreadSource,
} from "@repo/lib/harness/launch-attribution";
import { stampFileCreatedAt } from "../file-created-at.js";
import {
  baseName,
  collectArtifacts,
  noteTimestamp,
} from "../parsing/parser-utils.js";
import {
  createNormalizedSession,
  emptyArtifacts,
  type NormalizedMessage,
  type NormalizedSession,
} from "../types.js";
import {
  type GrokChatHistoryPrompts,
  readGrokChatHistoryPrompts,
} from "./grok-chat-history.js";
import {
  GROK_CHAT_HISTORY_FILE,
  GROK_SUMMARY_FILE,
  GROK_UPDATES_FILE,
  GROK_USAGE_FILE,
  grokSessionDirFromSource,
  grokSessionIdFromSource,
} from "./grok-home.js";
import {
  type GrokSummary,
  grokSummarySchema,
  grokUsageFileSchema,
} from "./grok-schemas.js";
import { grokTokensByModel } from "./grok-tokens.js";
import {
  applyGrokUpdateLine,
  createGrokUpdatesAccumulator,
  type GrokUpdatesAccumulator,
} from "./grok-updates.js";

export const GROK_ENTRYPOINT = "grok";

const COLLECTOR_IMPORT_FAILED_PREFIX = "collector grok import failed";
const GROK_SUBAGENT_SESSION_KIND = "subagent";

export async function parseGrokSession(
  source: string,
  log: (message: string) => void = () => undefined
): Promise<NormalizedSession | null> {
  const dir = grokSessionDirFromSource(source);
  const summary = readJson(
    path.join(dir, GROK_SUMMARY_FILE),
    grokSummarySchema
  );
  const usage = readJson(path.join(dir, GROK_USAGE_FILE), grokUsageFileSchema);
  const acc = createGrokUpdatesAccumulator();
  const updatesPath = path.join(dir, GROK_UPDATES_FILE);
  if (fs.existsSync(updatesPath)) {
    const rl = readline.createInterface({
      input: fs.createReadStream(updatesPath, { encoding: "utf8" }),
      crlfDelay: Number.POSITIVE_INFINITY,
    });
    for await (const line of rl) {
      applyGrokUpdateLine(acc, line);
    }
  }
  const prompts = await chatHistoryFallback(dir, acc);
  noteTimestamp(acc, summary?.created_at);
  noteTimestamp(acc, summary?.last_active_at ?? summary?.updated_at);
  if (!acc.firstTimestamp) {
    return null;
  }

  const sessionId = grokSessionIdFromSource(source);
  const cwd = summary?.info.cwd || null;
  const model =
    summary?.current_model_id || usage?.session?.primaryModelId || null;
  const { tokensByModel, droppedModels } = grokTokensByModel(usage, model);
  for (const dropped of droppedModels) {
    log(
      `${COLLECTOR_IMPORT_FAILED_PREFIX}: dropped token usage for model ${dropped} from ${path.join(dir, GROK_USAGE_FILE)}; its cache counts exceed its input, so it is omitted from this import`
    );
  }
  const placed = placeChatHistoryPrompts(acc, prompts);
  const session = createNormalizedSession({
    sessionId,
    name: cwd ? baseName(cwd) : sessionId,
    cwd,
    model,
    gitBranch: summary?.head_branch || null,
    startedAt: acc.firstTimestamp,
    endedAt: acc.lastTimestamp,
    userMessages: acc.userMessages || prompts.prompts.length,
    assistantMessages: acc.assistantMessages,
    tokensByModel: { ...tokensByModel },
    messageTimestamps: withPromptTimestamps(acc.messageTimestamps, placed),
    toolUses: acc.toolUses,
    entrypoint: GROK_ENTRYPOINT,
    thinkingBlockCount: acc.thinkingBlockCount,
    messages: withChatHistoryPrompts(acc.messages, placed),
    artifacts:
      acc.toolUses.length > 0
        ? collectArtifacts(acc.toolUses, cwd)
        : emptyArtifacts(),
    ...sessionKindOf(summary),
    ...launchAttributionOf(summary),
    parseQuality: {
      totalLines: acc.totalLines + prompts.totalLines,
      malformedLines: acc.malformedLines + prompts.malformedLines,
      truncatedFinalLine: acc.lastLineMalformed,
      ...(acc.unknownRecords > 0 ? { unknownRecords: acc.unknownRecords } : {}),
    },
  });
  stampSourceFile(session, updatesPath);
  return session;
}

function chatHistoryFallback(
  dir: string,
  acc: GrokUpdatesAccumulator
): Promise<GrokChatHistoryPrompts> {
  if (acc.userMessages > 0) {
    return Promise.resolve({ prompts: [], totalLines: 0, malformedLines: 0 });
  }
  return readGrokChatHistoryPrompts(path.join(dir, GROK_CHAT_HISTORY_FILE));
}

function sessionKindOf(
  summary: GrokSummary | null
): Pick<NormalizedSession, "sessionKind"> {
  return summary?.session_kind ? { sessionKind: summary.session_kind } : {};
}

function launchAttributionOf(
  summary: GrokSummary | null
): Pick<NormalizedSession, "harnessLaunchAttribution"> {
  const parentThreadId = summary?.parent_session_id || undefined;
  const spawned =
    summary?.session_kind === GROK_SUBAGENT_SESSION_KIND || !!parentThreadId;
  if (!spawned) {
    return {};
  }
  const attribution = buildHarnessLaunchAttribution({
    threadSource: LaunchThreadSource.Subagent,
    parentThreadId,
  });
  return attribution ? { harnessLaunchAttribution: attribution } : {};
}

function stampSourceFile(session: NormalizedSession, filePath: string): void {
  try {
    const stats = fs.statSync(filePath);
    session.fileModifiedAt = stats.mtimeMs;
    stampFileCreatedAt(session, stats);
  } catch {}
}

function readJson<T>(
  filePath: string,
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  }
): T | null {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function placeChatHistoryPrompts(
  acc: GrokUpdatesAccumulator,
  { prompts }: GrokChatHistoryPrompts
): PlacedPrompts {
  const humanTurns = acc.turnStartTimestamps
    .map((_, turn) => turn)
    .filter((turn) => !acc.hostTurnIndexes.has(turn));
  const timed: TimedPrompt[] = [];
  const untimed: NormalizedMessage[] = [];
  for (const [order, { message, promptIndex }] of prompts.entries()) {
    const turn = promptIndex ?? humanTurns[order];
    const timestamp =
      turn === undefined ? null : (acc.turnStartTimestamps[turn] ?? null);
    const at = epochMs(timestamp);
    if (Number.isFinite(at)) {
      timed.push({ message: { ...message, timestamp }, at, order });
    } else {
      untimed.push(message);
    }
  }
  timed.sort((a, b) => a.at - b.at || a.order - b.order);
  return { timed, untimed };
}

function withChatHistoryPrompts(
  messages: NormalizedMessage[],
  { timed, untimed }: PlacedPrompts
): NormalizedMessage[] {
  if (timed.length === 0 && untimed.length === 0) {
    return messages;
  }
  const merged: NormalizedMessage[] = [];
  let next = 0;
  for (const message of messages) {
    const at = epochMs(message.timestamp);
    let head = timed[next];
    while (head && Number.isFinite(at) && head.at <= at) {
      merged.push(head.message);
      next++;
      head = timed[next];
    }
    merged.push(message);
  }
  merged.push(...timed.slice(next).map(({ message }) => message), ...untimed);
  return merged;
}

function withPromptTimestamps(
  timestamps: string[],
  { timed }: PlacedPrompts
): string[] {
  if (timed.length === 0) {
    return timestamps;
  }
  const all = [...timestamps];
  for (const { message } of timed) {
    if (message.timestamp) {
      all.push(message.timestamp);
    }
  }
  return all
    .map((iso, order) => {
      const at = epochMs(iso);
      return {
        iso,
        at: Number.isFinite(at) ? at : Number.MAX_SAFE_INTEGER,
        order,
      };
    })
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .map(({ iso }) => iso);
}

type TimedPrompt = {
  message: NormalizedMessage;
  at: number;
  order: number;
};

type PlacedPrompts = {
  timed: TimedPrompt[];
  untimed: NormalizedMessage[];
};

function epochMs(timestamp: string | null | undefined): number {
  return timestamp ? Date.parse(timestamp) : Number.NaN;
}
