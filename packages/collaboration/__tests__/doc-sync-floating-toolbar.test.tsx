// @vitest-environment jsdom

import { createDocumentExtensions } from "@repo/document-schema/extensions";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOC_SYNC_FLOATING_TOOLBAR_KEY,
  DocSyncFloatingToolbar,
} from "../client/doc-sync-floating-toolbar";
import { DocSyncToolbarLabel } from "../client/doc-sync-floating-toolbar-labels";
import { installJsdomLayoutStubs } from "./support/jsdom-layout-stubs";

const FORMATTING_CONTROLS = [
  DocSyncToolbarLabel.Bold,
  DocSyncToolbarLabel.Italic,
  DocSyncToolbarLabel.Underline,
  DocSyncToolbarLabel.Strikethrough,
  DocSyncToolbarLabel.InlineCode,
];

const OUTSIDE_INPUT_TEST_ID = "outside-input";

const SCROLLER_TEST_ID = "scroller";

const cleanups: (() => void)[] = [];

installJsdomLayoutStubs();

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  vi.restoreAllMocks();
});

describe("DocSyncFloatingToolbar", () => {
  it("renders nothing before the editor exists", () => {
    const { container } = render(
      <DocSyncFloatingToolbar editor={null} onAddComment={vi.fn()} />
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  });

  it("shows the formatting controls, and no Comment control without an Add Comment handler, for a selection", async () => {
    const editor = await mountEditor();

    expect(DOC_SYNC_FLOATING_TOOLBAR_KEY.get(editor.state)).toBeDefined();
    await selectFirstWord(editor);

    const toolbar = await screen.findByRole(
      "toolbar",
      { name: DocSyncToolbarLabel.Toolbar },
      { timeout: 2000 }
    );
    for (const name of FORMATTING_CONTROLS) {
      expect(within(toolbar).getByRole("button", { name })).toBeVisible();
    }
    expect(within(toolbar).getByRole("combobox")).toBeVisible();
    expect(
      within(toolbar).queryByRole("button", {
        name: DocSyncToolbarLabel.AddComment,
      })
    ).toBeNull();
    expect(within(toolbar).queryByText(DocSyncToolbarLabel.Comment)).toBeNull();
  });

  it("adds the Comment control when the unified comments hand it Add Comment (PLN-2187 AC-008)", async () => {
    const onAddComment = vi.fn();
    const editor = await mountEditor(undefined, onAddComment);
    await selectFirstWord(editor);

    const comment = within(await findToolbar()).getByRole("button", {
      name: DocSyncToolbarLabel.Comment,
    });
    act(() => {
      fireEvent.click(comment);
    });

    expect(onAddComment).toHaveBeenCalledTimes(1);
  });

  it("hides when focus leaves the editor for a control outside the toolbar", async () => {
    const editor = await mountEditor();
    await selectFirstWord(editor);
    await findToolbar();

    act(() => {
      screen.getByTestId(OUTSIDE_INPUT_TEST_ID).focus();
    });

    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("stays open, and applies the format, when focus moves into the toolbar", async () => {
    const editor = await mountEditor();
    await selectFirstWord(editor);
    const bold = within(await findToolbar()).getByRole("button", {
      name: DocSyncToolbarLabel.Bold,
    });

    act(() => {
      bold.focus();
    });
    expect(screen.getByRole("toolbar")).toBeVisible();

    act(() => {
      fireEvent.mouseDown(bold);
      fireEvent.click(bold);
    });

    expect(editor.isActive("bold")).toBe(true);
    expect(
      screen.getByRole("toolbar", { name: DocSyncToolbarLabel.Toolbar })
    ).toBeVisible();
  });

  it("opens the text-style dropdown inside the container that keeps the toolbar open", async () => {
    const editor = await mountEditor();
    await selectFirstWord(editor);
    const toolbar = await findToolbar();
    const textStyle = within(toolbar).getByRole("combobox");

    act(() => {
      textStyle.focus();
      fireEvent.keyDown(textStyle, { key: "Enter" });
    });

    const dropdown = await screen.findByRole("listbox");
    const container = toolbar.parentElement?.parentElement;
    expect(container).not.toBe(globalThis.document.body);
    expect(container?.contains(dropdown)).toBe(true);
  });

  it("tracks the selection's marks and block style on selection-only changes", async () => {
    const editor = await mountEditor(
      "<h1>Title</h1><p><strong>Hello</strong> world</p>"
    );
    await selectRange(editor, 8, 13);
    const toolbar = await findToolbar();
    const bold = () =>
      within(toolbar).getByRole("button", { name: DocSyncToolbarLabel.Bold });
    const textStyle = () => within(toolbar).getByRole("combobox");
    expect(bold()).toHaveAttribute("aria-pressed", "true");
    expect(textStyle()).toHaveTextContent(DocSyncToolbarLabel.Text);

    await selectRange(editor, 14, 19);
    expect(bold()).toHaveAttribute("aria-pressed", "false");

    await selectRange(editor, 1, 6);
    expect(textStyle()).toHaveTextContent(DocSyncToolbarLabel.Heading1);
  });

  it("repositions on the editor's scrolling ancestor, not only the window", async () => {
    const addListener = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const editor = await mountEditor();
    await selectFirstWord(editor);
    await findToolbar();

    const scroller = screen.getByTestId(SCROLLER_TEST_ID);
    const scrollerListeners = addListener.mock.calls.filter(
      ([type], index) =>
        type === "scroll" && addListener.mock.contexts[index] === scroller
    );
    expect(scrollerListeners).toHaveLength(1);
  });

  it("repositions on the window, and on no element, when the editor has no scrolling ancestor", async () => {
    const elementAdd = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const windowAdd = vi.spyOn(globalThis.window, "addEventListener");
    const windowRemove = vi.spyOn(globalThis.window, "removeEventListener");
    const editor = await mountEditor(undefined, undefined, false);
    await selectFirstWord(editor);

    const toolbar = await findToolbar();
    for (const name of FORMATTING_CONTROLS) {
      expect(within(toolbar).getByRole("button", { name })).toBeVisible();
    }
    // The flip and shift boundary is set only for an element scroll target,
    // so the menu's listener staying on the window also means no boundary.
    const onWindow = scrollListeners(windowAdd.mock.calls);
    expect(onWindow).not.toHaveLength(0);
    expect(
      scrollListeners(windowRemove.mock.calls).filter((listener) =>
        onWindow.includes(listener)
      )
    ).toEqual([]);
    expect(
      scrollListeners(elementAdd.mock.calls).filter((listener) =>
        onWindow.includes(listener)
      )
    ).toEqual([]);
  });
});

async function mountEditor(
  content = "<p>Hello world</p>",
  onAddComment?: () => void,
  inScroller = true
) {
  const mounted: { editor: Editor | null } = { editor: null };
  function Harness() {
    const editor = useEditor({
      immediatelyRender: true,
      content,
      extensions: createDocumentExtensions({ undoRedo: false }),
    });
    mounted.editor = editor;
    return (
      <>
        {inScroller ? (
          <div data-testid={SCROLLER_TEST_ID} style={{ overflowY: "auto" }}>
            <EditorContent editor={editor} />
          </div>
        ) : (
          <EditorContent editor={editor} />
        )}
        <DocSyncFloatingToolbar editor={editor} onAddComment={onAddComment} />
        <input data-testid={OUTSIDE_INPUT_TEST_ID} />
      </>
    );
  }
  const view = render(<Harness />);
  cleanups.push(() => view.unmount());
  await waitFor(() => expect(mounted.editor).not.toBeNull());
  const { editor } = mounted;
  if (!editor) {
    throw new Error("editor did not mount");
  }
  return editor;
}

function findToolbar() {
  return screen.findByRole(
    "toolbar",
    { name: DocSyncToolbarLabel.Toolbar },
    { timeout: 2000 }
  );
}

function selectFirstWord(editor: Editor) {
  return selectRange(editor, 1, 6);
}

async function selectRange(editor: Editor, from: number, to: number) {
  await act(async () => {
    editor.chain().focus().setTextSelection({ from, to }).run();
    await Promise.resolve();
  });
}

function scrollListeners(calls: readonly (readonly unknown[])[]) {
  return calls
    .filter(([type]) => type === "scroll")
    .map(([, listener]) => listener);
}
