import { log } from "@repo/observability/log";
import type { LimitFunction } from "p-limit";

export type WidgetOutcome<TKey extends string, TValue> =
  | { key: TKey; ok: true; value: TValue }
  | { key: TKey; ok: false };

export function runWidget<TKey extends string, TValue>(
  limiter: LimitFunction,
  key: TKey,
  read: () => Promise<TValue>,
  correlation: Record<string, unknown>
): Promise<WidgetOutcome<TKey, TValue>> {
  return limiter(async (): Promise<WidgetOutcome<TKey, TValue>> => {
    try {
      return { key, ok: true, value: await read() };
    } catch (error) {
      log.error("insights.session_analytics_widget_failed", {
        error,
        widget: key,
        ...correlation,
      });
      return { key, ok: false };
    }
  });
}

export function unavailableKeysOf<TKey extends string>(
  outcomes: readonly WidgetOutcome<TKey, unknown>[]
): TKey[] {
  return outcomes
    .filter((outcome) => !outcome.ok)
    .map((outcome) => outcome.key);
}

export function valueOr<TKey extends string, TValue>(
  outcome: WidgetOutcome<TKey, TValue>,
  fallback: TValue
): TValue {
  return outcome.ok ? outcome.value : fallback;
}
