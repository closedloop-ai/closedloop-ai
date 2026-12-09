import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { noResultsTitle } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";
import {
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(() => {
  resetProjectArtifactListMocks();
  mocks.realView = true;
  localStorage.clear();
});

describe("AC-2: Project Details zero-row states (ISS-14150)", () => {
  it("AC-2: a failed read renders the load failure, and Try again retries", () => {
    const onRetry = vi.fn();
    const mounted = mountProjectArtifactList(
      "group=none",
      { ...tree, nodes: [] },
      "all",
      undefined,
      [],
      { failed: true, onRetry }
    );
    expect(screen.getByText("Couldn't load artifacts")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    mounted.unmount();
  });

  it("AC-2: a project with no artifacts renders the first-use state", () => {
    const mounted = mountProjectArtifactList("group=none", {
      ...tree,
      nodes: [],
    });
    expect(screen.getByText("No artifacts yet")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load artifacts")).toBeNull();
    mounted.unmount();
  });

  it("AC-2: a populated project renders rows, not an empty state", () => {
    const mounted = mountProjectArtifactList("group=none", tree);
    expect(screen.getAllByText("First").length).toBeGreaterThan(0);
    expect(screen.queryByText("No artifacts yet")).toBeNull();
    expect(screen.queryByText(noResultsTitle("artifacts"))).toBeNull();
    mounted.unmount();
  });
});
