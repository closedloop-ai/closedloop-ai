import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
  BranchTraceUnavailableReason,
} from "@repo/api/src/types/branch-trace";
import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TimelineGrouping } from "../../../lib/sessions-timeline/timeline-model";
import { PrActivityTimeline } from "../pr-activity-timeline";
import { costStat } from "./pr-activity-timeline-header-stats.test-helpers";

const SESSIONS_RE = /2 sessions/;
const NO_SESSIONS_RE = /no sessions on this branch yet/i;
const NO_SESSION_ACTIVITY_RE = /no session activity/i;
const NO_MEASURABLE_DURATION_RE = /no measurable duration/i;
const NO_COST_ATTRIBUTED_RE = /no cost has been attributed yet/i;
const TWO_SESSIONS_RAN_RE = /2 sessions ran on this branch/;
const ONE_SESSION_RAN_RE = /^1 session ran on this branch/;
const NOT_TWO_SESSIONS_RE = /2 sessions?/;
const PR_TIMELINE_RE = /PR timeline/;
const WALL_CLOCK_LABEL_RE = /wall clock/i;
const TOKENS_RE = /tokens/i;
const COSIMO_UNAVAILABLE_RE = /Cosimo Unavailable/i;
const ALL_TIMING_UNAVAILABLE_RE = /Timing is unavailable for s1, s2/;
const SES_2_TIMING_UNAVAILABLE_RE = /Timing is unavailable for SES-2/;
const LATE_ACTIVITY_OMITTED_RE = /90-day timeline limit.*late-session/;
const LONG_RUNNING_ACTIVITY_OMITTED_RE = /90-day timeline limit.*long-running/;
const UNTIMED_TIMING_UNAVAILABLE_RE = /Timing is unavailable for untimed/;
const COSIMO_PARTIAL_COST_RE = /Cosimo \$5\.00\*/;
const GROUP_BY_NAME_RE = /group by/i;
const PHASE_BAR_LABEL_RE = /Implement \$5\.00.*Review \$5\.00/;

function bars(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(".bq-bar"));
}

function activeBars(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('.bq-bar:not([data-gap="true"])')
  );
}

describe("PrActivityTimeline (E1, per-user cost)", () => {
  it("renders one bar per clock-hour with gaps, plus a session-count header", () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 2,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T13:00:00.000Z",
          endedAt: "2026-06-10T14:00:00.000Z",
          estimatedCostUsd: 1,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { container } = render(<PrActivityTimeline detail={detail} />);
    expect(bars(container)).toHaveLength(4);
    expect(container.querySelectorAll('.bq-bar[data-gap="true"]')).toHaveLength(
      2
    );
    expect(screen.getByText(SESSIONS_RE)).toBeInTheDocument();
    expect(screen.getByText("240m 0s")).toBeInTheDocument();
    expect(screen.queryByText(WALL_CLOCK_LABEL_RE)).not.toBeInTheDocument();
  });

  it("renders a single color when every session shares one user", () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 3,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { container } = render(<PrActivityTimeline detail={detail} />);
    const keys = new Set(
      Array.from(container.querySelectorAll("[data-actor-key]")).map((el) =>
        el.getAttribute("data-actor-key")
      )
    );
    expect(keys.size).toBe(1);
  });

  it("renders canonical attributed cost while retaining raw estimated cost for compatibility", () => {
    const detail = makeBranchDetail({
      additions: 100,
      attributedCostUsd: 25,
      estimatedCostUsd: 100,
      sessions: [
        makeBranchSession({
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
          evenSplitCostUsd: 25,
          ownerUserName: "Cosimo",
        }),
      ],
    });

    const { container } = render(<PrActivityTimeline detail={detail} />);
    const stats = container.querySelector(".bq-stats");
    expect(stats).toHaveTextContent("$25.00");
    expect(stats).not.toHaveTextContent("$100.00");
    expect(stats).not.toHaveTextContent("LOC/$");
  });

  it("does not fall back from explicit null or zero attributed cost", () => {
    const session = makeBranchSession({
      startedAt: "2026-06-10T10:00:00.000Z",
      endedAt: "2026-06-10T11:00:00.000Z",
      estimatedCostUsd: 100,
    });
    const { container, rerender } = render(
      <PrActivityTimeline
        detail={makeBranchDetail({
          attributedCostUsd: null,
          estimatedCostUsd: 100,
          sessions: [session],
        })}
      />
    );
    expect(container.querySelector(".bq-stats")).toHaveTextContent(
      "Unavailable cost"
    );

    rerender(
      <PrActivityTimeline
        detail={makeBranchDetail({
          attributedCostUsd: 0,
          estimatedCostUsd: 100,
          sessions: [session],
        })}
      />
    );
    const stats = container.querySelector(".bq-stats");
    expect(stats).toHaveTextContent("$0.00");
    expect(stats).not.toHaveTextContent("$100.00");
  });

  it("concurrency-marks an hour with two distinct users (colored + sized by cost)", () => {
    const detail = makeBranchDetail({
      attributedCostUsd: 10,
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 6,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 4,
          ownerUserName: "Tamsin",
        }),
      ],
    });
    const { container } = render(<PrActivityTimeline detail={detail} />);
    const concurrent = container.querySelector(
      '.bq-bar[data-concurrent="true"]'
    );
    expect(concurrent).not.toBeNull();
    const segments =
      concurrent?.querySelectorAll<HTMLElement>("[data-actor-key]");
    expect(segments).toHaveLength(2);
    expect(
      Array.from(segments ?? []).map((el) => el.getAttribute("data-actor-key"))
    ).toEqual(["legacy:cosimo", "legacy:tamsin"]);
    expect(segments?.[0]?.style.height).toBe("60%");
    expect(segments?.[1]?.style.height).toBe("40%");
  });

  it("switches Branch timeline grouping without changing the bar total", () => {
    const start = Date.parse("2026-06-10T10:00:00.000Z");
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 10,
          ownerUserName: "Cosimo",
          activitySegments: [
            {
              confidence: 1,
              costUsd: 5,
              inputTokens: 500,
              outputTokens: 0,
              phase: "implement",
              startMs: start,
              endMs: start + 30 * 60_000,
            },
            {
              confidence: 1,
              costUsd: 5,
              inputTokens: 500,
              outputTokens: 0,
              phase: "review",
              startMs: start + 30 * 60_000,
              endMs: start + 60 * 60_000,
            },
          ],
        }),
      ],
    });
    const onGroupingChange = vi.fn();
    const onScrubHour = vi.fn();
    const { container, rerender } = render(
      <PrActivityTimeline
        detail={detail}
        grouping={TimelineGrouping.SessionOwner}
        onGroupingChange={onGroupingChange}
        onScrubHour={onScrubHour}
      />
    );

    expect(
      screen.getByRole("combobox", { name: GROUP_BY_NAME_RE })
    ).toHaveTextContent("Session owner");
    expect(activeBars(container)[0]).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Cosimo $10.00")
    );

    rerender(
      <PrActivityTimeline
        detail={detail}
        grouping={TimelineGrouping.ActivityPhase}
        onGroupingChange={onGroupingChange}
        onScrubHour={onScrubHour}
      />
    );

    expect(
      screen.getByRole("combobox", { name: GROUP_BY_NAME_RE })
    ).toHaveTextContent("Activity phase");
    expect(container.querySelector(".bq-stats")).toHaveTextContent("$10.00");
    expect(activeBars(container)[0]).toHaveAttribute(
      "aria-label",
      expect.stringMatching(PHASE_BAR_LABEL_RE)
    );
    expect(container.querySelectorAll("[data-actor-key]")).toHaveLength(2);
  });

  it("uses the rendered subtotal when Branch-level cost is unavailable", () => {
    const detail = makeBranchDetail({
      additions: 60,
      deletions: 0,
      estimatedCostUsd: null,
      sessions: [
        makeBranchSession({
          sessionId: "priced-session",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 6,
          ownerUserName: "Cosimo",
        }),
      ],
    });

    render(<PrActivityTimeline detail={detail} />);

    expect(within(costStat()).getByText("$6.00")).toBeInTheDocument();
    expect(screen.getByText("—", { exact: true })).toBeInTheDocument();
  });

  it("renders the standalone empty state when there are no sessions", () => {
    render(<PrActivityTimeline detail={makeBranchDetail({ sessions: [] })} />);
    expect(screen.getByText(NO_SESSIONS_RE)).toBeInTheDocument();
  });

  it("does NOT show the no-activity empty state when sessions and a transcript are linked but timing yields no bucketizable duration (FEA-4269)", () => {
    const instant = "2026-06-10T10:00:00.000Z";
    const detail = makeBranchDetail({
      status: BranchStatus.Merged,
      prState: "MERGED",
      prNumber: 3835,
      mergedAt: "2026-06-10T12:00:00.000Z",
      estimatedCostUsd: 34.45,
      sessionIds: ["s1", "s2"],
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: instant,
          endedAt: instant,
          estimatedCostUsd: 12,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: instant,
          endedAt: instant,
          estimatedCostUsd: 22,
          ownerUserName: "Tamsin",
        }),
      ],
      mergedTrace: [
        {
          type: "sessionstart",
          sessionId: "s1",
          t: instant,
          actor: { name: "Cosimo", harness: "claude" },
        },
        {
          type: "prompt",
          sessionId: "s1",
          t: instant,
          tMs: Date.parse(instant),
          cumCostUsd: null,
          actorName: "Cosimo",
          text: "kick off the work",
        },
      ],
    });
    const { container } = render(<PrActivityTimeline detail={detail} />);
    expect(bars(container)).toHaveLength(0);
    expect(screen.queryByText(NO_SESSION_ACTIVITY_RE)).not.toBeInTheDocument();
    expect(screen.queryByText(NO_SESSIONS_RE)).not.toBeInTheDocument();
    expect(screen.getByText(NO_MEASURABLE_DURATION_RE)).toBeInTheDocument();
    expect(screen.queryByText(NO_COST_ATTRIBUTED_RE)).not.toBeInTheDocument();
    expect(screen.getByText(TWO_SESSIONS_RAN_RE)).toBeInTheDocument();
    expect(screen.getByText(PR_TIMELINE_RE)).toBeInTheDocument();
    expect(screen.getByText("cost", { exact: true })).toBeInTheDocument();
    expect(screen.getAllByText("Unavailable")).toHaveLength(2);
    expect(container.textContent).not.toContain("$34.45");
    expect(screen.getByText(ALL_TIMING_UNAVAILABLE_RE)).toBeInTheDocument();
  });

  it("stars the chartable subtotal and names a loaded non-bucketable Session without changing LOC/$", () => {
    const detail = makeBranchDetail({
      additions: 120,
      deletions: 0,
      estimatedCostUsd: 12,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          slug: "SES-1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 5,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          slug: "SES-2",
          startedAt: "2026-06-10T12:00:00.000Z",
          endedAt: "2026-06-10T12:00:00.000Z",
          estimatedCostUsd: 7,
          ownerUserName: "Tamsin",
        }),
      ],
    });

    const { container } = render(<PrActivityTimeline detail={detail} />);

    expect(bars(container)).toHaveLength(1);
    const chartableCost = within(costStat()).getByText("$5.00*");
    expect(chartableCost).toHaveAccessibleDescription(
      SES_2_TIMING_UNAVAILABLE_RE
    );
    expect(screen.getByText("60m 0s*")).toHaveAccessibleDescription(
      SES_2_TIMING_UNAVAILABLE_RE
    );
    expect(screen.getByText("10", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("10*", { exact: true })).not.toBeInTheDocument();
    expect(container.textContent).not.toContain("$12.00");
  });

  it("stars the rendered subtotal when the global timeline cap omits a later Session", () => {
    const detail = makeBranchDetail({
      additions: 120,
      deletions: 0,
      estimatedCostUsd: 12,
      sessions: [
        makeBranchSession({
          sessionId: "early",
          slug: "early-session",
          startedAt: "2026-01-01T10:00:00.000Z",
          endedAt: "2026-01-01T11:00:00.000Z",
          estimatedCostUsd: 5,
        }),
        makeBranchSession({
          sessionId: "late",
          slug: "late-session",
          startedAt: "2026-05-01T10:00:00.000Z",
          endedAt: "2026-05-01T11:00:00.000Z",
          estimatedCostUsd: 7,
        }),
      ],
    });

    const { container } = render(
      <PrActivityTimeline detail={detail} onScrubHour={vi.fn()} />
    );

    expect(within(costStat()).getByText("$5.00*")).toHaveAccessibleDescription(
      LATE_ACTIVITY_OMITTED_RE
    );
    expect(screen.getByText("129600m 0s*")).toHaveAccessibleDescription(
      LATE_ACTIVITY_OMITTED_RE
    );
    expect(screen.getByText("10", { exact: true })).toBeInTheDocument();
    expect(container.textContent).not.toContain("$12.00");
  });

  it("stars the rendered portion when one Session exceeds the timeline cap", () => {
    const detail = makeBranchDetail({
      additions: 1000,
      deletions: 0,
      estimatedCostUsd: 100,
      sessions: [
        makeBranchSession({
          sessionId: "long-running",
          slug: "long-running",
          startedAt: "2026-01-01T10:00:00.000Z",
          endedAt: "2026-04-11T10:00:00.000Z",
          estimatedCostUsd: 100,
        }),
      ],
    });

    const { container } = render(
      <PrActivityTimeline detail={detail} onScrubHour={vi.fn()} />
    );

    expect(within(costStat()).getByText("$90.00*")).toHaveAccessibleDescription(
      LONG_RUNNING_ACTIVITY_OMITTED_RE
    );
    expect(screen.getByText("129600m 0s*")).toHaveAccessibleDescription(
      LONG_RUNNING_ACTIVITY_OMITTED_RE
    );
    expect(screen.getByText("10", { exact: true })).toBeInTheDocument();
    expect(container.textContent).not.toContain("$100.00");
  });

  it("keeps a known subtotal when priced and unpriced activity share an owner-hour", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 8,
      sessions: [
        makeBranchSession({
          sessionId: "priced",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 5,
          evenSplitCostUsd: 5,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "unpriced",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: null,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "untimed",
          slug: "",
          name: " ",
          navigableRef: "",
          startedAt: "2026-06-10T12:00:00.000Z",
          endedAt: "2026-06-10T12:00:00.000Z",
          estimatedCostUsd: 3,
        }),
      ],
    });

    const { container } = render(
      <PrActivityTimeline detail={detail} onScrubHour={vi.fn()} />
    );

    const chartableCost = within(costStat()).getByText("$5.00*");
    expect(chartableCost).toHaveAccessibleDescription(
      UNTIMED_TIMING_UNAVAILABLE_RE
    );
    expect(bars(container)[0]).toHaveAttribute(
      "aria-label",
      expect.stringMatching(COSIMO_PARTIAL_COST_RE)
    );
  });

  it("renders unavailable-cost activity as an active bar aligned with the playhead", () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: null,
          ownerUserName: "Cosimo",
          inputTokens: 500,
        }),
      ],
    });
    const { container } = render(
      <PrActivityTimeline
        activeHourStart="2026-06-10T10:00:00.000Z"
        detail={detail}
        onScrubHour={vi.fn()}
      />
    );
    expect(bars(container)).toHaveLength(1);
    expect(bars(container)[0]).toHaveClass("hot");
    expect(bars(container)[0]).not.toHaveAttribute("data-gap");
    expect(bars(container)[0]).toHaveAttribute(
      "aria-label",
      expect.stringMatching(COSIMO_UNAVAILABLE_RE)
    );
    expect(
      screen.queryByText(NO_MEASURABLE_DURATION_RE)
    ).not.toBeInTheDocument();
    expect(screen.getByText(PR_TIMELINE_RE)).toBeInTheDocument();
  });

  it("still renders real cost bars when only SOME hours are un-priced (gaps stay honest)", () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 4,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T13:00:00.000Z",
          endedAt: "2026-06-10T14:00:00.000Z",
          estimatedCostUsd: null,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { container } = render(<PrActivityTimeline detail={detail} />);
    expect(bars(container).length).toBeGreaterThan(0);
    expect(container.querySelectorAll("[data-actor-key]").length).toBe(2);
    const activityOnlySegment = bars(container)
      .at(-1)
      ?.querySelector<HTMLElement>("[data-actor-key]");
    expect(
      Number.parseFloat(activityOnlySegment?.style.height ?? "0")
    ).toBeGreaterThan(0);
  });

  it("labels the tooltip's token split as TOKENS so it isn't read as sub-costs of the dollar figure", async () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 3,
          ownerUserName: "Cosimo",
          inputTokens: 1_200_000,
        }),
      ],
    });
    const { container } = render(
      <PrActivityTimeline detail={detail} onScrubHour={vi.fn()} />
    );
    const [bar] = bars(container);
    await userEvent.hover(bar as HTMLElement);
    const label = document.querySelector(".bq-tip-splitlabel");
    expect(label?.textContent).toMatch(TOKENS_RE);
    expect(document.body.textContent).toContain("1.2M");
  });

  it("carries an hour bucket at the k ceiling up to 1M rather than the invalid 1000k tier", async () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 3,
          ownerUserName: "Cosimo",
          inputTokens: 999_950,
          outputTokens: 1500,
        }),
      ],
    });
    const { container } = render(
      <PrActivityTimeline detail={detail} onScrubHour={vi.fn()} />
    );
    const [bar] = bars(container);
    await userEvent.hover(bar as HTMLElement);
    const splitValues = Array.from(
      document.querySelectorAll(".bq-tip-spv")
    ).map((node) => node.textContent);
    expect(splitValues).toEqual(["1M", "1.5k", "—"]);
  });

  it("clears a keyboard-opened tooltip when its timeline bar loses focus", async () => {
    const user = userEvent.setup();
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 3,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { container } = render(
      <PrActivityTimeline detail={detail} onScrubHour={vi.fn()} />
    );
    const [bar] = bars(container);
    if (!bar) {
      throw new Error("Expected a focusable timeline bar");
    }

    await user.tab();
    expect(bar).toHaveFocus();
    expect(document.querySelector(".bq-tip")).toBeInTheDocument();

    await user.tab();
    expect(bar).not.toHaveFocus();
    expect(document.querySelector(".bq-tip")).not.toBeInTheDocument();
  });

  it("shows a defensible starred LOC/$ value for incomplete trace evidence", () => {
    const detail = makeBranchDetail({
      additions: 20,
      attributedCostUsd: 5,
      estimatedCostUsd: 10,
      deletions: 0,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 4,
          evenSplitCostUsd: 2,
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T12:00:00.000Z",
          endedAt: "2026-06-10T13:00:00.000Z",
          estimatedCostUsd: 6,
          evenSplitCostUsd: 3,
        }),
      ],
    });
    render(
      <PrActivityTimeline
        detail={detail}
        traceState={{
          aggregateCompleteness: {
            state: BranchTraceCompletenessState.Incomplete,
          },
          completeness: { state: BranchTraceCompletenessState.Incomplete },
          qualifyingSessionCount: 2,
          sessions: [
            {
              identity: {
                artifactId: "s1",
                name: "Loaded Session",
                navigableRef: "SES-1",
                slug: "SES-1",
              },
              state: BranchTraceSessionHydrationState.Loaded,
            },
            {
              identity: {
                artifactId: "s2",
                name: "Unavailable Session",
                navigableRef: "SES-2",
                slug: "SES-2",
              },
              reason: BranchTraceUnavailableReason.Permission,
              state: BranchTraceSessionHydrationState.Unavailable,
            },
          ],
        }}
      />
    );

    expect(within(costStat()).getByText("$2.00*")).toBeInTheDocument();
    expect(screen.getByText("10*")).toBeInTheDocument();
    expect(screen.getByText("LOC/$")).toBeInTheDocument();
  });

  it("counts DISTINCT sessions (not raw rows) in the no-bars message when one session is linked twice (FEA-4269)", () => {
    const instant = "2026-06-10T10:00:00.000Z";
    const duplicatedSession = {
      sessionId: "s1",
      startedAt: instant,
      endedAt: instant,
      estimatedCostUsd: 5,
      ownerUserName: "Cosimo",
    };
    const detail = makeBranchDetail({
      estimatedCostUsd: 5,
      sessions: [
        makeBranchSession(duplicatedSession),
        makeBranchSession(duplicatedSession),
      ],
    });
    render(<PrActivityTimeline detail={detail} />);
    expect(screen.getByText(ONE_SESSION_RAN_RE)).toBeInTheDocument();
    expect(screen.queryByText(NOT_TWO_SESSIONS_RE)).not.toBeInTheDocument();
    expect(screen.queryByText(TWO_SESSIONS_RAN_RE)).not.toBeInTheDocument();
  });

  it("fires onScrubHour with the bar's hour and highlights the active bar", async () => {
    const onScrubHour = vi.fn();
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 3,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { container } = render(
      <PrActivityTimeline
        activeHourStart="2026-06-10T10:00:00.000Z"
        detail={detail}
        onScrubHour={onScrubHour}
      />
    );
    const [bar] = bars(container);
    expect(bar?.className).toContain("hot");
    await userEvent.click(bar as HTMLElement);
    expect(onScrubHour).toHaveBeenCalledWith("2026-06-10T10:00:00.000Z");
  });
});
