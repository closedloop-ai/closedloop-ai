import { DocumentStatus } from "@repo/api/src/types/document";
import { ACTIVITY_QUERY_DATA } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import {
  ARTIFACT_EDIT_BAR_LABEL,
  DOCUMENT_TOOLBAR_LABEL,
} from "@repo/app/documents/components/artifact-canvas-toolbar";
import { documentPageCrumbLabel } from "@repo/app/documents/lib/document-breadcrumbs";
import { DocumentDetailActionLabel } from "@repo/app/documents/lib/document-detail-actions";
import { LINKED_ARTIFACT_STATUS_COLUMN_LABEL } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import { LINKED_ARTIFACT_ISSUES_GROUP } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { DocumentEditorContainer } from "@/app/(authenticated)/[orgSlug]/documents/[slug]/document-editor-container";
import AuthenticatedErrorBoundary from "@/app/(authenticated)/error";
import AuthenticatedNotFound from "@/app/(authenticated)/not-found";
import { DocumentRoutePage, documentRoute } from "./document-route-page";
import {
  artifactLinksFixture,
  docDetailFixture,
  docRelatedIssueLinksFixture,
  documentTabRoute,
  issuePlanLinkFixture,
  pendingBySlugRoute,
} from "./fixtures/document-detail-fixtures";
import {
  DOCUMENT_COMMENTED_PASSAGE,
  documentAttachments,
  documentScenarioRoutes,
  documentTextComment,
} from "./fixtures/document-page-fixtures";
import { LivePage } from "./live-page";
import { expectActiveNavItem, withLiveRoute } from "./live-route";

// No controls: each story is a fixture state of the composed page.

const meta = {
  title: "Surfaces/Artifacts/Documents/Document Detail",
  tags: ["preview"],
  decorators: [withLiveRoute],
  render: () => (
    <DocumentRoutePage
      activePath="/documents"
      container={DocumentEditorContainer}
      slug={docDetailFixture.slug}
    />
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: documentRoute("documents", docDetailFixture.slug),
    appCore: {
      apiRoutes: documentScenarioRoutes(),
      queryData: ACTIVITY_QUERY_DATA,
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

const ATTACH_FILES = { name: "Attach files" } as const;
const COMMENTS_RAIL = { name: "Comments" } as const;
const COMMENTS_TOGGLE_RE = /comments rail$/;
const MORE_OPTIONS = { name: "More options" } as const;
const PUBLISH = { name: "Publish" } as const;
const SELECT_VERSION = { name: "Select version" } as const;
const VERSION_1 = /^v1/;

const SETTLED = { timeout: 10_000 } as const;

async function actionsMenuEntries(canvasElement: HTMLElement) {
  await userEvent.click(
    within(canvasElement).getByRole("button", MORE_OPTIONS)
  );
  const items = await within(canvasElement.ownerDocument.body).findAllByRole(
    "menuitem"
  );
  const entries = items.map((item) => item.textContent);
  await userEvent.keyboard("{Escape}");
  return entries;
}

async function editorReady(canvasElement: HTMLElement) {
  await within(canvasElement).findByRole(
    "complementary",
    COMMENTS_RAIL,
    SETTLED
  );
  const toolbar = await within(canvasElement).findByRole(
    "region",
    { name: DOCUMENT_TOOLBAR_LABEL },
    SETTLED
  );
  await within(toolbar).findByRole("button", PUBLISH, SETTLED);
  return toolbar;
}

const BLANK_DOCUMENT_ROUTES = documentScenarioRoutes({
  attachments: [],
  document: {
    ...docDetailFixture,
    latestVersion: 1,
    latestVersionContent: "",
    status: DocumentStatus.Draft,
    title: "Release checklist",
    version: { ...docDetailFixture.version, content: "", version: 1 },
  },
  threads: [],
});

export const Default: Story = {
  parameters: { storySweep: { timeoutMs: 10_000 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const titles = await canvas.findAllByRole(
      "heading",
      { level: 1, name: documentPageCrumbLabel(docDetailFixture) },
      SETTLED
    );
    await expect(titles[0]).toBeVisible();
    await expectActiveNavItem(canvasElement, "Documents");
    const tablist = canvas.getByRole("tablist", {
      name: "Artifact detail sections",
    });
    await expect(
      within(tablist)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Artifact", "Sessions", "Details", "Activity"]);
    const toolbar = within(await editorReady(canvasElement));

    await expect(
      canvas.getByRole("button", { name: "Add to favorites" })
    ).toBeVisible();
    await expect(await actionsMenuEntries(canvasElement)).toEqual([
      DocumentDetailActionLabel.ExportMarkdown,
      DocumentDetailActionLabel.CopyMarkdown,
      DocumentDetailActionLabel.MoveToProject,
      DocumentDetailActionLabel.Delete,
    ]);
    await expect(
      within(
        toolbar.getByRole("toolbar", { name: ARTIFACT_EDIT_BAR_LABEL })
      ).getByRole("button", { name: "Bold" })
    ).toBeVisible();

    await expect(toolbar.getByRole("button", ATTACH_FILES)).toBeInTheDocument();
    for (const { filename } of documentAttachments) {
      await expect(
        await canvas.findByText(filename, {}, SETTLED)
      ).toBeInTheDocument();
    }
    await expect(
      canvas.getByRole("complementary", COMMENTS_RAIL)
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: COMMENTS_TOGGLE_RE })
    ).toBeInTheDocument();

    await userEvent.click(canvas.getByRole("tab", { name: "Details" }));
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
    await userEvent.click(canvas.getByRole("tab", { name: "Artifact" }));

    await userEvent.click(canvas.getByRole("button", SELECT_VERSION));
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole("menuitem", {
        name: VERSION_1,
      })
    );
    await expect(
      await canvas.findByRole("button", SELECT_VERSION, SETTLED)
    ).toHaveTextContent("v1");
    await expect(await actionsMenuEntries(canvasElement)).toContain(
      DocumentDetailActionLabel.RestoreVersion
    );
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        pendingBySlugRoute(docDetailFixture),
        ...documentScenarioRoutes(),
      ],
    },
  },
};

export const ErrorState: Story = {
  name: "Error",
  render: () => (
    <LivePage activePath="/documents">
      <AuthenticatedErrorBoundary
        error={DOCUMENT_READ_ERROR}
        reset={retryNoop}
      />
    </LivePage>
  ),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole("heading", { level: 1 })
    ).toBeVisible();
  },
};

export const NotFound: Story = {
  render: () => (
    <LivePage activePath="/documents">
      <AuthenticatedNotFound />
    </LivePage>
  ),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole("heading", { level: 1 })
    ).toBeVisible();
  },
};

export const BlankDocument: Story = {
  parameters: { appCore: { apiRoutes: BLANK_DOCUMENT_ROUTES } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toolbar = within(await editorReady(canvasElement));
    await expect(toolbar.getByRole("button", ATTACH_FILES)).toBeInTheDocument();
    await expect(toolbar.getByRole("button", PUBLISH)).toBeDisabled();
    for (const { filename } of documentAttachments) {
      await expect(canvas.queryByText(filename)).toBeNull();
    }
  },
};

export const UnsavedChanges: Story = {
  parameters: { appCore: { apiRoutes: BLANK_DOCUMENT_ROUTES } },
  play: async ({ canvasElement }) => {
    const toolbar = within(await editorReady(canvasElement));
    await expect(toolbar.getByRole("button", PUBLISH)).toBeDisabled();
    await userEvent.click(
      toolbar.getByRole("button", { name: "Paste Markdown" })
    );
    const dialog = within(
      await within(canvasElement.ownerDocument.body).findByRole("dialog", {
        name: "Paste Markdown",
      })
    );
    await userEvent.type(
      dialog.getByRole("textbox"),
      "Cut the release branch."
    );
    await userEvent.click(dialog.getByRole("button", { name: "Set Content" }));
    await waitFor(
      () =>
        expect(
          within(canvasElement).getByRole("button", PUBLISH)
        ).toBeEnabled(),
      SETTLED
    );
  },
};

export const TextComment: Story = {
  parameters: {
    appCore: {
      apiRoutes: documentScenarioRoutes({ threads: [documentTextComment] }),
    },
  },
  play: async ({ canvasElement }) => {
    const rail = await within(canvasElement).findByRole(
      "complementary",
      COMMENTS_RAIL,
      SETTLED
    );
    await expect(
      await within(rail).findByText(DOCUMENT_COMMENTED_PASSAGE, {}, SETTLED)
    ).toBeVisible();
  },
};

export const OlderVersion: Story = {
  parameters: {
    liveRoute: documentRoute("documents", docDetailFixture.slug, 1),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole(
      "region",
      { name: DOCUMENT_TOOLBAR_LABEL },
      SETTLED
    );
    await expect(
      await canvas.findByRole("button", SELECT_VERSION, SETTLED)
    ).toHaveTextContent("v1");
    await expect(canvas.queryByRole("button", { name: "Bold" })).toBeNull();
    await expect(canvas.queryByRole("button", PUBLISH)).toBeNull();
    await expect(await actionsMenuEntries(canvasElement)).toContain(
      DocumentDetailActionLabel.RestoreVersion
    );
  },
};

export const SessionsTab: Story = {
  parameters: {
    liveRoute: documentTabRoute(
      "documents",
      docDetailFixture.slug,
      ArtifactDetailTab.Sessions
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Sessions", selected: true },
        SETTLED
      )
    ).toBeInTheDocument();

    await expect(
      await canvas.findByRole("complementary", COMMENTS_RAIL, SETTLED)
    ).toBeInTheDocument();
  },
};

/**
 * Opened on Details: Artifact details, Document details (Current version
 * alone, PRD-799), Custom fields and Associated artifacts. No comments rail.
 * The Issues the guide produced state their own Status and Assignee, one of
 * them unassigned, and no Relationship (ISS-14863). The done issue is linked
 * twice (Produces and Related to) and draws one row.
 */
export const DetailsTab: Story = {
  parameters: {
    liveRoute: documentTabRoute(
      "documents",
      docDetailFixture.slug,
      ArtifactDetailTab.Details
    ),
    appCore: {
      apiRoutes: documentScenarioRoutes({
        links: [
          ...artifactLinksFixture,
          issuePlanLinkFixture,
          ...docRelatedIssueLinksFixture,
        ],
      }),
      queryData: ACTIVITY_QUERY_DATA,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const issues = await canvas.findByRole(
      "region",
      { name: LINKED_ARTIFACT_ISSUES_GROUP.heading },
      SETTLED
    );
    for (const word of ["Done", "In progress", "Todo", "Unassigned"]) {
      await expect(within(issues).getAllByText(word)[0]).toBeVisible();
    }
    await expect(
      within(issues).getByText(LINKED_ARTIFACT_STATUS_COLUMN_LABEL)
    ).toBeVisible();
    await expect(within(issues).queryByText("Relationship")).toBeNull();
    await expect(within(issues).getAllByText("ISS-11399")).toHaveLength(1);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Details", selected: true },
        SETTLED
      )
    ).toBeInTheDocument();
    await expect(
      await canvas.findByRole("group", { name: "Current version" }, SETTLED)
    ).toBeVisible();
    await expect(canvas.queryByRole("button", ATTACH_FILES)).toBeNull();
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
  },
};

export const ActivityTab: Story = {
  parameters: {
    liveRoute: documentTabRoute(
      "documents",
      docDetailFixture.slug,
      ArtifactDetailTab.Activity
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Activity", selected: true },
        SETTLED
      )
    ).toBeInTheDocument();
    await expect(
      await canvas.findByRole("list", { name: "Activity" }, SETTLED)
    ).toBeVisible();
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
};

const DOCUMENT_READ_ERROR = new Error("Document read failed");

function retryNoop() {}
