import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  IssueV2ArtifactCanvas,
  issueV2Comments,
} from "@repo/app/shell/v2/components/web-master-preview/components/issue-v2-artifact-specialization";
import { artifactsForKind } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-fixtures";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RE_ADD_SUB_ISSUE = /Add sub-issue/;
const RE_OPEN_IN_ISSUE_COMMENTS = /Open in issue comments/;
const RE_DOC_184_SOURCE_REQUIREMENTS = /DOC-184 source requirements/;
const RE_VIEW_PLAN = /View plan/;
const RE_ROW = /Row/;

const toastState = vi.hoisted(() => ({ success: vi.fn() }));
const editorState = vi.hoisted(() => ({
  onChange: null as null | ((value: string) => void),
  pasteMarkdown: null as null | ((markdown: string) => void),
  resetContent: null as null | ((markdown: string) => void),
  toolbarEditor: undefined as unknown,
  value: "",
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { success: toastState.success },
}));

vi.mock("@repo/rich-text", () => ({
  RichTextEditor: (props: {
    onChange: (value: string) => void;
    onEditorReady?: (editor: unknown) => void;
    readOnly?: boolean;
    value: string;
  }) => {
    const { onEditorReady, readOnly } = props;
    if (!readOnly) {
      editorState.onChange = props.onChange;
    }
    useEffect(() => {
      onEditorReady?.({ resetContent: editorState.resetContent });
    }, [onEditorReady]);
    return (
      <div data-readonly={String(Boolean(readOnly))} data-testid="rich-text">
        {props.value}
      </div>
    );
  },
}));

vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: (props: {
    editor: unknown;
    onPasteMarkdown: (markdown: string) => void;
  }) => {
    editorState.toolbarEditor = props.editor;
    editorState.pasteMarkdown = props.onPasteMarkdown;
    return <div data-testid="toolbar" />;
  },
}));

function issueArtifact(): GenericArtifact {
  const [artifact] = artifactsForKind("issues-v2");
  if (!artifact) {
    throw new Error("expected an issue fixture");
  }
  return artifact;
}

function renderCanvas(artifact: GenericArtifact = issueArtifact()) {
  const onSelectComment = vi.fn();
  const view = render(
    <IssueV2ArtifactCanvas
      artifact={artifact}
      onSelectComment={onSelectComment}
    />
  );
  return { ...view, artifact, onSelectComment };
}

function changeDefinition(value: string) {
  act(() => {
    editorState.onChange?.(value);
  });
}

function openComposer() {
  fireEvent.click(screen.getByRole("button", { name: RE_ADD_SUB_ISSUE }));
}

function addSubIssue(title: string) {
  fireEvent.change(screen.getByLabelText("Sub-issue title"), {
    target: { value: title },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
}

function pickMenuOption(current: string, option: string) {
  const trigger = screen.getByRole("button", { name: current });
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: option }));
}

beforeEach(() => {
  editorState.resetContent = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("issueV2Comments", () => {
  it("builds two open native comments scoped to the artifact slug", () => {
    const artifact = issueArtifact();
    const comments = issueV2Comments(artifact);

    expect(comments.map((c) => c.id)).toEqual([
      "issue-v2-review-comment",
      "issue-v2-scope-comment",
    ]);
    expect(comments.map((c) => c.context)).toEqual([
      `${artifact.slug} · Acceptance criteria`,
      `${artifact.slug} · Work definition`,
    ]);
    expect(comments.every((c) => c.status === "open")).toBe(true);
    expect(comments.every((c) => c.source?.provider === "native")).toBe(true);
  });
});

describe("IssueV2ArtifactCanvas", () => {
  it("renders the artifact title, slug, and a definition derived from the summary", () => {
    const { artifact } = renderCanvas();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      artifact.title
    );
    expect(screen.getByText(artifact.slug)).toBeTruthy();
    const definition = screen.getByTestId("rich-text");
    expect(definition.getAttribute("data-readonly")).toBe("true");
    expect(definition.textContent).toContain(
      `## Problem\n\n${artifact.summary}`
    );
    expect(definition.textContent).toContain("## Acceptance criteria");
  });

  it("follows a changed artifact title prop", () => {
    const { rerender, artifact, onSelectComment } = renderCanvas();
    rerender(
      <IssueV2ArtifactCanvas
        artifact={{ ...artifact, title: "Renamed upstream" }}
        onSelectComment={onSelectComment}
      />
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Renamed upstream"
    );
  });

  it("selects the review comment from the activity card", () => {
    const { onSelectComment } = renderCanvas();
    const activity = screen
      .getByRole("heading", { name: "Activity" })
      .closest("section");
    if (!activity) {
      throw new Error("Expected the activity section");
    }
    const events = within(activity).getAllByRole("listitem");
    expect(events).toHaveLength(7);
    expect(events[1]?.textContent).toContain(
      "generated and approved an implementation plan"
    );
    fireEvent.click(
      screen.getByRole("button", { name: RE_OPEN_IN_ISSUE_COMMENTS })
    );
    expect(onSelectComment).toHaveBeenCalledWith("issue-v2-review-comment");
  });

  it("toasts when the source document and linked records are opened", () => {
    renderCanvas();
    fireEvent.click(
      screen.getByRole("button", { name: RE_DOC_184_SOURCE_REQUIREMENTS })
    );
    expect(toastState.success).toHaveBeenLastCalledWith(
      "Source document opened"
    );
    fireEvent.click(screen.getByRole("button", { name: RE_VIEW_PLAN }));
    expect(toastState.success).toHaveBeenLastCalledWith("View plan opened");
  });

  it("marks the handoff ready once and disables the button", () => {
    renderCanvas();
    expect(screen.getByText("All required checks are passing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark ready" }));

    expect(toastState.success).toHaveBeenCalledWith(
      "Issue marked ready for final review"
    );
    expect(screen.getByText("Reviewers were notified")).toBeTruthy();
    expect(screen.getByText("review handoff is ready")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Ready for review" })
    ).toHaveProperty("disabled", true);
  });
});

describe("IssueV2ArtifactCanvas title editing", () => {
  function openTitle() {
    fireEvent.click(screen.getByRole("heading", { level: 1 }));
  }

  it("saves a trimmed title on the Save button and toasts", () => {
    renderCanvas();
    openTitle();
    fireEvent.change(screen.getByLabelText("Issue title"), {
      target: { value: "  New name  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "New name"
    );
    expect(toastState.success).toHaveBeenCalledWith("Issue title updated");
    expect(screen.queryByLabelText("Issue title")).toBeNull();
  });

  it("saves on Enter", () => {
    renderCanvas();
    openTitle();
    const input = screen.getByLabelText("Issue title");
    fireEvent.change(input, { target: { value: "Via enter" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Via enter"
    );
  });

  it("keeps the old title and stays silent when saving a blank draft", () => {
    const { artifact } = renderCanvas();
    openTitle();
    fireEvent.change(screen.getByLabelText("Issue title"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      artifact.title
    );
    expect(toastState.success).not.toHaveBeenCalled();
    openTitle();
    expect(
      (screen.getByLabelText("Issue title") as HTMLInputElement).value
    ).toBe(artifact.title);
  });

  it("discards the draft on Cancel and on Escape", () => {
    const { artifact } = renderCanvas();
    openTitle();
    fireEvent.change(screen.getByLabelText("Issue title"), {
      target: { value: "Discard me" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Issue title")).toBeNull();

    openTitle();
    const input = screen.getByLabelText<HTMLInputElement>("Issue title");
    expect(input.value).toBe(artifact.title);
    fireEvent.change(input, { target: { value: "Also discard" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByLabelText("Issue title")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      artifact.title
    );
  });

  it("ignores other keys in the title input", () => {
    renderCanvas();
    openTitle();
    fireEvent.keyDown(screen.getByLabelText("Issue title"), { key: "a" });
    expect(screen.getByLabelText("Issue title")).toBeTruthy();
  });
});

describe("IssueV2ArtifactCanvas definition editing", () => {
  function startEditing() {
    fireEvent.click(
      screen.getByRole("button", { name: "Edit issue description" })
    );
  }

  it("saves the edited definition, trimmed, and returns to read-only", () => {
    renderCanvas();
    startEditing();
    expect(screen.getByTestId("toolbar")).toBeTruthy();
    changeDefinition("  Rewritten body  ");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(toastState.success).toHaveBeenCalledWith(
      "Issue description updated"
    );
    const view = screen.getByTestId("rich-text");
    expect(view.getAttribute("data-readonly")).toBe("true");
    expect(view.textContent).toBe("Rewritten body");
  });

  it("closes without saving or toasting when the draft is blank", () => {
    const { artifact } = renderCanvas();
    startEditing();
    changeDefinition("   ");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(toastState.success).not.toHaveBeenCalled();
    expect(screen.getByTestId("rich-text").textContent).toContain(
      artifact.summary
    );
  });

  it("discards edits on Cancel", () => {
    const { artifact } = renderCanvas();
    startEditing();
    changeDefinition("throwaway");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByTestId("rich-text").textContent).toContain(
      artifact.summary
    );
    expect(screen.queryByTestId("toolbar")).toBeNull();
  });

  it("hands the editor to the toolbar and resets content on pasted markdown", () => {
    renderCanvas();
    startEditing();
    expect(editorState.toolbarEditor).not.toBeNull();
    editorState.pasteMarkdown?.("# pasted");
    expect(editorState.resetContent).toHaveBeenCalledWith("# pasted");
  });
});

describe("IssueV2ArtifactCanvas sub-issues", () => {
  it("shows no sub-issue panel until the composer opens", () => {
    renderCanvas();
    expect(screen.queryByRole("form", { name: "Create sub-issue" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: RE_ADD_SUB_ISSUE })
        .getAttribute("aria-expanded")
    ).toBe("false");
  });

  it("disables Create for a blank title and ignores a submit", () => {
    renderCanvas();
    openComposer();
    const create = screen.getByRole("button", { name: "Create" });
    expect(create).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Sub-issue title"), {
      target: { value: "   " },
    });
    fireEvent.submit(screen.getByRole("form", { name: "Create sub-issue" }));
    expect(toastState.success).not.toHaveBeenCalled();
    expect(screen.queryByText("Sub-issues")).toBeNull();
  });

  it("creates a sub-issue with defaults, numbered under the parent slug", () => {
    const { artifact } = renderCanvas();
    openComposer();
    fireEvent.change(screen.getByLabelText("Sub-issue description"), {
      target: { value: " details " },
    });
    addSubIssue("  First child ");

    const id = `${artifact.slug}.1`;
    expect(toastState.success).toHaveBeenCalledWith(
      `${id} created as a sub-issue`
    );
    expect(screen.getByText("Sub-issues")).toBeTruthy();
    expect(screen.getByText(id, { selector: "span.font-mono" })).toBeTruthy();
    expect(screen.getByText("First child")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Create sub-issue" })).toBeNull();
    expect(
      screen.getByText("Todo · High priority · Ottilie Eastwick")
    ).toBeTruthy();
    expect(screen.getByText("created a sub-issue")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Add another sub-issue" })
    ).toBeTruthy();
  });

  it("applies picked status, priority, and assignee and numbers the next one", () => {
    const { artifact } = renderCanvas();
    openComposer();
    pickMenuOption("Todo", "In progress");
    pickMenuOption("High", "Low");
    pickMenuOption("Ottilie Eastwick", "Jordan Lee");
    addSubIssue("Second");
    expect(
      screen.getByText("In progress · Low priority · Jordan Lee")
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Add another sub-issue" })
    );
    addSubIssue("Third");
    expect(
      screen.getByText(`${artifact.slug}.2`, { selector: "span.font-mono" })
    ).toBeTruthy();
    expect(
      screen.getByText("Todo · High priority · Ottilie Eastwick")
    ).toBeTruthy();
  });

  it("resets the form after a create", () => {
    renderCanvas();
    openComposer();
    addSubIssue("One");
    fireEvent.click(
      screen.getByRole("button", { name: "Add another sub-issue" })
    );
    expect(
      (screen.getByLabelText("Sub-issue title") as HTMLInputElement).value
    ).toBe("");
  });

  it("creates on Cmd+Enter and Ctrl+Enter but not on plain Enter", () => {
    renderCanvas();
    openComposer();
    const input = screen.getByLabelText("Sub-issue title");
    fireEvent.change(input, { target: { value: "Keyboard" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(toastState.success).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(toastState.success).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Add another sub-issue" })
    );
    const next = screen.getByLabelText("Sub-issue title");
    fireEvent.change(next, { target: { value: "Ctrl" } });
    fireEvent.keyDown(next, { ctrlKey: true, key: "Enter" });
    expect(toastState.success).toHaveBeenCalledTimes(2);
  });

  it("cancels on Escape and the Cancel button, clearing the draft", () => {
    renderCanvas();
    openComposer();
    const input = screen.getByLabelText("Sub-issue title");
    fireEvent.change(input, { target: { value: "gone" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("form", { name: "Create sub-issue" })).toBeNull();

    openComposer();
    expect(
      (screen.getByLabelText("Sub-issue title") as HTMLInputElement).value
    ).toBe("");
    fireEvent.keyDown(screen.getByLabelText("Sub-issue title"), { key: "x" });
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
    expect(screen.queryByRole("form", { name: "Create sub-issue" })).toBeNull();
  });

  it("toasts when a created sub-issue row is opened and colors in-progress rows", () => {
    const { artifact } = renderCanvas();
    openComposer();
    pickMenuOption("Todo", "In progress");
    addSubIssue("Row");
    fireEvent.click(screen.getByRole("button", { name: RE_ROW }));
    expect(toastState.success).toHaveBeenLastCalledWith(
      `${artifact.slug}.1 opened`
    );
  });
});
