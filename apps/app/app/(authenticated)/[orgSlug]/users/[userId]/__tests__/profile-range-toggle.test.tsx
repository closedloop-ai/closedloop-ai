import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUser = {
  id: "user-1",
  clerkId: "clerk-1",
  organizationId: "org-1",
  email: "ada@example.com",
  firstName: "Ada",
  lastName: "Lovelace",
  avatarUrl: null,
  phoneNumber: null,
  role: "ENGINEER",
  linearId: null,
  slackId: null,
  githubUsername: null,
  active: true,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const mockHeadline = {
  totalDocuments: 10,
  documentsByType: [],
  totalComments: 5,
  totalPRsLanded: 3,
};

const mockHeatmap = { contributionHeatmap: [] };

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useUser: vi.fn(() => ({ data: mockUser, isLoading: false })),
  useUserProfileHeadline: vi.fn(() => ({
    data: mockHeadline,
    isLoading: false,
    isError: false,
  })),
  useUserContributionHeatmap: vi.fn(() => ({
    data: mockHeatmap,
    isLoading: false,
    isError: false,
  })),
  useUserProfileStanding: vi.fn(() => ({
    data: { streak: null },
    isLoading: false,
    isError: false,
  })),
  useUserProfileMilestones: vi.fn(() => ({
    data: { milestones: [] },
    isLoading: false,
    isError: false,
  })),
}));

vi.mock("../../../../components/header", () => ({
  Header: () => null,
}));

vi.mock("next/image", () => ({
  __esModule: true,
  default: () => null,
}));

import {
  useUserContributionHeatmap,
  useUserProfileHeadline,
} from "@repo/app/users/hooks/use-users";
import UserProfilePage from "../page";

const PARAMS = Promise.resolve({ orgSlug: "acme", userId: "user-1" });

async function renderPage() {
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <UserProfilePage params={PARAMS} />
      </Suspense>
    );
    await PARAMS;
  });
  await screen.findByRole("radiogroup");
}

function latestHeadlineFilters() {
  return vi.mocked(useUserProfileHeadline).mock.calls.at(-1)?.[1];
}

describe("UserProfilePage — range toggle (FEA-4064)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the three range options and defaults to 30d", async () => {
    await renderPage();

    const group = screen.getByRole("radiogroup");
    expect(within(group).getByText("30d")).toBeInTheDocument();
    expect(within(group).getByText("90d")).toBeInTheDocument();
    expect(within(group).getByText("1y")).toBeInTheDocument();

    expect(latestHeadlineFilters()?.startDate).toEqual(expect.any(String));

    expect(screen.getByText("Showing last 30 days")).toBeInTheDocument();
  });

  it("re-scopes ONLY the headline query when a different range is selected", async () => {
    await renderPage();

    const before = latestHeadlineFilters()?.startDate;

    fireEvent.click(screen.getByText("90d"));

    const after = latestHeadlineFilters()?.startDate;
    expect(after).toEqual(expect.any(String));
    expect(after).not.toEqual(before);
    expect(new Date(after as string).getTime()).toBeLessThan(
      new Date(before as string).getTime()
    );
    expect(screen.getByText("Showing last 90 days")).toBeInTheDocument();
  });

  it("never passes a range filter to the fixed-window heatmap query", async () => {
    await renderPage();

    for (const call of vi.mocked(useUserContributionHeatmap).mock.calls) {
      expect(call[0]).toBe("user-1");
      const second = call[1] as { startDate?: unknown } | undefined;
      expect(second?.startDate).toBeUndefined();
    }

    fireEvent.click(screen.getByText("1y"));

    for (const call of vi.mocked(useUserContributionHeatmap).mock.calls) {
      const second = call[1] as { startDate?: unknown } | undefined;
      expect(second?.startDate).toBeUndefined();
    }
  });
});
