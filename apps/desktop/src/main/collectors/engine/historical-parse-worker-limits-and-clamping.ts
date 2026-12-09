import { truncateUtf8 } from "@closedloop-ai/loops-api/observability/truncate-utf8";
import { isPlainRecord } from "@repo/lib/security/plain-record";
import type {
  NormalizedDefinitionSnapshot,
  NormalizedPrRef,
  NormalizedSession,
  NormalizedSubagent,
  NormalizedToolUse,
} from "../types.js";

export const HistoricalParseWorkerLimits = {
  maxWorkerSessionsPerSource: 50_000,
  maxSessionArrayItems: 50_000,
  maxWorkerResponseArrayItems: 50_000,
  maxWorkerResponseTextBytes: 8_000_000,
  maxUnknownDepth: 8,
  maxUnknownArrayItems: 1000,
  maxUnknownObjectKeys: 250,
  maxShortTextLength: 8192,
  maxLongTextLength: 2_000_000,
  maxWorkerStderrPreviewBytes: 512,
  maxWorkerCollectorLogLines: 64,
  maxWorkerStderrCarryBytes: 65_536,
} as const;

const MAX_UNKNOWN_DEPTH = HistoricalParseWorkerLimits.maxUnknownDepth;
const MAX_UNKNOWN_ARRAY_ITEMS =
  HistoricalParseWorkerLimits.maxUnknownArrayItems;
const MAX_UNKNOWN_OBJECT_KEYS =
  HistoricalParseWorkerLimits.maxUnknownObjectKeys;
const MAX_SHORT_TEXT_LENGTH = HistoricalParseWorkerLimits.maxShortTextLength;
const MAX_LONG_TEXT_LENGTH = HistoricalParseWorkerLimits.maxLongTextLength;

export const TRUNCATED_UNKNOWN_VALUE = "[truncated]";

export const TRUNCATED_TEXT_SUFFIX = "…[truncated]";

export function isBoundedUnknownValue(value: unknown, depth: number): boolean {
  if (depth > MAX_UNKNOWN_DEPTH) {
    return false;
  }
  if (value === null || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (typeof value === "string") {
    return Buffer.byteLength(value) <= MAX_LONG_TEXT_LENGTH;
  }
  if (Array.isArray(value)) {
    return (
      value.length <= MAX_UNKNOWN_ARRAY_ITEMS &&
      value.every((item) => isBoundedUnknownValue(item, depth + 1))
    );
  }
  if (isPlainRecord(value)) {
    return isBoundedRecord(value, depth);
  }
  return false;
}

function isBoundedRecord(
  value: Record<string, unknown>,
  depth: number
): boolean {
  let count = 0;
  for (const key in value) {
    if (Object.hasOwn(value, key)) {
      count++;
      if (
        count > MAX_UNKNOWN_OBJECT_KEYS ||
        key.length > MAX_SHORT_TEXT_LENGTH ||
        !isBoundedUnknownValue(value[key], depth + 1)
      ) {
        return false;
      }
    }
  }
  return true;
}

export function clampUnknownValue(value: unknown, depth: number): unknown {
  if (isBoundedUnknownValue(value, depth)) {
    return value;
  }
  if (typeof value === "number") {
    return null;
  }
  if (typeof value === "string") {
    return truncateMarkedBytes(value, MAX_LONG_TEXT_LENGTH);
  }
  if (Array.isArray(value)) {
    if (depth >= MAX_UNKNOWN_DEPTH) {
      return TRUNCATED_UNKNOWN_VALUE;
    }
    return clampArrayItems(value, depth + 1);
  }
  if (isPlainRecord(value)) {
    if (depth >= MAX_UNKNOWN_DEPTH) {
      return TRUNCATED_UNKNOWN_VALUE;
    }
    return clampRecordEntries(value, depth + 1);
  }
  return TRUNCATED_UNKNOWN_VALUE;
}

export const CLAMPED_KEY_SUFFIX_HEADROOM = 5;

function clampRecordEntries(
  value: Record<string, unknown>,
  childDepth: number
): Record<string, unknown> {
  const probed = takeEntries(value, MAX_UNKNOWN_OBJECT_KEYS + 1);
  const droppedTail = probed.length > MAX_UNKNOWN_OBJECT_KEYS;
  const kept = droppedTail
    ? probed.slice(0, MAX_UNKNOWN_OBJECT_KEYS - 1)
    : probed;
  const taken = new Set<string>();
  const entries: [string, unknown][] = kept.map(([key, item]) => [
    takeDistinctKey(taken, clampObjectKey(key)),
    clampUnknownValue(item, childDepth),
  ]);
  if (droppedTail) {
    entries.push([
      takeDistinctKey(taken, TRUNCATED_UNKNOWN_VALUE),
      TRUNCATED_UNKNOWN_VALUE,
    ]);
  }
  return Object.fromEntries(entries);
}

function takeEntries(
  value: Record<string, unknown>,
  max: number
): [string, unknown][] {
  const entries: [string, unknown][] = [];
  for (const key in value) {
    if (Object.hasOwn(value, key)) {
      if (entries.length >= max) {
        return entries;
      }
      entries.push([key, value[key]]);
    }
  }
  return entries;
}

function clampArrayItems(value: unknown[], childDepth: number): unknown[] {
  if (value.length <= MAX_UNKNOWN_ARRAY_ITEMS) {
    return value.map((item) => clampUnknownValue(item, childDepth));
  }
  const kept: unknown[] = value
    .slice(0, MAX_UNKNOWN_ARRAY_ITEMS - 1)
    .map((item) => clampUnknownValue(item, childDepth));
  kept.push(TRUNCATED_UNKNOWN_VALUE);
  return kept;
}

function clampObjectKey(key: string): string {
  return sliceCodeUnits(key, MAX_SHORT_TEXT_LENGTH);
}

function sliceCodeUnits(text: string, maxUnits: number): string {
  if (text.length <= maxUnits) {
    return text;
  }
  const sliced = text.slice(0, Math.max(0, maxUnits));
  const lastUnit = sliced.charCodeAt(sliced.length - 1);
  const endsOnLoneHighSurrogate = lastUnit >= 0xd8_00 && lastUnit <= 0xdb_ff;
  return endsOnLoneHighSurrogate ? sliced.slice(0, -1) : sliced;
}

function truncateMarkedCodeUnits(text: string, maxUnits: number): string {
  if (maxUnits < TRUNCATED_TEXT_SUFFIX.length) {
    return sliceCodeUnits(text, maxUnits);
  }
  const kept = sliceCodeUnits(text, maxUnits - TRUNCATED_TEXT_SUFFIX.length);
  return `${kept}${TRUNCATED_TEXT_SUFFIX}`;
}

function truncateMarkedBytes(text: string, maxBytes: number): string {
  const suffixBytes = Buffer.byteLength(TRUNCATED_TEXT_SUFFIX);
  if (maxBytes < suffixBytes) {
    return truncateUtf8(text, maxBytes);
  }
  return `${truncateUtf8(text, maxBytes - suffixBytes)}${TRUNCATED_TEXT_SUFFIX}`;
}

function takeDistinctKey(taken: Set<string>, key: string): string {
  if (!taken.has(key)) {
    taken.add(key);
    return key;
  }
  const base = sliceCodeUnits(
    key,
    MAX_SHORT_TEXT_LENGTH - CLAMPED_KEY_SUFFIX_HEADROOM
  );
  let ordinal = 2;
  while (taken.has(`${base}~${ordinal}`)) {
    ordinal++;
  }
  const distinct = `${base}~${ordinal}`;
  taken.add(distinct);
  return distinct;
}

function clampLongText<Value extends string | null | undefined>(
  value: Value
): Value {
  if (typeof value !== "string") {
    return value;
  }
  if (value.length <= MAX_LONG_TEXT_LENGTH) {
    return value;
  }
  return truncateMarkedCodeUnits(value, MAX_LONG_TEXT_LENGTH) as Value;
}

export function clampSessionPayloads(
  session: NormalizedSession
): NormalizedSession {
  const clamped: NormalizedSession = {
    ...session,
    name: clampLongText(session.name),
    teams: session.teams.map((item) => clampUnknownValue(item, 0)),
    toolUses: session.toolUses.map((toolUse) => clampToolUsePayloads(toolUse)),
    ...(session.mcpCallEvidence === undefined
      ? {}
      : {
          mcpCallEvidence: session.mcpCallEvidence.map((toolUse) =>
            clampToolUsePayloads(toolUse)
          ),
        }),
    compactions: session.compactions.map((item) => clampUnknownValue(item, 0)),
    messages: session.messages.map((message) =>
      message.text === clampLongText(message.text)
        ? message
        : { ...message, text: clampLongText(message.text) }
    ),
    apiErrors: session.apiErrors.map((apiError) =>
      apiError.message === clampLongText(apiError.message)
        ? apiError
        : { ...apiError, message: clampLongText(apiError.message) }
    ),
    toolResultErrors: session.toolResultErrors.map((toolResultError) =>
      toolResultError.content === clampLongText(toolResultError.content)
        ? toolResultError
        : {
            ...toolResultError,
            content: clampLongText(toolResultError.content),
          }
    ),
    hooks: session.hooks.map((hook) =>
      hook.command === clampLongText(hook.command)
        ? hook
        : { ...hook, command: clampLongText(hook.command) }
    ),
    prLinks: session.prLinks.map((prLink) => clampPrRefPayloads(prLink)),
    artifacts: {
      ...session.artifacts,
      prs: session.artifacts.prs.map((prRef) => clampPrRefPayloads(prRef)),
    },
    slashCommands: session.slashCommands.map((slashCommand) =>
      clampDefinitionSnapshotOwner(slashCommand)
    ),
    skills: session.skills.map((skill) => clampDefinitionSnapshotOwner(skill)),
    usageExtras: {
      ...session.usageExtras,
      service_tiers: session.usageExtras.service_tiers.map((item) =>
        clampUnknownValue(item, 0)
      ),
      speeds: session.usageExtras.speeds.map((item) =>
        clampUnknownValue(item, 0)
      ),
      inference_geos: session.usageExtras.inference_geos.map((item) =>
        clampUnknownValue(item, 0)
      ),
    },
  };
  if (session.plans) {
    clamped.plans = session.plans.map((plan) =>
      plan.content === clampLongText(plan.content)
        ? plan
        : { ...plan, content: clampLongText(plan.content) }
    );
  }
  if (session.subagents) {
    clamped.subagents = session.subagents.map((subagent) =>
      clampSubagentPayloads(subagent)
    );
  }
  return clamped;
}

function clampDefinitionSnapshotOwner<
  Owner extends { definitionSnapshot?: NormalizedDefinitionSnapshot },
>(owner: Owner): Owner {
  const snapshot = owner.definitionSnapshot;
  if (!snapshot) {
    return owner;
  }
  const content = clampLongText(snapshot.content);
  if (content === snapshot.content) {
    return owner;
  }
  return { ...owner, definitionSnapshot: { ...snapshot, content } };
}

function clampPrRefPayloads(prRef: NormalizedPrRef): NormalizedPrRef {
  const url = clampLongText(prRef.url);
  if (url === prRef.url) {
    return prRef;
  }
  return { ...prRef, url };
}

function clampSubagentPayloads(
  subagent: NormalizedSubagent
): NormalizedSubagent {
  const clamped: NormalizedSubagent = clampDefinitionSnapshotOwner({
    ...subagent,
    ...(subagent.task === undefined
      ? {}
      : { task: clampLongText(subagent.task) }),
    ...(subagent.toolUses === undefined
      ? {}
      : {
          toolUses: subagent.toolUses.map((toolUse) =>
            clampToolUsePayloads(toolUse)
          ),
        }),
  });
  if (subagent.metadata) {
    clamped.metadata = clampRecordEntries(subagent.metadata, 0);
  }
  return clamped;
}

function clampToolUsePayloads(toolUse: NormalizedToolUse): NormalizedToolUse {
  const input =
    toolUse.input === undefined
      ? undefined
      : clampUnknownValue(toolUse.input, 0);
  const output =
    toolUse.output === undefined
      ? undefined
      : clampUnknownValue(toolUse.output, 0);
  if (input === toolUse.input && output === toolUse.output) {
    return clampDefinitionSnapshotOwner(toolUse);
  }
  return clampDefinitionSnapshotOwner({ ...toolUse, input, output });
}

export const UnknownPayloadCoverage = {
  Direct: "direct",
  Nested: "nested",
  Text: "text",
  None: "none",
} as const;
export type UnknownPayloadCoverage =
  (typeof UnknownPayloadCoverage)[keyof typeof UnknownPayloadCoverage];

type UnknownPayloadCoverageFor<Value> =
  CarriesUnknownPayload<Value> extends true
    ? typeof UnknownPayloadCoverage.Direct
    :
        | typeof UnknownPayloadCoverage.None
        | typeof UnknownPayloadCoverage.Nested
        | typeof UnknownPayloadCoverage.Text;

type CarriesUnknownPayload<Value> = unknown extends Value
  ? true
  : unknown[] extends Value
    ? true
    : Record<string, unknown> extends Value
      ? true
      : false;

type UnknownPayloadCoverageOf<T> = {
  [Key in keyof T]-?: UnknownPayloadCoverageFor<T[Key]>;
};

export const SESSION_UNKNOWN_PAYLOAD_COVERAGE = {
  sessionId: UnknownPayloadCoverage.None,
  name: UnknownPayloadCoverage.Text,
  cwd: UnknownPayloadCoverage.None,
  model: UnknownPayloadCoverage.None,
  modelIsFallback: UnknownPayloadCoverage.None,
  version: UnknownPayloadCoverage.None,
  slug: UnknownPayloadCoverage.None,
  gitBranch: UnknownPayloadCoverage.None,
  startedAt: UnknownPayloadCoverage.None,
  endedAt: UnknownPayloadCoverage.None,
  teams: UnknownPayloadCoverage.Direct,
  userMessages: UnknownPayloadCoverage.None,
  assistantMessages: UnknownPayloadCoverage.None,
  tokensByModel: UnknownPayloadCoverage.None,
  messageTimestamps: UnknownPayloadCoverage.None,
  toolUses: UnknownPayloadCoverage.Nested,
  mcpCallEvidence: UnknownPayloadCoverage.Nested,
  importMode: UnknownPayloadCoverage.None,
  invocationDefinitionEvidence: UnknownPayloadCoverage.None,
  subagents: UnknownPayloadCoverage.Nested,
  plans: UnknownPayloadCoverage.Text,
  parseQuality: UnknownPayloadCoverage.None,
  compactions: UnknownPayloadCoverage.Direct,
  apiErrors: UnknownPayloadCoverage.Text,
  fileModifiedAt: UnknownPayloadCoverage.None,
  fileCreatedAt: UnknownPayloadCoverage.None,
  turnDurations: UnknownPayloadCoverage.None,
  entrypoint: UnknownPayloadCoverage.None,
  permissionMode: UnknownPayloadCoverage.None,
  thinkingBlockCount: UnknownPayloadCoverage.None,
  toolResultErrors: UnknownPayloadCoverage.Text,
  usageExtras: UnknownPayloadCoverage.Nested,
  messages: UnknownPayloadCoverage.Text,
  tokenSeries: UnknownPayloadCoverage.None,
  codexLastTokenUsage: UnknownPayloadCoverage.None,
  diffStats: UnknownPayloadCoverage.None,
  slashCommands: UnknownPayloadCoverage.Text,
  skills: UnknownPayloadCoverage.Text,
  hooks: UnknownPayloadCoverage.Text,
  artifacts: UnknownPayloadCoverage.Text,
  prLinks: UnknownPayloadCoverage.Text,
  modelContextWindow: UnknownPayloadCoverage.None,
  codexRateLimits: UnknownPayloadCoverage.None,
  codexForkedFromId: UnknownPayloadCoverage.None,
  claudeForkedFromSessionId: UnknownPayloadCoverage.None,
  codexProtocolSupport: UnknownPayloadCoverage.None,
  endedOnUnrecoveredError: UnknownPayloadCoverage.None,
  claudeDesktopOrigin: UnknownPayloadCoverage.None,
  harnessLaunchAttribution: UnknownPayloadCoverage.None,
  tokenSeriesTruncation: UnknownPayloadCoverage.None,
  payloadClamped: UnknownPayloadCoverage.None,
  worktreeEntries: UnknownPayloadCoverage.None,
  sessionKind: UnknownPayloadCoverage.None,
} satisfies UnknownPayloadCoverageOf<NormalizedSession>;

export const SESSION_USAGE_EXTRAS_UNKNOWN_PAYLOAD_COVERAGE = {
  service_tiers: UnknownPayloadCoverage.Direct,
  speeds: UnknownPayloadCoverage.Direct,
  inference_geos: UnknownPayloadCoverage.Direct,
  reasoning_output_tokens: UnknownPayloadCoverage.None,
  web_search_requests: UnknownPayloadCoverage.None,
  efforts: UnknownPayloadCoverage.None,
} satisfies UnknownPayloadCoverageOf<NormalizedSession["usageExtras"]>;

export const TOOL_USE_UNKNOWN_PAYLOAD_COVERAGE = {
  name: UnknownPayloadCoverage.None,
  rawName: UnknownPayloadCoverage.None,
  normalizedName: UnknownPayloadCoverage.None,
  kind: UnknownPayloadCoverage.None,
  timestamp: UnknownPayloadCoverage.None,
  input: UnknownPayloadCoverage.Direct,
  output: UnknownPayloadCoverage.Direct,
  isError: UnknownPayloadCoverage.None,
  mcpServer: UnknownPayloadCoverage.None,
  mcpMethod: UnknownPayloadCoverage.None,
  mcpNamespace: UnknownPayloadCoverage.None,
  skillName: UnknownPayloadCoverage.None,
  diffDelta: UnknownPayloadCoverage.None,
  id: UnknownPayloadCoverage.None,
  providerToolUseId: UnknownPayloadCoverage.None,
  requestKey: UnknownPayloadCoverage.None,
  candidateRequestKeys: UnknownPayloadCoverage.None,
  requestUnresolved: UnknownPayloadCoverage.None,
  definitionSnapshot: UnknownPayloadCoverage.Text,
  resultTimestamp: UnknownPayloadCoverage.None,
  gitBranch: UnknownPayloadCoverage.None,
  subagentId: UnknownPayloadCoverage.None,
  outputFootprintTokens: UnknownPayloadCoverage.None,
  resultState: UnknownPayloadCoverage.None,
  closedloopResultFacts: UnknownPayloadCoverage.None,
  shellOperationIds: UnknownPayloadCoverage.None,
} satisfies UnknownPayloadCoverageOf<NormalizedToolUse>;

export const SUBAGENT_UNKNOWN_PAYLOAD_COVERAGE = {
  id: UnknownPayloadCoverage.None,
  parentId: UnknownPayloadCoverage.None,
  childSessionId: UnknownPayloadCoverage.None,
  name: UnknownPayloadCoverage.None,
  rawName: UnknownPayloadCoverage.None,
  normalizedName: UnknownPayloadCoverage.None,
  type: UnknownPayloadCoverage.None,
  task: UnknownPayloadCoverage.Text,
  startedAt: UnknownPayloadCoverage.None,
  endedAt: UnknownPayloadCoverage.None,
  status: UnknownPayloadCoverage.None,
  nativeSubagentId: UnknownPayloadCoverage.None,
  toolUses: UnknownPayloadCoverage.Nested,
  tokensByModel: UnknownPayloadCoverage.None,
  tokenSeries: UnknownPayloadCoverage.None,
  definitionSnapshot: UnknownPayloadCoverage.Text,
  metadata: UnknownPayloadCoverage.Direct,
} satisfies UnknownPayloadCoverageOf<NormalizedSubagent>;

export const MIN_RESPONSE_TEXT_CAP = MAX_SHORT_TEXT_LENGTH;

export function shrinkSessionText(
  session: NormalizedSession,
  maxUnits: number
): NormalizedSession {
  return shrinkTextValues(session, maxUnits) as NormalizedSession;
}

function shrinkTextValues(value: unknown, maxUnits: number): unknown {
  if (typeof value === "string") {
    return value.length <= maxUnits
      ? value
      : truncateMarkedCodeUnits(value, maxUnits);
  }
  if (Array.isArray(value)) {
    return value.map((item) => shrinkTextValues(item, maxUnits));
  }
  if (isPlainRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        shrinkTextValues(item, maxUnits),
      ])
    );
  }
  return value;
}
