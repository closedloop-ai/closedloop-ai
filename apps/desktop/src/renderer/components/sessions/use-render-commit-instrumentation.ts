import { type ProfilerOnRenderCallback, useCallback, useRef } from "react";
import {
  RendererRenderCause,
  RendererRenderPhase,
  type RendererRenderView,
} from "../../../shared/render-commit-event";
import { useRenderCommitReporter } from "./render-commit-telemetry-context";

export type SessionsListCauseInputs = {
  loadedPages: number;
  search: string | undefined;
  statuses: readonly string[];
  repositories: readonly string[];
  sortKey: string | null;
  sortDir: string;
  dateRange: string;
  isBackgroundRefetch: boolean;
};

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function resolveSessionsListCause(
  prev: SessionsListCauseInputs,
  next: SessionsListCauseInputs
): RendererRenderCause | null {
  if (prev.search !== next.search) {
    return RendererRenderCause.Search;
  }
  if (
    !(
      arraysEqual(prev.statuses, next.statuses) &&
      arraysEqual(prev.repositories, next.repositories)
    )
  ) {
    return RendererRenderCause.Filter;
  }
  if (prev.sortKey !== next.sortKey || prev.sortDir !== next.sortDir) {
    return RendererRenderCause.Sort;
  }
  if (prev.dateRange !== next.dateRange) {
    return RendererRenderCause.DateRange;
  }
  if (prev.loadedPages > 0 && next.loadedPages > prev.loadedPages) {
    return RendererRenderCause.Paginate;
  }

  if (next.isBackgroundRefetch && !prev.isBackgroundRefetch) {
    return RendererRenderCause.Refresh;
  }
  return null;
}

export function resolveSessionsDetailCause(): RendererRenderCause | null {
  return null;
}

export function resolveBranchesListCause(): RendererRenderCause | null {
  return null;
}

function normalizeProfilerPhase(
  phase: "mount" | "update" | "nested-update"
): RendererRenderPhase {
  if (phase === "mount") {
    return RendererRenderPhase.Mount;
  }
  if (phase === "nested-update") {
    return RendererRenderPhase.NestedUpdate;
  }
  return RendererRenderPhase.Update;
}

export type UseRenderCommitInstrumentationArgs<TInputs> = {
  view: RendererRenderView;
  itemCount: number;
  causeInputs: TInputs;

  resolveCause: (prev: TInputs, next: TInputs) => RendererRenderCause | null;
};

export function useRenderCommitInstrumentation<TInputs>({
  view,
  itemCount,
  causeInputs,
  resolveCause,
}: UseRenderCommitInstrumentationArgs<TInputs>): ProfilerOnRenderCallback {
  const report = useRenderCommitReporter();

  const latestRef = useRef<{ itemCount: number; causeInputs: TInputs }>({
    itemCount,
    causeInputs,
  });
  latestRef.current = { itemCount, causeInputs };
  const viewRef = useRef(view);
  viewRef.current = view;
  const resolveCauseRef = useRef(resolveCause);
  resolveCauseRef.current = resolveCause;

  const committedInputsRef = useRef<TInputs | null>(null);

  return useCallback<ProfilerOnRenderCallback>(
    (_id, phase, actualDuration, baseDuration) => {
      const { itemCount: currentCount, causeInputs: currentInputs } =
        latestRef.current;
      const prevInputs = committedInputsRef.current;
      committedInputsRef.current = currentInputs;

      const cause =
        phase === "mount" || prevInputs === null
          ? RendererRenderCause.Mount
          : (resolveCauseRef.current(prevInputs, currentInputs) ??
            RendererRenderCause.Rerender);

      report({
        view: viewRef.current,
        phase: normalizeProfilerPhase(phase),
        cause,
        itemCount: currentCount,
        actualMs: actualDuration,
        baseMs: baseDuration,
      });
    },
    [report]
  );
}
