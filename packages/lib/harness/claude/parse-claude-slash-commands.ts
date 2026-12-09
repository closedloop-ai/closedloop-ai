import { stringValue } from "../parser-utils";
import type { SessionAccumulator } from "./parse-claude-accumulator";
import { findSlashCommandInvocations } from "./slash-command-invocation";

export function collectSlashCommands(
  record: Record<string, unknown>,
  text: string,
  timestamp: string | null,
  accumulator: SessionAccumulator
): void {
  if (!timestamp) {
    return;
  }
  const userTurnId = stringValue(record.promptId) ?? stringValue(record.uuid);
  for (const invocation of findSlashCommandInvocations(text)) {
    const index = accumulator.slashCommands.length;
    accumulator.slashCommands.push({
      name: invocation.name,
      timestamp,
      ...(userTurnId ? { userTurnId } : {}),
    });
    if (userTurnId) {
      accumulator.slashCommandIndexByTurnId.set(userTurnId, index);
    }
  }
}
