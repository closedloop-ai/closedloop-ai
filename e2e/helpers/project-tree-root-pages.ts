import type { Locator } from "@playwright/test";

/** Roots one Project Detail tree read returns in the paged fixtures. */
export const PROJECT_TREE_ROOT_PAGE_SIZE = 25;

/** The first continuation keeps `cursor`; each later one carries its offset. */
export function rootPageCursor(cursor: string, offset: number): string {
  return offset === PROJECT_TREE_ROOT_PAGE_SIZE
    ? cursor
    : `${cursor}:${offset}`;
}

/** Where the page a read asks for starts; 0 for the first read. */
export function rootPageOffset(
  cursor: string,
  requested: string | null
): number {
  if (requested === null) {
    return 0;
  }
  if (requested === cursor) {
    return PROJECT_TREE_ROOT_PAGE_SIZE;
  }
  return Number(requested.slice(cursor.length + 1));
}

/**
 * ISS-14526 (list-near-end.ts:3-9): the rest read has stopped once more than
 * the rest lookahead of rows sits below the scroller holding `row`. False
 * while it reads on, so a poll on it fails rather than counting early.
 */
export function restLookaheadSettled(row: Locator): Promise<boolean> {
  return row.evaluate((element, viewports) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      const { overflowY } = globalThis.getComputedStyle(node);
      if (
        (overflowY === "auto" || overflowY === "scroll") &&
        node.scrollHeight > node.clientHeight
      ) {
        const below = node.scrollHeight - node.scrollTop - node.clientHeight;
        return below > node.clientHeight * viewports;
      }
    }
    return false;
  }, REST_LOOKAHEAD_VIEWPORTS);
}

/**
 * `CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS` (list-near-end.ts), written
 * out: that module's extensionless `@repo` import would abort the Electron
 * spec loader (apps/desktop/test/AGENTS.md, Import hazard).
 */
const REST_LOOKAHEAD_VIEWPORTS = 2;
