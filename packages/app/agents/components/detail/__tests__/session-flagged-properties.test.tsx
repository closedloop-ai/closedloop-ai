import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { getSessionSyncStatus } from "@repo/app/agents/lib/session-sync-status";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { LaunchThreadSource } from "@repo/lib/harness/launch-attribution";
import { render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../../lib/session-transcript-href";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  LAUNCH_THREAD_SOURCE_LABELS,
  SESSION_LAUNCH_ATTRIBUTION_SKILL_LABEL,
} from "../session-launch-attribution-view";
import { SessionCostValue } from "../values/session-cost-value";
import { useSessionSyncValueLabel } from "../values/session-sync-value";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

const ESTIMATE = "EST-NODE";
const CLOSEDLOOP_ESTIMATE = "ClosedLoop estimate";
const CLAUDE_REPORTED = "Claude reported";

function flagWrapper(enabledFlags: readonly string[]) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        {children}
      </FeatureFlagAdapterProvider>
    );
  };
}

function syncingSession(
  availability: TranscriptAvailability | null
): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    lastSyncedAt: undefined,
    transcriptDisposition: TranscriptDisposition.Syncing,
    transcripts:
      availability === null
        ? []
        : [
            {
              fileKey: MAIN_TRANSCRIPT_FILE_KEY,
              availability,
              uploadedAt: null,
              permanentFailureReason: null,
            },
          ],
  });
}

const NEVER_EXPECTED_LABEL = getSessionSyncStatus({
  lastSyncedAt: undefined,
  transcriptDisposition: TranscriptDisposition.NeverExpected,
  transcriptDispositionReason: undefined,
}).valueLabel;
const SYNCING_LABEL = getSessionSyncStatus({
  lastSyncedAt: undefined,
  transcriptDisposition: TranscriptDisposition.Syncing,
  transcriptDispositionReason: undefined,
}).valueLabel;

describe("useSessionSyncValueLabel", () => {
  it("swaps to the never-expected verdict when the prop and a Missing main transcript agree", () => {
    const { result } = renderHook(
      () =>
        useSessionSyncValueLabel(
          syncingSession(TranscriptAvailability.Missing),
          true
        ),
      { wrapper: flagWrapper([]) }
    );
    expect(NEVER_EXPECTED_LABEL).not.toBe(SYNCING_LABEL);
    expect(result.current).toBe(NEVER_EXPECTED_LABEL);
  });

  it("treats a session with no main transcript summary as absent", () => {
    const { result } = renderHook(
      () => useSessionSyncValueLabel(syncingSession(null), true),
      { wrapper: flagWrapper([]) }
    );
    expect(result.current).toBe(NEVER_EXPECTED_LABEL);
  });

  it.each([
    {
      name: "the main transcript arrived",
      availability: TranscriptAvailability.Available,
      neverExpected: true,
    },
    {
      name: "the surface did not report never-expected",
      availability: TranscriptAvailability.Missing,
      neverExpected: false,
    },
  ])(
    "keeps the cloud verdict when $name",
    ({ availability, neverExpected }) => {
      const { result } = renderHook(
        () =>
          useSessionSyncValueLabel(syncingSession(availability), neverExpected),
        { wrapper: flagWrapper([]) }
      );
      expect(result.current).toBe(SYNCING_LABEL);
    }
  );
});

describe("Canonical Details Sync", () => {
  it("renders the Sync row with the verdict", () => {
    renderCanonicalSessionDetails(
      syncingSession(TranscriptAvailability.Available)
    );
    expect(screen.getByText("Sync")).toBeInTheDocument();
    expect(screen.getByText(SYNCING_LABEL ?? "")).toBeInTheDocument();
  });

  it("renders nothing when the producer omits disposition and sync time", () => {
    const session = createAgentSessionDetailFixture({
      lastSyncedAt: undefined,
      transcriptDisposition: undefined,
      transcriptDispositionReason: undefined,
      cloudSyncState: undefined,
    });
    renderCanonicalSessionDetails(session);
    expect(screen.queryByRole("group", { name: "Sync" })).toBeNull();
    expect(screen.getByText("Session details")).toBeVisible();
  });
});

describe("SessionCostValue", () => {
  function costSession(
    overrides: Partial<AgentSessionDetail>
  ): AgentSessionDetail {
    return createAgentSessionDetailFixture({
      billingMode: null,
      estimatedCost: 12.5,
      inputTokens: 1000,
      outputTokens: 1000,
      turns: 1,
      ...overrides,
    });
  }

  it("returns the estimate alone when Claude reported nothing", () => {
    render(
      <SessionCostValue
        estimate={ESTIMATE}
        session={costSession({ authoritativeCostUsd: null })}
      />,
      { wrapper: flagWrapper([]) }
    );
    expect(screen.queryByText(CLAUDE_REPORTED)).toBeNull();
    expect(screen.queryByText(CLOSEDLOOP_ESTIMATE)).toBeNull();
  });

  it("renders both figures with captions when the estimate is a figure", () => {
    render(
      <SessionCostValue
        estimate={ESTIMATE}
        session={costSession({ authoritativeCostUsd: 3 })}
      />,
      { wrapper: flagWrapper([]) }
    );
    expect(screen.getByText(CLOSEDLOOP_ESTIMATE)).toBeInTheDocument();
    expect(screen.getByText(CLAUDE_REPORTED)).toBeInTheDocument();
    expect(screen.getByText("$3.00")).toBeInTheDocument();
  });

  it("drops the estimate caption when the estimate is not a figure", () => {
    render(
      <SessionCostValue
        estimate={ESTIMATE}
        session={costSession({ authoritativeCostUsd: 3, estimatedCost: null })}
      />,
      { wrapper: flagWrapper([]) }
    );
    expect(screen.getByText(ESTIMATE)).toBeInTheDocument();
    expect(screen.queryByText(CLOSEDLOOP_ESTIMATE)).toBeNull();
    expect(screen.getByText(CLAUDE_REPORTED)).toBeInTheDocument();
  });
});

describe("Canonical Details launch attribution", () => {
  function renderAttribution(facet: Record<string, string | number> | null) {
    const session = createAgentSessionDetailFixture({
      metadata: facet === null ? null : { harnessLaunchAttribution: facet },
    });
    return renderCanonicalSessionDetails(session);
  }

  it("renders nothing when there is no attribution facet", () => {
    renderAttribution(null);
    for (const label of [
      "Thread",
      "Agent role",
      SESSION_LAUNCH_ATTRIBUTION_SKILL_LABEL,
      "Prompt source",
    ]) {
      expect(screen.queryByRole("group", { name: label })).toBeNull();
    }
    expect(screen.getByText("Session details")).toBeVisible();
  });

  it("renders thread with depth and role with nickname for a Codex facet", () => {
    renderAttribution({
      agentNickname: "scout",
      agentRole: "explorer",
      depth: 2,
      threadSource: LaunchThreadSource.Subagent,
    });
    expect(
      screen.getByText(
        `${LAUNCH_THREAD_SOURCE_LABELS[LaunchThreadSource.Subagent]} (depth 2)`
      )
    ).toBeInTheDocument();
    expect(screen.getByText("explorer (scout)")).toBeInTheDocument();
    expect(screen.queryByText("Prompt source")).toBeNull();
    expect(
      screen.queryByText(SESSION_LAUNCH_ATTRIBUTION_SKILL_LABEL)
    ).toBeNull();
  });

  it("renders thread and role without suffixes when depth and nickname are absent", () => {
    renderAttribution({
      agentRole: "explorer",
      threadSource: LaunchThreadSource.User,
    });
    expect(
      screen.getByText(LAUNCH_THREAD_SOURCE_LABELS[LaunchThreadSource.User])
    ).toBeInTheDocument();
    expect(screen.getByText("explorer")).toBeInTheDocument();
  });

  it("renders the skill and prompt-source rows for a Claude facet, with no thread row", () => {
    renderAttribution({
      firstAttributedSkill: "review-skill",
      promptSource: "custom-source",
    });
    expect(
      screen.getByText(SESSION_LAUNCH_ATTRIBUTION_SKILL_LABEL)
    ).toBeInTheDocument();
    expect(screen.getByText("Prompt source")).toBeInTheDocument();
    expect(screen.getByText("custom-source")).toBeInTheDocument();
    expect(screen.queryByText("Thread")).toBeNull();
    expect(screen.queryByText("Agent role")).toBeNull();
  });
});

describe("Canonical Details Cache Write", () => {
  it("renders the 5m/1h split when a model reported it", () => {
    const session = createAgentSessionDetailFixture({
      tokenUsageByModel: [
        {
          model: "claude-opus",
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 3500,
          cacheWrite5mTokens: 1500,
          cacheWrite1hTokens: 2000,
          estimatedCostUsd: 1,
        },
      ],
    });
    renderCanonicalSessionDetails(session);
    expect(screen.getByText("Cache Write")).toBeInTheDocument();
    const row = sessionDetailsValue("Cache Write");
    expect(row?.textContent).toContain(
      `${(1500).toLocaleString()} (5m TTL) | ${(2000).toLocaleString()} (1h TTL)`
    );
  });

  it("renders nothing when no model reported a split", () => {
    const session = createAgentSessionDetailFixture();
    renderCanonicalSessionDetails(session);
    expect(screen.queryByRole("group", { name: "Cache Write" })).toBeNull();
    expect(screen.getByText("Session details")).toBeVisible();
  });
});
