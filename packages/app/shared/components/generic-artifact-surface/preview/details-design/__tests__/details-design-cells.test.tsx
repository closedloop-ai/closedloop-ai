import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard } from "../../../../../lib/clipboard-utils";
import {
  CopyCell,
  copyValue,
  PartialValueCell,
  PillsCell,
  personValue,
} from "../details-design-cells";

vi.mock("../../../../../lib/clipboard-utils", () => ({
  copyToClipboard: vi.fn(),
}));

const copyMock = vi.mocked(copyToClipboard);

beforeEach(() => {
  copyMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("PillsCell", () => {
  it("names a single hidden pill in the singular and expands to Show less", () => {
    render(
      <PillsCell
        items={[
          { href: null, label: "one" },
          { href: "https://example.com/two", label: "two" },
        ]}
        visible={1}
      />
    );
    expect(screen.queryByText("two")).toBeNull();
    const more = screen.getByRole("button", {
      name: "Show 1 more linked artifact",
    });
    expect(more.textContent).toBe("+1");
    fireEvent.click(more);
    const link = screen.getByRole("link", { name: "two" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });

  it("names several hidden pills in the plural and opens in-app links in place", () => {
    render(
      <PillsCell
        items={[
          { href: "/a", label: "a" },
          { href: "/b", label: "b" },
          { href: "/c", label: "c" },
        ]}
        visible={1}
      />
    );
    expect(
      screen.getByRole("button", { name: "Show 2 more linked artifacts" })
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "a" }).hasAttribute("target")).toBe(
      false
    );
  });
});

function settleClipboard() {
  return act(() => Promise.resolve());
}

describe("CopyCell", () => {
  it("claims Copied only after a real clipboard write, then resets", async () => {
    vi.useFakeTimers();
    copyMock.mockResolvedValue(true);
    render(<CopyCell ariaLabel="Copy session id" text="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy session id" }));
    await settleClipboard();
    expect(copyMock).toHaveBeenCalledWith("abc");
    expect(
      screen.getByRole("button", { name: "Copied session id" })
    ).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(
      screen.getByRole("button", { name: "Copy session id" })
    ).toBeTruthy();
  });

  it("keeps the copy name when the clipboard write fails", async () => {
    copyMock.mockResolvedValue(false);
    render(<CopyCell ariaLabel="Copy session id" text="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy session id" }));
    await settleClipboard();
    expect(copyMock).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Copy session id" })
    ).toBeTruthy();
  });

  it("suffixes copied to a label that does not start with Copy", async () => {
    copyMock.mockResolvedValue(true);
    render(<CopyCell ariaLabel="Head SHA" text="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Head SHA" }));
    await settleClipboard();
    expect(
      screen.getByRole("button", { name: "Head SHA copied" })
    ).toBeTruthy();
  });
});

describe("value builders", () => {
  it("draws an absent person as empty text and a present one as a person", () => {
    expect(personValue(null)).toEqual({ kind: "text", text: "" });
    expect(
      personValue({
        avatarUrl: null,
        email: "a@b.c",
        firstName: "Ada",
        id: "u1",
        lastName: "Lovelace",
      })
    ).toEqual({
      avatarUrl: undefined,
      choices: [],
      kind: "person",
      name: "Ada Lovelace",
    });
  });

  it("marks a missing copy value empty and renders it with an empty text", () => {
    const value = copyValue("Session ID", null);
    if (value.kind !== "custom") {
      throw new Error("expected a custom value");
    }
    expect(value.empty).toBe(true);
    render(value.render());
    expect(
      screen.getByRole("button", { name: "Copy session id" })
    ).toBeTruthy();
    expect(screen.getByTitle("").textContent).toBe("");
  });
});

describe("PartialValueCell", () => {
  it("marks the value with an asterisk and uses mono only when asked", () => {
    const { rerender } = render(
      <PartialValueCell
        disclosure="Some sources missing"
        mono
        row={{ label: "Cost" }}
        text="$4"
      />
    );
    expect(screen.getByTitle("$4").textContent).toBe("$4*");
    expect(screen.getByTitle("$4").className).toContain("font-mono");
    expect(screen.getByRole("button", { name: "About Cost" })).toBeTruthy();
    rerender(
      <PartialValueCell
        disclosure="Some sources missing"
        row={{ label: "Cost" }}
        text="$4"
      />
    );
    expect(screen.getByTitle("$4").className).not.toContain("font-mono");
  });
});
