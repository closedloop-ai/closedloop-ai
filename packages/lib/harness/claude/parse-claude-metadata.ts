import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import { parsePullRequestNumber } from "@repo/api/src/types/session-artifact-link";
import {
  asRecord,
  boundedStringValue,
  isValidTurnDurationMs,
  stringValue,
  toIso,
} from "../parser-utils";
import type { NormalizedWorktreeEntry } from "../types";
import {
  ClaudeRecordType,
  type SessionAccumulator,
} from "./parse-claude-accumulator";
import {
  AI_TITLE_ATTRIBUTES,
  ATTACHMENT_ATTRIBUTES,
  collectUnknownAttributes,
  FILE_HISTORY_SNAPSHOT_ATTRIBUTES,
  LAST_PROMPT_ATTRIBUTES,
  MODE_ATTRIBUTES,
  noteUnknownQueuedCommandMode,
  PERMISSION_MODE_ATTRIBUTES,
  PR_LINK_ATTRIBUTES,
  QUEUE_OPERATION_ATTRIBUTES,
  SYSTEM_ATTRIBUTES,
  WORKTREE_STATE_ATTRIBUTES,
} from "./parse-claude-drift";
import {
  contentBlockText,
  isHumanOrigin,
  pushHumanTurn,
} from "./parse-claude-user";

export function processAttachmentRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  const rawAttachment = asRecord(record.attachment);
  captureQueuedPrompt(rawAttachment, record, accumulator, replayed);
  const attachment = replayed ? {} : rawAttachment;
  const attachmentType = stringValue(attachment.type);
  const succeeded = attachmentType === "hook_success";
  const failed =
    attachmentType === "hook_error" ||
    attachmentType === "hook_non_blocking_error";
  const name = stringValue(attachment.hookName)?.trim();
  if (name && (succeeded || failed)) {
    const timestamp = toIso(record.timestamp);
    const command = stringValue(attachment.command);
    const identity = [
      name,
      timestamp ?? "",
      stringValue(attachment.toolUseID) ?? "",
      command ?? "",
    ].join("\u0000");
    if (!accumulator.seenHooks.has(identity)) {
      accumulator.seenHooks.add(identity);
      const stdout = stringValue(attachment.stdout);
      accumulator.hooks.push({
        name,
        event: stringValue(attachment.hookEvent),
        command,
        succeeded,
        timestamp,
        ...(stdout === undefined || stdout === null
          ? {}
          : {
              stdoutFootprintTokens:
                estimateAgentComponentFootprintTokens(stdout),
            }),
      });
    }
  }
  collectUnknownAttributes(
    ClaudeRecordType.Attachment,
    record,
    ATTACHMENT_ATTRIBUTES,
    accumulator
  );
}

export function processAiTitleRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  const title = stringValue(record.aiTitle)?.trim();
  if (title) {
    accumulator.aiTitle = title;
  }
  collectUnknownAttributes(
    ClaudeRecordType.AiTitle,
    record,
    AI_TITLE_ATTRIBUTES,
    accumulator
  );
}

export function processLastPromptRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  collectUnknownAttributes(
    ClaudeRecordType.LastPrompt,
    record,
    LAST_PROMPT_ATTRIBUTES,
    accumulator
  );
}

export function processModeRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  collectUnknownAttributes(
    ClaudeRecordType.Mode,
    record,
    MODE_ATTRIBUTES,
    accumulator
  );
}

export function processPermissionModeRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  collectUnknownAttributes(
    ClaudeRecordType.PermissionMode,
    record,
    PERMISSION_MODE_ATTRIBUTES,
    accumulator
  );
}

export function processPrLinkRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  if (replayed) {
    return;
  }
  const url = stringValue(record.prUrl);
  const parsedNumber =
    typeof record.prNumber === "number"
      ? parsePullRequestNumber(record.prNumber)
      : null;
  if (typeof record.prNumber === "number" && parsedNumber === null) {
    accumulator.malformedPrLinkNumbers++;
  }
  const number = parsedNumber === null ? null : String(parsedNumber);
  if (url && number && !accumulator.seenPrLinks.has(url)) {
    accumulator.seenPrLinks.add(url);
    accumulator.prLinks.push({
      number,
      repo: stringValue(record.prRepository) ?? undefined,
      url,
    });
  }
  collectUnknownAttributes(
    ClaudeRecordType.PrLink,
    record,
    PR_LINK_ATTRIBUTES,
    accumulator
  );
}

export function processFileHistorySnapshotRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  collectUnknownAttributes(
    ClaudeRecordType.FileHistorySnapshot,
    record,
    FILE_HISTORY_SNAPSHOT_ATTRIBUTES,
    accumulator
  );
}

export function processSystemRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  const durationMs = replayed ? null : record.durationMs;
  if (
    record.subtype === "turn_duration" &&
    typeof durationMs === "number" &&
    isValidTurnDurationMs(durationMs)
  ) {
    accumulator.turnDurations.push({
      durationMs,
      timestamp: toIso(record.timestamp),
    });
  }
  collectUnknownAttributes(
    ClaudeRecordType.System,
    record,
    SYSTEM_ATTRIBUTES,
    accumulator
  );
}

export function processQueueOperationRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  collectUnknownAttributes(
    ClaudeRecordType.QueueOperation,
    record,
    QUEUE_OPERATION_ATTRIBUTES,
    accumulator
  );
}

export function processWorktreeStateRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  collectUnknownAttributes(
    ClaudeRecordType.WorktreeState,
    record,
    WORKTREE_STATE_ATTRIBUTES,
    accumulator
  );
  const entry = worktreeEntry(asRecord(record.worktreeSession));
  if (entry !== null) {
    accumulator.worktreeEntries.set(worktreeEntryKey(entry), entry);
  }
}

function worktreeEntry(
  session: Record<string, unknown>
): NormalizedWorktreeEntry | null {
  const base = worktreeCommonFields(session);
  if (base === null) {
    return null;
  }
  const originalBranch = boundedStringValue(session.originalBranch);
  const originalHeadCommit = boundedStringValue(session.originalHeadCommit);
  if (originalBranch !== null && originalHeadCommit !== null) {
    return { ...base, originalBranch, originalHeadCommit };
  }
  return session.enteredExisting === true
    ? { ...base, enteredExisting: true }
    : null;
}

function worktreeCommonFields(session: Record<string, unknown>): {
  worktreePath: string;
  worktreeName: string;
  worktreeBranch: string;
  originalCwd: string;
  preEnterOriginalCwd: string;
} | null {
  const worktreePath = boundedStringValue(session.worktreePath);
  const worktreeName = boundedStringValue(session.worktreeName);
  const worktreeBranch = boundedStringValue(session.worktreeBranch);
  const originalCwd = boundedStringValue(session.originalCwd);
  const preEnterOriginalCwd = boundedStringValue(session.preEnterOriginalCwd);
  if (
    worktreePath === null ||
    worktreeName === null ||
    worktreeBranch === null ||
    originalCwd === null ||
    preEnterOriginalCwd === null
  ) {
    return null;
  }
  return {
    worktreePath,
    worktreeName,
    worktreeBranch,
    originalCwd,
    preEnterOriginalCwd,
  };
}

function worktreeEntryKey(entry: NormalizedWorktreeEntry): string {
  return JSON.stringify(
    Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))
  );
}

const QUEUED_COMMAND_ATTACHMENT_TYPE = "queued_command";
const QUEUED_COMMAND_PROMPT_MODE = "prompt";
const QUEUED_COMMAND_TASK_NOTIFICATION_MODE = "task-notification";
const KNOWN_QUEUED_COMMAND_MODES: ReadonlySet<string> = new Set([
  QUEUED_COMMAND_PROMPT_MODE,
  QUEUED_COMMAND_TASK_NOTIFICATION_MODE,
]);

function captureQueuedPrompt(
  attachment: Record<string, unknown>,
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  if (stringValue(attachment.type) !== QUEUED_COMMAND_ATTACHMENT_TYPE) {
    return;
  }
  const mode = stringValue(attachment.commandMode);
  if (mode === null || !KNOWN_QUEUED_COMMAND_MODES.has(mode)) {
    noteUnknownQueuedCommandMode(
      ClaudeRecordType.Attachment,
      mode,
      accumulator
    );
  }
  const isQueuedPrompt = mode === QUEUED_COMMAND_PROMPT_MODE;
  if (!(isQueuedPrompt && isHumanOrigin(attachment.origin))) {
    return;
  }
  const text = contentBlockText(attachment.prompt).trim();
  if (text) {
    pushHumanTurn(accumulator, toIso(record.timestamp), text, replayed);
  }
}
