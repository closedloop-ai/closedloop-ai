import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ArtifactListCountCard } from "../artifact-list-count-card";

describe("ArtifactListCountCard (DI-12)", () => {
  it("shows the count of artifacts in the view", () => {
    render(<ArtifactListCountCard label="Issues" value={8} />);
    expect(screen.getByText("Issues")).toBeInTheDocument();
    expect(screen.getByText("8")).toBeInTheDocument();
  });

  it("shows a zero only when the count is zero", () => {
    render(<ArtifactListCountCard label="Documents" value={0} />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("never shows a false zero while the count reads (PRD-798)", () => {
    const { container } = render(
      <ArtifactListCountCard label="Documents" loading value={0} />
    );
    expect(screen.getByText("Documents")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="skeleton"]')
    ).toBeInTheDocument();
  });
});
