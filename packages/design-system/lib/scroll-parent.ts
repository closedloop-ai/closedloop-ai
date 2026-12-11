
export function resolveScrollParent(node: Element | null): HTMLElement | null {
  let current = node?.parentElement ?? null;
  while (current) {
    const { overflowY } = globalThis.getComputedStyle(current);
    if (SCROLLING_OVERFLOW_VALUES.has(overflowY)) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

const SCROLLING_OVERFLOW_VALUES: ReadonlySet<string> = new Set([
  "auto",
  "scroll",
  "overlay",
]);
