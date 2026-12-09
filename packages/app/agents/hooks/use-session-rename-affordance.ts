"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext } from "react";
import { useCurrentUser } from "../../users/hooks/use-users";
import {
  AgentSessionCapability,
  agentSessionSourceSupports,
} from "../data-source/agent-sessions-data-source";
import { useAgentSessionsDataSourceOptional } from "../data-source/provider";
import {
  type SessionRenameSubject,
  sessionNameIsEditableBy,
} from "../lib/session-name-editable";
import { useRenameSession } from "./use-rename-session";

export function useSessionRenamePreconditions(sessionId: string): boolean {
  const source = useAgentSessionsDataSourceOptional();
  const hasQueryClient = useContext(QueryClientContext) !== undefined;
  return Boolean(
    source?.renameSession &&
      agentSessionSourceSupports(
        source,
        sessionId,
        AgentSessionCapability.Rename
      ) &&
      hasQueryClient
  );
}

export function useSessionRenameOwnerGate(
  session: SessionRenameSubject,
  surface: ArtifactStatusEditSurface
): {
  canRename: boolean;
  rename: ReturnType<typeof useRenameSession>;
} {
  const viewer = useCurrentUser();
  const rename = useRenameSession(surface);
  return {
    canRename: sessionNameIsEditableBy(session, viewer.data?.id),
    rename,
  };
}
