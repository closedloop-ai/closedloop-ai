import {
  AttachmentPurpose,
  AttachmentPurposeSelector,
  buildInlineAttachmentRef,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import { act, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../shared/storybook/fixture-fetch";
import { EDITOR_READY_TIMEOUT_MS } from "../../hooks/use-editor-session";
import { DOCUMENT_EDITOR_DETAILS_TEST_ID } from "../document-editor-details";
import { DocumentEditorScaffold } from "../document-editor-scaffold";
import { EDITOR_LOAD_TIMEOUT_TITLE } from "../editor-body-load-failure";
import {
  EDITOR_LOADING_LABEL,
  editorBodyClassName,
  editorLoaderClassName,
} from "../editor-body-status-region";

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
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
const editorBodyProbe = vi.hoisted(() => ({
  onContentReady: undefined as (() => void) | undefined,
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: (props: { onContentReady?: () => void }) => {
    editorBodyProbe.onContentReady = props.onContentReady;
    return null;
  },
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
vi.mock("../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: null, isLoading: false }),
}));

const EDITOR_LOADER_LOADING_CLASS = editorLoaderClassName(false);
const EDITOR_LOADER_RESERVED_CLASS = editorLoaderClassName(false, false, true);

function readLoaderClassName(): string {
  return screen.getByRole("status", {
    hidden: true,
    name: EDITOR_LOADING_LABEL,
  }).className;
}

function createDocumentDetail(content: string): DocumentDetail {
  const now = new Date("2026-06-12T00:00:00.000Z");
  return {
    id: "document-1",
    organizationId: "org-1",
    projectId: "project-1",
    type: DocumentType.Prd,
    title: "Loading region doc",
    slug: "PRD-1",
    fileName: null,
    status: "DRAFT",
    priority: "MEDIUM",
    latestVersion: 2,
    latestVersionContent: content,
    createdById: "user-1",
    createdBy: null,
    assigneeId: null,
    assignee: null,
    approverId: null,
    approver: null,
    repositorySnapshot: {
      createdAt: now.toISOString(),
      repositories: [],
      source: "none",
    },
    templateForType: null,
    sortOrder: null,
    createdAt: now,
    updatedAt: now,
    version: {
      id: "version-2",
      documentId: "document-1",
      version: 2,
      content,
      createdById: "user-1",
      createdAt: now,
    },
  };
}

function renderScaffold(options: {
  apiRoutes?: FixtureRoute[];
  content: string;
  currentVersion?: number;
  enabledFlags?: readonly string[];
  wrapper?: (props: { children: ReactNode }) => ReactNode;
}) {
  const Wrapper = options.wrapper ?? PassThrough;
  return render(
    <AppCoreStoryProviders
      apiRoutes={options.apiRoutes}
      enabledFlags={options.enabledFlags ?? []}
    >
      <Wrapper>
        <DocumentEditorScaffold
          currentVersion={options.currentVersion ?? 2}
          deleteDialogTitle="PRD"
          document={createDocumentDetail(options.content)}
          onVersionChange={vi.fn()}
        />
      </Wrapper>
    </AppCoreStoryProviders>
  );
}

function PassThrough({ children }: { children: ReactNode }) {
  return children;
}

describe("DocumentEditorScaffold editor that never becomes ready", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-06-12T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("waits behind a spinner rather than an error while still loading", async () => {
    renderScaffold({ content: "# A real PRD" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EDITOR_READY_TIMEOUT_MS - 1000);
    });
    expect(screen.queryByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeNull();
    expect(readLoaderClassName()).toBe(EDITOR_LOADER_LOADING_CLASS);
  });

  test("states the failure instead of waiting forever behind a hidden body", async () => {
    renderScaffold({ content: "# A real PRD" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EDITOR_READY_TIMEOUT_MS);
    });
    expect(screen.getByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeTruthy();
    expect(readLoaderClassName()).toBe("hidden");
  });

  test("states the failure rather than reserving a blank viewport", async () => {
    renderScaffold({
      content: "# A real PRD",
      enabledFlags: [DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EDITOR_READY_TIMEOUT_MS);
    });
    expect(screen.getByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeTruthy();
    expect(readLoaderClassName()).toBe("hidden");
  });

  test("clears the failure if the editor turns up late", async () => {
    renderScaffold({ content: "# A real PRD" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EDITOR_READY_TIMEOUT_MS);
    });
    expect(screen.getByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeTruthy();

    await act(async () => {
      editorBodyProbe.onContentReady?.();
      await Promise.resolve();
    });
    expect(screen.queryByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeNull();
  });
});

describe("editor visibility while the editor comes up", () => {
  test("shows the editor normally once it is ready", () => {
    expect(editorBodyClassName(true)).toBeUndefined();
  });

  test("keeps the editor hidden while it is still coming up", () => {
    expect(editorBodyClassName(false)).toBe("invisible h-0 overflow-hidden");
  });

  test("still shows the spinner while loading", () => {
    expect(editorLoaderClassName(false)).toBe(
      "flex flex-1 items-center justify-center py-24"
    );
  });

  test("suppresses the spinner once the editor is declared failed", () => {
    expect(editorLoaderClassName(false, true)).toBe("hidden");
  });

  test("reserves the content area's height once the gate is on", () => {
    expect(editorLoaderClassName(false, false, true)).toBe(
      "flex min-h-full items-center justify-center py-24"
    );
  });

  test("still suppresses the spinner on failure with the gate on", () => {
    expect(editorLoaderClassName(false, true, true)).toBe("hidden");
  });
});

describe("DocumentEditorScaffold loading region reservation", () => {
  test("reserves the content area while the editor is coming up", async () => {
    renderScaffold({
      content: "# A real PRD",
      enabledFlags: [DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY],
    });
    await waitFor(() => {
      expect(readLoaderClassName()).toBe(EDITOR_LOADER_RESERVED_CLASS);
    });
    expect(screen.queryByTestId(DOCUMENT_EDITOR_DETAILS_TEST_ID)).toBeNull();
    expect(screen.getByRole("tab", { name: "Details" })).toBeInTheDocument();
  });

  test("leaves the collapsing region alone while the gate is off", async () => {
    renderScaffold({ content: "# A real PRD" });
    await waitFor(() => {
      expect(readLoaderClassName()).toBe(EDITOR_LOADER_LOADING_CLASS);
    });
    expect(screen.queryByTestId(DOCUMENT_EDITOR_DETAILS_TEST_ID)).toBeNull();
    expect(screen.getByRole("tab", { name: "Details" })).toBeInTheDocument();
  });

  test("ignores a gate that flips after it has already settled", async () => {
    const flag: { turnOn: () => void } = { turnOn: () => undefined };
    function LateFlagProvider({ children }: { children: ReactNode }) {
      const [enabled, setEnabled] = useState(false);
      flag.turnOn = () => setEnabled(true);
      return (
        <FeatureFlagAdapterProvider
          adapter={{
            useFeatureFlagEnabled: (key) =>
              enabled &&
              key === DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY,
          }}
        >
          {children}
        </FeatureFlagAdapterProvider>
      );
    }
    renderScaffold({
      content: "# A real PRD",
      wrapper: LateFlagProvider,
    });
    await waitFor(() => {
      expect(readLoaderClassName()).toBe(EDITOR_LOADER_LOADING_CLASS);
    });

    await act(async () => {
      flag.turnOn();
      await Promise.resolve();
    });
    expect(readLoaderClassName()).toBe(EDITOR_LOADER_LOADING_CLASS);
  });

  test("reserves once the gate settles on, not on the unresolved first paint", async () => {
    const flag: { settleOn: () => void } = { settleOn: () => undefined };
    function UnresolvedThenOnProvider({ children }: { children: ReactNode }) {
      const [settled, setSettled] = useState(false);
      flag.settleOn = () => setSettled(true);
      return (
        <FeatureFlagAdapterProvider
          adapter={{
            useFeatureFlagEnabled: (key) =>
              settled &&
              key === DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY,
            useFeatureFlagResolved: () => settled,
          }}
        >
          {children}
        </FeatureFlagAdapterProvider>
      );
    }
    renderScaffold({
      content: "# A real PRD",
      wrapper: UnresolvedThenOnProvider,
    });
    await waitFor(() => {
      expect(readLoaderClassName()).toBe(EDITOR_LOADER_LOADING_CLASS);
    });

    await act(async () => {
      flag.settleOn();
      await Promise.resolve();
    });
    expect(readLoaderClassName()).toBe(EDITOR_LOADER_RESERVED_CLASS);
  });
});

describe("DocumentEditorScaffold attached files while the editor is not ready", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-06-12T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("leaves out an inline image the loading body embeds", async () => {
    renderScaffold({
      apiRoutes: inlineAttachmentRoutes(),
      content: EMBEDDING_BODY,
    });

    expect(
      await screen.findByRole("button", {
        name: `Delete ${UNEMBEDDED_IMAGE.filename}`,
      })
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: `Delete ${EMBEDDED_IMAGE.filename}`,
      })
    ).toBeNull();
  });

  test("lists an inline image the hidden body embeds once the editor has timed out", async () => {
    renderScaffold({
      apiRoutes: inlineAttachmentRoutes(),
      content: EMBEDDING_BODY,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EDITOR_READY_TIMEOUT_MS);
    });

    expect(screen.getByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeTruthy();
    expect(
      await screen.findByRole("button", {
        name: `Delete ${EMBEDDED_IMAGE.filename}`,
      })
    ).toBeTruthy();
  });
});

function inlineImage(id: string, filename: string): FileAttachment {
  return {
    artifactId: "document-1",
    createdAt: "2026-06-12T00:00:00.000Z",
    createdById: "user-1",
    filename,
    id,
    mimeType: "image/png",
    purpose: AttachmentPurpose.Inline,
    sizeBytes: 2048,
  };
}

const EMBEDDED_IMAGE = inlineImage(
  "00000000-0000-4000-8000-000000000001",
  "diagram.png"
);
const UNEMBEDDED_IMAGE = inlineImage(
  "00000000-0000-4000-8000-000000000002",
  "orphan.png"
);
const EMBEDDING_BODY = `# A real PRD\n\n![diagram](${buildInlineAttachmentRef(EMBEDDED_IMAGE.id)})`;

function inlineAttachmentRoutes(): FixtureRoute[] {
  return [
    {
      method: "GET",
      path: "/documents/document-1/attachments",
      respond: ({ searchParams }) =>
        searchParams.get("purpose") === AttachmentPurposeSelector.Inline
          ? [EMBEDDED_IMAGE, UNEMBEDDED_IMAGE]
          : [],
    },
  ];
}
