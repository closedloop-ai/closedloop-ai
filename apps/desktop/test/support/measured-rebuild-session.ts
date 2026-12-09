import type { NormalizedSession } from "../../src/main/collectors/types.js";
import { makeSession } from "../normalized-session-test-utils.js";

export const MEASURED_COMMAND_CHARS = 858_458;
export const MEASURED_COMMAND_NEWLINES = 83_478;

export function measuredWhitespaceCommand(): string {
  const lineChars = Math.floor(
    MEASURED_COMMAND_CHARS / MEASURED_COMMAND_NEWLINES
  );
  return `printf done${`${" ".repeat(lineChars - 1)}\n`.repeat(
    MEASURED_COMMAND_NEWLINES
  )}`;
}

export function measuredRebuildSession(
  sessionId: string,
  startedAt: string
): NormalizedSession {
  const command = measuredWhitespaceCommand();
  return makeSession({
    sessionId,
    cwd: "/workspace/measured-rebuild",
    startedAt,
    endedAt: startedAt,
    entrypoint: "codex",
    toolUses: [
      {
        name: "exec_command",
        timestamp: startedAt,
        input: { command },
        output: "",
      },
    ],
  });
}
