import type { Harness } from "@repo/lib/harness/types";

const SCANNED_HARNESS_LABELS: Readonly<Record<Harness, string>> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  copilot: "Copilot",
  opencode: "OpenCode",
  grok: "Grok",
};

const HARNESS_LABELS: Readonly<Record<string, string>> = {
  ...SCANNED_HARNESS_LABELS,
  gemini: "Gemini CLI",
};

export function harnessDisplayLabel(id: string): string {
  const mapped = HARNESS_LABELS[id];
  if (mapped) {
    return mapped;
  }
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export function scannedHarnessLabel(harness: Harness): string {
  return SCANNED_HARNESS_LABELS[harness];
}
