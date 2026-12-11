import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TitleField } from "./use-inline-edit.test-support";

afterEach(cleanup);

describe("PRD-722 AC-5 DT-032 useInlineEdit across a host transition", () => {
  it("sends one mutation when Enter is followed by a blur", () => {
    const onSave = vi.fn(() => new Promise<void>(() => undefined));
    render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);

    expect(onSave).toHaveBeenCalledWith(
      "Plan v2",
      "Plan",
      expect.any(Function)
    );
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("commits the typed title when the host unmounts before any blur", () => {
    const onSave = vi.fn(() => Promise.resolve());
    const { unmount } = render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });

    expect(onSave).not.toHaveBeenCalled();

    unmount();

    expect(onSave).toHaveBeenCalledWith(
      "Plan v2",
      "Plan",
      expect.any(Function)
    );
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("leaves a cancelled edit uncommitted when the host unmounts", () => {
    const onSave = vi.fn(() => Promise.resolve());
    const { unmount } = render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    expect(input).toHaveValue("Plan v2");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("Plan");

    unmount();

    expect(onSave).not.toHaveBeenCalled();
  });

  it("does not let Escape write an older title back over one saved in flight", async () => {
    const save = deferredSave();
    const { unmount } = render(<TitleField onSave={save.onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "Plan v3" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(input).toHaveValue("Plan v2");

    await act(() => save.settle());
    unmount();

    expect(save.onSave).toHaveBeenCalledTimes(1);
    expect(save.onSave).toHaveBeenCalledWith(
      "Plan v2",
      "Plan",
      expect.any(Function)
    );
  });

  it("PRD-722 DT-033 keeps empty validation beside the focused draft without writing", async () => {
    const save = deferredSave();
    const { unmount } = render(<TitleField onSave={save.onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);

    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    const messageId = input.getAttribute("aria-describedby");
    if (!messageId) {
      throw new Error("Validated title input has no described-by message");
    }
    expect(document.getElementById(messageId)).toHaveTextContent(
      "Title cannot be empty"
    );
    expect(document.getElementById(messageId)).toHaveAttribute("role", "alert");

    await act(() => save.settle());
    unmount();

    expect(save.onSave).toHaveBeenCalledTimes(1);
    expect(save.onSave).toHaveBeenCalledWith(
      "Plan v2",
      "Plan",
      expect.any(Function)
    );
  });

  it("PRD-722 DT-033 DT-034 keeps and marks a refused draft for correction and retry", async () => {
    const onSave = vi
      .fn<
        (
          trimmedValue: string,
          expectedValue: string | undefined
        ) => Promise<unknown>
      >()
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValue(undefined);
    render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(input).toHaveValue("Plan v2");
      expect(input).toHaveFocus();
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("alert")).toHaveTextContent(
        INLINE_EDIT_SAVE_ERROR_MESSAGE
      );
    });

    fireEvent.blur(input);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith(
      "Plan v2",
      "Plan",
      expect.any(Function)
    );
  });

  it("does not steal focus when a refusal settles after the user moves on", async () => {
    let rejectSave: (reason: unknown) => void = () => undefined;
    const pending = new Promise<void>((_resolve, reject) => {
      rejectSave = reject;
    });
    const onSave = vi.fn<
      (
        next: string,
        expected: string | undefined,
        recoverableErrorOwner?: () => boolean
      ) => Promise<void>
    >(() => pending);
    render(
      <>
        <TitleField onSave={onSave} />
        <input aria-label="Next field" />
      </>
    );

    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Plan v2" } });
    fireEvent.blur(title);
    const next = screen.getByRole("textbox", { name: "Next field" });
    next.focus();

    rejectSave(new Error("refused"));
    await act(async () => pending.catch(() => undefined));

    expect(next).toHaveFocus();
    expect(title).not.toHaveFocus();
    expect(title).toHaveValue("Plan v2");
    expect(title).toHaveAttribute("aria-invalid", "true");
  });

  it("does not steal focus when blur validation follows a move to another control", () => {
    const onSave = vi.fn(() => Promise.resolve());
    render(
      <>
        <TitleField onSave={onSave} />
        <button type="button">Next</button>
      </>
    );
    const title = screen.getByRole("textbox", { name: "Title" });
    const next = screen.getByRole("button", { name: "Next" });

    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: "" } });
    fireEvent.blur(title, { relatedTarget: next });
    act(() => next.focus());

    expect(next).toHaveFocus();
    expect(title).not.toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Title cannot be empty"
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it("PRD-722 DT-062 clears a retained error when the draft returns to confirmation", async () => {
    const onSave = vi.fn(() => Promise.reject(new Error("refused")));
    render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    input.blur();
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
    expect(input).toHaveAccessibleDescription(INLINE_EDIT_SAVE_ERROR_MESSAGE);

    fireEvent.change(input, { target: { value: "Plan" } });
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).toBeNull();
    input.blur();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("Plan");
  });

  it("PRD-722 DT-035 keeps a newer refused title failed after an older acceptance", async () => {
    const settlers: {
      reject: (reason: unknown) => void;
      resolve: () => void;
    }[] = [];
    const onSave = vi.fn<
      (trimmedValue: string, expectedValue: string | undefined) => Promise<void>
    >(
      () =>
        new Promise<void>((resolve, reject) => {
          settlers.push({ reject, resolve });
        })
    );
    render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "Plan v3" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const [older, newer] = onSave.mock.results.map((entry) => entry.value);

    settlers[1].reject(new Error("newer refused"));
    await act(async () => newer.catch(() => undefined));
    settlers[0].resolve();
    await act(async () => older);

    expect(input).toHaveValue("Plan v3");
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(
      INLINE_EDIT_SAVE_ERROR_MESSAGE
    );
  });

  it("re-sends on teardown the typing a refused save kept", async () => {
    const onSave = vi
      .fn<
        (
          trimmedValue: string,
          expectedValue: string | undefined
        ) => Promise<unknown>
      >()
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValue(undefined);
    const { unmount } = render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.blur(input);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(input).toHaveValue("Plan v2");

    unmount();

    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenLastCalledWith(
      "Plan v2",
      "Plan",
      expect.any(Function)
    );
  });

  it("commits a retained entity-A draft through A before the mounted host moves to B", async () => {
    const saveA = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValueOnce(undefined);
    const saveB = vi.fn(() => Promise.resolve());
    const { rerender } = render(
      <TitleField initialTitle="Entity A" onSave={saveA} scopeKey="entity-a" />
    );

    const input = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(input, { target: { value: "Rejected A draft" } });
    fireEvent.blur(input);
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));

    rerender(
      <TitleField initialTitle="Entity B" onSave={saveB} scopeKey="entity-b" />
    );

    await waitFor(() => expect(input).toHaveValue("Entity B"));
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(input);
    expect(saveB).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "Entity B revised" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(saveB).toHaveBeenCalledExactlyOnceWith(
      "Entity B revised",
      "Entity B",
      expect.any(Function)
    );
    expect(saveA).toHaveBeenCalledTimes(2);
    expect(saveA).toHaveBeenLastCalledWith("Rejected A draft", "Entity A");
  });

  it("commits dirty entity-A typing through A before a no-blur switch to B", () => {
    const saveA = vi.fn(() => Promise.resolve());
    const saveB = vi.fn(() => Promise.resolve());
    const { rerender } = render(
      <TitleField initialTitle="Entity A" onSave={saveA} scopeKey="entity-a" />
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Entity A revised" },
    });
    rerender(
      <TitleField initialTitle="Entity B" onSave={saveB} scopeKey="entity-b" />
    );

    expect(saveA).toHaveBeenCalledExactlyOnceWith(
      "Entity A revised",
      "Entity A"
    );
    expect(saveB).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
      "Entity B"
    );
  });

  it("hands a dirty host's unmount save an owner probe that reports no feedback owner", () => {
    const onSave = vi.fn<
      (
        value: string,
        expected: string | undefined,
        owner?: () => boolean
      ) => Promise<void>
    >(() => Promise.reject(new Error("refused")));
    const { unmount } = render(<TitleField onSave={onSave} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Plan v2" },
    });
    unmount();

    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      "Plan v2",
      "Plan",
      expect.any(Function)
    );
    const owner = onSave.mock.calls[0][2];
    expect(owner?.()).toBe(false);
  });

  it("releases a live attempt's adjacent-feedback ownership on unmount", async () => {
    let rejectSave: (reason: unknown) => void = () => undefined;
    const pending = new Promise<void>((_resolve, reject) => {
      rejectSave = reject;
    });
    const onSave = vi.fn<
      (
        next: string,
        expected: string | undefined,
        recoverableErrorOwner?: () => boolean
      ) => Promise<void>
    >(() => pending);
    const { unmount } = render(<TitleField onSave={onSave} />);
    const input = screen.getByRole("textbox", { name: "Title" });

    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const recoverableErrorOwner = onSave.mock.calls[0]?.[2];
    expect(recoverableErrorOwner?.()).toBe(true);

    unmount();
    expect(recoverableErrorOwner?.()).toBe(false);
    rejectSave(new Error("late refusal"));
    await act(async () => pending.catch(() => undefined));
  });

  it("PRD-722 DT-054 ignores an entity-A rejection that settles after entity B mounts", async () => {
    let rejectA: (reason: unknown) => void = () => undefined;
    const pendingA = new Promise<void>((_resolve, reject) => {
      rejectA = reject;
    });
    const saveA = vi.fn(() => pendingA);
    const saveB = vi.fn(() => Promise.resolve());
    const { rerender } = render(
      <TitleField initialTitle="Entity A" onSave={saveA} scopeKey="entity-a" />
    );

    const input = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(input, { target: { value: "Pending A draft" } });
    fireEvent.keyDown(input, { key: "Enter" });
    rerender(
      <TitleField initialTitle="Entity B" onSave={saveB} scopeKey="entity-b" />
    );
    await waitFor(() => expect(input).toHaveValue("Entity B"));

    rejectA(new Error("late A rejection"));
    await act(async () => pendingA.catch(() => undefined));

    expect(input).toHaveValue("Entity B");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(input, { target: { value: "Entity B revised" } });
    fireEvent.blur(input);
    expect(saveB).toHaveBeenCalledExactlyOnceWith(
      "Entity B revised",
      "Entity B",
      expect.any(Function)
    );
  });

  it("force-resets scope B when its value equals scope A's pending draft", async () => {
    let rejectA: (reason: unknown) => void = () => undefined;
    const pendingA = new Promise<void>((_resolve, reject) => {
      rejectA = reject;
    });
    const saveA = vi.fn(() => pendingA);
    const saveB = vi.fn(() => Promise.resolve());
    const { rerender } = render(
      <TitleField initialTitle="Entity A" onSave={saveA} scopeKey="entity-a" />
    );
    const input = screen.getByRole("textbox", { name: "Title" });

    fireEvent.change(input, { target: { value: "Shared value" } });
    fireEvent.keyDown(input, { key: "Enter" });
    rerender(
      <TitleField
        initialTitle="Shared value"
        onSave={saveB}
        scopeKey="entity-b"
      />
    );
    await waitFor(() => expect(input).toHaveValue("Shared value"));

    rejectA(new Error("late A rejection"));
    await act(async () => pendingA.catch(() => undefined));

    fireEvent.change(input, { target: { value: "Entity B revised" } });
    fireEvent.blur(input);
    expect(saveB).toHaveBeenCalledExactlyOnceWith(
      "Entity B revised",
      "Shared value",
      expect.any(Function)
    );
  });

  it("treats a title it was handed untrimmed as untouched, not as an edit", () => {
    const onSave = vi.fn(() => Promise.resolve());
    const { unmount } = render(
      <TitleField initialTitle="Plan " onSave={onSave} />
    );

    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    unmount();

    expect(onSave).not.toHaveBeenCalled();
  });

  it("still commits an edit to a title it was handed untrimmed", () => {
    const onSave = vi.fn(() => Promise.resolve());
    const { unmount } = render(
      <TitleField initialTitle="Plan " onSave={onSave} />
    );

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });

    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    unmount();

    expect(onSave).toHaveBeenCalledWith(
      "Plan v2",
      "Plan ",
      expect.any(Function)
    );
  });

  it("goes quiet after typing that the blur path declines to save", () => {
    const onSave = vi.fn(() => Promise.resolve());
    render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan " } });
    fireEvent.blur(input);

    expect(onSave).not.toHaveBeenCalled();
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });

  it("does not commit an edit a dismissing host cancelled in the same batch", () => {
    const onSave = vi.fn(() => Promise.resolve());
    render(<DismissOnEscape onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("does not warn about a refresh once the edit has been committed", async () => {
    const onSave = vi.fn(() => Promise.resolve());
    render(<TitleField onSave={onSave} />);

    const input = screen.getByRole("textbox", { name: "Title" });
    input.focus();
    fireEvent.change(input, { target: { value: "Plan v2" } });

    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    fireEvent.blur(input);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    await waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false)
    );
  });
});

function deferredSave() {
  let resolve: () => void = () => undefined;
  const settled = new Promise<void>((settle) => {
    resolve = settle;
  });
  return {
    onSave: vi.fn(() => settled),
    settle: () => {
      resolve();
      return settled;
    },
  };
}

function dispatchBeforeUnload(): Event {
  const event = new Event("beforeunload", { cancelable: true });
  globalThis.window.dispatchEvent(event);
  return event;
}

function DismissOnEscape({
  onSave,
}: Readonly<{ onSave: (trimmedValue: string) => Promise<unknown> }>) {
  const [mounted, setMounted] = useState(true);
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: stands in for a dismissable layer; the real one is a Radix Dialog
    <div
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setMounted(false);
        }
      }}
      role="dialog"
    >
      {mounted ? <TitleField onSave={onSave} /> : null}
    </div>
  );
}
