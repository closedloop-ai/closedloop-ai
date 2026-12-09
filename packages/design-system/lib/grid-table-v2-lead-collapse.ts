/** Activation is independent of the size of the scrollable content. */
export function canCollapseGridLead({
  collapsedWidth,
  isNarrowViewport,
  isNarrowList,
  pinsLead,
  showsCards,
}: {
  collapsedWidth?: number;
  isNarrowViewport: boolean;
  isNarrowList: boolean;
  pinsLead: boolean;
  showsCards: boolean;
}): boolean {
  return (
    collapsedWidth !== undefined &&
    Number.isFinite(collapsedWidth) &&
    collapsedWidth > 0 &&
    isNarrowViewport &&
    pinsLead &&
    !isNarrowList &&
    !showsCards
  );
}

/** Shrink the lead as data scrolls behind it, alongside the pinned utility. */
export function resolveGridLeadCollapse(
  leadWidth: number,
  scrollLeft: number,
  collapsedWidth: number
) {
  const width = Math.min(leadWidth, collapsedWidth);
  const travel = leadWidth - width;
  const shift = Math.min(travel, Math.max(0, scrollLeft));
  const collapsed = leadWidth > 0 && scrollLeft > 0 && scrollLeft >= travel;
  return { collapsed, shift, width };
}
