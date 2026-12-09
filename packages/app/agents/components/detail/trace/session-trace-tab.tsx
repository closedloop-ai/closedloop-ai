"use client";

import type { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { useMemo } from "react";
import { useSessionInvocationTree } from "../../../hooks/use-session-invocation-tree";
import { useSessionTraceRouteState } from "../../../hooks/use-session-trace-route-state";
import {
  buildSessionTrace,
  findSpanById,
  flattenSpans,
  selectDrawnSpans,
  summariseSessionTraceSpans,
} from "../../../lib/session-trace/build-session-trace";
import { buildSessionTraceDisclosure } from "../../../lib/session-trace/session-trace-disclosure";
import { resolveFocusView } from "../../../lib/session-trace/session-trace-drilldown";
import { formatSessionTraceDuration } from "../../../lib/session-trace/session-trace-format";
import {
  SESSION_TRACE_KIND_LABEL,
  SESSION_TRACE_KIND_ORDER,
  type SessionTraceSpan,
  toSessionTraceInvocation,
} from "../../../lib/session-trace/session-trace-node";
import {
  SessionTraceChartRows,
  SessionTraceChartRuler,
  type SessionTraceColumns,
} from "./session-trace-chart";
import { SessionTraceInspector } from "./session-trace-inspector";
import {
  SessionTraceFocusTrail,
  SessionTraceToolbar,
} from "./session-trace-toolbar";

export type SessionTraceTabProps = {
  sessionId: string;
  getComponentHref?: (componentSlug: string) => string;
};

export function SessionTraceTab({
  sessionId,
  getComponentHref,
}: SessionTraceTabProps) {
  const { data, isLoading, isError, isUnsupported } =
    useSessionInvocationTree(sessionId);
  const { routeState, setRouteState } = useSessionTraceRouteState();

  const trace = useMemo(
    () =>
      buildSessionTrace(
        (data?.items ?? []).map((row) => toSessionTraceInvocation(row))
      ),
    [data]
  );
  const disclosure = useMemo(
    () =>
      data === undefined
        ? null
        : buildSessionTraceDisclosure(trace, data.bound),
    [data, trace]
  );

  const focusView = resolveFocusView(
    trace.roots,
    routeState.focusId,
    trace.totalMs
  );
  const activeKinds = routeState.kinds ?? SESSION_TRACE_KIND_ORDER;
  const windowFromMs = routeState.windowFromMs ?? focusView.windowFromMs;
  const windowToMs = routeState.windowToMs ?? focusView.windowToMs;

  const lensedSpans = useMemo(
    () =>
      applyLenses(flattenSpans(focusView.roots), {
        activeKinds,
        errorsOnly: routeState.errorsOnly,
      }),
    [focusView.roots, activeKinds, routeState.errorsOnly]
  );
  const drawnSpans = selectDrawnSpans(lensedSpans, {
    windowFromMs,
    windowToMs,
    showCriticalPathOnly: routeState.criticalPathOnly,
  });
  const summary = summariseSessionTraceSpans(drawnSpans);
  const selectedSpan =
    routeState.spanId === null
      ? null
      : (findSpanById(trace.roots, routeState.spanId) ?? null);

  if (isUnsupported) {
    return (
      <SessionTraceNotice>
        This data source does not serve an invocation tree, so the trace cannot
        be drawn here. That is a statement about the source, not about the
        session — open this session in the web app to read its trace.
      </SessionTraceNotice>
    );
  }
  if (isLoading) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2 p-4">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (isError || data === undefined || disclosure === null) {
    return (
      <SessionTraceNotice>
        The invocation tree for this session could not be loaded. Nothing below
        is a claim about the session — reload to try again.
      </SessionTraceNotice>
    );
  }
  if (data.total === 0) {
    return (
      <SessionTraceNotice>
        No agent components were recorded for this session, so there is no tree
        to draw. This is a measured zero, not a missing read.
      </SessionTraceNotice>
    );
  }

  const columns: SessionTraceColumns = {
    footprintSourced: trace.footprintReportedCount > 0,
    turnTokensSourced: trace.turnTokenReportedCount > 0,
  };

  return (
    <div className="flex min-w-0 flex-col">
      {disclosure.truncation === null ? null : (
        <p className="border-destructive/40 border-b bg-destructive/10 px-4 py-2 text-destructive text-xs">
          {disclosure.truncation}
        </p>
      )}
      <SessionTraceToolbar
        activeKinds={activeKinds}
        canZoomToSpan={selectedSpan !== null}
        criticalPathOnly={routeState.criticalPathOnly}
        errorCount={trace.errorCount}
        errorsOnly={routeState.errorsOnly}
        failureStateSourced={trace.succeededReportedCount > 0}
        isZoomed={
          routeState.windowFromMs !== null || routeState.focusId !== null
        }
        onFit={() =>
          setRouteState({
            ...routeState,
            windowFromMs: null,
            windowToMs: null,
            focusId: null,
          })
        }
        onToggleCriticalPath={() =>
          setRouteState({
            ...routeState,
            criticalPathOnly: !routeState.criticalPathOnly,
          })
        }
        onToggleErrorsOnly={() =>
          setRouteState({ ...routeState, errorsOnly: !routeState.errorsOnly })
        }
        onToggleKind={(kind) =>
          setRouteState({ ...routeState, kinds: toggleKind(activeKinds, kind) })
        }
        onZoomOut={() =>
          setRouteState({
            ...routeState,
            windowFromMs: null,
            windowToMs: null,
          })
        }
        onZoomToSpan={() =>
          setRouteState({
            ...routeState,
            windowFromMs: selectedSpan?.startMs ?? null,
            windowToMs:
              selectedSpan === null
                ? null
                : Math.max(selectedSpan.endMs, selectedSpan.startMs + 1),
          })
        }
      />
      {focusView.focused === null ? null : (
        <SessionTraceFocusTrail
          focused={focusView.focused}
          onClearFocus={() =>
            setRouteState({
              ...routeState,
              focusId: null,
              windowFromMs: null,
              windowToMs: null,
            })
          }
          onFocusSpan={(span) =>
            setRouteState({
              ...routeState,
              focusId: span.invocation.externalInvocationId,
              windowFromMs: null,
              windowToMs: null,
            })
          }
          trail={focusView.trail}
        />
      )}
      <p className="px-4 py-2 text-muted-foreground text-xs">
        {disclosure.extentCoverage}
      </p>
      <SessionTraceChartRuler
        columns={columns}
        totalMs={trace.totalMs}
        windowFromMs={windowFromMs}
        windowToMs={windowToMs}
      />
      <div className="flex min-w-0 items-start gap-2 max-lg:flex-col">
        <div className="min-w-0 flex-1">
          <SessionTraceChartRows
            columns={columns}
            onSelect={(span) =>
              setRouteState({
                ...routeState,
                spanId: span.invocation.externalInvocationId,
              })
            }
            selectedId={routeState.spanId}
            spans={drawnSpans}
            windowFromMs={windowFromMs}
            windowToMs={windowToMs}
          />
          <p className="px-4 py-2 text-muted-foreground text-xs">
            {`${summary.spanCount} of ${trace.spanCount} placed spans drawn · ${formatSessionTraceDuration(summary.wallClockMs)} wall clock across ${summary.agentCount} agent${summary.agentCount === 1 ? "" : "s"}.`}
          </p>
          {trace.unplaced.length === 0 ? null : (
            <section
              aria-label="Invocations with no timestamp"
              className="border-border border-t px-4 py-2 text-muted-foreground text-xs"
            >
              {`${trace.unplaced.length} invocation${trace.unplaced.length === 1 ? "" : "s"} carry no readable timestamp and cannot be placed on the axis. They are listed by position in the session: `}
              {trace.unplaced
                .map(
                  (invocation) =>
                    `#${invocation.sequence} ${SESSION_TRACE_KIND_LABEL[invocation.kind]} ${invocation.componentKey}`
                )
                .join(", ")}
            </section>
          )}
          {disclosure.missing.length === 0 ? null : (
            <section
              aria-label="Values this surface cannot compute yet"
              className="border-border border-t px-4 py-2"
            >
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {disclosure.missing.map((operand) => (
                  <li
                    className="text-muted-foreground text-xs"
                    key={operand.operand}
                  >
                    <span className="font-medium text-foreground">
                      {operand.label}
                    </span>
                    {` — ${operand.note}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {selectedSpan === null ? null : (
          <div className="w-80 shrink-0 border-border border-l max-lg:w-full max-lg:border-t max-lg:border-l-0">
            <SessionTraceInspector
              getComponentHref={getComponentHref}
              onFocusSubtree={(span) =>
                setRouteState({
                  ...routeState,
                  focusId: span.invocation.externalInvocationId,
                  windowFromMs: null,
                  windowToMs: null,
                })
              }
              span={selectedSpan}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function SessionTraceNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 py-8 text-center text-muted-foreground text-sm">
      {children}
    </p>
  );
}

function toggleKind(
  activeKinds: readonly AgentComponentInvocationKind[],
  kind: AgentComponentInvocationKind
): readonly AgentComponentInvocationKind[] {
  const next = activeKinds.includes(kind)
    ? activeKinds.filter((candidate) => candidate !== kind)
    : [...activeKinds, kind];
  return next.length === 0 ? activeKinds : next;
}

export function applyLenses(
  spans: readonly SessionTraceSpan[],
  lens: {
    activeKinds: readonly AgentComponentInvocationKind[];
    errorsOnly: boolean;
  }
): readonly SessionTraceSpan[] {
  const byKind = spans.filter((span) =>
    lens.activeKinds.includes(span.invocation.kind)
  );
  if (!lens.errorsOnly) {
    return byKind;
  }
  const byId = new Map<string, SessionTraceSpan>();
  for (const span of spans) {
    byId.set(span.invocation.externalInvocationId, span);
  }
  const keep = new Set<string>();
  for (const span of spans) {
    if (span.invocation.succeeded !== false) {
      continue;
    }
    let cursor: SessionTraceSpan | undefined = span;
    while (cursor !== undefined) {
      const id = cursor.invocation.externalInvocationId;
      if (keep.has(id)) {
        break;
      }
      keep.add(id);
      const parentId: string | undefined =
        cursor.invocation.parentExternalInvocationId;
      cursor = parentId === undefined ? undefined : byId.get(parentId);
    }
  }
  return byKind.filter((span) =>
    keep.has(span.invocation.externalInvocationId)
  );
}
