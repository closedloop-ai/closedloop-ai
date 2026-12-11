type CommandTurnIdentityInput = {
  name: string;
  timestamp: string;
  userTurnId?: string | null;
  normalizedName?: string | null;
};

export function commandUserTurnId(
  command: CommandTurnIdentityInput,
  index: number
): string {
  return (
    command.userTurnId ??
    `command:${index}:${command.timestamp}:${normalizeCommandComponentKey(
      command.normalizedName ?? command.name
    )}`
  );
}

export function normalizeCommandComponentKey(value: string): string {
  return `/${value.trim().replace(LEADING_SLASH_RUN, "")}`;
}

export function isAdmissibleCommandComponentKey(key: string): boolean {
  return COMMAND_KEY_WORD_CHAR.test(key);
}

const LEADING_SLASH_RUN = /^\/+/;

const COMMAND_KEY_WORD_CHAR = /[\p{L}\p{N}]/u;
