import { Priority } from "@repo/api/src/types/common";
import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import { fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { DiscardDraftConfirmCopy } from "../discard-draft-confirm-dialog";
import { DocumentEditorScaffold } from "../document-editor-scaffold";

vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));

vi.mock("@repo/collaboration/client/doc-sync-room", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/collaboration/client/doc-sync-room")
  >()),
  DocSyncRoom: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/collaboration/client/scroll-to-anchor", () => ({
  scrollToAnchor: vi.fn(),
}));
const toolbarProbe = vi.hoisted(() => ({
  props: undefined as { onPasteMarkdown?: unknown } | undefined,
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: (props: { onPasteMarkdown?: unknown }) => {
    toolbarProbe.props = props;
    return null;
  },
}));
const editorBodyProbe = vi.hoisted(() => ({
  readOnly: undefined as boolean | undefined,
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: (props: {
    readOnly?: boolean;
    headerContent?: ReactNode;
    onChange: (value: string) => void;
  }) => {
    const [draft, setDraft] = useState("");
    editorBodyProbe.readOnly = props.readOnly;
    return (
      <div>
        {props.headerContent}
        <textarea
          data-testid="editor-draft"
          onChange={(event) => {
            setDraft(event.target.value);
            props.onChange(event.target.value);
          }}
          value={draft}
        />
      </div>
    );
  },
}));
vi.mock("../document-sessions-tab", () => ({
  DocumentSessionsTab: () => <div>Scoped sessions</div>,
}));
vi.mock("../document-shell-activity", () => ({
  DocumentShellActivity: () => <div>Shared activity</div>,
}));
vi.mock("../move-entity-dialog", () => ({
  MoveEntityDialog: () => null,
}));
vi.mock("../comments/document-artifact-comments-pane", () => ({
  DocumentArtifactCommentsPane: () => null,
}));
vi.mock("../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
const userReads = vi.hoisted(() => ({
  organizationUsers: vi.fn(() => ({ data: [] })),
}));
vi.mock("../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: null, isLoading: false }),
  useOrganizationUsers: userReads.organizationUsers,
}));

function createDocumentDetail(options: {
  type: DocumentType;
  content: string;
  latestVersion: number;
  currentVersion: number;
}): DocumentDetail {
  const now = new Date("2026-06-12T00:00:00.000Z");
  return {
    id: "document-1",
    organizationId: "org-1",
    projectId: null,
    type: options.type,
    title: "Onboarding notes",
    slug: "onboarding-notes",
    fileName: null,
    status: DocumentStatus.Draft,
    priority: Priority.Medium,
    latestVersion: options.latestVersion,
    latestVersionContent: options.content,
    createdById: "user-1",
    createdBy: null,
    assigneeId: null,
    assignee: null,
    approverId: null,
    approver: null,
    repositorySnapshot: {
      createdAt: now.toISOString(),
      repositories: [],
      source: SnapshotSource.None,
    },
    templateForType: null,
    sortOrder: null,
    createdAt: now,
    updatedAt: now,
    version: {
      id: `version-${options.currentVersion}`,
      documentId: "document-1",
      version: options.currentVersion,
      content: options.content,
      createdById: "user-1",
      createdAt: now,
    },
  };
}

type ScaffoldOptions = {
  configuration: "lean" | "rich";
  content: string;
  latestVersion?: number;
  currentVersion?: number;
  navigation?: MemoryNavigation;
};

function scaffoldElement(options: ScaffoldOptions) {
  const lean = options.configuration === "lean";
  const latestVersion = options.latestVersion ?? 1;
  const currentVersion = options.currentVersion ?? latestVersion;
  return (
    <AppCoreStoryProviders
      enabledFlags={[]}
      navigationAdapter={options.navigation?.adapter}
    >
      <DocumentEditorScaffold
        currentVersion={currentVersion}
        deleteDialogTitle={lean ? "Document" : "PRD"}
        document={createDocumentDetail({
          type: lean ? DocumentType.Doc : DocumentType.Prd,
          content: options.content,
          latestVersion,
          currentVersion,
        })}
        focusBodyWhenEmpty={lean}
        onVersionChange={vi.fn()}
      />
    </AppCoreStoryProviders>
  );
}

function renderScaffold(options: ScaffoldOptions) {
  return render(scaffoldElement(options));
}

describe("generic-Document editor configuration (ISS-8939)", () => {
  beforeEach(() => {
    editorBodyProbe.readOnly = undefined;
    toolbarProbe.props = undefined;
  });

  test("a blank latest version opens typable rather than read-only", () => {
    renderScaffold({ configuration: "lean", content: "" });

    expect(editorBodyProbe.readOnly).toBe(false);
  });

  test("the rich configuration also opens a blank latest version editable", () => {
    renderScaffold({ configuration: "rich", content: "" });

    expect(editorBodyProbe.readOnly).toBe(false);
  });

  test("a historical version stays read-only even when it is blank", () => {
    renderScaffold({
      configuration: "lean",
      content: "",
      latestVersion: 3,
      currentVersion: 1,
    });

    expect(editorBodyProbe.readOnly).toBe(true);
  });

  test("a populated latest version opens editable with no click", () => {
    renderScaffold({ configuration: "lean", content: "Already written." });

    expect(editorBodyProbe.readOnly).toBe(false);
  });

  test("arriving at the latest version from a historical one opens it editable", () => {
    const options = {
      configuration: "lean",
      content: "",
      latestVersion: 3,
    } as const;
    const { rerender } = renderScaffold({ ...options, currentVersion: 1 });
    expect(editorBodyProbe.readOnly).toBe(true);

    rerender(scaffoldElement({ ...options, currentVersion: 3 }));

    expect(editorBodyProbe.readOnly).toBe(false);
  });

  test("leaving the latest version for a historical one makes it read-only", () => {
    const options = {
      configuration: "lean",
      content: "Already written.",
      latestVersion: 3,
    } as const;
    const { rerender } = renderScaffold({ ...options, currentVersion: 3 });
    expect(editorBodyProbe.readOnly).toBe(false);

    rerender(scaffoldElement({ ...options, currentVersion: 1 }));

    expect(editorBodyProbe.readOnly).toBe(true);
  });
});

describe("Artifact tab capabilities in default edit mode", () => {
  beforeEach(() => {
    editorBodyProbe.readOnly = undefined;
    toolbarProbe.props = undefined;
  });

  test("the latest version offers the toolbar and version dropdown with no click", () => {
    renderScaffold({
      configuration: "rich",
      content: "Already written.",
      latestVersion: 3,
    });

    expect(
      screen.getByRole("button", { name: "Select version" })
    ).toBeInTheDocument();
    expect(toolbarProbe.props?.onPasteMarkdown).toBeTypeOf("function");
  });

  test("Publish stays off until the body changes", () => {
    renderScaffold({
      configuration: "rich",
      content: "Already written.",
      latestVersion: 3,
    });
    const publish = screen.getByRole("button", { name: "Publish" });
    expect(publish).toBeDisabled();

    fireEvent.change(screen.getByTestId("editor-draft"), {
      target: { value: "Already written. And more." },
    });

    expect(publish).toBeEnabled();
  });

  test("Restore Version on the latest asks before discarding the draft", () => {
    renderScaffold({
      configuration: "rich",
      content: "Already written.",
      latestVersion: 3,
    });

    fireEvent.click(screen.getByRole("button", { name: "Restore Version" }));

    expect(
      screen.getByRole("alertdialog", { name: DiscardDraftConfirmCopy.title })
    ).toBeInTheDocument();
  });

  test("a historical version is read-only with Restore and no Publish", () => {
    renderScaffold({
      configuration: "rich",
      content: "Already written.",
      latestVersion: 3,
      currentVersion: 1,
    });

    expect(editorBodyProbe.readOnly).toBe(true);
    expect(toolbarProbe.props).toBeUndefined();
    expect(
      screen.queryByRole("button", { name: "Publish" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Restore Version" })
    ).toBeEnabled();
  });
});

describe("Document detail tab shell", () => {
  test("honors tab deep links and preserves version parameters during navigation", () => {
    const navigation = createMemoryNavigation({
      initialPath:
        "/org-test/implementation-plans/PLN-1?version=2&tab=activity",
      orgSlug: "org-test",
    });
    renderScaffold({
      configuration: "rich",
      content: "Version two.",
      navigation,
    });
    expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.queryByTestId("editor-draft")).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    const search = new URLSearchParams(
      navigation.getCurrentHref().split("?")[1]
    );
    expect(search.get("tab")).toBe("details");
    expect(search.get("version")).toBe("2");
  });

  test("uses the approved tab order and preserves the editor draft across tabs", () => {
    renderScaffold({ configuration: "rich", content: "Existing content." });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Artifact",
      "Sessions",
      "Details",
      "Activity",
    ]);
    const draft = screen.getByTestId("editor-draft");
    fireEvent.change(draft, { target: { value: "Unsaved document draft" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Sessions" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByText("Scoped sessions")).toBeVisible();
    expect(screen.getByTestId("editor-draft")).toBe(draft);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Activity" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByText("Shared activity")).toBeVisible();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Artifact" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByTestId("editor-draft")).toHaveValue(
      "Unsaved document draft"
    );
  });
});
