import type { TokenOpsWidget } from "@repo/api/src/types/session-analytics";

export const WidgetState = {
  Loading: "loading",
  Unavailable: "unavailable",
  Ready: "ready",
} as const;
export type WidgetState = (typeof WidgetState)[keyof typeof WidgetState];

export function resolveWidgetState({
  isPending,
  isError,
  unavailableWidgets,
  widget,
}: {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly unavailableWidgets: readonly TokenOpsWidget[] | undefined;
  readonly widget: TokenOpsWidget;
}): WidgetState {
  if (isPending) {
    return WidgetState.Loading;
  }
  if (isError || unavailableWidgets === undefined) {
    return WidgetState.Unavailable;
  }
  return unavailableWidgets.includes(widget)
    ? WidgetState.Unavailable
    : WidgetState.Ready;
}
