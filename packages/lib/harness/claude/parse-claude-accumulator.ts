import type {
  NormalizedApiError,
  NormalizedCompaction,
  NormalizedHookUse,
  NormalizedMessage,
  NormalizedPlan,
  NormalizedPrRef,
  NormalizedSlashCommand,
  NormalizedSubagent,
  NormalizedToolResultError,
  NormalizedToolUse,
  NormalizedTurnDuration,
  NormalizedWorktreeEntry,
} from "../types";
import type { ClaudeLineageReplay } from "./fork-replay";
import type { ClaudeDelegation } from "./parse-claude-delegations";
import type { ScheduledPromptRegistration } from "./prompt-injection";

export const SYNTHETIC_MODEL = "<synthetic>";

export const ClaudeRecordType = {
  Assistant: "assistant",
  User: "user",
  Attachment: "attachment",
  AiTitle: "ai-title",
  LastPrompt: "last-prompt",
  Mode: "mode",
  PermissionMode: "permission-mode",
  PrLink: "pr-link",
  FileHistorySnapshot: "file-history-snapshot",
  System: "system",
  QueueOperation: "queue-operation",
  WorktreeState: "worktree-state",
  Relocated: "relocated",
  AgentSetting: "agent-setting",
  AgentName: "agent-name",
  CustomTitle: "custom-title",
  FileHistoryDelta: "file-history-delta",
  AtisLatch: "atis-latch",
  BridgeSession: "bridge-session",
  FrameLink: "frame-link",
  ArtifactCommentMonitor: "artifact-comment-monitor",
  ArtifactAutoreactLedger: "artifact-autoreact-ledger",
} as const;
export type ClaudeRecordType =
  (typeof ClaudeRecordType)[keyof typeof ClaudeRecordType];

export const ABSENT_FIELD_VALUE = "(absent)";

export const TOOL_RESULT_ERROR_MAX_CHARS = 500;

export const API_ERROR_MAX_CHARS = 500;

export type ParseSessionLogger = (message: string) => void;

export type SessionAccumulator = {
  cwd: string | null;
  version: string | null;
  slug: string | null;
  gitBranch: string | null;
  entrypoint: string | null;
  permissionMode: string | null;
  startedAt: string | null;
  endedAt: string | null;
  replayedStartedAt: string | null;
  replayedEndedAt: string | null;
  replayedModel: string | null;
  model: string | null;
  modelSwitchLabel: string | null;
  aiTitle: string | null;
  userMessageCount: number;
  readonly messages: NormalizedMessage[];
  readonly slashCommands: NormalizedSlashCommand[];
  readonly slashCommandIndexByTurnId: Map<string, number>;
  readonly toolResultErrors: NormalizedToolResultError[];
  readonly scheduledPrompts: ScheduledPromptRegistration[];
  thinkingBlockCount: number;
  readonly toolUses: NormalizedToolUse[];
  readonly forkReplayedToolUses: Set<NormalizedToolUse>;
  forkParentSessionId: string | null;
  readonly lineageReplay: ClaudeLineageReplay | null;
  readonly attributionEvidence: boolean;
  readonly toolUseIdIndex: Map<string, number>;
  readonly subagents: Map<string, NormalizedSubagent>;
  totalAdded: number;
  totalRemoved: number;
  readonly diffFiles: Set<string>;
  readonly readContentByPath: Map<string, string>;
  readonly assistantUsageRecords: Array<{
    entry: Record<string, unknown>;
    iso: string | null;
  }>;
  readonly turnDurations: NormalizedTurnDuration[];
  readonly apiErrors: NormalizedApiError[];
  readonly compactions: NormalizedCompaction[];
  readonly hooks: NormalizedHookUse[];
  readonly seenHooks: Set<string>;
  readonly prLinks: NormalizedPrRef[];
  readonly seenPrLinks: Set<string>;
  malformedPrLinkNumbers: number;
  readonly plans: NormalizedPlan[];
  readonly seenPlanContent: Set<string>;
  readonly delegations: ClaudeDelegation[];
  readonly teams: Set<string>;
  readonly serviceTiers: Set<string>;
  readonly speeds: Set<string>;
  readonly inferenceGeos: Set<string>;
  readonly efforts: Set<string>;
  readonly worktreeEntries: Map<string, NormalizedWorktreeEntry>;
  sessionKind: string | null;
  readonly compactMetadataByAnchor: Map<string, Partial<NormalizedCompaction>>;
  webSearchRequests: number;
  readonly collectDiagnostics: boolean;
  readonly unknownRecordTypes: Map<string, number>;
  readonly unknownAttributes: Map<string, Set<string>>;
  droppedUnknownTypes: number;
  unreadableTimestamps: number;
  readonly droppedUnknownAttributes: Map<string, number>;
  firstAttributionSkill: string | null;
  readonly attributionSkills: Set<string>;
  firstAttributionSkillRecordIndex: number | null;
  observedRecordCount: number;
  firstPromptSource: string | null;
};
export function createSessionAccumulator(options: {
  collectDiagnostics: boolean;
  lineageReplay?: ClaudeLineageReplay;
  attributionEvidence?: boolean;
}): SessionAccumulator {
  return {
    lineageReplay: options.lineageReplay ?? null,
    attributionEvidence: options.attributionEvidence ?? true,
    cwd: null,
    version: null,
    slug: null,
    gitBranch: null,
    entrypoint: null,
    permissionMode: null,
    startedAt: null,
    endedAt: null,
    replayedStartedAt: null,
    replayedEndedAt: null,
    replayedModel: null,
    model: null,
    modelSwitchLabel: null,
    aiTitle: null,
    userMessageCount: 0,
    messages: [],
    slashCommands: [],
    slashCommandIndexByTurnId: new Map<string, number>(),
    toolResultErrors: [],
    scheduledPrompts: [],
    thinkingBlockCount: 0,
    toolUses: [],
    forkReplayedToolUses: new Set<NormalizedToolUse>(),
    forkParentSessionId: null,
    toolUseIdIndex: new Map<string, number>(),
    subagents: new Map<string, NormalizedSubagent>(),
    totalAdded: 0,
    totalRemoved: 0,
    diffFiles: new Set<string>(),
    readContentByPath: new Map<string, string>(),
    assistantUsageRecords: [],
    turnDurations: [],
    apiErrors: [],
    compactions: [],
    hooks: [],
    seenHooks: new Set<string>(),
    prLinks: [],
    seenPrLinks: new Set<string>(),
    malformedPrLinkNumbers: 0,
    plans: [],
    seenPlanContent: new Set<string>(),
    delegations: [],
    teams: new Set<string>(),
    serviceTiers: new Set<string>(),
    speeds: new Set<string>(),
    inferenceGeos: new Set<string>(),
    efforts: new Set<string>(),
    compactMetadataByAnchor: new Map<string, Partial<NormalizedCompaction>>(),
    worktreeEntries: new Map<string, NormalizedWorktreeEntry>(),
    sessionKind: null,
    webSearchRequests: 0,
    collectDiagnostics: options.collectDiagnostics,
    unknownRecordTypes: new Map<string, number>(),
    unknownAttributes: new Map<string, Set<string>>(),
    droppedUnknownTypes: 0,
    unreadableTimestamps: 0,
    droppedUnknownAttributes: new Map<string, number>(),
    firstAttributionSkill: null,
    attributionSkills: new Set<string>(),
    firstAttributionSkillRecordIndex: null,
    observedRecordCount: 0,
    firstPromptSource: null,
  };
}
