import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const RATE_LIMIT_LABEL_REGEX = /Rate limit/;
const RATE_LIMIT_WEEKLY_LABEL_REGEX = /Rate limit \(weekly\)/;

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe("FEA-3703 / FEA-3993 Codex runtime metadata rows (ungated)", () => {
  const NOW_EPOCH_SECONDS = 1_780_000_000;
  const NOW_MS = NOW_EPOCH_SECONDS * 1000;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const codexFixture = createAgentSessionDetailFixture({
    metadata: {
      branch: "fea-3703",
      modelContextWindow: 200_000,
      codexLastTokenUsage: [
        {
          timestamp: "2026-07-22T00:00:00.000Z",
          model: "gpt-5",
          lastTokenUsage: {
            input: 40_000,
            output: 8000,
            cacheRead: 10_000,
            cacheWrite: 2000,
          },
        },
      ],
      codexRateLimits: {
        primary: {
          used_percent: 42,
          window_minutes: 300,
          resets_at: NOW_EPOCH_SECONDS + 1800,
        },
        secondary: null,
      },
    },
  });

  async function openProperties() {
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "Details" }));
  }

  it("renders context window (with utilization), latest turn counts, and rate-limit rows for a Codex session (no flag required)", async () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={codexFixture}
        />
      )
    );

    await openProperties();

    expect(
      screen.getByText("Context window").closest("[data-details-field]")
    ).toHaveTextContent("200,000 tokens | 30% used (latest turn)");
    expect(
      screen.getByText("Latest turn tokens").closest("[data-details-field]")
    ).toHaveTextContent(
      "40,000 in | 8,000 out | 10,000 cache read | 2,000 cache write"
    );
    expect(
      screen.getByText("Latest turn tokens").closest("[data-details-field]")
    ).not.toHaveTextContent("this turn:");
    const primaryRow = screen
      .getByText("Rate limit (5h)")
      .closest("[data-details-field]");
    expect(primaryRow).toHaveTextContent("42% used | resets in 30m");
    expect(primaryRow).not.toHaveTextContent("window");
    expect(
      screen.queryByText(RATE_LIMIT_WEEKLY_LABEL_REGEX)
    ).not.toBeInTheDocument();
  });

  it("drops the used fragment (no bare-dash glyph) when used_percent is missing", async () => {
    const missingPercentFixture = createAgentSessionDetailFixture({
      metadata: {
        branch: "fea-3703",
        codexRateLimits: {
          primary: {
            used_percent: null,
            window_minutes: 60,
            resets_at: NOW_EPOCH_SECONDS + 900,
          },
          secondary: null,
        },
      },
    });

    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={missingPercentFixture}
        />
      )
    );

    await openProperties();

    const row = screen
      .getByText("Rate limit (1h)")
      .closest("[data-details-field]");
    expect(row).toHaveTextContent("resets in 15m");
    expect(row).not.toHaveTextContent("used");
  });

  it("renders 'resets now' for a reset epoch already in the past (no negative minutes)", async () => {
    const pastResetFixture = createAgentSessionDetailFixture({
      metadata: {
        branch: "fea-3703",
        codexRateLimits: {
          primary: {
            used_percent: 88,
            window_minutes: 300,
            resets_at: NOW_EPOCH_SECONDS - 600,
          },
          secondary: null,
        },
      },
    });

    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={pastResetFixture}
        />
      )
    );

    await openProperties();

    const row = screen
      .getByText("Rate limit (5h)")
      .closest("[data-details-field]");
    expect(row).toHaveTextContent("88% used | resets now");
    expect(row).not.toHaveTextContent("resets in");
  });

  it("keeps the rows hidden for a non-Codex session (presence self-gate intact, no flag)", async () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={populatedAgentSessionDetailFixture}
        />
      )
    );

    await openProperties();

    expect(screen.queryByText("Context window")).not.toBeInTheDocument();
    expect(screen.queryByText("Latest turn tokens")).not.toBeInTheDocument();
    expect(screen.queryByText(RATE_LIMIT_LABEL_REGEX)).not.toBeInTheDocument();
  });

  it("names the weekly secondary window and renders its reset in d/h, not raw minutes", async () => {
    const weeklyFixture = createAgentSessionDetailFixture({
      metadata: {
        branch: "fea-3993",
        codexRateLimits: {
          primary: {
            used_percent: 12,
            window_minutes: 300,
            resets_at: NOW_EPOCH_SECONDS + 3600,
          },
          secondary: {
            used_percent: 63,
            window_minutes: 10_080,
            resets_at: NOW_EPOCH_SECONDS + (6 * 24 + 1) * 3600,
          },
        },
      },
    });

    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={weeklyFixture}
        />
      )
    );

    await openProperties();

    const weeklyRow = screen
      .getByText("Rate limit (weekly)")
      .closest("[data-details-field]");
    expect(weeklyRow).toHaveTextContent("63% used | resets in 6d 1h");
    expect(weeklyRow).not.toHaveTextContent("10,080m");
    expect(weeklyRow).not.toHaveTextContent("8,74");
    expect(
      screen.getByText("Rate limit (5h)").closest("[data-details-field]")
    ).toHaveTextContent("12% used | resets in 1h");
  });
});
