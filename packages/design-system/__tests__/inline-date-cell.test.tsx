import { InlineScalarCell } from "@closedloop-ai/design-system/components/ui/inline-scalar-cell";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("InlineScalarCell (date)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-17T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("delegates to the date picker instead of a native date input", () => {
    const { container } = render(
      <InlineScalarCell
        label="Due date"
        onCommit={vi.fn()}
        type="date"
        value="2026-08-17"
      />
    );

    expect(container.querySelector('input[type="date"]')).toBeNull();
    const trigger = screen.getByRole("button", {
      name: "Due date: Aug 17, 2026",
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("does not commit when the picker is dismissed instead of used", async () => {
    const onCommit = vi.fn();
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        type="date"
        value="2026-08-17"
      />
    );

    const trigger = screen.getByRole("button", {
      name: "Due date: Aug 17, 2026",
    });
    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );

    expect(onCommit).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    ).toBeInTheDocument();
  });

  it("commits the day the user picked, as a local ISO date", async () => {
    const onCommit = vi.fn();
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));

    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    expect(onCommit).toHaveBeenCalledWith("2026-08-20");
  });

  it("clears the date when the day already selected is clicked again", async () => {
    const onCommit = vi.fn();
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "17"));

    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    expect(onCommit).toHaveBeenCalledWith("");
    expect(
      await screen.findByRole("button", { name: "Set Due date" })
    ).toBeInTheDocument();
  });

  it("PRD-722 DT-072 restores confirmation after a compatibility-mode rejection", async () => {
    const onCommit = vi.fn(() => Promise.reject(new Error("nope")));
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
      ).toBeInTheDocument()
    );
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("2026-08-20");
    expect(
      screen.queryByRole("button", { name: "Due date: Aug 20, 2026" })
    ).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    ).not.toHaveAttribute("aria-invalid");
  });

  it("keeps and marks the rejected day for correction", async () => {
    const onCommit = vi.fn(() => Promise.reject(new Error("nope")));
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        retainRejectedDraft
        saveErrorMessage="Save failed"
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Due date: Aug 20, 2026" })
      ).toBeInTheDocument()
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Save failed");
  });

  it("PRD-722 DT-055 retries the same rejected day instead of toggling it clear", async () => {
    const onCommit = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("nope"))
      .mockResolvedValueOnce(undefined);
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        retainRejectedDraft
        saveErrorMessage="Save failed"
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));
    const failedTrigger = await screen.findByRole("button", {
      name: "Due date: Aug 20, 2026",
    });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));

    fireEvent.click(failedTrigger);
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));

    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
    expect(onCommit).toHaveBeenNthCalledWith(1, "2026-08-20");
    expect(onCommit).toHaveBeenNthCalledWith(2, "2026-08-20");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Due date: Aug 20, 2026" })
    ).toBeInTheDocument();
  });

  it("PRD-722 DT-055 restores the confirmed date when Escape cancels a rejected day", async () => {
    const onCommit = vi.fn(() => Promise.reject(new Error("nope")));
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        retainRejectedDraft
        saveErrorMessage="Save failed"
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));
    const failedTrigger = await screen.findByRole("button", {
      name: "Due date: Aug 20, 2026",
    });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(failedTrigger, { key: "Escape" });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    ).toBeInTheDocument();
  });

  it("restores the confirmed date instead of clearing it when its highlighted day is clicked after a refusal", async () => {
    const onCommit = vi.fn(() => Promise.reject(new Error("nope")));
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        retainRejectedDraft
        saveErrorMessage="Save failed"
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));
    const failedTrigger = await screen.findByRole("button", {
      name: "Due date: Aug 20, 2026",
    });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));

    fireEvent.click(failedTrigger);
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "17"));

    expect(onCommit).toHaveBeenCalledExactlyOnceWith("2026-08-20");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    ).toBeInTheDocument();
  });

  it("does not steal focus after an async date refusal when the user moved on", async () => {
    let rejectCommit: ((reason: unknown) => void) | undefined;
    const onCommit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectCommit = reject;
        })
    );
    render(
      <>
        <InlineScalarCell
          label="Due date"
          onCommit={onCommit}
          retainRejectedDraft
          saveErrorMessage="Save failed"
          type="date"
          value="2026-08-17"
        />
        <button type="button">Next</button>
      </>
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    fireEvent.click(dayCell(await screen.findByRole("dialog"), "20"));
    const next = screen.getByRole("button", { name: "Next" });
    act(() => next.focus());
    await act(async () => {
      rejectCommit?.(new Error("refused"));
      await Promise.resolve();
    });

    expect(next).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "Due date: Aug 20, 2026" })
    ).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Save failed");
  });

  it("names the empty cell by what activating it does, and reads it read-only", () => {
    const { rerender } = render(
      <InlineScalarCell
        label="Due date"
        onCommit={vi.fn()}
        type="date"
        value=""
      />
    );

    expect(
      screen.getByRole("button", { name: "Set Due date" })
    ).toBeInTheDocument();

    rerender(
      <InlineScalarCell
        label="Due date"
        onCommit={vi.fn()}
        readOnly
        type="date"
        value="2026-08-17"
      />
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Aug 17, 2026")).toBeInTheDocument();
  });
});

describe("InlineScalarCell (date) — the month the picker opens on", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on the month of its own value, not on today's month", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-05T12:00:00.000Z"));

    const onCommit = vi.fn();
    render(
      <InlineScalarCell
        label="Due date"
        onCommit={onCommit}
        type="date"
        value="2026-08-17"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Due date: Aug 17, 2026" })
    );
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("August 2026")).toBeInTheDocument();
    expect(within(dialog).queryByText("November 2026")).not.toBeInTheDocument();

    fireEvent.click(dayCell(dialog, "20"));

    await waitFor(() => expect(onCommit).toHaveBeenCalledWith("2026-08-20"));
  });
});

function dayCell(dialog: HTMLElement, dayOfMonth: string): HTMLElement {
  return within(dialog).getByText(dayOfMonth);
}
