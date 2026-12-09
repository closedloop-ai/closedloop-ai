import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFoldWhenCrowded } from "../use-fold-when-crowded";

const ONE_LINE_WIDTH = 1200;

function stubWidths(available: number) {
  return vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      const width =
        this.style.width === "max-content" ? ONE_LINE_WIDTH : available;
      return DOMRect.fromRect({ height: 40, width });
    });
}

function Row({
  enabled = true,
  label = "Filters",
  tick = 0,
}: {
  enabled?: boolean;
  label?: string;
  tick?: number;
}) {
  const { folded, ref } = useFoldWhenCrowded<HTMLDivElement>(enabled);
  return (
    <div data-testid="row" data-tick={tick} ref={ref}>
      <span>{label}</span>
      <span>{folded ? "folded" : "expanded"}</span>
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useFoldWhenCrowded (ISS-14409)", () => {
  it("keeps the row expanded when its one-line width fits", () => {
    stubWidths(1400);
    render(<Row />);
    expect(screen.getByText("expanded")).toBeInTheDocument();
  });

  it("folds when the one-line width does not fit, and unfolds once a change lets it fit", async () => {
    stubWidths(1000);
    const { rerender } = render(<Row />);
    expect(screen.getByText("folded")).toBeInTheDocument();
    stubWidths(1300);
    rerender(<Row label="Filters 1" />);
    await waitFor(() =>
      expect(screen.getByText("expanded")).toBeInTheDocument()
    );
  });

  it("does not measure again on a re-render that changes neither content nor width", async () => {
    const measure = stubWidths(1400);
    const { rerender } = render(<Row tick={0} />);
    await waitFor(() =>
      expect(screen.getByText("expanded")).toBeInTheDocument()
    );
    const calls = measure.mock.calls.length;
    rerender(<Row tick={1} />);
    rerender(<Row tick={2} />);
    await Promise.resolve();
    expect(measure.mock.calls.length).toBe(calls);
  });

  it("leaves the inline width untouched after measuring", () => {
    stubWidths(1000);
    render(<Row />);
    expect(screen.getByTestId("row").style.width).toBe("");
  });

  it("keeps the expanded row when the container measures zero", () => {
    stubWidths(0);
    render(<Row />);
    expect(screen.getByText("expanded")).toBeInTheDocument();
  });

  it("never folds when disabled", () => {
    stubWidths(1000);
    render(<Row enabled={false} />);
    expect(screen.getByText("expanded")).toBeInTheDocument();
  });
});
