import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const TOKENS_SESSION = createAgentSessionDetailFixture({
  tokensIn: 1_234_567,
  tokensOut: 890_123,
  cache: 456_789,
  cacheWrite: 234_567,
});

const TOKEN_ROWS = [
  ["input-tokens", "1,234,567"],
  ["output-tokens", "890,123"],
  ["cache-read-tokens", "456,789"],
  ["cache-write-tokens", "234,567"],
] as const;

const CACHE_WRITE_SESSION = createAgentSessionDetailFixture({
  tokenUsageByModel: [
    {
      cacheReadTokens: 902_000,
      cacheWrite1hTokens: 12_480_000,
      cacheWrite5mTokens: 48_360_000,
      cacheWriteTokens: 60_840_000,
      estimatedCostUsd: 4.82,
      inputTokens: 128_400,
      model: "claude-sonnet-4-5",
      outputTokens: 24_800,
    },
  ],
});
const CACHE_WRITE_FULL_VALUE = "48,360,000 (5m TTL) | 12,480,000 (1h TTL)";

const TOKENS_POPULATION_NOTE =
  "Tokens counts all round-trips, including delegated work";

async function renderDetails(
  session: AgentSessionDetail = TOKENS_SESSION,
  disclosed = false
) {
  render(
    <AppCoreStoryProviders
      enabledFlags={
        disclosed ? [SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY] : []
      }
    >
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    </AppCoreStoryProviders>
  );
  await userEvent.setup().click(screen.getByRole("tab", { name: "Details" }));
}

function row(id: string) {
  const element = document.querySelector<HTMLElement>(
    `[data-details-field="${id}"]`
  );
  if (!element) {
    throw new Error(`Missing Details field ${id}`);
  }
  return element;
}

describe("Session Details full metric disclosure (FEA-4026, ISS-10799)", () => {
  it("keeps all four full token counters visible without relying on hover", async () => {
    await renderDetails();
    for (const [id, value] of TOKEN_ROWS) {
      const field = row(id);
      const text = within(field).getByText(value, { exact: true });
      expect(text).toBeVisible();
      expect(text.closest(".truncate")).toBeNull();
      expect(text).not.toHaveAttribute("title");
    }
  });

  it("keeps the full long Cache Write TTL split as wrapping text", async () => {
    await renderDetails(CACHE_WRITE_SESSION);
    const value = within(row("cache-write-ttl")).getByText(
      CACHE_WRITE_FULL_VALUE
    );
    expect(value).toBeVisible();
    expect(value).toHaveClass("min-w-0", "break-words");
    expect(value.parentElement).toHaveClass("flex-wrap");
    expect(value.closest(".truncate")).toBeNull();
    expect(value).not.toHaveAttribute("title");
  });

  it("does not add an inert tab stop to an already visible token value", async () => {
    await renderDetails();
    for (const [id, value] of TOKEN_ROWS) {
      const text = within(row(id)).getByText(value, { exact: true });
      expect(text).not.toHaveAttribute("tabindex");
      expect(text).not.toHaveAttribute("data-slot", "tooltip-trigger");
      expect(text.closest("button")).toBeNull();
    }
  });

  it("keeps each complete token counter beside its population sentence", async () => {
    await renderDetails(TOKENS_SESSION, true);
    for (const [id, value] of TOKEN_ROWS) {
      const field = row(id);
      expect(field).toHaveTextContent(value);
      expect(within(field).getByText(TOKENS_POPULATION_NOTE)).toBeVisible();
      expect(
        within(field).getByText(value, { exact: true }).closest(".truncate")
      ).toBeNull();
    }
  });

  it("states each row's value and explanation once, without a duplicate accessible tail", async () => {
    await renderDetails(TOKENS_SESSION, true);
    for (const [id, value] of TOKEN_ROWS) {
      const field = row(id);
      expect(within(field).getAllByText(value, { exact: true })).toHaveLength(
        1
      );
      expect(within(field).getAllByText(TOKENS_POPULATION_NOTE)).toHaveLength(
        1
      );
      const text = within(field).getByText(value, { exact: true });
      expect(text.querySelector(".sr-only")).toBeNull();
      expect(text).not.toHaveAttribute("aria-label");
    }
  });
});
