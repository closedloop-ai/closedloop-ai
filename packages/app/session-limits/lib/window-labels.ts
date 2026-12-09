export const SessionLimitWindowLabel = {
  FiveHour: "Current session (5 hours)",
  SevenDay: "Current week, all models",
  SevenDaySonnet: "Current week, Sonnet",
  SevenDayOpus: "Current week, Opus",
  ExtraUsage: "Extra usage",
} as const;

export type SessionLimitWindowLabel =
  (typeof SessionLimitWindowLabel)[keyof typeof SessionLimitWindowLabel];

export const SessionLimitWindowShortLabel = {
  FiveHour: "Current session",
  SevenDay: "Current week",
} as const;

export type SessionLimitWindowShortLabel =
  (typeof SessionLimitWindowShortLabel)[keyof typeof SessionLimitWindowShortLabel];
