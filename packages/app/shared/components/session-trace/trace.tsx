"use client";

import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import { mentionRangesField } from "@repo/app/shared/lib/mentions";
import { cn } from "@repo/design-system/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { RefObject } from "react";
import {
  Fragment,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TraceCommentDraft, TraceTextAnchor } from "./trace-comments";
import type {
  SessionTraceHandle,
  TraceMentionComposer,
  TraceSelectionDraft,
} from "./trace-contract";
import { TraceDraftComposer } from "./trace-draft-composer";
import {
  getTraceGroupKey,
  getTraceVersion,
  groupIndexForRow,
} from "./trace-group-lookup";
import { renderTraceGroup, scrollTraceToRow } from "./trace-group-row";
import {
  buildTraceGroupsWithIdleRows,
  type SessionTraceInlineNotice,
  type SessionTraceItem,
} from "./trace-groups";
import type { GutterActorRenderer } from "./trace-row-contract";
import { resolveTraceSelection } from "./trace-selection";
export type SessionTraceBaseProps = {
  items: readonly SessionTraceItem[];
  inlineNotices?: readonly SessionTraceInlineNotice[];
  activeRow?: number | null;
  onJump?: (row: number) => void;
  className?: string;
  renderGutterActor?: GutterActorRenderer;
  highlightAnchor?: TraceTextAnchor | null;
  onTraceSelectionChange?: (anchor: TraceTextAnchor | null) => void;
  invocationAnchor?: AgentComponentInvocationAnchor | null;
  virtualize?: boolean;
  scrollElementRef?: RefObject<HTMLElement | null>;
};

export type SessionTraceCommentProps =
  | {
      onSubmitTraceComment: (draft: TraceCommentDraft) => void;
      mentionComposer: TraceMentionComposer;
    }
  | { onSubmitTraceComment?: undefined; mentionComposer?: undefined };

export type SessionTraceProps = SessionTraceBaseProps &
  SessionTraceCommentProps;

const ESTIMATED_TRACE_ROW_PX = 72;
const ASSUMED_TRACE_VIEWPORT_PX = 800;

const SessionTraceBody = memo(
  forwardRef<SessionTraceHandle, SessionTraceProps>(function SessionTraceBody(
    {
      items,
      inlineNotices,
      activeRow,
      onJump,
      className,
      highlightAnchor,
      onSubmitTraceComment,
      mentionComposer,
      onTraceSelectionChange,
      invocationAnchor,
      renderGutterActor,
      virtualize = false,
      scrollElementRef,
    }: Readonly<SessionTraceProps>,
    ref
  ) {
    const groups = useMemo(
      () => buildTraceGroupsWithIdleRows(items, inlineNotices),
      [items, inlineNotices]
    );
    const rootRef = useRef<HTMLDivElement | null>(null);
    const [draft, setDraft] = useState<TraceSelectionDraft | null>(null);
    const selectionEnabled = Boolean(
      onSubmitTraceComment || onTraceSelectionChange
    );
    const activeHighlight = draft?.anchor ?? highlightAnchor ?? null;
    const traceVersion = useMemo(() => getTraceVersion(items), [items]);

    const clearDraft = useCallback(() => setDraft(null), []);
    const prepareSelection = useCallback(() => {
      if (!selectionEnabled) {
        return;
      }
      const selection = globalThis.getSelection?.();
      const resolved = resolveTraceSelection(selection, rootRef.current);
      if (!resolved) {
        return;
      }
      onTraceSelectionChange?.(resolved.anchor);
      if (onSubmitTraceComment) {
        setDraft(resolved);
      }
    }, [onSubmitTraceComment, onTraceSelectionChange, selectionEnabled]);

    const submitDraft = useCallback(
      (payload: Omit<TraceCommentDraft, "anchor" | "clientId">) => {
        if (!draft) {
          return;
        }
        onSubmitTraceComment?.({
          anchor: draft.anchor,
          body: payload.body,
          ...(payload.mentions && payload.mentions.length > 0
            ? { mentions: payload.mentions }
            : {}),
          ...mentionRangesField(payload.mentionRanges),
          ...(payload.kind ? { kind: payload.kind } : {}),
        });
        setDraft(null);
        globalThis.getSelection?.()?.removeAllRanges();
      },
      [draft, onSubmitTraceComment]
    );

    useEffect(() => {
      if (!selectionEnabled) {
        setDraft(null);
      }
    }, [selectionEnabled]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: traceVersion is the derived row/text signature this cleanup intentionally tracks.
    useEffect(() => {
      setDraft(null);
    }, [traceVersion]);

    useEffect(() => {
      if (!draft) {
        return;
      }

      function onPointerDown(event: globalThis.PointerEvent) {
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest("[data-comment-control]")
        ) {
          return;
        }
        setDraft(null);
      }

      function onKeyDown(event: globalThis.KeyboardEvent) {
        if (event.key === "Escape") {
          setDraft(null);
        }
      }

      globalThis.document.addEventListener("pointerdown", onPointerDown);
      globalThis.document.addEventListener("keydown", onKeyDown);
      return () => {
        globalThis.document.removeEventListener("pointerdown", onPointerDown);
        globalThis.document.removeEventListener("keydown", onKeyDown);
      };
    }, [draft]);

    const windowed = virtualize;

    const [scrollMargin, setScrollMargin] = useState(0);
    const [scrollElement, setScrollElement] = useState<HTMLElement | null>(
      null
    );
    useEffect(() => {
      setScrollElement(windowed ? (scrollElementRef?.current ?? null) : null);
    });
    useLayoutEffect(() => {
      if (!windowed) {
        return;
      }
      const scroller = scrollElement;
      const measure = () => {
        const list = rootRef.current;
        if (!(list && scroller)) {
          return;
        }
        const offset =
          list.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop;
        setScrollMargin((prev) =>
          Math.abs(prev - offset) > 1 ? offset : prev
        );
      };
      measure();
      if (!scroller) {
        return;
      }
      const observer = new ResizeObserver(measure);
      observer.observe(scroller);
      if (scroller.firstElementChild) {
        observer.observe(scroller.firstElementChild);
      }
      return () => observer.disconnect();
    }, [windowed, scrollElement]);

    const virtualizer = useVirtualizer({
      count: groups.length,
      enabled: windowed,
      estimateSize: () => ESTIMATED_TRACE_ROW_PX,
      getScrollElement: () => scrollElement,
      initialRect: { height: ASSUMED_TRACE_VIEWPORT_PX, width: 0 },
      overscan: 12,
      scrollMargin,
    });

    useImperativeHandle(
      ref,
      () => ({
        scrollToRow(row: number) {
          if (windowed) {
            const index = groupIndexForRow(groups, row);
            if (index != null) {
              virtualizer.scrollToIndex(index, {
                align: "center",
                behavior: "smooth",
              });
            }
            return;
          }
          scrollTraceToRow(scrollElementRef?.current ?? null, row);
        },
        revealRow(row: number): boolean {
          if (!windowed) {
            return true;
          }
          const index = groupIndexForRow(groups, row);
          const scroller = scrollElementRef?.current;
          if (
            index == null ||
            !scroller ||
            rootRef.current?.querySelector(`[data-index="${index}"]`)
          ) {
            return true;
          }
          virtualizer.scrollToIndex(index, { align: "start" });
          return false;
        },
      }),
      [windowed, groups, virtualizer, scrollElementRef]
    );

    if (windowed) {
      return (
        // biome-ignore lint/a11y/noStaticElementInteractions: the element remains a non-focusable document region; keyboard interaction is delegated to selected text.
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the handler observes native selection, not an element-specific action.
        <div
          className={cn("st", className)}
          onKeyUp={prepareSelection}
          onMouseUp={prepareSelection}
          ref={rootRef}
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            position: "relative",
          }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const group = groups[virtualRow.index];
            if (!group) {
              return null;
            }
            return (
              <div
                data-index={virtualRow.index}
                key={virtualRow.key}
                ref={virtualizer.measureElement}
                style={{
                  left: 0,
                  position: "absolute",
                  top: 0,
                  transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                  width: "100%",
                }}
              >
                {renderTraceGroup(
                  group,
                  activeRow,
                  onJump,
                  activeHighlight,
                  selectionEnabled,
                  invocationAnchor,
                  renderGutterActor
                )}
              </div>
            );
          })}
          {draft && mentionComposer ? (
            <TraceDraftComposer
              draft={draft}
              mentionComposer={mentionComposer}
              onCancel={clearDraft}
              onSubmit={submitDraft}
            />
          ) : null}
        </div>
      );
    }

    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: the element remains a non-focusable document region; keyboard interaction is delegated to selected text.
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the handler observes native selection, not an element-specific action.
      <div
        className={cn("st", className)}
        onKeyUp={prepareSelection}
        onMouseUp={prepareSelection}
        ref={rootRef}
      >
        {groups.map((group) => (
          <Fragment key={getTraceGroupKey(group)}>
            {renderTraceGroup(
              group,
              activeRow,
              onJump,
              activeHighlight,
              selectionEnabled,
              invocationAnchor,
              renderGutterActor
            )}
          </Fragment>
        ))}
        {draft && mentionComposer ? (
          <TraceDraftComposer
            draft={draft}
            mentionComposer={mentionComposer}
            onCancel={clearDraft}
            onSubmit={submitDraft}
          />
        ) : null}
      </div>
    );
  })
);

export const SessionTrace = forwardRef<SessionTraceHandle, SessionTraceProps>(
  function SessionTrace(props, ref) {
    return <SessionTraceBody {...props} ref={ref} />;
  }
);
