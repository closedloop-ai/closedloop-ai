const UNSAFE_NAME_CHARACTERS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: see above
  /["\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;

const MAX_DIAGNOSTIC_NAME_CHARS = 120;
const MAX_DIAGNOSTIC_MESSAGE_CHARS = 2000;

export function renderDiagnosticName(name: string): string {
  const escaped = name.replace(UNSAFE_NAME_CHARACTERS, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0xff
      ? `\\x${code.toString(16).padStart(2, "0")}`
      : `\\u${code.toString(16).padStart(4, "0")}`;
  });
  const bounded =
    escaped.length <= MAX_DIAGNOSTIC_NAME_CHARS
      ? escaped
      : `${escaped.slice(0, MAX_DIAGNOSTIC_NAME_CHARS)}…(+${escaped.length - MAX_DIAGNOSTIC_NAME_CHARS} chars)`;
  return `"${bounded}"`;
}

export function boundMessage(message: string): string {
  if (message.length <= MAX_DIAGNOSTIC_MESSAGE_CHARS) {
    return message;
  }
  return `${message.slice(0, MAX_DIAGNOSTIC_MESSAGE_CHARS)}…(+${message.length - MAX_DIAGNOSTIC_MESSAGE_CHARS} chars truncated)`;
}
