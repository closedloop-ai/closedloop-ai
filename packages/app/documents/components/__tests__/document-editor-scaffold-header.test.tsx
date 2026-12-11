import { CollaboratorArtifactType } from "@repo/api/src/types/artifact-collaborators";
import { Priority } from "@repo/api/src/types/common";
import {
  type DocumentDetail,
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { CommentsPaneToggleLabel } from "@repo/app/shared/components/comments/comments-pane-toggle";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { artifactFavoriteKeys } from "../../hooks/artifact-favorite-keys";
import { documentPageCrumbLabel } from "../../lib/document-breadcrumbs";
import { DocumentDetailActionLabel } from "../../lib/document-detail-actions";
import { DocumentEditorScaffold } from "../document-editor-scaffold";

const probes = vi.hoisted(() => ({
  moveDialogOpen: [] as boolean[],
  redirectPaths: [] as string[],
  handleDelete: vi.fn(async () => true),
  handleDownload: vi.fn(),
  handleCopy: vi.fn(),
  restoreVersion: vi.fn(),
  readCollaborators: vi.fn((_request: unknown) => ({ isPending: true })),
}));

vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../comments/document-artifact-comments-pane", () => ({
  DocumentArtifactCommentsPane: () => null,
}));
vi.mock("../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../move-entity-dialog", () => ({
  MoveEntityDialog: ({ open }: { open: boolean }) => {
    probes.moveDialogOpen.push(open);
    return null;
  },
}));
vi.mock("../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: null, isLoading: false }),
  useOrganizationUsers: () => ({ data: [], isLoading: false }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: probes.readCollaborators,
}));
vi.mock("../../hooks/use-document-actions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../hooks/use-document-actions")>();
  return {
    useDocumentActions: (
      config: Parameters<typeof actual.useDocumentActions>[0]
    ) => {
      probes.redirectPaths.push(config.redirectPath);
      return {
        ...actual.useDocumentActions(config),
        handleDelete: probes.handleDelete,
        handleDownload: probes.handleDownload,
        handleCopy: probes.handleCopy,
      };
    },
  };
});
vi.mock("../../hooks/use-document-content", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../hooks/use-document-content")>();
  return {
    useDocumentContent: (
      config: Parameters<typeof actual.useDocumentContent>[0]
    ) => ({
      ...actual.useDocumentContent(config),
      restoreVersion: probes.restoreVersion,
    }),
  };
});

const MORE_OPTIONS = "More options";

const TYPES: ReadonlyArray<readonly [DocumentType, string, string]> = [
  [DocumentType.Prd, "PRD-3", "Checkout redesign"],
  [DocumentType.ImplementationPlan, "PLN-4", "Checkout rollout"],
  [DocumentType.Feature, "ISS-5", "Fix the cart"],
  [DocumentType.Doc, "DOC-6", "Release notes"],
  [DocumentType.Template, "TPL-7", "PRD template"],
];

describe.each(TYPES)(
  "DocumentEditorScaffold header on a %s",
  (type, slug, title) => {
    beforeEach(() => {
      probes.moveDialogOpen.length = 0;
      probes.redirectPaths.length = 0;
      probes.handleDelete.mockClear();
      probes.handleDownload.mockClear();
      probes.handleCopy.mockClear();
      probes.restoreVersion.mockClear();
    });

    const document = documentDetail({ type, slug, title });

    function renderScaffold(currentVersion = 2) {
      const navigation = createMemoryNavigation({ orgSlug: "acme" });
      render(
        <AppCoreStoryProviders
          navigationAdapter={navigation.adapter}
          queryData={[[artifactFavoriteKeys.list(), []]]}
        >
          <DocumentEditorScaffold
            currentVersion={currentVersion}
            deleteDialogTitle={`${type} dialog`}
            document={document}
            onVersionChange={vi.fn()}
          />
        </AppCoreStoryProviders>
      );
    }

    async function openMenu() {
      await userEvent.click(screen.getByRole("button", { name: MORE_OPTIONS }));
      return screen.findAllByRole("menuitem");
    }

    async function chooseAction(label: DocumentDetailActionLabel) {
      await openMenu();
      await userEvent.click(screen.getByRole("menuitem", { name: label }));
    }

    it("names the page heading by the slug and title", () => {
      renderScaffold();

      expect(
        screen.getByRole("heading", {
          level: 1,
          name: documentPageCrumbLabel(document),
        })
      ).toBeInTheDocument();
    });

    it("offers four actions on the latest version", async () => {
      renderScaffold();

      expect((await openMenu()).map((item) => item.textContent)).toEqual([
        DocumentDetailActionLabel.ExportMarkdown,
        DocumentDetailActionLabel.CopyMarkdown,
        DocumentDetailActionLabel.MoveToProject,
        DocumentDetailActionLabel.Delete,
      ]);
    });

    it("adds Restore Version while an older version is viewed", async () => {
      renderScaffold(1);

      expect((await openMenu()).map((item) => item.textContent)).toEqual([
        DocumentDetailActionLabel.ExportMarkdown,
        DocumentDetailActionLabel.CopyMarkdown,
        DocumentDetailActionLabel.RestoreVersion,
        DocumentDetailActionLabel.MoveToProject,
        DocumentDetailActionLabel.Delete,
      ]);
    });

    it("opens the move dialog from Move to Project", async () => {
      renderScaffold();
      expect(probes.moveDialogOpen.at(-1)).toBe(false);

      await chooseAction(DocumentDetailActionLabel.MoveToProject);

      expect(probes.moveDialogOpen.at(-1)).toBe(true);
    });

    it("confirms Delete before deleting, and redirects to the Documents list", async () => {
      renderScaffold();

      await chooseAction(DocumentDetailActionLabel.Delete);
      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog).getByText(`Delete ${type} dialog`)
      ).toBeInTheDocument();
      expect(probes.handleDelete).not.toHaveBeenCalled();

      await userEvent.click(
        within(dialog).getByRole("button", {
          name: DocumentDetailActionLabel.Delete,
        })
      );

      expect(probes.handleDelete).toHaveBeenCalledTimes(1);
      expect(probes.redirectPaths.at(-1)).toBe("/acme/documents");
    });

    it("exports and copies the Markdown", async () => {
      renderScaffold();

      await chooseAction(DocumentDetailActionLabel.ExportMarkdown);
      await chooseAction(DocumentDetailActionLabel.CopyMarkdown);

      expect(probes.handleDownload).toHaveBeenCalledTimes(1);
      expect(probes.handleCopy).toHaveBeenCalledTimes(1);
    });

    it("restores the viewed version", async () => {
      renderScaffold(1);

      await chooseAction(DocumentDetailActionLabel.RestoreVersion);

      expect(probes.restoreVersion).toHaveBeenCalledTimes(1);
    });

    it("reads this document's collaborators for the tab row", () => {
      renderScaffold();

      expect(probes.readCollaborators).toHaveBeenCalledWith({
        artifactType: CollaboratorArtifactType.Document,
        artifactIds: [document.id],
        enabled: true,
      });
    });

    it("toggles the comments rail", async () => {
      renderScaffold();

      await userEvent.click(
        screen.getByRole("button", { name: CommentsPaneToggleLabel.Hide })
      );

      expect(
        screen.getByRole("button", { name: CommentsPaneToggleLabel.Show })
      ).toHaveAttribute("aria-expanded", "false");
    });
  }
);

function documentDetail({
  type,
  slug,
  title,
}: Pick<DocumentDetail, "type" | "slug" | "title">): DocumentDetail {
  const now = new Date("2026-10-01T09:00:00.000Z");
  const id = `${slug.toLowerCase()}-id`;
  return {
    id,
    organizationId: "org-1",
    projectId: null,
    type,
    title,
    slug,
    fileName: null,
    status: DocumentStatus.Draft,
    priority: Priority.Medium,
    latestVersion: 2,
    latestVersionContent: "Version two.",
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
      id: `${id}-version`,
      documentId: id,
      version: 2,
      content: "Version two.",
      createdById: "user-1",
      createdAt: now,
    },
  };
}
