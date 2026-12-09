// @vitest-environment jsdom
import { DocumentsIndexSurface } from "@repo/app/documents/components/index/documents-index-surface";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
}));
vi.mock(
  "@repo/app/documents/components/index/documents-universal-index-view",
  () => ({
    DocumentsUniversalIndexView: ({ nestedRows }: { nestedRows?: boolean }) => (
      <div
        data-nested-rows={String(nestedRows)}
        data-testid="universal-documents-list"
      />
    ),
  })
);
vi.mock("@repo/app/documents/components/index/documents-create-action", () => ({
  DocumentsCreateAction: ({ label }: { label: string }) => (
    <button type="button">{label}</button>
  ),
  DocumentsCreateProvider: ({ children }: { children: ReactNode }) => children,
}));

it("renders the universal list and creation action without feature flag assignments", () => {
  render(
    <DocumentsIndexSurface nestedRows renderHeader={(action) => action} />
  );
  expect(screen.getByTestId("universal-documents-list")).toHaveAttribute(
    "data-nested-rows",
    "true"
  );
  expect(
    screen.getByRole("button", { name: "Add document" })
  ).toBeInTheDocument();
});
