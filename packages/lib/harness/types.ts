import type { ToolResultState } from "@repo/api/src/types/operation-claims";
import type {
  TokenCostSummary,
  TokenSourceIdentity,
} from "@repo/api/src/types/token-cost-provenance";
import type { HarnessLaunchAttribution } from "./launch-attribution";
import type { NormalizedParseQuality } from "./parse-quality";
import type { ClosedloopResultFacts } from "./tool-result-facts";

export const Harness = {
  Claude: "claude",
  Codex: "codex",
  Cursor: "cursor",
  Copilot: "copilot",
  OpenCode: "opencode",
  Grok: "grok",
} as const;

export type Harness = (typeof Harness)[keyof typeof Harness];

export const HarnessValues = [
  Harness.Claude,
  Harness.Codex,
  Harness.Cursor,
  Harness.Copilot,
  Harness.OpenCode,
  Harness.Grok,
] as const satisfies readonly Harness[];

export type CacheWriteTtl = {
  fiveM: number;
  oneH: number;
};

export type NormalizedTokenCounts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteTtl?: CacheWriteTtl;
  inferred?: boolean;
};

export type NormalizedTokenCountsBare = Omit<NormalizedTokenCounts, "inferred">;

export type NormalizedToolKind = "builtin" | "harness" | "mcp";

export const HarnessImportMode = {
  LiveWatcher: "liveWatcher",
  Historical: "historical",
} as const;
export type HarnessImportMode =
  (typeof HarnessImportMode)[keyof typeof HarnessImportMode];

export const NormalizedDefinitionKind = {
  Command: "command",
  Skill: "skill",
  Subagent: "subagent",
} as const;
export type NormalizedDefinitionKind =
  (typeof NormalizedDefinitionKind)[keyof typeof NormalizedDefinitionKind];

export type NormalizedDefinitionSnapshot = {
  kind: NormalizedDefinitionKind;
  rawName: string;
  normalizedName: string;
  content: string;
  capturedAt: string | null;
};

export type NormalizedInvocationDefinitionEvidence = {
  invocationId: string;
  kind: NormalizedDefinitionKind;
  rawName: string;
  normalizedName: string;
  invokedAt: string;
  content: string;
  definitionHash: string;
  normalizerContractVersion: number;
  definitionFormat: "md";
  sourcePath: string;
  sourceModifiedAt: string;
  capturedAt: string;
  gitProvenance?: NormalizedDefinitionGitProvenance;
};

export type NormalizedToolUse = {
  name: string;
  rawName?: string;
  normalizedName?: string;
  kind?: NormalizedToolKind;
  timestamp: string | null;
  input?: unknown;
  output?: unknown;
  outputFootprintTokens?: number;
  isError?: boolean;
  mcpServer?: string;
  mcpMethod?: string;
  mcpNamespace?: string;
  skillName?: string;
  diffDelta?: { add: number; del: number };
  id?: string;
  providerToolUseId?: string;
  requestKey?: string;
  candidateRequestKeys?: string[];
  requestUnresolved?: true;
  definitionSnapshot?: NormalizedDefinitionSnapshot;
  resultTimestamp?: string | null;
  gitBranch?: string | null;
  subagentId?: string | null;
  resultState?: ToolResultState;
  closedloopResultFacts?: ClosedloopResultFacts;
  shellOperationIds?: string[];
};

export type NormalizedSkillUse = {
  name: string;
  rawName?: string;
  normalizedName?: string;
  timestamp: string | null;
  subagentId?: string | null;
  providerToolUseId?: string;
  definitionSnapshot?: NormalizedDefinitionSnapshot;
  usage?: NormalizedComponentUsage;
};

export type NormalizedSlashCommand = {
  name: string;
  timestamp: string;
  userTurnId?: string;
  rawName?: string;
  normalizedName?: string;
  definitionSnapshot?: NormalizedDefinitionSnapshot;
  usage?: NormalizedComponentUsage;
};

export type NormalizedHookUse = {
  name: string;
  event: string | null;
  command: string | null;
  succeeded: boolean;
  timestamp: string | null;
  stdoutFootprintTokens?: number;
};

export type NormalizedApiError = {
  type?: string | null;
  message?: string | null;
  timestamp: string | null;
};

export type NormalizedToolResultError = {
  content?: string | null;
  timestamp: string | null;
};

export type NormalizedTurnDuration = {
  durationMs: number;
  timestamp: string | null;
};

export type NormalizedMessage = {
  role: "human" | "assistant" | "system";
  timestamp: string | null;
  text: string | null;
  model?: string | null;
  tokens?: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
  isThinking?: boolean;
  isSynthetic?: boolean;
  isForkReplayed?: boolean;
};

export type NormalizedTokenRecord = {
  timestamp: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteTtl?: CacheWriteTtl;
  inferred?: boolean;
  subagentId?: string;
  transportId?: string;
  sourceIdentity?: TokenSourceIdentity;
  costSummary?: TokenCostSummary;
};

export type NormalizedCodexTokenSnapshot = {
  timestamp: string | null;
  model: string;
  lastTokenUsage: NormalizedTokenCountsBare;
  derivedDelta: NormalizedTokenCountsBare;
  drifted: boolean;
};

export type NormalizedDiffStats = {
  filesChanged: number;
  linesAdded: number;
  linesRemoved: number;
};

export type NormalizedPrRef = { number: string; repo?: string; url?: string };

export type NormalizedArtifacts = {
  prs: NormalizedPrRef[];
  issues: Array<{ key: string }>;
  repo: string | null;
};

export type NormalizedPlan = {
  source?: string | null;
  content?: string | null;
  timestamp: string | null;
};

export type NormalizedSubagent = {
  id: string;
  parentId?: string | null;
  childSessionId?: string | null;
  name: string;
  rawName?: string;
  normalizedName?: string;
  type?: string | null;
  task?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  status?: string | null;
  nativeSubagentId?: string | null;
  toolUses?: NormalizedToolUse[];
  tokensByModel?: Record<string, NormalizedTokenCounts>;
  tokenSeries?: NormalizedTokenRecord[];
  definitionSnapshot?: NormalizedDefinitionSnapshot;
  metadata?: Record<string, unknown>;
};

export type CodexRateLimitWindow = {
  used_percent: number | null;
  window_minutes: number | null;
  resets_at: number | null;
};

export type CodexRateLimits = {
  primary: CodexRateLimitWindow | null;
  secondary: CodexRateLimitWindow | null;
};

export type CodexProtocolSupport = {
  referenceRepo: string;
  pinnedCommit: string;
  reviewedOn: string;
  supportedRange: string;
};

export type ClaudeDesktopOrigin = {
  sessionId: string;
  title: string | null;
  scheduledTaskId: string | null;
  archived: boolean;
};

export type NormalizedSession = {
  sessionId: string;
  name: string;
  cwd: string | null;
  model: string | null;
  modelIsFallback?: boolean;
  version: string | null;
  slug: string | null;
  gitBranch: string | null;
  startedAt: string | null;
  endedAt: string | null;
  teams: unknown[];
  userMessages: number;
  assistantMessages: number;
  tokensByModel: Record<string, NormalizedTokenCounts>;
  messageTimestamps: string[];
  toolUses: NormalizedToolUse[];
  importMode?: HarnessImportMode;
  invocationDefinitionEvidence?: NormalizedInvocationDefinitionEvidence[];
  subagents?: NormalizedSubagent[];
  mcpCallEvidence?: NormalizedToolUse[];
  plans?: NormalizedPlan[];
  parseQuality?: NormalizedParseQuality;
  compactions: unknown[];
  worktreeEntries?: NormalizedWorktreeEntry[];
  sessionKind?: string;
  apiErrors: NormalizedApiError[];
  fileModifiedAt: number | null;
  fileCreatedAt?: number;
  turnDurations: NormalizedTurnDuration[];
  entrypoint: string;
  permissionMode: string | null;
  thinkingBlockCount: number;
  toolResultErrors: NormalizedToolResultError[];
  usageExtras: {
    service_tiers: unknown[];
    speeds: unknown[];
    inference_geos: unknown[];
    reasoning_output_tokens: number;
    web_search_requests: number;
    efforts?: string[];
  };
  messages: NormalizedMessage[];
  tokenSeries: NormalizedTokenRecord[];
  codexLastTokenUsage?: NormalizedCodexTokenSnapshot[];
  diffStats: NormalizedDiffStats | null;
  slashCommands: NormalizedSlashCommand[];
  skills: NormalizedSkillUse[];
  hooks: NormalizedHookUse[];
  artifacts: NormalizedArtifacts;
  prLinks: NormalizedPrRef[];
  modelContextWindow?: number | null;
  codexRateLimits?: CodexRateLimits | null;
  codexForkedFromId?: string | null;
  claudeForkedFromSessionId?: string | null;
  codexProtocolSupport?: CodexProtocolSupport;
  endedOnUnrecoveredError?: boolean;
  claudeDesktopOrigin?: ClaudeDesktopOrigin;
  harnessLaunchAttribution?: HarnessLaunchAttribution;
  tokenSeriesTruncation?: NormalizedTokenSeriesTruncation;
  payloadClamped?: true;
};

export type NormalizedTokenSeriesTruncation = {
  droppedRecords: number;
  droppedTokens: NormalizedTokenCountsBare;
};

export function emptyUsageExtras(): NormalizedSession["usageExtras"] {
  return {
    service_tiers: [],
    speeds: [],
    inference_geos: [],
    reasoning_output_tokens: 0,
    web_search_requests: 0,
  };
}

export function emptyArtifacts(): NormalizedArtifacts {
  return { prs: [], issues: [], repo: null };
}

export function createNormalizedSession(
  overrides: Partial<NormalizedSession> & Pick<NormalizedSession, "sessionId">
): NormalizedSession {
  return {
    name: "",
    cwd: null,
    model: null,
    version: null,
    slug: null,
    gitBranch: null,
    startedAt: null,
    endedAt: null,
    teams: [],
    userMessages: 0,
    assistantMessages: 0,
    tokensByModel: {},
    messageTimestamps: [],
    toolUses: [],
    compactions: [],
    apiErrors: [],
    fileModifiedAt: null,
    turnDurations: [],
    entrypoint: "",
    permissionMode: null,
    thinkingBlockCount: 0,
    toolResultErrors: [],
    usageExtras: emptyUsageExtras(),
    messages: [],
    tokenSeries: [],
    diffStats: null,
    slashCommands: [],
    skills: [],
    hooks: [],
    artifacts: emptyArtifacts(),
    prLinks: [],
    ...overrides,
  };
}

function latestTimestamp(
  records: readonly { timestamp: string | null }[]
): string | null {
  let latest: string | null = null;
  for (const record of records) {
    if (record.timestamp && (latest === null || record.timestamp > latest)) {
      latest = record.timestamp;
    }
  }
  return latest;
}

export function deriveEndedOnUnrecoveredError(
  session: Pick<NormalizedSession, "apiErrors" | "messages">
): boolean {
  const lastApiErrorTs = latestTimestamp(session.apiErrors ?? []);
  if (!lastApiErrorTs) {
    return false;
  }
  const lastAssistantTs = latestTimestamp(
    (session.messages ?? []).filter((message) => message.role === "assistant")
  );
  if (!lastAssistantTs) {
    return true;
  }
  return lastApiErrorTs >= lastAssistantTs;
}

export type NormalizedComponentUsage = {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWriteTtl?: CacheWriteTtl;
};

export type NormalizedWorktreeEntry = {
  worktreePath: string;
  worktreeName: string;
  worktreeBranch: string;
  originalCwd: string;
  preEnterOriginalCwd: string;
} & (
  | {
      enteredExisting: true;
    }
  | { originalBranch: string; originalHeadCommit: string }
);

export type NormalizedCompaction = {
  uuid: string | null;
  timestamp: string | null;
  trigger?: string;
  preTokens?: number;
  postTokens?: number;
  cumulativeDroppedTokens?: number;
  durationMs?: number;
};

export type NormalizedDefinitionGitProvenance = {
  repositoryFullName: string;
  repositoryPath: string;
  repositoryCommit: string;
};
