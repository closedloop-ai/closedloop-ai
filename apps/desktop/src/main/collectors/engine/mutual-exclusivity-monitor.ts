import type { Harness } from "../types.js";

export type CollectionChannel = "hooks" | "watcher";

export type MutualExclusivityMonitor = {
  record(
    harness: Harness,
    externalSessionId: string | null | undefined,
    channel: CollectionChannel
  ): void;
  reset(): void;
};

export type MutualExclusivityMonitorOptions = {
  onViolation: (harness: Harness, externalSessionId: string) => void;
  log?: (message: string) => void;
};

const KEY_SEPARATOR = "\u0000";

export function createMutualExclusivityMonitor(
  options: MutualExclusivityMonitorOptions
): MutualExclusivityMonitor {
  const channelsByKey = new Map<string, Set<CollectionChannel>>();
  const reported = new Set<string>();

  return {
    record(harness, externalSessionId, channel) {
      if (!externalSessionId) {
        return;
      }
      const key = `${harness}${KEY_SEPARATOR}${externalSessionId}`;
      let channels = channelsByKey.get(key);
      if (!channels) {
        channels = new Set<CollectionChannel>();
        channelsByKey.set(key, channels);
      }
      channels.add(channel);

      if (
        channels.has("hooks") &&
        channels.has("watcher") &&
        !reported.has(key)
      ) {
        reported.add(key);
        options.log?.(
          `mutual-exclusivity violation: harness=${harness} session=${externalSessionId} emitted via both hooks and watcher`
        );
        options.onViolation(harness, externalSessionId);
      }
    },
    reset() {
      channelsByKey.clear();
      reported.clear();
    },
  };
}
