import {
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedItem,
} from "@repo/api/src/types/artifact-activity-feed";
import {
  AttachmentPurpose,
  AttachmentPurposeSelector,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import { CommentSurface } from "@repo/api/src/types/comment";
import { DocumentType } from "@repo/api/src/types/document";
import { toolbarRightGroup } from "@repo/app/documents/components/__tests__/artifact-toolbar-scaffold-harness";
import {
  DOCUMENT_ID,
  documentDetail,
} from "@repo/app/documents/components/__tests__/document-shell-details-fixtures";
import { ARTIFACT_EDIT_BAR_LABEL } from "@repo/app/documents/components/artifact-canvas-toolbar";
import { ARTIFACT_VERSION_BACK_TO_LATEST } from "@repo/app/documents/components/detail-design/artifact-version-control";
import { DOCUMENT_EDITOR_DETAILS_TEST_ID } from "@repo/app/documents/components/document-editor-details";
import { DocumentEditor } from "@repo/app/documents/editors/documents/detail/document-editor";
import { IssueEditor } from "@repo/app/documents/editors/issues/detail/issue-editor";
import { IssueCanvasRegion } from "@repo/app/issues/components/detail-v2/issue-canvas-sections";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import { DETAILS_TAB_ASSOCIATED_TITLE } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import type { FeatureFlagAdapter } from "@repo/app/shared/feature-flags/feature-flag-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, test, vi } from "vitest";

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
vi.mock("@repo/app/documents/components/collaborative-editor-body", () => ({
  CollaborativeEditorBody: ({
    headerContent,
  }: {
    headerContent?: ReactNode;
  }) => (
    <div>
      {headerContent}
      <button type="button">{EDIT_BODY}</button>
    </div>
  ),
}));
vi.mock("@repo/app/documents/components/document-sessions-tab", () => ({
  DocumentSessionsTab: () => null,
}));
vi.mock("@repo/app/documents/components/document-shell-activity", () => ({
  DocumentShellActivity: () => null,
}));
vi.mock("@repo/app/documents/components/move-entity-dialog", () => ({
  MoveEntityDialog: () => null,
}));
vi.mock(
  "@repo/app/documents/components/comments/document-artifact-comments-pane",
  () => ({ DocumentArtifactCommentsPane: () => null })
);
vi.mock(
  "@repo/app/documents/components/editor/editable-document-title",
  () => ({
    EditableDocumentTitle: () => null,
  })
);
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: null, isLoading: false }),
  useOrganizationUsers: () => ({ data: [] }),
}));

const RETIRED_SECTION_TITLES = ["Context", "Plan", "Build"];

const EDIT_BODY = "Edit body";
const VERSION_CONTROL = /version/i;
const DUE_DATE_CONTROL = /Due date/;
const SUB_ISSUE_LINE = /^Sub-issue of/;
const PARENT_HREF = /\/documents\/ISS-80$/;
const LATEST_VERSION = 4;
const RESTORE_VERSION = "Restore Version";
const PUBLISH = "Publish";
const ANY_DOWNLOAD_CONTROL = /^Download /;
const ANY_DELETE_CONTROL = /^Delete /;

describe("IssueEditor Details tab (ISS-12860)", () => {
  test("draws the shared Associated artifacts table and none of the retired sections", async () => {
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: "/artifact-links/resolved",
            respond: () => ({ items: [] }),
          },
        ]}
      >
        <IssueEditor
          currentVersion={4}
          document={documentDetail({ type: DocumentType.Feature })}
          onVersionChange={vi.fn()}
        />
      </AppCoreStoryProviders>
    );
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    const details = screen.getByTestId(DOCUMENT_EDITOR_DETAILS_TEST_ID);

    expect(
      await within(details).findByText(DETAILS_TAB_ASSOCIATED_TITLE)
    ).toBeInTheDocument();
    for (const title of RETIRED_SECTION_TITLES) {
      expect(within(details).queryByText(title)).toBeNull();
    }
  });
});

describe("IssueEditor Issues v2 canvas (ISS-13436)", () => {
  function renderIssueEditor({
    activityItems = [],
    currentVersion = LATEST_VERSION,
    links = [],
    slug = "PRD-7",
    featureFlagAdapter,
  }: {
    activityItems?: readonly ArtifactActivityFeedItem[];
    currentVersion?: number;
    links?: readonly ArtifactLinkWithEndpoints[];
    slug?: string;
    featureFlagAdapter?: FeatureFlagAdapter;
  } = {}) {
    const editor = (
      <IssueEditor
        currentVersion={currentVersion}
        document={documentDetail({ slug, type: DocumentType.Feature })}
        onVersionChange={vi.fn()}
      />
    );
    return render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: "/artifact-links/resolved",
            respond: () => ({ items: links }),
          },
          {
            method: "GET",
            path: `/documents/${DOCUMENT_ID}/activity`,
            respond: () => ({ items: activityItems, nextCursor: null }),
          },
        ]}
      >
        {featureFlagAdapter ? (
          <FeatureFlagAdapterProvider adapter={featureFlagAdapter}>
            {editor}
          </FeatureFlagAdapterProvider>
        ) : (
          editor
        )}
      </AppCoreStoryProviders>
    );
  }

  const PARENT_LINK = resolvedLink(
    "l-parent",
    LinkType.Produces,
    linkEndpoint({
      id: "issue-0",
      name: "Checkout epic",
      slug: "ISS-80",
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    }),
    linkEndpoint({
      id: DOCUMENT_ID,
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    })
  );

  test("draws the DI-13 issue toolbar and the Branch section on the Artifact tab with no flag assignment", async () => {
    renderIssueEditor();
    expect(
      screen.getByRole("region", { name: IssueCanvasRegion.Toolbar })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("region", { name: IssueCanvasRegion.Branch })
    ).toBeInTheDocument();
  });

  test("draws the Issue canvas while every flag is still unresolved, with no loading hold", () => {
    const adapter: FeatureFlagAdapter = {
      useFeatureFlagEnabled: () => false,
      useFeatureFlagResolved: () => false,
    };
    renderIssueEditor({ featureFlagAdapter: adapter });
    expect(
      screen.getByRole("region", { name: IssueCanvasRegion.Toolbar })
    ).toBeInTheDocument();
  });

  test("states the issue due date once in the editable toolbar", () => {
    renderIssueEditor();
    const toolbar = screen.getByRole("region", {
      name: IssueCanvasRegion.Toolbar,
    });
    expect(within(toolbar).queryByText("Due date")).toBeNull();
    expect(
      within(toolbar).getByRole("button", { name: DUE_DATE_CONTROL })
    ).toBeInTheDocument();
  });

  test("says which issue it is a sub-issue of, under the title (DI-13)", async () => {
    renderIssueEditor({ links: [PARENT_LINK] });

    const line = (await screen.findByText(SUB_ISSUE_LINE)).closest("p");
    expect(line).not.toBeNull();
    expect(
      within(line as HTMLElement).getByRole("link", {
        name: "ISS-80 Checkout epic",
      })
    ).toHaveAttribute("href", expect.stringMatching(PARENT_HREF));
  });

  test("draws a 'commented' entry as a comment row in the Activity summary", async () => {
    renderIssueEditor({
      activityItems: [
        {
          id: "comment:thread-1",
          source: ActivityFeedItemSource.Comment,
          action: null,
          actor: { kind: ActivityFeedActorKind.Human, id: "user-1" },
          before: null,
          after: null,
          payload: {
            threadId: "thread-1",
            surface: CommentSurface.DocumentDetail,
          },
          createdAt: new Date("2026-10-08T09:00:00Z"),
        },
      ],
    });

    const summary = await screen.findByRole("region", {
      name: IssueCanvasRegion.ActivitySummary,
    });
    const link = await within(summary).findByRole("link", {
      name: "View comment",
    });
    expect(link.getAttribute("href")).toContain(
      "tab=artifact&comment=thread-1"
    );
  });

  test("keeps editing controls in the issue toolbar on an editable version (A2)", async () => {
    renderIssueEditor();

    const toolbar = screen.getByRole("region", {
      name: IssueCanvasRegion.Toolbar,
    });
    const inToolbar = await within(toolbar).findAllByRole("button", {
      name: VERSION_CONTROL,
    });
    expect(inToolbar.length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("button", { name: VERSION_CONTROL })
    ).toHaveLength(inToolbar.length);
  });

  test("AC-1/AC-2/AC-5: puts the version controls in the details toolbar and not in the edit bar while editing", async () => {
    renderIssueEditor();

    const toolbar = screen.getByRole("region", {
      name: IssueCanvasRegion.Toolbar,
    });
    const editBar = await within(toolbar).findByRole("toolbar", {
      name: ARTIFACT_EDIT_BAR_LABEL,
    });
    const restore = within(toolbar).getByRole("button", {
      name: RESTORE_VERSION,
    });
    const publish = within(toolbar).getByRole("button", { name: PUBLISH });
    const right = toolbarRightGroup(toolbar);

    expect(right.contains(restore)).toBe(true);
    expect(right.contains(publish)).toBe(true);
    expect(editBar.contains(restore)).toBe(false);
    expect(editBar.contains(publish)).toBe(false);
    expect(
      within(editBar).queryAllByRole("button", { name: VERSION_CONTROL })
    ).toHaveLength(0);
  });

  test("AC-1/AC-5: keeps the version controls in the details toolbar on an older version (not editing), with no edit bar", async () => {
    renderIssueEditor({
      currentVersion: LATEST_VERSION - 2,
    });

    const toolbar = screen.getByRole("region", {
      name: IssueCanvasRegion.Toolbar,
    });
    const restore = await within(toolbar).findByRole("button", {
      name: RESTORE_VERSION,
    });
    const backToLatest = within(toolbar).getByRole("button", {
      name: ARTIFACT_VERSION_BACK_TO_LATEST,
    });

    const right = toolbarRightGroup(toolbar);

    expect(right.contains(restore)).toBe(true);
    expect(right.contains(backToLatest)).toBe(true);
    const editBars = screen.queryAllByRole("toolbar", {
      name: ARTIFACT_EDIT_BAR_LABEL,
    });
    expect(editBars).toHaveLength(0);
  });

  test("AC-3: keeps the latest version's Restore Version confirmation in the details toolbar, outside the edit bar", async () => {
    renderIssueEditor();

    const toolbar = screen.getByRole("region", {
      name: IssueCanvasRegion.Toolbar,
    });
    const restore = await within(toolbar).findByRole("button", {
      name: RESTORE_VERSION,
    });
    const editBar = within(toolbar).getByRole("toolbar", {
      name: ARTIFACT_EDIT_BAR_LABEL,
    });
    expect(editBar.contains(restore)).toBe(false);
    fireEvent.click(restore);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  });

  test("puts an issue under Issues in the breadcrumb with no flag assignment (A3)", () => {
    renderIssueEditor({ slug: "ISS-81" });
    const trail = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(within(trail).getByRole("link", { name: "Issues" })).toBeVisible();
  });
});

describe("IssueEditor attached files (ISS-14370)", () => {
  const ATTACHED_FILE: FileAttachment = {
    artifactId: DOCUMENT_ID,
    createdAt: "2026-11-17T00:00:00.000Z",
    createdById: "user-1",
    filename: "handoff-notes.pdf",
    id: "attachment-1",
    mimeType: "application/pdf",
    purpose: AttachmentPurpose.Context,
    sizeBytes: 2048,
  };

  function renderIssueWithAttachments(attachments: readonly FileAttachment[]) {
    const reads: URLSearchParams[] = [];
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: "/artifact-links/resolved",
            respond: () => ({ items: [] }),
          },
          {
            method: "GET",
            path: `/documents/${DOCUMENT_ID}/activity`,
            respond: () => ({ items: [], nextCursor: null }),
          },
          {
            method: "GET",
            path: `/documents/${DOCUMENT_ID}/attachments`,
            respond: ({ searchParams }) => {
              reads.push(searchParams);
              return searchParams.get("purpose") ===
                AttachmentPurposeSelector.Context
                ? attachments
                : [];
            },
          },
        ]}
      >
        <IssueEditor
          currentVersion={LATEST_VERSION}
          document={documentDetail({ type: DocumentType.Feature })}
          onVersionChange={vi.fn()}
        />
      </AppCoreStoryProviders>
    );
    return reads;
  }

  test("AC-10 an issue lists its attached files beside its canvas, with download and delete", async () => {
    renderIssueWithAttachments([ATTACHED_FILE]);

    expect(
      await screen.findByRole("button", {
        name: `Download ${ATTACHED_FILE.filename}`,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: `Delete ${ATTACHED_FILE.filename}`,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: IssueCanvasRegion.Toolbar })
    ).toBeInTheDocument();
  });

  test("AC-10 an issue with no attached files draws no row, as on other documents", async () => {
    const reads = renderIssueWithAttachments([]);

    await waitFor(() => expect(reads).toHaveLength(2));
    await screen.findByRole("region", { name: IssueCanvasRegion.Branch });
    expect(
      screen.queryByRole("button", { name: ANY_DOWNLOAD_CONTROL })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: ANY_DELETE_CONTROL })
    ).toBeNull();
  });
});

describe("Details links read, by editor (ISS-13609 review)", () => {
  async function openDetailsAndCollectReads(
    editor: ReactNode
  ): Promise<URLSearchParams[]> {
    const reads: URLSearchParams[] = [];
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: "/artifact-links/resolved",
            respond: ({ searchParams }) => {
              reads.push(searchParams);
              return { items: [] };
            },
          },
          {
            method: "GET",
            path: `/documents/${DOCUMENT_ID}/activity`,
            respond: () => ({ items: [], nextCursor: null }),
          },
        ]}
      >
        {editor}
      </AppCoreStoryProviders>
    );
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    await within(
      screen.getByTestId(DOCUMENT_EDITOR_DETAILS_TEST_ID)
    ).findByText(DETAILS_TAB_ASSOCIATED_TITLE);
    return reads;
  }

  test("Details shares the Issue canvas's measured read", async () => {
    const reads = await openDetailsAndCollectReads(
      <IssueEditor
        currentVersion={4}
        document={documentDetail({ type: DocumentType.Feature })}
        onVersionChange={vi.fn()}
      />
    );

    expect(reads).toHaveLength(1);
    expect(reads[0]?.get("branchMeasurements")).toBe("true");
  });

  test("Details asks for no branch measurements where no Issue canvas renders", async () => {
    const reads = await openDetailsAndCollectReads(
      <DocumentEditor
        currentVersion={4}
        document={documentDetail({ type: DocumentType.Doc })}
        onVersionChange={vi.fn()}
      />
    );

    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(read.has("branchMeasurements")).toBe(false);
    }
  });
});
