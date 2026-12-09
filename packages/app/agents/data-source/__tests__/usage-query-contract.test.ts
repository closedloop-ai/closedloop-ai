import { SESSION_QUALITY_VALUES } from "@repo/api/src/agent-session-filters";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import {
  type AgentSessionUsageQueryFilters,
  createHttpAgentSessionsDataSource,
  USAGE_STRIPPED_FILTER_KEYS,
} from "../agent-sessions-data-source";

const RECOGNIZED_FILTERS: Required<AgentSessionUsageQueryFilters> = {
  componentSlug: "skill::review",
  autonomyTiers: ["high"],
  changePresence: ["has_changes"],
  comparison: AgentSessionComparisonMode.Prior,
  completedAfter: "2026-07-20T00:00:00.000Z",
  costBuckets: ["high"],
  countOnly: true,
  endDate: "2026-08-13T23:59:59.999Z",
  harness: "claude",
  harnesses: ["claude"],
  limit: 25,
  listSearch: "deploy",
  models: ["opus"],
  offset: 50,
  prAssociation: ["has_pr"],
  projectId: "project-usage-contract",
  projectIds: ["project-usage-contract"],
  quality: SESSION_QUALITY_VALUES[0],
  repositories: ["acme/web"],
  search: "deploy",
  sortBy: "cost",
  sortDir: "asc",
  sorts: ["cost:asc", "status:desc"],
  startDate: "2026-07-14T00:00:00.000Z",
  status: "active",
  statuses: ["active"],
  teamId: "team-usage-contract",
  userId: "user-usage-contract",
  userIds: ["user-usage-contract"],
  viewerScope: AgentSessionViewerScope.Organization,
};

describe("USAGE_STRIPPED_FILTER_KEYS", () => {
  it("retries the legacy schema without attribution when comparison is absent", async () => {
    const paths: string[] = [];
    const source = createHttpAgentSessionsDataSource({
      get: <T>(path: string): Promise<T> => {
        paths.push(path);
        return path.includes("attribution=")
          ? Promise.reject(new ApiError("Unknown attribution option", 400))
          : Promise.resolve({ totalSessions: 7 } as T);
      },
    });
    expect((await source.usage({})).totalSessions).toBe(7);
    expect(paths).toEqual([
      "/agent-sessions/usage?attribution=omit",
      "/agent-sessions/usage",
    ]);
  });

  it.each([401, 403, 429, 500, 503])(
    "does not repeat a %i failure",
    async (status) => {
      const paths: string[] = [];
      const source = createHttpAgentSessionsDataSource({
        get: <T>(path: string): Promise<T> => {
          paths.push(path);
          return Promise.reject(new ApiError("Request failed", status));
        },
      });
      await expect(source.usage({})).rejects.toThrow("Request failed");
      expect(paths).toHaveLength(1);
    }
  );

  it("surfaces the ORIGINAL 400 when the legacy retry is rejected too", async () => {
    const paths: string[] = [];
    const source = createHttpAgentSessionsDataSource({
      get: <T>(path: string): Promise<T> => {
        paths.push(path);
        return Promise.reject(
          new ApiError(
            path.includes("attribution=")
              ? "endDate must be after startDate"
              : "Unknown legacy shape",
            400
          )
        ) as Promise<T>;
      },
    });

    await expect(source.usage({})).rejects.toThrow(
      "endDate must be after startDate"
    );
    expect(paths).toEqual([
      "/agent-sessions/usage?attribution=omit",
      "/agent-sessions/usage",
    ]);
  });

  it("names every field the usage URL drops, and only those", async () => {
    const requestedPaths: string[] = [];
    const source = createHttpAgentSessionsDataSource({
      get: <T>(path: string): Promise<T> => {
        requestedPaths.push(path);
        return Promise.resolve({
          componentScope: RECOGNIZED_FILTERS.componentSlug,
          items: [],
          total: 0,
          viewerScope: AgentSessionViewerScope.Self,
        } as T);
      },
    });

    await source.usage(RECOGNIZED_FILTERS);

    const usageUrl = requestedPaths.at(0) ?? "";
    const query = new URLSearchParams(usageUrl.split("?").at(1) ?? "");
    for (const key of USAGE_STRIPPED_FILTER_KEYS) {
      expect(
        query.has(key),
        `${key} is listed as stripped but reached the usage URL`
      ).toBe(false);
    }
    const stripped = new Set<string>(USAGE_STRIPPED_FILTER_KEYS);
    for (const key of Object.keys(RECOGNIZED_FILTERS)) {
      if (stripped.has(key)) {
        continue;
      }
      expect(
        query.has(key),
        `${key} is not listed as stripped but never reached the usage URL`
      ).toBe(true);
    }
  });
});
