export const SessionDetailTab = {
  Overview: "overview",
  Trace: "trace",
} as const;
export type SessionDetailTab =
  (typeof SessionDetailTab)[keyof typeof SessionDetailTab];

export const SESSION_DETAIL_TABS_WITHOUT_TRACE: readonly SessionDetailTab[] = [
  SessionDetailTab.Overview,
];

export const SESSION_DETAIL_TABS_WITH_TRACE: readonly SessionDetailTab[] = [
  SessionDetailTab.Overview,
  SessionDetailTab.Trace,
];
