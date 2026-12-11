import { useDocumentBySlug } from "@repo/app/documents/hooks/use-documents";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArtifactRoutePrewarm } from "../artifact-route-prewarm";

const apiGet = vi.fn();
const useAuthMock = vi.fn();
let pathname = "/";
let search = "";

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: apiGet }),
}));

vi.mock("@repo/auth/client", () => ({
  useAuth: () => useAuthMock(),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => pathname,
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(search),
}));

const RESOLVED_DOCUMENT = { id: "doc-1", slug: "ISS-12" };
const RESOLVED_IDENTITY = {
  isLoaded: true,
  userId: "user_clerk_1",
  orgId: "org_clerk_1",
  orgSlug: "acme",
};

function PageReader({ slug }: { slug: string }) {
  const { data } = useDocumentBySlug(slug);
  return <span data-testid="page-document">{data?.id ?? "loading"}</span>;
}

let client: QueryClient;

function withClient(children: ReactNode) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("ArtifactRoutePrewarm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client = makeQueryClient();
    pathname = "/acme/documents/ISS-12";
    search = "";
    apiGet.mockResolvedValue(RESOLVED_DOCUMENT);
    useAuthMock.mockReturnValue(RESOLVED_IDENTITY);
  });

  it("reads the page's document early, and the page reuses that read", async () => {
    const { rerender, findByTestId } = render(
      withClient(<ArtifactRoutePrewarm />)
    );
    await waitFor(() =>
      expect(apiGet).toHaveBeenCalledWith("/documents/by-slug/ISS-12")
    );

    rerender(
      withClient(
        <>
          <ArtifactRoutePrewarm />
          <PageReader slug="ISS-12" />
        </>
      )
    );

    expect((await findByTestId("page-document")).textContent).toBe("doc-1");
    expect(apiGet).toHaveBeenCalledTimes(1);
  });

  it("reads nothing until the identity the cache is scoped by resolves", async () => {
    useAuthMock.mockReturnValue({ isLoaded: false, userId: null, orgId: null });

    const { rerender } = render(withClient(<ArtifactRoutePrewarm />));

    expect(apiGet).not.toHaveBeenCalled();

    useAuthMock.mockReturnValue(RESOLVED_IDENTITY);
    rerender(withClient(<ArtifactRoutePrewarm />));

    await waitFor(() =>
      expect(apiGet).toHaveBeenCalledWith("/documents/by-slug/ISS-12")
    );
  });

  it.each([
    ["a list route", "/acme/issues", ""],
    ["a historical version", "/acme/documents/ISS-12", "version=2"],
    ["a link into another org", "/other-org/documents/ISS-12", ""],
  ])("reads nothing on %s", (_label, path, query) => {
    pathname = path;
    search = query;

    render(withClient(<ArtifactRoutePrewarm />));

    expect(apiGet).not.toHaveBeenCalled();
  });
});
