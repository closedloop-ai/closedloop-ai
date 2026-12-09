import type {
  ActivityBucket,
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  createAgentSessionDetailFixture,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  makeDbPromptRow,
  makeDbSayRow,
  makeTimelineBucket,
  stubScrollAwareRowRects,
} from "./session-timeline-scroll-harness";

const SESSION_ID = "session-subsession-scroll";
const TEST_TIMEZONE = "Asia/Kolkata";
const originalTimezone = process.env.TZ;
const SESSION_START = "2026-06-10T12:00:00.000Z";
const SESSION_END = "2026-06-10T13:31:00.000Z";
const SUB_SESSION_ROW = 900;

const ROOT_TURNS = [
  { at: "2026-06-10T12:00:00.000Z", human: true, row: 0 },
  { at: "2026-06-10T12:15:00.000Z", human: false, row: 1 },
  { at: "2026-06-10T12:30:00.000Z", human: true, row: 2 },
  { at: "2026-06-10T13:00:00.000Z", human: true, row: 3 },
  { at: "2026-06-10T13:15:00.000Z", human: false, row: 4 },
  { at: "2026-06-10T13:30:00.000Z", human: true, row: 5 },
] as const;
const SUB_SESSION_AT = "2026-06-10T12:45:00.000Z";
const BIN_COUNT = 7;
const ROW_SCROLL_STEP_PX = 1000;
const SCROLL_FRAME_ID = 1;
const FULL_RENDER_TIMEOUT_MS = 30_000;

beforeAll(() => {
  process.env.TZ = TEST_TIMEZONE;
});

afterAll(() => {
  if (originalTimezone === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = originalTimezone;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a forward scroll across a sub-session boundary (ISS-7115)", () => {
  it(
    "never walks the 'you are here' line backward",
    async () => {
      const { scroller, runPendingFrame } = await renderDetail();
      const anchors = renderedRowAnchors(scroller);

      expect(anchors).toContain(String(SUB_SESSION_ROW));
      expect(isAscendingNumeric(anchors)).toBe(false);

      const positions: number[] = [];
      for (let step = 0; step < anchors.length; step += 1) {
        scroller.scrollTop = step * ROW_SCROLL_STEP_PX;
        fireEvent.scroll(scroller);
        runPendingFrame();
        positions.push(hereMarkerPercent());
      }

      expect(Math.min(...positions)).toBeGreaterThanOrEqual(0);
      expect(positions).toEqual([...positions].sort(byAscending));
      expect(positions.at(-1)).toBeGreaterThan(positions[0]);
    },
    FULL_RENDER_TIMEOUT_MS
  );
});

function subSessionTurnItems(): TurnItem[] {
  const items = ROOT_TURNS.map(({ at, human, row }) => {
    const options = { row, sessionId: SESSION_ID, t: at, text: `turn ${row}` };
    return human ? makeDbPromptRow(options) : makeDbSayRow(options);
  });
  return [
    ...items.slice(0, 3),
    makeSubagentRow(SUB_SESSION_ROW, SUB_SESSION_AT),
    ...items.slice(3),
  ];
}

function makeSubagentRow(row: number, at: string): TurnItem {
  return {
    _row: row,
    actor: {
      color: "#000",
      human: null,
      name: "assistant",
      sessionId: SESSION_ID,
    },
    body: [],
    cost: null,
    cum: 0,
    duration: null,
    model: null,
    status: "completed",
    sub: "Review lane",
    subagentType: "review",
    t: at,
    tMs: Date.parse(at),
    tokens: null,
    type: "subagent",
  };
}

function subSessionBuckets(): ActivityBucket[] {
  return Array.from({ length: BIN_COUNT }, (_, index) =>
    makeTimelineBucket({ label: `${index * 15}m`, tl0: index })
  );
}

function subSessionSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    activityBuckets: withProducerBinBounds(subSessionBuckets(), {
      endMs: Date.parse(SESSION_END),
      startMs: Date.parse(SESSION_START),
    }),
    endedAt: new Date(SESSION_END),
    harness: "claude",
    id: SESSION_ID,
    lastActivityAt: new Date(SESSION_END),
    markers: [],
    startedAt: new Date(SESSION_START),
    transcripts: [],
    turnItems: subSessionTurnItems(),
    updatedAt: new Date(SESSION_END),
  });
}

async function renderDetail(): Promise<{
  runPendingFrame: () => void;
  scroller: HTMLElement;
}> {
  let pendingFrame: FrameRequestCallback | null = null;
  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(
    (callback) => {
      pendingFrame = callback;
      return SCROLL_FRAME_ID;
    }
  );
  vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {
    pendingFrame = null;
  });
  render(
    <AppCoreStoryProviders>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={subSessionSession()}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText("turn 5");
  const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
  if (!scroller) {
    throw new Error("Expected the transcript scroll container");
  }
  stubScrollAwareRowRects(scroller);
  scroller.scrollTop = 0;
  return {
    runPendingFrame: () => {
      const frame = pendingFrame;
      if (!frame) {
        throw new Error("Expected the scroll handler to schedule a frame");
      }
      pendingFrame = null;
      act(() => frame(0));
    },
    scroller,
  };
}

function renderedRowAnchors(scroller: HTMLElement): string[] {
  return [...scroller.querySelectorAll<HTMLElement>(".st [data-row]")].map(
    (node) => node.getAttribute("data-row") ?? ""
  );
}

function hereMarkerPercent(): number {
  const marker = document.querySelector<HTMLElement>(
    ".sd3-bars2-wrap .tl-here"
  );
  if (!marker) {
    return -1;
  }
  return Number.parseFloat(marker.style.left);
}

function isAscendingNumeric(values: readonly string[]): boolean {
  return values.every(
    (value, index) => index === 0 || Number(value) >= Number(values[index - 1])
  );
}

function byAscending(left: number, right: number): number {
  return left - right;
}
