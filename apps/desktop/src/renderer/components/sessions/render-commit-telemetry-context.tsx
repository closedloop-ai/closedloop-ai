import { createContext, type ReactNode, useContext } from "react";
import type { RenderCommitEvent } from "../../../shared/render-commit-event";

export type RenderCommitReporter = (event: RenderCommitEvent) => void;

const noopRenderCommitReporter: RenderCommitReporter = () => {};

const RenderCommitTelemetryContext = createContext<RenderCommitReporter>(
  noopRenderCommitReporter
);

export function RenderCommitTelemetryProvider({
  reportRenderCommit,
  children,
}: {
  reportRenderCommit: RenderCommitReporter;
  children: ReactNode;
}) {
  return (
    <RenderCommitTelemetryContext.Provider value={reportRenderCommit}>
      {children}
    </RenderCommitTelemetryContext.Provider>
  );
}

export function useRenderCommitReporter(): RenderCommitReporter {
  return useContext(RenderCommitTelemetryContext);
}
