import {
  CountCell,
  compareCountValues,
  isCountCellEmpty,
} from "@closedloop-ai/design-system/components/ui/count-cell";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

describe("CountCell", () => {
  it("renders a positive count through the shared grouping formatter", () => {
    render(<CountCell count={12_847} noun="tokens" />);

    expect(screen.getByText("12,847")).toBeInTheDocument();
    expect(screen.getByText("12,847 tokens")).toBeInTheDocument();
  });

  it("wraps a renderLink count in the interactive chip", () => {
    render(
      <CountCell
        count={4}
        noun="linked sessions"
        renderLink={(content, accessibleName) => (
          <a aria-label={accessibleName} href="/sessions">
            {content}
          </a>
        )}
      />
    );

    const link = screen.getByRole("link", { name: "4 linked sessions" });
    expect(link).toHaveAttribute("data-slot", "chip");
  });

  it("wraps an onSelect count in the interactive chip", () => {
    render(<CountCell count={4} noun="comments" onSelect={vi.fn()} />);

    const button = screen.getByRole("button", { name: "4 comments" });
    expect(button).toHaveAttribute("data-slot", "chip");
  });

  it("takes renderLink over onSelect, and never wires the click handler through", () => {
    const onSelect = vi.fn();
    render(
      <CountCell
        count={4}
        noun="linked sessions"
        onSelect={onSelect}
        renderLink={(content, accessibleName) => (
          <a aria-label={accessibleName} href="/sessions">
            {content}
          </a>
        )}
      />
    );

    fireEvent.click(screen.getByRole("link", { name: "4 linked sessions" }));

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("right-aligns the interactive branch too, not only the static ones", () => {
    const { container } = render(
      <CountCell alignEnd count={4} noun="comments" onSelect={vi.fn()} />
    );

    expect(container.querySelector(".ml-auto")).not.toBeNull();
  });

  it("never pluralizes a plain string noun, even at a count of one", () => {
    render(
      <>
        <CountCell count={1} noun="linked sessions" />
        <CountCell
          count={1}
          noun={{ one: "linked session", other: "linked sessions" }}
        />
      </>
    );

    expect(screen.getByText("1 linked sessions")).toBeInTheDocument();
    expect(screen.getByText("1 linked session")).toBeInTheDocument();
  });

  it("does not treat a still-loading count as empty", () => {
    expect(isCountCellEmpty(0, true)).toBe(false);
    expect(isCountCellEmpty(null, true)).toBe(false);
    expect(isCountCellEmpty(12, true)).toBe(false);
  });

  it("reverses ascending order for a descending sort", () => {
    expect(compareCountValues(3, 10, "desc")).toBeGreaterThan(0);
    expect(compareCountValues(10, 3, "desc")).toBeLessThan(0);
    expect(compareCountValues(3, 10)).toBeLessThan(0);
  });

  it("treats two unknown counts as equal", () => {
    expect(compareCountValues(null, null)).toBe(0);
    expect(compareCountValues(null, undefined)).toBe(0);
  });

  it("sorts an unknown count last without the direction flip that governs known values", () => {
    expect(compareCountValues(5, null)).toBeLessThan(0);
    expect(compareCountValues(5, null, "desc")).toBeLessThan(0);
    expect(compareCountValues(null, 5)).toBeGreaterThan(0);
    expect(compareCountValues(null, 5, "desc")).toBeGreaterThan(0);
  });
});
