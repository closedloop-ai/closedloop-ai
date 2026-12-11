const ARTIFACT_SELECTION_PRESERVE_SELECTOR =
  "[data-preserve-artifact-selection], [data-grid-group-toggle]";

type ArtifactSelectionPointer = Readonly<{
  ctrlKey?: boolean;
  metaKey?: boolean;
  offsetX?: number;
  offsetY?: number;
  shiftKey?: boolean;
}>;

export function shouldClearArtifactSelectionFromPointerTarget(
  target: EventTarget | null,
  pointer: ArtifactSelectionPointer = {}
): boolean {
  if (pointer.shiftKey || pointer.metaKey || pointer.ctrlKey) {
    return false;
  }
  if (!(target instanceof Element) || isScrollbarPointer(target, pointer)) {
    return false;
  }
  return target.closest(ARTIFACT_SELECTION_PRESERVE_SELECTOR) === null;
}

function isScrollbarPointer(
  target: Element,
  { offsetX = 0, offsetY = 0 }: ArtifactSelectionPointer
): boolean {
  const verticalScrollbar =
    target.scrollHeight > target.clientHeight && offsetX > target.clientWidth;
  const horizontalScrollbar =
    target.scrollWidth > target.clientWidth && offsetY > target.clientHeight;
  return verticalScrollbar || horizontalScrollbar;
}
