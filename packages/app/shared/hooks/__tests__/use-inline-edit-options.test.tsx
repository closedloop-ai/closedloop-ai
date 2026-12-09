import { InlineEditErrorMessage } from "@repo/app/shared/components/inline-edit-error-message";
import {
  InlineEditErrorKind,
  useInlineEdit,
} from "@repo/app/shared/hooks/use-inline-edit";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const EMPTY_MESSAGE = "Value is required";
const LABEL = "Field";

type Save = (
  trimmedValue: string,
  expectedValue: string | undefined
) => Promise<unknown>;

function Field({
  allowEmpty,
  emptyErrorMessage,
  initialValue = "Plan",
  onChange,
  onSave,
  scopeKey = "scope-1",
}: Readonly<{
  allowEmpty?: boolean;
  emptyErrorMessage?: string;
  initialValue?: string;
  onChange?: (next: string) => void;
  onSave: Save;
  scopeKey?: string;
}>) {
  const edit = useInlineEdit<HTMLInputElement>({
    allowEmpty,
    emptyErrorMessage,
    initialValue,
    onChange,
    onSave,
    saveErrorMessage: INLINE_EDIT_SAVE_ERROR_MESSAGE,
    scopeKey,
  });
  return (
    <div>
      <input
        aria-describedby={edit.error ? edit.errorMessageId : undefined}
        aria-label={LABEL}
        data-confirmed={edit.value}
        data-error-kind={edit.error?.kind ?? "none"}
        data-pending={String(edit.isPending)}
        onBlur={(event) => edit.handleSave(event.relatedTarget)}
        onChange={(event) => edit.setInputValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            edit.handleSave();
          } else if (event.key === "Escape") {
            edit.handleCancel();
          }
        }}
        ref={edit.inputRef}
        value={edit.inputValue}
      />
      <InlineEditErrorMessage error={edit.error} id={edit.errorMessageId} />
    </div>
  );
}

function deferred() {
  let resolve: () => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function getInput(): HTMLInputElement {
  return screen.getByRole("textbox", { name: LABEL });
}

describe("useInlineEdit empty values", () => {
  it("saves an empty value when allowEmpty is set", () => {
    const onSave = vi.fn<Save>(() => new Promise(() => undefined));
    render(<Field allowEmpty onSave={onSave} />);

    fireEvent.change(getInput(), { target: { value: "   " } });
    fireEvent.blur(getInput());

    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      "",
      "Plan",
      expect.any(Function)
    );
    expect(getInput().dataset.errorKind).toBe("none");
  });

  it("refuses a blank value without an empty message: no write, no error, focus kept", () => {
    const onSave = vi.fn<Save>(() => Promise.resolve());
    render(<Field onSave={onSave} />);

    const input = getInput();
    input.focus();
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.blur(input);

    expect(onSave).not.toHaveBeenCalled();
    expect(input.dataset.errorKind).toBe("none");
    expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("reports an empty-value validation error and clears it on the next keystroke", () => {
    const onSave = vi.fn<Save>(() => Promise.resolve());
    render(<Field emptyErrorMessage={EMPTY_MESSAGE} onSave={onSave} />);

    const input = getInput();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSave).not.toHaveBeenCalled();
    expect(input.dataset.errorKind).toBe(InlineEditErrorKind.Validation);
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
    expect(input.getAttribute("aria-describedby")).toBeTruthy();

    fireEvent.change(input, { target: { value: "x" } });

    expect(input.dataset.errorKind).toBe("none");
    expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  });

  it("does not refocus a blank field when focus moved to another control", () => {
    render(
      <>
        <Field emptyErrorMessage={EMPTY_MESSAGE} onSave={vi.fn<Save>()} />
        <button type="button">Elsewhere</button>
      </>
    );

    const input = getInput();
    const other = screen.getByRole("button", { name: "Elsewhere" });
    input.focus();
    fireEvent.change(input, { target: { value: "" } });
    act(() => other.focus());
    fireEvent.blur(input, { relatedTarget: other });

    expect(document.activeElement).toBe(other);
    expect(input.dataset.errorKind).toBe(InlineEditErrorKind.Validation);
  });
});

describe("useInlineEdit settlement", () => {
  it("passes the trimmed value to onChange and the confirmed value once the save is accepted", async () => {
    const save = deferred();
    const onChange = vi.fn<(next: string) => void>();
    render(
      <Field onChange={onChange} onSave={vi.fn<Save>(() => save.promise)} />
    );

    fireEvent.change(getInput(), { target: { value: "  Roadmap  " } });
    fireEvent.keyDown(getInput(), { key: "Enter" });

    expect(getInput().dataset.pending).toBe("true");
    expect(onChange).not.toHaveBeenCalled();
    expect(getInput().dataset.confirmed).toBe("Plan");

    save.resolve();

    await waitFor(() => expect(getInput().dataset.pending).toBe("false"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("Roadmap");
    expect(getInput().dataset.confirmed).toBe("Roadmap");
    expect(getInput().dataset.errorKind).toBe("none");
  });

  it("surfaces the save error once, keeps the typing, and never calls onChange", async () => {
    const onChange = vi.fn<(next: string) => void>();
    render(
      <Field
        onChange={onChange}
        onSave={vi.fn<Save>(() => Promise.reject(new Error("refused")))}
      />
    );

    fireEvent.change(getInput(), { target: { value: "Roadmap" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });

    await waitFor(() =>
      expect(getInput().dataset.errorKind).toBe(InlineEditErrorKind.Save)
    );
    expect(screen.getByText(INLINE_EDIT_SAVE_ERROR_MESSAGE)).toBeTruthy();
    expect(getInput().value).toBe("Roadmap");
    expect(getInput().dataset.confirmed).toBe("Plan");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("raises no error for a refusal a newer save has superseded", async () => {
    const first = deferred();
    const second = deferred();
    const onSave = vi
      .fn<Save>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    render(<Field onSave={onSave} />);

    fireEvent.change(getInput(), { target: { value: "A" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });
    fireEvent.change(getInput(), { target: { value: "B" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });
    first.reject(new Error("refused"));

    await waitFor(() => expect(getInput().dataset.pending).toBe("false"));
    expect(getInput().dataset.errorKind).toBe("none");

    second.resolve();
    await waitFor(() => expect(getInput().dataset.confirmed).toBe("B"));
    expect(getInput().dataset.errorKind).toBe("none");
  });

  it("does not let an older acceptance overwrite a newer one that settled first", async () => {
    const first = deferred();
    const second = deferred();
    const onSave = vi
      .fn<Save>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const onChange = vi.fn<(next: string) => void>();
    render(<Field onChange={onChange} onSave={onSave} />);

    fireEvent.change(getInput(), { target: { value: "A" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });
    fireEvent.change(getInput(), { target: { value: "B" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });

    second.resolve();
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("B"));
    first.resolve();
    await waitFor(() => expect(getInput().dataset.pending).toBe("false"));

    expect(onChange.mock.calls).toEqual([["B"]]);
    expect(getInput().dataset.confirmed).toBe("B");
  });
});

describe("useInlineEdit scope switch with a save in flight", () => {
  it("sends the departing draft unguarded, since the ledger's value is still optimistic", () => {
    const saveA = vi.fn<Save>(() => new Promise(() => undefined));
    const saveB = vi.fn<Save>(() => Promise.resolve());
    const { rerender } = render(
      <Field initialValue="Plan A" onSave={saveA} scopeKey="a" />
    );

    fireEvent.change(getInput(), { target: { value: "First" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });
    fireEvent.change(getInput(), { target: { value: "Second" } });
    rerender(<Field initialValue="Plan B" onSave={saveB} scopeKey="b" />);

    expect(saveA.mock.calls).toEqual([
      ["First", "Plan A", expect.any(Function)],
      ["Second", undefined],
    ]);
    expect(saveB).not.toHaveBeenCalled();
    expect(getInput().value).toBe("Plan B");
    expect(getInput().dataset.pending).toBe("false");
  });

  it("does not save a departing draft that was never edited", () => {
    const saveA = vi.fn<Save>(() => Promise.resolve());
    const { rerender } = render(
      <Field initialValue="Plan A" onSave={saveA} scopeKey="a" />
    );

    rerender(<Field initialValue="Plan B" onSave={saveA} scopeKey="b" />);

    expect(saveA).not.toHaveBeenCalled();
    expect(getInput().value).toBe("Plan B");
  });

  it("swallows a rejection of the departing save", async () => {
    const saveA = vi.fn<Save>(() => Promise.reject(new Error("refused")));
    const { rerender } = render(
      <Field initialValue="Plan A" onSave={saveA} scopeKey="a" />
    );

    fireEvent.change(getInput(), { target: { value: "Edited" } });
    rerender(<Field initialValue="Plan B" onSave={saveA} scopeKey="b" />);

    await waitFor(() => expect(saveA).toHaveBeenCalledTimes(1));
    expect(getInput().dataset.errorKind).toBe("none");
  });
});
