import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { z } from "zod";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";

const EDIT_TOOL_PATTERN = /Edit|Write|apply_patch/;
const GROK_EDIT_TOOLS: ReadonlySet<string> = new Set([
  "search_replace",
  "write",
  "hashline_edit",
]);
const PATCH_FILE_PATTERN =
  /^\*\*\* (?:(?:Update|Add|Delete) File|Move to): (.+)$/gm;
export function sessionIdFrom(event: SessionMeshHookEvent): string {
  return typeof event.data.session_id === "string" ? event.data.session_id : "";
}
export function nativeAgentId(event: SessionMeshHookEvent): string {
  const identity =
    typeof event.data.agent_id === "string"
      ? event.data.agent_id
      : event.data.session_id;
  return `${event.harness}:${String(identity ?? "")}`;
}
export function nativeFiles(event: SessionMeshHookEvent): string[] {
  const tool = event.data.tool_input;
  if (
    tool &&
    typeof tool === "object" &&
    "file_path" in tool &&
    typeof tool.file_path === "string"
  ) {
    return [tool.file_path];
  }
  let patch: unknown = tool;
  if (tool && typeof tool === "object" && "input" in tool) {
    patch = tool.input;
  }
  if (tool && typeof tool === "object" && "command" in tool) {
    patch = tool.command;
  }
  return typeof patch === "string"
    ? [...patch.matchAll(PATCH_FILE_PATTERN)]
        .map((match) => match[1])
        .filter((file): file is string => Boolean(file))
        .slice(0, 200)
    : [];
}

export function endsSessionMeshAgent(event: SessionMeshHookEvent): boolean {
  return event.hookType === "SessionEnd" || event.hookType === "SubagentStop";
}

export function messageKind(event: SessionMeshHookEvent, file?: string) {
  if (event.hookType === "SessionStart") {
    return "work_started";
  }
  if (event.hookType === "SessionEnd") {
    return "session_ended";
  }
  if (file && event.hookType === "PreToolUse" && isSessionMeshEditTool(event)) {
    return "claim";
  }
  return null;
}

export function isSessionMeshEditTool(event: SessionMeshHookEvent): boolean {
  const toolName = String(event.data.tool_name);
  return event.harness === SessionMeshHarness.Grok
    ? GROK_EDIT_TOOLS.has(toolName)
    : EDIT_TOOL_PATTERN.test(toolName);
}

export function pollsSessionMeshContext(event: SessionMeshHookEvent): boolean {
  return [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "SubagentStart",
  ].includes(event.hookType);
}

export function takesSessionMeshContext(event: SessionMeshHookEvent): boolean {
  if (["Stop", "SessionEnd", "SubagentStop"].includes(event.hookType)) {
    return false;
  }
  return (
    event.harness !== SessionMeshHarness.Grok ||
    ["PreToolUse", "PostToolUse"].includes(event.hookType)
  );
}

export function transcriptPathFrom(
  event: SessionMeshHookEvent
): string | undefined {
  const parsed = transcriptPath.safeParse(event.data.transcript_path);
  return parsed.success ? parsed.data : undefined;
}

export const SESSION_MESH_TRANSCRIPT_PATH_MAX = 4096;
const transcriptPath = z.string().min(1).max(SESSION_MESH_TRANSCRIPT_PATH_MAX);
