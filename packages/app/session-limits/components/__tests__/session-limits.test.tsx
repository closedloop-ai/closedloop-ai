import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  SessionLimitWindowLabel,
  SessionLimitWindowShortLabel,
} from "../../lib/window-labels";
import {
  type SessionLimits,
  type SessionLimitsState,
  SessionLimitsStatus,
} from "../../types";
import { SessionLimitsBars } from "../session-limits-bars";
import { SessionLimitsDetail } from "../session-limits-detail";
import { SessionLimitsNav } from "../session-limits-nav";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const NOW = new Date("2026-07-19T12:00:00.000Z");
const SONNET_RE = /Sonnet/;
const CREDIT_SUMMARY_RE = /\$3\.50 of \$20\.00/;
const USED_PERCENT_RE = /% used/;
const AS_OF_RE = /As of/;
const ZERO_USED_TEXT = "0% used";
const ABSOLUTE_DATE_RE = /Jul 19/;
const RESET_RELATIVE_RE = /in 3h/;

function readyState(limits: SessionLimits): SessionLimitsState {
  return { status: SessionLimitsStatus.Ready, limits };
}

function makeLimits(overrides: Partial<SessionLimits> = {}): SessionLimits {
  return {
    fiveHour: { utilization: 42, resetsAt: "2026-07-19T15:00:00.000Z" },
    sevenDay: { utilization: 70, resetsAt: "2026-07-21T12:00:00.000Z" },
    sevenDayOpus: null,
    sevenDaySonnet: { utilization: 55, resetsAt: "2026-07-21T12:00:00.000Z" },
    extraUsage: {
      isEnabled: true,
      monthlyLimitUsd: 20,
      usedCreditsUsd: 3.5,
      utilization: 17.5,
    },
    fetchedAt: "2026-07-19T12:00:00.000Z",
    ...overrides,
  };
}

const SUBSET_ONLY_WINDOWS: { label: string; limits: SessionLimits }[] = [
  {
    label: SessionLimitWindowLabel.SevenDaySonnet,
    limits: makeLimits({
      fiveHour: null,
      sevenDay: null,
      sevenDaySonnet: { utilization: 55, resetsAt: null },
    }),
  },
  {
    label: SessionLimitWindowLabel.SevenDayOpus,
    limits: makeLimits({
      fiveHour: null,
      sevenDay: null,
      sevenDaySonnet: null,
      sevenDayOpus: { utilization: 33, resetsAt: null },
    }),
  },
];

describe("SessionLimitsBars", () => {
  it("renders the session and week bars with floored usage", () => {
    render(<SessionLimitsBars limits={makeLimits()} now={NOW} />);
    expect(
      screen.getByText(SessionLimitWindowShortLabel.FiveHour)
    ).toBeInTheDocument();
    expect(screen.getByText("42% used")).toBeInTheDocument();
    expect(screen.getByText("Current week")).toBeInTheDocument();
    expect(screen.getByText("70% used")).toBeInTheDocument();
    expect(screen.queryByText(SONNET_RE)).not.toBeInTheDocument();
  });

  it("omits a bar with no data", () => {
    render(
      <SessionLimitsBars limits={makeLimits({ fiveHour: null })} now={NOW} />
    );
    expect(
      screen.queryByText(SessionLimitWindowShortLabel.FiveHour)
    ).not.toBeInTheDocument();
    expect(screen.getByText("Current week")).toBeInTheDocument();
  });

  it("renders nothing when no window is present", () => {
    const { container } = render(
      <SessionLimitsBars
        limits={makeLimits({
          fiveHour: null,
          sevenDay: null,
          sevenDayOpus: null,
          sevenDaySonnet: null,
          extraUsage: null,
        })}
        now={NOW}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("falls back to a subset window so the summary is never empty", () => {
    render(
      <SessionLimitsBars
        limits={makeLimits({
          fiveHour: null,
          sevenDay: null,
          sevenDaySonnet: { utilization: 55, resetsAt: null },
        })}
        now={NOW}
      />
    );
    expect(screen.getByText("Current week, Sonnet")).toBeInTheDocument();
    expect(screen.getByText("55% used")).toBeInTheDocument();
  });

  it("names an Opus-only week in full instead of shortening it", () => {
    render(
      <SessionLimitsBars
        limits={makeLimits({
          fiveHour: null,
          sevenDay: null,
          sevenDaySonnet: null,
          sevenDayOpus: { utilization: 33, resetsAt: null },
        })}
        now={NOW}
      />
    );
    expect(
      screen.getByText(SessionLimitWindowLabel.SevenDayOpus)
    ).toBeInTheDocument();
    expect(screen.getByText("33% used")).toBeInTheDocument();
    expect(
      screen.queryByText(SessionLimitWindowShortLabel.SevenDay)
    ).not.toBeInTheDocument();
  });

  it("falls back to extra-usage credits when it is the only window", () => {
    render(
      <SessionLimitsBars
        limits={makeLimits({
          fiveHour: null,
          sevenDay: null,
          sevenDaySonnet: null,
          extraUsage: {
            isEnabled: true,
            monthlyLimitUsd: 20,
            usedCreditsUsd: 3.5,
            utilization: 17.5,
          },
        })}
        now={NOW}
      />
    );
    expect(screen.getByText("Extra usage")).toBeInTheDocument();
    expect(screen.getByText("17% used")).toBeInTheDocument();
  });
});

describe("SessionLimitsDetail", () => {
  it("renders every available window plus extra-usage credits", () => {
    render(<SessionLimitsDetail limits={makeLimits()} now={NOW} />);
    expect(screen.getByText("Current session (5 hours)")).toBeInTheDocument();
    expect(screen.getByText("Current week, all models")).toBeInTheDocument();
    expect(screen.getByText("Current week, Sonnet")).toBeInTheDocument();
    expect(screen.getByText("Extra usage")).toBeInTheDocument();
    expect(screen.getByText(CREDIT_SUMMARY_RE)).toBeInTheDocument();
    expect(
      screen.queryByText(SessionLimitWindowLabel.SevenDayOpus)
    ).not.toBeInTheDocument();
  });

  it("shows a subscription hint when nothing is available", () => {
    render(
      <SessionLimitsDetail
        limits={makeLimits({
          fiveHour: null,
          sevenDay: null,
          sevenDaySonnet: null,
          extraUsage: null,
        })}
        now={NOW}
      />
    );
    expect(screen.getByTestId("limits-empty")).toBeInTheDocument();
  });

  it("shows freshness in the footer and tucks the source into a tooltip", () => {
    render(
      <SessionLimitsDetail
        limits={makeLimits({
          source: "statusline",
          fetchedAt: "2026-07-19T11:55:00.000Z",
        })}
        now={NOW}
      />
    );
    const provenance = screen.getByTestId("session-limits-provenance");
    expect(provenance).toHaveTextContent("Updated 5m ago");
    expect(within(provenance).getByTestId("tooltip-content")).toHaveTextContent(
      "Source: Statusline"
    );
  });

  it("shows freshness without a tooltip when the source is unknown", () => {
    render(
      <SessionLimitsDetail
        limits={makeLimits({
          source: null,
          fetchedAt: "2026-07-19T11:55:00.000Z",
        })}
        now={NOW}
      />
    );
    const provenance = screen.getByTestId("session-limits-provenance");
    expect(provenance).toHaveTextContent("Updated 5m ago");
    expect(
      within(provenance).queryByTestId("tooltip-content")
    ).not.toBeInTheDocument();
  });

  it("omits the provenance footer when fetched-at is unknown", () => {
    render(
      <SessionLimitsDetail
        limits={makeLimits({ source: "statusline", fetchedAt: null })}
        now={NOW}
      />
    );
    expect(
      screen.queryByTestId("session-limits-provenance")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("session-limits-stale-note")
    ).not.toBeInTheDocument();
  });
});

describe("SessionLimitsNav", () => {
  it("renders nothing without subscription limits", () => {
    const { container: nullContainer } = render(
      <SessionLimitsNav
        now={NOW}
        state={{ status: SessionLimitsStatus.Unavailable }}
      />
    );
    expect(nullContainer).toBeEmptyDOMElement();

    const { container: emptyContainer } = render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(
          makeLimits({
            fiveHour: null,
            sevenDay: null,
            sevenDayOpus: null,
            sevenDaySonnet: null,
            extraUsage: null,
          })
        )}
      />
    );
    expect(emptyContainer).toBeEmptyDOMElement();
  });

  it("renders the clickable trigger when limits exist", () => {
    render(<SessionLimitsNav now={NOW} state={readyState(makeLimits())} />);
    expect(
      screen.getByTestId("session-limits-nav-trigger")
    ).toBeInTheDocument();
    const trigger = screen.getByTestId("session-limits-nav-trigger");
    expect(trigger).toHaveAttribute(
      "aria-label",
      "Session limits: Current session 42% used, Current week 70% used. View details"
    );
  });

  it("mounts a trigger with visible content for a subset-only snapshot", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(
          makeLimits({
            fiveHour: null,
            sevenDay: null,
            sevenDaySonnet: { utilization: 55, resetsAt: null },
          })
        )}
      />
    );
    expect(
      screen.getByTestId("session-limits-nav-trigger")
    ).toBeInTheDocument();
    expect(screen.getByTestId("session-limits-bars")).toBeInTheDocument();
    expect(screen.getByText("Current week, Sonnet")).toBeInTheDocument();
  });

  it.each(SUBSET_ONLY_WINDOWS)(
    "names $label the same in the sidebar and in the drawer",
    ({ limits }) => {
      const sidebar = render(<SessionLimitsBars limits={limits} now={NOW} />);
      const sidebarTitle = sidebar
        .getByTestId("limit-bar")
        .querySelector("span[title]");
      const sidebarName = sidebarTitle?.textContent ?? "";
      expect(sidebarTitle).toHaveAttribute("title", sidebarName);
      sidebar.unmount();

      const drawer = render(<SessionLimitsDetail limits={limits} now={NOW} />);
      expect(drawer.getByText(sidebarName)).toBeInTheDocument();
    }
  );

  it("hides when extra usage is enabled but has no utilization to draw", () => {
    const { container } = render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(
          makeLimits({
            fiveHour: null,
            sevenDay: null,
            sevenDaySonnet: null,
            extraUsage: {
              isEnabled: true,
              monthlyLimitUsd: 20,
              usedCreditsUsd: null,
              utilization: null,
            },
          })
        )}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("SessionLimitsNav four states", () => {
  it("renders a loading affordance, not bars, while the snapshot is unresolved", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={{ status: SessionLimitsStatus.Loading }}
      />
    );
    expect(screen.getByTestId("session-limits-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("session-limits-bars")).not.toBeInTheDocument();
    expect(screen.queryByText(USED_PERCENT_RE)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  });

  it("places the skeleton in the same box the resolved summary lands in", () => {
    const loading = render(
      <SessionLimitsNav
        now={NOW}
        state={{ status: SessionLimitsStatus.Loading }}
      />
    );
    const skeletonBox = loading.getByTestId(
      "session-limits-loading"
    ).parentElement;
    loading.unmount();

    const ready = render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(makeLimits())}
        timeZone="UTC"
      />
    );
    const trigger = ready.getByTestId("session-limits-nav-trigger");

    for (const padding of ["px-2", "py-1.5"]) {
      expect(skeletonBox?.className).toContain(padding);
      expect(trigger.className).toContain(padding);
    }
  });

  it("hides itself entirely when no subscription credential resolved", () => {
    const { container } = render(
      <SessionLimitsNav
        now={NOW}
        state={{ status: SessionLimitsStatus.Unavailable }}
      />
    );
    expect(container).toBeEmptyDOMElement();
    expect(
      screen.queryByTestId("session-limits-loading")
    ).not.toBeInTheDocument();
  });

  it("sets the stale caveat apart from the per-bar reset lines", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(
          makeLimits({ fetchedAt: "2026-07-19T11:20:00.000Z" })
        )}
        timeZone="UTC"
      />
    );
    const note = screen.getByTestId("session-limits-stale-note");
    expect(note.className).not.toContain("italic");
    expect(note.className).toContain("font-medium");
    const trigger = screen.getByTestId("session-limits-nav-trigger");
    expect(trigger.className).toContain("flex-col");
    expect(trigger.className).toContain("gap-2");
    expect(note.className).not.toContain("mt-");
  });

  it("dates a stale snapshot to its capture time instead of showing it as current", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(
          makeLimits({ fetchedAt: "2026-07-19T11:20:00.000Z" })
        )}
        timeZone="UTC"
      />
    );
    const note = screen.getByTestId("session-limits-stale-note");
    expect(note).toHaveTextContent(AS_OF_RE);
    expect(note).toHaveAttribute("datetime", "2026-07-19T11:20:00.000Z");
    expect(note).toHaveTextContent(ABSOLUTE_DATE_RE);
  });

  it("renders a measured zero as a real zero, distinct from loading", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(
          makeLimits({
            fiveHour: { utilization: 0, resetsAt: "2026-07-19T15:00:00.000Z" },
            sevenDay: { utilization: 0, resetsAt: "2026-07-21T12:00:00.000Z" },
          })
        )}
        timeZone="UTC"
      />
    );
    expect(screen.getByTestId("session-limits-bars")).toBeInTheDocument();
    expect(screen.getAllByText(ZERO_USED_TEXT)).toHaveLength(2);
    expect(
      screen.queryByTestId("session-limits-loading")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("session-limits-stale-note")
    ).not.toBeInTheDocument();
  });

  it("does not caveat a freshly captured snapshot", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(makeLimits())}
        timeZone="UTC"
      />
    );
    expect(
      screen.queryByTestId("session-limits-stale-note")
    ).not.toBeInTheDocument();
  });
});

describe("session-limit accessibility", () => {
  it("gives each bar an accessible name AND a text percentage", () => {
    render(<SessionLimitsBars limits={makeLimits()} now={NOW} />);
    expect(
      screen.getByRole("progressbar", { name: "Current session: 42% used" })
    ).toBeInTheDocument();
    expect(screen.getByText("42% used")).toBeInTheDocument();
  });

  it("speaks the stale caveat, not just the figures, on the trigger", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(
          makeLimits({ fetchedAt: "2026-07-19T11:20:00.000Z" })
        )}
        timeZone="UTC"
      />
    );
    const trigger = screen.getByTestId("session-limits-nav-trigger");
    const spoken = trigger.getAttribute("aria-label") ?? "";
    expect(spoken).toMatch(AS_OF_RE);
    expect(spoken).toMatch(ABSOLUTE_DATE_RE);
    expect(screen.getByTestId("session-limits-stale-note")).toHaveTextContent(
      spoken.slice(spoken.indexOf("As of"), spoken.indexOf(". View details"))
    );
  });

  it("does not invent a caveat on the trigger for a fresh snapshot", () => {
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(makeLimits())}
        timeZone="UTC"
      />
    );
    const spoken =
      screen
        .getByTestId("session-limits-nav-trigger")
        .getAttribute("aria-label") ?? "";
    expect(spoken).toContain("Current session 42% used");
    expect(spoken).not.toMatch(AS_OF_RE);
  });

  it("renders reset times as a real datetime, not only a relative string", () => {
    render(
      <SessionLimitsDetail limits={makeLimits()} now={NOW} timeZone="UTC" />
    );
    const session = screen.getByText(RESET_RELATIVE_RE);
    expect(session.tagName).toBe("TIME");
    expect(session).toHaveAttribute("datetime", "2026-07-19T15:00:00.000Z");
    expect(session).toHaveTextContent(ABSOLUTE_DATE_RE);
  });

  it("opens a real dialog with a working way out from the nav trigger", async () => {
    const user = userEvent.setup();
    render(
      <SessionLimitsNav
        now={NOW}
        state={readyState(makeLimits())}
        timeZone="UTC"
      />
    );
    await user.click(screen.getByTestId("session-limits-nav-trigger"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Session limits")).toBeInTheDocument();

    const close = within(dialog).getByRole("button", { name: "Close" });
    await user.click(close);
    await waitFor(() => expect(dialog).toHaveAttribute("data-state", "closed"));
  });
});

describe("a utilization that is not a measurement", () => {
  it("does not render a non-finite utilization as a measured zero", () => {
    render(
      <SessionLimitsBars
        limits={makeLimits({
          fiveHour: { utilization: Number.NaN, resetsAt: null },
        })}
        now={NOW}
      />
    );
    expect(screen.queryByText(ZERO_USED_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText("Usage unknown")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", {
        name: "Current session: Usage unknown",
      })
    ).toHaveAttribute("data-state", "indeterminate");
  });

  it("holds the unknown bar still instead of sweeping it like a loader", () => {
    render(
      <SessionLimitsBars
        limits={makeLimits({
          fiveHour: { utilization: Number.NaN, resetsAt: null },
        })}
        now={NOW}
      />
    );
    const unknown = screen.getByRole("progressbar", {
      name: "Current session: Usage unknown",
    });
    expect(
      unknown.querySelector('[data-slot="progress-indicator"]')
    ).toHaveAttribute("data-paused", "true");
    expect(
      unknown.querySelector('[data-slot="progress-sheen"]')
    ).not.toBeInTheDocument();
    const measured = screen.getByRole("progressbar", {
      name: "Current week: 70% used",
    });
    expect(
      measured.querySelector('[data-slot="progress-indicator"]')
    ).not.toHaveAttribute("data-paused");
  });

  it("still renders a real zero as a determinate, measured zero", () => {
    render(
      <SessionLimitsBars
        limits={makeLimits({ fiveHour: { utilization: 0, resetsAt: null } })}
        now={NOW}
      />
    );
    expect(screen.getByText(ZERO_USED_TEXT)).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Current session: 0% used" })
    ).toHaveAttribute("data-state", "loading");
  });
});

describe("the urgency scale", () => {
  function trackFor(utilization: number, usedText: string): string {
    const { unmount } = render(
      <SessionLimitsBars
        limits={makeLimits({ fiveHour: { utilization, resetsAt: null } })}
        now={NOW}
      />
    );
    const bar = screen.getByRole("progressbar", {
      name: `Current session: ${usedText}`,
    });
    const className = bar.className;
    unmount();
    return className;
  }

  it("rests neutral below the warning threshold rather than on the brand accent", () => {
    expect(trackFor(0, ZERO_USED_TEXT)).toContain("bg-muted-foreground/20");
    expect(trackFor(74, "74% used")).toContain("bg-muted-foreground/20");
    expect(trackFor(74, "74% used")).not.toContain("bg-primary/20");
  });

  it("steps to warning at 75 and to destructive at 90", () => {
    expect(trackFor(75, "75% used")).toContain("bg-warning/20");
    expect(trackFor(89, "89% used")).toContain("bg-warning/20");
    expect(trackFor(90, "90% used")).toContain("bg-destructive/20");
    expect(trackFor(100, "100% used")).toContain("bg-destructive/20");
  });

  it("asserts no severity at all for an amount it never measured", () => {
    expect(trackFor(Number.NaN, "Usage unknown")).toContain(
      "bg-muted-foreground/20"
    );
  });
});
