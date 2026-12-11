export const CreationStoryViewport = {
  Mobile: "mobile2",
  Narrow: "tablet",
} as const;
export type CreationStoryViewport =
  (typeof CreationStoryViewport)[keyof typeof CreationStoryViewport];

export const CreationStoryViewportWidth = {
  mobile2: 414,
  tablet: 834,
} as const;

type CreationViewportMeasurement = {
  browserWidth: number;
  dialogBounds: Pick<DOMRect, "width" | "left" | "right">;
  expandDisplay: string;
};

export function assertCreationViewportMeasurement(
  viewport: CreationStoryViewport,
  measurement: CreationViewportMeasurement
): void {
  const expectedWidth = CreationStoryViewportWidth[viewport];
  if (measurement.browserWidth !== expectedWidth) {
    throw new Error(
      `Expected ${viewport} at ${expectedWidth}px, got ${measurement.browserWidth}px`
    );
  }
  if (
    measurement.dialogBounds.width <= 0 ||
    measurement.dialogBounds.left < 0 ||
    measurement.dialogBounds.right > measurement.browserWidth
  ) {
    throw new Error(`Creator is clipped at ${viewport}`);
  }
  const expandHidden = measurement.expandDisplay === "none";
  if (viewport === CreationStoryViewport.Mobile && !expandHidden) {
    throw new Error("Expand creator must be hidden on mobile");
  }
  if (viewport === CreationStoryViewport.Narrow && expandHidden) {
    throw new Error("Expand creator must remain available on tablet");
  }
}

export function assertRenderedCreationViewport(
  viewport: CreationStoryViewport,
  dialog: HTMLElement
): void {
  const dialogBounds = dialog.getBoundingClientRect();
  if (
    dialogBounds.width === 0 &&
    dialog.ownerDocument.documentElement.clientWidth === 0
  ) {
    return;
  }
  const view = dialog.ownerDocument.defaultView;
  const expand = dialog.querySelector<HTMLElement>(
    '[aria-label="Expand creator"]'
  );
  if (!(view && expand)) {
    throw new Error("Expected the creation dialog and Expand control");
  }
  assertCreationViewportMeasurement(viewport, {
    browserWidth: view.innerWidth,
    dialogBounds,
    expandDisplay: view.getComputedStyle(expand).display,
  });
}
