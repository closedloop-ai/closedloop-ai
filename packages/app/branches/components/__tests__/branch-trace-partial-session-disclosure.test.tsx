import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  BranchTraceSessionHydrationState,
  type MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import { createFakeTraceCommentsSource } from "@repo/app/agents/data-source/__tests__/fake-trace-comments-source";
import { TraceCommentsDataSourceProvider } from "@repo/app/agents/data-source/trace-comments-provider";
import { traceBranchUnreadableItemsNote } from "@repo/app/shared/lib/trace-truncation-copy";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { BranchesDataSource } from "../../data-source/branches-data-source";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import { BranchShellView } from "../branch-shell-view";
import {
  baseProps,
  makeCommentsResponse,
  makeDetail,
  makeTraceComment,
} from "./branch-detail-page.fixtures";

const SESSIONS_TIMELINE_TAB_RE = /^Sessions$/i;
const KEPT_BEFORE = "Readable extent before the corrupt one";
const KEPT_AFTER = "Readable extent after the corrupt one";
const KEPT_BEFORE_RE = new RegExp(KEPT_BEFORE);
const KEPT_AFTER_RE = new RegExp(KEPT_AFTER);
const ONE_UNREADABLE_RE = new RegExp(traceBranchUnreadableItemsNote(1));
const STALE_CLIENT_UNAVAILABLE_NOTICE =
  "Loaded trace turns remain visible. Additional Session trace activity could not be loaded.";
const ABSURD_DURATION_RE = /\d{5,}m \d+s/;
const VALID_DURATION_RE = /^1m 30s$/;
const NOT_A_NUMBER_RE = /NaN/;
const TRACE_START = Date.parse("2026-06-10T10:00:00.000Z");
const UNREPRESENTABLE_END_MS = 9_000_000_000_000_000;

describe("Branch merged-trace partial-Session disclosure (ISS-9723)", () => {
  it("renders the readable extents and says how many were dropped", async () => {
    await renderSessionsTab();

    await waitFor(() =>
      expect(screen.getByText(KEPT_BEFORE_RE)).toBeInTheDocument()
    );
    expect(screen.getByText(KEPT_AFTER_RE)).toBeInTheDocument();
    expect(screen.getByText(ONE_UNREADABLE_RE)).toBeInTheDocument();
  });

  it("still discloses to a client that stripped the count", async () => {
    await renderSessionsTab({ stripUnreadableCounts: true });

    await waitFor(() =>
      expect(screen.getByText(KEPT_BEFORE_RE)).toBeInTheDocument()
    );
    expect(
      screen.getByText(STALE_CLIENT_UNAVAILABLE_NOTICE)
    ).toBeInTheDocument();
    expect(screen.queryByText(ONE_UNREADABLE_RE)).not.toBeInTheDocument();
  });

  it("prints no fabricated duration for a kept extent the fold refused", async () => {
    await renderSessionsTab();

    await waitFor(() =>
      expect(screen.getByText(KEPT_BEFORE_RE)).toBeInTheDocument()
    );
    expect(screen.getByText(VALID_DURATION_RE)).toBeInTheDocument();
    expect(screen.queryByText(ABSURD_DURATION_RE)).not.toBeInTheDocument();
    expect(screen.queryByText(NOT_A_NUMBER_RE)).not.toBeInTheDocument();
  });
});

function partialTraceResult(): BranchTraceResult {
  const completeness = {
    state: BranchTraceCompletenessState.Incomplete,
  } as const;
  return {
    items: partialTraceItems(),
    sessions: [
      {
        identity: {
          artifactId: "s1",
          name: "Partial Session",
          navigableRef: "SES-1",
          slug: "SES-1",
        },
        state: BranchTraceSessionHydrationState.Loaded,
        unreadableItemCount: 1,
      },
      {
        identity: {
          artifactId: "s2",
          name: "Whole Session",
          navigableRef: "SES-2",
          slug: "SES-2",
        },
        state: BranchTraceSessionHydrationState.Loaded,
      },
    ],
    qualifyingSessionCount: 2,
    completeness,
    aggregateCompleteness: completeness,
  };
}

function partialTraceItems(): MergedTraceItem[] {
  return [
    {
      type: "say",
      sessionId: "s1",
      t: new Date(TRACE_START).toISOString(),
      tMs: TRACE_START,
      cumCostUsd: null,
      actorName: "alice",
      text: KEPT_BEFORE,
    },
    {
      type: "tools",
      sessionId: "s1",
      t: new Date(TRACE_START + 1000).toISOString(),
      tMs: TRACE_START + 1000,
      endMs: UNREPRESENTABLE_END_MS,
      summary: "read files",
      hasFail: false,
      failN: 0,
    },
    {
      type: "say",
      sessionId: "s1",
      t: new Date(TRACE_START + 2000).toISOString(),
      tMs: TRACE_START + 2000,
      cumCostUsd: null,
      actorName: "alice",
      text: KEPT_AFTER,
    },
    {
      type: "tools",
      sessionId: "s2",
      t: new Date(TRACE_START + 10_000).toISOString(),
      tMs: TRACE_START + 10_000,
      endMs: TRACE_START + 100_000,
      summary: "run tests",
      hasFail: false,
      failN: 0,
    },
  ];
}

function countStrippedTraceResult(): BranchTraceResult {
  const result = partialTraceResult();
  return {
    ...result,
    sessions: result.sessions.map((session) =>
      session.state === BranchTraceSessionHydrationState.Loaded
        ? {
            identity: session.identity,
            state: BranchTraceSessionHydrationState.Loaded,
          }
        : session
    ),
  };
}

async function renderSessionsTab({
  stripUnreadableCounts = false,
}: {
  stripUnreadableCounts?: boolean;
} = {}): Promise<void> {
  const result = stripUnreadableCounts
    ? countStrippedTraceResult()
    : partialTraceResult();
  const source: BranchesDataSource = {
    scope: "test",
    list: () => Promise.reject(new Error("list unused")),
    detail: () => Promise.reject(new Error("detail unused")),
    comments: (id) => Promise.resolve(makeCommentsResponse(id)),
    trace: () => Promise.resolve(result),
    usage: () => Promise.reject(new Error("usage unused")),
    analytics: () => Promise.reject(new Error("analytics unused")),
  };
  render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <BranchesDataSourceProvider dataSource={source}>
        <TraceCommentsDataSourceProvider
          dataSource={createFakeTraceCommentsSource({
            commentsByTarget: new Map(),
            makeTraceComment,
          })}
        >
          <BranchShellView {...baseProps({ detail: makeDetail() })} />
        </TraceCommentsDataSourceProvider>
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
  await userEvent.click(
    screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
  );
}
