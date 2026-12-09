const GRID_INTERACTION_CONTRACT_SELECTOR =
  '[data-grid-interaction-contract="pointer-hover"]';

export const GridInteractionState = {
  Dragging: "dragging",
  DragOver: "drag-over",
  Editing: "editing",
  Error: "error",
  Loading: "loading",
} as const;
export type GridInteractionState =
  (typeof GridInteractionState)[keyof typeof GridInteractionState];

export function setGridInteractionState(
  element: HTMLElement,
  state: GridInteractionState
): void {
  element.dataset.interactionState = state;
}

export function clearGridInteractionState(
  element: HTMLElement,
  state: GridInteractionState
): void {
  if (element.dataset.interactionState === state) {
    element.removeAttribute("data-interaction-state");
  }
}

export function clearGridDragOverStates(row: HTMLElement): void {
  const contract = row.closest<HTMLElement>(GRID_INTERACTION_CONTRACT_SELECTOR);
  contract
    ?.querySelectorAll<HTMLElement>(
      `[data-interaction-state="${GridInteractionState.DragOver}"]`
    )
    .forEach((element) =>
      clearGridInteractionState(element, GridInteractionState.DragOver)
    );
}

export function hasGridInteractionContract(element: HTMLElement): boolean {
  return element.closest(GRID_INTERACTION_CONTRACT_SELECTOR) !== null;
}

export function setExclusiveGridDragOverState(element: HTMLElement): void {
  const contract = element.closest<HTMLElement>(
    GRID_INTERACTION_CONTRACT_SELECTOR
  );
  contract
    ?.querySelectorAll<HTMLElement>(
      `[data-interaction-state="${GridInteractionState.DragOver}"]`
    )
    .forEach((candidate) => {
      if (candidate !== element) {
        clearGridInteractionState(candidate, GridInteractionState.DragOver);
      }
    });
  setGridInteractionState(element, GridInteractionState.DragOver);
}
