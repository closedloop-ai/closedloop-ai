import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  mocks,
  projectPage,
  renderPage,
  setLoaded,
  setTab,
} from "./project-detail-page-test-fixtures";

describe("ProjectDetailPage integrated loading", () => {
  it("keeps focus on the selected tab as project and artifact reads settle", () => {
    mocks.project = { data: undefined, isLoading: true, error: null };
    mocks.tabReady = false;
    const { rerender } = renderPage();
    const selected = screen.getByRole("radio", { name: "All Artifacts" });
    act(() => selected.focus());
    expect(screen.getByTestId("project-page-loading")).toHaveAttribute(
      "aria-busy",
      "true"
    );
    expect(screen.getByRole("status").closest('[aria-busy="true"]')).toBeNull();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveAttribute(
      "data-project-loading-status"
    );
    setLoaded();
    mocks.hierarchy.isLoading = true;
    rerender(projectPage());
    expect(screen.queryByTestId("project-page-loading")).toBeNull();
    const settled = screen.getByRole("radio", { name: "All Artifacts" });
    expect(settled).toHaveFocus();
    expect(mocks.listProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ loading: true })
    );
    mocks.hierarchy.isLoading = false;
    rerender(projectPage());
    expect(mocks.listProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ loading: true })
    );
    expect(settled).toHaveFocus();
    mocks.tabReady = true;
    rerender(projectPage());
    expect(settled).toHaveFocus();
    expect(mocks.listProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ loading: false })
    );
  });

  it("keeps focus on the tabs when Overview hands them to the list toolbar", () => {
    setLoaded();
    setTab("overview");
    const { rerender } = renderPage();
    act(() => screen.getByRole("radio", { name: "Overview" }).focus());
    setTab("documents");
    rerender(projectPage());
    expect(screen.getByRole("radio", { name: "PRDs" })).toHaveFocus();
  });

  it("does not pull focus to the tabs when it was elsewhere", () => {
    setLoaded();
    setTab("overview");
    const { rerender } = renderPage();
    setTab("documents");
    rerender(projectPage());
    expect(screen.getByRole("radio", { name: "PRDs" })).not.toHaveFocus();
  });

  it("allows tab selection during the pending read", () => {
    mocks.team = { data: undefined, isLoading: true, error: null };
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Overview" }));
    expect(mocks.setActiveTab).toHaveBeenCalledWith("overview");
  });

  it("matches the overview body while its project is pending", () => {
    mocks.project = { data: undefined, isLoading: true, error: null };
    setTab("overview");
    renderPage();
    expect(screen.getByTestId("project-page-loading")).toHaveAttribute(
      "aria-busy",
      "true"
    );
    expect(screen.getByRole("radio", { name: "Overview" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(screen.queryByRole("button", { name: "Add issue" })).toBeNull();
  });

  it("keeps the shell-specific loading header mounted through settlement", () => {
    mocks.project = { data: undefined, isLoading: true, error: null };
    const renderHeader = () => (
      <header data-testid="shell-header">Roadmap</header>
    );
    const { rerender } = renderPage();
    rerender(
      projectPage({
        loadingHeader: (
          <header data-testid="shell-header">Loading project</header>
        ),
        renderHeader,
      })
    );
    const header = screen.getByTestId("shell-header");
    setLoaded();
    rerender(projectPage({ renderHeader }));
    expect(screen.getByTestId("shell-header")).toBe(header);
    expect(header).toHaveTextContent("Roadmap");
  });
});
