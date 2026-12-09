import { AgentComponentInvocationAnchorKind } from "@repo/api/src/types/agent-component-invocation";
import type {
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRACE_FLASH_CLASS } from "../../../lib/trace-scroll-target";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  makeDbPromptRow,
  makeDbSayRow,
} from "./session-timeline-scroll-harness";

const SESSION_ID = "session-virtualized-trace";
const TURN_COUNT = 2000;
const TARGET_ROW = 1500;
const START_MS = Date.parse("2026-07-09T11:00:00.000Z");
const MAX_MOUNTED_ANCHORS = 100;

function turnItems(): TurnItem[] {
  return Array.from({ length: TURN_COUNT }, (_, row) => {
    const t = new Date(START_MS + row * 1000).toISOString();
    const text = `turn ${row}`;
    if (row % 2 === 0) {
      return {
        ...makeDbPromptRow({ row, sessionId: SESSION_ID, t, text }),
        transcriptIdentity: { userTurnId: `user-turn-${row}` },
      };
    }
    return makeDbSayRow({ row, sessionId: SESSION_ID, t, text });
  });
}

function longSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date(START_MS),
    endedAt: new Date(START_MS + TURN_COUNT * 1000),
    transcripts: undefined,
    turnItems: turnItems(),
  });
}

const LAID_OUT_SCROLL_HEIGHT_PX = 10_000_000;
let restoreScrollTop: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const proto = HTMLElement.prototype;
  const positions = new WeakMap<HTMLElement, number>();
  Object.defineProperty(proto, "scrollTop", {
    configurable: true,
    get(this: HTMLElement) {
      return positions.get(this) ?? 0;
    },
    set(this: HTMLElement, value: number) {
      positions.set(this, value);
      setTimeout(() => this.dispatchEvent(new Event("scroll")), 0);
    },
  });
  Object.defineProperty(proto, "scrollTo", {
    configurable: true,
    value(this: HTMLElement, options?: ScrollToOptions) {
      if (typeof options?.top === "number") {
        this.scrollTop = options.top;
      }
    },
  });
  Object.defineProperty(proto, "scrollHeight", {
    configurable: true,
    get: () => LAID_OUT_SCROLL_HEIGHT_PX,
  });
  restoreScrollTop = () => {
    Reflect.deleteProperty(proto, "scrollTop");
    Reflect.deleteProperty(proto, "scrollHeight");
    Reflect.deleteProperty(proto, "scrollTo");
  };
});

afterEach(() => {
  try {
    cleanup();
    vi.runOnlyPendingTimers();
    if (vi.getTimerCount() !== 0) {
      throw new Error(
        `${vi.getTimerCount()} fake timer(s) still pending after cleanup`
      );
    }
  } finally {
    vi.useRealTimers();
    restoreScrollTop?.();
    restoreScrollTop = null;
  }
});

describe("Session detail virtualized trace (ISS-12276)", () => {
  it("mounts a bounded number of turn rows for a 2,000-turn session", async () => {
    render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={longSession()}
        />
      </AppCoreStoryProviders>
    );

    await screen.findByText("turn 0");
    const anchors = document.querySelectorAll(".st [data-row]");
    expect(anchors.length).toBeGreaterThan(0);
    expect(anchors.length).toBeLessThan(MAX_MOUNTED_ANCHORS);
    expect(screen.queryByText(`turn ${TURN_COUNT - 1}`)).toBeNull();
  });

  it("scrolls a deep link to a turn outside the mounted window and marks it", async () => {
    render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          invocationAnchor={{
            kind: AgentComponentInvocationAnchorKind.UserTurn,
            userTurnId: `user-turn-${TARGET_ROW}`,
          }}
          isLoading={false}
          session={longSession()}
        />
      </AppCoreStoryProviders>
    );

    await waitFor(
      () => {
        const flashed = document.querySelector(`.${TRACE_FLASH_CLASS}`);
        expect(flashed?.closest("[data-row]")).toHaveAttribute(
          "data-row",
          String(TARGET_ROW)
        );
      },
      { timeout: 10_000 }
    );
    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    expect(scroller?.scrollTop).toBeGreaterThan(0);
  });
});
