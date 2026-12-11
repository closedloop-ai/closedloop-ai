import {
  CONTRACT_READY_READ,
  SEARCH_SURFACE_BOTH_HOST_CONTRACT,
  type SearchSurfaceBothHostFixture,
} from "@repo/app/search/components/__tests__/search-surface-both-host-contract";
import { PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  runBothHostContract,
  WEB_HOST,
} from "@repo/app/shared/testing/both-host-render-contract";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, vi } from "vitest";

const { surfaceResultsMock, useSearchPanelStateMock } = vi.hoisted(() => ({
  surfaceResultsMock: vi.fn(),
  useSearchPanelStateMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => "/acme/search",
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams("q=alpha"),
}));

vi.mock("@/hooks/use-org-slug", () => ({ useOrgSlug: () => "acme" }));

vi.mock("@repo/app/search/components/search-typeahead", () => ({
  SearchTypeahead: ({ value }: { value: string }) => (
    <input aria-label="Search query" readOnly value={value} />
  ),
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({
    children,
    href,
    ...rest
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/acme${path}`,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) =>
    key === PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY,
}));

vi.mock("@repo/app/search/hooks/use-search", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/search/hooks/use-search")
  >("@repo/app/search/hooks/use-search");
  return { ...actual, useSearchPanelState: useSearchPanelStateMock };
});

vi.mock("@repo/app/search/lib/search-surface-model", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/search/lib/search-surface-model")
  >("@repo/app/search/lib/search-surface-model");
  return { ...actual, searchHitsToSurfaceResults: surfaceResultsMock };
});

import { SearchResults } from "../search-results";

beforeEach(() => {
  useSearchPanelStateMock.mockReset();
  surfaceResultsMock.mockReset();
});

runBothHostContract<SearchSurfaceBothHostFixture>({
  contract: SEARCH_SURFACE_BOTH_HOST_CONTRACT,
  host: WEB_HOST,
  mount: (fixture) => {
    useSearchPanelStateMock.mockReturnValue({
      results: fixture.results.map(() => ({})),
      isLoading: CONTRACT_READY_READ.isLoading,
      isError: CONTRACT_READY_READ.isUnavailable,
      filterErrorMessage: undefined,
      nextCursor: null,
      refetch: vi.fn(),
    });
    surfaceResultsMock.mockReturnValue([...fixture.results]);
    render(<SearchResults />);
  },
});
