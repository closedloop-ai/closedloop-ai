import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { type Mock, vi } from "vitest";

export const docSync: {
  readText: Mock;
  placeCommentAnchors: Mock;
  probeFirstOpenSeed: Mock;
  seedIfNeverStored: Mock;
} = {
  readText: vi.fn(),
  placeCommentAnchors: vi.fn(),
  probeFirstOpenSeed: vi.fn(),
  seedIfNeverStored: vi.fn(),
};

export function docSyncClientMock(actual: object): object {
  return { ...actual, docSyncInternalClient: () => docSync };
}

export function serverFlagEvaluationMock(actual: object): object {
  return {
    ...actual,
    evaluateServerFeatureFlagForOrganization: () => Promise.resolve(null),
  };
}

export function searchIndexMock<T extends { searchIndexService: object }>(
  actual: T
): T {
  return {
    ...actual,
    searchIndexService: {
      ...actual.searchIndexService,
      indexAfterCommit: vi.fn(),
      removeAfterCommit: vi.fn(),
    },
  };
}

export function resetDocumentThreadRouteMocks(): void {
  const notConfigured = {
    ok: false,
    failure: InternalCallFailure.NotConfigured,
  };
  docSync.readText.mockReset();
  docSync.placeCommentAnchors.mockReset().mockResolvedValue(notConfigured);
  docSync.probeFirstOpenSeed.mockReset().mockResolvedValue(notConfigured);
  docSync.seedIfNeverStored.mockReset().mockResolvedValue(notConfigured);
}
