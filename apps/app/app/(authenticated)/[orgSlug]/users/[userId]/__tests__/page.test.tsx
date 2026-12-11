import { DocumentType } from "@repo/api/src/types/document";
import type {
  UserContributionHeatmap,
  UserProfileHeadline,
} from "@repo/api/src/types/user";
import { act, render, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, expect, test, vi } from "vitest";

const mockUseUser = vi.fn();
const mockUseUserProfileHeadline = vi.fn();
const mockUseUserContributionHeatmap = vi.fn();
const mockUseUserProfileStanding = vi.fn();
const mockUseUserProfileMilestones = vi.fn();

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useUser: () => mockUseUser(),
  useUserProfileHeadline: () => mockUseUserProfileHeadline(),
  useUserContributionHeatmap: () => mockUseUserContributionHeatmap(),
  useUserProfileStanding: () => mockUseUserProfileStanding(),
  useUserProfileMilestones: () => mockUseUserProfileMilestones(),
}));

vi.mock("next/dynamic", () => ({
  default: () => (props: { data: unknown[] }) => (
    <div data-heatmap-points={props.data.length} data-testid="heatmap" />
  ),
}));

vi.mock("../components/user-profile-header", () => ({
  UserProfileHeader: () => null,
}));

vi.mock("../components/documents-by-type-chart", () => ({
  DocumentsByTypeChart: (props: { data: unknown[] }) => (
    <div
      data-doctype-points={props.data.length}
      data-testid="documents-chart"
    />
  ),
}));

vi.mock("../../../../components/header", () => ({
  Header: () => null,
}));

const HEADLINE: UserProfileHeadline = {
  totalDocuments: 12,
  documentsByType: [
    { type: DocumentType.Prd, count: 8 },
    { type: DocumentType.ImplementationPlan, count: 4 },
  ],
  totalComments: 34,
  totalPRsLanded: 5,
  totalLoops: 7,
  avgConcurrency: 2,
  totalTokensInput: 1000,
  totalTokensOutput: 2000,
  totalEstimatedCost: 3.5,
};

const HEATMAP: UserContributionHeatmap = {
  contributionHeatmap: [
    { date: "2026-01-01", count: 1 },
    { date: "2026-01-02", count: 2 },
    { date: "2026-01-03", count: 0 },
  ],
};

function mockLoaded() {
  mockUseUser.mockReturnValue({ data: null, isLoading: false });
  mockUseUserProfileHeadline.mockReturnValue({
    data: HEADLINE,
    isLoading: false,
    isError: false,
  });
  mockUseUserContributionHeatmap.mockReturnValue({
    data: HEATMAP,
    isLoading: false,
    isError: false,
  });
  mockUseUserProfileStanding.mockReturnValue({
    data: { streak: null },
    isLoading: false,
    isError: false,
  });
  mockUseUserProfileMilestones.mockReturnValue({
    data: { milestones: [] },
    isLoading: false,
    isError: false,
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

async function renderPage() {
  const mod = await import("../page");
  const Page = mod.default as ComponentType<{
    params: Promise<{ orgSlug: string; userId: string }>;
  }>;
  const params = Promise.resolve({ orgSlug: "acme", userId: "u1" });
  await params;
  let result!: ReturnType<typeof render>;
  await act(() => {
    result = render(<Page params={params} />);
  });
  return result;
}

test("stat tiles render via the DS MetricCard, not a hand-rolled gradient card", async () => {
  mockLoaded();

  const { container } = await renderPage();

  const headlines = container.querySelector(
    'section[aria-labelledby="headline-stats-heading"]'
  ) as HTMLElement;
  const titleSlots = headlines.querySelectorAll('[data-slot="card-title"]');
  const descriptionSlots = headlines.querySelectorAll(
    '[data-slot="card-description"]'
  );

  expect(titleSlots.length).toBe(3);
  expect(descriptionSlots.length).toBe(3);

  const labels = Array.from(descriptionSlots).map((node) =>
    node.textContent?.trim()
  );
  expect(labels).toContain("Artifacts created");
  expect(labels).toContain("Comments");

  const values = Array.from(titleSlots).map((node) => node.textContent?.trim());
  expect(values).toContain("12");
  expect(values).toContain("34");
  expect(values).not.toContain("$3.50");
  expect(values).not.toContain("7");

  const gradientTiles = Array.from(
    container.querySelectorAll<HTMLElement>("[style]")
  ).filter((node) => node.style.background.includes("linear-gradient"));
  expect(gradientTiles.length).toBe(0);
});

test("names the headline stats section as an h2 with its active window", async () => {
  mockLoaded();

  const { container } = await renderPage();

  const heading = container.querySelector("h2#headline-stats-heading");
  expect(heading?.textContent).toContain("Headline metrics");
  expect(heading?.textContent).toContain("Last 30 days");
});

test("keeps the range toggle on the page even when the user is not found", async () => {
  mockLoaded();

  const { container, getByText } = await renderPage();

  expect(getByText("User not found")).toBeTruthy();
  const toggle = container.querySelector('[data-slot="toggle-group"]');
  expect(toggle).toBeTruthy();
  expect(toggle?.textContent).toContain("30d");
  expect(toggle?.textContent).toContain("1y");
});

test("labels the contributions heatmap with its own fixed trailing-year window", async () => {
  mockLoaded();

  const { container } = await renderPage();

  const heatmapRegion = container.querySelector(
    'section[aria-labelledby="contributions-heading"]'
  ) as HTMLElement;
  const heatmapHeading = heatmapRegion.querySelector(
    "h3#contributions-heading"
  );
  expect(heatmapHeading?.textContent).toContain("Contributions");
  expect(heatmapRegion.textContent).toContain("Past year");
});

test("holds the place of every tile and Activity panel while loading", async () => {
  mockUseUser.mockReturnValue({ data: null, isLoading: false });
  mockUseUserProfileHeadline.mockReturnValue({
    data: undefined,
    isLoading: true,
    isError: false,
  });
  mockUseUserContributionHeatmap.mockReturnValue({
    data: undefined,
    isLoading: true,
    isError: false,
  });
  mockUseUserProfileStanding.mockReturnValue({
    data: { streak: null },
    isLoading: false,
    isError: false,
  });
  mockUseUserProfileMilestones.mockReturnValue({
    data: { milestones: [] },
    isLoading: false,
    isError: false,
  });

  const { container } = await renderPage();

  const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
  expect(skeletons.length).toBe(5);

  const activity = container.querySelector(
    'section[aria-labelledby="activity-heading"]'
  );
  expect(activity).not.toBeNull();
});

test("renders the headline metrics even when the contribution heatmap read fails (widget independence)", async () => {
  mockUseUser.mockReturnValue({ data: null, isLoading: false });
  mockUseUserProfileHeadline.mockReturnValue({
    data: HEADLINE,
    isLoading: false,
    isError: false,
  });
  mockUseUserContributionHeatmap.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: true,
  });
  mockUseUserProfileStanding.mockReturnValue({
    data: { streak: null },
    isLoading: false,
    isError: false,
  });
  mockUseUserProfileMilestones.mockReturnValue({
    data: { milestones: [] },
    isLoading: false,
    isError: false,
  });

  const { container } = await renderPage();

  const headlines = container.querySelector(
    'section[aria-labelledby="headline-stats-heading"]'
  ) as HTMLElement;
  const values = Array.from(
    headlines.querySelectorAll('[data-slot="card-title"]')
  ).map((node) => node.textContent?.trim());
  expect(values).toContain("12");

  const heatmapRegion = container.querySelector(
    'section[aria-labelledby="contributions-heading"]'
  ) as HTMLElement;
  expect(heatmapRegion.textContent).toContain("Couldn't load contributions");
  expect(heatmapRegion.querySelector('[data-testid="heatmap"]')).toBeNull();
});

test("renders the contribution heatmap even when the headline read fails (widget independence)", async () => {
  mockUseUser.mockReturnValue({ data: null, isLoading: false });
  mockUseUserProfileHeadline.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: true,
  });
  mockUseUserContributionHeatmap.mockReturnValue({
    data: HEATMAP,
    isLoading: false,
    isError: false,
  });
  mockUseUserProfileStanding.mockReturnValue({
    data: { streak: null },
    isLoading: false,
    isError: false,
  });
  mockUseUserProfileMilestones.mockReturnValue({
    data: { milestones: [] },
    isLoading: false,
    isError: false,
  });

  const { container } = await renderPage();

  const headlines = container.querySelector(
    'section[aria-labelledby="headline-stats-heading"]'
  ) as HTMLElement;
  expect(headlines.textContent).toContain("Couldn't load headline metrics");

  const heatmap = container.querySelector(
    '[data-testid="heatmap"]'
  ) as HTMLElement;
  expect(heatmap.getAttribute("data-heatmap-points")).toBe(
    String(HEATMAP.contributionHeatmap.length)
  );
});

test("does not add its own main landmark — the authenticated shell owns it", async () => {
  mockLoaded();

  const { container } = await renderPage();

  expect(container.querySelectorAll("main")).toHaveLength(0);
});

test("groups the content into labeled Headlines and Activity landmarks", async () => {
  mockLoaded();

  const { container } = await renderPage();

  const headlines = container.querySelector(
    'section[aria-labelledby="headline-stats-heading"]'
  );
  const activity = container.querySelector(
    'section[aria-labelledby="activity-heading"]'
  );

  expect(headlines).not.toBeNull();
  expect(activity).not.toBeNull();
  const activitySection = activity as HTMLElement;
  expect(
    within(activitySection)
      .getByRole("heading", { level: 2 })
      .textContent?.trim()
  ).toContain("Activity");

  const chartHeadings = within(activitySection)
    .getAllByRole("heading", { level: 3 })
    .map((node) => node.textContent?.trim());
  expect(chartHeadings).toContain("Contributions");
  expect(chartHeadings).toContain("Artifacts by type");

  const heatmap = within(activitySection).getByTestId("heatmap");
  const documentsChart = within(activitySection).getByTestId("documents-chart");
  expect(heatmap.getAttribute("data-heatmap-points")).toBe(
    String(HEATMAP.contributionHeatmap.length)
  );
  expect(documentsChart.getAttribute("data-doctype-points")).toBe(
    String(HEADLINE.documentsByType.length)
  );
});
