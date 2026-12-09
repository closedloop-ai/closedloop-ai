"use client";

import type {
  TraceRowBucketWindow,
  TraceRowTranslators,
} from "@repo/app/agents/lib/timeline-row-space";
import {
  didTraceJumpLand,
  didTraceScrollMove,
  flashTraceRow,
  isTraceScrollMovement,
  planTraceScroll,
  TRACE_SCROLL_OUTCOME_MESSAGE,
  TraceScrollOutcome,
} from "@repo/app/agents/lib/trace-scroll-target";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import { toast } from "@repo/design-system/components/ui/sonner";
import type { RefObject } from "react";
import { useCallback, useEffect, useRef } from "react";

export type UseTraceJumpOptions = {
  cancelPendingTraceScroll: () => void;
  ignoreNextTraceScrollRef: RefObject<boolean>;
  onActiveRowChange: (row: number) => void;
  scrollRef: RefObject<HTMLElement | null>;
  traceRef?: RefObject<SessionTraceHandle | null>;
  traceRowTranslatorsRef: RefObject<TraceRowTranslators>;
};

export type UseTraceJumpResult = {
  jumpToInvocationAnchor: (row: number) => void;
  jumpToRow: (row: number, flash?: boolean) => void;
  jumpToTimelineRow: (
    row: number | null,
    flash?: boolean,
    missingRowOutcome?: TraceScrollOutcome,
    bucketWindow?: TraceRowBucketWindow
  ) => void;
};

export function useTraceJump({
  cancelPendingTraceScroll,
  ignoreNextTraceScrollRef,
  onActiveRowChange,
  scrollRef,
  traceRef,
  traceRowTranslatorsRef,
}: UseTraceJumpOptions): UseTraceJumpResult {
  const landingFrameRef = useRef<number | null>(null);
  const detachUserScrollRef = useRef<(() => void) | null>(null);
  const cancelPendingLanding = useCallback(() => {
    if (landingFrameRef.current !== null) {
      globalThis.cancelAnimationFrame(landingFrameRef.current);
      landingFrameRef.current = null;
    }
    detachUserScrollRef.current?.();
    detachUserScrollRef.current = null;
  }, []);
  useEffect(() => cancelPendingLanding, [cancelPendingLanding]);

  const markProgrammaticScroll = useCallback(
    (scroller: HTMLElement, previousScrollTop: number) => {
      if (didTraceScrollMove(scroller, previousScrollTop)) {
        ignoreNextTraceScrollRef.current = true;
      }
    },
    [ignoreNextTraceScrollRef]
  );

  const reportTraceJumpOutcome = useCallback((outcome: TraceScrollOutcome) => {
    const message = TRACE_SCROLL_OUTCOME_MESSAGE[outcome];
    if (message) {
      toast.info(message, { id: `trace-jump-${outcome}` });
    }
  }, []);

  const landOnMountedRow = useCallback(
    (
      scroller: HTMLElement,
      row: number,
      flash: boolean,
      exactInvocationTarget: boolean
    ): TraceScrollOutcome => {
      const plan = planTraceScroll(scroller, row, exactInvocationTarget);
      if (!plan) {
        return TraceScrollOutcome.EmptyTranscript;
      }
      let outcome: TraceScrollOutcome = TraceScrollOutcome.AlreadyInPlace;
      if (isTraceScrollMovement(plan)) {
        scroller.scrollTop = plan.nextScrollTop;
        markProgrammaticScroll(scroller, plan.previousScrollTop);
        if (didTraceScrollMove(scroller, plan.previousScrollTop)) {
          outcome = TraceScrollOutcome.Scrolled;
        }
      }
      if (flash) {
        flashTraceRow(plan.target);
      }
      return outcome;
    },
    [markProgrammaticScroll]
  );

  const scrollToTraceRow = useCallback(
    (
      row: number,
      flash: boolean,
      exactInvocationTarget: boolean,
      onSettled: (outcome: TraceScrollOutcome) => void
    ): void => {
      cancelPendingLanding();
      const scroller = scrollRef.current;
      if (!scroller) {
        onSettled(TraceScrollOutcome.EmptyTranscript);
        return;
      }
      const revealedFrom = scroller.scrollTop;
      const mountedNow = traceRef?.current?.revealRow(row) !== false;
      markProgrammaticScroll(scroller, revealedFrom);
      if (mountedNow) {
        onSettled(
          landOnMountedRow(scroller, row, flash, exactInvocationTarget)
        );
        return;
      }
      const abandonOnUserScroll = () => {
        cancelPendingLanding();
        ignoreNextTraceScrollRef.current = false;
      };
      for (const type of USER_SCROLL_EVENTS) {
        scroller.addEventListener(type, abandonOnUserScroll, { passive: true });
      }
      detachUserScrollRef.current = () => {
        for (const type of USER_SCROLL_EVENTS) {
          scroller.removeEventListener(type, abandonOnUserScroll);
        }
      };
      const settle = (liveScroller: HTMLElement) => {
        cancelPendingLanding();
        onSettled(
          deferredLandingOutcome(
            landOnMountedRow(liveScroller, row, flash, exactInvocationTarget)
          )
        );
      };
      const stepDeferredLanding = (
        liveScroller: HTMLElement,
        targetRow: number,
        remainingFrames: number
      ): DeferredLandingStep => {
        const previousScrollTop = liveScroller.scrollTop;
        const mounted = traceRef?.current?.revealRow(targetRow) !== false;
        markProgrammaticScroll(liveScroller, previousScrollTop);
        if (!mounted) {
          return remainingFrames <= 0
            ? DeferredLandingStep.Abandon
            : DeferredLandingStep.Continue;
        }
        const correction = landOnMountedRow(
          liveScroller,
          targetRow,
          false,
          exactInvocationTarget
        );
        if (
          correction !== TraceScrollOutcome.Scrolled ||
          remainingFrames <= 0
        ) {
          return DeferredLandingStep.Settle;
        }
        return DeferredLandingStep.Continue;
      };
      let framesLeft = TRACE_REVEAL_MAX_FRAMES;
      const land = () => {
        landingFrameRef.current = null;
        const liveScroller = scrollRef.current;
        if (!liveScroller) {
          cancelPendingLanding();
          onSettled(TraceScrollOutcome.EmptyTranscript);
          return;
        }
        framesLeft -= 1;
        const step = stepDeferredLanding(liveScroller, row, framesLeft);
        if (step === DeferredLandingStep.Settle) {
          settle(liveScroller);
          return;
        }
        if (step === DeferredLandingStep.Abandon) {
          cancelPendingLanding();
          return;
        }
        landingFrameRef.current = globalThis.requestAnimationFrame(land);
      };
      landingFrameRef.current = globalThis.requestAnimationFrame(land);
    },
    [
      cancelPendingLanding,
      ignoreNextTraceScrollRef,
      landOnMountedRow,
      markProgrammaticScroll,
      scrollRef,
      traceRef,
    ]
  );

  const jumpAndSettle = useCallback(
    (
      row: number,
      flash: boolean,
      exactInvocationTarget: boolean,
      onSettled?: (outcome: TraceScrollOutcome) => void
    ) => {
      cancelPendingTraceScroll();
      scrollToTraceRow(row, flash, exactInvocationTarget, (outcome) => {
        if (didTraceJumpLand(outcome)) {
          onActiveRowChange(row);
        }
        onSettled?.(outcome);
      });
    },
    [cancelPendingTraceScroll, onActiveRowChange, scrollToTraceRow]
  );

  const jumpToInvocationAnchor = useCallback(
    (row: number) => {
      jumpAndSettle(row, true, true);
    },
    [jumpAndSettle]
  );

  const jumpToRow = useCallback(
    (row: number, flash = true) => {
      jumpAndSettle(row, flash, false);
    },
    [jumpAndSettle]
  );

  const jumpToTimelineRow = useCallback(
    (
      row: number | null,
      flash = true,
      missingRowOutcome: TraceScrollOutcome = TraceScrollOutcome.NoJumpTarget,
      bucketWindow?: TraceRowBucketWindow
    ) => {
      if (row == null) {
        reportTraceJumpOutcome(missingRowOutcome);
        return;
      }
      const rendered = traceRowTranslatorsRef.current.toRendered(
        row,
        bucketWindow
      );
      if (rendered == null) {
        reportTraceJumpOutcome(TraceScrollOutcome.Unresolvable);
        return;
      }
      jumpAndSettle(rendered, flash, false, reportTraceJumpOutcome);
    },
    [jumpAndSettle, reportTraceJumpOutcome, traceRowTranslatorsRef]
  );

  return { jumpToInvocationAnchor, jumpToRow, jumpToTimelineRow };
}

const TRACE_REVEAL_MAX_FRAMES = 60;

const USER_SCROLL_EVENTS = ["wheel", "touchstart", "keydown"] as const;

const DeferredLandingStep = {
  Abandon: "abandon",
  Continue: "continue",
  Settle: "settle",
} as const;
type DeferredLandingStep =
  (typeof DeferredLandingStep)[keyof typeof DeferredLandingStep];

function deferredLandingOutcome(
  outcome: TraceScrollOutcome
): TraceScrollOutcome {
  return outcome === TraceScrollOutcome.AlreadyInPlace
    ? TraceScrollOutcome.Scrolled
    : outcome;
}
