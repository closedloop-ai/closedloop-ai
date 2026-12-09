import { Harness } from "@repo/api/src/types/agent-component";
import { HARNESS_LABEL } from "@repo/api/src/utils/agent-component-reduce";
import type { Tone } from "@repo/design-system/components/ui/types";

export type HarnessDisplayConfig = { label: string; tone: Tone };

export const DEFAULT_HARNESS_ID = "claude";

export const HARNESS_DISPLAY_CONFIG: Readonly<
  Record<string, HarnessDisplayConfig>
> = {
  claude: { label: "Claude", tone: "accent" },
  codex: { label: "Codex", tone: "info" },
  cursor: { label: "Cursor", tone: "warning" },
  copilot: { label: "Copilot", tone: "success" },
  opencode: { label: "OpenCode", tone: "muted" },
  grok: { label: "Grok", tone: "muted" },
};

export const MULTIPLE_HARNESSES_DISPLAY_CONFIG: HarnessDisplayConfig = {
  label: HARNESS_LABEL[Harness.Both],
  tone: "info",
};

export function resolveHarnessDisplayConfig(
  harness: string | null | undefined
): HarnessDisplayConfig {
  const raw = harness || DEFAULT_HARNESS_ID;
  return (
    HARNESS_DISPLAY_CONFIG[raw.toLowerCase()] ?? {
      label: raw,
      tone: "accent",
    }
  );
}

export function resolveHonestHarnessDisplayConfig(
  harness: string | null | undefined
): HarnessDisplayConfig {
  if (harness?.toLowerCase() === Harness.Both) {
    return MULTIPLE_HARNESSES_DISPLAY_CONFIG;
  }
  return resolveHarnessDisplayConfig(harness);
}

export function resolveHarnessLabel(
  harness: string | null | undefined
): string {
  return resolveHarnessDisplayConfig(harness).label;
}
