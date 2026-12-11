import type {
  ActivityBucket,
  AgentSessionDetail,
  SessionMarker,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import {
  TRACE_SCROLL_OUTCOME_MESSAGE,
  TraceScrollOutcome,
} from "@repo/app/agents/lib/trace-scroll-target";
import { SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { toast } from "@repo/design-system/components/ui/sonner";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { info: vi.fn() },
}));

import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  makeDbPromptRow,
  makeTimelineBucket,
  stubScrollAwareRowRects,
} from "./session-timeline-scroll-harness";

const SESSION_ID = "session-scroll-1";
const SIGNED_URL = "https://s3.invalid/session/scroll-main.jsonl";
const JUMP_TO_ACTIVITY_BUCKET_NAME = /jump to activity bucket/i;
const JUMP_TO_STEERING_DOT_NAME = /jump to human steering/i;

const CLOUD_BODY = [
  {
    type: "assistant",
    timestamp: "2026-06-10T11:59:30.000Z",
    message: {
      role: "assistant",
      model: "claude-opus-4",
      content: [{ type: "text", text: "cloud preamble" }],
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  },
  {
    type: "user",
    timestamp: "2026-06-10T12:00:02.000Z",
    cwd: "workspace/project",
    message: { role: "user", content: "opening prompt" },
  },
  {
    type: "assistant",
    timestamp: "2026-06-10T12:00:20.000Z",
    message: {
      role: "assistant",
      model: "claude-opus-4",
      content: [{ type: "text", text: "on it" }],
      usage: { input_tokens: 2, output_tokens: 2 },
    },
  },
  {
    type: "user",
    timestamp: "2026-06-10T13:30:05.000Z",
    cwd: "workspace/project",
    message: { role: "user", content: "steer past the first hour" },
  },
]
  .map((entry) => JSON.stringify(entry))
  .join("\n")
  .concat("\n");

function stubBytes(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL | Request) =>
      String(url) === SIGNED_URL
        ? Promise.resolve(new Response(CLOUD_BODY, { status: 200 }))
        : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
    )
  );
}

function buckets(): ActivityBucket[] {
  return [
    makeBucket({ label: "0m", tl0: 0 }),
    makeBucket({ label: "90m", tl0: 1 }),
  ];
}

function makeBucket(
  overrides: Partial<ActivityBucket> & Pick<ActivityBucket, "label" | "tl0">
): ActivityBucket {
  return makeTimelineBucket(overrides);
}

function markers(): SessionMarker[] {
  return [
    {
      kind: "prompt",
      x: 100,
      t: "2026-06-10T13:30:00.000Z",
      label: "steer past the first hour",
      tl: 1,
    },
  ];
}

function sourceTurnItems(): TurnItem[] {
  return [
    dbPrompt(0, "2026-06-10T12:00:00.000Z", "opening prompt"),
    dbPrompt(1, "2026-06-10T13:30:00.000Z", "steer past the first hour"),
  ];
}

function dbPrompt(row: number, t: string, text: string): TurnItem {
  return makeDbPromptRow({
    row,
    sessionId: SESSION_ID,
    t,
    text,
    tMs: Date.parse(t),
  });
}

function divergentWebSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: "2026-06-10T13:35:00.000Z",
        permanentFailureReason: null,
      },
    ],
    turnItems: sourceTurnItems(),
    activityBuckets: buckets(),
    markers: markers(),
  });
}

function transcriptRoute(): FixtureRoute {
  return {
    method: "GET",
    path: `/agent-sessions/${SESSION_ID}/transcript`,
    respond: () => ({
      sessionId: SESSION_ID,
      files: [
        {
          fileKey: "main",
          availability: TranscriptAvailability.Available,
          url: SIGNED_URL,
          byteSize: CLOUD_BODY.length,
          rawSha256: "b".repeat(64),
          uploadedAt: "2026-06-10T13:35:00.000Z",
          lastObservedAt: "2026-06-10T13:35:00.000Z",
          permanentFailureReason: null,
        },
      ],
    }),
  };
}

function stubRowRects(): void {
  for (const row of document.querySelectorAll<HTMLElement>(".st [data-row]")) {
    const top = row.dataset.row === "0" ? 0 : 1000;
    Object.defineProperty(row, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        top,
        left: 0,
        width: 800,
        height: 24,
        bottom: top + 24,
        right: 800,
        x: 0,
        y: top,
        toJSON() {},
      }),
    });
  }
}

async function renderDivergentDetail() {
  stubBytes();
  render(
    <AppCoreStoryProviders apiRoutes={[transcriptRoute()]}>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={divergentWebSession()}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText("steer past the first hour");
  await findLiveBucketBars();
  stubRowRects();
}

afterEach(() => vi.unstubAllGlobals());

describe("Session Timeline → transcript scroll on a divergent web session (FEA-4252)", () => {
  it("scrolls the transcript to the correct rendered row when a COLUMN (cost bar) past the first hour is clicked", async () => {
    const user = userEvent.setup();
    await renderDivergentDetail();

    const bars = await findJumpableBucketBars();
    const lastBar = bars.at(-1);
    if (!lastBar) {
      throw new Error("Expected the timeline to render jumpable columns");
    }

    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    if (!scroller) {
      throw new Error("Expected the transcript scroll container");
    }
    scroller.scrollTop = 0;

    await user.click(lastBar);
    const flashed = document.querySelector(".st-flash");
    expect(flashed).toHaveAttribute("data-row", "3");
    expect(scroller.scrollTop).toBeGreaterThan(0);
  });

  it("scrolls the transcript to the correct rendered row when the opening COLUMN is clicked", async () => {
    const user = userEvent.setup();
    await renderDivergentDetail();

    const bars = await findJumpableBucketBars();
    await user.click(bars[0]);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "1"
    );
  });

  it("scrolls the transcript to the correct rendered row when a DOT (event marker) is clicked", async () => {
    const user = userEvent.setup();
    await renderDivergentDetail();

    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    if (!scroller) {
      throw new Error("Expected the transcript scroll container");
    }
    scroller.scrollTop = 0;

    const dot = screen.getByRole("button", { name: JUMP_TO_STEERING_DOT_NAME });
    await user.click(dot);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "3"
    );
    expect(scroller.scrollTop).toBeGreaterThan(0);
  });

  it("does not leave the transcript un-scrolled (no flash) after either a column or a dot click", async () => {
    const user = userEvent.setup();
    await renderDivergentDetail();

    const dot = screen.getByRole("button", { name: JUMP_TO_STEERING_DOT_NAME });
    await user.click(dot);
    expect(document.querySelector(".st-flash")).not.toBeNull();
  });
});

function collapsedBuckets(): ActivityBucket[] {
  return [
    makeBucket({ label: "0m", tl0: 0 }),
    makeBucket({ label: "30m", tl0: 1 }),
    makeBucket({ label: "60m", tl0: 2 }),
  ];
}

function collapsedTurnItems(): TurnItem[] {
  return [
    dbPrompt(0, "2026-06-10T12:00:00.000Z", "opening prompt"),
    dbPrompt(1, "2026-06-10T13:30:00.000Z", "steer past the first hour"),
    dbPrompt(2, "2026-06-10T13:30:30.000Z", "and once more"),
  ];
}

function collapsedSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: "2026-06-10T13:35:00.000Z",
        permanentFailureReason: null,
      },
    ],
    turnItems: collapsedTurnItems(),
    activityBuckets: collapsedBuckets(),
    markers: markers(),
  });
}

async function renderCollapsedDetail(): Promise<HTMLElement> {
  stubBytes();
  render(
    <AppCoreStoryProviders apiRoutes={[transcriptRoute()]}>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={collapsedSession()}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText("steer past the first hour");
  const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
  if (!scroller) {
    throw new Error("Expected the transcript scroll container");
  }
  stubScrollAwareRowRects(scroller);
  scroller.scrollTop = 0;
  return scroller;
}

describe("Session Timeline bars that collapse onto one transcript anchor (ISS-5479)", () => {
  it("gives a perceptible response to BOTH of two adjacent bars that resolve to the same row", async () => {
    const user = userEvent.setup();
    const scroller = await renderCollapsedDetail();

    const bars = await findJumpableBucketBars(2);
    expect(bars.length).toBeGreaterThan(1);

    await user.click(bars[0]);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "1"
    );
    const afterFirst = scroller.scrollTop;
    expect(afterFirst).toBeGreaterThan(0);

    document.querySelector(".st-flash")?.classList.remove("st-flash");

    await user.click(bars[1]);
    expect(scroller.scrollTop).toBe(afterFirst);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "1"
    );
  });

  it("keeps the dot and the column for the same bucket on the same anchor when they collapse", async () => {
    const user = userEvent.setup();
    const scroller = await renderCollapsedDetail();

    const bars = await findJumpableBucketBars();
    const lastBar = bars.at(-1);
    if (!lastBar) {
      throw new Error("Expected the timeline to render jumpable columns");
    }
    await user.click(lastBar);
    const columnRow = document
      .querySelector(".st-flash")
      ?.getAttribute("data-row");
    expect(columnRow).toBe("3");
    document.querySelector(".st-flash")?.classList.remove("st-flash");

    const parked = scroller.scrollTop;
    const dot = screen.getByRole("button", { name: JUMP_TO_STEERING_DOT_NAME });
    await user.click(dot);
    expect(scroller.scrollTop).toBe(parked);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      columnRow ?? ""
    );
  });
});

function idleMiddleBuckets(): ActivityBucket[] {
  return [
    makeBucket({ label: "0m", tl0: 0 }),
    makeBucket({ cIn: 0, cOut: 0, cCache: 0, label: "45m", tl0: null }),
    makeBucket({ label: "90m", tl0: 1 }),
  ];
}

function idleBucketSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: "2026-06-10T13:35:00.000Z",
        permanentFailureReason: null,
      },
    ],
    turnItems: sourceTurnItems(),
    activityBuckets: idleMiddleBuckets(),
    markers: markers(),
  });
}

async function renderIdleBucketDetail() {
  stubBytes();
  render(
    <AppCoreStoryProviders apiRoutes={[transcriptRoute()]}>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={idleBucketSession()}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText("steer past the first hour");
  await findLiveBucketBars();
}

const NOTHING_TO_OPEN_HINT = /nothing to open here/;
const NOT_IN_TRANSCRIPT_HINT = /not in the transcript on screen/;
const ACTIVITY_BUCKET_NAME = /^Activity bucket /;
const CLICK_TO_OPEN_HINT = /click to open in trace/;

describe("Session Timeline bar with no jump row at all (ISS-5479)", () => {
  it("answers at the bar itself rather than from a toast in the corner", async () => {
    const user = userEvent.setup();
    await renderIdleBucketDetail();
    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    if (!scroller) {
      throw new Error("Expected the transcript scroll container");
    }
    stubScrollAwareRowRects(scroller);
    scroller.scrollTop = 0;
    vi.mocked(toast.info).mockClear();

    const idleBar = firstIdleBar();
    await user.hover(idleBar);
    expect(await screen.findByText(NOTHING_TO_OPEN_HINT)).toBeInTheDocument();
    await user.click(idleBar);

    expect(scroller.scrollTop).toBe(0);
    expect(document.querySelector(".st-flash")).toBeNull();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("keeps the jumpable bar's tooltip promising the jump", async () => {
    const user = userEvent.setup();
    await renderIdleBucketDetail();

    const jumpable = (await findJumpableBucketBars())[0];
    await user.hover(jumpable);

    expect(await screen.findByText(CLICK_TO_OPEN_HINT)).toBeInTheDocument();
  });

  it("marks the idle bar unavailable to assistive tech while its neighbours stay actionable", async () => {
    await renderIdleBucketDetail();

    const idleBar = firstIdleBar();
    expect(idleBar).toHaveAttribute("aria-disabled", "true");
    expect(idleBar.className).toContain("no-jump");
    for (const bar of await findJumpableBucketBars()) {
      expect(bar).toHaveAttribute("aria-disabled", "false");
      expect(bar.className).not.toContain("no-jump");
    }
  });
});

function untranslatableTurnItems(): TurnItem[] {
  return [
    dbPrompt(0, "2026-06-11T12:00:00.000Z", "opening prompt"),
    dbPrompt(1, "2026-06-11T13:30:00.000Z", "steer past the first hour"),
  ];
}

function untranslatableSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: "2026-06-10T13:35:00.000Z",
        permanentFailureReason: null,
      },
    ],
    turnItems: untranslatableTurnItems(),
    activityBuckets: buckets(),
    markers: markers(),
  });
}

describe("Session Timeline jump that cannot land (ISS-5479)", () => {
  it("tells the reader the moment is not in the transcript instead of doing nothing", async () => {
    const user = userEvent.setup();
    stubBytes();
    render(
      <AppCoreStoryProviders apiRoutes={[transcriptRoute()]}>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={untranslatableSession()}
        />
      </AppCoreStoryProviders>
    );
    await screen.findByText("steer past the first hour");
    await findLiveBucketBars();
    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    if (!scroller) {
      throw new Error("Expected the transcript scroll container");
    }
    stubScrollAwareRowRects(scroller);
    scroller.scrollTop = 0;
    vi.mocked(toast.info).mockClear();

    expect(
      screen.queryAllByRole("button", { name: JUMP_TO_ACTIVITY_BUCKET_NAME })
    ).toHaveLength(0);
    const bars = screen.getAllByRole("button", {
      name: ACTIVITY_BUCKET_NAME,
    });
    expect(bars[1]).toHaveAttribute("aria-disabled", "true");
    expect(bars[1].className).toContain("no-jump");

    await user.hover(bars[1]);
    expect(await screen.findByText(NOT_IN_TRANSCRIPT_HINT)).toBeInTheDocument();
    await user.click(bars[1]);

    expect(scroller.scrollTop).toBe(0);
    expect(document.querySelector(".st-flash")).toBeNull();
    expect(toast.info).toHaveBeenCalledWith(
      TRACE_SCROLL_OUTCOME_MESSAGE[TraceScrollOutcome.Unresolvable],
      { id: `trace-jump-${TraceScrollOutcome.Unresolvable}` }
    );
  });
});

function markerWithoutJumpRow(): SessionMarker[] {
  return [
    {
      kind: "prompt",
      x: 100,
      t: "2026-06-10T13:30:00.000Z",
      label: "steer past the first hour",
    } as unknown as SessionMarker,
  ];
}

async function renderRowlessDotDetail() {
  stubBytes();
  render(
    <AppCoreStoryProviders apiRoutes={[transcriptRoute()]}>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={{
          ...idleBucketSession(),
          markers: markerWithoutJumpRow(),
        }}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText("steer past the first hour");
  await findLiveBucketBars();
}

describe("Session Timeline dot whose marker carries no jump row (ISS-5479)", () => {
  it("does not deny the activity the dot is on screen to report", async () => {
    const user = userEvent.setup();
    await renderRowlessDotDetail();
    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    if (!scroller) {
      throw new Error("Expected the transcript scroll container");
    }
    stubScrollAwareRowRects(scroller);
    scroller.scrollTop = 0;
    vi.mocked(toast.info).mockClear();

    const dot = screen.getByRole("button", { name: "Human steering" });
    await user.click(dot);

    expect(toast.info).toHaveBeenCalledWith(
      TRACE_SCROLL_OUTCOME_MESSAGE[TraceScrollOutcome.Unresolvable],
      { id: `trace-jump-${TraceScrollOutcome.Unresolvable}` }
    );
    expect(toast.info).not.toHaveBeenCalledWith(
      TRACE_SCROLL_OUTCOME_MESSAGE[TraceScrollOutcome.NoJumpTarget],
      expect.anything()
    );
  });

  it("gives the dot the same withdrawn affordance the bar already gets", async () => {
    await renderRowlessDotDetail();

    const dot = screen.getByRole("button", { name: "Human steering" });
    expect(dot).toHaveAttribute("aria-disabled", "true");
    expect(dot.className).toContain("no-jump");
    expect(
      screen.queryByRole("button", { name: "Jump to Human steering" })
    ).toBeNull();
  });
});

const IDLE_BUCKET_NAME = /^Activity bucket /;

function firstIdleBar(): HTMLElement {
  const [bar] = screen.getAllByRole("button", { name: IDLE_BUCKET_NAME });
  if (!bar) {
    throw new Error("Expected the timeline to render an idle column");
  }
  return bar;
}

const ANY_BUCKET_NAME = /activity bucket/i;

async function renderForReach(
  session: AgentSessionDetail,
  enabledFlags: readonly string[]
): Promise<HTMLElement> {
  stubBytes();
  render(
    <AppCoreStoryProviders
      apiRoutes={[transcriptRoute()]}
      enabledFlags={enabledFlags}
    >
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText("steer past the first hour");
  const bar = (await findLiveBucketBars())[1];
  if (!bar) {
    throw new Error("Expected the timeline to render bucket columns");
  }
  return bar;
}

describe("Session Timeline reach target on an unresolvable jump (ISS-8727)", () => {
  it("withholds the full-column target from a bar whose jump cannot land", async () => {
    const user = userEvent.setup();
    const bar = await renderForReach(untranslatableSession(), [
      SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY,
    ]);

    await user.hover(bar);
    expect(await screen.findByText(NOT_IN_TRANSCRIPT_HINT)).toBeInTheDocument();

    expect(bar).toHaveAttribute("aria-disabled", "true");
    expect(bar.className).toContain("no-jump");
    expect(bar.className).not.toContain(REACH_CLASS);
  });

  it("keeps the full-column target on a bar whose jump lands", async () => {
    const user = userEvent.setup();
    const bar = await renderForReach(divergentWebSession(), [
      SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY,
    ]);

    await user.hover(bar);
    expect(await screen.findByText(CLICK_TO_OPEN_HINT)).toBeInTheDocument();
    expect(bar).toHaveAttribute("aria-disabled", "false");
    expect(bar.className).toContain(REACH_CLASS);
  });

  it("leaves the unresolvable bar's target exactly as it is with the flag off", async () => {
    const bar = await renderForReach(untranslatableSession(), []);

    expect(bar.className).toContain("no-jump");
    expect(bar.className).toContain(REACH_CLASS);
  });
});

const REACH_CLASS = "reach";

function findJumpableBucketBars(minCount = 1): Promise<HTMLElement[]> {
  return waitFor(() => {
    const bars = screen.getAllByRole("button", {
      name: JUMP_TO_ACTIVITY_BUCKET_NAME,
    });
    expect(bars.length).toBeGreaterThanOrEqual(minCount);
    return bars;
  });
}

function findLiveBucketBars(): Promise<HTMLElement[]> {
  return waitFor(() => {
    const bars = screen.getAllByRole("button", { name: ANY_BUCKET_NAME });
    for (const bar of bars) {
      expect(bar).toBeEnabled();
    }
    return bars;
  });
}

const CAPPED_LATE_TEXT = "late turn the capped projection lacks";
const CAPPED_CLOUD_BODY = [
  {
    type: "user",
    timestamp: "2026-06-10T12:00:02.000Z",
    cwd: "workspace/project",
    message: { role: "user", content: "opening prompt" },
  },
  {
    type: "assistant",
    timestamp: "2026-06-10T12:00:20.000Z",
    message: {
      role: "assistant",
      model: "claude-opus-4",
      content: [{ type: "text", text: "on it" }],
      usage: { input_tokens: 2, output_tokens: 2 },
    },
  },
  {
    type: "user",
    timestamp: "2026-06-10T13:30:05.000Z",
    cwd: "workspace/project",
    message: { role: "user", content: CAPPED_LATE_TEXT },
  },
]
  .map((entry) => JSON.stringify(entry))
  .join("\n")
  .concat("\n");

function cappedSession(): AgentSessionDetail {
  const startMs = Date.parse("2026-06-10T12:00:00.000Z");
  const halfMs = (Date.parse("2026-06-10T13:31:00.000Z") - startMs) / 2;
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date(startMs),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: "2026-06-10T13:35:00.000Z",
        permanentFailureReason: null,
      },
    ],
    turnItems: [
      dbPrompt(0, "2026-06-10T12:00:00.000Z", "opening prompt"),
      dbPrompt(1, "2026-06-10T12:00:30.000Z", "opening follow-up"),
    ],
    activityBuckets: [
      makeBucket({
        label: "0m",
        tl0: 0,
        binStartMs: startMs,
        binEndMs: startMs + halfMs,
      }),
      makeBucket({
        label: "45m",
        tl0: 1,
        binStartMs: startMs + halfMs,
        binEndMs: startMs + 2 * halfMs,
      }),
    ],
    markers: [],
  });
}

describe("Session Timeline bars on a capped transcript (ISS-13045)", () => {
  it("lands the late bar on the late turn through its own window", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL | Request) =>
        String(url) === SIGNED_URL
          ? Promise.resolve(new Response(CAPPED_CLOUD_BODY, { status: 200 }))
          : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
      )
    );
    const user = userEvent.setup();
    render(
      <AppCoreStoryProviders apiRoutes={[transcriptRoute()]}>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={cappedSession()}
        />
      </AppCoreStoryProviders>
    );
    await screen.findByText(CAPPED_LATE_TEXT);
    await findLiveBucketBars();
    stubRowRects();

    const lastBar = (await findJumpableBucketBars()).at(-1);
    if (!lastBar) {
      throw new Error("Expected the timeline to render jumpable columns");
    }
    await user.click(lastBar);

    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "2"
    );
  });
});
