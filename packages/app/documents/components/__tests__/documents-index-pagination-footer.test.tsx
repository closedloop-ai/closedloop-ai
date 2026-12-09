import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DocumentsIndexPagination,
  DocumentsIndexPaginationFooter,
} from "../documents-index-pagination";

const READOUT = "26–50 of 137 documents";

function settledPagination(
  onPageChange: (page: number) => void
): DocumentsIndexPagination {
  return {
    page: 1,
    totalPages: 6,
    pageSize: 25,
    pageSizeOptions: [25, 50, 100],
    readout: READOUT,
    disabled: false,
    onPageChange,
    onPageSizeChange: vi.fn(),
  };
}

function finishPendingTurn() {
  act(() => {
    vi.advanceTimersToNextFrame();
  });
  act(() => {
    vi.runOnlyPendingTimers();
  });
}

describe("DocumentsIndexPaginationFooter", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the readout and pager from the descriptor", () => {
    const onPageChange = vi.fn();
    render(
      <DocumentsIndexPaginationFooter
        pagination={settledPagination(onPageChange)}
      />
    );

    expect(screen.getByText(READOUT)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Go to next page"));
    finishPendingTurn();
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("withholds the readout and pins the controls while the page is unsettled", () => {
    render(
      <DocumentsIndexPaginationFooter
        pagination={{
          page: 0,
          totalPages: 6,
          pageSize: 25,
          pageSizeOptions: [25, 50, 100],
          readout: null,
          disabled: true,
          onPageChange: vi.fn(),
          onPageSizeChange: vi.fn(),
        }}
      />
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Go to next page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("holds the last settled readout hidden while the next page is cold, through the shared footer (DT-32)", () => {
    const view = render(
      <DocumentsIndexPaginationFooter pagination={settledPagination(vi.fn())} />
    );
    const region = screen.getByRole("status");

    view.rerender(
      <DocumentsIndexPaginationFooter
        pagination={{
          ...settledPagination(vi.fn()),
          page: 2,
          readout: null,
          disabled: true,
        }}
      />
    );

    expect(screen.getByRole("status")).toBe(region);
    expect(screen.getByText(READOUT)).toHaveClass("invisible");
  });

  describe("AC-4 pending turn (DT-24)", () => {
    it("locks the strip and withholds the readout on the click, before the page is asked for", () => {
      const onPageChange = vi.fn();
      const preparePage = vi.fn();
      render(
        <DocumentsIndexPaginationFooter
          pagination={{ ...settledPagination(onPageChange), preparePage }}
        />
      );
      expect(screen.getByText(READOUT)).toBeInTheDocument();
      expect(screen.getByLabelText("Go to next page")).not.toHaveAttribute(
        "aria-disabled",
        "true"
      );

      fireEvent.click(screen.getByLabelText("Go to next page"));

      expect(onPageChange).not.toHaveBeenCalled();
      expect(preparePage).not.toHaveBeenCalled();
      expect(screen.getByText(READOUT)).toHaveClass("invisible");
      expect(screen.getByLabelText("Go to next page")).toHaveAttribute(
        "aria-disabled",
        "true"
      );
      expect(screen.getByLabelText("Go to previous page")).toHaveAttribute(
        "aria-disabled",
        "true"
      );

      act(() => {
        vi.advanceTimersToNextFrame();
      });
      expect(preparePage).toHaveBeenCalledExactlyOnceWith(2);
      expect(onPageChange).not.toHaveBeenCalled();

      act(() => {
        vi.runOnlyPendingTimers();
      });

      expect(onPageChange).toHaveBeenCalledTimes(1);
      expect(onPageChange).toHaveBeenCalledWith(2);
      expect(screen.getByText(READOUT)).not.toHaveClass("invisible");
    });

    it("refuses a second click while the turn is pending", () => {
      const onPageChange = vi.fn();
      render(
        <DocumentsIndexPaginationFooter
          pagination={settledPagination(onPageChange)}
        />
      );

      fireEvent.click(screen.getByLabelText("Go to next page"));
      fireEvent.click(screen.getByLabelText("Go to next page"));
      finishPendingTurn();

      expect(onPageChange).toHaveBeenCalledTimes(1);
      expect(onPageChange).toHaveBeenCalledWith(2);
    });

    it("asks for the page once when two turns are scheduled before the strip re-renders", () => {
      const onPageChange = vi.fn();
      render(
        <DocumentsIndexPaginationFooter
          pagination={settledPagination(onPageChange)}
        />
      );

      const next = screen.getByLabelText("Go to next page");
      act(() => {
        next.click();
        next.click();
      });
      finishPendingTurn();

      expect(onPageChange).toHaveBeenCalledTimes(1);
      expect(onPageChange).toHaveBeenCalledWith(2);
    });

    it("drops the pending turn when the strip unmounts before the frame", () => {
      const onPageChange = vi.fn();
      const { unmount } = render(
        <DocumentsIndexPaginationFooter
          pagination={settledPagination(onPageChange)}
        />
      );

      fireEvent.click(screen.getByLabelText("Go to next page"));
      unmount();
      finishPendingTurn();

      expect(onPageChange).not.toHaveBeenCalled();
    });

    it("releases the started read if the strip unmounts before the cursor moves", () => {
      const onPageChange = vi.fn();
      const releaseRead = vi.fn();
      const preparePage = vi.fn(() => releaseRead);
      const { unmount } = render(
        <DocumentsIndexPaginationFooter
          pagination={{ ...settledPagination(onPageChange), preparePage }}
        />
      );

      fireEvent.click(screen.getByLabelText("Go to next page"));
      act(() => {
        vi.advanceTimersToNextFrame();
      });
      expect(preparePage).toHaveBeenCalledExactlyOnceWith(2);
      expect(releaseRead).not.toHaveBeenCalled();
      unmount();
      act(() => {
        vi.runOnlyPendingTimers();
      });

      expect(releaseRead).toHaveBeenCalledTimes(1);
      expect(onPageChange).not.toHaveBeenCalled();
    });
  });
});
