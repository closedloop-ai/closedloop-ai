import type {
  Harness,
  NormalizedSession,
  NormalizedSubagent,
  NormalizedToolUse,
} from "../collectors/types.js";
import { MAX_EVENT_DATA_BYTES } from "./db-constants.js";
import { strOf } from "./db-helpers.js";
import type { SubagentAncestry } from "./subagent-ancestry.js";
import { toolUseHasResult } from "./tool-result-outcome.js";

function shapePersistedUsageExtras(
  usageExtras: NormalizedSession["usageExtras"] | undefined
): Omit<
  NormalizedSession["usageExtras"],
  "reasoning_output_tokens" | "web_search_requests" | "efforts"
> & { web_search_requests?: number; efforts?: string[] } {
  if (!usageExtras) {
    return {
      service_tiers: [],
      speeds: [],
      inference_geos: [],
    };
  }
  const {
    reasoning_output_tokens: _reasoning,
    web_search_requests: webSearchRequests,
    efforts,
    ...rest
  } = usageExtras;
  return {
    ...rest,
    ...(webSearchRequests > 0
      ? { web_search_requests: webSearchRequests }
      : {}),
    ...(efforts && efforts.length > 0 ? { efforts } : {}),
  };
}

function shapeWorktreeProvenance(
  session: NormalizedSession
): Pick<NormalizedSession, "worktreeEntries" | "sessionKind"> {
  return {
    ...(session.worktreeEntries?.length
      ? { worktreeEntries: session.worktreeEntries }
      : {}),
    ...(session.sessionKind == null
      ? {}
      : { sessionKind: session.sessionKind }),
  };
}

export function buildImportMetadata(
  session: NormalizedSession,
  harness: Harness,
  internalMetadata: Readonly<Record<string, unknown>> = {}
): string {
  return JSON.stringify({
    version: session.version ?? null,
    slug: session.slug ?? null,
    gitBranch: session.gitBranch ?? null,
    userMessages: session.userMessages ?? 0,
    assistantMessages: session.assistantMessages ?? 0,
    entrypoint: session.entrypoint ?? harness,
    permissionMode: session.permissionMode ?? null,
    thinkingBlockCount: session.thinkingBlockCount ?? 0,
    teams: session.teams ?? [],
    plans: session.plans ?? [],
    usageExtras: shapePersistedUsageExtras(session.usageExtras),
    compactions: session.compactions ?? [],
    messages: session.messages ?? [],
    tokenSeries: session.tokenSeries ?? [],
    diffStats: session.diffStats ?? null,
    slashCommands: session.slashCommands ?? [],
    artifacts: session.artifacts ?? { prs: [], issues: [], repo: null },
    parseQuality: session.parseQuality ?? null,
    ...(session.modelContextWindow == null
      ? {}
      : { modelContextWindow: session.modelContextWindow }),
    ...(session.codexRateLimits == null
      ? {}
      : { codexRateLimits: session.codexRateLimits }),
    ...(session.codexLastTokenUsage == null ||
    session.codexLastTokenUsage.length === 0
      ? {}
      : { codexLastTokenUsage: session.codexLastTokenUsage }),
    ...(session.claudeDesktopOrigin == null
      ? {}
      : { claudeDesktopOrigin: session.claudeDesktopOrigin }),
    ...(session.harnessLaunchAttribution == null
      ? {}
      : { harnessLaunchAttribution: session.harnessLaunchAttribution }),
    ...(session.tokenSeriesTruncation == null
      ? {}
      : { tokenSeriesTruncation: session.tokenSeriesTruncation }),
    ...shapeWorktreeProvenance(session),
    ...(session.payloadClamped === true ? { payloadClamped: true } : {}),
    ...internalMetadata,
  });
}

export function importEventData(input: unknown): string | null {
  if (input == null) {
    return null;
  }
  let text: string;
  try {
    text = JSON.stringify(input);
  } catch {
    return null;
  }
  if (text.length > MAX_EVENT_DATA_BYTES) {
    return JSON.stringify({ truncated: true, bytes: text.length });
  }
  return text;
}

export function importToolEventData(toolUse: NormalizedToolUse): string | null {
  const payload: Record<string, unknown> = {};
  const providerToolUseId = toolUse.providerToolUseId ?? toolUse.id;
  if (providerToolUseId) {
    payload.providerToolUseId = providerToolUseId;
  }
  if (toolUse.skillName && !payload.skillName) {
    payload.skillName = toolUse.skillName;
  }
  if (toolUse.mcpServer && !payload.mcpServer) {
    payload.mcpServer = toolUse.mcpServer;
  }
  if (toolUse.mcpMethod && !payload.mcpMethod) {
    payload.mcpMethod = toolUse.mcpMethod;
  }
  if (toolUse.diffDelta && !payload.diffDelta) {
    payload.diffDelta = toolUse.diffDelta;
  }
  if (toolUse.kind && !payload.kind) {
    payload.kind = toolUse.kind;
  }
  if (toolUseHasResult(toolUse)) {
    payload.isError = toolUse.isError === true;
  }
  if (toolUse.resultTimestamp != null) {
    payload.resultTimestamp = toolUse.resultTimestamp;
  }
  if (toolUse.outputFootprintTokens !== undefined) {
    payload.toolFootprintTokens = toolUse.outputFootprintTokens;
  }
  const detail: Record<string, unknown> = {};
  if (toolUse.input !== undefined) {
    detail.tool_input = toolUse.input;
  }
  if (toolUse.output !== undefined) {
    detail.tool_response = toolUse.output;
  }
  return importToolPayloadWithinCap(payload, detail);
}

export function importToolPayloadWithinCap(
  base: Record<string, unknown>,
  detail: Record<string, unknown>
): string | null {
  if (Object.keys(detail).length > 0) {
    const combined = { ...base, ...detail };
    let combinedText: string | null = null;
    try {
      combinedText = JSON.stringify(combined);
    } catch {
      combinedText = null;
    }
    if (combinedText && combinedText.length <= MAX_EVENT_DATA_BYTES) {
      return combinedText;
    }
  }
  return Object.keys(base).length > 0 ? importEventData(base) : null;
}

export function buildSubagentMetadata(
  subagent: NormalizedSubagent,
  ancestry?: SubagentAncestry
): string | null {
  const metadata: Record<string, unknown> = {
    ...(subagent.metadata ?? {}),
  };
  if (ancestry) {
    metadata.ancestry = {
      parentSource: ancestry.parentSource,
      ...(ancestry.depth === undefined ? {} : { depth: ancestry.depth }),
    };
  }
  if (subagent.nativeSubagentId) {
    metadata.nativeSubagentId = subagent.nativeSubagentId;
  }
  metadata.transcriptFileId = subagent.id;
  if (subagent.childSessionId) {
    metadata.childSessionId = subagent.childSessionId;
  }
  if (Object.keys(metadata).length === 0) {
    return null;
  }
  return importEventData(metadata);
}

export function sanitizeSubagentIdSegment(id: string): string {
  return id.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 160);
}

export function mintParserSubagentAgentIds(
  session: Pick<NormalizedSession, "sessionId" | "subagents">
): Map<string, string> {
  const bySubagentId = new Map<string, string>();
  for (const subagent of session.subagents ?? []) {
    const normalizedId = sanitizeSubagentIdSegment(subagent.id);
    if (normalizedId) {
      bySubagentId.set(
        subagent.id,
        `${session.sessionId}-parser-sub-${normalizedId}`
      );
    }
  }
  return bySubagentId;
}

export function subagentName(tu: NormalizedToolUse): string {
  const input = (tu.input ?? {}) as Record<string, unknown>;
  const description = strOf(input.description);
  const subagentType = strOf(input.subagent_type);
  const prompt = strOf(input.prompt);
  return (
    description ??
    subagentType ??
    (prompt ? prompt.split("\n")[0].slice(0, 60) : undefined) ??
    "Subagent"
  );
}

export function subagentRowSpan(
  subagent: NormalizedSubagent,
  spawnToolUse: NormalizedToolUse | undefined,
  session: NormalizedSession,
  now: string
): { startedAt: string | null; endedAt: string } {
  const ownStart = subagent.startedAt ?? session.startedAt ?? null;
  const ownEnd = subagent.endedAt ?? session.endedAt ?? now;
  if (ownStart !== null && ownEnd > ownStart) {
    return { startedAt: ownStart, endedAt: ownEnd };
  }
  const spawnStart = spawnToolUse?.timestamp ?? null;
  const spawnEnd = spawnToolUse?.resultTimestamp ?? null;
  if (spawnStart !== null && spawnEnd !== null && spawnEnd > spawnStart) {
    return { startedAt: spawnStart, endedAt: spawnEnd };
  }
  return { startedAt: null, endedAt: ownEnd };
}
