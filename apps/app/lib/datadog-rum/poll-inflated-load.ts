import type { RumViewEvent } from "@datadog/browser-rum";

const NANOSECONDS_PER_MILLISECOND = 1e6;

export const POLL_INFLATED_LOADING_TIME_FLOOR_MS = 30_000;

export const RUM_POLL_INFLATED_LOAD_ATTRIBUTE = "poll_inflated_load";

export function isPollInflatedLoadingTime(
  loadingTimeNanoseconds: number | undefined
): boolean {
  if (!isMeasuredLoadingTime(loadingTimeNanoseconds)) {
    return false;
  }

  return (
    loadingTimeNanoseconds / NANOSECONDS_PER_MILLISECOND >=
    POLL_INFLATED_LOADING_TIME_FLOOR_MS
  );
}

export const POLL_INFLATED_LOAD_RATIFICATION: Record<
  NonNullable<RumViewEvent["view"]["loading_type"]>,
  boolean
> = {
  initial_load: true,
  route_change: true,
  session_renewal: false,
  bf_cache: false,
  activity_display: false,
  activity_redisplay: false,
  fragment_display: false,
  fragment_redisplay: false,
  view_controller_display: false,
  view_controller_redisplay: false,
};

export function isPollInflatedLoadingType(
  loadingType: RumViewEvent["view"]["loading_type"]
): boolean {
  if (loadingType === undefined) {
    return false;
  }

  return POLL_INFLATED_LOAD_RATIFICATION[loadingType];
}

export function isMeasuredLoadingTime(
  loadingTimeNanoseconds: number | undefined
): loadingTimeNanoseconds is number {
  return (
    typeof loadingTimeNanoseconds === "number" &&
    Number.isSafeInteger(loadingTimeNanoseconds) &&
    loadingTimeNanoseconds > 0
  );
}
