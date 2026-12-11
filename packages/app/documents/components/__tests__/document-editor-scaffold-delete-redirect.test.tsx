import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { DocumentEditorScaffold } from "../document-editor-scaffold";
import { DocumentHostProvider } from "../document-host-context";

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
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../../../users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../users/hooks/use-users")>()),
  useCurrentUser: () => ({ data: { id: "user-1" }, isLoading: false }),
}));

const capturedActionRedirects = vi.hoisted(() => [] as string[]);
vi.mock("../../hooks/use-document-actions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../hooks/use-document-actions")>();
  return {
    useDocumentActions: (
      config: Parameters<typeof actual.useDocumentActions>[0]
    ) => {
      capturedActionRedirects.push(config.redirectPath);
      return actual.useDocumentActions(config);
    },
  };
});

function createDocumentDetail(): DocumentDetail {
  const now = new Date("2026-06-12T00:00:00.000Z");
  return {
    id: "document-1",
    organizationId: "org-1",
    projectId: "project-1",
    type: DocumentType.Prd,
    title: "Delete redirect doc",
    slug: "PRD-1",
    fileName: null,
    status: "DRAFT",
    priority: "MEDIUM",
    latestVersion: 1,
    latestVersionContent: "",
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
      id: "version-1",
      documentId: "document-1",
      version: 1,
      content: "",
      createdById: "user-1",
      createdAt: now,
    },
  };
}

function renderScaffold(deleteRedirectPath?: string) {
  const scaffold = (
    <DocumentEditorScaffold
      currentVersion={1}
      deleteDialogTitle="PRD"
      document={createDocumentDetail()}
      onVersionChange={vi.fn()}
    />
  );
  return render(
    <AppCoreStoryProviders>
      {deleteRedirectPath === undefined ? (
        scaffold
      ) : (
        <DocumentHostProvider deleteRedirectPath={deleteRedirectPath}>
          {scaffold}
        </DocumentHostProvider>
      )}
    </AppCoreStoryProviders>
  );
}

describe("DocumentEditorScaffold delete redirect", () => {
  beforeEach(() => {
    capturedActionRedirects.length = 0;
  });

  test("returns to the Documents list when the host names none", () => {
    renderScaffold();

    expect(capturedActionRedirects.at(-1)).toBe("/org-test/documents");
  });

  test("returns to the host's path when the host names one", () => {
    renderScaffold("/documents");

    expect(capturedActionRedirects.at(-1)).toBe("/documents");
  });
});
