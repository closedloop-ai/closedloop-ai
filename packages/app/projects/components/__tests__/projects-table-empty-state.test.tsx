import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectsTable } from "../projects-table";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

describe("ProjectsTable empty state", () => {
  it("speaks about the team when nothing is filtered", () => {
    render(<ProjectsTable rows={[]} />);

    expect(screen.getByText("No projects yet")).toBeTruthy();
  });

  it("speaks about the filters when the caller narrowed the rows", () => {
    render(<ProjectsTable filtersActive rows={[]} />);

    expect(screen.getByText("No projects match these filters")).toBeTruthy();
    expect(screen.queryByText("No projects yet")).toBeNull();
  });
});
