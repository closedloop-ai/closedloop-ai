import {
  ToggleGroup,
  ToggleGroupItem,
} from "@closedloop-ai/design-system/components/ui/toggle-group";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

const METRICS = ["Cost", "Tokens", "Sessions"];

function MetricSwitcher() {
  const [value, setValue] = useState(METRICS[0]);
  return (
    <ToggleGroup
      aria-label="Metric"
      onValueChange={(next) => {
        if (next) {
          setValue(next);
        }
      }}
      type="single"
      value={value}
      variant="outline"
    >
      {METRICS.map((metric) => (
        <ToggleGroupItem key={metric} value={metric}>
          {metric}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

describe("ToggleGroup single-select semantics", () => {
  it("owns its radio children as a named radiogroup", () => {
    render(<MetricSwitcher />);

    expect(
      screen.getByRole("radiogroup", { name: "Metric" })
    ).toBeInTheDocument();
    expect(
      screen
        .getByRole("radiogroup", { name: "Metric" })
        .querySelectorAll('[role="radio"]')
    ).toHaveLength(METRICS.length);
  });

  it("does not present a single-select group as a plain group", () => {
    render(<MetricSwitcher />);

    expect(screen.queryByRole("group", { name: "Metric" })).toBeNull();
  });

  it("exposes the selected item through aria-checked", () => {
    render(<MetricSwitcher />);

    expect(
      screen
        .getAllByRole("radio")
        .filter((radio) => radio.getAttribute("aria-checked") === "true")
        .map((radio) => radio.textContent)
    ).toEqual([METRICS[0]]);
  });

  it("moves focus across the group with arrow keys, and wraps", async () => {
    render(<MetricSwitcher />);
    const radios = screen.getAllByRole("radio");

    act(() => radios[0].focus());
    fireEvent.keyDown(radios[0], { key: "ArrowRight" });
    await waitFor(() => expect(radios[1]).toHaveFocus());

    fireEvent.keyDown(radios[1], { key: "ArrowRight" });
    await waitFor(() => expect(radios[2]).toHaveFocus());

    fireEvent.keyDown(radios[2], { key: "ArrowRight" });
    await waitFor(() => expect(radios[0]).toHaveFocus());

    fireEvent.keyDown(radios[0], { key: "ArrowLeft" });
    await waitFor(() => expect(radios[2]).toHaveFocus());
  });

  it("is one tab stop, and tabbing in lands on the selected option", async () => {
    render(<MetricSwitcher />);
    const group = screen.getByRole("radiogroup", { name: "Metric" });
    const radios = screen.getAllByRole("radio");

    expect(group).toHaveAttribute("tabindex", "0");
    act(() => group.focus());

    await waitFor(() => expect(radios[0]).toHaveFocus());
    fireEvent.keyDown(radios[0], { key: "ArrowRight" });
    await waitFor(() =>
      expect(
        radios.filter((radio) => radio.getAttribute("tabindex") === "0")
      ).toEqual([radios[1]])
    );
  });
});

const FORMATS = ["Bold", "Italic"];

function FormatToggles() {
  return (
    <>
      <MetricSwitcher />
      <ToggleGroup
        aria-label="Format"
        defaultValue={[FORMATS[0]]}
        type="multiple"
        variant="outline"
      >
        {FORMATS.map((format) => (
          <ToggleGroupItem key={format} value={format}>
            {format}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  );
}

describe("ToggleGroup multi-select semantics", () => {
  it("stays a plain group while its single-select sibling is the radiogroup", () => {
    render(<FormatToggles />);

    expect(screen.getByRole("group", { name: "Format" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Format" })).toBeNull();
    expect(
      screen
        .getAllByRole("radiogroup")
        .map((group) => group.getAttribute("aria-label"))
    ).toEqual(["Metric"]);
  });

  it("presses its items instead of checking them", () => {
    render(<FormatToggles />);
    const group = screen.getByRole("group", { name: "Format" });

    expect(
      within(group)
        .getAllByRole("button")
        .map((item) => item.getAttribute("aria-pressed"))
    ).toEqual(["true", "false"]);
    expect(within(group).queryAllByRole("radio")).toHaveLength(0);
    expect(screen.getAllByRole("radio")).toHaveLength(METRICS.length);
  });
});
