import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type { DocumentEditorScaffoldProps } from "@repo/app/documents/components/document-editor-scaffold-types";
import { render } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/acme/documents/onboarding",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ orgSlug: "acme", slug: "onboarding" }),
}));

const scaffoldProbe = vi.hoisted(() => ({
  props: undefined as DocumentEditorScaffoldProps | undefined,
}));
vi.mock("@repo/app/documents/components/document-editor-scaffold", () => ({
  DocumentEditorScaffold: (props: DocumentEditorScaffoldProps) => {
    scaffoldProbe.props = props;
    return null;
  },
}));

import { DocumentEditor } from "@repo/app/documents/editors/documents/detail/document-editor";

const DOC: DocumentDetail = {
  id: "doc-1",
  title: "Onboarding",
  slug: "onboarding",
  type: DocumentType.Doc,
  status: DocumentStatus.Draft,
  projectId: null,
  latestVersion: 1,
} as unknown as DocumentDetail;

function renderEditor(): DocumentEditorScaffoldProps {
  render(
    <DocumentEditor
      currentVersion={1}
      document={DOC}
      onVersionChange={vi.fn()}
    />
  );
  const props = scaffoldProbe.props;
  if (!props) {
    throw new Error("DocumentEditor did not mount the shared scaffold");
  }
  return props;
}

describe("DocumentEditor lean configuration wiring (ISS-8939)", () => {
  test("mounts the shared scaffold rather than a Document-only editor", () => {
    expect(renderEditor()).toBeDefined();
  });

  test("places the cursor in a blank latest version", () => {
    expect(renderEditor().focusBodyWhenEmpty).toBe(true);
  });

  test("names the artifact as a Document in its own delete copy", () => {
    expect(renderEditor().deleteDialogTitle).toBe("Document");
  });

  test("prompts a blank Document to be written, not described", () => {
    expect(renderEditor().emptyContentPlaceholder).toBe("Start writing...");
  });
});
