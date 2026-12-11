import type { ComponentVersion } from "@repo/api/src/types/agent-component";
import type { TokenTrendResponse } from "@repo/api/src/types/agent-component-analytics";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  UsageMetric,
  usageMetricPresentation,
} from "../../../../insights/components/overview/usage-graph-toggles";
import { TokenTrendChart } from "../token-trend-chart";

const mockUseTokenTrend = vi.fn();
vi.mock("../../../hooks/use-agent-component-token-trend", () => ({
  useAgentComponentTokenTrend: (slug: string) => mockUseTokenTrend(slug),
}));

const RE_EMPTY = /no usage recorded/i;
const RE_ERROR = /failed to load token trend/i;
const RE_METRIC = /metric/i;
const RE_GROUPING = /grouping/i;
const RE_BY_PROVIDER = /by provider/i;
const RE_CREATED = /created/i;
const RE_NO_TOKEN_DATA = /no model token usage attributed/i;
const RE_NO_COST = /no model cost attributed/i;
const RE_UNKNOWN_USAGE = /usage for this component isn't available here/i;
const RE_COST_TOGGLE = new RegExp(
  usageMetricPresentation(UsageMetric.Cost).label,
  "i"
);

const twoModelResponse: TokenTrendResponse = {
  slug: "skill::rtk",
  models: ["claude-opus-4-5", "gpt-5"],
  points: [
    {
      sessionId: "s1",
      sessionStartedAt: "2026-06-01T10:00:00.000Z",
      model: "claude-opus-4-5",
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.1,
      runtimeMs: 1000,
      componentInvocations: 1,
      componentErrorCount: 0,
    },
    {
      sessionId: "s3",
      sessionStartedAt: "2026-06-02T09:00:00.000Z",
      model: "gpt-5",
      inputTokens: 200,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.05,
      runtimeMs: 2000,
      componentInvocations: 2,
      componentErrorCount: 0,
    },
  ],
};

const versions: ComponentVersion[] = [
  {
    hash: "hashB",
    source: "repo",
    format: "md",
    createdAt: "2026-06-02T00:00:00.000Z",
    isCurrent: true,
    content: "v2",
  },
  {
    hash: "hashA",
    source: "repo",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: false,
    content: "v1",
  },
];

function mockData(data: TokenTrendResponse | undefined) {
  mockUseTokenTrend.mockReturnValue({ isLoading: false, isError: false, data });
}

describe("TokenTrendChart", () => {
  it("renders a skeleton while loading", () => {
    mockUseTokenTrend.mockReturnValue({ isLoading: true, isError: false });
    const { container } = render(
      <TokenTrendChart slug="skill::rtk" usageSessions={[]} versions={[]} />
    );
    expect(container.querySelector(".animate-pulse")).not.toBeNull();
  });

  it("renders an error message on failure", () => {
    mockUseTokenTrend.mockReturnValue({
      isLoading: false,
      isError: true,
      error: new Error("boom"),
    });
    render(
      <TokenTrendChart slug="skill::rtk" usageSessions={[]} versions={[]} />
    );
    expect(screen.getByText(RE_ERROR)).toBeInTheDocument();
  });

  it("renders the empty state when there are no points", () => {
    mockData({ slug: "skill::rtk", models: [], points: [] });
    render(
      <TokenTrendChart
        sessions={0}
        slug="skill::rtk"
        usageSessions={[]}
        versions={[]}
      />
    );
    expect(screen.getByText(RE_EMPTY)).toBeInTheDocument();
  });

  it("renders the chart container plus both toggle groups when data is present", () => {
    mockData(twoModelResponse);
    const { container } = render(
      <TokenTrendChart slug="skill::rtk" usageSessions={[]} versions={[]} />
    );
    expect(screen.queryByText(RE_EMPTY)).not.toBeInTheDocument();
    expect(screen.queryByText(RE_ERROR)).not.toBeInTheDocument();
    expect(
      container.querySelector(".recharts-responsive-container")
    ).not.toBeNull();
    expect(
      screen.getByRole("radiogroup", { name: RE_METRIC })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radiogroup", { name: RE_GROUPING })
    ).toBeInTheDocument();
  });

  it("switches the grouping from the keyboard alone", async () => {
    mockData(twoModelResponse);
    const user = userEvent.setup();
    render(
      <TokenTrendChart slug="skill::rtk" usageSessions={[]} versions={[]} />
    );

    const grouping = screen.getByRole("radiogroup", { name: RE_GROUPING });
    const byProvider = within(grouping).getByRole("radio", {
      name: RE_BY_PROVIDER,
    });
    expect(byProvider).toHaveAttribute("aria-checked", "false");

    within(grouping).getAllByRole("radio")[0].focus();
    await user.keyboard("{ArrowRight}");
    expect(byProvider).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(byProvider).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Anthropic")).toBeInTheDocument();
    expect(screen.queryByText("claude-opus-4-5")).not.toBeInTheDocument();
  });

  it("switches the series to providers when the grouping toggle is pressed", async () => {
    mockData(twoModelResponse);
    const user = userEvent.setup();
    render(
      <TokenTrendChart slug="skill::rtk" usageSessions={[]} versions={[]} />
    );

    expect(screen.getByText("claude-opus-4-5")).toBeInTheDocument();
    expect(screen.getByText("gpt-5")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: RE_BY_PROVIDER }));

    expect(screen.getByText("Anthropic")).toBeInTheDocument();
    expect(screen.getByText("OpenAI")).toBeInTheDocument();
    expect(screen.queryByText("claude-opus-4-5")).not.toBeInTheDocument();
  });

  it("draws version-created markers on the days versions were created", () => {
    mockData(twoModelResponse);
    const { container } = render(
      <TokenTrendChart
        slug="skill::rtk"
        usageSessions={[]}
        versions={versions}
      />
    );
    expect(
      container.querySelectorAll(".recharts-reference-line").length
    ).toBeGreaterThanOrEqual(2);
    const titleTexts = [...container.querySelectorAll("title")].map(
      (node) => node.textContent ?? ""
    );
    expect(titleTexts.some((text) => RE_CREATED.test(text))).toBe(true);
  });
});

describe("TokenTrendChart empty state honesty (ISS-4802)", () => {
  it("says what is missing when the component has sessions but no token rollup", () => {
    mockData({ slug: "tool::_create_pull_request", models: [], points: [] });
    render(
      <TokenTrendChart
        sessions={7}
        slug="tool::_create_pull_request"
        usageSessions={[{ sessionId: "s1" }, { sessionId: "s2" }]}
        versions={[]}
      />
    );

    expect(screen.getByText(RE_NO_TOKEN_DATA)).toBeInTheDocument();
    expect(screen.queryByText(RE_EMPTY)).toBeNull();
  });

  it("does not deny usage when the session count was never measured", () => {
    mockData({ slug: "tool::unknown-count", models: [], points: [] });
    render(
      <TokenTrendChart
        sessions={null}
        slug="tool::unknown-count"
        usageSessions={[]}
        versions={[]}
      />
    );

    expect(screen.queryByText(RE_EMPTY)).toBeNull();
    expect(screen.getByText(RE_UNKNOWN_USAGE)).toBeInTheDocument();
  });

  it("does not deny usage when a skewed payload omits the session count", () => {
    mockData({ slug: "tool::omitted-count", models: [], points: [] });
    render(
      <TokenTrendChart
        slug="tool::omitted-count"
        usageSessions={[]}
        versions={[]}
      />
    );

    expect(screen.queryByText(RE_EMPTY)).toBeNull();
    expect(screen.getByText(RE_UNKNOWN_USAGE)).toBeInTheDocument();
  });

  it("keeps the plain no-usage message when the component truly has none", () => {
    mockData({ slug: "tool::unused", models: [], points: [] });
    render(
      <TokenTrendChart
        sessions={0}
        slug="tool::unused"
        usageSessions={[]}
        versions={[]}
      />
    );

    expect(screen.getByText(RE_EMPTY)).toBeInTheDocument();
  });

  it("names cost, not tokens, on the $ toggle", async () => {
    const user = userEvent.setup();
    mockData({ slug: "tool::t", models: [], points: [] });
    render(
      <TokenTrendChart
        sessions={7}
        slug="tool::t"
        usageSessions={[{ sessionId: "s1" }]}
        versions={[]}
      />
    );

    await user.click(screen.getByRole("radio", { name: RE_COST_TOGGLE }));

    expect(screen.getByText(RE_NO_COST)).toBeInTheDocument();
    expect(screen.queryByText(RE_NO_TOKEN_DATA)).toBeNull();
  });

  it("trusts the rendered session count over an empty usage roster", () => {
    mockData({ slug: "tool::t", models: [], points: [] });
    render(
      <TokenTrendChart
        sessions={7}
        slug="tool::t"
        usageSessions={[]}
        versions={[]}
      />
    );

    expect(screen.getByText(RE_NO_TOKEN_DATA)).toBeInTheDocument();
    expect(screen.queryByText(RE_EMPTY)).toBeNull();
  });
});
