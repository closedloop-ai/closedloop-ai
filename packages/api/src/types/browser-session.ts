export const BrowserSessionErrorCode = {
  CurrentSessionNotRevocable: "current_session_not_revocable",
  SessionNotFound: "session_not_found",
  ProviderUnavailable: "provider_unavailable",
} as const;

export type BrowserSessionErrorCode =
  (typeof BrowserSessionErrorCode)[keyof typeof BrowserSessionErrorCode];

export type BrowserSessionActivity = {
  browserName?: string;
  browserVersion?: string;
  deviceType?: string;
  isMobile?: boolean;
  city?: string;
  country?: string;
};

export type BrowserSession = {
  id: string;
  isCurrentSession: boolean;
  lastActiveAt: string;
  expireAt: string;
  activity: BrowserSessionActivity | null;
};

export type BrowserSessionListResponse = {
  sessions: BrowserSession[];
  totalCount: number;
  limit: number;
  offset: number;
  currentSessionKnown: boolean;
};

export type BrowserSessionRevokeResponse = {
  revoked: true;
};

export const BROWSER_SESSION_PAGE_LIMIT_DEFAULT = 20;

export const BROWSER_SESSION_PAGE_LIMIT_MAX = 100;

export const BROWSER_SESSION_OFFSET_MAX = 10_000;
