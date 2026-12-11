import type {
  AgentComponentDetail,
  AgentComponentsChange,
} from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS } from "@repo/api/src/types/agent-component";
import type { AgentComponentPageDataRequest } from "@repo/api/src/utils/agent-component-page-data";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { parseAgentComponentFrequency } from "@repo/app/agents/data-source/agent-components-data-source";
import { ApiError } from "@repo/app/shared/api/api-error";
import { SHARED_AGENT_COMPONENTS_TRANSIENT_ERROR_CODE } from "../../shared/shared-agent-components-contract";
import { runSource } from "../shared/run-source";
import type { DesktopApi } from "../types/desktop-api";

export const LOCAL_AGENT_COMPONENTS_SOURCE_ERROR_CODE =
  "LOCAL_AGENT_COMPONENTS_SOURCE_ERROR" as const;

export const LOCAL_AGENT_COMPONENTS_NOT_FOUND_CODE =
  "LOCAL_AGENT_COMPONENT_NOT_FOUND" as const;

export const LOCAL_AGENT_COMPONENTS_UNAVAILABLE_CODE =
  "LOCAL_AGENT_COMPONENTS_IPC_UNAVAILABLE" as const;

type DesktopLocalAgentComponentsApi = Partial<
  Pick<DesktopApi, "db" | "onDbChanged">
>;

export function createLocalAgentComponentsDataSource(
  desktopApi: DesktopLocalAgentComponentsApi
): AgentComponentsDataSource {
  const onDbChanged = desktopApi.onDbChanged;
  const pageDataFn = desktopApi.db?.getAgentComponentsPageData;
  const versionUsageFn = desktopApi.db?.getAgentComponentVersionUsage;
  const sanitize = <T>(run: () => Promise<T>) =>
    runSource(
      run,
      "Agent components source failed.",
      LOCAL_AGENT_COMPONENTS_SOURCE_ERROR_CODE,
      SHARED_AGENT_COMPONENTS_TRANSIENT_ERROR_CODE
    );

  const requireDbMethod = <
    M extends "listAgentComponents" | "getAgentComponentDetail",
  >(
    method: M
  ): NonNullable<DesktopApi["db"][M]> => {
    const fn = desktopApi.db?.[method];
    if (typeof fn !== "function") {
      throw new ApiError(
        "Agent components are not available on this desktop build.",
        501,
        LOCAL_AGENT_COMPONENTS_UNAVAILABLE_CODE
      );
    }
    return fn as NonNullable<DesktopApi["db"][M]>;
  };

  return {
    scope: "agent-components:local",
    ...(typeof desktopApi.db?.getAgentComponentFrequency === "function"
      ? {
          frequency: async (slug: string, windowDays: number) => {
            const read = desktopApi.db?.getAgentComponentFrequency;
            if (!read) {
              throw new ApiError(
                "Agent components are not available on this desktop build.",
                501,
                LOCAL_AGENT_COMPONENTS_UNAVAILABLE_CODE
              );
            }
            const result = await sanitize(() => read(slug, windowDays));
            if (!result) {
              throw new ApiError(
                "Agent component not found.",
                404,
                LOCAL_AGENT_COMPONENTS_NOT_FOUND_CODE
              );
            }
            return parseAgentComponentFrequency(result);
          },
        }
      : {}),

    honorsDateWindow: true,

    cancelsInFlightReads: false,

    list: (filters) => {
      const listFn = requireDbMethod("listAgentComponents");
      return sanitize(() => listFn(filters));
    },

    ...(typeof pageDataFn === "function"
      ? {
          pageData: (request: AgentComponentPageDataRequest) =>
            sanitize(() => pageDataFn(request)),
        }
      : {}),

    ...(typeof versionUsageFn === "function"
      ? {
          versionUsage: async (
            slug: string,
            versionHashes: readonly string[]
          ) => {
            const data = await sanitize(() =>
              versionUsageFn(slug, versionHashes)
            );
            if (!data) {
              throw new ApiError(
                "Agent component not found.",
                404,
                LOCAL_AGENT_COMPONENTS_NOT_FOUND_CODE
              );
            }
            return data;
          },
        }
      : {}),

    detail: async (slug) => {
      const detailFn = requireDbMethod("getAgentComponentDetail");
      const data = await sanitize(() => detailFn(slug));
      if (!data) {
        throw new ApiError(
          "Agent component not found.",
          404,
          LOCAL_AGENT_COMPONENTS_NOT_FOUND_CODE
        );
      }
      const detail = data as AgentComponentDetail;
      return {
        ...detail,
        sessionsTab: detail.sessionsTab.slice(
          0,
          AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
        ),
        ...(detail.sessionsTab.length >
        AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
          ? {
              sessionsTabNextCursor: String(
                AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
              ),
            }
          : {}),
      };
    },
    sessionPage: async (slug, cursor) => {
      const offset = Number(cursor);
      if (
        !(
          LOCAL_PAGE_CURSOR_PATTERN.test(cursor) && Number.isSafeInteger(offset)
        ) ||
        offset >
          Number.MAX_SAFE_INTEGER - AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
      ) {
        throw new ApiError("Invalid cursor", 400);
      }
      const detailFn = requireDbMethod("getAgentComponentDetail");
      const detail = await sanitize(() => detailFn(slug));
      if (!detail) {
        throw new ApiError(
          "Agent component not found.",
          404,
          LOCAL_AGENT_COMPONENTS_NOT_FOUND_CODE
        );
      }
      const end = offset + AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS;
      return {
        items: detail.sessionsTab.slice(offset, end),
        total: detail.sessions,
        nextCursor: end < detail.sessionsTab.length ? String(end) : null,
      };
    },

    subscribe: onDbChanged
      ? (onChange: (change: AgentComponentsChange) => void) =>
          onDbChanged(() => onChange({}))
      : undefined,
  };
}

export function withLocalDateWindowWithheld(
  source: AgentComponentsDataSource
): AgentComponentsDataSource {
  return { ...source, honorsDateWindow: false };
}

const LOCAL_PAGE_CURSOR_PATTERN = /^\d+$/;
