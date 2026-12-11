import type { AgentComponentInvocationSessionTreeRequest } from "@repo/api/src/types/agent-component-invocation-session-tree";
import type { AgentSessionEventsPageRequest } from "@repo/api/src/types/agent-session-events-page";
import {
  CollaboratorArtifactType,
  unavailableArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators";
import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import { buildSessionListQueryIpcRequest } from "@repo/api/src/types/list-query-client-requests";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import { ReadSource } from "@repo/api/src/types/read-source";
import {
  type AgentSessionCapabilities,
  AgentSessionCapability,
  type AgentSessionsChange,
  type AgentSessionsDataSource,
  requireComponentScope,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import { ApiError } from "@repo/app/shared/api/api-error";
import { withReadSource } from "@repo/app/shared/lib/read-source";
import { withReadInitiator } from "../../shared/read-initiator-contract";
import {
  SHARED_AGENT_SESSIONS_NOT_FOUND_CODE,
  SHARED_AGENT_SESSIONS_SOURCE_ERROR_CODE,
  SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE,
} from "../../shared/shared-agent-sessions-contract";
import { resolveLocalPriorityWrite } from "../shared/local-priority-write";
import { runSource } from "../shared/run-source";
import type { DesktopApi } from "../types/desktop-api";
import {
  readLocalAgentSessionsKeysetGroups,
  readLocalAgentSessionsKeysetPage,
} from "./local-agent-sessions-keyset";

type DesktopLocalAgentSessionsApi = Pick<DesktopApi, "agentSessionsApi"> &
  Partial<Pick<DesktopApi, "onDbChanged">>;

export function createLocalAgentSessionsDataSource(
  desktopApi: DesktopLocalAgentSessionsApi
): AgentSessionsDataSource {
  const onDbChanged = desktopApi.onDbChanged;
  const eventsPage = desktopApi.agentSessionsApi?.eventsPage?.bind(
    desktopApi.agentSessionsApi
  );
  const cancelRead = desktopApi.agentSessionsApi?.cancelRead?.bind(
    desktopApi.agentSessionsApi
  );
  const invocationTree = desktopApi.agentSessionsApi?.invocationTree?.bind(
    desktopApi.agentSessionsApi
  );
  const updatePriority = desktopApi.agentSessionsApi?.updatePriority?.bind(
    desktopApi.agentSessionsApi
  );
  const capabilities: AgentSessionCapabilities = {
    [AgentSessionCapability.ActivityPage]: false,
    [AgentSessionCapability.Collaborators]: true,
    [AgentSessionCapability.CustomFieldValues]: false,
    [AgentSessionCapability.EventsPage]: eventsPage !== undefined,
    [AgentSessionCapability.LinkedArtifacts]: false,
    [AgentSessionCapability.Rename]: false,
    [AgentSessionCapability.SessionInvocationTree]:
      invocationTree !== undefined,
    [AgentSessionCapability.UpdatePriority]: updatePriority !== undefined,
  };
  const sanitize = <T>(run: () => Promise<T>) =>
    runSource(
      run,
      "Agent sessions source failed.",
      SHARED_AGENT_SESSIONS_SOURCE_ERROR_CODE,
      SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE
    );

  const list: AgentSessionsDataSource["list"] = async (filters, options) => {
    const response = await sanitize(() =>
      desktopApi.agentSessionsApi.list(
        withReadInitiator(withListQuery(filters), options?.readInitiator)
      )
    );
    return withReadSource(
      requireComponentScope(response, filters),
      ReadSource.Local
    );
  };

  return {
    scope: "local",
    capabilitiesForSession: () => capabilities,
    supportsComponentScope:
      desktopApi.agentSessionsApi?.componentScopeVersion === 1,
    cancelsInFlightReads: cancelRead !== undefined,
    list,
    listPage: (request, options) =>
      readLocalAgentSessionsKeysetPage(async (pageRequest) => {
        const result = await sanitize(() =>
          desktopApi.agentSessionsApi.listPage({
            ...withReadInitiator(
              withListQuery({
                ...pageRequest.filters,
                limit: pageRequest.limit,
              }),
              options?.readInitiator
            ),
            ...(pageRequest.group === undefined
              ? {}
              : { group: pageRequest.group }),
            ...(pageRequest.cursor === undefined
              ? {}
              : { cursor: pageRequest.cursor }),
          })
        );
        return "page" in result
          ? { page: requireComponentScope(result.page, pageRequest.filters) }
          : result;
      }, request),
    listGroups: (request, options) =>
      readLocalAgentSessionsKeysetGroups(() =>
        sanitize(() =>
          desktopApi.agentSessionsApi.listGroups({
            ...withReadInitiator(
              withListQuery({ ...request.filters, limit: request.limit }),
              options?.readInitiator
            ),
            groupBy: request.groupBy,
            ...(request.secondaryGroupBy === undefined
              ? {}
              : { secondaryGroupBy: request.secondaryGroupBy }),
          })
        )
      ),
    detail: async (id, options) => {
      const readInitiator = options?.readInitiator;
      const data = await sanitize(() =>
        readInitiator === undefined
          ? desktopApi.agentSessionsApi.detail(id)
          : desktopApi.agentSessionsApi.detail(id, { readInitiator })
      );
      if (!data) {
        throw new ApiError(
          "Agent session not found.",
          404,
          SHARED_AGENT_SESSIONS_NOT_FOUND_CODE
        );
      }
      return data;
    },
    collaborators: async (artifactIds) =>
      unavailableArtifactCollaboratorBatchResponse(
        CollaboratorArtifactType.Session,
        artifactIds
      ),
    usage: (filters, options) =>
      readHonoringSignal(
        (token) =>
          sanitize(() =>
            desktopApi.agentSessionsApi.usage(
              withReadInitiator(
                withCancellationToken(filters, token),
                options?.readInitiator
              )
            )
          ),
        options?.signal,
        cancelRead
      ),
    analytics: (filters, options) =>
      readHonoringSignal(
        (token) =>
          sanitize(() =>
            desktopApi.agentSessionsApi.analytics(
              withCancellationToken(filters, token)
            )
          ),
        options?.signal,
        cancelRead
      ),
    pageData: async (filters, options) => {
      const response = await readHonoringSignal(
        (token) =>
          sanitize(() =>
            desktopApi.agentSessionsApi.pageData(
              withReadInitiator(
                withCancellationToken(withListQuery(filters), token),
                options?.readInitiator
              )
            )
          ),
        options?.signal,
        cancelRead
      );
      return {
        ...response,
        list: withReadSource(
          requireComponentScope(response.list, filters),
          ReadSource.Local
        ),
      };
    },
    ...(eventsPage
      ? {
          eventsPage: async (request: AgentSessionEventsPageRequest) => {
            const page = await sanitize(() => eventsPage(request));
            if (!page) {
              throw new ApiError(
                "Agent session not found.",
                404,
                SHARED_AGENT_SESSIONS_NOT_FOUND_CODE
              );
            }
            return page;
          },
        }
      : {}),
    ...(invocationTree
      ? {
          sessionInvocationTree: async (
            request: AgentComponentInvocationSessionTreeRequest
          ) => {
            const page = await sanitize(() => invocationTree(request));
            if (!page) {
              throw new ApiError(
                "Agent session not found.",
                404,
                SHARED_AGENT_SESSIONS_NOT_FOUND_CODE
              );
            }
            return page;
          },
        }
      : {}),
    subscribe: onDbChanged
      ? (onChange: (change: AgentSessionsChange) => void) =>
          onDbChanged((payload) => onChange(payload))
      : undefined,
    ...(updatePriority
      ? {
          updatePriority: async (
            id: string,
            input: UpdateArtifactPriorityRequest
          ) => {
            const result = await sanitize(() =>
              updatePriority({ ...input, id })
            );
            resolveLocalPriorityWrite(
              result,
              () =>
                new ApiError(
                  "Agent session not found.",
                  404,
                  SHARED_AGENT_SESSIONS_NOT_FOUND_CODE
                )
            );
          },
        }
      : {}),
  };
}

async function readHonoringSignal<T>(
  run: (cancellationToken: string | undefined) => Promise<T>,
  signal: AbortSignal | undefined,
  cancelRead: DesktopReadCancelBridge | undefined
): Promise<T> {
  signal?.throwIfAborted();
  const token = signal && cancelRead ? nextReadCancellationToken() : undefined;
  let releaseAbortListener: (() => void) | undefined;
  if (signal && cancelRead && token) {
    const onAbort = (): void => {
      cancelRead(token).catch(() => {});
    };
    signal.addEventListener("abort", onAbort, { once: true });
    releaseAbortListener = () => {
      signal.removeEventListener("abort", onAbort);
    };
  }
  try {
    const result = await run(token);
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    releaseAbortListener?.();
  }
}

type DesktopReadCancelBridge = (token?: string) => Promise<unknown>;

let readCancellationSequence = 0;
const READ_CANCELLATION_TOKEN_PREFIX = `${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 10)}`;

function nextReadCancellationToken(): string {
  readCancellationSequence += 1;
  return `${READ_CANCELLATION_TOKEN_PREFIX}-${readCancellationSequence}`;
}

function withCancellationToken<TRequest extends object>(
  request: TRequest,
  token: string | undefined
): TRequest {
  if (token === undefined) {
    return request;
  }
  return { ...request, cancellationToken: token };
}

function withListQuery<TFilters extends Readonly<Record<string, unknown>>>(
  filters: TFilters
): TFilters | (Partial<TFilters> & { listQuery: ListQueryExpression }) {
  return buildSessionListQueryIpcRequest(filters) ?? filters;
}
