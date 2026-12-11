import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mobileDocument: DocumentRowData = makeArtifact({
  id: "doc-1",
  assigneeId: "user-1",
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/org-test/my-artifacts",
  useParams: () => ({ orgSlug: "org-test" }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@repo/auth/client", () => ({
  useAuth: () => ({ isSignedIn: true }),
  useUser: () => ({ user: { id: "user-clerk-1" }, isLoaded: true }),
  useOrganization: () => ({
    organization: { slug: "org-test" },
    isLoaded: true,
  }),
}));

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: true,
  useFeatureFlagsLoaded: () => true,
  usePostHogDistinctId: () => "user-clerk-1",
  useFeatureFlag: () => undefined,
}));

const emptyQuery = { data: undefined, isLoading: false } as const;
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({
    data: { id: "user-1", firstName: "Ada" },
    isLoading: false,
  }),
  useOrganizationUsers: () => emptyQuery,
}));
vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProjects: () => ({ data: [], isLoading: false }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: () => ({ data: [mobileDocument], isLoading: false }),
  useDocumentsPage: () => ({
    data: {
      items: [mobileDocument],
      total: 1,
      limit: 50,
      offset: 0,
      hasMore: false,
    },
    isLoading: false,
  }),
  documentsPageQueryKey: (params: unknown) => ["documents", "list", params],
  useUpdateDocument: () => ({ mutate: vi.fn() }),
  useMergeDocuments: () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));
vi.mock("@repo/design-system/hooks/use-container-width", () => ({
  useContainerWidth: () => ({ ref: { current: null }, width: 375 }),
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => emptyQuery,
  useIsFavoriteArtifact: () => false,
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: () => vi.fn(),
}));
vi.mock("@repo/app/projects/hooks/use-assigned-artifact-tree", () => ({
  useAssignedArtifactTree: () => ({
    data: null,
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: () => [],
}));

import MyTasksPage from "../page";

const MAX_WIDTH_QUERY = /max-width/;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppCoreStoryProviders>
      <SidebarProvider>{children}</SidebarProvider>
    </AppCoreStoryProviders>
  );
}

const MOBILE_WINDOW_PROPS = [
  "innerWidth",
  "innerHeight",
  "matchMedia",
] as const;

describe("MyTasksPage — mobile width (FEA-3927)", () => {
  const originalDescriptors = new Map<
    (typeof MOBILE_WINDOW_PROPS)[number],
    PropertyDescriptor | undefined
  >();

  beforeEach(() => {
    for (const prop of MOBILE_WINDOW_PROPS) {
      originalDescriptors.set(
        prop,
        Object.getOwnPropertyDescriptor(globalThis.window, prop)
      );
    }
    for (const [prop, value] of [
      ["innerWidth", 375],
      ["innerHeight", 667],
    ] as const) {
      Object.defineProperty(globalThis.window, prop, {
        configurable: true,
        value,
        writable: true,
      });
    }
    Object.defineProperty(globalThis.window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string): MediaQueryList =>
        ({
          matches: MAX_WIDTH_QUERY.test(query),
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList,
    });
  });

  afterEach(() => {
    for (const prop of MOBILE_WINDOW_PROPS) {
      const descriptor = originalDescriptors.get(prop);
      if (descriptor) {
        Object.defineProperty(globalThis.window, prop, descriptor);
      } else {
        Reflect.deleteProperty(globalThis.window, prop);
      }
    }
    originalDescriptors.clear();
  });

  it("renders the toolbar + list view at 375px without throwing", () => {
    expect(() => render(<MyTasksPage />, { wrapper: Wrapper })).not.toThrow();
  });

  it("keeps the filter-category control accessible at mobile width", () => {
    render(<MyTasksPage />, { wrapper: Wrapper });
    for (const label of ["All", "PRDs", "Issues", "Plans"]) {
      expect(screen.getByRole("radio", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByLabelText("Filter items")).toBeInTheDocument();

    const filterGroup = screen.getByRole("radiogroup", {
      name: "Filter by artifact type",
    });
    expect(within(filterGroup).getAllByRole("radio")).toHaveLength(4);
  });
});
