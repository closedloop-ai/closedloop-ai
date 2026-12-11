export type ComputeActiveTraceRowOptions = {
  scroller: HTMLElement | null;
  root?: HTMLElement | null;
  rowSelector?: string;
  stickySelectors?: readonly string[];
  gapPx?: number;
};

const DEFAULT_GAP_PX = 6;

export function computeActiveTraceRow({
  scroller,
  root,
  rowSelector = "[data-row]",
  stickySelectors = [],
  gapPx = DEFAULT_GAP_PX,
}: ComputeActiveTraceRowOptions): number | null {
  if (!scroller) {
    return null;
  }
  const searchRoot = root ?? scroller;
  let offset = gapPx;
  for (const selector of stickySelectors) {
    offset += scroller.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
  }
  const foldTop = scroller.getBoundingClientRect().top + offset;

  let passedRow: number | null = null;
  let firstRow: number | null = null;
  let firstTop = Number.POSITIVE_INFINITY;
  for (const node of searchRoot.querySelectorAll<HTMLElement>(rowSelector)) {
    const value = Number(node.getAttribute("data-row"));
    if (Number.isNaN(value)) {
      continue;
    }
    const top = node.getBoundingClientRect().top;
    if (top < firstTop) {
      firstTop = top;
      firstRow = value;
    }
    if (top <= foldTop) {
      passedRow = value;
    }
  }
  return passedRow ?? firstRow;
}
