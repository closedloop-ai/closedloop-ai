export type RateLimit = {
  utilization: number;
  resetsAt: string | null;
};

export type ExtraUsage = {
  isEnabled: boolean;
  monthlyLimitUsd: number | null;
  usedCreditsUsd: number | null;
  utilization: number | null;
};

export const SESSION_LIMIT_SOURCES = {
  UsageApi: "usage_api",
  Statusline: "statusline",
} as const;

export type SessionLimitSource =
  (typeof SESSION_LIMIT_SOURCES)[keyof typeof SESSION_LIMIT_SOURCES];

export type SessionLimits = {
  fiveHour: RateLimit | null;
  sevenDay: RateLimit | null;
  sevenDayOpus: RateLimit | null;
  sevenDaySonnet: RateLimit | null;
  extraUsage: ExtraUsage | null;
  fetchedAt: string | null;
  source?: SessionLimitSource | null;
};

export const SessionLimitsStatus = {
  Loading: "loading",
  Unavailable: "unavailable",
  Ready: "ready",
} as const;

export type SessionLimitsStatus =
  (typeof SessionLimitsStatus)[keyof typeof SessionLimitsStatus];

export type SessionLimitsState =
  | { status: typeof SessionLimitsStatus.Loading }
  | { status: typeof SessionLimitsStatus.Unavailable }
  | { status: typeof SessionLimitsStatus.Ready; limits: SessionLimits };

export function hasAnySessionLimit(limits: SessionLimits | null): boolean {
  if (!limits) {
    return false;
  }
  return Boolean(
    limits.fiveHour ||
      limits.sevenDay ||
      limits.sevenDayOpus ||
      limits.sevenDaySonnet ||
      (limits.extraUsage?.isEnabled && limits.extraUsage.utilization !== null)
  );
}
