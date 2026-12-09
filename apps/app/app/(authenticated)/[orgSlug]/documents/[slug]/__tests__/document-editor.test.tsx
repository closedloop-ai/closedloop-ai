import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import { DocumentDetailErrorBoundary } from "@repo/app/documents/components/document-detail-error-boundary";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(authenticated)/components/mobile-search-overlay", () => ({
  MobileSearchOverlay: () => null,
}));

vi.mock("@repo/app/documents/editors/prds/detail/prd-editor", () => ({
  PRDEditor: () => <div data-testid="prd-editor" />,
}));
vi.mock(
  "@repo/app/documents/editors/implementation-plans/detail/plan-editor",
  () => ({ PlanEditor: () => <div data-testid="plan-editor" /> })
);
vi.mock("@repo/app/documents/editors/issues/detail/issue-editor", () => ({
  IssueEditor: () => <div data-testid="issue-editor" />,
}));
vi.mock("@repo/app/documents/editors/documents/detail/document-editor", () => ({
  DocumentEditor: () => <div data-testid="doc-editor" />,
}));

import { DocumentEditor } from "../document-editor";

function documentOf(type: DocumentType): DocumentDetail {
  return { id: "doc-1", slug: "DOC-1", type } as unknown as DocumentDetail;
}

function renderEditor(type: DocumentType) {
  return render(
    <DocumentDetailErrorBoundary reportException={reportException}>
      <DocumentEditor
        currentVersion={1}
        document={documentOf(type)}
        onVersionChange={vi.fn()}
      />
    </DocumentDetailErrorBoundary>
  );
}

const reportException = vi.fn();

const NOT_FOUND_HEADING = "Page not found";

afterEach(() => {
  vi.clearAllMocks();
});

describe("web DocumentEditor (/documents/[slug])", () => {
  it("mounts the editor the shared dispatcher picks for the document", () => {
    renderEditor(DocumentType.Prd);

    expect(screen.getByTestId("prd-editor")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: NOT_FOUND_HEADING })
    ).not.toBeInTheDocument();
  });

  it("renders not-found for a Template, without reporting a crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderEditor(DocumentType.Template);

    expect(
      screen.getByRole("heading", { name: NOT_FOUND_HEADING })
    ).toBeVisible();
    expect(reportException).not.toHaveBeenCalled();
  });
});
