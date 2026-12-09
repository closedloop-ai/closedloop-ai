export const TRACE_FLASH_CLASS = "st-flash";

export const TRACE_ROW_SELECTOR = ".st [data-row]";

export const TRACE_INVOCATION_ANCHOR_SELECTOR =
  '.st [data-invocation-anchor-target="true"]';

const TRACE_SCROLL_EPSILON_PX = 0.5;

const TRACE_STICKY_CLEARANCE_PX = 14;

const TRACE_STICKY_HEAD_SELECTOR = ".sd3-stickyhead.is-sticky";

export const TraceScrollOutcome = {
  AlreadyInPlace: "already-in-place",
  EmptyTranscript: "empty-transcript",
  NoJumpTarget: "no-jump-target",
  Scrolled: "scrolled",
  Unresolvable: "unresolvable",
} as const;

export type TraceScrollOutcome =
  (typeof TraceScrollOutcome)[keyof typeof TraceScrollOutcome];

export const TRACE_SCROLL_OUTCOME_MESSAGE: Record<
  TraceScrollOutcome,
  string | null
> = {
  [TraceScrollOutcome.AlreadyInPlace]: null,
  [TraceScrollOutcome.EmptyTranscript]: "Transcript not loaded yet",
  [TraceScrollOutcome.NoJumpTarget]: null,
  [TraceScrollOutcome.Scrolled]: null,
  [TraceScrollOutcome.Unresolvable]: "Not in the read transcript",
};

export type TraceScrollPlan = {
  readonly nextScrollTop: number;
  readonly previousScrollTop: number;
  readonly target: HTMLElement;
};

export function findTraceScrollTarget(
  scroller: HTMLElement,
  row: number,
  exactInvocationTarget: boolean
): HTMLElement | null {
  if (exactInvocationTarget) {
    const exact = scroller.querySelector<HTMLElement>(
      TRACE_INVOCATION_ANCHOR_SELECTOR
    );
    if (exact) {
      return exact;
    }
  }
  const nodes = Array.from(
    scroller.querySelectorAll<HTMLElement>(TRACE_ROW_SELECTOR)
  );
  let target: HTMLElement | null = null;
  let bestRow = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    const dataRow = Number(node.dataset.row);
    if (Number.isFinite(dataRow) && dataRow <= row && dataRow > bestRow) {
      bestRow = dataRow;
      target = node;
    }
  }
  return target ?? nodes[0] ?? null;
}

export function planTraceScroll(
  scroller: HTMLElement,
  row: number,
  exactInvocationTarget: boolean
): TraceScrollPlan | null {
  const target = findTraceScrollTarget(scroller, row, exactInvocationTarget);
  if (!target) {
    return null;
  }
  const sticky = scroller.querySelector<HTMLElement>(
    TRACE_STICKY_HEAD_SELECTOR
  );
  const offset = (sticky?.offsetHeight ?? 0) + TRACE_STICKY_CLEARANCE_PX;
  const previousScrollTop = scroller.scrollTop;
  return {
    nextScrollTop:
      previousScrollTop +
      target.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      offset,
    previousScrollTop,
    target,
  };
}

export function isTraceScrollMovement(plan: TraceScrollPlan): boolean {
  return (
    Math.abs(plan.nextScrollTop - plan.previousScrollTop) >
    TRACE_SCROLL_EPSILON_PX
  );
}

export function didTraceScrollMove(
  scroller: HTMLElement,
  previousScrollTop: number
): boolean {
  return (
    Math.abs(scroller.scrollTop - previousScrollTop) > TRACE_SCROLL_EPSILON_PX
  );
}

export function flashTraceRow(target: HTMLElement): void {
  const root = target.ownerDocument;
  for (const lit of root.querySelectorAll(`.${TRACE_FLASH_CLASS}`)) {
    lit.classList.remove(TRACE_FLASH_CLASS);
  }
  target.getBoundingClientRect();
  target.classList.add(TRACE_FLASH_CLASS);
}

export const TRACE_SCROLL_LANDED: Record<TraceScrollOutcome, boolean> = {
  [TraceScrollOutcome.AlreadyInPlace]: true,
  [TraceScrollOutcome.EmptyTranscript]: false,
  [TraceScrollOutcome.NoJumpTarget]: false,
  [TraceScrollOutcome.Scrolled]: true,
  [TraceScrollOutcome.Unresolvable]: false,
};

export function didTraceJumpLand(outcome: TraceScrollOutcome): boolean {
  return TRACE_SCROLL_LANDED[outcome];
}
