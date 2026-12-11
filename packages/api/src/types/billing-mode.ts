export const SUBSCRIPTION_BILLING_MODES: ReadonlySet<string> = new Set([
  "subscription_unknown",
  "pro",
  "max_5x",
  "max_20x",
  "codex_subscription",
  "cursor_pro",
  "copilot_seat",
]);

export function isSubscriptionBillingMode(value: unknown): boolean {
  return typeof value === "string" && SUBSCRIPTION_BILLING_MODES.has(value);
}

export const METERED_BILLING_MODES: ReadonlySet<string> = new Set([
  "api",
  "cursor_api",
]);

export function isMeteredBillingMode(value: unknown): boolean {
  return typeof value === "string" && METERED_BILLING_MODES.has(value);
}
