import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { redactSecrets } from "@repo/lib/security/redact-secrets";
import { z } from "zod";
import { codexToolOutputSucceeded } from "../../shared/codex-tool-output.js";
import {
  isSessionMeshDocumentWriteTool,
  sessionMeshDocumentWork,
} from "./session-mesh-document-work.js";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";
import { isSessionMeshEditTool } from "./session-mesh-hook-event-fields.js";
import {
  isSessionMeshShellTool,
  type SessionMeshWorkEvidence,
  type SessionMeshWorktreeBranch,
  sessionMeshShellCode,
  sessionMeshShellCommandActs,
  sessionMeshShellWork,
} from "./session-mesh-work-evidence.js";

const MAX_COMMAND_TEXT = 20_000;
const POST_TOOL_USE = "PostToolUse";
const SHELL_SCRIPT_FLAG = /^-[a-z]*c$/;

export function isSessionMeshIdleToolEvent(
  event: SessionMeshHookEvent
): boolean {
  const toolName = event.data.tool_name;
  if (isSessionMeshShellTool(toolName)) {
    return !(
      isCompletedTool(event) &&
      sessionMeshShellCommandActs(sessionMeshShellCommand(event))
    );
  }
  if (isSessionMeshDocumentWriteTool(toolName)) {
    return (
      !isCompletedTool(event) ||
      sessionMeshDocumentWork(event.data.tool_input).length === 0
    );
  }
  return (
    event.harness === SessionMeshHarness.Grok &&
    event.hookType === "PreToolUse" &&
    !isSessionMeshEditTool(event)
  );
}

export function sessionMeshShellCommand(event: SessionMeshHookEvent): string {
  const input = event.data.tool_input;
  if (!input || typeof input !== "object") {
    return "";
  }
  const { command, cmd } = input as Record<string, unknown>;
  let text = "";
  if (typeof command === "string") {
    text = command;
  } else if (Array.isArray(command)) {
    const argv = command.filter((part) => typeof part === "string");
    text =
      argv.length >= 3 && SHELL_SCRIPT_FLAG.test(argv.at(-2) ?? "")
        ? (argv.at(-1) ?? "")
        : argv.join(" ");
  } else if (typeof cmd === "string") {
    text = cmd;
  }
  return text ? redactSecrets(text.slice(0, MAX_COMMAND_TEXT)) : "";
}

export function sessionMeshObservedToolInput(
  event: SessionMeshHookEvent
): unknown {
  return isSessionMeshShellTool(event.data.tool_name)
    ? { command: sessionMeshShellCode(sessionMeshShellCommand(event)) }
    : event.data.tool_input;
}

function isCompletedTool(event: SessionMeshHookEvent): boolean {
  if (event.hookType !== POST_TOOL_USE) {
    return false;
  }
  const response = event.data.tool_response;
  if (event.harness === "codex") {
    return codexToolOutputSucceeded(response) !== false;
  }
  if (
    event.harness === SessionMeshHarness.Grok &&
    isSessionMeshShellTool(event.data.tool_name)
  ) {
    return grokShellResult.safeParse(response).success;
  }
  if (!response || typeof response !== "object") {
    return true;
  }
  const {
    interrupted,
    is_error: snakeError,
    isError,
  } = response as Record<string, unknown>;
  return !(interrupted === true || snakeError === true || isError === true);
}

export function sessionMeshToolWork(
  event: SessionMeshHookEvent,
  repository: string,
  context: { branch?: string; worktreeBranch?: SessionMeshWorktreeBranch }
): SessionMeshWorkEvidence[] | null {
  const toolName = event.data.tool_name;
  const shell = isSessionMeshShellTool(toolName);
  if (!(shell || isSessionMeshDocumentWriteTool(toolName))) {
    return null;
  }
  if (!isCompletedTool(event)) {
    return [];
  }
  return shell
    ? sessionMeshShellWork(
        sessionMeshShellCommand(event),
        repository,
        context.branch,
        context.worktreeBranch
      )
    : sessionMeshDocumentWork(event.data.tool_input);
}

const grokShellResult = z.object({
  exit_code: z.literal(0),
  timed_out: z.literal(false).optional(),
  signal: z.null().optional(),
});
