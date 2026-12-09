const STATE_PATH = /^\/notifications\/state$/;
const PREFERENCES_PATH = /^\/notifications\/preferences$/;

export function buildInboxWriteRoutes(uuidSegment: string, segment: string) {
  return {
    PATCH: [STATE_PATH],
    PUT: [
      PREFERENCES_PATH,
      new RegExp(`^/notifications/subscriptions/${uuidSegment}$`),
    ],
    DELETE: [
      new RegExp(`^/notifications/${uuidSegment}$`),
      new RegExp(`^/notifications/threads/${segment}/subscription$`),
    ],
  } as const;
}
