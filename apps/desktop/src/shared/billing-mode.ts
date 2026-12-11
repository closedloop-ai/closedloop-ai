import { join } from "node:path";

export type BillingMode =
  | "api"
  | "subscription_unknown"
  | "pro"
  | "max_5x"
  | "max_20x"
  | "codex_subscription"
  | "cursor_api"
  | "cursor_pro"
  | "copilot_seat"
  | "opencode"
  | "unknown";

export type BillingLedger = "metered" | "subscription" | "unknown";

export type BillingModeDetectionDeps = {
  env: Record<string, string | undefined>;
  fileExists: (path: string) => boolean;
  homeDir: string;
  hasKeychainCredential?: (configDir: string | null) => boolean;
  model?: string | null;
  isPricedModel?: (model: string) => boolean;
};

export const BILLING_MODES: readonly BillingMode[] = [
  "api",
  "subscription_unknown",
  "pro",
  "max_5x",
  "max_20x",
  "codex_subscription",
  "cursor_api",
  "cursor_pro",
  "copilot_seat",
  "opencode",
  "unknown",
];

export const METERED_MODES: ReadonlySet<BillingMode> = new Set([
  "api",
  "cursor_api",
]);
export const SUBSCRIPTION_MODES: ReadonlySet<BillingMode> = new Set([
  "subscription_unknown",
  "pro",
  "max_5x",
  "max_20x",
  "codex_subscription",
  "cursor_pro",
  "copilot_seat",
]);

export function billingLedger(mode: BillingMode): BillingLedger {
  if (METERED_MODES.has(mode)) {
    return "metered";
  }
  if (SUBSCRIPTION_MODES.has(mode)) {
    return "subscription";
  }
  return "unknown";
}

export function isMeteredApi(mode: BillingMode): boolean {
  return billingLedger(mode) === "metered";
}

export function isSubscription(mode: BillingMode): boolean {
  return billingLedger(mode) === "subscription";
}

export type LedgerTotals = {
  metered: number;
  subscription: number;
  unknown: number;
};

export function emptyLedgerTotals(): LedgerTotals {
  return { metered: 0, subscription: 0, unknown: 0 };
}

export function addLedgerCost(
  totals: LedgerTotals,
  billingMode: BillingMode,
  costUsd: number
): LedgerTotals {
  if (typeof costUsd !== "number" || !Number.isFinite(costUsd)) {
    return totals;
  }
  totals[billingLedger(billingMode)] += costUsd;
  return totals;
}

export function headlineCost(totals: LedgerTotals): number {
  return totals.metered + totals.unknown;
}

export function normalizeBillingMode(value: unknown): BillingMode {
  return typeof value === "string" &&
    (BILLING_MODES as readonly string[]).includes(value)
    ? (value as BillingMode)
    : "unknown";
}

function hasNonEmptyEnv(
  env: Record<string, string | undefined>,
  key: string
): boolean {
  const v = env && typeof env === "object" ? env[key] : undefined;
  return typeof v === "string" && v.trim().length > 0;
}

function codexHomeDir(deps: BillingModeDetectionDeps): string {
  if (hasNonEmptyEnv(deps.env, "CODEX_HOME")) {
    return deps.env.CODEX_HOME as string;
  }
  return join(deps.homeDir, ".codex");
}

function keychainProfileConfigDir(
  deps: BillingModeDetectionDeps
): string | null {
  if (hasNonEmptyEnv(deps.env, "CLAUDE_SECURESTORAGE_CONFIG_DIR")) {
    return deps.env.CLAUDE_SECURESTORAGE_CONFIG_DIR as string;
  }
  if (hasNonEmptyEnv(deps.env, "CLAUDE_CONFIG_DIR")) {
    return deps.env.CLAUDE_CONFIG_DIR as string;
  }
  return null;
}

function claudeConfigDir(deps: BillingModeDetectionDeps): string {
  if (hasNonEmptyEnv(deps.env, "CLAUDE_CONFIG_DIR")) {
    return deps.env.CLAUDE_CONFIG_DIR as string;
  }
  return join(deps.homeDir, ".claude");
}

const ANTHROPIC_PROVIDER_OVERRIDE_FLAGS: readonly string[] = [
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
];

const DISABLED_FLAG_VALUES: ReadonlySet<string> = new Set(["0", "false"]);

function isEnabledEnvFlag(
  env: Record<string, string | undefined>,
  key: string
): boolean {
  if (!hasNonEmptyEnv(env, key)) {
    return false;
  }
  return !DISABLED_FLAG_VALUES.has((env[key] as string).trim().toLowerCase());
}

function usesProviderOrAuthOverride(deps: BillingModeDetectionDeps): boolean {
  if (hasNonEmptyEnv(deps.env, "ANTHROPIC_AUTH_TOKEN")) {
    return true;
  }
  return ANTHROPIC_PROVIDER_OVERRIDE_FLAGS.some((flag) =>
    isEnabledEnvFlag(deps.env, flag)
  );
}

export function detectAnthropicBillingMode(
  deps: BillingModeDetectionDeps
): BillingMode {
  if (hasNonEmptyEnv(deps.env, "ANTHROPIC_API_KEY")) {
    return "api";
  }
  if (usesProviderOrAuthOverride(deps)) {
    return "api";
  }
  if (hasNonEmptyEnv(deps.env, "CLAUDE_CODE_OAUTH_TOKEN")) {
    return "subscription_unknown";
  }
  if (deps.fileExists(join(claudeConfigDir(deps), ".credentials.json"))) {
    return "subscription_unknown";
  }
  if (deps.hasKeychainCredential?.(keychainProfileConfigDir(deps)) === true) {
    return "subscription_unknown";
  }
  return "unknown";
}

export function detectOpenAiBillingMode(
  deps: BillingModeDetectionDeps
): BillingMode {
  if (hasNonEmptyEnv(deps.env, "OPENAI_API_KEY")) {
    return "api";
  }
  if (deps.fileExists(join(codexHomeDir(deps), "auth.json"))) {
    return "codex_subscription";
  }
  return "unknown";
}

export function detectCursorBillingMode(
  deps: BillingModeDetectionDeps
): BillingMode {
  if (hasNonEmptyEnv(deps.env, "CURSOR_API_KEY")) {
    return "cursor_api";
  }
  return "cursor_pro";
}

export function detectCopilotBillingMode(
  _deps: BillingModeDetectionDeps
): BillingMode {
  return "copilot_seat";
}

export function detectOpencodeBillingMode(
  deps: BillingModeDetectionDeps
): BillingMode {
  const model = typeof deps.model === "string" ? deps.model.trim() : "";
  if (model.length === 0) {
    return "unknown";
  }
  return deps.isPricedModel?.(model) === true ? "api" : "unknown";
}

export function detectBillingModeForHarness(
  harness: string,
  deps: BillingModeDetectionDeps
): BillingMode {
  switch (harness) {
    case "claude":
      return detectAnthropicBillingMode(deps);
    case "codex":
      return detectOpenAiBillingMode(deps);
    case "cursor":
      return detectCursorBillingMode(deps);
    case "copilot":
      return detectCopilotBillingMode(deps);
    case "opencode":
      return detectOpencodeBillingMode(deps);
    default:
      return "unknown";
  }
}
