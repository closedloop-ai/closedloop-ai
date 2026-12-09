import type { NormalizedParseQuality } from "../parse-quality";
import { baseName, collectArtifacts, isMeaningfulCwd } from "../parser-utils";
import { addStorageTokenCounts, InvalidTokenCountError } from "../token-counts";
import type { TranscriptEntryObserver } from "../transcript-entry-observer";
import { asRecord } from "../type-guards";
import type {
  NormalizedArtifacts,
  NormalizedMessage,
  NormalizedSession,
  NormalizedTokenCounts,
} from "../types";
import { createNormalizedSession, emptyUsageExtras } from "../types";
import {
  asStr,
  type Classified,
  CODEX_FALLBACK_MODEL,
  classify,
  createAccumulator,
  noteTimestamp,
  RESPONSE_ITEM_TYPES,
  type Rec,
  type RolloutAccumulator,
} from "./codex-accumulator";
import { dispatchEvent } from "./codex-event-handlers";
import { buildCodexLaunchAttribution } from "./codex-launch-attribution";
import { buildCodexParseQuality } from "./codex-parse-quality";
import { CODEX_PROTOCOL_SUPPORT } from "./codex-protocol-inventory";
import { dispatchResponseItem } from "./codex-response-item-handlers";
import {
  applyCodexSessionMeta,
  CODEX_AUTO_REVIEW_LABEL,
} from "./codex-session-meta";
import {
  type CodexTokenTotals,
  codexUsageSnapshotIdentity,
  readCodexTokenTotals,
} from "./codex-token-usage";

// biome-ignore lint/performance/noBarrelFile: preserves this module's public export surface across the ISS-7623 split
export { type Classified, classify } from "./codex-accumulator";
export { CODEX_DECODED_EVENT_MSG_TYPES } from "./codex-event-handlers";
export { CODEX_DECODED_RESPONSE_ITEM_TYPES } from "./codex-response-item-handlers";

const DEFAULT_BURST_RECORD_MIN = 20;
const DEFAULT_BURST_WINDOW_MS = 5000;

export type ParseCodexRolloutOptions = {
  sessionId: string;
  burstRecordMin?: number;
  burstWindowMs?: number;
  replayedUsageIdentities?: ReadonlySet<string>;
  attributionEvidence?: boolean;
  onEntries?: TranscriptEntryObserver;
  onUnreadableParse?: (quality: NormalizedParseQuality) => void;
};

function applyTurnContext(acc: RolloutAccumulator, p: Rec): void {
  const turnModel = asStr(p.model);
  if (turnModel && turnModel !== CODEX_AUTO_REVIEW_LABEL) {
    acc.model = turnModel;
  }
  if (turnModel) {
    acc.currentTurnModel = turnModel;
  }
  if (!acc.cwd) {
    const candidate = asStr(p.cwd);
    if (isMeaningfulCwd(candidate)) {
      acc.cwd = candidate;
    }
  }
}

function filterInjectedUserMessages(acc: RolloutAccumulator): void {
  const [submittedTexts, submittedCount] =
    acc.emUserCount > 0
      ? [acc.emUserTexts, acc.emUserCount]
      : [acc.itemUserTexts, acc.itemUserCount];
  if (submittedCount === 0) {
    return;
  }
  const injected = new Set<NormalizedMessage>();
  for (const ref of acc.humanMessageRefs) {
    const key = ref.raw.trim();
    const pending = submittedTexts.get(key);
    if (pending) {
      if (pending === 1) {
        submittedTexts.delete(key);
      } else {
        submittedTexts.set(key, pending - 1);
      }
    } else {
      injected.add(ref.msg);
    }
  }
  if (injected.size > 0) {
    acc.messages = acc.messages.filter((m) => !injected.has(m));
  }
  acc.userMessageCount = submittedCount;
}

function dispatchLine(
  acc: RolloutAccumulator,
  c: Classified,
  iso: string | null,
  explicitIso: string | null
): void {
  switch (c.kind) {
    case "session_meta":
      applyCodexSessionMeta(acc, c.p);
      break;
    case "turn_context":
      applyTurnContext(acc, c.p);
      break;
    case "response_item":
      dispatchResponseItem(acc, c.p, iso, explicitIso);
      break;
    case "event":
      dispatchEvent(acc, c.p, iso, explicitIso);
      break;
    case "auto":
      if (typeof c.p.type === "string" && RESPONSE_ITEM_TYPES.has(c.p.type)) {
        dispatchResponseItem(acc, c.p, iso, explicitIso);
      } else {
        dispatchEvent(acc, c.p, iso, explicitIso);
      }
      break;
    default:
      break;
  }
}

function isBurstSession(
  acc: RolloutAccumulator,
  burstRecordMin: number,
  burstWindowMs: number
): boolean {
  if (!(acc.firstTimestamp && acc.lastTimestamp)) {
    return false;
  }
  const span =
    new Date(acc.lastTimestamp).getTime() -
    new Date(acc.firstTimestamp).getTime();
  const recordCount =
    acc.messages.length +
    acc.toolUses.length +
    acc.tokenSeries.length +
    acc.turnDurations.length;
  return recordCount >= burstRecordMin && span < burstWindowMs;
}

function rebaseReplayedBurst(
  acc: RolloutAccumulator,
  burstRecordMin: number,
  burstWindowMs: number
): void {
  if (!acc.firstTimestamp) {
    return;
  }
  const startMs = new Date(acc.firstTimestamp).getTime();
  const inLeadingBurst = (ts: string | null | undefined): boolean =>
    typeof ts === "string" && new Date(ts).getTime() - startMs < burstWindowMs;
  const burstRecordCount =
    acc.messages.filter((m) => inLeadingBurst(m.timestamp)).length +
    acc.toolUses.filter((tu) => inLeadingBurst(tu.timestamp)).length +
    acc.tokenSeries.filter((e) => inLeadingBurst(e.timestamp)).length +
    acc.turnDurations.filter((td) => inLeadingBurst(td.timestamp)).length;
  if (burstRecordCount < burstRecordMin) {
    return;
  }
  if (
    !(
      acc.tokenSeries.some((e) => inLeadingBurst(e.timestamp)) ||
      acc.tokenEventTimestamps.some((ts) => inLeadingBurst(ts))
    )
  ) {
    return;
  }
  let writeIdx = 0;
  for (const e of acc.tokenSeries) {
    if (!inLeadingBurst(e.timestamp)) {
      acc.tokenSeries[writeIdx++] = e;
    }
  }
  acc.tokenSeries.length = writeIdx;
  let tokenEventWriteIdx = 0;
  let burstTokenEventCount = 0;
  let burstReasoningBaseline = 0;
  let survivingReasoningMax = 0;
  for (let i = 0; i < acc.tokenEventTimestamps.length; i++) {
    const ts = acc.tokenEventTimestamps[i];
    const reasoning = acc.reasoningOutputSnapshots[i] ?? 0;
    if (inLeadingBurst(ts)) {
      burstTokenEventCount++;
      if (reasoning > burstReasoningBaseline) {
        burstReasoningBaseline = reasoning;
      }
    } else {
      if (reasoning > survivingReasoningMax) {
        survivingReasoningMax = reasoning;
      }
      acc.reasoningOutputSnapshots[tokenEventWriteIdx] = reasoning;
      acc.tokenEventTimestamps[tokenEventWriteIdx] = ts;
      tokenEventWriteIdx++;
    }
  }
  acc.tokenEventTimestamps.length = tokenEventWriteIdx;
  acc.reasoningOutputSnapshots.length = tokenEventWriteIdx;
  acc.assistantMessageCount -= burstTokenEventCount;
  acc.reasoningOutputTokens = Math.max(
    0,
    survivingReasoningMax - burstReasoningBaseline
  );
  let snapshotWriteIdx = 0;
  for (const s of acc.codexLastTokenUsage) {
    if (!inLeadingBurst(s.timestamp)) {
      acc.codexLastTokenUsage[snapshotWriteIdx++] = s;
    }
  }
  acc.codexLastTokenUsage.length = snapshotWriteIdx;
}

function buildTokensByModel(
  acc: RolloutAccumulator
): Record<string, NormalizedTokenCounts> {
  const tokensByModel: Record<string, NormalizedTokenCounts> = Object.create(
    null
  ) as Record<string, NormalizedTokenCounts>;
  for (const entry of acc.tokenSeries) {
    const key =
      entry.model === CODEX_AUTO_REVIEW_LABEL
        ? (acc.model ?? CODEX_FALLBACK_MODEL)
        : entry.model;
    const inferred =
      entry.model === CODEX_AUTO_REVIEW_LABEL && !acc.model
        ? true
        : entry.inferred;
    const existing = tokensByModel[key];
    tokensByModel[key] = {
      input: addStorageTokenCounts(
        existing?.input ?? 0,
        entry.input,
        "codex.fold_input"
      ),
      output: addStorageTokenCounts(
        existing?.output ?? 0,
        entry.output,
        "codex.fold_output"
      ),
      cacheRead: addStorageTokenCounts(
        existing?.cacheRead ?? 0,
        entry.cacheRead,
        "codex.fold_cache_read"
      ),
      cacheWrite: addStorageTokenCounts(
        existing?.cacheWrite ?? 0,
        entry.cacheWrite,
        "codex.fold_cache_write"
      ),
      ...(existing?.inferred || inferred ? { inferred: true } : {}),
    };
  }
  return { ...tokensByModel };
}

function extractEventModelForIdentity(p: Rec, info: Rec): string | null {
  const turnCtx = asRecord(p.turn_context);
  const model =
    (turnCtx && asStr(turnCtx.model)) || asStr(info.model) || asStr(p.model);
  return model && model !== CODEX_AUTO_REVIEW_LABEL ? model : null;
}

export async function parseCodexRollout(
  lines: AsyncIterable<string> | Iterable<string>,
  options: ParseCodexRolloutOptions
): Promise<NormalizedSession | null> {
  const { sessionId } = options;
  const burstRecordMin = options.burstRecordMin ?? DEFAULT_BURST_RECORD_MIN;
  const burstWindowMs = options.burstWindowMs ?? DEFAULT_BURST_WINDOW_MS;

  const acc = createAccumulator({
    replayedUsageIdentities: options.replayedUsageIdentities,
    attributionEvidence: options.attributionEvidence,
  });

  let totalLines = 0;
  let malformedLines = 0;
  let lastLineMalformed = false;
  let unknownRecords = 0;

  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    totalLines++;
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      malformedLines++;
      lastLineMalformed = true;
      continue;
    }
    lastLineMalformed = false;
    const c = classify(rec);
    if (!c) {
      continue;
    }
    if (c.kind === "other") {
      unknownRecords++;
    }
    const explicitIso = noteTimestamp(acc, c.ts);
    const iso = explicitIso || acc.lastTs;
    dispatchLine(acc, c, iso, explicitIso);
    options.onEntries?.(acc);
  }

  const scan = {
    totalLines,
    malformedLines,
    lastLineMalformed,
    unknownRecords,
  };

  if (!acc.firstTimestamp) {
    options.onUnreadableParse?.(buildCodexParseQuality(acc, scan));
    return null;
  }

  if (isBurstSession(acc, burstRecordMin, burstWindowMs)) {
    return null;
  }

  if (acc.deferredTokenDelta) {
    const ts = acc.lastTs ?? acc.firstTimestamp;
    if (ts) {
      const d = acc.deferredTokenDelta;
      const eventModel = acc.model ?? CODEX_FALLBACK_MODEL;
      const eventInferred = !acc.model;
      acc.tokenSeries.push({
        timestamp: ts,
        model: eventModel,
        input: d.input,
        output: d.output,
        cacheRead: d.cacheRead,
        cacheWrite: d.cacheWrite,
        ...(eventInferred ? { inferred: true } : {}),
      });
    }
    acc.deferredTokenDelta = null;
  }

  rebaseReplayedBurst(acc, burstRecordMin, burstWindowMs);

  filterInjectedUserMessages(acc);

  const tokensByModel = buildTokensByModel(acc);

  const artifacts: NormalizedArtifacts = collectArtifacts(
    acc.toolUses,
    acc.cwd
  );

  const projectName = acc.cwd
    ? baseName(acc.cwd)
    : `Codex Session ${sessionId.slice(0, 8)}`;

  const codexLaunchAttribution = buildCodexLaunchAttribution(
    acc.launchAttribution
  );

  return createNormalizedSession({
    sessionId,
    name: projectName,
    cwd: acc.cwd,
    model: acc.model,
    version: acc.version,
    gitBranch: acc.gitBranch,
    startedAt: acc.firstTimestamp,
    endedAt: acc.lastTimestamp,
    userMessages: acc.userMessageCount,
    assistantMessages: acc.assistantMessageCount,
    tokensByModel,
    messageTimestamps: acc.messageTimestamps,
    toolUses: acc.toolUses,
    ...(acc.mcpCallEvidence.length > 0
      ? { mcpCallEvidence: acc.mcpCallEvidence }
      : {}),
    plans: acc.plans,
    compactions: acc.compactions,
    apiErrors: acc.apiErrors,
    fileModifiedAt: null,
    turnDurations: acc.turnDurations,
    entrypoint: acc.originator ?? "codex",
    thinkingBlockCount: acc.thinkingBlockCount,
    toolResultErrors: acc.toolResultErrors,
    messages: acc.messages,
    tokenSeries: acc.tokenSeries,
    ...(acc.codexLastTokenUsage.length > 0
      ? { codexLastTokenUsage: acc.codexLastTokenUsage }
      : {}),
    diffStats: acc.diffStats,
    usageExtras: {
      ...emptyUsageExtras(),
      reasoning_output_tokens: acc.reasoningOutputTokens,
    },
    artifacts,
    parseQuality: buildCodexParseQuality(acc, scan),
    ...(acc.modelContextWindow === null
      ? {}
      : { modelContextWindow: acc.modelContextWindow }),
    ...(acc.codexRateLimits ? { codexRateLimits: acc.codexRateLimits } : {}),
    ...(acc.forkedFromId ? { codexForkedFromId: acc.forkedFromId } : {}),
    ...(codexLaunchAttribution
      ? { harnessLaunchAttribution: codexLaunchAttribution }
      : {}),
    codexProtocolSupport: CODEX_PROTOCOL_SUPPORT,
  });
}

export async function collectCodexUsageIdentities(
  lines: AsyncIterable<string> | Iterable<string>
): Promise<Set<string>> {
  const identities = new Set<string>();
  let model: string | null = null;
  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const c = classify(rec);
    if (!c) {
      continue;
    }
    if (c.kind === "turn_context") {
      const turnModel = asStr(c.p.model);
      if (turnModel && turnModel !== CODEX_AUTO_REVIEW_LABEL) {
        model = turnModel;
      }
      continue;
    }
    if (c.kind !== "event" && c.kind !== "auto") {
      continue;
    }
    const eventType = asStr(c.p.type);
    if (eventType !== "token_count") {
      continue;
    }
    const info = asRecord(c.p.info) ?? asRecord(c.p.token_count_info) ?? c.p;
    const totals =
      asRecord(info.total_token_usage) ??
      asRecord(info.totalTokenUsage) ??
      asRecord(info.total);
    if (!totals) {
      continue;
    }
    const eventModel = extractEventModelForIdentity(c.p, info) ?? model;
    let snapshot: CodexTokenTotals;
    try {
      snapshot = readCodexTokenTotals(totals, "codex.identity");
    } catch (error) {
      if (error instanceof InvalidTokenCountError) {
        continue;
      }
      throw error;
    }
    identities.add(codexUsageSnapshotIdentity(eventModel, snapshot));
  }
  return identities;
}
