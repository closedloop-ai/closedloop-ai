import type { JsonObject, JsonValue } from "@repo/api/src/types/common";
import { isRecord } from "../harness/type-guards";
import { redactSecrets } from "../security/redact-secrets";
import { METADATA_MESSAGES_TRUNCATED_KEY } from "../session-trace/transcript";
import {
  AGENT_TURN_TIMESTAMPS_METADATA_KEY,
  MAX_METADATA_AGENT_TURN_TIMESTAMPS,
} from "./agent-turn-timestamps";
import {
  HUMAN_TURN_TIMESTAMPS_METADATA_KEY,
  isHumanTurnTimestamp,
  MAX_METADATA_HUMAN_TURN_TIMESTAMPS,
} from "./human-turn-timestamps";

export const MAX_METADATA_DEPTH = 4;
export const MAX_METADATA_KEYS = 80;
export const MAX_METADATA_ARRAY_ITEMS = 100;
export const MAX_METADATA_STRING_CHARS = 1024;
export const MAX_METADATA_MESSAGES = 100;
export const MAX_METADATA_MESSAGE_TEXT_CHARS = 2500;
export const MAX_METADATA_TOTAL_MESSAGE_TEXT_CHARS = 60_000;
export const MIN_METADATA_MESSAGE_TEXT_CHARS = 160;
export const OMITTED_METADATA_KEYS: ReadonlySet<string> = new Set([
  "tokenSeries",
]);

export const MetadataContentPolicy = {
  Retain: "retain",
  Omit: "omit",
} as const;
export type MetadataContentPolicy =
  (typeof MetadataContentPolicy)[keyof typeof MetadataContentPolicy];

export const STRUCTURAL_METADATA_STRING_PATHS: ReadonlySet<string> = new Set([
  "version",
  "slug",
  "gitBranch",
  "entrypoint",
  "permissionMode",
  "messages.role",
  "messages.timestamp",
  "messages.model",
  "slashCommands.name",
  "slashCommands.normalizedName",
  "slashCommands.userTurnId",
  "slashCommands.timestamp",
  "slashCommands.definitionSnapshot.normalizedName",
  "plans.source",
  "plans.timestamp",
  "usageExtras.service_tiers",
  "usageExtras.speeds",
  "usageExtras.inference_geos",
  "claudeDesktopOrigin.sessionId",
  "claudeDesktopOrigin.scheduledTaskId",
  "harnessLaunchAttribution.threadSource",
  "harnessLaunchAttribution.promptSource",
  "harnessLaunchAttribution.agentRole",
  "harnessLaunchAttribution.agentNickname",
  "harnessLaunchAttribution.firstAttributedSkill",
  "harnessLaunchAttribution.parentThreadId",
]);

export type MetadataMessageTextTruncation = "complete" | "previewed";

export const METADATA_MESSAGE_TEXT_TRUNCATION_KEY = "textTruncation" as const;

export function compactMetadataForPreview(
  metadata: unknown,
  contentPolicy: MetadataContentPolicy = MetadataContentPolicy.Retain
): JsonObject | null {
  return compactMetadataFromRoot(metadata, contentPolicy, "");
}

export const AGENT_METADATA_PATH_ROOT = "agents.metadata";

export function compactAgentMetadataForPreview(
  metadata: unknown,
  contentPolicy: MetadataContentPolicy = MetadataContentPolicy.Retain
): JsonObject | null {
  return compactMetadataFromRoot(
    metadata,
    contentPolicy,
    AGENT_METADATA_PATH_ROOT
  );
}

function compactMetadataFromRoot(
  metadata: unknown,
  contentPolicy: MetadataContentPolicy,
  rootPath: string
): JsonObject | null {
  if (!isRecord(metadata)) {
    return null;
  }
  const compacted = compactMetadataObject(metadata, 0, contentPolicy, rootPath);
  return compacted && Object.keys(compacted).length > 0 ? compacted : null;
}

function childPath(parentPath: string, key: string): string {
  return parentPath ? `${parentPath}.${key}` : key;
}

function compactMetadataObject(
  metadata: Record<string, unknown>,
  depth: number,
  contentPolicy: MetadataContentPolicy,
  parentPath: string
): JsonObject | null {
  if (depth > MAX_METADATA_DEPTH) {
    return null;
  }
  const compacted: JsonObject = Object.create(null);
  for (const [key, value] of Object.entries(metadata).slice(
    0,
    MAX_METADATA_KEYS
  )) {
    if (OMITTED_METADATA_KEYS.has(key)) {
      continue;
    }
    const path = childPath(parentPath, key);
    const compactValue = compactMetadataEntry(
      key,
      value,
      depth,
      path,
      contentPolicy
    );
    if (compactValue !== undefined) {
      compacted[key] = compactValue;
    }
  }
  if (parentPath === "" && messagesWereCut(metadata, compacted)) {
    compacted[METADATA_MESSAGES_TRUNCATED_KEY] = true;
  }
  return Object.keys(compacted).length > 0 ? { ...compacted } : null;
}

function compactMetadataMessages(
  value: unknown,
  contentPolicy: MetadataContentPolicy,
  path: string
): JsonValue {
  if (!Array.isArray(value)) {
    return compactMetadataValue(value, 1, path, contentPolicy) ?? null;
  }
  let remainingTextChars = MAX_METADATA_TOTAL_MESSAGE_TEXT_CHARS;
  return value.slice(0, MAX_METADATA_MESSAGES).map((item) => {
    if (!isRecord(item)) {
      return null;
    }
    const compacted: JsonObject = {};
    copyStringMetadata(item, compacted, "role", contentPolicy, path);
    copyStringMetadata(item, compacted, "timestamp", contentPolicy, path);
    copyStringMetadata(item, compacted, "model", contentPolicy, path);
    if (contentPolicy === MetadataContentPolicy.Retain) {
      const perMessageTextCap = Math.min(
        MAX_METADATA_MESSAGE_TEXT_CHARS,
        Math.max(remainingTextChars, MIN_METADATA_MESSAGE_TEXT_CHARS)
      );
      if (perMessageTextCap > 0) {
        remainingTextChars -= copyRedactedText(
          item,
          compacted,
          perMessageTextCap
        );
      }
    }
    copyBooleanMetadata(item, compacted, "isThinking");
    copyBooleanMetadata(item, compacted, "isSynthetic");
    copyBooleanMetadata(item, compacted, "isForkReplayed");
    return compacted;
  });
}

function compactMetadataValue(
  value: unknown,
  depth: number,
  path: string,
  contentPolicy: MetadataContentPolicy
): JsonValue | undefined {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number"
  ) {
    return value;
  }
  if (typeof value === "string") {
    return retainedString(value, path, contentPolicy);
  }
  if (Array.isArray(value)) {
    if (depth > MAX_METADATA_DEPTH) {
      return [];
    }
    return value
      .slice(0, MAX_METADATA_ARRAY_ITEMS)
      .map(
        (item) =>
          compactMetadataValue(item, depth + 1, path, contentPolicy) ?? null
      );
  }
  if (isRecord(value)) {
    return compactMetadataObject(value, depth, contentPolicy, path);
  }
  return undefined;
}

function copyStringMetadata(
  source: Record<string, unknown>,
  target: JsonObject,
  key: string,
  contentPolicy: MetadataContentPolicy,
  parentPath: string
): void {
  const value = source[key];
  if (typeof value !== "string") {
    return;
  }
  const retained = retainedString(
    value,
    childPath(parentPath, key),
    contentPolicy
  );
  if (retained !== undefined) {
    target[key] = retained;
  }
}

function copyBooleanMetadata(
  source: Record<string, unknown>,
  target: JsonObject,
  key: string
): void {
  const value = source[key];
  if (typeof value === "boolean") {
    target[key] = value;
  }
}

function copyRedactedText(
  source: Record<string, unknown>,
  target: JsonObject,
  maxChars: number
): number {
  const value = source.text;
  if (typeof value !== "string") {
    return 0;
  }
  const redacted = redactSecrets(value);
  const stored = truncateString(redacted, maxChars);
  target.text = stored;
  const wasAlreadyPreviewed =
    source[METADATA_MESSAGE_TEXT_TRUNCATION_KEY] === "previewed";
  const truncation: MetadataMessageTextTruncation =
    stored.length < redacted.length || wasAlreadyPreviewed
      ? "previewed"
      : "complete";
  target[METADATA_MESSAGE_TEXT_TRUNCATION_KEY] = truncation;
  return stored.length;
}

function truncateString(value: string, maxChars: number): string {
  return value.length > maxChars ? value.slice(0, maxChars) : value;
}

function retainedString(
  value: string,
  path: string,
  contentPolicy: MetadataContentPolicy
): string | undefined {
  if (
    contentPolicy === MetadataContentPolicy.Omit &&
    !STRUCTURAL_METADATA_STRING_PATHS.has(path)
  ) {
    return undefined;
  }
  return redactedAndTruncated(value, MAX_METADATA_STRING_CHARS);
}

function redactedAndTruncated(value: string, maxChars: number): string {
  return truncateString(redactSecrets(value), maxChars);
}

function compactMetadataEntry(
  key: string,
  value: unknown,
  depth: number,
  path: string,
  contentPolicy: MetadataContentPolicy
): JsonValue | undefined {
  if (key === "messages") {
    return compactMetadataMessages(value, contentPolicy, path);
  }
  if (path === METADATA_MESSAGES_TRUNCATED_KEY) {
    return undefined;
  }
  if (path === HUMAN_TURN_TIMESTAMPS_METADATA_KEY) {
    return compactTurnTimestamps(
      value,
      depth,
      path,
      contentPolicy,
      MAX_METADATA_HUMAN_TURN_TIMESTAMPS
    );
  }
  if (path === AGENT_TURN_TIMESTAMPS_METADATA_KEY) {
    return compactTurnTimestamps(
      value,
      depth,
      path,
      contentPolicy,
      MAX_METADATA_AGENT_TURN_TIMESTAMPS
    );
  }
  return compactMetadataValue(value, depth + 1, path, contentPolicy);
}

function compactTurnTimestamps(
  value: unknown,
  depth: number,
  path: string,
  contentPolicy: MetadataContentPolicy,
  maxEntries: number
): JsonValue | undefined {
  if (!Array.isArray(value)) {
    return compactMetadataValue(value, depth + 1, path, contentPolicy);
  }
  if (value.length > maxEntries) {
    return undefined;
  }
  const entries: JsonValue[] = [];
  for (const item of value) {
    if (!isHumanTurnTimestamp(item)) {
      return undefined;
    }
    entries.push(item);
  }
  return entries;
}

function messagesWereCut(
  source: Record<string, unknown>,
  compacted: JsonObject
): boolean {
  const { messages } = source;
  if (!(Array.isArray(messages) && Array.isArray(compacted.messages))) {
    return false;
  }
  if (messages.length > MAX_METADATA_MESSAGES) {
    return true;
  }
  return (
    messages.length === MAX_METADATA_MESSAGES &&
    source[METADATA_MESSAGES_TRUNCATED_KEY] === true
  );
}
