import type { DesktopAuthState } from "../../shared/contracts.js";
import { DesktopAuthStatus } from "../../shared/contracts.js";
import type { DesktopMainFeatureFlagAssignmentStore } from "./desktop-feature-flag-assignment.js";
import type { DesktopMainDevMode } from "./desktop-feature-flag-dev-mode.js";

export const FEATURE_FLAG_ASSIGNMENT_REFRESH_INTERVAL_MS = 5 * 60_000;

export function createFeatureFlagAccountBoundary(deps: {
  assignment: Pick<
    DesktopMainFeatureFlagAssignmentStore,
    "resolveFor" | "refresh"
  >;
  devMode: Pick<DesktopMainDevMode, "resolveFor">;
  refreshIntervalMs?: number;
}): (
  state: Pick<DesktopAuthState, "status" | "userId" | "organizationId">
) => void {
  const refreshIntervalMs =
    deps.refreshIntervalMs ?? FEATURE_FLAG_ASSIGNMENT_REFRESH_INTERVAL_MS;
  let lastBoundary: string | null = null;
  let stopRefresh: (() => void) | null = null;
  return (state) => {
    const subject =
      state.status === DesktopAuthStatus.Authenticated ? state.userId : null;
    const boundary =
      subject === null ? null : `${subject}\u0000${state.organizationId ?? ""}`;
    if (boundary !== lastBoundary) {
      lastBoundary = boundary;
      stopRefresh?.();
      stopRefresh = null;
      deps.assignment.resolveFor(subject).catch(() => undefined);
      deps.devMode.resolveFor(subject).catch(() => undefined);
      if (subject !== null) {
        stopRefresh = refreshEvery(deps.assignment, refreshIntervalMs);
      }
    }
  };
}

function refreshEvery(
  assignment: Pick<DesktopMainFeatureFlagAssignmentStore, "refresh">,
  intervalMs: number
): () => void {
  const timer = setInterval(() => {
    assignment.refresh().catch(() => undefined);
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
