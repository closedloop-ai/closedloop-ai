export const SESSION_COMPACT_FILTER_VERSION = 1 as const;

export type SessionCompactFilterCapabilities = {
  cursor: number;
  count: number;
  usage: number;
  analytics: number;
  storeRevision?: number;
};
