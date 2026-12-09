import type { SessionStatus } from "@repo/api/src/types/session-status";

export const sessionDisplayedStatusService = {
  findByIds(
    _organizationId: string,
    _sessionArtifactIds: readonly string[],
    _now: Date = new Date()
  ): Promise<ReadonlyMap<string, SessionStatus>> {
    return Promise.resolve(new Map());
  },
};
