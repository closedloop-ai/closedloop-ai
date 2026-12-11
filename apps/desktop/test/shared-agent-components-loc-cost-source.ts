import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";

export type FakeSessionLoc = { added: number; removed: number };

export function fakeLocCostSource(
  sessions: Record<
    string,
    {
      loc?: FakeSessionLoc;
      cost?: number;
      locSource?: string;
      repositoryFullName?: string;
      branch?: string;
    }
  >
): AgentSessionSyncSource {
  return {
    loadSyncedSessions(ids: readonly string[]) {
      return ids.flatMap((id) => {
        const spec = sessions[id];
        if (!spec) {
          return [];
        }
        return [
          {
            externalSessionId: id,
            name: id,
            status: "completed",
            harness: "claude",
            cwd: null,
            model: "claude",
            startedAt: "2026-06-01T00:00:00.000Z",
            updatedAt: "2026-06-01T00:00:00.000Z",
            endedAt: null,
            awaitingInputSince: null,
            lastActivityAt: "2026-06-01T00:00:00.000Z",
            attribution: spec.repositoryFullName
              ? { repositoryFullName: spec.repositoryFullName }
              : null,
            branch: spec.branch ?? null,
            prs: [],
            events: [],
            agents: [],
            markers: [],
            tokenUsageByModel:
              spec.cost === undefined
                ? []
                : [
                    {
                      model: "claude",
                      inputTokens: 0,
                      outputTokens: 0,
                      cacheReadTokens: 0,
                      cacheWriteTokens: 0,
                      estimatedCostUsd: spec.cost,
                    },
                  ],
            ...(spec.loc
              ? {
                  gitDiffStats: {
                    linesAdded: spec.loc.added,
                    linesRemoved: spec.loc.removed,
                    filesChanged: 0,
                    source: spec.locSource ?? "git",
                  },
                }
              : {}),
          },
        ];
      });
    },
  } as unknown as AgentSessionSyncSource;
}
