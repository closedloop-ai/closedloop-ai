const CLAUDE_PLUGIN_ROOT_TOKEN = `${String.fromCharCode(36)}{CLAUDE_PLUGIN_ROOT}`;
const HOME_SENTINEL = "~";
const HOOK_KEY_SEPARATOR = " ";

const USER_HOME_PREFIX_REGEX =
  /(^|[\s"'=(])(?:\/home\/[^/\s"']+|\/Users\/[^/\s"']+|\$HOME|~)(?=\/)/g;

const BARE_PLUGIN_ROOT_REGEX = /\$CLAUDE_PLUGIN_ROOT\b/g;
const INTERIOR_WHITESPACE_REGEX = /\s+/g;

export function normalizeHookCommand(command: string | null): string | null {
  if (command === null) {
    return null;
  }
  let value = command.trim();
  if (value.length === 0) {
    return null;
  }
  value = value.replace(BARE_PLUGIN_ROOT_REGEX, CLAUDE_PLUGIN_ROOT_TOKEN);
  value = value.replace(
    USER_HOME_PREFIX_REGEX,
    (_match, boundary: string) => `${boundary}${HOME_SENTINEL}`
  );
  value = value.replace(INTERIOR_WHITESPACE_REGEX, HOOK_KEY_SEPARATOR).trim();
  return value.length === 0 ? null : value;
}

export function hookComponentKey(
  hookName: string,
  command: string | null
): string {
  const name = hookName.trim();
  const normalizedCommand = normalizeHookCommand(command);
  return normalizedCommand === null
    ? name
    : `${name}${HOOK_KEY_SEPARATOR}${normalizedCommand}`;
}
