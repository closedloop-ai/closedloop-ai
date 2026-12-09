import type { SessionLimitSource as RendererSessionLimitSource } from "@repo/app/session-limits/types";

export const SessionLimitsIpcChannel = {
  Get: "desktop:get-session-limits",
  GetStatuslineCaptureEnabled: "desktop:get-statusline-capture-enabled",
  SetStatuslineCaptureEnabled: "desktop:set-statusline-capture-enabled",
} as const;
export type SessionLimitsIpcChannel =
  (typeof SessionLimitsIpcChannel)[keyof typeof SessionLimitsIpcChannel];

export type StatuslineCaptureResult = {
  ok: boolean;
  enabled: boolean;
  error?: string;
};

export type RateLimitSnapshot = {
  utilization: number;
  resetsAt: string | null;
};

export type SessionLimitSource = "usage_api" | "statusline";

type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type SessionLimitSourceTwin = Equals<
  SessionLimitSource,
  RendererSessionLimitSource
>;
const _sessionLimitSourceTwin: SessionLimitSourceTwin = true;

export type SessionLimitsSnapshot = {
  fiveHour: RateLimitSnapshot | null;
  sevenDay: RateLimitSnapshot | null;
  sevenDayOpus: RateLimitSnapshot | null;
  sevenDaySonnet: RateLimitSnapshot | null;
  extraUsage: {
    isEnabled: boolean;
    monthlyLimitUsd: number | null;
    usedCreditsUsd: number | null;
    utilization: number | null;
  } | null;
  fetchedAt: string | null;
  source?: SessionLimitSource | null;
};

export function hasRenderableSessionLimit(
  snapshot: SessionLimitsSnapshot
): boolean {
  return Boolean(
    snapshot.fiveHour ||
      snapshot.sevenDay ||
      snapshot.sevenDayOpus ||
      snapshot.sevenDaySonnet ||
      (snapshot.extraUsage?.isEnabled &&
        snapshot.extraUsage.utilization !== null)
  );
}
