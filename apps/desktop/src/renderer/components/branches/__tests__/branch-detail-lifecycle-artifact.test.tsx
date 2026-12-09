import "../../../../../../../packages/typescript-config/vitest-jsdom-setup";
import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "@repo/app/test/fixtures/sessions-timeline/panel-fixtures";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { BranchDetailView } from "../branch-detail-view";

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    beginSignIn: vi.fn(),
    state: {
      organizationId: "org-1",
      status: DesktopAuthStatus.Authenticated,
      userId: "user-1",
    },
  }),
}));

const CARD_LABELS = [
  /^(Spend so far|Potentially wasted|Completed cost \(est\.\))$/,
  /^Tokens$/,
  /^(Branch age|Lead time)$/,
  /^Last activity$/,
];

const inertApiAdapter: ApiAdapter = {
  resolveApiOrigin: () => "http://test.local",
  fetch: () => Promise.reject(new Error("no remote REST API in tests")),
};

function installDesktopApi() {
  Object.defineProperty(globalThis, "desktopApi", {
    configurable: true,
    value: {
      branchesApi: {
        detail: vi.fn(() => Promise.resolve(sessionsPanelDetail)),
        trace: vi.fn(() => Promise.resolve(completeSessionsTrace)),
        list: vi.fn(() =>
          Promise.resolve({ items: [], total: 0, viewerScope: "self" })
        ),
        usage: vi.fn(() => Promise.resolve({})),
        analytics: vi.fn(() => Promise.resolve({})),
      },
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, "desktopApi");
});

describe("desktop Branch Artifact tab lifecycle layout (ISS-14926)", () => {
  it("AC-8, AC-10: the desktop host renders the lifecycle header and the four cards in order by default", async () => {
    installDesktopApi();
    const navigation = createMemoryNavigation({
      initialPath: `/branches/${sessionsPanelDetail.id}`,
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
            <ApiAdapterProvider adapter={inertApiAdapter}>
              <FeatureFlagAdapterProvider
                adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
              >
                <BranchDetailView
                  backHref="/branches"
                  backLabel={BranchBackLabel.Branches}
                  branchId={sessionsPanelDetail.id}
                />
              </FeatureFlagAdapterProvider>
            </ApiAdapterProvider>
          </AuthAdapterProvider>
        </QueryClientProvider>
      </NavigationProvider>
    );

    expect(
      await screen.findByRole("region", { name: "Branch state" })
    ).toBeDefined();
    const labels = CARD_LABELS.map((label) => screen.getByText(label));
    for (const [index, label] of labels.entries()) {
      const next = labels[index + 1];
      if (next) {
        expect(label.compareDocumentPosition(next)).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING
        );
      }
    }
  });
});
