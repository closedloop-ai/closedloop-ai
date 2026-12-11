import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  documents: vi.fn(),
  issues: vi.fn(),
}));

vi.mock("@repo/app/issues/components/issues-index-view", () => ({
  IssuesIndexView: (props: unknown) => {
    captured.issues(props);
    return null;
  },
}));
vi.mock("@repo/app/documents/components/index/documents-index-surface", () => ({
  DocumentsIndexSurface: (props: unknown) => {
    captured.documents(props);
    return null;
  },
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/org${path}`,
}));

import { DocumentsPageSurface } from "../app/(authenticated)/[orgSlug]/documents/components/documents-page-surface";
import IssuesPage from "../app/(authenticated)/[orgSlug]/issues/page";

afterEach(cleanup);

describe("web Documents and Issues hosts render nested rows", () => {
  it("passes nestedRows from the Issues page", () => {
    render(<IssuesPage />);
    expect(captured.issues).toHaveBeenCalledWith(
      expect.objectContaining({ nestedRows: true })
    );
  });

  it("passes nestedRows from the Documents page surface", () => {
    render(<DocumentsPageSurface />);
    expect(captured.documents).toHaveBeenCalledWith(
      expect.objectContaining({ nestedRows: true })
    );
  });
});
