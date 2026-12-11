"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { PROJECT_LOADING_LABEL } from "../lib/project-artifact-list-copy";

type ReportProjectLoading = (id: symbol, active: boolean) => void;

const ProjectLoadingAnnouncementContext =
  createContext<ReportProjectLoading | null>(null);

export function ProjectLoadingAnnouncer({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ReadonlySet<symbol>>(() => new Set());
  const report = useCallback<ReportProjectLoading>((id, on) => {
    setActive((previous) => {
      if (previous.has(id) === on) {
        return previous;
      }
      const next = new Set(previous);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);
  return (
    <ProjectLoadingAnnouncementContext.Provider value={report}>
      <span
        aria-live="polite"
        className="sr-only"
        data-project-loading-status=""
        role="status"
      >
        {active.size > 0 ? PROJECT_LOADING_LABEL : ""}
      </span>
      {children}
    </ProjectLoadingAnnouncementContext.Provider>
  );
}

export function useAnnounceProjectLoading(active: boolean): boolean {
  const report = useContext(ProjectLoadingAnnouncementContext);
  const idRef = useRef<symbol | null>(null);
  if (idRef.current === null) {
    idRef.current = Symbol("project-loading-phase");
  }
  useEffect(() => {
    const id = idRef.current;
    if (!(report && id)) {
      return;
    }
    report(id, active);
    return () => report(id, false);
  }, [report, active]);
  return report !== null;
}
