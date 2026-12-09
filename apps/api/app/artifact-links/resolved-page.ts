export const ARTIFACT_LINK_PAGE_SIZE = 1000;

export type ResolvedLinkWindow = {
  skip: number;
  take: number;
  snapshotId?: string;
};

export type PeekedLinkPage<T> = {
  pageLinks: T[];
  nextCursor?: string;
};

export function windowForCursor(
  cursor?: number,
  snapshotId?: string
): ResolvedLinkWindow {
  return {
    skip: cursor ?? 0,
    ...(snapshotId ? { snapshotId } : {}),
    take: ARTIFACT_LINK_PAGE_SIZE + 1,
  };
}

export function splitPeekedPage<T>(
  peeked: readonly T[],
  window: ResolvedLinkWindow
): PeekedLinkPage<T> {
  const pageLinks = peeked.slice(0, ARTIFACT_LINK_PAGE_SIZE);
  if (peeked.length <= ARTIFACT_LINK_PAGE_SIZE) {
    return { pageLinks };
  }
  return {
    pageLinks,
    nextCursor: String(window.skip + ARTIFACT_LINK_PAGE_SIZE),
  };
}
