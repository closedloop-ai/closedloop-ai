import { AnchoredAnnotationEditor } from "@repo/app/shell/v2/components/prototypes-preview/components/anchored-annotation-editor";
import type { AnnotationTarget } from "@repo/app/shell/v2/components/prototypes-preview/mock";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const COMMENT_LABEL = "Annotation comment";
const CREATE_LABEL = "Create anchored comment";
const VOICE_LABEL = "Add voice comment";
const EDIT_SUBMIT_LABEL = "Create anchored comment with HTML changes";
const SHOW_EDITS_LABEL = "Show HTML editing";
const HIDE_EDITS_LABEL = "Hide HTML editing";

function makeTarget(overrides: Partial<AnnotationTarget> = {}) {
  const target: AnnotationTarget = {
    anchorId: "hero-title",
    target: "Hero title",
    selector: "h1[data-anno-id='hero-title']",
    route: "/home",
    ...overrides,
  };
  return target;
}

function renderEditor(
  props: { target?: AnnotationTarget; initialBody?: string } = {}
) {
  const onCancel = vi.fn();
  const onSubmit = vi.fn();
  render(
    <AnchoredAnnotationEditor
      initialBody={props.initialBody}
      onCancel={onCancel}
      onSubmit={onSubmit}
      target={props.target ?? makeTarget()}
    />
  );
  return { onCancel, onSubmit };
}

function typeComment(value: string) {
  fireEvent.change(screen.getByLabelText(COMMENT_LABEL), {
    target: { value },
  });
}

function openEdits() {
  fireEvent.click(screen.getByLabelText(SHOW_EDITS_LABEL));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AnchoredAnnotationEditor submit controls", () => {
  it("shows a disabled voice button when the body is blank", () => {
    renderEditor();
    const button = screen.getByLabelText(VOICE_LABEL);
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.queryByLabelText(CREATE_LABEL)).toBeNull();
  });

  it("treats whitespace-only text as blank", () => {
    renderEditor({ initialBody: "   " });
    expect(screen.getByLabelText(VOICE_LABEL).hasAttribute("disabled")).toBe(
      true
    );
  });

  it("enables the create button once text is typed and submits the trimmed body", () => {
    const { onSubmit } = renderEditor();
    typeComment("  Make it bigger  ");
    const button = screen.getByLabelText(CREATE_LABEL);
    expect(button.hasAttribute("disabled")).toBe(false);
    fireEvent.click(button);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("Make it bigger", undefined);
  });

  it("seeds the textarea from initialBody", () => {
    renderEditor({ initialBody: "Existing" });
    const textarea = screen.getByLabelText(COMMENT_LABEL);
    expect(textarea instanceof HTMLTextAreaElement && textarea.value).toBe(
      "Existing"
    );
  });
});

describe("AnchoredAnnotationEditor keyboard", () => {
  it("submits on Enter when the body has text", () => {
    const { onSubmit } = renderEditor({ initialBody: "Ship it" });
    fireEvent.keyDown(screen.getByLabelText(COMMENT_LABEL), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("Ship it", undefined);
  });

  it("does not submit on Shift+Enter", () => {
    const { onSubmit } = renderEditor({ initialBody: "Ship it" });
    fireEvent.keyDown(screen.getByLabelText(COMMENT_LABEL), {
      key: "Enter",
      shiftKey: true,
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does not submit on Enter when the body is blank", () => {
    const { onSubmit } = renderEditor({ initialBody: "  " });
    fireEvent.keyDown(screen.getByLabelText(COMMENT_LABEL), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does not submit on other keys", () => {
    const { onSubmit } = renderEditor({ initialBody: "Ship it" });
    fireEvent.keyDown(screen.getByLabelText(COMMENT_LABEL), { key: "a" });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("AnchoredAnnotationEditor textarea sizing", () => {
  it("caps the height at 144px and enables scrolling for tall content", () => {
    vi.spyOn(
      HTMLTextAreaElement.prototype,
      "scrollHeight",
      "get"
    ).mockReturnValue(300);
    renderEditor();
    typeComment("tall");
    const textarea = screen.getByLabelText(COMMENT_LABEL);
    expect(textarea.style.height).toBe("144px");
    expect(textarea.style.overflowY).toBe("auto");
  });

  it("uses the content height and hides overflow for short content", () => {
    vi.spyOn(
      HTMLTextAreaElement.prototype,
      "scrollHeight",
      "get"
    ).mockReturnValue(60);
    renderEditor();
    typeComment("short");
    const textarea = screen.getByLabelText(COMMENT_LABEL);
    expect(textarea.style.height).toBe("60px");
    expect(textarea.style.overflowY).toBe("hidden");
  });

  it("sizes the textarea on first layout", () => {
    vi.spyOn(
      HTMLTextAreaElement.prototype,
      "scrollHeight",
      "get"
    ).mockReturnValue(200);
    renderEditor({ initialBody: "line\nline\nline" });
    expect(screen.getByLabelText(COMMENT_LABEL).style.height).toBe("144px");
  });
});

describe("AnchoredAnnotationEditor HTML editing panel", () => {
  it("toggles the panel and the toggle's label and aria-expanded", () => {
    renderEditor();
    expect(screen.queryByLabelText("Proposed text")).toBeNull();
    const toggle = screen.getByLabelText(SHOW_EDITS_LABEL);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);
    const open = screen.getByLabelText(HIDE_EDITS_LABEL);
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Proposed text")).toBeTruthy();

    fireEvent.click(open);
    expect(screen.queryByLabelText("Proposed text")).toBeNull();
  });

  it("shows the target tagName in the panel header when present", () => {
    renderEditor({ target: makeTarget({ tagName: "H1" }) });
    openEdits();
    expect(screen.getByText("H1")).toBeTruthy();
  });

  it("falls back to the selector's tag portion when tagName is absent", () => {
    renderEditor({ target: makeTarget({ selector: "button[data-x='1']" }) });
    openEdits();
    expect(screen.getByText("button")).toBeTruthy();
  });

  it("seeds the inputs from the target and defaults opacity to 1", () => {
    renderEditor({
      target: makeTarget({
        text: "Hello",
        textColor: "red",
        background: "blue",
        font: "Inter",
        html: "<h1>Hello</h1>",
      }),
    });
    openEdits();
    const value = (label: string) => {
      const element = screen.getByLabelText(label);
      return element instanceof HTMLInputElement ? element.value : null;
    };
    expect(value("Proposed text")).toBe("Hello");
    expect(value("Proposed text color")).toBe("red");
    expect(value("Proposed background")).toBe("blue");
    expect(value("Proposed opacity")).toBe("1");
    expect(value("Proposed font")).toBe("Inter");
    expect(screen.getByDisplayValue("<h1>Hello</h1>")).toBeTruthy();
  });

  it("seeds an opacity from the target when provided", () => {
    renderEditor({ target: makeTarget({ opacity: "0.5" }) });
    openEdits();
    expect(screen.getByDisplayValue("0.5")).toBeTruthy();
  });

  it("seeds empty strings for absent text-like fields", () => {
    renderEditor();
    openEdits();
    for (const label of [
      "Proposed text",
      "Proposed text color",
      "Proposed background",
      "Proposed font",
    ]) {
      const element = screen.getByLabelText(label);
      expect(element instanceof HTMLInputElement && element.value).toBe("");
    }
  });

  it("renders the color value as the swatch background", () => {
    renderEditor({ target: makeTarget({ background: "rgb(1, 2, 3)" }) });
    openEdits();
    const input = screen.getByLabelText("Proposed background");
    const swatch = input.parentElement?.querySelector("span");
    expect(swatch?.style.background).toBe("rgb(1, 2, 3)");
  });

  it("submits only the changed keys", () => {
    const { onSubmit } = renderEditor({
      target: makeTarget({ text: "Hello" }),
      initialBody: "Fix",
    });
    openEdits();
    fireEvent.change(screen.getByLabelText("Proposed text"), {
      target: { value: "Howdy" },
    });
    fireEvent.change(screen.getByLabelText("Proposed text color"), {
      target: { value: "green" },
    });
    fireEvent.change(screen.getByLabelText("Proposed background"), {
      target: { value: "black" },
    });
    fireEvent.change(screen.getByLabelText("Proposed opacity"), {
      target: { value: "0.4" },
    });
    fireEvent.change(screen.getByLabelText("Proposed font"), {
      target: { value: "Mono" },
    });
    fireEvent.change(getHtmlField(), {
      target: { value: "<b>x</b>" },
    });
    fireEvent.click(screen.getByLabelText(EDIT_SUBMIT_LABEL));
    expect(onSubmit).toHaveBeenCalledWith("Fix", {
      text: "Howdy",
      textColor: "green",
      background: "black",
      opacity: "0.4",
      font: "Mono",
      html: "<b>x</b>",
    });
  });

  it("omits proposed changes when an edit is reverted to the seed value", () => {
    const { onSubmit } = renderEditor({
      target: makeTarget({ text: "Hello" }),
      initialBody: "Fix",
    });
    openEdits();
    const text = screen.getByLabelText("Proposed text");
    fireEvent.change(text, { target: { value: "Changed" } });
    fireEvent.change(text, { target: { value: "Hello" } });
    fireEvent.click(screen.getByLabelText(EDIT_SUBMIT_LABEL));
    expect(onSubmit).toHaveBeenCalledWith("Fix", undefined);
  });

  it("disables the panel submit button while the body is blank", () => {
    const { onSubmit } = renderEditor();
    openEdits();
    const button = screen.getByLabelText(EDIT_SUBMIT_LABEL);
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("calls onCancel from the Cancel button", () => {
    const { onCancel, onSubmit } = renderEditor({ initialBody: "x" });
    openEdits();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

function getHtmlField() {
  const field = document.getElementById("annotation-html");
  if (!field) {
    throw new Error("missing html field");
  }
  return field;
}
