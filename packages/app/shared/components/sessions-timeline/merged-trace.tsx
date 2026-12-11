"use client";

import type { TurnActor } from "@repo/api/src/types/agent-session";
import type {
  BranchTraceState,
  MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import {
  SessionTrace,
  type SessionTraceCommentProps,
} from "@repo/app/shared/components/session-trace/trace";
import type { TraceTextAnchor } from "@repo/app/shared/components/session-trace/trace-comments";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import {
  TraceMarkPalette,
  TraceMarkPaletteProvider,
} from "@repo/app/shared/components/session-trace/trace-mark-bullet";
import { computeActiveTraceRow } from "@repo/app/shared/lib/active-trace-row";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { MessageSquareIcon } from "lucide-react";
import {
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  deriveActorsFromMergedTrace,
  mergedTraceToSessionTraceItems,
} from "../../lib/sessions-timeline/merged-trace-adapter";
import {
  buildActorColorDomain,
  type TimelineActorColorDomain,
} from "../../lib/sessions-timeline/timeline-actor-domain";
import {
  isCompleteEmptyTrace,
  TraceHydrationNotice,
  withCompleteSessionTotals,
} from "./merged-trace-hydration";
import { withPerTurnTraceCosts } from "./merged-trace-items";
import { TraceActorAvatar } from "./trace-actor-avatar";

export type MergedTraceProps = MergedTraceBaseProps & SessionTraceCommentProps;

type MergedTraceBaseProps = {
  showBranchContext?: boolean;
  traceItems: readonly MergedTraceItem[];
  traceOverview?: readonly MergedTraceItem[];
  traceState?: BranchTraceState | null;
  sessionTotals?: readonly TraceSessionTotal[];
  actorDomain?: TimelineActorColorDomain;
  activeRow?: number | null;
  onJump?: (row: number) => void;
  highlightAnchor?: TraceTextAnchor | null;
  onTraceSelectionChange?: (anchor: TraceTextAnchor | null) => void;
  registerScroll?: (onActive: (row: number) => void) => () => void;
  onScrolledToRow?: (row: number) => void;
  onScrolledToTraceEnd?: () => void;
  scrollElementRef?: RefObject<HTMLDivElement | null>;
  onRequestMore?: () => void;
  onRetryPage?: () => void;
  isRetryingPage?: boolean;
  className?: string;
};

export type TraceSessionTotal = {
  sessionId: string;
  label: string;
  totalCostUsd: number;
};

const BRANCH_STICKY_SELECTORS = [".bq-timeline-sticky"];
const PROGRAMMATIC_SCROLL_MS = 900;
const SCROLL_END_EPSILON_PX = 2;

export const MergedTrace = memo(function MergedTrace({
  traceItems,
  showBranchContext = true,
  traceOverview,
  traceState,
  sessionTotals,
  actorDomain,
  activeRow,
  highlightAnchor,
  onJump,
  onSubmitTraceComment,
  mentionComposer,
  onTraceSelectionChange,
  registerScroll,
  onScrolledToRow,
  onScrolledToTraceEnd,
  onRequestMore,
  onRetryPage,
  isRetryingPage,
  scrollElementRef,
  className,
}: MergedTraceProps) {
  const resolvedActorDomain = useMemo(
    () =>
      actorDomain ??
      buildActorColorDomain(deriveActorsFromMergedTrace(traceItems)),
    [actorDomain, traceItems]
  );
  const items = useMemo(
    () =>
      withPerTurnTraceCosts(
        mergedTraceToSessionTraceItems(
          withCompleteSessionTotals(traceItems, traceState, sessionTotals),
          resolvedActorDomain
        )
      ),
    [traceItems, traceState, sessionTotals, resolvedActorDomain]
  );
  const renderGutterActor = useCallback(
    (actor: TurnActor) => <TraceActorAvatar actor={actor} />,
    []
  );
  const traceRef = useRef<SessionTraceHandle>(null);
  const traceComments: SessionTraceCommentProps =
    onSubmitTraceComment && mentionComposer
      ? { mentionComposer, onSubmitTraceComment }
      : {};
  const programmaticUntilRef = useRef(0);
  const pendingRow = useRef<number | null>(null);

  const previousOverview = useRef(traceOverview);

  useEffect(() => {
    if (previousOverview.current !== traceOverview) {
      previousOverview.current = traceOverview;
      pendingRow.current = null;
      programmaticUntilRef.current = 0;
    }
    const row = pendingRow.current;
    if (row === null) {
      return;
    }
    if (row >= traceItems.length && onRequestMore) {
      onRequestMore();
      return;
    }
    pendingRow.current = null;
    programmaticUntilRef.current =
      globalThis.performance.now() + PROGRAMMATIC_SCROLL_MS;
    traceRef.current?.scrollToRow(row);
  }, [traceOverview, traceItems.length, onRequestMore]);

  useEffect(() => {
    const scroller = scrollElementRef?.current;
    if (!(scroller && onRequestMore)) {
      return;
    }
    const requestAtEnd = () => {
      if (
        traceItems.length === 0 ||
        (scroller.clientHeight > 0 &&
          scroller.scrollHeight - scroller.scrollTop <=
            scroller.clientHeight * 2)
      ) {
        onRequestMore();
      }
    };
    requestAtEnd();
    scroller.addEventListener("scroll", requestAtEnd, { passive: true });
    return () => scroller.removeEventListener("scroll", requestAtEnd);
  }, [scrollElementRef, onRequestMore, traceItems.length]);

  useEffect(() => {
    if (!registerScroll) {
      return;
    }
    return registerScroll((row) => {
      pendingRow.current = null;
      programmaticUntilRef.current =
        globalThis.performance.now() + PROGRAMMATIC_SCROLL_MS;
      if (row >= traceItems.length && onRequestMore) {
        pendingRow.current = row;
        onRequestMore();
      } else {
        traceRef.current?.scrollToRow(row);
      }
    });
  }, [registerScroll, onRequestMore, traceItems.length]);

  useEffect(() => {
    const scroller = scrollElementRef?.current;
    if (!(onScrolledToRow && scroller)) {
      return;
    }
    let frame: number | null = null;
    const onScroll = () => {
      if (
        frame !== null ||
        globalThis.performance.now() < programmaticUntilRef.current
      ) {
        return;
      }
      frame = globalThis.requestAnimationFrame(() => {
        frame = null;
        if (isScrolledToTraceEnd(scroller)) {
          onScrolledToTraceEnd?.();
          return;
        }
        const row = computeActiveTraceRow({
          root: scroller,
          rowSelector: ".st [data-row]",
          scroller,
          stickySelectors: BRANCH_STICKY_SELECTORS,
        });
        if (row != null) {
          onScrolledToRow(row);
        }
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame !== null) {
        globalThis.cancelAnimationFrame(frame);
      }
    };
  }, [onScrolledToRow, onScrolledToTraceEnd, scrollElementRef]);

  if (isCompleteEmptyTrace(traceItems, traceState)) {
    return (
      <EmptyState
        className={className}
        description={
          showBranchContext
            ? "No trace captured for this branch yet."
            : undefined
        }
        icon={MessageSquareIcon}
        title="No merged trace"
      />
    );
  }

  return (
    <div className={className}>
      <TraceHydrationNotice
        hasTraceItems={traceItems.length > 0}
        isRetryingPage={isRetryingPage}
        onRetryPage={onRetryPage}
        showBranchContext={showBranchContext}
        traceState={traceState}
      />
      {traceItems.length > 0 ? (
        <TraceMarkPaletteProvider palette={TraceMarkPalette.BranchTimeline}>
          <SessionTrace
            activeRow={activeRow}
            highlightAnchor={highlightAnchor}
            items={items}
            onJump={onJump}
            {...traceComments}
            onTraceSelectionChange={onTraceSelectionChange}
            ref={traceRef}
            renderGutterActor={renderGutterActor}
            scrollElementRef={scrollElementRef}
            virtualize
          />
        </TraceMarkPaletteProvider>
      ) : null}
    </div>
  );
});

function isScrolledToTraceEnd(scroller: HTMLElement): boolean {
  return (
    scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <=
    SCROLL_END_EPSILON_PX
  );
}
