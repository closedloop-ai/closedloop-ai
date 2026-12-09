import { type Backoff, backoffDelayMs } from "./backoff";
import type { RealtimeChannelListener } from "./port";

export type PollLoopOptions = {
  poll: () => Promise<void>;
  onError?: (error: unknown) => void;
  live: boolean;
};

export type PollLoop = {
  setLive: (live: boolean) => void;
  stop: () => void;
};

export function startPollLoop(options: PollLoopOptions): PollLoop {
  let live = options.live;
  let stopped = false;
  let inFlight = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const schedule = () => {
    if (stopped || live || inFlight || timer !== undefined) {
      return;
    }
    timer = setTimeout(run, backoffDelayMs(attempt, POLL_BACKOFF, unjittered));
  };

  const run = () => {
    timer = undefined;
    attempt += 1;
    inFlight = true;
    settle(options.poll)
      .catch((error: unknown) => {
        if (stopped) {
          return;
        }
        try {
          options.onError?.(error);
        } catch {}
      })
      .finally(() => {
        inFlight = false;
        schedule();
      });
  };

  schedule();

  return {
    setLive(next) {
      if (next === live) {
        return;
      }
      live = next;
      if (live) {
        clearTimer();
        attempt = 0;
      } else {
        schedule();
      }
    },
    stop() {
      stopped = true;
      clearTimer();
    },
  };
}

export function startListenerPoll(
  listener: RealtimeChannelListener,
  live: boolean
): PollLoop | undefined {
  const { poll } = listener;
  if (poll === undefined) {
    return;
  }
  return startPollLoop({
    poll,
    onError: (error) => listener.onPollError?.(error),
    live,
  });
}

export const POLL_BACKOFF: Backoff = {
  minMs: 2000,
  maxMs: 30_000,
  randomizationFactor: 0,
};

const unjittered = () => 0.5;

function settle(poll: () => Promise<void>): Promise<void> {
  try {
    return Promise.resolve(poll());
  } catch (error) {
    return Promise.reject(error);
  }
}
