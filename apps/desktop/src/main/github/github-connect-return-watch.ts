const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export type GitHubConnectReturnWatchDeps = {
  readConnected: () => Promise<boolean | undefined>;
  captureAccount: () => () => boolean;
  bringWindowToFront: () => void;
  pollIntervalMs?: number;
  timeoutMs?: number;
};

export type GitHubConnectReturnWatch = {
  start: () => void;
  stop: () => void;
};

export function createGitHubConnectReturnWatch(
  deps: GitHubConnectReturnWatchDeps
): GitHubConnectReturnWatch {
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    generation += 1;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const start = () => {
    stop();
    const watched = generation;
    const deadline = Date.now() + timeoutMs;
    const sameAccount = deps.captureAccount();

    const tick = async () => {
      timer = null;
      const connected = await deps.readConnected();
      if (watched !== generation) {
        return;
      }
      if (!sameAccount()) {
        stop();
        return;
      }
      if (connected === true) {
        stop();
        deps.bringWindowToFront();
        return;
      }
      if (Date.now() >= deadline) {
        stop();
        return;
      }
      timer = setTimeout(() => {
        tick().catch(() => undefined);
      }, pollIntervalMs);
      timer.unref?.();
    };

    tick().catch(() => undefined);
  };

  return { start, stop };
}
