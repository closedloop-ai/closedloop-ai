import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { notFound } = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("next/navigation", () => ({
  notFound,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/documents",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

vi.mock("../../../components/header", () => ({
  Header: ({
    breadcrumbs,
    children,
  }: {
    breadcrumbs: { label: string }[];
    children?: React.ReactNode;
  }) => (
    <div data-testid="header">
      {breadcrumbs.map((b) => b.label).join("/")}
      {children}
    </div>
  ),
}));

vi.mock(
  "@repo/app/documents/components/index/documents-universal-index-view",
  () => ({
    DocumentsUniversalIndexView: () => (
      <div data-testid="documents-universal-index-view" />
    ),
  })
);
vi.mock("@repo/app/documents/components/index/documents-create-action", () => ({
  DocumentsCreateAction: ({ label = "New Document" }: { label?: string }) => (
    <button type="button">{label}</button>
  ),
  DocumentsCreateProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

import DocumentsPage from "../page";

describe("DocumentsPage", () => {
  it("renders the org-level Documents index without 404ing (FEA-4140)", () => {
    render(<DocumentsPage />);

    expect(notFound).not.toHaveBeenCalled();
    expect(
      screen.getByTestId("documents-universal-index-view")
    ).toBeInTheDocument();
    expect(screen.getByTestId("header")).toHaveTextContent("Documents");
  });

  it("mounts the universal host and Add document action without flag assignments", () => {
    render(<DocumentsPage />);
    expect(
      screen.getByTestId("documents-universal-index-view")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add document" })
    ).toBeInTheDocument();
  });
});
