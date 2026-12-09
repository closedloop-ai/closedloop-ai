import { describe, expect, it, vi } from "vitest";
import { setEditorMarkdown } from "./set-editor-markdown";

describe("setEditorMarkdown", () => {
  it("calls editor.commands.setContent after microtask when editor is non-null", async () => {
    const setContent = vi.fn();
    const editor = { commands: { setContent } } as never;

    setEditorMarkdown(editor, "# Hello");

    expect(setContent).not.toHaveBeenCalled();

    await Promise.resolve();

    expect(setContent).toHaveBeenCalledOnce();
    expect(setContent).toHaveBeenCalledWith("# Hello", {
      contentType: "markdown",
    });
  });

  it("does nothing when editor is null", async () => {
    setEditorMarkdown(null, "# Hello");
    await Promise.resolve();
  });

  it("does not dispatch setContent when the editor is destroyed before the microtask flushes", async () => {
    const setContent = vi.fn();
    const editor = { isDestroyed: false, commands: { setContent } } as never;

    setEditorMarkdown(editor, "# Hello");

    (editor as { isDestroyed: boolean }).isDestroyed = true;

    await Promise.resolve();

    expect(setContent).not.toHaveBeenCalled();
  });
});
