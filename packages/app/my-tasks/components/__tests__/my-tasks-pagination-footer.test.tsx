import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MyTasksPaginationFooter } from "../my-tasks-pagination-footer";

const READOUT = "Showing 51-100 of 279 artifacts";

function renderFooter(disabled: boolean | undefined) {
  const onPageChange = vi.fn();
  render(
    <MyTasksPaginationFooter
      disabled={disabled}
      onPageChange={onPageChange}
      page={1}
      readout={READOUT}
      totalPages={6}
    />
  );
  return onPageChange;
}

describe("MyTasksPaginationFooter lock (ISS-13467 DT-25)", () => {
  it("renders the readout and turns the page when settled", () => {
    const onPageChange = renderFooter(undefined);

    expect(screen.getByText(READOUT)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Go to next page"));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("locks every control, withholds the readout and refuses clicks when disabled", () => {
    const onPageChange = renderFooter(true);

    const next = screen.getByLabelText("Go to next page");
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByLabelText("Go to previous page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByText(READOUT)).toHaveClass("invisible");
    fireEvent.click(next);
    expect(onPageChange).not.toHaveBeenCalled();
  });
});
