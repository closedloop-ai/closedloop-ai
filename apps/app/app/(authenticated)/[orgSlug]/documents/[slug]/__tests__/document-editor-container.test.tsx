import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import { ApiError } from "@repo/app/shared/api/api-error";
import { ARTIFACT_LOADING_TITLE } from "@repo/app/shared/components/artifact-detail-shell/artifact-tab";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { useDocumentBySlug } = vi.hoisted(() => ({
  useDocumentBySlug: vi.fn(),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useDocumentBySlug: (slug: string, version: number | undefined) =>
    useDocumentBySlug(slug, version),
  useEnsureDocumentBySlug: () => vi.fn(),
}));
vi.mock("@repo/app/documents/hooks/use-document-version-cache", () => ({
  useReadLatestKnownDocumentVersion: () => vi.fn(),
  useSeedLatestDocumentBySlug: () => vi.fn(),
}));

const route = await vi.hoisted(async () => {
  const { createNextRouterHistory } = await import(
    "@/__tests__/helpers/next-router-history"
  );
  return createNextRouterHistory("/acme/documents/onboarding");
});
vi.mock("next/navigation", async () => {
  const { nextNavigationModuleFor } = await import(
    "@/__tests__/helpers/next-router-history"
  );
  return nextNavigationModuleFor(route);
});

vi.mock("../document-editor", () => ({
  DocumentEditor: ({
    document,
    currentVersion,
  }: {
    document: DocumentDetail;
    currentVersion: number;
  }) => (
    <div
      data-doc-id={document.id}
      data-testid="document-editor"
      data-version={currentVersion}
    />
  ),
}));

import { DocumentEditorContainer } from "../document-editor-container";

const DOCUMENT = {
  id: "doc-1",
  slug: "onboarding",
  type: DocumentType.Doc,
  latestVersion: 4,
  version: { version: 4, content: "hi" },
} as unknown as DocumentDetail;

afterEach(() => {
  vi.clearAllMocks();
});

describe("DocumentEditorContainer (ISS-4382)", () => {
  it("renders the detail page's loading structure while the query is loading", () => {
    useDocumentBySlug.mockReturnValue({ isLoading: true });

    render(<DocumentEditorContainer slug="onboarding" />);

    expect(screen.queryByTestId("document-editor")).not.toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: ARTIFACT_LOADING_TITLE })
    ).toBeInTheDocument();
  });

  it("renders the not-found screen when the query answers 404", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    useDocumentBySlug.mockReturnValue({
      isLoading: false,
      error: new ApiError("Not Found", 404),
      data: undefined,
    });

    render(<DocumentEditorContainer slug="onboarding" />);

    expect(
      screen.getByRole("heading", { name: "Page not found" })
    ).toBeVisible();
    expect(screen.queryByTestId("document-editor")).not.toBeInTheDocument();
  });

  it("renders the editor at the resolved latest version", () => {
    useDocumentBySlug.mockReturnValue({
      isLoading: false,
      error: null,
      data: DOCUMENT,
    });

    render(<DocumentEditorContainer slug="onboarding" />);

    const editor = screen.getByTestId("document-editor");
    expect(editor).toHaveAttribute("data-doc-id", "doc-1");
    expect(editor).toHaveAttribute("data-version", "4");
  });
});
