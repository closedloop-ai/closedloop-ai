const SET_MODEL_STDOUT_RE =
  /Set model to\s+(.+?)\s*(?:<\/local-command-stdout>|[\r\n]|$)/;
const ESC = String.fromCharCode(27);
const ANSI_ESC_BOLD_MARKER_RE = new RegExp(`${ESC}\\[(?:1|22)m`, "g");
const BARE_BOLD_PAIR_RE = /\[1m([\s\S]*?)\[22m/g;
const MODEL_DEFAULT_SUFFIX_RE = /\s*\(default\)\s*$/;
const MAX_MODEL_LABEL_LENGTH = 8192;

export function extractModelSwitchLabel(stdout: string): string | null {
  const match = SET_MODEL_STDOUT_RE.exec(stdout);
  if (!match) {
    return null;
  }
  const label = match[1]
    .replace(ANSI_ESC_BOLD_MARKER_RE, "")
    .replace(BARE_BOLD_PAIR_RE, "$1")
    .replace(MODEL_DEFAULT_SUFFIX_RE, "")
    .trim();
  if (label.length === 0 || label.length > MAX_MODEL_LABEL_LENGTH) {
    return null;
  }
  return label;
}
