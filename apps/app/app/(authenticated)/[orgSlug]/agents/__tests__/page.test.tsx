import { AGENTS_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import AgentsPage from "../page";

const AGENT_LINK_NAME = "My Test Agent";

const { notFoundMock, useFeatureFlagMock } = vi.hoisted(() => ({
  notFoundMock: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useFeatureFlagMock: vi.fn(),
}));

const { useFeatureFlagsLoadedMock, usePostHogDistinctIdMock } = vi.hoisted(
  () => ({
    useFeatureFlagsLoadedMock: vi.fn(),
    usePostHogDistinctIdMock: vi.fn(),
  })
);

const { useUserMock } = vi.hoisted(() => ({ useUserMock: vi.fn() }));

vi.mock("next/navigation", () => ({ notFound: notFoundMock }));

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: true,
  useFeatureFlag: (flag: string) => useFeatureFlagMock(flag),
  useFeatureFlagsLoaded: () => useFeatureFlagsLoadedMock(),
  usePostHogDistinctId: () => usePostHogDistinctIdMock(),
}));

vi.mock("@repo/auth/client", () => ({ useUser: () => useUserMock() }));

vi.mock(
  "@/app/(authenticated)/[orgSlug]/agents/components/agents-list-host",
  () => ({
    AgentsListHost: () => (
      <ul>
        <li>
          <a href="#mounted">{AGENT_LINK_NAME}</a>
        </li>
      </ul>
    ),
  })
);

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: () => <div>Header chrome</div>,
}));

const IDENTIFIED_USER_ID = "user_identified_123";

function settledIdentifiedState() {
  useUserMock.mockReturnValue({
    isLoaded: true,
    user: { id: IDENTIFIED_USER_ID },
  });
  useFeatureFlagsLoadedMock.mockReturnValue(true);
  usePostHogDistinctIdMock.mockReturnValue(IDENTIFIED_USER_ID);
}

describe("AgentsPage — agentsNav route gate (ISS-5041 / ISS-7835)", () => {
  beforeEach(() => {
    notFoundMock.mockClear();
    useFeatureFlagMock.mockReset();
    useFeatureFlagsLoadedMock.mockReset();
    usePostHogDistinctIdMock.mockReset();
    useUserMock.mockReset();
    settledIdentifiedState();
  });

  it("404s the route when the agentsNav flag is OFF for the identified user", () => {
    useFeatureFlagMock.mockReturnValue({ enabled: false });

    expect(() =>
      render(<AgentsPage />, { wrapper: WebFeatureFlagProvider })
    ).toThrow("NEXT_NOT_FOUND");

    expect(notFoundMock).toHaveBeenCalled();
    expect(useFeatureFlagMock).toHaveBeenCalledWith(
      AGENTS_NAV_FEATURE_FLAG_KEY
    );
    expect(screen.queryByText(AGENT_LINK_NAME)).not.toBeInTheDocument();
  });

  it("renders the agents list when the agentsNav flag is ON", () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });

    render(<AgentsPage />, { wrapper: WebFeatureFlagProvider });

    expect(useFeatureFlagMock).toHaveBeenCalledWith(
      AGENTS_NAV_FEATURE_FLAG_KEY
    );
    expect(
      screen.getByRole("link", { name: AGENT_LINK_NAME })
    ).toBeInTheDocument();
    expect(notFoundMock).not.toHaveBeenCalled();
  });
});
