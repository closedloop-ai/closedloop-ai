import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PROJECT_LOADING_LABEL } from "../../lib/project-artifact-list-copy";
import { ProjectArtifactsLoading } from "../project-artifacts-loading";
import {
  ProjectLoadingAnnouncer,
  useAnnounceProjectLoading,
} from "../project-loading-announcement";

const Phase = {
  Page: "page",
  List: "list",
  SessionFilter: "session-filter",
  Settled: "settled",
} as const;
type Phase = (typeof Phase)[keyof typeof Phase];

function LoadingPhase() {
  const pageAnnounces = useAnnounceProjectLoading(true);
  return <ProjectArtifactsLoading announce={!pageAnnounces} />;
}

function Page({ phase }: { phase: Phase }) {
  return (
    <ProjectLoadingAnnouncer>
      {phase === Phase.Page ? <LoadingPhase key={Phase.Page} /> : null}
      {phase === Phase.List ? <LoadingPhase key={Phase.List} /> : null}
      {phase === Phase.SessionFilter ? (
        <LoadingPhase key={Phase.SessionFilter} />
      ) : null}
    </ProjectLoadingAnnouncer>
  );
}

describe("Project Detail's one loading announcement (ISS-14605)", () => {
  it("says Loading project from one persistent status through every phase", () => {
    const { rerender } = render(<Page phase={Phase.Page} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(PROJECT_LOADING_LABEL);
    expect(status).toHaveAttribute("aria-live", "polite");

    for (const phase of [Phase.List, Phase.SessionFilter]) {
      rerender(<Page phase={phase} />);
      const statuses = screen.getAllByRole("status");
      expect(statuses).toEqual([status]);
      expect(status).toHaveTextContent(PROJECT_LOADING_LABEL);
      expect(status.closest("[aria-busy]")).toBeNull();
    }

    rerender(<Page phase={Phase.Settled} />);
    expect(screen.getAllByRole("status")).toEqual([status]);
    expect(status).toBeEmptyDOMElement();
  });

  it("keeps the rows announcing themselves outside Project Detail", () => {
    render(<LoadingPhase />);
    expect(screen.getByRole("status")).toHaveTextContent(PROJECT_LOADING_LABEL);
  });
});
