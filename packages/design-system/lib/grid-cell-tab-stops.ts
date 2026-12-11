
import { GRID_CELL_SELECTOR } from "./grid-table-navigation";

export const GRID_SUPPRESSED_TAB_STOP_ATTRIBUTE = "data-grid-suppressed-tab-stop";

const SUPPRESSED_TAB_STOP_SELECTOR = `[${GRID_SUPPRESSED_TAB_STOP_ATTRIBUTE}]`;

export const ENTERABLE_CONTENT_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[role='button']:not([aria-disabled='true'])",
  "[tabindex]:not([tabindex='-1'])",
  `${SUPPRESSED_TAB_STOP_SELECTOR}:not([disabled]):not([aria-disabled='true'])`,
].join(", ");

export type GridCellTabStopController = { dispose: () => void };

export function suppressGridCellTabStops(
  gridBody: HTMLElement
): GridCellTabStopController {
  const originalTabIndex = new WeakMap<HTMLElement, string | null>();
  let releasedCell: HTMLElement | null = null;

  const suppress = (element: HTMLElement) => {
    const cell = element.closest<HTMLElement>(GRID_CELL_SELECTOR);
    if (!cell || cell === element || cell === releasedCell) {
      return;
    }
    const liveTabIndex = element.getAttribute("tabindex");
    if (
      liveTabIndex === "-1" &&
      element.hasAttribute(GRID_SUPPRESSED_TAB_STOP_ATTRIBUTE)
    ) {
      return;
    }
    originalTabIndex.set(element, liveTabIndex);
    element.setAttribute(GRID_SUPPRESSED_TAB_STOP_ATTRIBUTE, "");
    element.setAttribute("tabindex", "-1");
  };

  const suppressTree = (root: Element) => {
    if (root.matches(ENTERABLE_CONTENT_SELECTOR)) {
      suppress(root as HTMLElement);
    }
    for (const element of root.querySelectorAll<HTMLElement>(
      ENTERABLE_CONTENT_SELECTOR
    )) {
      suppress(element);
    }
  };

  const release = (root: Element) => {
    for (const element of root.querySelectorAll<HTMLElement>(
      SUPPRESSED_TAB_STOP_SELECTOR
    )) {
      const original = originalTabIndex.get(element);
      originalTabIndex.delete(element);
      element.removeAttribute(GRID_SUPPRESSED_TAB_STOP_ATTRIBUTE);
      if (original == null) {
        element.removeAttribute("tabindex");
      } else {
        element.setAttribute("tabindex", original);
      }
    }
  };

  const setReleasedCell = (next: HTMLElement | null) => {
    const previous = releasedCell;
    if (previous === next) {
      return;
    }
    releasedCell = next;
    if (previous?.isConnected) {
      suppressTree(previous);
    }
    if (next) {
      release(next);
    }
  };

  const onFocusIn = (event: FocusEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const cell = target.closest<HTMLElement>(GRID_CELL_SELECTOR);
    setReleasedCell(cell && cell !== target ? cell : null);
  };

  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Node && gridBody.contains(next)) {
      return;
    }
    setReleasedCell(null);
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target instanceof Element) {
          suppressTree(record.target);
        }
        continue;
      }
      for (const node of record.addedNodes) {
        if (node instanceof Element) {
          suppressTree(node);
        }
      }
    }
  });

  suppressTree(gridBody);
  observer.observe(gridBody, {
    attributeFilter: ["aria-disabled", "disabled", "href", "tabindex"],
    attributes: true,
    childList: true,
    subtree: true,
  });
  gridBody.addEventListener("focusin", onFocusIn);
  gridBody.addEventListener("focusout", onFocusOut);

  return {
    dispose: () => {
      observer.disconnect();
      gridBody.removeEventListener("focusin", onFocusIn);
      gridBody.removeEventListener("focusout", onFocusOut);
      releasedCell = null;
      release(gridBody);
    },
  };
}
