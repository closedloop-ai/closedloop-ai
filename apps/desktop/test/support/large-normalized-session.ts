import {
  emptyUsageExtras,
  type NormalizedSession,
} from "../../src/main/collectors/types.js";

const ISO_BASE = Date.parse("2026-06-07T10:00:00.000Z");

function ts(offsetSeconds: number): string {
  return new Date(ISO_BASE + offsetSeconds * 1000).toISOString();
}

export const LARGE_SESSION_EVENT_CATEGORIES = 6;

export function makeLargeNormalizedSession(
  perCategory: number,
  sessionId = "batch-insert-session"
): NormalizedSession {
  let t = 0;
  const next = () => ts(t++);

  const messageTimestamps = Array.from({ length: perCategory }, () => next());
  const toolUses = Array.from({ length: perCategory }, (_, i) => ({
    name: "Bash",
    timestamp: next(),
    input: { command: `echo ${i}` },
    id: `toolu_${i}`,
  }));
  const turnDurations = Array.from({ length: perCategory }, (_, i) => ({
    timestamp: next(),
    durationMs: 100 + i,
  }));
  const apiErrors = Array.from({ length: perCategory }, (_, i) => ({
    timestamp: next(),
    message: `api error ${i}`,
    type: "overloaded",
  }));
  const toolResultErrors = Array.from({ length: perCategory }, (_, i) => ({
    timestamp: next(),
    content: `tool result error ${i}`,
  }));
  const compactions = Array.from({ length: perCategory }, (_, i) => ({
    uuid: `compaction-${i}`,
    timestamp: next(),
  }));
  const tokenSeries = Array.from({ length: perCategory }, (_, i) => ({
    timestamp: next(),
    model: "claude-sonnet-4-5",
    input: 10 + i,
    output: 5 + i,
    cacheRead: i,
    cacheWrite: i,
  }));

  return {
    sessionId,
    name: "Batch insert session",
    cwd: "/workspace/test",
    model: "claude-sonnet-4-5",
    version: "1.0.0",
    slug: null,
    gitBranch: "main",
    startedAt: ts(0),
    endedAt: ts(t + 10),
    teams: [],
    userMessages: 1,
    assistantMessages: 1,
    tokensByModel: {
      "claude-sonnet-4-5": {
        input: 100,
        output: 50,
        cacheRead: 10,
        cacheWrite: 5,
      },
    },
    messageTimestamps,
    toolUses: toolUses as NormalizedSession["toolUses"],
    compactions: compactions as NormalizedSession["compactions"],
    apiErrors: apiErrors as NormalizedSession["apiErrors"],
    fileModifiedAt: null,
    turnDurations: turnDurations as NormalizedSession["turnDurations"],
    entrypoint: "claude",
    permissionMode: null,
    thinkingBlockCount: 0,
    toolResultErrors: toolResultErrors as NormalizedSession["toolResultErrors"],
    usageExtras: emptyUsageExtras(),
    messages: [],
    skills: [],
    hooks: [],
    tokenSeries,
    diffStats: null,
    slashCommands: [],
    artifacts: { prs: [], issues: [], repo: null },
    prLinks: [],
  };
}
