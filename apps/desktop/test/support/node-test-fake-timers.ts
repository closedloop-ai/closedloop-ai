import { vi } from "vitest";

const NODE_TEST_TIMER_APIS = {
  Date: ["Date"],
  setImmediate: ["setImmediate", "clearImmediate"],
  setInterval: ["setInterval", "clearInterval"],
  setTimeout: ["setTimeout", "clearTimeout"],
} as const;

export type NodeTestTimerApi = keyof typeof NODE_TEST_TIMER_APIS;

type NodeTestFakeMethod =
  (typeof NODE_TEST_TIMER_APIS)[NodeTestTimerApi][number];

export function nodeTestTimersToFake(
  apis: readonly NodeTestTimerApi[]
): NodeTestFakeMethod[] {
  return [...new Set(apis.flatMap((api) => NODE_TEST_TIMER_APIS[api]))];
}

export const nodeTestTimers = {
  enable(
    apis: readonly NodeTestTimerApi[],
    options?: { now?: number | Date }
  ): void {
    vi.useFakeTimers({
      toFake: nodeTestTimersToFake(apis),
      now: options?.now ?? 0,
    });
  },

  tick(ms: number): void {
    vi.advanceTimersByTime(ms);
  },

  reset(): void {
    vi.useRealTimers();
  },
};
