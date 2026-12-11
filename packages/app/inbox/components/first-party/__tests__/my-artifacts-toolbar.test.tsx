// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyArtifactsToolbar } from "../my-artifacts-toolbar";

afterEach(cleanup);

function facets(selected: string[], onToggle = vi.fn()) {
  return [
    {
      id: "status",
      label: "Status",
      options: [
        { value: "OPEN", label: "OPEN" },
        { value: "MERGED", label: "MERGED" },
      ],
      selectedValues: selected,
      onToggle,
    },
  ];
}

describe("MyArtifactsToolbar", () => {
  it("shows no chip and no clear-all until a value is applied", () => {
    render(
      <MyArtifactsToolbar
        clearAllLabel="Clear all"
        facets={facets([])}
        onClearAll={vi.fn()}
      />
    );

    expect(screen.queryByText("Clear all")).toBeNull();
    expect(screen.queryByLabelText("Remove MERGED filter")).toBeNull();
  });

  it("shows a chip per applied value, and removing one toggles that value off", async () => {
    const onToggle = vi.fn();
    render(
      <MyArtifactsToolbar
        clearAllLabel="Clear all"
        facets={facets(["OPEN", "MERGED"], onToggle)}
        onClearAll={vi.fn()}
      />
    );

    await userEvent.click(screen.getByLabelText("Remove MERGED filter"));

    expect(onToggle).toHaveBeenCalledWith("MERGED");
    expect(screen.getByLabelText("Remove OPEN filter")).toBeTruthy();
  });

  it("clears everything from the clear-all control", async () => {
    const onClearAll = vi.fn();
    render(
      <MyArtifactsToolbar
        clearAllLabel="Clear all"
        facets={facets(["OPEN"])}
        onClearAll={onClearAll}
      />
    );

    await userEvent.click(screen.getByText("Clear all"));

    expect(onClearAll).toHaveBeenCalledTimes(1);
  });
});
