import type { NormalizedToolUse } from "../types";

const SYSTEM_REMINDER_RE = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

const LOCAL_COMMAND_STDOUT_PREFIX = "<local-command-stdout>";

const TEAMMATE_MESSAGE_PREFIX = "Another Claude session sent a message:";

const COMMAND_NAME_TAG_RE = /<command-name>([^<]+)<\/command-name>/;
const COMMAND_ARGS_TAG_RE = /<command-args>([^<]*)<\/command-args>/;

export const AUTONOMOUS_LOOP_SENTINEL = "<<autonomous-loop-dynamic>>";

export type ScheduledPromptRegistration = {
  readonly prompt: string;
  readonly toolUse: NormalizedToolUse;
  consumed: boolean;
};

export type ScheduledPromptRegistry = {
  readonly scheduledPrompts: ScheduledPromptRegistration[];
};

export function isLocalCommandStdout(text: string): boolean {
  return text.trim().startsWith(LOCAL_COMMAND_STDOUT_PREFIX);
}

function isSystemReminderOnly(text: string): boolean {
  const stripped = text.replace(SYSTEM_REMINDER_RE, "").trim();
  return stripped.length === 0 && text.trim().length > 0;
}

export function recordScheduledPrompt(
  registry: ScheduledPromptRegistry,
  prompt: string,
  toolUse: NormalizedToolUse
): void {
  registry.scheduledPrompts.push({ prompt, toolUse, consumed: false });
}

function consumeScheduledPrompt(
  registry: ScheduledPromptRegistry,
  key: string
): boolean {
  const match = registry.scheduledPrompts.find(
    (entry) =>
      !(entry.consumed || entry.toolUse.isError === true) &&
      entry.prompt === key
  );
  if (!match) {
    return false;
  }
  match.consumed = true;
  return true;
}

export function isAutomatedPromptInjection(
  registry: ScheduledPromptRegistry,
  text: string
): boolean {
  const trimmed = text.trim();
  if (
    isLocalCommandStdout(trimmed) ||
    trimmed.startsWith(TEAMMATE_MESSAGE_PREFIX) ||
    isSystemReminderOnly(trimmed)
  ) {
    return true;
  }
  if (registry.scheduledPrompts.length === 0) {
    return false;
  }
  if (consumeScheduledPrompt(registry, trimmed)) {
    return true;
  }
  if (consumeExactSlashCommandForm(registry, text)) {
    return true;
  }
  return consumeScheduledPrompt(registry, AUTONOMOUS_LOOP_SENTINEL);
}

function consumeExactSlashCommandForm(
  registry: ScheduledPromptRegistry,
  text: string
): boolean {
  const nameMatch = COMMAND_NAME_TAG_RE.exec(text);
  if (!nameMatch) {
    return false;
  }
  const name = nameMatch[1].trim();
  const argsMatch = COMMAND_ARGS_TAG_RE.exec(text);
  const args = argsMatch ? argsMatch[1].trim() : "";
  const typedForm = args ? `${name} ${args}` : name;
  return (
    consumeScheduledPrompt(registry, typedForm) ||
    (typedForm.startsWith("/") &&
      consumeScheduledPrompt(registry, typedForm.slice(1)))
  );
}
