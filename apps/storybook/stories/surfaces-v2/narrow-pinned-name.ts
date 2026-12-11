import { splitGridTracks } from "@repo/design-system/lib/column-fold";

/** The column header row's rendered tracks, nested CSS functions kept whole. */
export function headerTemplateTracks(canvasElement: HTMLElement): string[] {
  const headerRow = canvasElement
    .querySelector('[role="columnheader"]')
    ?.closest<HTMLElement>('[role="row"]');
  return splitGridTracks(headerRow?.style.gridTemplateColumns ?? "");
}
