import type {
  WorkspaceMenuCapabilities,
  WorkspaceMenuHostId,
  WorkspaceMenuProjection,
  WorkspaceMenuWorkspaceSummary,
} from "@repo/api/src/types/workspace-menu";
import type { ReactNode } from "react";

export type WorkspaceMenuHostAdapter = {
  host: WorkspaceMenuHostId;
  useWorkspaceMenuProjection: (options: {
    open: boolean;
  }) => WorkspaceMenuProjection;
  useWorkspaceMenuCapabilities: (options: {
    open: boolean;
  }) => WorkspaceMenuCapabilities;
  diagnosticsHref?: string;
  switchWorkspace?: (workspace: WorkspaceMenuWorkspaceSummary) => Promise<void>;
  createWorkspaceSlot?: ReactNode;
  requestAccount?: () => void;
  requestSignIn?: () => void;
  signOut: () => Promise<void>;
};
