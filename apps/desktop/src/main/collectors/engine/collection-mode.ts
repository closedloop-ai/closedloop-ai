import { Harness } from "../types.js";

export type CollectionMode = "hooks" | "watcher" | "disabled";

export type HooksInstalledState = {
  claude: boolean;
};

export type CollectorEnabledState = Partial<Record<Harness, boolean>>;

export function getActiveCollectionMode(
  harness: Harness,
  hooks: HooksInstalledState,
  enabled?: CollectorEnabledState
): CollectionMode {
  if (enabled?.[harness] === false) {
    return "disabled";
  }
  switch (harness) {
    case "claude":
      return hooks.claude ? "hooks" : "watcher";
    case "codex":
    case "cursor":
    case "copilot":
    case "opencode":
    case Harness.Grok:
      return "watcher";
    default:
      return "disabled";
  }
}
