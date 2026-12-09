export const SessionDateWindowField = {
  LastActivity: "lastActivityAt",
  Started: "startedAt",
} as const;
export type SessionDateWindowField =
  (typeof SessionDateWindowField)[keyof typeof SessionDateWindowField];

export const SESSIONS_SURFACE_DATE_WINDOW_FIELD =
  SessionDateWindowField.LastActivity;

export const SESSIONS_ANALYTICS_DATE_WINDOW_FIELD =
  SessionDateWindowField.Started;
