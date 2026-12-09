import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import type {
  AgentSessionsDataSource,
  AgentSessionsReadOptions,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import type { AgentSessionsKeysetRequest } from "@repo/app/agents/data-source/agent-sessions-keyset";
import { ApiError } from "@repo/app/shared/api/api-error";
import { isLocalSessionsCursor } from "../../shared/local-sessions-list-page";
import {
  acceptDesktopSessionsItems,
  CLOUD_FRESH_SESSIONS_SOURCE_STATE,
  CLOUD_PARTIAL_SESSIONS_SOURCE_STATE,
  LOCAL_FALLBACK_SESSIONS_SOURCE_STATE,
  markDesktopSessionsListSourceState,
} from "./desktop-session-source-precedence";

export async function readCloudPrimaryKeysetPage({
  cloudSource,
  localSource,
  options,
  rememberPageRows,
  reportCloudReadFailure,
  request,
}: {
  cloudSource: AgentSessionsDataSource;
  localSource: AgentSessionsDataSource;
  options: AgentSessionsReadOptions | undefined;
  rememberPageRows: (
    page: AgentSessionKeysetListPage,
    source: AgentSessionsDataSource
  ) => void;
  reportCloudReadFailure: ((error: Error) => void) | undefined;
  request: AgentSessionsKeysetRequest;
}): Promise<AgentSessionKeysetListPage> {
  const readFrom = async (source: AgentSessionsDataSource) => {
    const received = await source.listPage(request, options);
    options?.signal?.throwIfAborted();
    const { issue, items } = acceptDesktopSessionsItems(
      received.items,
      reportCloudReadFailure
    );
    const page = issue ? { ...received, items } : received;
    rememberPageRows(page, source);
    return markDesktopSessionsListSourceState(
      page,
      pageSourceState(source === localSource, issue !== undefined)
    );
  };
  if (request.cursor !== undefined && isLocalSessionsCursor(request.cursor)) {
    return readFrom(localSource);
  }
  try {
    return await readFrom(cloudSource);
  } catch (cloudError) {
    options?.signal?.throwIfAborted();
    if (
      isAuthenticationOrAuthorizationError(cloudError) ||
      request.cursor !== undefined ||
      request.group !== undefined
    ) {
      throw cloudError;
    }
    reportCloudReadFailure?.(asError(cloudError));
    try {
      return await readFrom(localSource);
    } catch {
      options?.signal?.throwIfAborted();
      throw cloudError;
    }
  }
}

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function isAuthenticationOrAuthorizationError(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.isUnauthorized() || error.isForbidden())
  );
}

function pageSourceState(isLocal: boolean, hasQuarantinedRows: boolean) {
  if (isLocal) {
    return LOCAL_FALLBACK_SESSIONS_SOURCE_STATE;
  }
  return hasQuarantinedRows
    ? CLOUD_PARTIAL_SESSIONS_SOURCE_STATE
    : CLOUD_FRESH_SESSIONS_SOURCE_STATE;
}
