import {
  boundMessage,
  renderDiagnosticName,
} from "../../diagnostics/log-safe-text";
import { stringValue } from "../parser-utils";
import {
  ABSENT_FIELD_VALUE,
  type ClaudeRecordType,
  type ParseSessionLogger,
  type SessionAccumulator,
} from "./parse-claude-accumulator";

const COMMON_ATTRIBUTES: ReadonlySet<string> = new Set([
  "type",
  "timestamp",
  "cwd",
  "version",
  "slug",
  "gitBranch",
  "entrypoint",
  "permissionMode",
  "teamName",
  "sessionId",
  "session_id",
  "uuid",
  "parentUuid",
  "userType",
  "isSidechain",
  "isCompactSummary",
  "isApiErrorMessage",
  "sessionKind",
  "forkedFrom",
]);

export const USER_ATTRIBUTES: ReadonlySet<string> = new Set([
  "message",
  "imagePasteIds",
  "interruptedMessageId",
  "isMeta",
  "origin",
  "promptId",
  "promptSource",
  "sourceToolAssistantUUID",
  "sourceToolUseID",
  "toolDenialKind",
  "toolUseResult",
  "classifierMetaLines",
  "isVisibleInTranscriptOnly",
  "mcpMeta",
  "queueOrigin",
  "queuePriority",
  "turnCompanion",
  "userFeedback",
  "queueSkipAttachments",
]);
export const ASSISTANT_ATTRIBUTES: ReadonlySet<string> = new Set([
  "message",
  "requestId",
  "apiErrorStatus",
  "error",
  "isApiErrorMessage",
  "agentId",
  "attributionAgent",
  "attributionMcpServer",
  "attributionMcpTool",
  "attributionPlugin",
  "attributionSkill",
  "isAbortedMidStream",
  "effort",
  "apiBlockIndex",
  "perTurnEffort",
  "wireIngestContext",
  "wireToolInputs",
]);
export const ATTACHMENT_ATTRIBUTES: ReadonlySet<string> = new Set([
  "attachment",
  "rendered",
  "renderedInHumanTurn",
]);
export const AI_TITLE_ATTRIBUTES: ReadonlySet<string> = new Set(["aiTitle"]);
export const LAST_PROMPT_ATTRIBUTES: ReadonlySet<string> = new Set([
  "lastPrompt",
  "leafUuid",
  "explicit",
]);
export const MODE_ATTRIBUTES: ReadonlySet<string> = new Set(["mode"]);
export const PERMISSION_MODE_ATTRIBUTES: ReadonlySet<string> = new Set();
export const PR_LINK_ATTRIBUTES: ReadonlySet<string> = new Set([
  "prNumber",
  "prRepository",
  "prUrl",
]);
export const FILE_HISTORY_SNAPSHOT_ATTRIBUTES: ReadonlySet<string> = new Set([
  "isSnapshotUpdate",
  "messageId",
  "snapshot",
]);
export const SYSTEM_ATTRIBUTES: ReadonlySet<string> = new Set([
  "subtype",
  "content",
  "level",
  "durationMs",
  "isMeta",
  "toolUseID",
  "stopReason",
  "hasOutput",
  "messageCount",
  "preventedContinuation",
  "hookAdditionalContext",
  "hookCount",
  "hookErrors",
  "hookInfos",
  "cronKind",
  "logicalParentUuid",
  "compactMetadata",
]);
export const QUEUE_OPERATION_ATTRIBUTES: ReadonlySet<string> = new Set([
  "operation",
  "content",
  "reason",
]);
export const WORKTREE_STATE_ATTRIBUTES: ReadonlySet<string> = new Set([
  "worktreeSession",
]);

const MAX_UNKNOWN_RECORD_TYPES = 50;
const MAX_UNKNOWN_ATTRIBUTES_PER_TYPE = 50;

export function countUnknownRecordType(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  if (!accumulator.collectDiagnostics) {
    return;
  }
  const key = renderDiagnosticName(
    stringValue(record.type) ?? ABSENT_FIELD_VALUE
  );
  const existing = accumulator.unknownRecordTypes.get(key);
  if (existing === undefined) {
    if (accumulator.unknownRecordTypes.size >= MAX_UNKNOWN_RECORD_TYPES) {
      accumulator.droppedUnknownTypes++;
      return;
    }
    accumulator.unknownRecordTypes.set(key, 1);
    return;
  }
  accumulator.unknownRecordTypes.set(key, existing + 1);
}

export function collectUnknownAttributes(
  type: ClaudeRecordType,
  record: Record<string, unknown>,
  known: ReadonlySet<string>,
  accumulator: SessionAccumulator
): void {
  if (!accumulator.collectDiagnostics) {
    return;
  }
  for (const attribute of Object.keys(record)) {
    if (COMMON_ATTRIBUTES.has(attribute) || known.has(attribute)) {
      continue;
    }
    noteUnknownName(type, attribute, accumulator);
  }
}

function reportUnknownRecordTypes(
  accumulator: SessionAccumulator,
  logger?: ParseSessionLogger
): void {
  if (!logger || accumulator.unknownRecordTypes.size === 0) {
    return;
  }
  const summary = [...accumulator.unknownRecordTypes]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, count]) => `${type} (${count})`)
    .join(", ");
  const overflow =
    accumulator.droppedUnknownTypes > 0
      ? ` (+${accumulator.droppedUnknownTypes} record(s) past the ${MAX_UNKNOWN_RECORD_TYPES}-type cap)`
      : "";
  logger(boundMessage(`Unknown record types: ${summary}${overflow}`));
}

function reportUnknownAttributes(
  accumulator: SessionAccumulator,
  logger?: ParseSessionLogger
): void {
  if (!logger) {
    return;
  }
  const types = [...accumulator.unknownAttributes].sort((a, b) =>
    a[0].localeCompare(b[0])
  );
  for (const [type, attributes] of types) {
    const dropped = accumulator.droppedUnknownAttributes.get(type) ?? 0;
    const overflow =
      dropped > 0
        ? ` (+${dropped} past the ${MAX_UNKNOWN_ATTRIBUTES_PER_TYPE}-attribute cap)`
        : "";
    const listed = [...attributes]
      .sort((a, b) => a.localeCompare(b))
      .join(", ");
    logger(
      boundMessage(
        `Unknown attributes for record type ${renderDiagnosticName(type)}: ${listed}${overflow}`
      )
    );
  }
}

export function reportUnknownRecords(
  accumulator: SessionAccumulator,
  logger?: ParseSessionLogger
): void {
  reportUnknownRecordTypes(accumulator, logger);
  reportUnknownAttributes(accumulator, logger);
  reportUnreadableTimestamps(accumulator, logger);
}

function reportUnreadableTimestamps(
  accumulator: SessionAccumulator,
  logger?: ParseSessionLogger
): void {
  if (!logger || accumulator.unreadableTimestamps === 0) {
    return;
  }
  const total = accumulator.startedAt
    ? ""
    : " — NO timestamp survived, so this transcript imports no session at all and will be re-scanned on every pass";
  logger(
    boundMessage(
      `Unreadable timestamps: ${accumulator.unreadableTimestamps} record(s)${total}`
    )
  );
}

export function noteUnknownQueuedCommandMode(
  type: ClaudeRecordType,
  mode: string | null,
  accumulator: SessionAccumulator
): void {
  if (!accumulator.collectDiagnostics) {
    return;
  }
  noteUnknownName(
    type,
    `attachment.commandMode=${mode ?? ABSENT_FIELD_VALUE}`,
    accumulator
  );
}

function noteUnknownName(
  type: ClaudeRecordType,
  name: string,
  accumulator: SessionAccumulator
): void {
  let unknown = accumulator.unknownAttributes.get(type);
  if (!unknown) {
    unknown = new Set<string>();
    accumulator.unknownAttributes.set(type, unknown);
  }
  const rendered = renderDiagnosticName(name);
  if (unknown.has(rendered)) {
    return;
  }
  if (unknown.size >= MAX_UNKNOWN_ATTRIBUTES_PER_TYPE) {
    accumulator.droppedUnknownAttributes.set(
      type,
      (accumulator.droppedUnknownAttributes.get(type) ?? 0) + 1
    );
    return;
  }
  unknown.add(rendered);
}
