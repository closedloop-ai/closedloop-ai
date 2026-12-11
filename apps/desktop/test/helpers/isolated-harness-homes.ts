import fs from "node:fs";
import path from "node:path";

const HARNESS_HOME_DIR_NAMES = {
  CLAUDE_HOME: "claude-home",
  CLAUDE_DESKTOP_SESSIONS_HOME: "claude-desktop-sessions",
  CODEX_HOME: "codex-home",
  CURSOR_HOME: "cursor-home",
  COPILOT_HOME: "copilot-home",
  COPILOT_VSCODE_STORAGE_DIR: "copilot-vscode",
  OPENCODE_DATA_DIR: "opencode-data",
  OPENCODE_CONFIG_DIR: "opencode-config",
  GROK_HOME: "grok-home",
} as const;

export const HARNESS_HOME_ENV_KEYS = Object.keys(
  HARNESS_HOME_DIR_NAMES
) as ReadonlyArray<keyof typeof HARNESS_HOME_DIR_NAMES>;

export function isolatedHarnessHomes(root: string): Record<string, string> {
  const homes: Record<string, string> = {};
  for (const key of HARNESS_HOME_ENV_KEYS) {
    const dir = path.join(root, HARNESS_HOME_DIR_NAMES[key]);
    fs.mkdirSync(dir, { recursive: true });
    homes[key] = dir;
  }
  return homes;
}

export function ambientHarnessHomes(
  env: Record<string, string | undefined> | undefined
): string[] {
  return HARNESS_HOME_ENV_KEYS.filter((key) => !env?.[key]?.trim());
}
