import {
  CountCell,
  compareCountValues,
  isCountCellEmpty,
} from "@closedloop-ai/design-system/components/ui/count-cell";
import { BLANK_INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@closedloop-ai/design-system/components/ui/inline-edit-failure-behavior";
import {
  BLANK_NUMERIC_INVALID_MESSAGE_ERROR,
  InlineScalarCell,
} from "@closedloop-ai/design-system/components/ui/inline-scalar-cell";
import {
  compareMonoIds,
  MonoIdCell,
} from "@closedloop-ai/design-system/components/ui/mono-id-cell";
import { INVALID_MESSAGE } from "@closedloop-ai/design-system/test/inline-scalar-cell-fixtures";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

describe("CountCell", () => {
  it("renders zero and unknown with the same glyph but never the same meaning", () => {
    render(
      <>
        <CountCell count={0} noun="comments" />
        <CountCell count={null} noun="reviews" />
      </>
    );

    expect(screen.getByText("No comments")).toBeInTheDocument();
    expect(screen.getByText("reviews unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No reviews")).not.toBeInTheDocument();
    expect(screen.queryByText("comments unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("renders a skeleton while the count is in flight, not a zero", () => {
    render(<CountCell count={null} loading noun="comments" />);

    expect(screen.getByText("Loading comments")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("No comments")).not.toBeInTheDocument();
    expect(screen.queryByText("comments unavailable")).not.toBeInTheDocument();
  });

  it("degrades a count that cannot be true to unknown instead of showing it", () => {
    render(
      <>
        <CountCell count={-3} noun="comments" />
        <CountCell count={Number.NaN} noun="reviews" />
      </>
    );

    expect(screen.getByText("comments unavailable")).toBeInTheDocument();
    expect(screen.getByText("reviews unavailable")).toBeInTheDocument();
    expect(screen.queryByText("-3")).not.toBeInTheDocument();
    expect(screen.queryByText("NaN")).not.toBeInTheDocument();
  });

  it("degrades a count that is not a whole cardinality to unknown", () => {
    render(
      <>
        <CountCell count={1.5} noun="comments" />
        <CountCell count={2 ** 53} noun="reviews" />
      </>
    );

    expect(screen.getByText("comments unavailable")).toBeInTheDocument();
    expect(screen.getByText("reviews unavailable")).toBeInTheDocument();
    expect(screen.queryByText("1.5")).not.toBeInTheDocument();
    expect(compareCountValues(1.5, 3)).toBeGreaterThan(0);
    expect(compareCountValues(3, 1.5)).toBeLessThan(0);
  });

  it("answers isCountCellEmpty with exactly what the cell renders", () => {
    const cases: { count: number | null; loading: boolean }[] = [
      { count: 0, loading: false },
      { count: null, loading: false },
      { count: 1.5, loading: false },
      { count: 12, loading: false },
      { count: 0, loading: true },
      { count: null, loading: true },
      { count: 12, loading: true },
    ];

    for (const { count, loading } of cases) {
      const { container, unmount } = render(
        <CountCell count={count} loading={loading} noun="comments" />
      );
      const rendersEmptyValue = container.textContent?.includes("—") ?? false;

      expect({
        count,
        loading,
        empty: isCountCellEmpty(count, loading),
      }).toEqual({ count, loading, empty: rendersEmptyValue });
      unmount();
    }
  });

  it("renders a plain, unbadged count with no control behind it", () => {
    const { container } = render(<CountCell count={12} noun="comments" />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(container.querySelector('[data-slot="chip"]')).toBeNull();
    expect(screen.getByText("12 comments")).toBeInTheDocument();
  });

  it("becomes a button only when a handler is supplied, and never for zero", () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <CountCell count={12} noun="comments" onSelect={onSelect} />
    );

    const button = screen.getByRole("button", { name: "12 comments" });
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledTimes(1);

    rerender(<CountCell count={0} noun="comments" onSelect={onSelect} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("No comments")).toBeInTheDocument();
  });

  it("keeps showing the skeleton while a stale count is still on the props", () => {
    render(<CountCell count={12} loading noun="comments" />);

    expect(screen.getByText("Loading comments")).toBeInTheDocument();
    expect(screen.queryByText("12")).not.toBeInTheDocument();
  });

  it("renders through the caller's link, and prefers it over a click handler", () => {
    const onSelect = vi.fn();
    render(
      <CountCell
        count={4}
        noun="linked sessions"
        onSelect={onSelect}
        renderLink={(content, accessibleName) => (
          <a aria-label={accessibleName} href="/branches/1/sessions">
            {content}
          </a>
        )}
      />
    );

    const link = screen.getByRole("link", { name: "4 linked sessions" });
    expect(link).toHaveAttribute("href", "/branches/1/sessions");
    expect(link).toHaveTextContent("4");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("right-aligns every state under a numeric column", () => {
    const { container } = render(
      <>
        <CountCell alignEnd count={12} noun="comments" />
        <CountCell alignEnd count={0} noun="comments" />
        <CountCell alignEnd count={null} loading noun="comments" />
      </>
    );

    const aligned = container.querySelectorAll(".ml-auto");
    expect(aligned).toHaveLength(3);
  });

  it("names one of a thing in the singular", () => {
    const noun = { one: "linked session", other: "linked sessions" };
    render(
      <>
        <CountCell count={1} noun={noun} />
        <CountCell count={2} noun={noun} />
      </>
    );

    expect(screen.getByText("1 linked session")).toBeInTheDocument();
    expect(screen.getByText("2 linked sessions")).toBeInTheDocument();
  });

  it("sorts unknown counts last in both directions", () => {
    const values: (number | null)[] = [3, null, 0, 10];

    expect([...values].sort((a, b) => compareCountValues(a, b))).toEqual([
      0,
      3,
      10,
      null,
    ]);
    expect(
      [...values].sort((a, b) => compareCountValues(a, b, "desc"))
    ).toEqual([10, 3, 0, null]);
  });
});

describe("InlineScalarCell", () => {
  it("PRD-722 DT-067 refuses retained failure with blank error copy", () => {
    expect(() =>
      render(
        <InlineScalarCell
          label="Estimate"
          onCommit={vi.fn()}
          retainRejectedDraft
          saveErrorMessage="   "
          value="7"
        />
      )
    ).toThrow(BLANK_INLINE_EDIT_SAVE_ERROR_MESSAGE);
  });

  it("does not commit the value Escape just reverted", () => {
    const onCommit = vi.fn();
    render(<InlineScalarCell label="Estimate" onCommit={onCommit} value="7" />);

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onCommit).not.toHaveBeenCalled();
    expect(input).toHaveValue("7");
  });

  it("commits exactly once on Enter", () => {
    const onCommit = vi.fn();
    render(<InlineScalarCellHarness initial="7" onCommit={onCommit} />);

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("9");
    expect(screen.getByRole("textbox", { name: "Estimate" })).toHaveValue("9");
  });

  it("does not commit when the value was only visited, not changed", () => {
    const onCommit = vi.fn();
    render(<InlineScalarCell label="Estimate" onCommit={onCommit} value="7" />);

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  it("edits a number as a numeric field", () => {
    const onCommit = vi.fn();
    render(
      <InlineScalarCell
        alignEnd
        invalidMessage={INVALID_MESSAGE}
        label="Estimate"
        onCommit={onCommit}
        type="number"
        value="7"
      />
    );

    const input = screen.getByRole("spinbutton", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith("9");
  });

  it("PRD-722 DT-033 DT-034 keeps and marks a rejected draft", async () => {
    const onCommit = vi
      .fn()
      .mockRejectedValue(new Error("the server refused it"));
    render(
      <InlineScalarCell
        label="Estimate"
        onCommit={onCommit}
        retainRejectedDraft
        saveErrorMessage="Save failed"
        value="7"
      />
    );

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    input.blur();

    await waitFor(() => expect(input).toHaveValue("9"));
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Save failed");
  });

  it("PRD-722 DT-062 clears a retained failure when the draft returns to confirmation", async () => {
    const onCommit = vi.fn(() => Promise.reject(new Error("refused")));
    render(
      <InlineScalarCell
        label="Estimate"
        onCommit={onCommit}
        retainRejectedDraft
        saveErrorMessage="Save failed"
        value="7"
      />
    );

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    input.blur();
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));

    fireEvent.change(input, { target: { value: "7" } });
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).toBeNull();
    input.blur();

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("7");
  });

  it("ignores a stale rejection once a newer commit has superseded it", async () => {
    const settlers: {
      reject: (reason: unknown) => void;
      resolve: () => void;
    }[] = [];
    const onCommit = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          settlers.push({ reject, resolve });
        })
    );
    render(<InlineScalarCell label="Estimate" onCommit={onCommit} value="7" />);

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: "11" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(2);

    const [first, second] = onCommit.mock.results.map(
      (entry) => entry.value as Promise<void>
    );
    settlers[1].resolve();
    await act(async () => {
      await second;
    });
    settlers[0].reject(new Error("the server refused it"));
    await act(async () => {
      await first.catch(() => undefined);
    });

    expect(input).toHaveValue("11");
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it("keeps the newest rejected draft while the ledger retains the confirmation", async () => {
    const settlers: { reject: (reason: unknown) => void }[] = [];
    const onCommit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          settlers.push({ reject });
        })
    );
    render(
      <InlineScalarCell
        label="Estimate"
        onCommit={onCommit}
        retainRejectedDraft
        saveErrorMessage="Save failed"
        value="7"
      />
    );

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: "11" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(2);

    const [first, second] = onCommit.mock.results.map(
      (entry) => entry.value as Promise<void>
    );
    settlers[1].reject(new Error("the server refused it"));
    await act(async () => {
      await second.catch(() => undefined);
    });
    settlers[0].reject(new Error("the server refused it"));
    await act(async () => {
      await first.catch(() => undefined);
    });

    expect(input).toHaveValue("11");
    expect(screen.getByRole("alert")).toHaveTextContent("Save failed");
  });

  it("lets an authoritative value outlive the commits it superseded", async () => {
    const settlers: { reject: (reason: unknown) => void }[] = [];
    const onCommit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          settlers.push({ reject });
        })
    );
    const { rerender } = render(
      <InlineScalarCell label="Estimate" onCommit={onCommit} value="7" />
    );

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: "11" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(2);

    rerender(
      <InlineScalarCell label="Estimate" onCommit={onCommit} value="12" />
    );
    expect(input).toHaveValue("12");

    const [first, second] = onCommit.mock.results.map(
      (entry) => entry.value as Promise<void>
    );
    settlers[1].reject(new Error("the server refused it"));
    await act(async () => {
      await second.catch(() => undefined);
    });
    expect(input).toHaveValue("12");

    settlers[0].reject(new Error("the server refused it"));
    await act(async () => {
      await first.catch(() => undefined);
    });
    expect(input).toHaveValue("12");
  });

  it("PRD-722 DT-057 rolls back a synchronous refusal without the retained-draft opt-in", () => {
    const onCommit = vi.fn(() => {
      throw new Error("the server refused it");
    });
    render(<InlineScalarCell label="Estimate" onCommit={onCommit} value="7" />);

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("7");
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("PRD-722 DT-057 rolls back a non-native thenable refusal without the retained-draft opt-in", async () => {
    const refusingThenable = {
      // biome-ignore lint/suspicious/noThenProperty: deliberate thenable under test
      then(_onFulfilled: unknown, onRejected: (reason: unknown) => void) {
        onRejected(new Error("the server refused it"));
      },
    };
    const onCommit = vi.fn(() => refusingThenable as unknown as Promise<never>);
    render(<InlineScalarCell label="Estimate" onCommit={onCommit} value="7" />);

    const input = screen.getByRole("textbox", { name: "Estimate" });
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(input).toHaveValue("7"));
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("never persists numeric input the browser could not parse", () => {
    const onCommit = vi.fn();
    render(
      <InlineScalarCell
        invalidMessage={INVALID_MESSAGE}
        label="Estimate"
        onCommit={onCommit}
        type="number"
        value="7"
      />
    );

    const input = screen.getByRole("spinbutton", { name: "Estimate" });
    Object.defineProperty(input, "validity", {
      configurable: true,
      value: { badInput: true },
    });
    input.focus();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  it("refuses a number cell whose invalidMessage is blank", () => {
    const reported = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const renderWithMessage = (invalidMessage: string) => () => {
      render(
        <InlineScalarCell
          invalidMessage={invalidMessage}
          label="Estimate"
          onCommit={vi.fn()}
          type="number"
          value="7"
        />
      );
    };

    try {
      expect(renderWithMessage("")).toThrow(
        BLANK_NUMERIC_INVALID_MESSAGE_ERROR
      );
      expect(renderWithMessage("   ")).toThrow(
        BLANK_NUMERIC_INVALID_MESSAGE_ERROR
      );
      expect(renderWithMessage(INVALID_MESSAGE)).not.toThrow();
    } finally {
      reported.mockRestore();
    }
  });

  it("offers an empty editable cell as an action, and a read-only one as text", () => {
    const { rerender } = render(
      <InlineScalarCell label="Estimate" onCommit={vi.fn()} value="" />
    );

    expect(
      screen.getByRole("button", { name: "Set Estimate" })
    ).toBeInTheDocument();

    rerender(
      <InlineScalarCell label="Estimate" onCommit={vi.fn()} readOnly value="" />
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    rerender(
      <InlineScalarCell
        label="Estimate"
        onCommit={vi.fn()}
        readOnly
        value="7"
      />
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
  });
});

describe("MonoIdCell", () => {
  it("orders versions by segment, not by stripped digits", () => {
    expect(compareMonoIds("v1.9", "v1.10")).toBeLessThan(0);
    expect(compareMonoIds("v1.10", "v2.0")).toBeLessThan(0);
    expect(
      ["v1.10", "v2.0", "v1.9", "v10.0"].sort((a, b) => compareMonoIds(a, b))
    ).toEqual(["v1.9", "v1.10", "v2.0", "v10.0"]);
  });

  it("keeps digit runs past MAX_SAFE_INTEGER distinct", () => {
    expect(
      compareMonoIds("build-9007199254740992", "build-9007199254740993")
    ).toBeLessThan(0);
    expect(
      compareMonoIds("build-9007199254740993", "build-9007199254740992")
    ).toBeGreaterThan(0);
    expect(
      ["build-9007199254740993", "build-9007199254740992"].sort((a, b) =>
        compareMonoIds(a, b)
      )
    ).toEqual(["build-9007199254740992", "build-9007199254740993"]);
  });

  it("returns a usable ordering for a digit run that overflows to Infinity", () => {
    const shorter = `v${"1".repeat(400)}`;
    const longer = `v${"1".repeat(401)}`;

    const result = compareMonoIds(shorter, longer);
    expect(Number.isNaN(result)).toBe(false);
    expect(result).toBeLessThan(0);
    expect(compareMonoIds(longer, shorter)).toBeGreaterThan(0);
  });

  it("orders ordinary short numeric identifiers by value, not by digit count", () => {
    expect(compareMonoIds("build-9", "build-10")).toBeLessThan(0);
    expect(compareMonoIds("build-007", "build-7")).toBe(0);
    expect(compareMonoIds("build-0", "build-1")).toBeLessThan(0);
    expect(
      ["build-10", "build-2", "build-1", "build-20"].sort((a, b) =>
        compareMonoIds(a, b)
      )
    ).toEqual(["build-1", "build-2", "build-10", "build-20"]);
  });

  it("sorts missing identifiers last in both directions", () => {
    const values: (string | null)[] = ["v1.9", null, "v1.10"];

    expect([...values].sort((a, b) => compareMonoIds(a, b))).toEqual([
      "v1.9",
      "v1.10",
      null,
    ]);
    expect([...values].sort((a, b) => compareMonoIds(a, b, "desc"))).toEqual([
      "v1.10",
      "v1.9",
      null,
    ]);
  });

  it("announces the identifier with its kind and stays non-interactive", () => {
    render(<MonoIdCell label="Version" value="v1.10" />);

    expect(screen.getByText("Version v1.10")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("becomes a working button only when a handler is supplied", () => {
    const onSelect = vi.fn();
    render(<MonoIdCell label="Version" onSelect={onSelect} value="v1.10" />);

    const button = screen.getByRole("button", { name: "Version v1.10" });
    fireEvent.click(button);

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(button).toHaveTextContent("v1.10");
  });

  it("renders the shared empty value when there is no identifier", () => {
    render(<MonoIdCell label="Version" value={null} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByTitle("No Version")).toHaveTextContent("—");
  });
});

function InlineScalarCellHarness({
  initial,
  onCommit,
}: Readonly<{ initial: string; onCommit: (next: string) => void }>) {
  const [value, setValue] = useState(initial);
  return (
    <InlineScalarCell
      label="Estimate"
      onCommit={(next) => {
        onCommit(next);
        setValue(next);
      }}
      value={value}
    />
  );
}
