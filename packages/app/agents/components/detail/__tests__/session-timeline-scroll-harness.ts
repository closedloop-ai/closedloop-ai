import type {
  ActivityBucket,
  TurnItem,
} from "@repo/api/src/types/agent-session";

export function makeTimelineBucket(
  overrides: Partial<ActivityBucket> & Pick<ActivityBucket, "label" | "tl0">
): ActivityBucket {
  return {
    cIn: 0.5,
    cOut: 0.3,
    cCache: 0.1,
    total: 1,
    toolStart: 0,
    byModel: { "gpt-5.5": { cIn: 0.5, cOut: 0.3, cCache: 0.1 } },
    ...overrides,
  };
}

export function makeDbPromptRow(options: {
  row: number;
  sessionId: string;
  t: string;
  text: string;
  tMs?: number;
}): TurnItem {
  return {
    type: "prompt",
    _row: options.row,
    t: options.t,
    tMs: options.tMs ?? Date.parse(options.t),
    cum: 0,
    actor: {
      name: null,
      sessionId: options.sessionId,
      human: "Ada",
      color: "#000",
    },
    text: options.text,
  };
}

export function makeDbSayRow(options: {
  row: number;
  sessionId: string;
  t: string;
  text: string;
  tMs?: number;
}): TurnItem {
  return {
    type: "say",
    _row: options.row,
    t: options.t,
    tMs: options.tMs ?? Date.parse(options.t),
    cum: 0,
    actor: {
      name: "assistant",
      sessionId: options.sessionId,
      human: "Ada",
      color: "#000",
    },
    text: options.text,
  };
}

export function stubScrollAwareRowRects(scroller: HTMLElement): void {
  const rows = [...document.querySelectorAll<HTMLElement>(".st [data-row]")];
  rows.forEach((row, index) => {
    const layoutTop = index * 1000;
    Object.defineProperty(row, "getBoundingClientRect", {
      configurable: true,
      value: () => {
        const top = layoutTop - scroller.scrollTop;
        return {
          top,
          left: 0,
          width: 800,
          height: 24,
          bottom: top + 24,
          right: 800,
          x: 0,
          y: top,
          toJSON() {},
        };
      },
    });
  });
}
