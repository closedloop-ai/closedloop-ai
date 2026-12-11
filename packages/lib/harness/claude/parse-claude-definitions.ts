import { AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES } from "@repo/api/src/types/agent-component-invocation";
import { asRecord, stringValue, toIso } from "../parser-utils";
import type {
  NormalizedDefinitionKind,
  NormalizedDefinitionSnapshot,
  NormalizedSkillUse,
  NormalizedToolUse,
} from "../types";
import type { SessionAccumulator } from "./parse-claude-accumulator";
import { CLAUDE_DELEGATION_TOOL_NAMES } from "./parse-claude-delegations";

export function attachDefinitionSnapshot(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  const content = embeddedDefinitionContent(record);
  if (content === null) {
    return;
  }
  const capturedAt = toIso(record.timestamp);

  const sourceToolUseId = stringValue(record.sourceToolUseID);
  if (sourceToolUseId) {
    attachToolDefinition(sourceToolUseId, content, capturedAt, accumulator);
    return;
  }

  const promptId = stringValue(record.promptId);
  const commandIndex =
    promptId === null
      ? undefined
      : accumulator.slashCommandIndexByTurnId.get(promptId);
  const command =
    commandIndex === undefined
      ? undefined
      : accumulator.slashCommands[commandIndex];
  if (!command) {
    return;
  }
  const rawName =
    command.rawName ??
    (command.name.startsWith("/") ? command.name.slice(1) : command.name);
  command.definitionSnapshot = {
    kind: "command",
    rawName,
    normalizedName: command.normalizedName ?? command.name,
    content,
    capturedAt,
  };
}

function attachToolDefinition(
  sourceToolUseId: string,
  content: string,
  capturedAt: string | null,
  accumulator: SessionAccumulator
): void {
  const index = accumulator.toolUseIdIndex.get(sourceToolUseId);
  const toolUse = index === undefined ? undefined : accumulator.toolUses[index];
  if (!toolUse) {
    return;
  }
  if (toolUse.skillName) {
    toolUse.definitionSnapshot = definitionSnapshot(
      "skill",
      toolUse.skillName,
      toolUse.skillName,
      content,
      capturedAt
    );
    return;
  }
  if (!CLAUDE_DELEGATION_TOOL_NAMES.has(toolUse.name)) {
    return;
  }
  const input = asRecord(toolUse.input);
  const rawName =
    stringValue(input.subagent_type) ?? stringValue(input.agent_type);
  if (!rawName) {
    return;
  }
  toolUse.definitionSnapshot = definitionSnapshot(
    "subagent",
    rawName,
    rawName,
    content,
    capturedAt
  );
  for (const agent of accumulator.subagents.values()) {
    if (
      agent.type === rawName ||
      agent.name === rawName ||
      agent.nativeSubagentId === sourceToolUseId
    ) {
      agent.definitionSnapshot = toolUse.definitionSnapshot;
      break;
    }
  }
}

function definitionSnapshot(
  kind: NormalizedDefinitionKind,
  rawName: string,
  normalizedName: string,
  content: string,
  capturedAt: string | null
): NormalizedDefinitionSnapshot {
  return { kind, rawName, normalizedName, content, capturedAt };
}

const DEFINITION_HEADER_RE =
  /^Base directory for this (?:skill|agent|command): [^\r\n]+\r?\n\r?\n/;
const DEFINITION_ARGUMENTS_MARKER = "\n\nARGUMENTS:";

function embeddedDefinitionContent(
  record: Record<string, unknown>
): string | null {
  if (record.isMeta !== true) {
    return null;
  }
  const content = asRecord(record.message).content;
  const parts: string[] = [];
  if (typeof content === "string") {
    parts.push(content);
  } else if (Array.isArray(content)) {
    for (const raw of content) {
      const block = asRecord(raw);
      if (block.type === "text" && typeof block.text === "string") {
        parts.push(block.text);
      }
    }
  }
  const expanded = parts.join("\n");
  if (!DEFINITION_HEADER_RE.test(expanded)) {
    return null;
  }
  let body = expanded.replace(DEFINITION_HEADER_RE, "");
  const argumentsIndex = body.lastIndexOf(DEFINITION_ARGUMENTS_MARKER);
  if (argumentsIndex >= 0) {
    body = body.slice(0, argumentsIndex);
  }
  return new TextEncoder().encode(body).byteLength <=
    AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES
    ? body
    : null;
}

export function deriveSkills(
  toolUses: readonly NormalizedToolUse[]
): NormalizedSkillUse[] {
  const skills: NormalizedSkillUse[] = [];
  for (const toolUse of toolUses) {
    if (!toolUse.skillName) {
      continue;
    }
    skills.push({
      name: toolUse.skillName,
      timestamp: toolUse.timestamp,
      subagentId: toolUse.subagentId ?? null,
      ...(toolUse.providerToolUseId
        ? { providerToolUseId: toolUse.providerToolUseId }
        : {}),
      ...(toolUse.definitionSnapshot
        ? { definitionSnapshot: toolUse.definitionSnapshot }
        : {}),
    });
  }
  return skills;
}
