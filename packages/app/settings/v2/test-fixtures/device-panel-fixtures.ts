import type {
  BrowserSession,
  BrowserSessionListResponse,
} from "@repo/api/src/types/browser-session";
import type { ComputeTarget } from "@repo/api/src/types/compute-target";

export const DEVICE_FIXTURE_TIMESTAMP = new Date("2026-04-28T12:00:00.000Z");

export function buildBrowserSessionFixture(
  overrides: Partial<BrowserSession> = {}
): BrowserSession {
  return {
    activity: {
      browserName: "Chrome",
      browserVersion: "148.0.7778.96",
      city: "Berlin",
      country: "Germany",
      deviceType: "Macintosh",
      isMobile: false,
    },
    expireAt: "2026-05-05T12:00:00.000Z",
    id: "sess_1",
    isCurrentSession: false,
    lastActiveAt: "2026-04-28T11:00:00.000Z",
    ...overrides,
  };
}

export function buildBrowserSessionListFixture(
  overrides: Partial<BrowserSessionListResponse> = {}
): BrowserSessionListResponse {
  const sessions = overrides.sessions ?? [buildBrowserSessionFixture()];
  return {
    currentSessionKnown: true,
    limit: 20,
    offset: 0,
    totalCount: sessions.length,
    ...overrides,
    sessions,
  };
}

export function buildComputeTargetFixture(
  overrides: Partial<ComputeTarget> = {}
): ComputeTarget {
  return {
    capabilities: {},
    createdAt: DEVICE_FIXTURE_TIMESTAMP,
    id: "target-1",
    isOnline: true,
    isSharedWithOrg: false,
    lastSeenAt: DEVICE_FIXTURE_TIMESTAMP,
    machineName: "Ada-MBP",
    organizationId: "org-1",
    platform: "darwin",
    supportedOperations: [],
    updatedAt: DEVICE_FIXTURE_TIMESTAMP,
    userId: "user-1",
    ...overrides,
  };
}
